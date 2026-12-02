import { and, eq } from 'drizzle-orm'
import { db } from '../../db/index.ts'
import {
    tenderPricingSchedules,
    type BidNoBidAdvice,
    type PricingLineItem,
    type PricingQuotationItem,
    type PricingScenario,
    type PricingValidationIssue
} from '../../db/schema.ts'
import { generateStructuredJson, ThinkingLevel, Type } from '../lib/gemini.ts'
import { assertAllowedEnum, cleanText } from '../lib/security.ts'
import { recordAuditLog } from './auditService.ts'
import { getTenderDetail } from './tenderService.ts'
import { getComplianceExpiryRadar, getOrCreateProfile } from './vaultService.ts'

function round2(n: number): number {
    return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100
}

export function validateAndComputePricing(params: {
    lineItems: PricingLineItem[]
    vatRate: number
    overheadPercent: number
    targetMarginPercent: number
    hasCriticalComplianceBlocker: boolean
    winProbability: number | null
}): {
    normalizedItems: PricingLineItem[]
    subtotal: number
    vatAmount: number
    grandTotal: number
    validationIssues: PricingValidationIssue[]
    scenarios: PricingScenario[]
    bidNoBidRecommendation: BidNoBidAdvice
} {
    const validationIssues: PricingValidationIssue[] = []
    let subtotal = 0

    const normalizedItems = params.lineItems.map((item, idx) => {
        const qty = Math.max(0, Number(item.quantity || 0))
        const unitRate = Math.max(0, Number(item.unitRate || 0))
        const labourCost = Math.max(0, Number(item.labourCost || 0))
        const materialCost = Math.max(0, Number(item.materialCost || 0))
        const equipmentCost = Math.max(0, Number(item.equipmentCost || 0))
        const subcontractorCost = Math.max(0, Number(item.subcontractorCost || 0))

        const computedDirectSum = round2(labourCost + materialCost + equipmentCost + subcontractorCost)
        const expectedLineTotal = round2(qty * unitRate)
        const reportedTotal = round2(Number(item.lineTotal ?? expectedLineTotal))

        let flaggedIssue: string | undefined

        if (qty <= 0) {
            flaggedIssue = 'Quantity is zero or missing.'
            validationIssues.push({
                severity: 'error',
                lineId: item.id,
                message: `Line ${item.code || idx + 1} (${item.description || 'Unnamed'}): Quantity must be greater than zero.`
            })
        } else if (unitRate <= 0) {
            flaggedIssue = 'Unit rate missing — requires pricing confirmation.'
            validationIssues.push({
                severity: 'error',
                lineId: item.id,
                message: `Line ${item.code || idx + 1} (${item.description || 'Unnamed'}): Missing unit rate.`
            })
        } else if (Math.abs(reportedTotal - expectedLineTotal) > 0.05) {
            flaggedIssue = `Arithmetic variance corrected (${reportedTotal} vs ${expectedLineTotal}).`
            validationIssues.push({
                severity: 'warning',
                lineId: item.id,
                message: `Line ${
                    item.code || idx + 1
                }: Line total (${reportedTotal}) differed from Qty × Rate (${expectedLineTotal}); normalized.`
            })
        } else if (computedDirectSum > 0 && expectedLineTotal < computedDirectSum) {
            flaggedIssue = 'Unit pricing below direct cost components (negative margin).'
            validationIssues.push({
                severity: 'error',
                lineId: item.id,
                message: `Line ${item.code || idx + 1}: Direct cost breakdown (R ${computedDirectSum.toFixed(
                    2
                )}) exceeds line total (R ${expectedLineTotal.toFixed(2)}).`
            })
        }

        subtotal = round2(subtotal + expectedLineTotal)

        return {
            ...item,
            id: item.id || `line-${idx + 1}`,
            code: item.code || String(idx + 1),
            description: item.description || 'Unspecified BOQ Item',
            unit: item.unit || 'ea',
            quantity: qty,
            unitRate,
            labourCost,
            materialCost,
            equipmentCost,
            subcontractorCost,
            lineTotal: expectedLineTotal,
            confidence: Number.isFinite(item.confidence) ? item.confidence : 0.85,
            flaggedIssue
        }
    })

    if (normalizedItems.length === 0) {
        validationIssues.push({
            severity: 'warning',
            message: 'No BOQ pricing line items added yet. Extract from tender or add lines manually.'
        })
    }

    const vatRate = Number.isFinite(params.vatRate) ? params.vatRate : 15
    const vatAmount = round2((subtotal * vatRate) / 100)
    const grandTotal = round2(subtotal + vatAmount)

    // 3 Pricing Scenarios: Competitive, Balanced (Current Target), Risk-Buffered
    const baseDirectEstimate = Math.max(
        1,
        normalizedItems.reduce((sum, i) => {
            const direct = i.labourCost + i.materialCost + i.equipmentCost + i.subcontractorCost
            return sum + (direct > 0 ? direct : i.lineTotal / (1 + (params.overheadPercent + params.targetMarginPercent) / 100))
        }, 0)
    )

    const buildScenario = (
        name: string,
        deliveryModel: string,
        overheadPercent: number,
        marginPercent: number,
        notes: string
    ): PricingScenario => {
        const totalExclVat = normalizedItems.length > 0 ? round2(baseDirectEstimate * (1 + (overheadPercent + marginPercent) / 100)) : 0
        const totalInclVat = round2(totalExclVat * (1 + vatRate / 100))
        return { name, deliveryModel, overheadPercent, marginPercent, totalExclVat, totalInclVat, notes }
    }

    const scenarios: PricingScenario[] = [
        buildScenario(
            'Competitive Price-Led',
            'Lean direct delivery',
            Math.max(4, round2(params.overheadPercent - 3)),
            Math.max(8, round2(params.targetMarginPercent - 6)),
            'Optimized for 80/20 or 90/10 price competitiveness while preserving direct cost recovery.'
        ),
        buildScenario(
            'Balanced Target Margin',
            'Standard delivery + contingency',
            round2(params.overheadPercent),
            round2(params.targetMarginPercent),
            'Matches configured overhead and target margin structure.'
        ),
        buildScenario(
            'Risk-Buffered Turnkey',
            'Subcontracted / fixed-price buffer',
            round2(params.overheadPercent + 3),
            round2(params.targetMarginPercent + 5),
            'Protects against escalation, SLA penalties, and extended 60–90 day payment cycles.'
        )
    ]

    const errorCount = validationIssues.filter((v) => v.severity === 'error').length
    const baseWin = params.winProbability ?? 60
    const marginScore = params.targetMarginPercent >= 12 ? 25 : params.targetMarginPercent >= 6 ? 15 : 5
    const complianceDeduction = params.hasCriticalComplianceBlocker ? 30 : 0
    const arithmeticDeduction = errorCount > 0 ? 15 : 0
    const bidScore = Math.max(10, Math.min(98, Math.round(baseWin * 0.75 + marginScore - complianceDeduction - arithmeticDeduction)))

    let verdict: BidNoBidAdvice['verdict'] = 'bid'
    if (params.hasCriticalComplianceBlocker || bidScore < 45) {
        verdict = 'no_bid'
    } else if (errorCount > 0 || bidScore < 70 || params.targetMarginPercent < 10) {
        verdict = 'conditional_bid'
    }

    const rationale: string[] = []
    if (params.hasCriticalComplianceBlocker) {
        rationale.push('Critical compliance blocker or expired mandatory document detected before tender closing.')
    } else {
        rationale.push('No unresolved fatal compliance blocker detected against current vault status.')
    }
    if (errorCount > 0) {
        rationale.push(`${errorCount} BOQ line item validation error(s) must be resolved before sealing pricing.`)
    } else if (normalizedItems.length > 0) {
        rationale.push(`All ${normalizedItems.length} BOQ line items pass Qty × Rate & margin checks (15% VAT included).`)
    }
    if (params.targetMarginPercent < 10) {
        rationale.push('Target margin below 10% leaves thin cash-flow buffer for public-sector payment cycles.')
    } else {
        rationale.push(`Target margin of ${params.targetMarginPercent}% supports sustainable execution and working capital.`)
    }

    const bidNoBidRecommendation: BidNoBidAdvice = {
        verdict,
        score: bidScore,
        marginHealth: params.targetMarginPercent >= 15 ? 'Healthy' : params.targetMarginPercent >= 10 ? 'Tight' : 'At Risk',
        capacityFit: baseWin >= 70 ? 'Strong Alignment' : baseWin >= 50 ? 'Moderate Alignment' : 'Stretch Capacity',
        complianceRisk: params.hasCriticalComplianceBlocker ? 'Critical Blocker Present' : 'Controlled',
        rationale
    }

    return {
        normalizedItems,
        subtotal,
        vatAmount,
        grandTotal,
        validationIssues,
        scenarios,
        bidNoBidRecommendation
    }
}

export async function getOrCreatePricingSchedule(userId: string, tenderId: number) {
    const detail = await getTenderDetail(userId, tenderId)
    const [existing] = await db
        .select()
        .from(tenderPricingSchedules)
        .where(and(eq(tenderPricingSchedules.tenderId, tenderId), eq(tenderPricingSchedules.userId, userId)))
        .limit(1)

    if (existing) {
        return existing
    }

    const radar = await getComplianceExpiryRadar(userId, userId)
    const hasCritical = radar.tasks.some(
        (t) => t.status !== 'resolved' && t.severity === 'critical' && (t.tenderId === tenderId || t.tenderId === null)
    )
    const computed = validateAndComputePricing({
        lineItems: [],
        vatRate: 15,
        overheadPercent: 10,
        targetMarginPercent: 18,
        hasCriticalComplianceBlocker: hasCritical,
        winProbability: detail.analysis?.winProbability ?? null
    })

    const [created] = await db
        .insert(tenderPricingSchedules)
        .values({
            tenderId,
            userId,
            currency: 'ZAR',
            vatRate: 15,
            overheadPercent: 10,
            targetMarginPercent: 18,
            lineItems: [],
            quotations: [],
            subtotal: 0,
            vatAmount: 0,
            grandTotal: 0,
            validationIssues: computed.validationIssues,
            scenarios: computed.scenarios,
            paymentTerms: '30 days from valid tax invoice',
            cashflowNotes: 'Verify whether upfront mobilization/deposit is permitted or if self-funded for first 45–60 days.',
            bidNoBidRecommendation: computed.bidNoBidRecommendation
        })
        .returning()

    return created
}

export async function savePricingSchedule(params: {
    userId: string
    actorEmail: string
    tenderId: number
    vatRate?: number
    overheadPercent?: number
    targetMarginPercent?: number
    paymentTerms?: string
    cashflowNotes?: string
    lineItems?: PricingLineItem[]
    quotations?: PricingQuotationItem[]
}) {
    const detail = await getTenderDetail(params.userId, params.tenderId)
    const existing = await getOrCreatePricingSchedule(params.userId, params.tenderId)
    const radar = await getComplianceExpiryRadar(params.userId, params.actorEmail)
    const hasCritical = radar.tasks.some(
        (t) => t.status !== 'resolved' && t.severity === 'critical' && (t.tenderId === params.tenderId || t.tenderId === null)
    )

    const vatRate = params.vatRate ?? existing.vatRate
    const overheadPercent = params.overheadPercent ?? existing.overheadPercent
    const targetMarginPercent = params.targetMarginPercent ?? existing.targetMarginPercent
    const lineItems = params.lineItems ?? existing.lineItems ?? []
    const quotations = Array.isArray(params.quotations)
        ? params.quotations.slice(0, 100).map((q, idx) => ({
              id: cleanText(q.id || `qt-${Date.now()}-${idx}`, 60),
              itemName: cleanText(q.itemName, 240),
              supplier: cleanText(q.supplier, 180),
              contact: cleanText(q.contact, 180),
              amount: Math.max(0, round2(Number(q.amount || 0))),
              sourceType: assertAllowedEnum(q.sourceType, ['upload', 'verbal', 'requested'] as const, 'upload'),
              notes: q.notes ? cleanText(q.notes, 400) : undefined,
              createdAt: q.createdAt || new Date().toISOString()
          }))
        : existing.quotations ?? []

    const computed = validateAndComputePricing({
        lineItems,
        vatRate,
        overheadPercent,
        targetMarginPercent,
        hasCriticalComplianceBlocker: hasCritical,
        winProbability: detail.analysis?.winProbability ?? null
    })

    const [updated] = await db
        .update(tenderPricingSchedules)
        .set({
            vatRate,
            overheadPercent,
            targetMarginPercent,
            lineItems: computed.normalizedItems,
            quotations,
            subtotal: computed.subtotal,
            vatAmount: computed.vatAmount,
            grandTotal: computed.grandTotal,
            validationIssues: computed.validationIssues,
            scenarios: computed.scenarios,
            paymentTerms: params.paymentTerms ?? existing.paymentTerms,
            cashflowNotes: params.cashflowNotes ?? existing.cashflowNotes,
            bidNoBidRecommendation: computed.bidNoBidRecommendation,
            updatedAt: new Date()
        })
        .where(and(eq(tenderPricingSchedules.tenderId, params.tenderId), eq(tenderPricingSchedules.userId, params.userId)))
        .returning()

    await recordAuditLog({
        userId: params.userId,
        actorEmail: params.actorEmail,
        entityType: 'tender_pricing',
        entityId: params.tenderId,
        action: 'update_pricing',
        details: {
            lineCount: computed.normalizedItems.length,
            grandTotal: computed.grandTotal,
            verdict: computed.bidNoBidRecommendation.verdict
        }
    })

    return updated
}

export async function extractPricingFromTender(params: { userId: string; actorEmail: string; tenderId: number }) {
    const detail = await getTenderDetail(params.userId, params.tenderId)
    await getOrCreateProfile(params.userId)
    const existing = await getOrCreatePricingSchedule(params.userId, params.tenderId)

    const combinedText = detail.files
        .map((f) => {
            const tableStrings = (f.parsedElements?.pages || [])
                .flatMap((p) => p.tables.map((t) => `Page ${p.pageNumber} Table:\n${t.rows.map((r) => r.join(' | ')).join('\n')}`))
                .join('\n\n')
            return `FILE: ${f.fileName}\n${tableStrings}\n${(f.extractedText || '').slice(0, 12000)}`
        })
        .join('\n\n')

    let extractedItems: PricingLineItem[] = []
    let paymentTerms = existing.paymentTerms || '30 days from valid tax invoice'

    if (combinedText.trim().length > 30 && process.env.GEMINI_API_KEY) {
        const res = await generateStructuredJson<{
            paymentTerms?: string
            items: Array<{
                code: string
                description: string
                unit: string
                quantity: number
                suggestedUnitRate: number
                confidence: number
            }>
        }>({
            systemInstruction: `Extract all Bill of Quantities (BOQ), Pricing Schedule, or Costing Table items from the tender documents.
CRITICAL RULE: Never invent unit prices if the tender does not contain unit rates — set suggestedUnitRate to 0 so the user explicitly supplies pricing! Preserve exact descriptions, units, and quantities from the tender.`,
            prompt: `Extract BOQ / Pricing Schedule lines and payment terms from:\n\n${combinedText.slice(0, 36000)}`,
            thinkingLevel: ThinkingLevel.MEDIUM,
            responseSchema: {
                type: Type.OBJECT,
                properties: {
                    paymentTerms: { type: Type.STRING },
                    items: {
                        type: Type.ARRAY,
                        items: {
                            type: Type.OBJECT,
                            properties: {
                                code: { type: Type.STRING },
                                description: { type: Type.STRING },
                                unit: { type: Type.STRING },
                                quantity: { type: Type.NUMBER },
                                suggestedUnitRate: { type: Type.NUMBER },
                                confidence: { type: Type.NUMBER }
                            }
                        }
                    }
                }
            }
        })

        if (res.paymentTerms) paymentTerms = res.paymentTerms
        extractedItems = (res.items || []).map((item, index) => {
            const qty = Math.max(0, Number(item.quantity || 1))
            const rate = Math.max(0, Number(item.suggestedUnitRate || 0))
            return {
                id: `boq-${index + 1}`,
                code: item.code || `${index + 1}.0`,
                description: item.description,
                unit: item.unit || 'ea',
                quantity: qty,
                unitRate: rate,
                labourCost: 0,
                materialCost: 0,
                equipmentCost: 0,
                subcontractorCost: 0,
                lineTotal: round2(qty * rate),
                confidence: Number(item.confidence ?? 0.85)
            }
        })
    }

    if (extractedItems.length === 0) {
        extractedItems = [
            {
                id: 'boq-1',
                code: '1.1',
                description: `${detail.tender.title} — Primary Scope Deliverable (Confirm BOQ breakdown)`,
                unit: 'lump sum',
                quantity: 1,
                unitRate: 0,
                labourCost: 0,
                materialCost: 0,
                equipmentCost: 0,
                subcontractorCost: 0,
                lineTotal: 0,
                confidence: 0.65
            }
        ]
    }

    const saved = await savePricingSchedule({
        userId: params.userId,
        actorEmail: params.actorEmail,
        tenderId: params.tenderId,
        paymentTerms,
        lineItems: extractedItems
    })

    await recordAuditLog({
        userId: params.userId,
        actorEmail: params.actorEmail,
        entityType: 'tender_pricing',
        entityId: params.tenderId,
        action: 'extract_boq',
        details: { extractedCount: extractedItems.length }
    })

    return saved
}

export interface PriceScoutOption {
    supplierTier: string
    sourceNote: string
    estimatedUnitRateZar: number
    leadTime: string
    isVerifiedQuote: false
}

export async function scoutMarketPrices(params: {
    userId: string
    tenderId: number
    description: string
    unit: string
    quantity: number
    currentUnitRate?: number
}): Promise<{
    itemDescription: string
    disclaimer: string
    benchmarks: PriceScoutOption[]
    rfqTemplate: string
}> {
    const detail = await getTenderDetail(params.userId, params.tenderId)
    const profile = await getOrCreateProfile(params.userId, detail.tender.companyId)
    const desc = cleanText(params.description, 260) || 'BOQ Line Item'
    const unit = cleanText(params.unit, 40) || 'ea'
    const qty = Math.max(1, Number(params.quantity || 1))
    const anchor = Math.max(0, Number(params.currentUnitRate || 0))

    let benchmarks: PriceScoutOption[] = []

    if (process.env.GEMINI_API_KEY) {
        try {
            const res = await generateStructuredJson<{
                benchmarks: Array<{ supplierTier: string; sourceNote: string; estimatedUnitRateZar: number; leadTime: string }>
            }>({
                systemInstruction: `You are a South African procurement & QS cost estimator.
CRITICAL TRANSPARENCY RULE: You are providing non-binding ZAR market benchmark ranges ONLY — never claim these are live supplier quotes. Always keep numbers realistic for South African commercial/public procurement (ZAR excl. VAT).`,
                prompt: `Tender: ${detail.tender.title} (${detail.tender.issuingOrganization || 'South Africa'})
Item: ${desc}
Unit: ${unit} | Quantity: ${qty}${anchor > 0 ? ` | Current Estimate: R ${anchor}` : ''}
Provide 3 ZAR unit rate benchmarks (Low / Trade Wholesale, Mid / National Distributor, High / Spec-Compliant Turnkey).`,
                thinkingLevel: ThinkingLevel.LOW,
                responseSchema: {
                    type: Type.OBJECT,
                    properties: {
                        benchmarks: {
                            type: Type.ARRAY,
                            items: {
                                type: Type.OBJECT,
                                properties: {
                                    supplierTier: { type: Type.STRING },
                                    sourceNote: { type: Type.STRING },
                                    estimatedUnitRateZar: { type: Type.NUMBER },
                                    leadTime: { type: Type.STRING }
                                }
                            }
                        }
                    }
                }
            })
            benchmarks = (res.benchmarks || []).slice(0, 3).map((b) => ({
                supplierTier: cleanText(b.supplierTier, 100),
                sourceNote: cleanText(b.sourceNote, 180),
                estimatedUnitRateZar: Math.max(0, round2(Number(b.estimatedUnitRateZar || 0))),
                leadTime: cleanText(b.leadTime, 60),
                isVerifiedQuote: false as const
            }))
        } catch (err) {
            console.warn('Price scout fallback:', err)
        }
    }

    if (benchmarks.length === 0) {
        const base = anchor > 0 ? anchor : 1250
        benchmarks = [
            {
                supplierTier: 'Direct Trade / Bulk Tier',
                sourceNote: 'SA wholesale trade benchmark (confirm stock & delivery)',
                estimatedUnitRateZar: round2(base * 0.88),
                leadTime: '3–5 business days',
                isVerifiedQuote: false
            },
            {
                supplierTier: 'National Distributor Mid-Market',
                sourceNote: 'Standard commercial merchant benchmark',
                estimatedUnitRateZar: round2(base),
                leadTime: '2–4 business days',
                isVerifiedQuote: false
            },
            {
                supplierTier: 'OEM / SABS-Certified Spec Supply',
                sourceNote: 'Includes compliance cert / warranty documentation',
                estimatedUnitRateZar: round2(base * 1.18),
                leadTime: '5–10 business days',
                isVerifiedQuote: false
            }
        ]
    }

    const rfqTemplate = [
        `Subject: Request for Formal Quotation — ${desc} (Tender Ref: ${detail.tender.referenceNumber || `TND-${detail.tender.id}`})`,
        ``,
        `Good day,`,
        ``,
        `${profile.companyName || 'Our company'} is preparing a tender submission for ${
            detail.tender.issuingOrganization || 'the issuing authority'
        } (${detail.tender.title}).`,
        `Please provide an official written quotation (valid for ${
            detail.tender.closingDate ? `at least 60 days past ${detail.tender.closingDate}` : '90 days'
        }) for:`,
        `• Item: ${desc}`,
        `• Quantity: ${qty} ${unit}`,
        `• Required: Unit price (excl. & incl. 15% VAT), delivery lead time, and B-BBEE / compliance documentation where applicable.`,
        ``,
        `Kind regards,`,
        `${profile.contactEmail || 'Procurement Desk'}`
    ].join('\n')

    return {
        itemDescription: desc,
        disclaimer:
            'AI Market Benchmark Estimates only — obtain and log a formal written supplier quotation before locking your final bid price.',
        benchmarks,
        rfqTemplate
    }
}

export async function logSupplierQuoteRequest(params: {
    userId: string
    actorEmail: string
    tenderId: number
    itemName: string
    supplier: string
    contact: string
    amount: number
    sourceType?: 'upload' | 'verbal' | 'requested'
    notes?: string
}) {
    const existing = await getOrCreatePricingSchedule(params.userId, params.tenderId)
    const itemName = cleanText(params.itemName, 240)
    const supplier = cleanText(params.supplier, 180) || 'Pending Supplier'
    if (!itemName) throw new Error('Quotation item name is required.')

    const newQuote: PricingQuotationItem = {
        id: `qt-${Date.now()}`,
        itemName,
        supplier,
        contact: cleanText(params.contact, 180),
        amount: Math.max(0, round2(Number(params.amount || 0))),
        sourceType: assertAllowedEnum(params.sourceType, ['upload', 'verbal', 'requested'] as const, 'requested'),
        notes: params.notes ? cleanText(params.notes, 400) : undefined,
        createdAt: new Date().toISOString()
    }

    const updated = await savePricingSchedule({
        userId: params.userId,
        actorEmail: params.actorEmail,
        tenderId: params.tenderId,
        quotations: [newQuote, ...(existing.quotations || [])]
    })

    return { quote: newQuote, schedule: updated }
}

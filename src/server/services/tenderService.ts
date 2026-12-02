import { and, desc, eq } from 'drizzle-orm'
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import { db } from '../../db/index.ts'
import {
    tenderAnalyses,
    tenderExports,
    tenderFiles,
    tenderFormFields,
    tenders,
    type DisqualificationFlagItem,
    type EvaluationCriteriaJson,
    type ExportManifestItem,
    type MandatoryRequirementItem,
    type RequiredReturnableItem,
    type StrategicAdviceItem,
    type TenderBriefingJson
} from '../../db/schema.ts'
import { GEMINI_TEXT_MODEL, generateStructuredJson, generateTextContent, ThinkingLevel, Type } from '../lib/gemini.ts'
import { cleanText } from '../lib/security.ts'
import { readStorageFile, saveStorageFile, deleteStorageFile } from '../lib/storage.ts'
import { recordAuditLog } from './auditService.ts'
import { parseUploadedDocument } from './documentParser.ts'
import {
    buildZipArchive,
    fillAcroFormPdf,
    generateChecklistPdf,
    generateReturnablePdf,
    generateTechnicalProposalDocx,
    mergePdfBuffers
} from './exportGenerators.ts'
import { retrieveRelevantVaultChunks } from './ragService.ts'
import { computeVaultComplianceCoverage, getOrCreateProfile, listVaultDocuments, updateCompanyProfile } from './vaultService.ts'

const LOW_CONFIDENCE_THRESHOLD = 0.8

export async function listTenders(userId: string) {
    try {
        const activeProfile = await getOrCreateProfile(userId)
        const rows = await db
            .select()
            .from(tenders)
            .where(and(eq(tenders.userId, userId), eq(tenders.companyId, activeProfile.id)))
            .orderBy(desc(tenders.createdAt))

        const analyses = await db.select().from(tenderAnalyses).where(eq(tenderAnalyses.userId, userId))

        const analysisByTender = new Map(analyses.map((a) => [a.tenderId, a]))

        return rows.map((t) => {
            const a = analysisByTender.get(t.id)
            return {
                ...t,
                winProbability: a?.winProbability ?? null,
                redFlagCount: a?.disqualificationRedFlags?.length ?? 0,
                analysisStatus: a?.status ?? 'none'
            }
        })
    } catch (error) {
        console.error('Failed to list tenders:', error)
        throw new Error('Failed to load tenders.', { cause: error })
    }
}

export async function getTenderDetail(userId: string, tenderId: number) {
    const [tender] = await db
        .select()
        .from(tenders)
        .where(and(eq(tenders.id, tenderId), eq(tenders.userId, userId)))
        .limit(1)

    if (!tender) {
        throw new Error('Tender not found.')
    }

    const files = await db
        .select()
        .from(tenderFiles)
        .where(and(eq(tenderFiles.tenderId, tenderId), eq(tenderFiles.userId, userId)))

    const [analysis] = await db
        .select()
        .from(tenderAnalyses)
        .where(and(eq(tenderAnalyses.tenderId, tenderId), eq(tenderAnalyses.userId, userId)))
        .limit(1)

    const formFields = await db
        .select()
        .from(tenderFormFields)
        .where(and(eq(tenderFormFields.tenderId, tenderId), eq(tenderFormFields.userId, userId)))

    const exports = await db
        .select()
        .from(tenderExports)
        .where(and(eq(tenderExports.tenderId, tenderId), eq(tenderExports.userId, userId)))
        .orderBy(desc(tenderExports.createdAt))

    return {
        tender,
        files,
        analysis: analysis ?? null,
        formFields: formFields.sort((a, b) => a.fieldOrder - b.fieldOrder),
        exports
    }
}

export async function createTenderWithFiles(params: {
    userId: string
    actorEmail: string
    title?: string
    referenceNumber?: string
    issuingOrganization?: string
    category?: string
    closingDate?: string
    files: Express.Multer.File[]
}) {
    const initialTitle = params.title?.trim() || params.files[0]?.originalname.replace(/\.[^.]+$/, '') || 'Untitled Tender'
    const activeProfile = await getOrCreateProfile(params.userId)

    const [tender] = await db
        .insert(tenders)
        .values({
            userId: params.userId,
            companyId: activeProfile.id,
            title: initialTitle,
            referenceNumber: params.referenceNumber?.trim() || '',
            issuingOrganization: params.issuingOrganization?.trim() || '',
            category: params.category || 'services',
            closingDate: params.closingDate || '',
            status: 'parsing',
            processingProgress: 15,
            processingStage: 'Storing tender files'
        })
        .returning()

    const fileOutputs: Array<{ extractedText: string; confidence: number }> = []

    for (let i = 0; i < params.files.length; i++) {
        const file = params.files[i]
        const progress = 20 + Math.round(((i + 1) / Math.max(1, params.files.length)) * 55)
        await db
            .update(tenders)
            .set({
                processingProgress: progress,
                processingStage: `Parsing ${file.originalname} (${i + 1}/${params.files.length})`,
                updatedAt: new Date()
            })
            .where(eq(tenders.id, tender.id))

        const storageKey = await saveStorageFile({
            userId: params.userId,
            namespace: 'tenders',
            fileName: file.originalname,
            buffer: file.buffer
        })

        try {
            const parsed = await parseUploadedDocument({
                buffer: file.buffer,
                fileName: file.originalname,
                mimeType: file.mimetype
            })

            await db.insert(tenderFiles).values({
                tenderId: tender.id,
                userId: params.userId,
                fileName: file.originalname,
                mimeType: file.mimetype,
                fileSize: file.size,
                storageKey,
                parseStatus: 'parsed',
                pageCount: parsed.pageCount,
                extractionConfidence: parsed.extractionConfidence,
                requiresManualReview: parsed.requiresManualReview,
                reviewNotes: parsed.reviewNotes,
                parsedElements: parsed.parsedElements,
                extractedText: parsed.extractedText
            })

            fileOutputs.push({
                extractedText: parsed.extractedText,
                confidence: parsed.extractionConfidence
            })
        } catch (error) {
            await db.insert(tenderFiles).values({
                tenderId: tender.id,
                userId: params.userId,
                fileName: file.originalname,
                mimeType: file.mimetype,
                fileSize: file.size,
                storageKey,
                parseStatus: 'failed',
                pageCount: 0,
                extractionConfidence: 0,
                requiresManualReview: true,
                reviewNotes: 'Parsing encountered an error — review manually.',
                errorMessage: error instanceof Error ? error.message : 'Parse error'
            })
        }
    }

    // Extract tender metadata via Gemini if text was parsed
    const combinedText = fileOutputs.map((f) => f.extractedText).join('\n\n')
    const avgConfidence = fileOutputs.length > 0 ? fileOutputs.reduce((sum, f) => sum + f.confidence, 0) / fileOutputs.length : 0

    let extractedMeta: {
        tenderNumber?: string
        issuingOrganization?: string
        closingDate?: string
        briefingSession?: string
        submissionMethod?: string
        evaluationSystem?: string
        requiredReturnables?: string[]
    } = {}

    if (combinedText.trim().length > 30 && process.env.GEMINI_API_KEY) {
        try {
            await db
                .update(tenders)
                .set({
                    processingProgress: 85,
                    processingStage: 'Extracting tender metadata',
                    updatedAt: new Date()
                })
                .where(eq(tenders.id, tender.id))

            extractedMeta = await generateStructuredJson({
                systemInstruction:
                    'Extract exact tender metadata from the provided tender text. If a field is not explicitly stated, return an empty string. Never invent dates or tender numbers.',
                prompt: `Extract metadata from this tender document excerpt:\n\n${combinedText.slice(0, 35000)}`,
                responseSchema: {
                    type: Type.OBJECT,
                    properties: {
                        tenderNumber: { type: Type.STRING },
                        issuingOrganization: { type: Type.STRING },
                        closingDate: { type: Type.STRING },
                        briefingSession: { type: Type.STRING },
                        submissionMethod: { type: Type.STRING },
                        evaluationSystem: { type: Type.STRING },
                        requiredReturnables: {
                            type: Type.ARRAY,
                            items: { type: Type.STRING }
                        }
                    }
                },
                thinkingLevel: ThinkingLevel.LOW
            })
        } catch (error) {
            console.warn('Metadata extraction skipped:', error)
        }
    }

    const [updatedTender] = await db
        .update(tenders)
        .set({
            referenceNumber: params.referenceNumber?.trim() || extractedMeta.tenderNumber || tender.referenceNumber,
            issuingOrganization: params.issuingOrganization?.trim() || extractedMeta.issuingOrganization || tender.issuingOrganization,
            closingDate: params.closingDate?.trim() || extractedMeta.closingDate || tender.closingDate,
            briefingDate: extractedMeta.briefingSession || '',
            submissionMethod: extractedMeta.submissionMethod || '',
            extractionConfidence: Number(avgConfidence.toFixed(2)),
            metadata: extractedMeta,
            status: 'parsed',
            processingProgress: 100,
            processingStage: 'Parsed & ready for compliance analysis',
            updatedAt: new Date()
        })
        .where(eq(tenders.id, tender.id))
        .returning()

    await recordAuditLog({
        userId: params.userId,
        actorEmail: params.actorEmail,
        entityType: 'tender',
        entityId: updatedTender.id,
        action: 'upload',
        details: {
            title: updatedTender.title,
            fileCount: params.files.length,
            extractionConfidence: updatedTender.extractionConfidence
        }
    })

    return updatedTender
}

export async function analyzeTender(params: { userId: string; actorEmail: string; tenderId: number }) {
    const detail = await getTenderDetail(params.userId, params.tenderId)
    const fullText = detail.files.map((f) => `--- FILE: ${f.fileName} ---\n${f.extractedText || ''}`).join('\n\n')

    if (!fullText.trim()) {
        throw new Error('No parsed text available in tender files. Please upload readable documents.')
    }

    await db
        .update(tenders)
        .set({
            status: 'analyzing',
            processingProgress: 35,
            processingStage: 'Cross-referencing Company Knowledge Vault & analyzing requirements',
            updatedAt: new Date()
        })
        .where(eq(tenders.id, params.tenderId))

    const profile = await getOrCreateProfile(params.userId, detail.tender.companyId)
    const vaultDocs = await listVaultDocuments(params.userId, profile.id)
    const coverage = await computeVaultComplianceCoverage(params.userId, profile.id)
    const ragChunks = await retrieveRelevantVaultChunks({
        userId: params.userId,
        companyId: profile.id,
        query: `${detail.tender.title} ${detail.tender.category} mandatory requirements experience certifications`,
        topK: 10
    })

    const vaultSummary = {
        companyName: profile.companyName,
        registrationNumber: profile.registrationNumber,
        taxPin: profile.taxPin ? 'Present' : 'Missing',
        taxComplianceStatus: profile.taxComplianceStatus,
        taxExpiryDate: profile.taxExpiryDate,
        csdNumber: profile.csdNumber || 'Missing',
        csdStatus: profile.csdStatus,
        bbbeeLevel: profile.bbbeeLevel || 'Missing',
        bbbeeExpiryDate: profile.bbbeeExpiryDate,
        cidbGrading: profile.cidbGrading || 'Not specified',
        directorsCount: profile.directors?.length ?? 0,
        referencesCount: profile.projectReferences?.length ?? 0,
        teamCount: profile.teamMembers?.length ?? 0,
        documents: vaultDocs
            .filter((d) => d.status !== 'superseded')
            .map((d) => ({
                category: d.category,
                title: d.title,
                status: d.computedStatus,
                verified: d.verified,
                expiryDate: d.expiryDate
            })),
        ragEvidence: ragChunks.map((c) => ({
            source: c.metadata?.title || c.sourceType,
            excerpt: c.content.slice(0, 320)
        }))
    }

    interface AiAnalysisResponse {
        briefing: TenderBriefingJson
        mandatoryRequirements: MandatoryRequirementItem[]
        disqualificationRedFlags: DisqualificationFlagItem[]
        evaluationCriteria: EvaluationCriteriaJson
        strategicAdvice: Array<Omit<StrategicAdviceItem, 'userDecision'>>
        requiredReturnables: Array<Omit<RequiredReturnableItem, 'status'>>
        winProbability: number
        winFactors: Array<{ factor: string; impact: number; note?: string }>
    }

    const aiAnalysis = await generateStructuredJson<AiAnalysisResponse>({
        systemInstruction: `You are Autom8's Principal Tender Compliance & Bid Advisory Engine (South African & international procurement specialist).
Rules:
1. Ground EVERY requirement, evaluation criterion, and strategic recommendation strictly in the parsed tender text and the provided Company Knowledge Vault state.
2. NEVER fabricate vault documents, certifications, or experience. If a document is missing or expired in the Vault, flag it clearly.
3. Every mandatory requirement and strategic recommendation MUST cite a specific sourcePage and sourceClause/sourceSection from the tender text.
4. Separate verified tender requirements from AI strategic advice.
5. Classify requirements cleanly as: mandatory | conditional | recommended | confirmation_required.`,
        prompt: `Analyze the following tender against the user's Company Knowledge Vault.

COMPANY KNOWLEDGE VAULT:
${JSON.stringify(vaultSummary, null, 2)}

PARSED TENDER DOCUMENT:
${fullText.slice(0, 110000)}`,
        thinkingLevel: ThinkingLevel.MEDIUM,
        responseSchema: {
            type: Type.OBJECT,
            properties: {
                briefing: {
                    type: Type.OBJECT,
                    properties: {
                        tenderSummary: { type: Type.STRING },
                        keyDates: {
                            type: Type.ARRAY,
                            items: {
                                type: Type.OBJECT,
                                properties: {
                                    label: { type: Type.STRING },
                                    date: { type: Type.STRING },
                                    sourcePage: { type: Type.INTEGER }
                                }
                            }
                        },
                        mandatoryBriefingSession: {
                            type: Type.OBJECT,
                            properties: {
                                required: { type: Type.BOOLEAN },
                                date: { type: Type.STRING },
                                venue: { type: Type.STRING },
                                sourcePage: { type: Type.INTEGER }
                            }
                        },
                        submissionInstructions: {
                            type: Type.ARRAY,
                            items: { type: Type.STRING }
                        }
                    }
                },
                mandatoryRequirements: {
                    type: Type.ARRAY,
                    items: {
                        type: Type.OBJECT,
                        properties: {
                            id: { type: Type.STRING },
                            category: { type: Type.STRING },
                            requirement: { type: Type.STRING },
                            classification: { type: Type.STRING },
                            satisfied: { type: Type.BOOLEAN },
                            severity: { type: Type.STRING },
                            vaultEvidence: { type: Type.STRING },
                            sourcePage: { type: Type.INTEGER },
                            sourceClause: { type: Type.STRING },
                            note: { type: Type.STRING }
                        }
                    }
                },
                disqualificationRedFlags: {
                    type: Type.ARRAY,
                    items: {
                        type: Type.OBJECT,
                        properties: {
                            id: { type: Type.STRING },
                            severity: { type: Type.STRING },
                            issue: { type: Type.STRING },
                            missingOrExpiredItem: { type: Type.STRING },
                            recommendation: { type: Type.STRING },
                            sourcePage: { type: Type.INTEGER },
                            sourceClause: { type: Type.STRING }
                        }
                    }
                },
                evaluationCriteria: {
                    type: Type.OBJECT,
                    properties: {
                        method: { type: Type.STRING },
                        functionalityThreshold: { type: Type.NUMBER },
                        twoEnvelopeProcess: { type: Type.BOOLEAN },
                        pricePreferenceSplit: { type: Type.STRING },
                        specificGoalsNotes: { type: Type.STRING },
                        breakdown: {
                            type: Type.ARRAY,
                            items: {
                                type: Type.OBJECT,
                                properties: {
                                    criterion: { type: Type.STRING },
                                    weight: { type: Type.NUMBER },
                                    maxPoints: { type: Type.NUMBER },
                                    minimumScore: { type: Type.NUMBER },
                                    notes: { type: Type.STRING },
                                    sourcePage: { type: Type.INTEGER }
                                }
                            }
                        }
                    }
                },
                strategicAdvice: {
                    type: Type.ARRAY,
                    items: {
                        type: Type.OBJECT,
                        properties: {
                            id: { type: Type.STRING },
                            priority: { type: Type.STRING },
                            area: { type: Type.STRING },
                            recommendation: { type: Type.STRING },
                            rationale: { type: Type.STRING },
                            sourcePage: { type: Type.INTEGER },
                            sourceSection: { type: Type.STRING }
                        }
                    }
                },
                requiredReturnables: {
                    type: Type.ARRAY,
                    items: {
                        type: Type.OBJECT,
                        properties: {
                            formCode: { type: Type.STRING },
                            name: { type: Type.STRING },
                            mandatory: { type: Type.BOOLEAN },
                            orderIndex: { type: Type.INTEGER },
                            sourcePage: { type: Type.INTEGER }
                        }
                    }
                },
                winProbability: { type: Type.INTEGER },
                winFactors: {
                    type: Type.ARRAY,
                    items: {
                        type: Type.OBJECT,
                        properties: {
                            factor: { type: Type.STRING },
                            impact: { type: Type.NUMBER },
                            note: { type: Type.STRING }
                        }
                    }
                }
            }
        }
    })

    const adviceWithDecision: StrategicAdviceItem[] = (aiAnalysis.strategicAdvice || []).map((item) => ({
        ...item,
        userDecision: 'pending'
    }))

    const returnables: RequiredReturnableItem[] = (aiAnalysis.requiredReturnables || []).map((r, idx) => ({
        ...r,
        orderIndex: r.orderIndex ?? idx + 1,
        status: 'needs_review'
    }))

    const coverageSummary = {
        required: coverage.summary.mandatoryTotal,
        present: coverage.summary.mandatoryPresent,
        expired: coverage.summary.expiredCount,
        missing: coverage.summary.missingMandatoryCount
    }

    const existingAnalysis = await db.select().from(tenderAnalyses).where(eq(tenderAnalyses.tenderId, params.tenderId)).limit(1)

    let savedAnalysis
    if (existingAnalysis[0]) {
        const [updated] = await db
            .update(tenderAnalyses)
            .set({
                status: 'ready',
                model: GEMINI_TEXT_MODEL,
                winProbability: Math.max(0, Math.min(100, aiAnalysis.winProbability ?? 0)),
                winFactors: aiAnalysis.winFactors ?? [],
                briefing: aiAnalysis.briefing,
                mandatoryRequirements: aiAnalysis.mandatoryRequirements ?? [],
                disqualificationRedFlags: aiAnalysis.disqualificationRedFlags ?? [],
                evaluationCriteria: aiAnalysis.evaluationCriteria,
                strategicAdvice: adviceWithDecision,
                requiredReturnables: returnables,
                coverageSummary,
                errorMessage: null,
                updatedAt: new Date()
            })
            .where(eq(tenderAnalyses.id, existingAnalysis[0].id))
            .returning()
        savedAnalysis = updated
    } else {
        const [inserted] = await db
            .insert(tenderAnalyses)
            .values({
                tenderId: params.tenderId,
                userId: params.userId,
                status: 'ready',
                model: GEMINI_TEXT_MODEL,
                winProbability: Math.max(0, Math.min(100, aiAnalysis.winProbability ?? 0)),
                winFactors: aiAnalysis.winFactors ?? [],
                briefing: aiAnalysis.briefing,
                mandatoryRequirements: aiAnalysis.mandatoryRequirements ?? [],
                disqualificationRedFlags: aiAnalysis.disqualificationRedFlags ?? [],
                evaluationCriteria: aiAnalysis.evaluationCriteria,
                strategicAdvice: adviceWithDecision,
                requiredReturnables: returnables,
                coverageSummary
            })
            .returning()
        savedAnalysis = inserted
    }

    await db
        .update(tenders)
        .set({
            status: 'analyzed',
            processingProgress: 100,
            processingStage: 'Compliance briefing ready',
            updatedAt: new Date()
        })
        .where(eq(tenders.id, params.tenderId))

    await recordAuditLog({
        userId: params.userId,
        actorEmail: params.actorEmail,
        entityType: 'tender_analysis',
        entityId: savedAnalysis.id,
        action: 'analyze',
        details: {
            tenderId: params.tenderId,
            winProbability: savedAnalysis.winProbability,
            redFlags: savedAnalysis.disqualificationRedFlags?.length ?? 0
        }
    })

    return savedAnalysis
}

export async function updateAdviceDecision(params: {
    userId: string
    actorEmail: string
    tenderId: number
    adviceId: string
    decision: 'pending' | 'accepted' | 'rejected' | 'edited'
    recommendation?: string
    userFeedback?: string
}) {
    const [analysis] = await db
        .select()
        .from(tenderAnalyses)
        .where(and(eq(tenderAnalyses.tenderId, params.tenderId), eq(tenderAnalyses.userId, params.userId)))
        .limit(1)

    if (!analysis) {
        throw new Error('Tender analysis not found.')
    }

    const nextAdvice = (analysis.strategicAdvice || []).map((item) => {
        if (item.id !== params.adviceId) return item
        return {
            ...item,
            userDecision: params.decision,
            ...(params.recommendation !== undefined ? { recommendation: params.recommendation } : {}),
            ...(params.userFeedback !== undefined ? { userFeedback: params.userFeedback } : {})
        }
    })

    const [updated] = await db
        .update(tenderAnalyses)
        .set({ strategicAdvice: nextAdvice, updatedAt: new Date() })
        .where(eq(tenderAnalyses.id, analysis.id))
        .returning()

    await recordAuditLog({
        userId: params.userId,
        actorEmail: params.actorEmail,
        entityType: 'tender_analysis',
        entityId: analysis.id,
        action: `advice_${params.decision}`,
        details: { adviceId: params.adviceId, feedback: params.userFeedback }
    })

    return updated
}

export async function autofillTenderForms(params: { userId: string; actorEmail: string; tenderId: number }) {
    const detail = await getTenderDetail(params.userId, params.tenderId)
    const profile = await getOrCreateProfile(params.userId, detail.tender.companyId)
    const fullText = detail.files.map((f) => f.extractedText || '').join('\n\n')

    const ragChunks = await retrieveRelevantVaultChunks({
        userId: params.userId,
        companyId: profile.id,
        query: `${detail.tender.title} technical methodology approach past projects key personnel`,
        topK: 8
    })

    let draftedMethodology = ''
    let draftedTeamPlan = ''
    if (ragChunks.length > 0 && process.env.GEMINI_API_KEY) {
        try {
            const ragContext = ragChunks
                .map((c, idx) => `[Source ${idx + 1}: ${c.metadata?.title || c.sourceType}]\n${c.content}`)
                .join('\n\n')

            const drafted = await generateStructuredJson<{
                technicalMethodology: string
                teamDeploymentPlan: string
            }>({
                systemInstruction: `Draft concise, evidence-backed tender responses strictly from the provided Company Knowledge Vault RAG snippets.
CRITICAL: NEVER invent projects, certifications, qualifications, or facts not present in the Vault context. If vault evidence is insufficient, explicitly indicate "[Verify & expand with specific project details]".`,
                prompt: `Tender: ${detail.tender.title} (${detail.tender.referenceNumber})
Issuing Entity: ${detail.tender.issuingOrganization}

Tender Excerpt:
${fullText.slice(0, 22000)}

Verified Company Knowledge Vault Snippets:
${ragContext}`,
                responseSchema: {
                    type: Type.OBJECT,
                    properties: {
                        technicalMethodology: { type: Type.STRING },
                        teamDeploymentPlan: { type: Type.STRING }
                    }
                },
                thinkingLevel: ThinkingLevel.LOW
            })
            draftedMethodology = drafted.technicalMethodology || ''
            draftedTeamPlan = drafted.teamDeploymentPlan || ''
        } catch (error) {
            console.warn('RAG proposal drafting error:', error)
        }
    }

    const findSnippet = (keyword: string): { snippet: string; page: number } => {
        for (const file of detail.files) {
            const pages = file.parsedElements?.pages || []
            for (const p of pages) {
                const idx = p.text.toLowerCase().indexOf(keyword.toLowerCase())
                if (idx >= 0) {
                    const start = Math.max(0, idx - 80)
                    return {
                        snippet: p.text
                            .slice(start, start + 340)
                            .replace(/\s+/g, ' ')
                            .trim(),
                        page: p.pageNumber
                    }
                }
            }
        }
        return {
            snippet: detail.files[0]?.parsedElements?.pages?.[0]?.text?.slice(0, 280) || '',
            page: 1
        }
    }

    const makeField = (input: {
        formType: string
        formLabel: string
        fieldKey: string
        label: string
        value?: string | null
        source: string
        sourceDocument?: string
        keyword: string
        mandatory?: boolean
        confidenceIfPresent?: number
    }) => {
        const val = (input.value ?? '').trim()
        const hasVal = val.length > 0
        const confidence = hasVal ? input.confidenceIfPresent ?? 0.94 : 0
        const status = !hasVal ? 'missing' : confidence < LOW_CONFIDENCE_THRESHOLD ? 'needs_review' : 'auto_filled'
        const { snippet, page } = findSnippet(input.keyword)
        return {
            formType: input.formType,
            formLabel: input.formLabel,
            fieldKey: input.fieldKey,
            label: input.label,
            value: val,
            aiSuggestedValue: val,
            source: input.source,
            sourceDocument: input.sourceDocument || 'Company Profile',
            sourcePage: page,
            originalSnippet: snippet,
            confidence,
            mandatory: input.mandatory ?? true,
            status
        }
    }

    const directorSummary = (profile.directors || [])
        .map(
            (d) =>
                `${d.name}${d.idNumber ? ` (ID: ${d.idNumber})` : ''}${d.ownershipPercent !== undefined ? ` - ${d.ownershipPercent}%` : ''}`
        )
        .join('; ')

    const bankSummary = profile.bankingDetails?.bankName
        ? `${profile.bankingDetails.bankName} | Branch: ${profile.bankingDetails.branchCode || 'N/A'} | Acc: ${
              profile.bankingDetails.accountNumber || 'N/A'
          }`
        : ''

    const sbd1Snippet = findSnippet('SBD 1')
    const sbd4Snippet = findSnippet('SBD 4')
    const sbd6Snippet = findSnippet('SBD 6.1')
    const pricingSnippet = findSnippet('Pricing')

    const rawFields = [
        // SBD 1: Invitation to Bid
        makeField({
            formType: 'SBD_1',
            formLabel: 'SBD 1: Invitation to Bid',
            fieldKey: 'sbd1_bid_number',
            label: 'Bid / Tender Number',
            value: detail.tender.referenceNumber,
            source: 'tender',
            sourceDocument: detail.files[0]?.fileName || 'Tender Document',
            keyword: detail.tender.referenceNumber || 'Bid'
        }),
        makeField({
            formType: 'SBD_1',
            formLabel: 'SBD 1: Invitation to Bid',
            fieldKey: 'sbd1_legal_name',
            label: 'Name of Bidder (Registered Legal Entity)',
            value: profile.companyName,
            source: 'vault:profile',
            keyword: 'Name of Bidder'
        }),
        makeField({
            formType: 'SBD_1',
            formLabel: 'SBD 1: Invitation to Bid',
            fieldKey: 'sbd1_registration_number',
            label: 'Company Registration Number (CIPC)',
            value: profile.registrationNumber,
            source: 'vault:profile',
            keyword: 'Registration'
        }),
        makeField({
            formType: 'SBD_1',
            formLabel: 'SBD 1: Invitation to Bid',
            fieldKey: 'sbd1_physical_address',
            label: 'Physical Street Address',
            value: profile.physicalAddress,
            source: 'vault:profile',
            keyword: 'Physical Address'
        }),
        makeField({
            formType: 'SBD_1',
            formLabel: 'SBD 1: Invitation to Bid',
            fieldKey: 'sbd1_vat_number',
            label: 'VAT Registration Number',
            value: profile.vatNumber,
            source: 'vault:profile',
            keyword: 'VAT',
            mandatory: false
        }),
        makeField({
            formType: 'SBD_1',
            formLabel: 'SBD 1: Invitation to Bid',
            fieldKey: 'sbd1_tax_pin',
            label: 'SARS Tax Compliance Status PIN',
            value: profile.taxPin,
            source: 'vault:profile',
            keyword: 'Tax',
            confidenceIfPresent: profile.taxComplianceStatus === 'compliant' ? 0.96 : 0.72
        }),
        makeField({
            formType: 'SBD_1',
            formLabel: 'SBD 1: Invitation to Bid',
            fieldKey: 'sbd1_csd_number',
            label: 'Central Supplier Database (CSD) MAAA Number',
            value: profile.csdNumber,
            source: 'vault:profile',
            keyword: 'CSD',
            confidenceIfPresent: profile.csdStatus === 'compliant' ? 0.97 : 0.75
        }),
        makeField({
            formType: 'SBD_1',
            formLabel: 'SBD 1: Invitation to Bid',
            fieldKey: 'sbd1_contact_email',
            label: 'Authorized Contact Email & Telephone',
            value:
                profile.contactEmail || profile.contactPhone
                    ? `${profile.contactEmail || ''} ${profile.contactPhone ? `(${profile.contactPhone})` : ''}`.trim()
                    : '',
            source: 'vault:profile',
            keyword: sbd1Snippet.snippet ? 'Telephone' : 'Contact'
        }),

        // SBD 4: Declaration of Interest
        makeField({
            formType: 'SBD_4',
            formLabel: 'SBD 4: Bidder’s Disclosure',
            fieldKey: 'sbd4_directors_list',
            label: 'Directors / Trustees / Members / Shareholders (Full Names & IDs)',
            value: directorSummary,
            source: 'vault:profile',
            keyword: sbd4Snippet.snippet ? 'SBD 4' : 'Director',
            confidenceIfPresent: (profile.directors?.length ?? 0) > 0 ? 0.9 : 0
        }),
        makeField({
            formType: 'SBD_4',
            formLabel: 'SBD 4: Bidder’s Disclosure',
            fieldKey: 'sbd4_state_employment_disclosure',
            label: 'Is any person connected with the bidder employed by the State? (Requires manual confirmation)',
            value: 'No — requires final signatory verification before signature',
            source: 'manual',
            sourceDocument: 'Statutory Declaration Rule',
            keyword: 'employed by the state',
            confidenceIfPresent: 0.65 // Intentionally < 0.80 so human confirms statutory declaration!
        }),
        makeField({
            formType: 'SBD_4',
            formLabel: 'SBD 4: Bidder’s Disclosure',
            fieldKey: 'sbd4_related_enterprises',
            label: 'Related Enterprises / Common Directorship Disclosure',
            value: 'None declared — confirm prior to signing',
            source: 'manual',
            sourceDocument: 'Statutory Declaration Rule',
            keyword: 'enterprise',
            confidenceIfPresent: 0.68
        }),

        // SBD 6.1: Preference Points Claim
        makeField({
            formType: 'SBD_6_1',
            formLabel: 'SBD 6.1: Preference Points Claim Form',
            fieldKey: 'sbd61_bbbee_level',
            label: 'B-BBEE Status Level of Contributor',
            value: profile.bbbeeLevel,
            source: 'vault:profile',
            keyword: sbd6Snippet.snippet ? 'B-BBEE' : 'Preference',
            confidenceIfPresent: profile.bbbeeExpiryDate ? 0.92 : 0.74
        }),
        makeField({
            formType: 'SBD_6_1',
            formLabel: 'SBD 6.1: Preference Points Claim Form',
            fieldKey: 'sbd61_bbbee_cert_no',
            label: 'B-BBEE Certificate / Sworn Affidavit Reference & Expiry',
            value: profile.bbbeeCertificateNumber
                ? `${profile.bbbeeCertificateNumber}${profile.bbbeeExpiryDate ? ` (Exp: ${profile.bbbeeExpiryDate})` : ''}`
                : '',
            source: 'vault:profile',
            keyword: 'Certificate'
        }),
        makeField({
            formType: 'SBD_6_1',
            formLabel: 'SBD 6.1: Preference Points Claim Form',
            fieldKey: 'sbd61_specific_goals_claim',
            label: 'Specific Goals Points Claimed (HDI / Youth / Women / Locality)',
            value: directorSummary ? `Ownership basis from director registry: ${directorSummary}` : '',
            source: 'vault:profile',
            keyword: 'Specific Goals',
            confidenceIfPresent: 0.72
        }),

        // Company Info & Banking
        makeField({
            formType: 'COMPANY_INFO',
            formLabel: 'Company Information & Banking Schedule',
            fieldKey: 'company_banking',
            label: 'Verified Banking Details (Bank, Branch Code, Account Number)',
            value: bankSummary,
            source: 'vault:profile',
            keyword: 'Bank'
        }),
        makeField({
            formType: 'COMPANY_INFO',
            formLabel: 'Company Information & Banking Schedule',
            fieldKey: 'company_cidb',
            label: 'CIDB Contractor Grading / Industry Accreditation',
            value: profile.cidbGrading,
            source: 'vault:profile',
            keyword: 'CIDB',
            mandatory: false,
            confidenceIfPresent: 0.88
        }),

        // Pricing Schedule
        makeField({
            formType: 'PRICING',
            formLabel: 'Pricing Schedule (SBD 3.1 / 3.3)',
            fieldKey: 'pricing_total_bid_amount',
            label: 'Total Firm Bid Price (Incl. VAT, ZAR)',
            value: '',
            source: 'manual',
            sourceDocument: 'Commercial Pricing Required',
            keyword: pricingSnippet.snippet ? 'Pricing' : 'Total',
            mandatory: true
        }),
        makeField({
            formType: 'PRICING',
            formLabel: 'Pricing Schedule (SBD 3.1 / 3.3)',
            fieldKey: 'pricing_validity_period',
            label: 'Bid Validity Period Confirmation (Days)',
            value: '90 days (verify against tender special conditions)',
            source: 'tender',
            keyword: 'validity',
            confidenceIfPresent: 0.74
        }),

        // Technical Methodology (RAG-drafted)
        makeField({
            formType: 'TECHNICAL',
            formLabel: 'Technical Methodology & Team Response (RAG)',
            fieldKey: 'tech_methodology_approach',
            label: 'Technical Methodology & Implementation Approach',
            value: draftedMethodology || profile.capabilityStatement,
            source: draftedMethodology ? 'rag' : 'vault:profile',
            sourceDocument: 'Knowledge Vault RAG Corpus',
            keyword: 'Methodology',
            confidenceIfPresent: draftedMethodology ? 0.78 : 0.65
        }),
        makeField({
            formType: 'TECHNICAL',
            formLabel: 'Technical Methodology & Team Response (RAG)',
            fieldKey: 'tech_key_personnel',
            label: 'Key Personnel & Track Record Summary',
            value:
                draftedTeamPlan ||
                (profile.teamMembers || []).map((t) => `${t.name} (${t.role}, ${t.yearsExperience ?? 0} yrs)`).join('; '),
            source: draftedTeamPlan ? 'rag' : 'vault:profile',
            sourceDocument: 'Knowledge Vault RAG Corpus',
            keyword: 'Personnel',
            confidenceIfPresent: draftedTeamPlan ? 0.78 : 0.7
        })
    ]

    // Add any AcroForm fields discovered in uploaded tender PDFs
    const existingKeys = new Set(rawFields.map((f) => f.fieldKey))
    for (const file of detail.files) {
        for (const acro of file.parsedElements?.acroFormFields || []) {
            const slug = `acro_${acro.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`.slice(0, 48)
            if (existingKeys.has(slug)) continue
            existingKeys.add(slug)

            let mappedValue = ''
            const lower = acro.name.toLowerCase()
            if (lower.includes('company') || lower.includes('bidder')) mappedValue = profile.companyName
            else if (lower.includes('reg')) mappedValue = profile.registrationNumber || ''
            else if (lower.includes('csd')) mappedValue = profile.csdNumber || ''
            else if (lower.includes('tax') || lower.includes('pin')) mappedValue = profile.taxPin || ''
            else if (lower.includes('vat')) mappedValue = profile.vatNumber || ''
            else if (lower.includes('email')) mappedValue = profile.contactEmail || ''
            else if (lower.includes('phone') || lower.includes('tel')) mappedValue = profile.contactPhone || ''

            rawFields.push(
                makeField({
                    formType: 'ANNEXURE',
                    formLabel: `PDF AcroForm Fields (${file.fileName})`,
                    fieldKey: slug,
                    label: acro.name,
                    value: mappedValue,
                    source: mappedValue ? 'vault:profile' : 'manual',
                    sourceDocument: file.fileName,
                    keyword: acro.name,
                    mandatory: false,
                    confidenceIfPresent: mappedValue ? 0.85 : 0
                })
            )
        }
    }

    // Replace previous fields for clean re-autofill
    await db.delete(tenderFormFields).where(and(eq(tenderFormFields.tenderId, params.tenderId), eq(tenderFormFields.userId, params.userId)))

    const inserted = await db
        .insert(tenderFormFields)
        .values(
            rawFields.map((f, idx) => ({
                ...f,
                tenderId: params.tenderId,
                userId: params.userId,
                fieldOrder: idx + 1
            }))
        )
        .returning()

    await db
        .update(tenders)
        .set({
            status: 'autofilled',
            processingStage: 'Returnables populated — ready for human review',
            updatedAt: new Date()
        })
        .where(eq(tenders.id, params.tenderId))

    await recordAuditLog({
        userId: params.userId,
        actorEmail: params.actorEmail,
        entityType: 'tender',
        entityId: params.tenderId,
        action: 'autofill',
        details: { fieldCount: inserted.length }
    })

    return inserted
}

export async function updateFormField(params: {
    userId: string
    actorEmail: string
    tenderId: number
    fieldId: number
    value?: string
    status?: 'approved' | 'edited' | 'rejected' | 'needs_review' | 'missing' | 'auto_filled'
}) {
    const [existing] = await db
        .select()
        .from(tenderFormFields)
        .where(
            and(
                eq(tenderFormFields.id, params.fieldId),
                eq(tenderFormFields.tenderId, params.tenderId),
                eq(tenderFormFields.userId, params.userId)
            )
        )
        .limit(1)

    if (!existing) {
        throw new Error('Form field not found.')
    }

    const nextValue = params.value !== undefined ? params.value : existing.value
    const nextStatus: string = params.status || (nextValue?.trim() ? 'edited' : 'missing')

    const [updated] = await db
        .update(tenderFormFields)
        .set({
            value: nextValue,
            status: nextStatus,
            ...(nextStatus === 'approved' ? { approvedBy: params.actorEmail, approvedAt: new Date(), confidence: 1 } : {}),
            updatedAt: new Date()
        })
        .where(eq(tenderFormFields.id, existing.id))
        .returning()

    await recordAuditLog({
        userId: params.userId,
        actorEmail: params.actorEmail,
        entityType: 'tender_form_field',
        entityId: updated.id,
        action: nextStatus,
        details: {
            tenderId: params.tenderId,
            fieldKey: updated.fieldKey,
            previousValue: existing.value,
            finalValue: updated.value,
            confidence: existing.confidence
        }
    })

    return updated
}

export async function regenerateFormFieldWithRag(params: {
    userId: string
    actorEmail: string
    tenderId: number
    fieldId: number
    instruction?: string
}) {
    const detail = await getTenderDetail(params.userId, params.tenderId)
    const field = detail.formFields.find((f) => f.id === params.fieldId)
    if (!field) {
        throw new Error('Form field not found.')
    }

    const chunks = await retrieveRelevantVaultChunks({
        userId: params.userId,
        companyId: detail.tender.companyId,
        query: `${field.label} ${detail.tender.title} ${params.instruction || ''}`,
        topK: 6
    })

    const ragContext = chunks.map((c, idx) => `[${idx + 1}. ${c.metadata?.title || c.sourceType}]: ${c.content}`).join('\n\n')

    const regenerated = await generateTextContent({
        systemInstruction:
            'You are drafting a single tender field/response strictly grounded in the provided Company Knowledge Vault context. Never fabricate credentials, projects, or compliance claims. Return plain text only.',
        prompt: `Tender: ${detail.tender.title} (${detail.tender.referenceNumber})
Field Label: ${field.label}
Current Value: ${field.value || '(empty)'}
Source Tender Snippet: ${field.originalSnippet || 'N/A'}
User Instruction: ${params.instruction || 'Improve clarity and align strictly with verified vault evidence.'}

Company Knowledge Vault Evidence:
${ragContext || 'No matching chunks found — state clearly what company evidence is needed.'}`,
        thinkingLevel: ThinkingLevel.LOW
    })

    const [updated] = await db
        .update(tenderFormFields)
        .set({
            value: regenerated,
            aiSuggestedValue: regenerated,
            source: 'rag',
            confidence: chunks.length > 0 ? 0.79 : 0.45,
            status: 'needs_review',
            updatedAt: new Date()
        })
        .where(eq(tenderFormFields.id, field.id))
        .returning()

    await recordAuditLog({
        userId: params.userId,
        actorEmail: params.actorEmail,
        entityType: 'tender_form_field',
        entityId: updated.id,
        action: 'regenerate',
        details: { tenderId: params.tenderId, fieldKey: updated.fieldKey }
    })

    return updated
}

export async function generateSubmissionExport(params: {
    userId: string
    actorEmail: string
    tenderId: number
    format: 'zip' | 'pdf'
    documentOrder?: string[]
    confirmPreSubmissionWarnings?: boolean
}) {
    const detail = await getTenderDetail(params.userId, params.tenderId)
    const profile = await getOrCreateProfile(params.userId, detail.tender.companyId)
    const vaultDocs = await listVaultDocuments(params.userId, profile.id)

    const missingMandatory = detail.formFields.filter((f) => f.mandatory && (!f.value?.trim() || f.status === 'missing'))
    const needsReviewFields = detail.formFields.filter((f) => f.status === 'needs_review')
    const expiredDocs = vaultDocs.filter((d) => d.status !== 'superseded' && d.computedStatus === 'expired')

    const checklist: Array<{
        item: string
        passed: boolean
        severity: 'blocker' | 'warning' | 'ok'
        detail?: string
    }> = [
        {
            item: 'All mandatory returnable fields populated',
            passed: missingMandatory.length === 0,
            severity: missingMandatory.length > 0 ? 'blocker' : 'ok',
            detail:
                missingMandatory.length > 0
                    ? `Missing: ${missingMandatory.map((f) => f.label).join(', ')}`
                    : 'All mandatory SBD and pricing fields have values.'
        },
        {
            item: 'Low-confidence AI fields reviewed & approved',
            passed: needsReviewFields.length === 0,
            severity: needsReviewFields.length > 0 ? 'warning' : 'ok',
            detail:
                needsReviewFields.length > 0
                    ? `${needsReviewFields.length} field(s) remain flagged for human verification.`
                    : 'All fields verified.'
        },
        {
            item: 'Company Knowledge Vault compliance documents valid (non-expired)',
            passed: expiredDocs.length === 0,
            severity: expiredDocs.length > 0 ? 'blocker' : 'ok',
            detail:
                expiredDocs.length > 0
                    ? `Expired: ${expiredDocs.map((d) => d.title).join(', ')}`
                    : 'No expired active compliance documents detected.'
        },
        {
            item: 'Physical / digital wet-signature step confirmed by bidder',
            passed: Boolean(params.confirmPreSubmissionWarnings),
            severity: params.confirmPreSubmissionWarnings ? 'ok' : 'warning',
            detail: 'Autom8 never auto-submits tenders. Sign SBD 1, SBD 4, and SBD 6.1 before lodging.'
        }
    ]

    const checklistPdf = await generateChecklistPdf({
        tenderTitle: detail.tender.title,
        referenceNumber: detail.tender.referenceNumber || '',
        checklist
    })

    const formGroups: Array<{ code: string; title: string; fileName: string }> = [
        { code: 'SBD_1', title: 'Invitation to Bid', fileName: '02_SBD_1_Invitation_to_Bid.pdf' },
        { code: 'SBD_4', title: 'Bidder Disclosure', fileName: '03_SBD_4_Declaration_of_Interest.pdf' },
        { code: 'SBD_6_1', title: 'Preference Points Claim', fileName: '04_SBD_6_1_Preference_Points.pdf' },
        { code: 'COMPANY_INFO', title: 'Company Information & Banking', fileName: '05_Company_Information_Schedule.pdf' },
        { code: 'PRICING', title: 'Pricing Schedule', fileName: '06_Pricing_Schedule.pdf' }
    ]

    // Respect user/tender requested document order when supplied
    const orderedFormGroups =
        params.documentOrder && params.documentOrder.length > 0
            ? [...formGroups].sort((a, b) => {
                  const ia = params.documentOrder!.indexOf(a.code)
                  const ib = params.documentOrder!.indexOf(b.code)
                  return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib)
              })
            : formGroups

    const zipEntries: Array<{ name: string; buffer: Buffer }> = [{ name: '01_PreSubmission_Checklist.pdf', buffer: checklistPdf }]
    const pdfBuffersToMerge: Buffer[] = [checklistPdf]
    const manifest: ExportManifestItem[] = [
        {
            order: 1,
            fileName: '01_PreSubmission_Checklist.pdf',
            formType: 'CHECKLIST',
            status: missingMandatory.length > 0 || expiredDocs.length > 0 ? 'warning' : 'ready'
        }
    ]

    for (const grp of orderedFormGroups) {
        const fields = detail.formFields
            .filter((f) => f.formType === grp.code)
            .map((f) => ({
                formType: f.formType,
                formLabel: f.formLabel,
                fieldKey: f.fieldKey,
                label: f.label,
                value: f.value || '',
                confidence: f.confidence,
                status: f.status,
                mandatory: f.mandatory,
                sourceDocument: f.sourceDocument || undefined
            }))

        const pdfBuf = await generateReturnablePdf({
            tenderTitle: detail.tender.title,
            referenceNumber: detail.tender.referenceNumber || '',
            issuingOrganization: detail.tender.issuingOrganization || '',
            formCode: grp.code.replace(/_/g, ' '),
            formTitle: grp.title,
            fields
        })

        zipEntries.push({ name: grp.fileName, buffer: pdfBuf })
        pdfBuffersToMerge.push(pdfBuf)

        const hasMissing = fields.some((f) => f.mandatory && !f.value.trim())
        const hasReview = fields.some((f) => f.status === 'needs_review')
        manifest.push({
            order: manifest.length + 1,
            fileName: grp.fileName,
            formType: grp.code,
            status: hasMissing ? 'incomplete' : hasReview ? 'warning' : 'ready'
        })
    }

    // Fill any uploaded AcroForm PDFs if present
    const fieldLookup: Record<string, string> = {}
    for (const f of detail.formFields) {
        if (f.value) fieldLookup[f.label] = f.value
    }
    for (const tf of detail.files) {
        if ((tf.parsedElements?.acroFormFields?.length ?? 0) > 0) {
            try {
                const origBuf = await readStorageFile(tf.storageKey)
                const { filledCount, pdfBuffer } = await fillAcroFormPdf(origBuf, fieldLookup)
                if (filledCount > 0) {
                    const filledName = `07_Filled_Original_${tf.fileName}`
                    zipEntries.push({ name: filledName, buffer: pdfBuffer })
                    pdfBuffersToMerge.push(pdfBuffer)
                    manifest.push({
                        order: manifest.length + 1,
                        fileName: filledName,
                        formType: 'ACROFORM',
                        status: 'ready',
                        notes: `Populated ${filledCount} AcroForm fields`
                    })
                }
            } catch (err) {
                console.warn('AcroForm fill skipped:', err)
            }
        }
    }

    // Technical Proposal DOCX
    const techFields = detail.formFields.filter((f) => f.formType === 'TECHNICAL')
    const docxBuffer = await generateTechnicalProposalDocx({
        tenderTitle: detail.tender.title,
        referenceNumber: detail.tender.referenceNumber || '',
        issuingOrganization: detail.tender.issuingOrganization || '',
        companyName: profile.companyName || '',
        capabilityStatement: profile.capabilityStatement || '',
        sections: techFields.map((tf) => ({
            title: tf.label,
            content: tf.value || '[Action Required: Complete section before submission]'
        })),
        checklistRows: checklist.map((c) => ({
            item: c.item,
            status: c.passed ? 'PASS' : c.severity.toUpperCase(),
            detail: c.detail || ''
        }))
    })
    zipEntries.push({ name: '08_Technical_Proposal.docx', buffer: docxBuffer })
    manifest.push({
        order: manifest.length + 1,
        fileName: '08_Technical_Proposal.docx',
        formType: 'TECHNICAL_DOCX',
        status: 'ready'
    })

    // Attach active supporting PDFs from Knowledge Vault
    for (const vdoc of vaultDocs.filter((d) => d.status !== 'superseded')) {
        try {
            const buf = await readStorageFile(vdoc.storageKey)
            const safeCat = vdoc.category.toUpperCase()
            const entryName = `09_Supporting_Documents/${safeCat}_v${vdoc.version}_${vdoc.fileName}`
            zipEntries.push({ name: entryName, buffer: buf })
            if (vdoc.mimeType === 'application/pdf' || vdoc.fileName.toLowerCase().endsWith('.pdf')) {
                pdfBuffersToMerge.push(buf)
            }
            manifest.push({
                order: manifest.length + 1,
                fileName: entryName,
                formType: `VAULT_${safeCat}`,
                status: vdoc.computedStatus === 'expired' ? 'warning' : 'ready',
                notes: vdoc.computedStatus === 'expired' ? 'Document expired — renew before submission' : undefined
            })
        } catch (err) {
            console.warn('Skipping missing vault file during export:', err)
        }
    }

    const manifestTxt = [
        `AUTOM8 SUBMISSION PACK MANIFEST`,
        `Tender: ${detail.tender.title} (${detail.tender.referenceNumber || 'N/A'})`,
        `Issuing Entity: ${detail.tender.issuingOrganization || 'N/A'}`,
        `Generated At: ${new Date().toISOString()}`,
        `Generated By: ${params.actorEmail}`,
        `Notice: Autom8 does not auto-submit tenders. Inspect all forms and apply authorized signatures before lodging.`,
        ``,
        `ORDERED PACKAGE CONTENTS:`,
        ...manifest.map(
            (m) => `${String(m.order).padStart(2, '0')}. [${m.status.toUpperCase()}] ${m.fileName}${m.notes ? ` — ${m.notes}` : ''}`
        )
    ].join('\n')

    zipEntries.push({ name: 'MANIFEST.txt', buffer: Buffer.from(manifestTxt, 'utf-8') })

    const safeRef = (detail.tender.referenceNumber || `tender_${detail.tender.id}`).replace(/[^a-zA-Z0-9_-]/g, '_')

    let outBuffer: Buffer
    let outFileName: string
    if (params.format === 'pdf') {
        outBuffer = await mergePdfBuffers(pdfBuffersToMerge)
        outFileName = `Autom8_${safeRef}_Merged_Submission.pdf`
    } else {
        outBuffer = await buildZipArchive(zipEntries)
        outFileName = `Autom8_${safeRef}_Submission_Pack.zip`
    }

    const storageKey = await saveStorageFile({
        userId: params.userId,
        namespace: 'exports',
        fileName: outFileName,
        buffer: outBuffer
    })

    const [savedExport] = await db
        .insert(tenderExports)
        .values({
            tenderId: params.tenderId,
            userId: params.userId,
            status: 'ready',
            exportFormat: params.format,
            fileName: outFileName,
            storageKey,
            manifest,
            preSubmissionChecklist: checklist
        })
        .returning()

    await db
        .update(tenders)
        .set({
            status: 'exported',
            processingStage: 'Submission pack generated',
            updatedAt: new Date()
        })
        .where(eq(tenders.id, params.tenderId))

    await recordAuditLog({
        userId: params.userId,
        actorEmail: params.actorEmail,
        entityType: 'tender_export',
        entityId: savedExport.id,
        action: 'export',
        details: {
            tenderId: params.tenderId,
            format: params.format,
            fileName: outFileName,
            itemsCount: manifest.length
        }
    })

    return savedExport
}

export async function downloadTenderExport(userId: string, tenderId: number, exportId: number) {
    const [exp] = await db
        .select()
        .from(tenderExports)
        .where(and(eq(tenderExports.id, exportId), eq(tenderExports.tenderId, tenderId), eq(tenderExports.userId, userId)))
        .limit(1)

    if (!exp) {
        throw new Error('Export package not found.')
    }

    const buffer = await readStorageFile(exp.storageKey)
    return { exportRecord: exp, buffer }
}

export async function deleteTenderRecord(userId: string, actorEmail: string, tenderId: number) {
    const detail = await getTenderDetail(userId, tenderId)
    for (const f of detail.files) {
        await deleteStorageFile(f.storageKey)
    }
    for (const e of detail.exports) {
        await deleteStorageFile(e.storageKey)
    }

    await db.delete(tenders).where(and(eq(tenders.id, tenderId), eq(tenders.userId, userId)))

    await recordAuditLog({
        userId,
        actorEmail,
        entityType: 'tender',
        entityId: tenderId,
        action: 'delete',
        details: { title: detail.tender.title }
    })
}

export async function getTenderFileDownload(userId: string, tenderId: number, fileId: number) {
    const [file] = await db
        .select()
        .from(tenderFiles)
        .where(and(eq(tenderFiles.id, fileId), eq(tenderFiles.tenderId, tenderId), eq(tenderFiles.userId, userId)))
        .limit(1)

    if (!file) {
        throw new Error('Tender source file not found.')
    }

    const buffer = await readStorageFile(file.storageKey)
    return { file, buffer }
}

export async function createSampleSaTender(userId: string, actorEmail: string) {
    const pdfDoc = await PDFDocument.create()
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica)
    const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold)

    // Page 1: SBD 1 Invitation to Bid (with fillable AcroForm + blank line slots for visual PDF testing)
    const p1 = pdfDoc.addPage([595.28, 841.89])
    const form = pdfDoc.getForm()

    p1.drawText('REPUBLIC OF SOUTH AFRICA — STANDARD BIDDING DOCUMENT (SBD 1)', {
        x: 48,
        y: 790,
        size: 11,
        font: bold,
        color: rgb(0.06, 0.09, 0.16)
    })
    p1.drawText('PART A: INVITATION TO BID — DEPARTMENT OF PUBLIC WORKS & INFRASTRUCTURE', {
        x: 48,
        y: 770,
        size: 9.5,
        font: bold,
        color: rgb(0.06, 0.46, 0.43)
    })
    p1.drawText('BID NUMBER: DPWI-GP-2026-044   CLOSING DATE: 2026-12-18   VALIDITY: 90 DAYS', {
        x: 48,
        y: 750,
        size: 9,
        font
    })
    p1.drawText('DESCRIPTION: Preventative HVAC, Electrical & Facilities Maintenance across Gauteng Precincts', {
        x: 48,
        y: 734,
        size: 9,
        font
    })

    const rows: Array<{ label: string; key: string; y: number }> = [
        { label: 'Name of Bidder (Registered Legal Entity):', key: 'company_name', y: 695 },
        { label: 'CIPC Registration Number:', key: 'registration_number', y: 655 },
        { label: 'Physical Street Address:', key: 'physical_address', y: 615 },
        { label: 'Postal / Billing Address:', key: 'postal_address', y: 575 },
        { label: 'Telephone / Mobile Number:', key: 'contact_phone', y: 535 },
        { label: 'E-mail Address:', key: 'contact_email', y: 495 },
        { label: 'VAT Registration Number:', key: 'vat_number', y: 455 },
        { label: 'SARS Tax Compliance PIN:', key: 'tax_pin', y: 415 },
        { label: 'CSD Supplier Number (MAAA):', key: 'csd_number', y: 375 },
        { label: 'B-BBEE Status Level of Contributor:', key: 'bbbee_level', y: 335 },
        { label: 'Authorised Signatory Name:', key: 'signatory_name', y: 295 }
    ]

    for (const row of rows) {
        p1.drawText(row.label, { x: 48, y: row.y, size: 9.5, font: bold })
        p1.drawText('____________________________________________________________', {
            x: 245,
            y: row.y - 2,
            size: 9.5,
            font,
            color: rgb(0.45, 0.5, 0.58)
        })
        const field = form.createTextField(row.key)
        field.addToPage(p1, { x: 245, y: row.y - 6, width: 300, height: 18, borderWidth: 0 })
    }

    p1.drawText('MANDATORY RETURNABLES: SBD 1, SBD 4, SBD 6.1, Valid SARS Tax PIN, Active CSD Report, B-BBEE Cert, COIDA.', {
        x: 48,
        y: 230,
        size: 8.5,
        font
    })
    p1.drawText('EVALUATION METHOD: 80/20 Preference Point System (Min 70% Functionality Threshold)', {
        x: 48,
        y: 214,
        size: 8.5,
        font
    })

    // Page 2: SBD 4, SBD 6.1 & Pricing Schedule (BOQ)
    const p2 = pdfDoc.addPage([595.28, 841.89])
    p2.drawText('SBD 4 — BIDDER DISCLOSURE & SBD 6.1 PREFERENCE POINTS CLAIM', {
        x: 48,
        y: 790,
        size: 11,
        font: bold
    })
    p2.drawText('1. List all Directors / Members / Shareholders & ID Numbers:', { x: 48, y: 762, size: 9.5, font })
    p2.drawText('______________________________________________________________________________', { x: 48, y: 742, size: 9, font })
    p2.drawText('2. Is any person connected with the bidder employed by the State?  [  ] YES   [  ] NO', { x: 48, y: 716, size: 9.5, font })
    p2.drawText('3. Total Bid Price (Incl. 15% VAT, ZAR): ________________________________________', { x: 48, y: 690, size: 9.5, font })

    p2.drawText('PRICING SCHEDULE (BILL OF QUANTITIES)', { x: 48, y: 645, size: 11, font: bold, color: rgb(0.06, 0.46, 0.43) })
    const boqLines = [
        '1.1 | Quarterly Preventative Chiller & AHU Servicing (12 Buildings) | quarter | 4 | R 0.00',
        '1.2 | Emergency Electrical Call-out & DB Compliance Certification | each | 24 | R 0.00',
        '1.3 | OHS Safety File, HIRA & Annual Medical Compliance Mobilisation | lump sum | 1 | R 0.00',
        '1.4 | Replacement Air Filters (MERV 13 Panel Set) | set | 48 | R 0.00'
    ]
    let py = 620
    for (const line of boqLines) {
        p2.drawText(line, { x: 48, y: py, size: 9, font })
        py -= 20
    }

    const bytes = await pdfDoc.save()
    const buf = Buffer.from(bytes)
    const fakeFile = {
        originalname: 'DPWI-GP-2026-044_Sample_SA_Tender.pdf',
        mimetype: 'application/pdf',
        size: buf.length,
        buffer: buf
    } as Express.Multer.File

    return createTenderWithFiles({
        userId,
        actorEmail,
        title: 'Preventative HVAC, Electrical & Facilities Maintenance (Gauteng Precincts)',
        referenceNumber: 'DPWI-GP-2026-044',
        issuingOrganization: 'Department of Public Works & Infrastructure',
        category: 'services',
        closingDate: '2026-12-18',
        files: [fakeFile]
    })
}

export async function toggleRequirementStatus(params: {
    userId: string
    actorEmail: string
    tenderId: number
    reqId: string
    satisfied: boolean
}) {
    const [analysis] = await db
        .select()
        .from(tenderAnalyses)
        .where(and(eq(tenderAnalyses.tenderId, params.tenderId), eq(tenderAnalyses.userId, params.userId)))
        .limit(1)
    if (!analysis) throw new Error('Tender analysis not found.')

    const next = (analysis.mandatoryRequirements || []).map((r) => (r.id === params.reqId ? { ...r, satisfied: params.satisfied } : r))

    const [updated] = await db
        .update(tenderAnalyses)
        .set({ mandatoryRequirements: next, updatedAt: new Date() })
        .where(eq(tenderAnalyses.id, analysis.id))
        .returning()

    await recordAuditLog({
        userId: params.userId,
        actorEmail: params.actorEmail,
        entityType: 'tender_analysis',
        entityId: analysis.id,
        action: params.satisfied ? 'requirement_completed' : 'requirement_reopened',
        details: { tenderId: params.tenderId, reqId: params.reqId }
    })

    return updated
}

export async function draftEligibleRequirements(params: { userId: string; actorEmail: string; tenderId: number }) {
    const detail = await getTenderDetail(params.userId, params.tenderId)
    if (!detail.analysis) throw new Error('Run AI analysis first before drafting requirement responses.')

    const profile = await getOrCreateProfile(params.userId, detail.tender.companyId)
    const reqs = [...(detail.analysis.mandatoryRequirements || [])]

    const updatedReqs = reqs.map((r) => {
        if (r.satisfied) return r
        const lower = `${r.category} ${r.requirement}`.toLowerCase()
        const needsHumanDoc = /(sign|wet|affidavit|certificate|pin|coida|insurance|csd|cipc|bank)/.test(lower)
        if (needsHumanDoc) {
            return {
                ...r,
                note: r.note || 'Requires verified Vault attachment or wet signature — AI will not fabricate compliance documents.'
            }
        }
        return {
            ...r,
            vaultEvidence:
                r.vaultEvidence ||
                (profile.capabilityStatement
                    ? `Drafted from ${profile.companyName || 'Company Profile'} capability & track record (review before approval).`
                    : 'AI draft note added — review and confirm factual accuracy.'),
            note: 'AI drafted compliance response note grounded in Company Profile. Verify before ticking complete.'
        }
    })

    const [updated] = await db
        .update(tenderAnalyses)
        .set({ mandatoryRequirements: updatedReqs, updatedAt: new Date() })
        .where(eq(tenderAnalyses.id, detail.analysis.id))
        .returning()

    await recordAuditLog({
        userId: params.userId,
        actorEmail: params.actorEmail,
        entityType: 'tender_analysis',
        entityId: detail.analysis.id,
        action: 'ai_draft_requirements',
        details: { tenderId: params.tenderId }
    })

    return updated
}

export async function importExpertRequirements(params: { userId: string; actorEmail: string; tenderId: number }) {
    const detail = await getTenderDetail(params.userId, params.tenderId)
    if (!detail.analysis) throw new Error('Run AI analysis first before importing library requirements.')

    const profile = await getOrCreateProfile(params.userId, detail.tender.companyId)
    const vaultDocs = await listVaultDocuments(params.userId, profile.id)
    const existing = detail.analysis.mandatoryRequirements || []
    const existingLower = new Set(existing.map((e) => e.requirement.toLowerCase()))

    const hasValidDoc = (cat: string) =>
        vaultDocs.some((d) => d.category === cat && d.status !== 'superseded' && d.computedStatus === 'active')

    const expertLibrary: MandatoryRequirementItem[] = [
        {
            id: `lib-sbd1-${Date.now()}`,
            category: 'Statutory Form',
            requirement: 'Completed and signed SBD 1 (Invitation to Bid & Tax Compliance PIN)',
            classification: 'mandatory',
            satisfied: Boolean(profile.taxPin && profile.companyName),
            severity: 'critical',
            vaultEvidence: profile.taxPin ? `Profile Tax PIN present (${profile.taxComplianceStatus})` : 'Missing Tax PIN in Vault',
            sourceClause: 'SA PPPFA Standard'
        },
        {
            id: `lib-sbd4-${Date.now()}`,
            category: 'Statutory Form',
            requirement: 'Signed SBD 4 Bidder’s Disclosure with all Director ID numbers',
            classification: 'confirmation_required',
            satisfied: false,
            severity: 'critical',
            vaultEvidence: `${profile.directors?.length || 0} director(s) listed in Vault — wet signature required`,
            sourceClause: 'SA PPPFA Standard'
        },
        {
            id: `lib-sbd61-${Date.now()}`,
            category: 'Preference Claim',
            requirement: 'SBD 6.1 Preference Points Claim + valid SANAS B-BBEE / CIPC Affidavit',
            classification: 'mandatory',
            satisfied: hasValidDoc('bbbee'),
            severity: 'major',
            vaultEvidence: hasValidDoc('bbbee') ? 'Active B-BBEE certificate in Vault' : 'Missing or expired B-BBEE certificate',
            sourceClause: 'PPPFA Regs 2022'
        },
        {
            id: `lib-csd-${Date.now()}`,
            category: 'Registration',
            requirement: 'Active National Treasury CSD Registration Report (MAAA Number & Tax Compliant)',
            classification: 'mandatory',
            satisfied: Boolean(profile.csdNumber) && hasValidDoc('csd'),
            severity: 'critical',
            vaultEvidence: profile.csdNumber ? `CSD ${profile.csdNumber}` : 'CSD summary missing in Vault',
            sourceClause: 'NT SCM Instruction'
        },
        {
            id: `lib-coida-${Date.now()}`,
            category: 'OHS & Insurance',
            requirement: 'Valid COIDA Letter of Good Standing (Compensation Commissioner)',
            classification: 'mandatory',
            satisfied: hasValidDoc('insurance'),
            severity: 'critical',
            vaultEvidence: hasValidDoc('insurance') ? 'Active COIDA / Insurance in Vault' : 'Upload valid COIDA certificate in Vault',
            sourceClause: 'OHS Act / COIDA'
        }
    ]

    const merged = [...existing]
    for (const item of expertLibrary) {
        const prefix = item.requirement.slice(0, 28).toLowerCase()
        const duplicate = Array.from(existingLower).some((e) => e.includes(prefix))
        if (!duplicate) merged.push(item)
    }

    const [updated] = await db
        .update(tenderAnalyses)
        .set({ mandatoryRequirements: merged, updatedAt: new Date() })
        .where(eq(tenderAnalyses.id, detail.analysis.id))
        .returning()

    return updated
}

export async function updateSubmissionChecklist(params: { userId: string; actorEmail: string; tenderId: number; checklist: boolean[] }) {
    await getTenderDetail(params.userId, params.tenderId)
    const normalized = [0, 1, 2, 3].map((i) => Boolean(params.checklist[i]))
    const [updated] = await db
        .update(tenders)
        .set({ submissionChecklist: normalized, updatedAt: new Date() })
        .where(and(eq(tenders.id, params.tenderId), eq(tenders.userId, params.userId)))
        .returning()

    await recordAuditLog({
        userId: params.userId,
        actorEmail: params.actorEmail,
        entityType: 'tender',
        entityId: params.tenderId,
        action: 'update_submission_checklist',
        details: { checklist: normalized }
    })

    return updated
}

export async function syncFieldToCompanyProfile(params: {
    userId: string
    actorEmail: string
    tenderId: number
    fieldKey: string
    value: string
}) {
    const detail = await getTenderDetail(params.userId, params.tenderId)
    const cleanVal = cleanText(params.value, 500)
    if (!cleanVal) throw new Error('Provide a non-empty value before syncing to your Company Profile.')

    const patch: Record<string, string> = {}
    const k = params.fieldKey.toLowerCase()
    if (k.includes('legal_name') || k === 'company_name') patch.companyName = cleanVal
    else if (k.includes('registration')) patch.registrationNumber = cleanVal
    else if (k.includes('physical_address')) patch.physicalAddress = cleanVal
    else if (k.includes('vat')) patch.vatNumber = cleanVal
    else if (k.includes('tax_pin')) patch.taxPin = cleanVal
    else if (k.includes('csd')) patch.csdNumber = cleanVal
    else if (k.includes('bbbee_level')) patch.bbbeeLevel = cleanVal
    else if (k.includes('cidb')) patch.cidbGrading = cleanVal
    else if (k.includes('email')) patch.contactEmail = cleanVal
    else if (k.includes('phone')) patch.contactPhone = cleanVal
    else throw new Error('This field is tender-specific and cannot be written directly to Company Profile.')

    const updatedProfile = await updateCompanyProfile(params.userId, params.actorEmail, patch, detail.tender.companyId)
    return { updatedProfile, syncedField: Object.keys(patch)[0] }
}

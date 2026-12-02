import { useCallback, useEffect, useState } from 'react'
import { AlertCircle, Calculator, Check, FileText, Plus, Printer, Save, Search, Sparkles, Trash2 } from 'lucide-react'
import type { ActiveRoute } from '../components/AppShell'
import { apiRequest } from '../lib/api'
import type { CompanyProfile, PriceScoutResult, PricingLineItem, PricingQuotationItem, PricingScheduleRecord } from '../types'

interface Props {
    tenderId: number
    onNavigate: (route: ActiveRoute) => void
    onTitleLoaded?: (title: string) => void
}

function formatZar(amount: number): string {
    return `R ${amount.toLocaleString('en-ZA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export function PricingWorkspaceView({ tenderId, onNavigate, onTitleLoaded }: Props) {
    const [tab, setTab] = useState<'boq' | 'quotes' | 'docs'>('boq')
    const [schedule, setSchedule] = useState<PricingScheduleRecord | null>(null)
    const [profile, setProfile] = useState<CompanyProfile | null>(null)
    const [tenderMeta, setTenderMeta] = useState<{
        title: string
        referenceNumber?: string | null
        issuingOrganization?: string | null
    } | null>(null)
    const [lines, setLines] = useState<PricingLineItem[]>([])
    const [quotations, setQuotations] = useState<PricingQuotationItem[]>([])
    const [overheadPercent, setOverheadPercent] = useState(10)
    const [targetMarginPercent, setTargetMarginPercent] = useState(18)
    const [vatRate, setVatRate] = useState(15)
    const [paymentTerms, setPaymentTerms] = useState('30 days from valid tax invoice')
    const [cashflowNotes, setCashflowNotes] = useState('')
    const [loading, setLoading] = useState(true)
    const [saving, setSaving] = useState(false)
    const [extracting, setExtracting] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [notice, setNotice] = useState<string | null>(null)

    // Price Scout state
    const [scoutingIdx, setScoutingIdx] = useState<number | null>(null)
    const [scoutResult, setScoutResult] = useState<PriceScoutResult | null>(null)
    const [scoutError, setScoutError] = useState<string | null>(null)
    const [rfqSupplier, setRfqSupplier] = useState('')
    const [rfqContact, setRfqContact] = useState('')

    // Supplier Quotation form state
    const [quoteItemName, setQuoteItemName] = useState('')
    const [quoteSupplier, setQuoteSupplier] = useState('')
    const [quoteContact, setQuoteContact] = useState('')
    const [quoteAmount, setQuoteAmount] = useState('')
    const [quoteSourceType, setQuoteSourceType] = useState<'upload' | 'verbal' | 'requested'>('upload')
    const [quoteNotes, setQuoteNotes] = useState('')
    const [targetBoqIdx, setTargetBoqIdx] = useState(0)

    // Commercial Docs toggle
    const [docType, setDocType] = useState<'invoice' | 'po'>('invoice')
    const [selectedQuoteId, setSelectedQuoteId] = useState('')

    const load = useCallback(async () => {
        setLoading(true)
        try {
            const [detail, sched] = await Promise.all([
                apiRequest<{
                    tender: {
                        title: string
                        companyId?: number | null
                        referenceNumber?: string | null
                        issuingOrganization?: string | null
                    }
                }>(`/api/autom8/tenders/${tenderId}`),
                apiRequest<PricingScheduleRecord>(`/api/autom8/tenders/${tenderId}/pricing`)
            ])
            const companyQuery = detail.tender.companyId ? `?companyId=${detail.tender.companyId}` : ''
            const prof = await apiRequest<CompanyProfile>(`/api/autom8/vault/profile${companyQuery}`).catch(() => null)
            onTitleLoaded?.(detail.tender.title)
            setTenderMeta(detail.tender)
            setProfile(prof)
            setSchedule(sched)
            setLines(sched.lineItems || [])
            setQuotations(sched.quotations || [])
            setOverheadPercent(sched.overheadPercent)
            setTargetMarginPercent(sched.targetMarginPercent)
            setVatRate(sched.vatRate)
            setPaymentTerms(sched.paymentTerms || '30 days from valid tax invoice')
            setCashflowNotes(sched.cashflowNotes || '')
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to load pricing workspace.')
        } finally {
            setLoading(false)
        }
    }, [tenderId, onTitleLoaded])

    useEffect(() => {
        void load()
    }, [load])

    const persistSchedule = async (nextLines: PricingLineItem[], nextQuotes: PricingQuotationItem[]) => {
        setSaving(true)
        setError(null)
        try {
            const updated = await apiRequest<PricingScheduleRecord>(`/api/autom8/tenders/${tenderId}/pricing`, {
                method: 'PUT',
                body: JSON.stringify({
                    vatRate,
                    overheadPercent,
                    targetMarginPercent,
                    paymentTerms,
                    cashflowNotes,
                    lineItems: nextLines,
                    quotations: nextQuotes
                })
            })
            setSchedule(updated)
            setLines(updated.lineItems || [])
            setQuotations(updated.quotations || [])
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to save pricing schedule.')
        } finally {
            setSaving(false)
        }
    }

    const handleSave = async () => {
        await persistSchedule(lines, quotations)
        setNotice('Pricing schedule & supplier quotations validated and saved.')
    }

    const handleExtract = async () => {
        setExtracting(true)
        setError(null)
        try {
            const updated = await apiRequest<PricingScheduleRecord>(`/api/autom8/tenders/${tenderId}/pricing/extract`, {
                method: 'POST'
            })
            setSchedule(updated)
            setLines(updated.lineItems || [])
            setPaymentTerms(updated.paymentTerms || paymentTerms)
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to extract BOQ.')
        } finally {
            setExtracting(false)
        }
    }

    const addLine = () => {
        setLines((prev) => [
            ...prev,
            {
                id: `boq-${Date.now()}`,
                code: `${prev.length + 1}.0`,
                description: '',
                unit: 'ea',
                quantity: 1,
                unitRate: 0,
                labourCost: 0,
                materialCost: 0,
                equipmentCost: 0,
                subcontractorCost: 0,
                lineTotal: 0,
                confidence: 1
            }
        ])
    }

    const updateLine = (index: number, patch: Partial<PricingLineItem>) => {
        setLines((prev) =>
            prev.map((row, i) => {
                if (i !== index) return row
                const next = { ...row, ...patch }
                next.lineTotal = Math.round(Number(next.quantity || 0) * Number(next.unitRate || 0) * 100) / 100
                return next
            })
        )
    }

    const handleScoutRow = async (idx: number) => {
        const row = lines[idx]
        if (!row) return
        setScoutingIdx(idx)
        setScoutResult(null)
        setScoutError(null)
        try {
            const res = await apiRequest<PriceScoutResult>(`/api/autom8/tenders/${tenderId}/pricing/scout`, {
                method: 'POST',
                body: JSON.stringify({
                    description: row.description || 'General tender supply item',
                    unit: row.unit,
                    quantity: row.quantity,
                    currentUnitRate: row.unitRate > 0 ? row.unitRate : undefined
                })
            })
            setScoutResult(res)
        } catch (err) {
            setScoutError(err instanceof Error ? err.message : 'Price Scout failed.')
        }
    }

    const handleApplyScoutRate = async (unitRateZar: number) => {
        if (scoutingIdx === null) return
        const nextLines = lines.map((row, i) => {
            if (i !== scoutingIdx) return row
            return {
                ...row,
                unitRate: unitRateZar,
                lineTotal: Math.round(Number(row.quantity || 0) * unitRateZar * 100) / 100
            }
        })
        setLines(nextLines)
        setNotice(
            `Applied indicative market benchmark ${formatZar(unitRateZar)} to row ${
                scoutingIdx + 1
            }. Replace with verified supplier quote before final submission.`
        )
        await persistSchedule(nextLines, quotations)
    }

    const handleLogRfqRequest = async (e: React.FormEvent) => {
        e.preventDefault()
        if (!scoutResult || !rfqSupplier.trim()) return
        try {
            const res = await apiRequest<{ schedule: PricingScheduleRecord; quotation: PricingQuotationItem }>(
                `/api/autom8/tenders/${tenderId}/pricing/request-quote`,
                {
                    method: 'POST',
                    body: JSON.stringify({
                        itemName: scoutResult.itemDescription,
                        supplier: rfqSupplier.trim(),
                        contact: rfqContact.trim(),
                        amount: scoutResult.benchmarks?.[1]?.estimatedUnitRateZar || 0,
                        sourceType: 'requested',
                        notes: 'RFQ logged from Price Scout'
                    })
                }
            )
            setSchedule(res.schedule)
            setQuotations(res.schedule.quotations || [])
            setRfqSupplier('')
            setRfqContact('')
            setNotice(`Logged formal RFQ request to ${res.quotation.supplier} in Supplier Quotations.`)
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to log RFQ request.')
        }
    }

    const handleAddQuotation = async (e: React.FormEvent) => {
        e.preventDefault()
        if (!quoteItemName.trim() || !quoteSupplier.trim()) return
        const nextQuotes: PricingQuotationItem[] = [
            {
                id: `q-${Date.now()}`,
                itemName: quoteItemName.trim(),
                supplier: quoteSupplier.trim(),
                contact: quoteContact.trim(),
                amount: Number(quoteAmount || 0),
                sourceType: quoteSourceType,
                notes: quoteNotes.trim() || undefined,
                createdAt: new Date().toISOString()
            },
            ...quotations
        ]
        setQuotations(nextQuotes)
        setQuoteItemName('')
        setQuoteSupplier('')
        setQuoteContact('')
        setQuoteAmount('')
        setQuoteNotes('')
        await persistSchedule(lines, nextQuotes)
        setNotice('Supplier quotation recorded and persisted.')
    }

    const handleApplyQuoteToBoq = async (quote: PricingQuotationItem) => {
        if (lines.length === 0) return
        const idx = Math.min(Math.max(0, targetBoqIdx), lines.length - 1)
        const nextLines = lines.map((row, i) => {
            if (i !== idx) return row
            const qty = Math.max(1, Number(row.quantity || 1))
            const rate = Math.round((quote.amount / qty) * 100) / 100
            return {
                ...row,
                unitRate: rate,
                lineTotal: Math.round(rate * Number(row.quantity || 0) * 100) / 100
            }
        })
        setLines(nextLines)
        await persistSchedule(nextLines, quotations)
        setNotice(`Applied quotation from ${quote.supplier} to BOQ line "${lines[idx].code} ${lines[idx].description}".`)
    }

    const handleDeleteQuotation = async (id: string) => {
        const nextQuotes = quotations.filter((q) => q.id !== id)
        setQuotations(nextQuotes)
        await persistSchedule(lines, nextQuotes)
    }

    if (loading || !schedule) {
        return <div className='p-6 text-sm text-[#64748B]'>Loading Pricing & BOQ Assistant...</div>
    }

    const advice = schedule.bidNoBidRecommendation
    const activePoQuote = quotations.find((q) => q.id === selectedQuoteId) || quotations[0] || null

    return (
        <div className='p-6 max-w-7xl mx-auto space-y-6'>
            {/* Header */}
            <div className='bg-white border border-[#E2E8F0] rounded-lg p-5 flex flex-wrap items-center justify-between gap-4 no-print'>
                <div>
                    <h2 className='font-display text-base font-bold text-[#0F172A] flex items-center gap-2'>
                        <Calculator className='w-4 h-4 text-[#0F766E]' />
                        <span>Pricing Assistant, Price Scout, Supplier Quotes & Commercial Docs</span>
                    </h2>
                    <p className='text-xs text-[#64748B] mt-1'>
                        Extracts BOQ schedules without inventing unit rates, benchmarks ZAR prices, tracks supplier quotes, and prints Tax
                        Invoices & POs.
                    </p>
                </div>

                <div className='flex flex-wrap items-center gap-2'>
                    <button
                        type='button'
                        disabled={extracting}
                        onClick={() => void handleExtract()}
                        className='inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[#CBD5E1] text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] cursor-pointer'
                    >
                        <Sparkles className='w-3.5 h-3.5 text-[#0F766E]' />
                        <span>{extracting ? 'Extracting BOQ...' : 'Extract BOQ from Tender'}</span>
                    </button>
                    <button
                        type='button'
                        disabled={saving}
                        onClick={() => void handleSave()}
                        className='inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-[#0F766E] hover:bg-[#0D9488] text-white text-xs font-medium cursor-pointer'
                    >
                        <Save className='w-3.5 h-3.5' />
                        <span>{saving ? 'Saving...' : 'Validate & Save Pricing'}</span>
                    </button>
                    <button
                        type='button'
                        onClick={() => onNavigate({ view: 'jv', tenderId })}
                        className='px-3 py-1.5 rounded-md border border-[#CBD5E1] text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] cursor-pointer'
                    >
                        Next: JV / Consortium →
                    </button>
                </div>
            </div>

            {error && <div className='p-3 rounded-md border border-red-200 bg-red-50 text-xs text-red-700 no-print'>{error}</div>}
            {notice && (
                <div className='p-3 rounded-md border border-emerald-200 bg-emerald-50 text-xs text-emerald-800 flex items-center justify-between no-print'>
                    <span>{notice}</span>
                    <button type='button' onClick={() => setNotice(null)} className='underline cursor-pointer'>
                        Dismiss
                    </button>
                </div>
            )}

            {/* Sub-Tab Bar */}
            <div className='border-b border-[#E2E8F0] flex flex-wrap items-center gap-6 no-print'>
                {(
                    [
                        { id: 'boq', label: `BOQ & Price Scout (${lines.length})` },
                        { id: 'quotes', label: `Supplier Quotations (${quotations.length})` },
                        { id: 'docs', label: 'Commercial Docs (Invoice & PO)' }
                    ] as const
                ).map((item) => (
                    <button
                        key={item.id}
                        type='button'
                        onClick={() => setTab(item.id)}
                        className={`pb-2.5 text-sm font-medium border-b-2 transition-colors cursor-pointer ${
                            tab === item.id ? 'border-[#0F766E] text-[#0F766E]' : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
                        }`}
                    >
                        {item.label}
                    </button>
                ))}
            </div>

            {tab === 'boq' && (
                <>
                    {/* Totals & Bid/No-Bid Summary */}
                    <div className='grid grid-cols-1 lg:grid-cols-4 gap-4'>
                        <div className='bg-white border border-[#E2E8F0] rounded-lg p-4'>
                            <div className='text-xs text-[#64748B]'>Subtotal (Excl. VAT)</div>
                            <div className='mt-1 text-xl font-bold text-[#0F172A] tabular-nums'>{formatZar(schedule.subtotal)}</div>
                        </div>
                        <div className='bg-white border border-[#E2E8F0] rounded-lg p-4'>
                            <div className='text-xs text-[#64748B]'>SA VAT ({vatRate}%)</div>
                            <div className='mt-1 text-xl font-bold text-[#0F172A] tabular-nums'>{formatZar(schedule.vatAmount)}</div>
                        </div>
                        <div className='bg-white border border-[#E2E8F0] rounded-lg p-4'>
                            <div className='text-xs text-[#64748B]'>Total Bid Offer (Incl. VAT)</div>
                            <div className='mt-1 text-xl font-bold text-[#0F766E] tabular-nums'>{formatZar(schedule.grandTotal)}</div>
                        </div>
                        <div className='bg-white border border-[#E2E8F0] rounded-lg p-4'>
                            <div className='text-xs text-[#64748B]'>Bid / No-Bid Advisor</div>
                            <div className='mt-1 flex items-center justify-between'>
                                <span
                                    className={`px-2 py-0.5 rounded text-xs font-bold uppercase ${
                                        advice?.verdict === 'bid'
                                            ? 'bg-[#CCFBF1] text-[#0F766E]'
                                            : advice?.verdict === 'conditional_bid'
                                            ? 'bg-[#FEF3C7] text-[#B45309]'
                                            : 'bg-[#FEE2E2] text-[#B91C1C]'
                                    }`}
                                >
                                    {advice?.verdict.replace('_', ' ') || 'Pending'}
                                </span>
                                <span className='text-sm font-bold tabular-nums text-[#0F172A]'>{advice?.score ?? 0}/100</span>
                            </div>
                        </div>
                    </div>

                    {/* Validation Alerts */}
                    {(schedule.validationIssues || []).length > 0 && (
                        <div className='bg-white border border-[#FDE68A] rounded-lg p-4 space-y-1.5'>
                            <div className='text-xs font-semibold text-[#92400E] flex items-center gap-1.5'>
                                <AlertCircle className='w-4 h-4' />
                                <span>Pricing Arithmetic & Completeness Checks</span>
                            </div>
                            {schedule.validationIssues.map((issue, i) => (
                                <div
                                    key={i}
                                    className={`text-xs ${issue.severity === 'error' ? 'text-[#B91C1C] font-medium' : 'text-[#92400E]'}`}
                                >
                                    • {issue.message}
                                </div>
                            ))}
                        </div>
                    )}

                    {/* BOQ Line Items Table */}
                    <div className='bg-white border border-[#E2E8F0] rounded-lg overflow-hidden'>
                        <div className='px-4 py-3 border-b border-[#E2E8F0] flex items-center justify-between'>
                            <h3 className='font-display text-sm font-semibold text-[#0F172A]'>Bill of Quantities / Pricing Schedule</h3>
                            <button
                                type='button'
                                onClick={addLine}
                                className='inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#F1F5F9] hover:bg-[#E2E8F0] text-xs font-medium text-[#0F172A] cursor-pointer'
                            >
                                <Plus className='w-3.5 h-3.5' />
                                <span>Add Line Item</span>
                            </button>
                        </div>

                        <div className='overflow-x-auto'>
                            <table className='w-full text-left border-collapse text-xs'>
                                <thead>
                                    <tr className='bg-[#F8FAFC] border-b border-[#E2E8F0] text-[#475569]'>
                                        <th className='px-3 py-2 font-semibold w-20'>Code</th>
                                        <th className='px-3 py-2 font-semibold'>Deliverable / BOQ Description</th>
                                        <th className='px-3 py-2 font-semibold w-20'>Unit</th>
                                        <th className='px-3 py-2 font-semibold w-24'>Qty</th>
                                        <th className='px-3 py-2 font-semibold w-32'>Unit Rate (ZAR)</th>
                                        <th className='px-3 py-2 font-semibold w-32 text-right'>Line Total</th>
                                        <th className='px-3 py-2 font-semibold w-28 text-right'>Price Scout</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {lines.map((row, idx) => (
                                        <tr key={row.id} className='border-b border-[#F1F5F9]'>
                                            <td className='px-3 py-2'>
                                                <input
                                                    aria-label={`Code row ${idx + 1}`}
                                                    value={row.code}
                                                    onChange={(e) => updateLine(idx, { code: e.target.value })}
                                                    className='w-full px-2 py-1 rounded border border-[#CBD5E1] font-mono text-xs'
                                                />
                                            </td>
                                            <td className='px-3 py-2'>
                                                <input
                                                    aria-label={`Description row ${idx + 1}`}
                                                    value={row.description}
                                                    onChange={(e) => updateLine(idx, { description: e.target.value })}
                                                    className='w-full px-2 py-1 rounded border border-[#CBD5E1] text-xs'
                                                />
                                                {row.flaggedIssue && (
                                                    <div className='text-[10px] text-[#B91C1C] mt-0.5'>{row.flaggedIssue}</div>
                                                )}
                                            </td>
                                            <td className='px-3 py-2'>
                                                <input
                                                    aria-label={`Unit row ${idx + 1}`}
                                                    value={row.unit}
                                                    onChange={(e) => updateLine(idx, { unit: e.target.value })}
                                                    className='w-full px-2 py-1 rounded border border-[#CBD5E1] text-xs'
                                                />
                                            </td>
                                            <td className='px-3 py-2'>
                                                <input
                                                    aria-label={`Quantity row ${idx + 1}`}
                                                    type='number'
                                                    min='0'
                                                    step='any'
                                                    value={row.quantity}
                                                    onChange={(e) => updateLine(idx, { quantity: Number(e.target.value) })}
                                                    className='w-full px-2 py-1 rounded border border-[#CBD5E1] text-xs tabular-nums'
                                                />
                                            </td>
                                            <td className='px-3 py-2'>
                                                <input
                                                    aria-label={`Unit rate row ${idx + 1}`}
                                                    type='number'
                                                    min='0'
                                                    step='any'
                                                    value={row.unitRate}
                                                    onChange={(e) => updateLine(idx, { unitRate: Number(e.target.value) })}
                                                    className='w-full px-2 py-1 rounded border border-[#CBD5E1] text-xs tabular-nums'
                                                />
                                            </td>
                                            <td className='px-3 py-2 text-right font-mono font-semibold tabular-nums text-[#0F172A]'>
                                                {formatZar(row.lineTotal)}
                                            </td>
                                            <td className='px-3 py-2 text-right'>
                                                <div className='inline-flex items-center gap-1.5'>
                                                    <button
                                                        type='button'
                                                        onClick={() => void handleScoutRow(idx)}
                                                        className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px] font-medium cursor-pointer ${
                                                            scoutingIdx === idx
                                                                ? 'border-[#0F766E] bg-teal-50 text-[#0F766E]'
                                                                : 'border-[#E2E8F0] hover:bg-[#F8FAFC] text-[#0F172A]'
                                                        }`}
                                                    >
                                                        <Search className='w-3 h-3 text-[#0F766E]' />
                                                        <span>Scout</span>
                                                    </button>
                                                    <button
                                                        type='button'
                                                        aria-label='Remove line item'
                                                        onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                                                        className='text-[#94A3B8] hover:text-[#B91C1C] cursor-pointer p-1'
                                                    >
                                                        <Trash2 className='w-3.5 h-3.5' />
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>

                    {/* Active Price Scout Benchmarks Drawer */}
                    {scoutingIdx !== null && (
                        <div className='bg-white border border-teal-200 rounded-lg p-5 space-y-4'>
                            <div className='flex items-start justify-between gap-3'>
                                <div>
                                    <h3 className='font-display text-sm font-semibold text-[#0F172A]'>
                                        SA Market Price Scout — Line {scoutingIdx + 1}: {lines[scoutingIdx]?.description || 'Item'}
                                    </h3>
                                    {scoutResult && (
                                        <p className='text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5 mt-1.5'>
                                            {scoutResult.disclaimer}
                                        </p>
                                    )}
                                </div>
                                <button
                                    type='button'
                                    onClick={() => {
                                        setScoutingIdx(null)
                                        setScoutResult(null)
                                    }}
                                    className='text-xs text-[#64748B] hover:text-[#0F172A] cursor-pointer'
                                >
                                    Close
                                </button>
                            </div>

                            {scoutError && <div className='text-xs text-red-700'>{scoutError}</div>}
                            {!scoutResult && !scoutError && (
                                <div className='text-xs text-[#64748B]'>Researching indicative South African ZAR supplier rates...</div>
                            )}

                            {scoutResult && (
                                <div className='space-y-4'>
                                    <div className='grid grid-cols-1 md:grid-cols-3 gap-3'>
                                        {scoutResult.benchmarks.map((opt, idx) => (
                                            <div key={idx} className='p-3.5 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] space-y-2'>
                                                <div className='flex items-center justify-between gap-2'>
                                                    <span className='text-xs font-semibold text-[#0F172A]'>{opt.supplierTier}</span>
                                                    <span className='px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-semibold'>
                                                        Estimate
                                                    </span>
                                                </div>
                                                <div className='font-display text-lg font-bold text-[#0F766E] tabular-nums'>
                                                    {formatZar(opt.estimatedUnitRateZar)}
                                                </div>
                                                <div className='text-[11px] text-[#475569]'>{opt.sourceNote}</div>
                                                <div className='text-[11px] text-[#64748B]'>Lead time: {opt.leadTime}</div>
                                                <button
                                                    type='button'
                                                    onClick={() => void handleApplyScoutRate(opt.estimatedUnitRateZar)}
                                                    className='w-full inline-flex items-center justify-center gap-1 py-1.5 rounded bg-[#0F766E] hover:bg-[#0D9488] text-white text-xs font-medium cursor-pointer'
                                                >
                                                    <Check className='w-3 h-3' />
                                                    <span>Apply Rate to Line</span>
                                                </button>
                                            </div>
                                        ))}
                                    </div>

                                    <div className='grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2 border-t border-[#E2E8F0]'>
                                        <div>
                                            <div className='text-xs font-semibold text-[#0F172A] mb-1'>Formal SA Supplier RFQ Template</div>
                                            <pre className='p-2.5 rounded border border-[#E2E8F0] bg-[#F8FAFC] text-[11px] text-[#334155] whitespace-pre-wrap font-sans'>
                                                {scoutResult.rfqTemplate}
                                            </pre>
                                        </div>
                                        <form onSubmit={(e) => void handleLogRfqRequest(e)} className='space-y-2.5'>
                                            <div className='text-xs font-semibold text-[#0F172A]'>Log Formal Quote Request to Tracker</div>
                                            <input
                                                required
                                                value={rfqSupplier}
                                                onChange={(e) => setRfqSupplier(e.target.value)}
                                                placeholder='Supplier / Wholesaler Name (e.g. Voltex / Plumblink)'
                                                className='w-full px-3 py-1.5 rounded border border-[#CBD5E1] text-xs'
                                            />
                                            <input
                                                value={rfqContact}
                                                onChange={(e) => setRfqContact(e.target.value)}
                                                placeholder='Contact person, email, or phone'
                                                className='w-full px-3 py-1.5 rounded border border-[#CBD5E1] text-xs'
                                            />
                                            <button
                                                type='submit'
                                                className='px-3.5 py-1.5 rounded bg-[#0F172A] text-white text-xs font-medium cursor-pointer'
                                            >
                                                Log RFQ Request
                                            </button>
                                        </form>
                                    </div>
                                </div>
                            )}
                        </div>
                    )}

                    {/* Parameters, Scenarios & Cash-Flow */}
                    <div className='grid grid-cols-1 lg:grid-cols-2 gap-6'>
                        <div className='bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3'>
                            <h3 className='font-display text-sm font-semibold text-[#0F172A]'>Margin Assumptions & Cash-Flow Terms</h3>
                            <div className='grid grid-cols-3 gap-3'>
                                <div>
                                    <label htmlFor='price-vat' className='block text-xs text-[#475569] mb-1'>
                                        VAT (%)
                                    </label>
                                    <input
                                        id='price-vat'
                                        type='number'
                                        value={vatRate}
                                        onChange={(e) => setVatRate(Number(e.target.value))}
                                        className='w-full px-2.5 py-1.5 rounded border border-[#CBD5E1] text-xs tabular-nums'
                                    />
                                </div>
                                <div>
                                    <label htmlFor='price-ovh' className='block text-xs text-[#475569] mb-1'>
                                        Overhead (%)
                                    </label>
                                    <input
                                        id='price-ovh'
                                        type='number'
                                        value={overheadPercent}
                                        onChange={(e) => setOverheadPercent(Number(e.target.value))}
                                        className='w-full px-2.5 py-1.5 rounded border border-[#CBD5E1] text-xs tabular-nums'
                                    />
                                </div>
                                <div>
                                    <label htmlFor='price-margin' className='block text-xs text-[#475569] mb-1'>
                                        Target Margin (%)
                                    </label>
                                    <input
                                        id='price-margin'
                                        type='number'
                                        value={targetMarginPercent}
                                        onChange={(e) => setTargetMarginPercent(Number(e.target.value))}
                                        className='w-full px-2.5 py-1.5 rounded border border-[#CBD5E1] text-xs tabular-nums'
                                    />
                                </div>
                            </div>
                            <div>
                                <label htmlFor='price-terms' className='block text-xs text-[#475569] mb-1'>
                                    Buyer Payment Terms
                                </label>
                                <input
                                    id='price-terms'
                                    value={paymentTerms}
                                    onChange={(e) => setPaymentTerms(e.target.value)}
                                    className='w-full px-2.5 py-1.5 rounded border border-[#CBD5E1] text-xs'
                                />
                            </div>
                            <div>
                                <label htmlFor='price-cashflow' className='block text-xs text-[#475569] mb-1'>
                                    Working Capital & Cash-Flow Notes
                                </label>
                                <textarea
                                    id='price-cashflow'
                                    rows={2}
                                    value={cashflowNotes}
                                    onChange={(e) => setCashflowNotes(e.target.value)}
                                    className='w-full px-2.5 py-1.5 rounded border border-[#CBD5E1] text-xs'
                                />
                            </div>
                        </div>

                        <div className='bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3'>
                            <h3 className='font-display text-sm font-semibold text-[#0F172A]'>Scenario Modeling & Bid Rationale</h3>
                            <div className='space-y-2'>
                                {(schedule.scenarios || []).map((sc, i) => (
                                    <div
                                        key={i}
                                        className='p-2.5 rounded border border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between gap-2'
                                    >
                                        <div>
                                            <div className='text-xs font-semibold text-[#0F172A]'>{sc.name}</div>
                                            <div className='text-[11px] text-[#64748B]'>
                                                OH {sc.overheadPercent}% · Margin {sc.marginPercent}% · {sc.deliveryModel}
                                            </div>
                                        </div>
                                        <div className='text-right font-mono text-xs font-bold tabular-nums text-[#0F766E]'>
                                            {formatZar(sc.totalInclVat)}
                                        </div>
                                    </div>
                                ))}
                            </div>
                            {advice && (
                                <ul className='list-disc pl-4 text-[11px] text-[#475569] space-y-1 pt-2 border-t border-[#F1F5F9]'>
                                    {advice.rationale.map((r, i) => (
                                        <li key={i}>{r}</li>
                                    ))}
                                </ul>
                            )}
                        </div>
                    </div>
                </>
            )}

            {tab === 'quotes' && (
                <div className='grid grid-cols-1 lg:grid-cols-12 gap-6'>
                    <form
                        onSubmit={(e) => void handleAddQuotation(e)}
                        className='lg:col-span-4 bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3 h-fit'
                    >
                        <h3 className='font-display text-sm font-semibold text-[#0F172A]'>Record Supplier Quotation</h3>
                        <div>
                            <label htmlFor='q-item' className='block text-xs font-medium text-[#475569] mb-1'>
                                Item / BOQ Scope *
                            </label>
                            <input
                                id='q-item'
                                required
                                value={quoteItemName}
                                onChange={(e) => setQuoteItemName(e.target.value)}
                                placeholder='e.g. Chiller compressor overhaul'
                                className='w-full px-3 py-1.5 rounded border border-[#CBD5E1] text-xs'
                            />
                        </div>
                        <div>
                            <label htmlFor='q-supplier' className='block text-xs font-medium text-[#475569] mb-1'>
                                Supplier Name *
                            </label>
                            <input
                                id='q-supplier'
                                required
                                value={quoteSupplier}
                                onChange={(e) => setQuoteSupplier(e.target.value)}
                                className='w-full px-3 py-1.5 rounded border border-[#CBD5E1] text-xs'
                            />
                        </div>
                        <div className='grid grid-cols-2 gap-2'>
                            <div>
                                <label htmlFor='q-amount' className='block text-xs font-medium text-[#475569] mb-1'>
                                    Quoted Amount (ZAR Excl VAT)
                                </label>
                                <input
                                    id='q-amount'
                                    type='number'
                                    min='0'
                                    step='any'
                                    value={quoteAmount}
                                    onChange={(e) => setQuoteAmount(e.target.value)}
                                    className='w-full px-2.5 py-1.5 rounded border border-[#CBD5E1] text-xs tabular-nums'
                                />
                            </div>
                            <div>
                                <label htmlFor='q-source' className='block text-xs font-medium text-[#475569] mb-1'>
                                    Quote Source
                                </label>
                                <select
                                    id='q-source'
                                    value={quoteSourceType}
                                    onChange={(e) => setQuoteSourceType(e.target.value as 'upload' | 'verbal' | 'requested')}
                                    className='w-full px-2 py-1.5 rounded border border-[#CBD5E1] text-xs bg-white'
                                >
                                    <option value='upload'>Written / Uploaded Quote</option>
                                    <option value='verbal'>Word of Mouth / Telephonic</option>
                                    <option value='requested'>RFQ Requested</option>
                                </select>
                            </div>
                        </div>
                        <div>
                            <label htmlFor='q-contact' className='block text-xs font-medium text-[#475569] mb-1'>
                                Contact Phone / Email
                            </label>
                            <input
                                id='q-contact'
                                value={quoteContact}
                                onChange={(e) => setQuoteContact(e.target.value)}
                                className='w-full px-3 py-1.5 rounded border border-[#CBD5E1] text-xs'
                            />
                        </div>
                        <div>
                            <label htmlFor='q-notes' className='block text-xs font-medium text-[#475569] mb-1'>
                                Validity & Delivery Notes
                            </label>
                            <textarea
                                id='q-notes'
                                rows={2}
                                value={quoteNotes}
                                onChange={(e) => setQuoteNotes(e.target.value)}
                                className='w-full px-3 py-1.5 rounded border border-[#CBD5E1] text-xs'
                            />
                        </div>
                        <button
                            type='submit'
                            className='w-full py-2 rounded bg-[#0F766E] hover:bg-[#0D9488] text-white text-xs font-medium cursor-pointer'
                        >
                            Save Supplier Quote
                        </button>
                    </form>

                    <div className='lg:col-span-8 bg-white border border-[#E2E8F0] rounded-lg overflow-hidden'>
                        <div className='px-4 py-3 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2'>
                            <h3 className='font-display text-sm font-semibold text-[#0F172A]'>Logged Supplier Quotations</h3>
                            {lines.length > 0 && (
                                <div className='flex items-center gap-2 text-xs'>
                                    <span className='text-[#64748B]'>Apply target row:</span>
                                    <select
                                        aria-label='Target BOQ line item'
                                        value={targetBoqIdx}
                                        onChange={(e) => setTargetBoqIdx(Number(e.target.value))}
                                        className='px-2 py-1 rounded border border-[#CBD5E1] text-xs bg-white max-w-[200px]'
                                    >
                                        {lines.map((l, idx) => (
                                            <option key={l.id} value={idx}>
                                                {l.code} · {l.description || `Row ${idx + 1}`}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                            )}
                        </div>
                        {quotations.length === 0 ? (
                            <div className='p-8 text-center text-xs text-[#64748B]'>
                                No supplier quotes logged yet. Add written quotes or click Scout on any BOQ line to record an RFQ request.
                            </div>
                        ) : (
                            <div className='divide-y divide-[#E2E8F0]'>
                                {quotations.map((q) => (
                                    <div key={q.id} className='p-4 flex flex-wrap items-center justify-between gap-3 text-xs'>
                                        <div className='space-y-0.5'>
                                            <div className='flex items-center gap-2'>
                                                <span className='font-semibold text-[#0F172A]'>{q.itemName}</span>
                                                <span className='px-1.5 py-0.5 rounded bg-slate-100 text-[#475569] text-[10px] uppercase'>
                                                    {q.sourceType}
                                                </span>
                                            </div>
                                            <div className='text-[#475569]'>
                                                Supplier: <strong>{q.supplier}</strong>
                                                {q.contact ? ` · ${q.contact}` : ''}
                                            </div>
                                            {q.notes && <div className='text-[11px] text-[#64748B]'>{q.notes}</div>}
                                        </div>
                                        <div className='flex items-center gap-2'>
                                            <span className='font-mono font-bold text-[#0F766E] tabular-nums'>
                                                {formatZar(Number(q.amount || 0))}
                                            </span>
                                            {lines.length > 0 && Number(q.amount || 0) > 0 && (
                                                <button
                                                    type='button'
                                                    onClick={() => void handleApplyQuoteToBoq(q)}
                                                    className='px-2.5 py-1 rounded border border-[#CBD5E1] hover:bg-[#F8FAFC] text-[11px] font-medium text-[#0F172A] cursor-pointer'
                                                >
                                                    Apply to BOQ
                                                </button>
                                            )}
                                            <button
                                                type='button'
                                                onClick={() => void handleDeleteQuotation(q.id)}
                                                aria-label={`Delete quote ${q.itemName}`}
                                                className='p-1 text-[#94A3B8] hover:text-red-700 cursor-pointer'
                                            >
                                                <Trash2 className='w-3.5 h-3.5' />
                                            </button>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                </div>
            )}

            {tab === 'docs' && (
                <div className='space-y-4'>
                    <div className='bg-white border border-[#E2E8F0] rounded-lg p-4 flex flex-wrap items-center justify-between gap-3 no-print'>
                        <div className='flex items-center gap-2'>
                            <button
                                type='button'
                                onClick={() => setDocType('invoice')}
                                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium border cursor-pointer ${
                                    docType === 'invoice'
                                        ? 'bg-[#0F172A] text-white border-[#0F172A]'
                                        : 'bg-white text-[#475569] border-[#E2E8F0]'
                                }`}
                            >
                                <FileText className='w-3.5 h-3.5' />
                                <span>Client Tax Invoice</span>
                            </button>
                            <button
                                type='button'
                                onClick={() => setDocType('po')}
                                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium border cursor-pointer ${
                                    docType === 'po'
                                        ? 'bg-[#0F172A] text-white border-[#0F172A]'
                                        : 'bg-white text-[#475569] border-[#E2E8F0]'
                                }`}
                            >
                                <FileText className='w-3.5 h-3.5' />
                                <span>Supplier Purchase Order</span>
                            </button>
                            {docType === 'po' && quotations.length > 0 && (
                                <select
                                    aria-label='Select supplier quotation for PO'
                                    value={activePoQuote?.id || ''}
                                    onChange={(e) => setSelectedQuoteId(e.target.value)}
                                    className='px-2.5 py-1.5 rounded border border-[#CBD5E1] text-xs bg-white'
                                >
                                    {quotations.map((q) => (
                                        <option key={q.id} value={q.id}>
                                            {q.supplier} · {q.itemName}
                                        </option>
                                    ))}
                                </select>
                            )}
                        </div>
                        <button
                            type='button'
                            onClick={() => window.print()}
                            className='inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded bg-[#0F766E] hover:bg-[#0D9488] text-white text-xs font-medium cursor-pointer'
                        >
                            <Printer className='w-3.5 h-3.5' />
                            <span>Print / Save A4 PDF</span>
                        </button>
                    </div>

                    <div className='paper-sheet space-y-6'>
                        <div className='flex flex-wrap justify-between items-start border-b-2 border-[#0F766E] pb-4 gap-4'>
                            <div>
                                <div className='text-xs font-bold uppercase tracking-wider text-[#0F766E]'>
                                    {docType === 'invoice' ? 'SOUTH AFRICAN TAX INVOICE (DRAFT)' : 'SUPPLIER PURCHASE ORDER'}
                                </div>
                                <h3 className='font-display text-xl font-bold text-[#0F172A] mt-1'>
                                    {profile?.companyName || 'Your Company Name'}
                                </h3>
                                <div className='text-xs text-[#475569] space-y-0.5 mt-1'>
                                    <div>
                                        Reg: {profile?.registrationNumber || 'Pending'} · VAT:{' '}
                                        {profile?.vatNumber || 'Not registered / Pending'}
                                    </div>
                                    <div>{profile?.physicalAddress || 'Company physical address'}</div>
                                    <div>
                                        {profile?.contactEmail || ''} {profile?.contactPhone ? `· ${profile.contactPhone}` : ''}
                                    </div>
                                </div>
                            </div>
                            <div className='text-xs text-right space-y-1'>
                                <div className='font-semibold text-[#0F172A]'>
                                    {docType === 'invoice'
                                        ? `INV-${tenderMeta?.referenceNumber || tenderId}`
                                        : `PO-${tenderMeta?.referenceNumber || tenderId}`}
                                </div>
                                <div className='text-[#64748B]'>Date: {new Date().toISOString().slice(0, 10)}</div>
                                <div className='text-[#64748B]'>Ref: {tenderMeta?.referenceNumber || `TND-${tenderId}`}</div>
                            </div>
                        </div>

                        <div className='grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs'>
                            <div className='p-3 rounded border border-[#E2E8F0] bg-[#F8FAFC]'>
                                <div className='font-semibold text-[#64748B] uppercase text-[10px] mb-1'>
                                    {docType === 'invoice' ? 'Bill To (Client / Organ of State)' : 'Supplier'}
                                </div>
                                {docType === 'invoice' ? (
                                    <>
                                        <div className='font-semibold text-[#0F172A]'>
                                            {tenderMeta?.issuingOrganization || 'Issuing Authority'}
                                        </div>
                                        <div className='text-[#475569] mt-0.5'>Project: {tenderMeta?.title}</div>
                                    </>
                                ) : (
                                    <>
                                        <div className='font-semibold text-[#0F172A]'>
                                            {activePoQuote?.supplier || 'Select / log a supplier quote'}
                                        </div>
                                        <div className='text-[#475569] mt-0.5'>{activePoQuote?.contact || 'Supplier contact pending'}</div>
                                    </>
                                )}
                            </div>
                            <div className='p-3 rounded border border-[#E2E8F0] bg-[#F8FAFC]'>
                                <div className='font-semibold text-[#64748B] uppercase text-[10px] mb-1'>Payment & Delivery Terms</div>
                                <div className='text-[#0F172A]'>{paymentTerms}</div>
                                {profile?.bankingDetails?.bankName && (
                                    <div className='text-[#475569] mt-1'>
                                        Bank: {profile.bankingDetails.bankName} · Acc: {profile.bankingDetails.accountNumber} (Branch{' '}
                                        {profile.bankingDetails.branchCode})
                                    </div>
                                )}
                            </div>
                        </div>

                        <table className='w-full text-left border-collapse text-xs'>
                            <thead>
                                <tr className='border-b-2 border-[#E2E8F0] text-[#475569]'>
                                    <th className='py-2'>Code</th>
                                    <th className='py-2'>Description</th>
                                    <th className='py-2 text-right'>Qty</th>
                                    <th className='py-2 text-right'>Unit Rate</th>
                                    <th className='py-2 text-right'>Amount (Excl VAT)</th>
                                </tr>
                            </thead>
                            <tbody className='divide-y divide-[#E2E8F0]'>
                                {docType === 'invoice' ? (
                                    lines.map((l) => (
                                        <tr key={l.id}>
                                            <td className='py-2 font-mono'>{l.code}</td>
                                            <td className='py-2'>{l.description || 'Tender line item'}</td>
                                            <td className='py-2 text-right tabular-nums'>
                                                {l.quantity} {l.unit}
                                            </td>
                                            <td className='py-2 text-right tabular-nums'>{formatZar(l.unitRate)}</td>
                                            <td className='py-2 text-right font-semibold tabular-nums'>{formatZar(l.lineTotal)}</td>
                                        </tr>
                                    ))
                                ) : activePoQuote ? (
                                    <tr>
                                        <td className='py-2 font-mono'>PO-1</td>
                                        <td className='py-2'>{activePoQuote.itemName}</td>
                                        <td className='py-2 text-right tabular-nums'>1 lot</td>
                                        <td className='py-2 text-right tabular-nums'>{formatZar(Number(activePoQuote.amount || 0))}</td>
                                        <td className='py-2 text-right font-semibold tabular-nums'>
                                            {formatZar(Number(activePoQuote.amount || 0))}
                                        </td>
                                    </tr>
                                ) : (
                                    <tr>
                                        <td colSpan={5} className='py-4 text-center text-[#64748B]'>
                                            Record a supplier quote in Supplier Quotations to populate this Purchase Order.
                                        </td>
                                    </tr>
                                )}
                            </tbody>
                        </table>

                        <div className='flex justify-end'>
                            <div className='w-64 space-y-1.5 text-xs border-t border-[#E2E8F0] pt-3'>
                                {(() => {
                                    const sub = docType === 'invoice' ? schedule.subtotal : Number(activePoQuote?.amount || 0)
                                    const vat = Math.round(sub * (vatRate / 100) * 100) / 100
                                    const tot = Math.round((sub + vat) * 100) / 100
                                    return (
                                        <>
                                            <div className='flex justify-between text-[#475569]'>
                                                <span>Subtotal</span>
                                                <span className='tabular-nums font-medium'>{formatZar(sub)}</span>
                                            </div>
                                            <div className='flex justify-between text-[#475569]'>
                                                <span>VAT ({vatRate}%)</span>
                                                <span className='tabular-nums font-medium'>{formatZar(vat)}</span>
                                            </div>
                                            <div className='flex justify-between text-sm font-bold text-[#0F766E] border-t border-[#E2E8F0] pt-1.5'>
                                                <span>Total Payable</span>
                                                <span className='tabular-nums'>{formatZar(tot)}</span>
                                            </div>
                                        </>
                                    )
                                })()}
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    )
}

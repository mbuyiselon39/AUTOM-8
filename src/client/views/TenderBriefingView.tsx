import { useCallback, useEffect, useState } from 'react'
import {
    AlertOctagon,
    ArrowRight,
    BookOpen,
    Calendar,
    Check,
    CheckCircle2,
    Edit3,
    FileCheck2,
    HardHat,
    Play,
    Sparkles,
    X
} from 'lucide-react'
import type { ActiveRoute } from '../components/AppShell'
import { apiRequest } from '../lib/api'
import type { StrategicAdviceItem, TenderDetail } from '../types'

interface TenderBriefingViewProps {
    tenderId: number
    onNavigate: (route: ActiveRoute) => void
    onTitleLoaded?: (title: string) => void
}

export function TenderBriefingView({ tenderId, onNavigate, onTitleLoaded }: TenderBriefingViewProps) {
    const [detail, setDetail] = useState<TenderDetail | null>(null)
    const [loading, setLoading] = useState(true)
    const [analyzing, setAnalyzing] = useState(false)
    const [autofilling, setAutofilling] = useState(false)
    const [reqFilter, setReqFilter] = useState<string>('all')
    const [editingAdviceId, setEditingAdviceId] = useState<string | null>(null)
    const [adviceDraft, setAdviceDraft] = useState('')
    const [adviceFeedback, setAdviceFeedback] = useState('')
    const [reqBusy, setReqBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)

    const loadDetail = useCallback(async () => {
        setLoading(true)
        setError(null)
        try {
            const data = await apiRequest<TenderDetail>(`/api/autom8/tenders/${tenderId}`)
            setDetail(data)
            onTitleLoaded?.(data.tender.title)
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to load tender briefing.')
        } finally {
            setLoading(false)
        }
    }, [tenderId, onTitleLoaded])

    useEffect(() => {
        void loadDetail()
    }, [loadDetail])

    const handleAnalyze = async () => {
        setAnalyzing(true)
        setError(null)
        try {
            await apiRequest(`/api/autom8/tenders/${tenderId}/analyze`, { method: 'POST' })
            await loadDetail()
        } catch (err) {
            setError(err instanceof Error ? err.message : 'AI analysis failed.')
        } finally {
            setAnalyzing(false)
        }
    }

    const handleAutofill = async () => {
        setAutofilling(true)
        setError(null)
        try {
            await apiRequest(`/api/autom8/tenders/${tenderId}/autofill`, { method: 'POST' })
            await loadDetail()
            onNavigate({ view: 'review', tenderId })
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Returnable autofill failed.')
        } finally {
            setAutofilling(false)
        }
    }

    const handleAdviceDecision = async (item: StrategicAdviceItem, decision: 'accepted' | 'rejected' | 'edited') => {
        try {
            await apiRequest(`/api/autom8/tenders/${tenderId}/advice/${item.id}`, {
                method: 'PATCH',
                body: JSON.stringify({
                    decision,
                    recommendation: decision === 'edited' ? adviceDraft : undefined,
                    userFeedback: adviceFeedback || undefined
                })
            })
            setEditingAdviceId(null)
            setAdviceDraft('')
            setAdviceFeedback('')
            await loadDetail()
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to save advice decision.')
        }
    }

    const handleToggleRequirement = async (reqId: string, nextSatisfied: boolean) => {
        setReqBusy(true)
        setError(null)
        try {
            const updatedAnalysis = await apiRequest<TenderDetail['analysis']>(`/api/autom8/tenders/${tenderId}/requirements/${reqId}`, {
                method: 'PATCH',
                body: JSON.stringify({ satisfied: nextSatisfied })
            })
            setDetail((prev) => (prev ? { ...prev, analysis: updatedAnalysis } : prev))
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to update requirement.')
        } finally {
            setReqBusy(false)
        }
    }

    const handleAiDraftRequirements = async () => {
        setReqBusy(true)
        setError(null)
        try {
            const updatedAnalysis = await apiRequest<TenderDetail['analysis']>(`/api/autom8/tenders/${tenderId}/requirements/ai-draft`, {
                method: 'POST',
                body: JSON.stringify({})
            })
            setDetail((prev) => (prev ? { ...prev, analysis: updatedAnalysis } : prev))
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to AI-draft requirement responses.')
        } finally {
            setReqBusy(false)
        }
    }

    const handleImportExpertLibrary = async () => {
        setReqBusy(true)
        setError(null)
        try {
            const updatedAnalysis = await apiRequest<TenderDetail['analysis']>(
                `/api/autom8/tenders/${tenderId}/requirements/import-library`,
                {
                    method: 'POST',
                    body: JSON.stringify({})
                }
            )
            setDetail((prev) => (prev ? { ...prev, analysis: updatedAnalysis } : prev))
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to import expert requirements.')
        } finally {
            setReqBusy(false)
        }
    }

    if (loading && !detail) {
        return <div className='p-8 text-sm text-[#64748B]'>Loading tender briefing...</div>
    }

    if (!detail) {
        return (
            <div className='p-8'>
                <div className='p-4 rounded-md border border-red-200 bg-red-50 text-sm text-red-700'>{error || 'Tender not found.'}</div>
            </div>
        )
    }

    const { tender, files, analysis, formFields } = detail
    const filteredRequirements = (analysis?.mandatoryRequirements || []).filter((req) =>
        reqFilter === 'all' ? true : req.classification === reqFilter
    )

    return (
        <div className='p-6 max-w-[1400px] mx-auto space-y-6'>
            {/* Top Action Header */}
            <div className='bg-white border border-[#E2E8F0] rounded-lg p-5 flex flex-wrap items-start justify-between gap-4'>
                <div className='space-y-1 max-w-2xl'>
                    <div className='flex flex-wrap items-center gap-2 text-xs text-[#64748B]'>
                        <span className='font-mono-code font-medium text-[#0F172A]'>{tender.referenceNumber || `TND-${tender.id}`}</span>
                        <span>·</span>
                        <span>{tender.issuingOrganization || 'Issuing organisation pending'}</span>
                        <span>·</span>
                        <span>Closing: {tender.closingDate || 'TBD'}</span>
                    </div>
                    <h2 className='font-display text-xl font-bold text-[#0F172A]'>{tender.title}</h2>
                    <p className='text-xs text-[#475569]'>
                        Extraction confidence:{' '}
                        <span className='font-semibold tabular-nums'>
                            {tender.extractionConfidence ? `${Math.round(tender.extractionConfidence * 100)}%` : '—'}
                        </span>{' '}
                        · {files.length} source document(s)
                    </p>
                </div>

                <div className='flex flex-wrap items-center gap-2'>
                    <button
                        type='button'
                        onClick={handleAnalyze}
                        disabled={analyzing}
                        className='inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] text-xs font-medium text-[#0F172A] cursor-pointer'
                    >
                        <Sparkles className='w-3.5 h-3.5 text-[#0F766E]' />
                        <span>{analyzing ? 'Analyzing Tender...' : analysis ? 'Re-run AI Analysis' : 'Run AI Requirement Analysis'}</span>
                    </button>

                    <button
                        type='button'
                        onClick={handleAutofill}
                        disabled={autofilling}
                        className='inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-[#0F766E] hover:bg-[#0D9488] disabled:opacity-60 text-white text-xs font-medium cursor-pointer'
                    >
                        <Play className='w-3.5 h-3.5' />
                        <span>{autofilling ? 'Populating Forms...' : 'Autofill Returnables'}</span>
                    </button>

                    <button
                        type='button'
                        onClick={() => onNavigate({ view: 'safety-file', tenderId })}
                        className='inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] text-xs font-medium text-[#0F172A] cursor-pointer'
                    >
                        <HardHat className='w-3.5 h-3.5 text-[#0F766E]' />
                        <span>7. OHS Safety File</span>
                    </button>

                    {formFields.length > 0 && (
                        <button
                            type='button'
                            onClick={() => onNavigate({ view: 'review', tenderId })}
                            className='inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-[#0F172A] hover:bg-[#1E293B] text-white text-xs font-medium cursor-pointer'
                        >
                            <span>Open HITL Review ({formFields.length})</span>
                            <ArrowRight className='w-3.5 h-3.5' />
                        </button>
                    )}
                </div>
            </div>

            {error && <div className='p-3 rounded-md border border-red-200 bg-red-50 text-xs text-red-700'>{error}</div>}

            {/* Parsed Files & Extraction Quality */}
            <div className='bg-white border border-[#E2E8F0] rounded-lg p-4'>
                <h3 className='font-display text-xs font-semibold uppercase tracking-wider text-[#64748B] mb-3'>
                    Ingested Tender Documents & OCR Diagnostics
                </h3>
                <div className='grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3'>
                    {files.map((file) => (
                        <div key={file.id} className='p-3 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] space-y-1'>
                            <div className='flex items-center justify-between gap-2'>
                                <span className='text-xs font-semibold text-[#0F172A] truncate'>{file.fileName}</span>
                                <span className='text-[11px] font-mono-code text-[#475569] tabular-nums'>
                                    {Math.round((file.extractionConfidence || 0) * 100)}% conf
                                </span>
                            </div>
                            <div className='text-[11px] text-[#64748B] tabular-nums'>
                                {file.pageCount} page(s) · {file.parsedElements?.usedOcr ? 'OCR applied' : 'Native layout parsed'}
                            </div>
                            {file.requiresManualReview && (
                                <div className='text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1 mt-1'>
                                    Manual review recommended: {file.reviewNotes || 'Verify scanned tables/sections'}
                                </div>
                            )}
                        </div>
                    ))}
                </div>
            </div>

            {!analysis ? (
                <div className='bg-white border border-[#E2E8F0] rounded-lg p-10 text-center space-y-3'>
                    <Sparkles className='w-8 h-8 text-[#0F766E] mx-auto' />
                    <h3 className='font-display text-base font-semibold text-[#0F172A]'>
                        Ready for AI Requirement Analysis & Compliance Cross-Check
                    </h3>
                    <p className='text-xs text-[#64748B] max-w-lg mx-auto'>
                        Run AI Requirement Analysis to extract mandatory tender requirements, check your Company Knowledge Vault for
                        disqualification red flags, map 80/20 or 90/10 scoring thresholds, and compute win probability.
                    </p>
                    <button
                        type='button'
                        onClick={handleAnalyze}
                        disabled={analyzing}
                        className='inline-flex items-center gap-2 px-4 py-2 rounded-md bg-[#0F766E] text-white text-xs font-medium cursor-pointer'
                    >
                        <Sparkles className='w-4 h-4' />
                        <span>{analyzing ? 'Running Full Analysis...' : 'Run Requirement Analysis'}</span>
                    </button>
                </div>
            ) : (
                <>
                    {/* Win Probability + Vault Coverage + Briefing Summary */}
                    <div className='grid grid-cols-1 lg:grid-cols-12 gap-6'>
                        <div className='lg:col-span-8 bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4'>
                            <h3 className='font-display text-sm font-semibold text-[#0F172A]'>Executive Tender Briefing</h3>
                            <p className='text-sm text-[#334155] leading-relaxed'>
                                {analysis.briefing?.tenderSummary || 'No summary extracted.'}
                            </p>

                            <div className='grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2'>
                                <div className='p-3.5 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] space-y-2'>
                                    <div className='flex items-center gap-1.5 text-xs font-semibold text-[#0F172A]'>
                                        <Calendar className='w-3.5 h-3.5 text-[#0F766E]' />
                                        <span>Key Dates & Briefing Session</span>
                                    </div>
                                    <div className='text-xs text-[#475569] space-y-1'>
                                        <div>
                                            Briefing:{' '}
                                            <span className='font-medium text-[#0F172A]'>
                                                {analysis.briefing?.mandatoryBriefingSession?.required
                                                    ? 'COMPULSORY'
                                                    : 'Not Compulsory / Optional'}
                                            </span>
                                            {analysis.briefing?.mandatoryBriefingSession?.date
                                                ? ` · ${analysis.briefing.mandatoryBriefingSession.date}`
                                                : ''}
                                        </div>
                                        {analysis.briefing?.mandatoryBriefingSession?.venue && (
                                            <div className='text-[#64748B]'>Venue: {analysis.briefing.mandatoryBriefingSession.venue}</div>
                                        )}
                                        {(analysis.briefing?.keyDates || []).map((kd, i) => (
                                            <div key={i} className='tabular-nums flex items-center gap-1.5 flex-wrap'>
                                                <span>
                                                    {kd.label}: <span className='font-medium text-[#0F172A]'>{kd.date}</span>
                                                </span>
                                                {kd.sourcePage && (
                                                    <button
                                                        type='button'
                                                        onClick={() => onNavigate({ view: 'review', tenderId })}
                                                        className='text-[11px] font-mono-code text-[#0F766E] hover:underline cursor-pointer'
                                                    >
                                                        (p.{kd.sourcePage})
                                                    </button>
                                                )}
                                            </div>
                                        ))}
                                    </div>
                                </div>

                                <div className='p-3.5 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] space-y-2'>
                                    <div className='text-xs font-semibold text-[#0F172A]'>Submission Instructions</div>
                                    <ul className='text-xs text-[#475569] space-y-1 list-disc pl-4'>
                                        {(analysis.briefing?.submissionInstructions || []).map((inst, i) => (
                                            <li key={i}>{inst}</li>
                                        ))}
                                    </ul>
                                </div>
                            </div>
                        </div>

                        <div className='lg:col-span-4 bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4'>
                            <div className='flex items-center justify-between'>
                                <h3 className='font-display text-sm font-semibold text-[#0F172A]'>Win Probability</h3>
                                <span className='font-display text-2xl font-bold text-[#0F766E] tabular-nums'>
                                    {analysis.winProbability ?? 0}%
                                </span>
                            </div>

                            {analysis.coverageSummary && (
                                <div className='grid grid-cols-4 gap-2 text-center p-2.5 rounded-md bg-[#F8FAFC] border border-[#E2E8F0] tabular-nums'>
                                    <div>
                                        <div className='text-xs font-bold text-[#0F172A]'>{analysis.coverageSummary.required}</div>
                                        <div className='text-[10px] text-[#64748B]'>Required</div>
                                    </div>
                                    <div>
                                        <div className='text-xs font-bold text-emerald-700'>{analysis.coverageSummary.present}</div>
                                        <div className='text-[10px] text-[#64748B]'>Present</div>
                                    </div>
                                    <div>
                                        <div className='text-xs font-bold text-amber-700'>{analysis.coverageSummary.expired}</div>
                                        <div className='text-[10px] text-[#64748B]'>Expired</div>
                                    </div>
                                    <div>
                                        <div className='text-xs font-bold text-red-700'>{analysis.coverageSummary.missing}</div>
                                        <div className='text-[10px] text-[#64748B]'>Missing</div>
                                    </div>
                                </div>
                            )}

                            <div className='space-y-2'>
                                {(analysis.winFactors || []).map((wf, idx) => (
                                    <div key={idx} className='text-xs border-b border-[#E2E8F0] pb-2 last:border-b-0'>
                                        <div className='flex items-center justify-between font-medium text-[#0F172A]'>
                                            <span>{wf.factor}</span>
                                            <span className={`tabular-nums ${wf.impact >= 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                                                {wf.impact >= 0 ? `+${wf.impact}` : wf.impact} pts
                                            </span>
                                        </div>
                                        {wf.note && <div className='text-[11px] text-[#64748B] mt-0.5'>{wf.note}</div>}
                                    </div>
                                ))}
                            </div>
                        </div>
                    </div>

                    {/* Disqualification Red Flags */}
                    <div className='bg-white border border-[#E2E8F0] rounded-lg overflow-hidden'>
                        <div className='px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between'>
                            <div className='flex items-center gap-2'>
                                <AlertOctagon className='w-4 h-4 text-[#B91C1C]' />
                                <h3 className='font-display text-sm font-semibold text-[#0F172A]'>
                                    Disqualification Red Flags ({analysis.disqualificationRedFlags?.length || 0})
                                </h3>
                            </div>
                            <button
                                type='button'
                                onClick={() => onNavigate({ view: 'vault' })}
                                className='text-xs font-medium text-[#0F766E] hover:underline cursor-pointer'
                            >
                                Resolve in Knowledge Vault
                            </button>
                        </div>
                        {(analysis.disqualificationRedFlags || []).length === 0 ? (
                            <div className='p-5 text-xs text-emerald-700 flex items-center gap-2'>
                                <CheckCircle2 className='w-4 h-4' />
                                <span>No critical administrative disqualification flags detected against your Vault.</span>
                            </div>
                        ) : (
                            <div className='divide-y divide-[#E2E8F0]'>
                                {(analysis.disqualificationRedFlags || []).map((flag) => (
                                    <div key={flag.id} className='p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3'>
                                        <div className='space-y-1'>
                                            <div className='flex items-center gap-2'>
                                                <span
                                                    className={`px-1.5 py-0.5 text-[11px] font-medium rounded border uppercase ${
                                                        flag.severity === 'high'
                                                            ? 'bg-red-50 text-red-700 border-red-200'
                                                            : flag.severity === 'medium'
                                                            ? 'bg-amber-50 text-amber-800 border-amber-200'
                                                            : 'bg-slate-100 text-slate-700 border-slate-200'
                                                    }`}
                                                >
                                                    {flag.severity} risk
                                                </span>
                                                <span className='text-sm font-semibold text-[#0F172A]'>{flag.issue}</span>
                                            </div>
                                            {flag.missingOrExpiredItem && (
                                                <div className='text-xs text-[#B91C1C]'>
                                                    Missing / Non-compliant item: {flag.missingOrExpiredItem}
                                                </div>
                                            )}
                                            <div className='text-xs text-[#475569]'>Action: {flag.recommendation}</div>
                                        </div>
                                        <div className='text-[11px] font-mono-code text-[#64748B] shrink-0'>
                                            {flag.sourceClause || ''}
                                            {flag.sourcePage ? ` · p.${flag.sourcePage}` : ''}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    {/* Mandatory Requirements Checklist */}
                    <div className='bg-white border border-[#E2E8F0] rounded-lg overflow-hidden'>
                        <div className='px-5 py-3.5 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3'>
                            <div>
                                <h3 className='font-display text-sm font-semibold text-[#0F172A]'>Requirements & Compliance Checklist</h3>
                                <p className='text-xs text-[#64748B]'>
                                    Verified directly from tender clauses vs Company Knowledge Vault evidence. Tick completed items or draft
                                    notes.
                                </p>
                            </div>
                            <div className='flex flex-wrap items-center gap-2'>
                                <button
                                    type='button'
                                    disabled={reqBusy}
                                    onClick={() => void handleAiDraftRequirements()}
                                    className='inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] text-xs font-medium text-[#0F766E] cursor-pointer disabled:opacity-50'
                                >
                                    <Sparkles className='w-3 h-3' />
                                    <span>Let AI Draft Tasks</span>
                                </button>
                                <button
                                    type='button'
                                    disabled={reqBusy}
                                    onClick={() => void handleImportExpertLibrary()}
                                    className='inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] text-xs font-medium text-[#0F172A] cursor-pointer disabled:opacity-50'
                                >
                                    <BookOpen className='w-3 h-3 text-[#0F766E]' />
                                    <span>Import Expert Library</span>
                                </button>
                                <div className='flex flex-wrap items-center gap-1'>
                                    {(
                                        [
                                            { id: 'all', label: 'All' },
                                            { id: 'mandatory', label: 'Mandatory' },
                                            { id: 'conditional', label: 'Conditional' },
                                            { id: 'recommended', label: 'Recommended' },
                                            { id: 'confirmation_required', label: 'Needs Confirmation' }
                                        ] as const
                                    ).map((f) => (
                                        <button
                                            key={f.id}
                                            type='button'
                                            onClick={() => setReqFilter(f.id)}
                                            className={`px-2 py-1 rounded text-xs font-medium border cursor-pointer ${
                                                reqFilter === f.id
                                                    ? 'bg-[#0F172A] text-white border-[#0F172A]'
                                                    : 'bg-white text-[#475569] border-[#E2E8F0] hover:bg-[#F8FAFC]'
                                            }`}
                                        >
                                            {f.label}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        </div>

                        <div className='divide-y divide-[#E2E8F0]'>
                            {filteredRequirements.map((req) => {
                                const needsHumanDoc = /(sign|wet|affidavit|certificate|pin|coida|insurance|csd|cipc|bank)/i.test(
                                    `${req.category} ${req.requirement}`
                                )
                                return (
                                    <div key={req.id} className='px-5 py-3 flex flex-wrap items-start justify-between gap-3'>
                                        <div className='flex items-start gap-3 max-w-3xl'>
                                            <input
                                                type='checkbox'
                                                aria-label={`Mark requirement "${req.requirement}" complete`}
                                                checked={req.satisfied}
                                                disabled={reqBusy}
                                                onChange={(e) => void handleToggleRequirement(req.id, e.target.checked)}
                                                className='mt-1 h-4 w-4 rounded border-[#CBD5E1] accent-[#0F766E] cursor-pointer'
                                            />
                                            <div className='space-y-1'>
                                                <div className='flex flex-wrap items-center gap-2'>
                                                    <span
                                                        className={`px-1.5 py-0.5 text-[11px] font-medium rounded border ${
                                                            req.satisfied
                                                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                                                : 'bg-red-50 text-red-700 border-red-200'
                                                        }`}
                                                    >
                                                        {req.satisfied ? 'Satisfied' : 'Action Required'}
                                                    </span>
                                                    <span
                                                        className={`px-1.5 py-0.5 text-[10px] font-semibold rounded border ${
                                                            needsHumanDoc
                                                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                                                : 'bg-teal-50 text-[#0F766E] border-teal-200'
                                                        }`}
                                                    >
                                                        {needsHumanDoc ? 'Needs you' : 'AI can draft'}
                                                    </span>
                                                    <span className='px-1.5 py-0.5 text-[11px] rounded bg-slate-100 text-[#475569] border border-[#E2E8F0]'>
                                                        {req.classification.replace(/_/g, ' ')}
                                                    </span>
                                                    <span className='text-xs font-semibold text-[#0F172A]'>{req.requirement}</span>
                                                </div>
                                                <div className='text-xs text-[#64748B]'>
                                                    Evidence: {req.vaultEvidence || 'No matching record found in Vault'}
                                                    {req.note ? ` · ${req.note}` : ''}
                                                </div>
                                            </div>
                                        </div>
                                        <div className='text-[11px] font-mono-code text-[#64748B] shrink-0 flex items-center gap-1'>
                                            <span>{req.sourceClause || req.category}</span>
                                            {req.sourcePage && (
                                                <button
                                                    type='button'
                                                    onClick={() => onNavigate({ view: 'review', tenderId })}
                                                    className='text-[#0F766E] hover:underline cursor-pointer'
                                                >
                                                    · p.{req.sourcePage}
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                )
                            })}
                        </div>
                    </div>

                    {/* Evaluation Criteria + Strategic Win Advice (Clearly Separated) */}
                    <div className='grid grid-cols-1 lg:grid-cols-12 gap-6'>
                        <div className='lg:col-span-6 bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3'>
                            <h3 className='font-display text-sm font-semibold text-[#0F172A]'>Evaluation Criteria & Scoring Breakdown</h3>
                            <div className='text-xs text-[#475569] flex flex-wrap gap-3'>
                                <span>
                                    Methodology:{' '}
                                    <strong className='text-[#0F172A]'>{analysis.evaluationCriteria?.method || '80/20'}</strong>
                                </span>
                                {analysis.evaluationCriteria?.functionalityThreshold !== undefined && (
                                    <span>
                                        Functionality Threshold:{' '}
                                        <strong className='text-[#0F172A] tabular-nums'>
                                            {analysis.evaluationCriteria.functionalityThreshold}%
                                        </strong>
                                    </span>
                                )}
                                <span>
                                    Two-Envelope:{' '}
                                    <strong className='text-[#0F172A]'>
                                        {analysis.evaluationCriteria?.twoEnvelopeProcess ? 'Yes' : 'No'}
                                    </strong>
                                </span>
                            </div>
                            {analysis.evaluationCriteria?.specificGoalsNotes && (
                                <p className='text-xs text-[#64748B]'>{analysis.evaluationCriteria.specificGoalsNotes}</p>
                            )}

                            <div className='border border-[#E2E8F0] rounded-md overflow-hidden'>
                                <table className='w-full text-left border-collapse text-xs'>
                                    <thead>
                                        <tr className='bg-[#F8FAFC] border-b border-[#E2E8F0] text-[#64748B]'>
                                            <th className='py-2 px-3'>Criterion</th>
                                            <th className='py-2 px-3 text-right'>Weight / Max</th>
                                            <th className='py-2 px-3 text-right'>Min</th>
                                        </tr>
                                    </thead>
                                    <tbody className='divide-y divide-[#E2E8F0]'>
                                        {(analysis.evaluationCriteria?.breakdown || []).map((b, i) => (
                                            <tr key={i}>
                                                <td className='py-2 px-3'>
                                                    <div className='font-medium text-[#0F172A]'>{b.criterion}</div>
                                                    {b.notes && <div className='text-[11px] text-[#64748B]'>{b.notes}</div>}
                                                </td>
                                                <td className='py-2 px-3 text-right tabular-nums'>{b.maxPoints || b.weight}</td>
                                                <td className='py-2 px-3 text-right tabular-nums'>{b.minimumScore ?? '—'}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </div>

                        <div className='lg:col-span-6 bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3'>
                            <div className='flex items-center justify-between'>
                                <div>
                                    <h3 className='font-display text-sm font-semibold text-[#0F172A]'>
                                        AI Strategic Win Advice (Advisory Only)
                                    </h3>
                                    <p className='text-[11px] text-[#64748B]'>
                                        Separate from mandatory tender compliance. Accept, edit, or reject before proposal drafting.
                                    </p>
                                </div>
                            </div>

                            <div className='space-y-3'>
                                {(analysis.strategicAdvice || []).map((adv) => (
                                    <div key={adv.id} className='p-3.5 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] space-y-2'>
                                        <div className='flex items-center justify-between gap-2 text-[11px]'>
                                            <div className='flex items-center gap-1.5'>
                                                <span className='px-1.5 py-0.5 rounded border border-[#E2E8F0] bg-white font-medium uppercase text-[#0F172A]'>
                                                    {adv.area}
                                                </span>
                                                <span className='text-[#64748B]'>
                                                    {adv.sourceSection || 'Tender Spec'}
                                                    {adv.sourcePage ? ` · p.${adv.sourcePage}` : ''}
                                                </span>
                                            </div>
                                            <span
                                                className={`px-1.5 py-0.5 rounded border font-medium ${
                                                    adv.userDecision === 'accepted' || adv.userDecision === 'edited'
                                                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                                        : adv.userDecision === 'rejected'
                                                        ? 'bg-slate-100 text-slate-600 border-slate-200'
                                                        : 'bg-amber-50 text-amber-800 border-amber-200'
                                                }`}
                                            >
                                                {adv.userDecision}
                                            </span>
                                        </div>

                                        {editingAdviceId === adv.id ? (
                                            <div className='space-y-2'>
                                                <textarea
                                                    rows={2}
                                                    value={adviceDraft}
                                                    onChange={(e) => setAdviceDraft(e.target.value)}
                                                    className='w-full p-2 text-xs border border-[#E2E8F0] rounded bg-white'
                                                />
                                                <input
                                                    type='text'
                                                    value={adviceFeedback}
                                                    onChange={(e) => setAdviceFeedback(e.target.value)}
                                                    placeholder='Optional rationale / note for team...'
                                                    className='w-full px-2 py-1 text-xs border border-[#E2E8F0] rounded bg-white'
                                                />
                                                <div className='flex items-center gap-2'>
                                                    <button
                                                        type='button'
                                                        onClick={() => handleAdviceDecision(adv, 'edited')}
                                                        className='px-2.5 py-1 rounded bg-[#0F766E] text-white text-xs font-medium cursor-pointer'
                                                    >
                                                        Save Edit
                                                    </button>
                                                    <button
                                                        type='button'
                                                        onClick={() => setEditingAdviceId(null)}
                                                        className='px-2.5 py-1 rounded border border-[#E2E8F0] bg-white text-xs cursor-pointer'
                                                    >
                                                        Cancel
                                                    </button>
                                                </div>
                                            </div>
                                        ) : (
                                            <>
                                                <div className='text-xs font-medium text-[#0F172A]'>{adv.recommendation}</div>
                                                <div className='text-[11px] text-[#475569]'>{adv.rationale}</div>
                                                <div className='flex items-center gap-2 pt-1'>
                                                    <button
                                                        type='button'
                                                        onClick={() => handleAdviceDecision(adv, 'accepted')}
                                                        className='inline-flex items-center gap-1 px-2 py-1 rounded border border-emerald-200 bg-white hover:bg-emerald-50 text-[11px] font-medium text-emerald-800 cursor-pointer'
                                                    >
                                                        <Check className='w-3 h-3' /> Accept
                                                    </button>
                                                    <button
                                                        type='button'
                                                        onClick={() => {
                                                            setEditingAdviceId(adv.id)
                                                            setAdviceDraft(adv.recommendation)
                                                            setAdviceFeedback(adv.userFeedback || '')
                                                        }}
                                                        className='inline-flex items-center gap-1 px-2 py-1 rounded border border-[#E2E8F0] bg-white hover:bg-[#F1F5F9] text-[11px] font-medium text-[#0F172A] cursor-pointer'
                                                    >
                                                        <Edit3 className='w-3 h-3' /> Edit
                                                    </button>
                                                    <button
                                                        type='button'
                                                        onClick={() => handleAdviceDecision(adv, 'rejected')}
                                                        className='inline-flex items-center gap-1 px-2 py-1 rounded border border-[#E2E8F0] bg-white hover:bg-red-50 text-[11px] font-medium text-[#64748B] hover:text-red-700 cursor-pointer'
                                                    >
                                                        <X className='w-3 h-3' /> Reject
                                                    </button>
                                                </div>
                                            </>
                                        )}
                                    </div>
                                ))}
                            </div>
                        </div>
                    </div>

                    {/* Required Returnables Summary */}
                    {(analysis.requiredReturnables || []).length > 0 && (
                        <div className='bg-white border border-[#E2E8F0] rounded-lg p-5'>
                            <div className='flex items-center justify-between mb-3'>
                                <h3 className='font-display text-sm font-semibold text-[#0F172A] flex items-center gap-2'>
                                    <FileCheck2 className='w-4 h-4 text-[#0F766E]' />
                                    <span>Required Returnable Schedules</span>
                                </h3>
                                <button
                                    type='button'
                                    onClick={handleAutofill}
                                    disabled={autofilling}
                                    className='text-xs font-medium text-[#0F766E] hover:underline cursor-pointer'
                                >
                                    {autofilling ? 'Populating...' : 'Populate All Returnables'}
                                </button>
                            </div>
                            <div className='grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3'>
                                {(analysis.requiredReturnables || []).map((ret, i) => (
                                    <div key={i} className='p-3 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] text-xs'>
                                        <div className='flex items-center justify-between font-semibold text-[#0F172A]'>
                                            <span>{ret.formCode}</span>
                                            <span className='font-mono-code text-[11px] text-[#64748B]'>#{ret.orderIndex}</span>
                                        </div>
                                        <div className='text-[#475569] mt-0.5 truncate'>{ret.name}</div>
                                        <div className='text-[11px] text-[#64748B] mt-1'>
                                            {ret.mandatory ? 'Mandatory' : 'Conditional'} · {ret.status.replace(/_/g, ' ')}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}
                </>
            )}
        </div>
    )
}

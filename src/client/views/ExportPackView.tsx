import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, ArrowDown, ArrowUp, CheckCircle2, Download, FileArchive, FileText, ShieldAlert } from 'lucide-react'
import type { ActiveRoute } from '../components/AppShell'
import { apiDownloadFile, apiRequest } from '../lib/api'
import type { SubmissionWorkspaceData, TenderDetail, TenderExportRecord } from '../types'

interface ExportPackViewProps {
    tenderId: number
    onNavigate: (route: ActiveRoute) => void
    onTitleLoaded?: (title: string) => void
}

const DEFAULT_SECTION_ORDER = [
    { key: 'SBD1', label: '01 · SBD 1 Invitation & Bidder Particulars (PDF)' },
    { key: 'SBD4', label: '02 · SBD 4 Bidder Disclosure (PDF)' },
    { key: 'SBD6_1', label: '03 · SBD 6.1 Preference Points Claim Form (PDF)' },
    { key: 'COMPANY_INFO', label: '04 · Corporate & Banking Particulars Schedule (PDF)' },
    { key: 'PRICING', label: '05 · Pricing Schedule & Cost Breakdown (PDF)' },
    { key: 'TECHNICAL', label: '06 · Technical Proposal & Methodology (DOCX + PDF)' },
    { key: 'VAULT_SUPPORTING', label: '07 · Verified Knowledge Vault Certificates (CIPC, Tax, CSD, B-BBEE)' }
]

const SUBMISSION_CHECKLIST_ITEMS = [
    'Compulsory briefing session attended (if required) and attendance register signed',
    'All SBD returnables, pricing schedules, and declarations wet-signed and initialled',
    'Required physical copies / electronic portal files formatted and size-checked',
    'Submission delivery or portal upload confirmed and official receipt logged'
]

export function ExportPackView({ tenderId, onNavigate, onTitleLoaded }: ExportPackViewProps) {
    const [detail, setDetail] = useState<TenderDetail | null>(null)
    const [loading, setLoading] = useState(true)
    const [format, setFormat] = useState<'zip' | 'pdf'>('zip')
    const [order, setOrder] = useState(DEFAULT_SECTION_ORDER)
    const [confirmWarnings, setConfirmWarnings] = useState(false)
    const [generating, setGenerating] = useState(false)
    const [submissionWs, setSubmissionWs] = useState<SubmissionWorkspaceData | null>(null)
    const [portalName, setPortalName] = useState('National Treasury eTenders')
    const [submissionMethod, setSubmissionMethod] = useState('Electronic Portal Upload')
    const [receiptReference, setReceiptReference] = useState('')
    const [submissionNotes, setSubmissionNotes] = useState('')
    const [humanConfirmedSubmit, setHumanConfirmedSubmit] = useState(false)
    const [recordingReceipt, setRecordingReceipt] = useState(false)
    const [checklist, setChecklist] = useState<boolean[]>([false, false, false, false])
    const [savingChecklist, setSavingChecklist] = useState(false)
    const [error, setError] = useState<string | null>(null)

    const loadDetail = useCallback(async () => {
        setLoading(true)
        setError(null)
        try {
            const [data, sub] = await Promise.all([
                apiRequest<TenderDetail>(`/api/autom8/tenders/${tenderId}`),
                apiRequest<SubmissionWorkspaceData>(`/api/autom8/tenders/${tenderId}/submission`).catch(() => null)
            ])
            setDetail(data)
            setSubmissionWs(sub)
            if (Array.isArray(data.tender.submissionChecklist) && data.tender.submissionChecklist.length === 4) {
                setChecklist(data.tender.submissionChecklist.map(Boolean))
            }
            onTitleLoaded?.(data.tender.title)
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to load export packager.')
        } finally {
            setLoading(false)
        }
    }, [tenderId, onTitleLoaded])

    useEffect(() => {
        void loadDetail()
    }, [loadDetail])

    const handleToggleChecklistItem = async (idx: number) => {
        const next = checklist.map((val, i) => (i === idx ? !val : val))
        setChecklist(next)
        setSavingChecklist(true)
        setError(null)
        try {
            await apiRequest(`/api/autom8/tenders/${tenderId}/submission-checklist`, {
                method: 'PATCH',
                body: JSON.stringify({ checklist: next })
            })
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to save checklist.')
        } finally {
            setSavingChecklist(false)
        }
    }

    const handleRecordSubmission = async (e: React.FormEvent) => {
        e.preventDefault()
        setRecordingReceipt(true)
        setError(null)
        try {
            await apiRequest(`/api/autom8/tenders/${tenderId}/submission/confirm`, {
                method: 'POST',
                body: JSON.stringify({
                    portalName,
                    submissionMethod,
                    receiptReference,
                    notes: submissionNotes,
                    humanConfirmed: humanConfirmedSubmit
                })
            })
            setReceiptReference('')
            setSubmissionNotes('')
            setHumanConfirmedSubmit(false)
            await loadDetail()
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to log submission receipt.')
        } finally {
            setRecordingReceipt(false)
        }
    }

    const moveItem = (index: number, delta: -1 | 1) => {
        const target = index + delta
        if (target < 0 || target >= order.length) return
        const next = [...order]
        const [removed] = next.splice(index, 1)
        next.splice(target, 0, removed)
        setOrder(next)
    }

    const handleGenerate = async () => {
        setGenerating(true)
        setError(null)
        try {
            await apiRequest<TenderExportRecord>(`/api/autom8/tenders/${tenderId}/export`, {
                method: 'POST',
                body: JSON.stringify({
                    format,
                    documentOrder: order.map((o) => o.key),
                    confirmPreSubmissionWarnings: confirmWarnings
                })
            })
            await loadDetail()
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to generate export pack.')
        } finally {
            setGenerating(false)
        }
    }

    if (loading && !detail) {
        return <div className='p-8 text-sm text-[#64748B]'>Loading export packager...</div>
    }

    if (!detail) {
        return <div className='p-8 text-sm text-red-700'>{error || 'Tender not found.'}</div>
    }

    const missingMandatoryCount = detail.formFields.filter(
        (f) => f.mandatory && (!f.value || f.status === 'missing' || f.status === 'rejected')
    ).length
    const needsReviewCount = detail.formFields.filter((f) => f.status === 'needs_review').length
    const redFlagsCount = detail.analysis?.disqualificationRedFlags?.length || 0
    const hasBlockers = missingMandatoryCount > 0 || redFlagsCount > 0

    return (
        <div className='p-6 max-w-[1400px] mx-auto space-y-6'>
            {error && <div className='p-3 rounded-md border border-red-200 bg-red-50 text-xs text-red-700'>{error}</div>}

            <div className='grid grid-cols-1 lg:grid-cols-12 gap-6'>
                {/* Left: Pre-Submission Readiness & Ordering */}
                <div className='lg:col-span-7 space-y-6'>
                    <div className='bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4'>
                        <div className='flex items-center justify-between'>
                            <h2 className='font-display text-sm font-semibold text-[#0F172A]'>Pre-Submission Compliance Readiness</h2>
                            <button
                                type='button'
                                onClick={() => onNavigate({ view: 'review', tenderId })}
                                className='text-xs font-medium text-[#0F766E] hover:underline cursor-pointer'
                            >
                                Back to HITL Review
                            </button>
                        </div>

                        <div className='space-y-2.5 text-xs'>
                            <div className='p-3 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between'>
                                <div className='flex items-center gap-2'>
                                    {missingMandatoryCount === 0 ? (
                                        <CheckCircle2 className='w-4 h-4 text-emerald-700' />
                                    ) : (
                                        <AlertTriangle className='w-4 h-4 text-red-700' />
                                    )}
                                    <span className='font-medium text-[#0F172A]'>Mandatory Returnable Fields</span>
                                </div>
                                <span className='tabular-nums font-medium'>
                                    {missingMandatoryCount === 0
                                        ? 'All mandatory fields populated'
                                        : `${missingMandatoryCount} mandatory fields missing`}
                                </span>
                            </div>

                            <div className='p-3 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between'>
                                <div className='flex items-center gap-2'>
                                    {needsReviewCount === 0 ? (
                                        <CheckCircle2 className='w-4 h-4 text-emerald-700' />
                                    ) : (
                                        <ShieldAlert className='w-4 h-4 text-amber-700' />
                                    )}
                                    <span className='font-medium text-[#0F172A]'>Low-Confidence HITL Sign-Off</span>
                                </div>
                                <span className='tabular-nums font-medium'>
                                    {needsReviewCount === 0 ? 'No unreviewed fields' : `${needsReviewCount} fields awaiting human review`}
                                </span>
                            </div>

                            <div className='p-3 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between'>
                                <div className='flex items-center gap-2'>
                                    {redFlagsCount === 0 ? (
                                        <CheckCircle2 className='w-4 h-4 text-emerald-700' />
                                    ) : (
                                        <AlertTriangle className='w-4 h-4 text-red-700' />
                                    )}
                                    <span className='font-medium text-[#0F172A]'>Disqualification Red Flags</span>
                                </div>
                                <span className='tabular-nums font-medium'>
                                    {redFlagsCount === 0 ? 'None open' : `${redFlagsCount} red flags in Briefing`}
                                </span>
                            </div>
                        </div>

                        {/* Interactive 4-item Bidder Pre-Submission Sign-Off Checklist */}
                        <div className='pt-3 border-t border-[#E2E8F0] space-y-2'>
                            <div className='flex items-center justify-between text-xs'>
                                <span className='font-semibold text-[#0F172A]'>Persisted Bidder Sign-Off Checklist</span>
                                <span className='text-[11px] text-[#64748B] tabular-nums'>
                                    {checklist.filter(Boolean).length}/4 complete {savingChecklist ? '· Saving...' : ''}
                                </span>
                            </div>
                            <div className='space-y-1.5'>
                                {SUBMISSION_CHECKLIST_ITEMS.map((label, idx) => (
                                    <label
                                        key={idx}
                                        className='flex items-start gap-2.5 p-2 rounded border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] text-xs text-[#334155] cursor-pointer'
                                    >
                                        <input
                                            type='checkbox'
                                            checked={Boolean(checklist[idx])}
                                            onChange={() => void handleToggleChecklistItem(idx)}
                                            className='mt-0.5 h-3.5 w-3.5 accent-[#0F766E]'
                                        />
                                        <span className={checklist[idx] ? 'line-through text-[#64748B]' : 'text-[#0F172A]'}>{label}</span>
                                    </label>
                                ))}
                            </div>
                        </div>
                    </div>

                    {/* Document Sequence Ordering */}
                    <div className='bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3'>
                        <div>
                            <h2 className='font-display text-sm font-semibold text-[#0F172A]'>Tender Submission Document Order</h2>
                            <p className='text-xs text-[#64748B]'>
                                Arrange returnables and supporting compliance annexures in the exact sequence requested by the issuing
                                authority.
                            </p>
                        </div>
                        <div className='divide-y divide-[#E2E8F0] border border-[#E2E8F0] rounded-md'>
                            {order.map((item, idx) => (
                                <div key={item.key} className='px-3 py-2.5 flex items-center justify-between gap-3 text-xs'>
                                    <div className='flex items-center gap-2.5'>
                                        <span className='font-mono-code font-semibold text-[#64748B] tabular-nums'>#{idx + 1}</span>
                                        <span className='font-medium text-[#0F172A]'>{item.label}</span>
                                    </div>
                                    <div className='flex items-center gap-1'>
                                        <button
                                            type='button'
                                            disabled={idx === 0}
                                            onClick={() => moveItem(idx, -1)}
                                            aria-label={`Move ${item.label} up`}
                                            className='p-1 rounded border border-[#E2E8F0] disabled:opacity-40 hover:bg-[#F1F5F9] cursor-pointer'
                                        >
                                            <ArrowUp className='w-3 h-3' />
                                        </button>
                                        <button
                                            type='button'
                                            disabled={idx === order.length - 1}
                                            onClick={() => moveItem(idx, 1)}
                                            aria-label={`Move ${item.label} down`}
                                            className='p-1 rounded border border-[#E2E8F0] disabled:opacity-40 hover:bg-[#F1F5F9] cursor-pointer'
                                        >
                                            <ArrowDown className='w-3 h-3' />
                                        </button>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                </div>

                {/* Right: Generate & Download Exports */}
                <div className='lg:col-span-5 space-y-6'>
                    <div className='bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4'>
                        <h2 className='font-display text-sm font-semibold text-[#0F172A]'>Generate Submission Pack</h2>

                        <div className='grid grid-cols-2 gap-3'>
                            <button
                                type='button'
                                onClick={() => setFormat('zip')}
                                className={`p-3 rounded-md border text-left cursor-pointer ${
                                    format === 'zip' ? 'border-[#0F766E] bg-teal-50/40' : 'border-[#E2E8F0] hover:bg-[#F8FAFC]'
                                }`}
                            >
                                <FileArchive className='w-4 h-4 text-[#0F766E] mb-1.5' />
                                <div className='text-xs font-semibold text-[#0F172A]'>Ordered ZIP Pack</div>
                                <div className='text-[11px] text-[#64748B] mt-0.5'>
                                    PDFs + Editable Technical Proposal (.docx) + Checklist + Vault files
                                </div>
                            </button>

                            <button
                                type='button'
                                onClick={() => setFormat('pdf')}
                                className={`p-3 rounded-md border text-left cursor-pointer ${
                                    format === 'pdf' ? 'border-[#0F766E] bg-teal-50/40' : 'border-[#E2E8F0] hover:bg-[#F8FAFC]'
                                }`}
                            >
                                <FileText className='w-4 h-4 text-[#0F766E] mb-1.5' />
                                <div className='text-xs font-semibold text-[#0F172A]'>Merged Single PDF</div>
                                <div className='text-[11px] text-[#64748B] mt-0.5'>
                                    Combined PDF binder with Checklist, SBDs & Vault PDFs in sequence
                                </div>
                            </button>
                        </div>

                        <label className='flex items-start gap-2.5 p-3 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] text-xs text-[#334155] cursor-pointer'>
                            <input
                                type='checkbox'
                                checked={confirmWarnings}
                                onChange={(e) => setConfirmWarnings(e.target.checked)}
                                className='mt-0.5'
                            />
                            <span>
                                I acknowledge that all wet signatures, witness signatures, and final pricing confirmations must be verified
                                by an authorised company officer before external submission.
                                {hasBlockers ? ' (Confirm pre-submission compliance warnings above.)' : ''}
                            </span>
                        </label>

                        <button
                            type='button'
                            disabled={generating || !confirmWarnings}
                            onClick={handleGenerate}
                            className='w-full py-2.5 px-4 rounded-md bg-[#0F766E] hover:bg-[#0D9488] disabled:opacity-50 text-white text-xs font-medium cursor-pointer'
                        >
                            {generating
                                ? 'Assembling Submission Pack...'
                                : format === 'zip'
                                ? 'Generate Ordered ZIP Submission Pack'
                                : 'Generate Merged Compliance PDF'}
                        </button>
                    </div>

                    {/* Export History */}
                    <div className='bg-white border border-[#E2E8F0] rounded-lg overflow-hidden'>
                        <div className='px-4 py-3 border-b border-[#E2E8F0]'>
                            <h2 className='font-display text-sm font-semibold text-[#0F172A]'>Generated Packs ({detail.exports.length})</h2>
                        </div>
                        {detail.exports.length === 0 ? (
                            <div className='p-6 text-xs text-[#64748B]'>No exports generated yet for this tender.</div>
                        ) : (
                            <div className='divide-y divide-[#E2E8F0]'>
                                {detail.exports.map((exp) => (
                                    <div key={exp.id} className='p-4 space-y-2'>
                                        <div className='flex items-center justify-between gap-2'>
                                            <div className='min-w-0'>
                                                <div className='text-xs font-semibold text-[#0F172A] truncate'>{exp.fileName}</div>
                                                <div className='text-[11px] text-[#64748B] tabular-nums'>
                                                    {exp.exportFormat.toUpperCase()} · {new Date(exp.createdAt).toLocaleString()}
                                                </div>
                                            </div>
                                            <button
                                                type='button'
                                                onClick={() =>
                                                    apiDownloadFile(
                                                        `/api/autom8/tenders/${tenderId}/exports/${exp.id}/download`,
                                                        exp.fileName
                                                    )
                                                }
                                                className='inline-flex items-center gap-1 px-3 py-1.5 rounded bg-[#0F172A] text-white text-xs font-medium shrink-0 cursor-pointer'
                                            >
                                                <Download className='w-3.5 h-3.5' />
                                                <span>Download</span>
                                            </button>
                                        </div>

                                        {exp.manifest && exp.manifest.length > 0 && (
                                            <div className='text-[11px] text-[#475569] bg-[#F8FAFC] border border-[#E2E8F0] rounded p-2 space-y-0.5'>
                                                {exp.manifest.map((m) => (
                                                    <div key={m.order} className='flex items-center justify-between'>
                                                        <span className='truncate'>{m.fileName}</span>
                                                        <span className='font-mono-code text-[10px] uppercase text-[#64748B]'>
                                                            {m.status}
                                                        </span>
                                                    </div>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    {/* Submission Assistant Validator & Receipt Logger */}
                    {submissionWs && (
                        <div className='bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4'>
                            <div>
                                <h2 className='font-display text-sm font-semibold text-[#0F172A]'>
                                    Submission Assistant & Portal Validator
                                </h2>
                                <p className='text-xs text-[#64748B] mt-0.5'>
                                    Verifies file count, upload size limits, naming, sequence, and logs human-confirmed submission receipts.
                                    Autom8 never auto-submits without explicit confirmation.
                                </p>
                            </div>

                            <div className='space-y-2 text-xs'>
                                {submissionWs.checks.map((chk, idx) => (
                                    <div
                                        key={idx}
                                        className='p-2.5 rounded border border-[#E2E8F0] bg-[#F8FAFC] flex items-start justify-between gap-2'
                                    >
                                        <div>
                                            <div className='font-medium text-[#0F172A]'>{chk.label}</div>
                                            <div className='text-[11px] text-[#64748B]'>{chk.detail}</div>
                                        </div>
                                        <span
                                            className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase shrink-0 ${
                                                chk.passed ? 'bg-[#CCFBF1] text-[#0F766E]' : 'bg-[#FEE2E2] text-[#B91C1C]'
                                            }`}
                                        >
                                            {chk.passed ? 'Pass' : 'Attention'}
                                        </span>
                                    </div>
                                ))}
                            </div>

                            <form onSubmit={(e) => void handleRecordSubmission(e)} className='pt-3 border-t border-[#E2E8F0] space-y-3'>
                                <div className='text-xs font-semibold text-[#0F172A]'>Confirm External Portal / Tender-Box Submission</div>
                                <div className='grid grid-cols-1 sm:grid-cols-2 gap-2'>
                                    <div>
                                        <label htmlFor='sub-portal' className='block text-[11px] text-[#475569] mb-1'>
                                            Submission Portal / Location
                                        </label>
                                        <input
                                            id='sub-portal'
                                            required
                                            value={portalName}
                                            onChange={(e) => setPortalName(e.target.value)}
                                            className='w-full px-2.5 py-1.5 rounded border border-[#CBD5E1] text-xs'
                                        />
                                    </div>
                                    <div>
                                        <label htmlFor='sub-receipt' className='block text-[11px] text-[#475569] mb-1'>
                                            Receipt / Confirmation Reference *
                                        </label>
                                        <input
                                            id='sub-receipt'
                                            required
                                            value={receiptReference}
                                            onChange={(e) => setReceiptReference(e.target.value)}
                                            placeholder='e.g. ETEND-2026-99412'
                                            className='w-full px-2.5 py-1.5 rounded border border-[#CBD5E1] text-xs font-mono'
                                        />
                                    </div>
                                    <div className='sm:col-span-2'>
                                        <label htmlFor='sub-method' className='block text-[11px] text-[#475569] mb-1'>
                                            Submission Channel
                                        </label>
                                        <select
                                            id='sub-method'
                                            value={submissionMethod}
                                            onChange={(e) => setSubmissionMethod(e.target.value)}
                                            className='w-full px-2.5 py-1.5 rounded border border-[#CBD5E1] text-xs bg-white'
                                        >
                                            <option value='Electronic Portal Upload'>Electronic Portal Upload</option>
                                            <option value='Physical Tender Box Delivery'>Physical Tender Box Delivery</option>
                                            <option value='Registered Email Submission'>Registered Email Submission</option>
                                        </select>
                                    </div>
                                </div>

                                <label className='flex items-start gap-2 text-xs text-[#334155] cursor-pointer'>
                                    <input
                                        type='checkbox'
                                        checked={humanConfirmedSubmit}
                                        onChange={(e) => setHumanConfirmedSubmit(e.target.checked)}
                                        className='mt-0.5'
                                    />
                                    <span>
                                        I explicitly confirm that an authorised officer completed and verified this tender submission
                                        externally and recorded the genuine receipt above.
                                    </span>
                                </label>

                                <button
                                    type='submit'
                                    disabled={!humanConfirmedSubmit || recordingReceipt || !receiptReference.trim()}
                                    className='w-full py-2 px-3 rounded-md bg-[#0F172A] hover:bg-[#1E293B] disabled:opacity-50 text-white text-xs font-medium cursor-pointer'
                                >
                                    {recordingReceipt ? 'Recording Receipt...' : 'Log Human-Confirmed Submission Receipt'}
                                </button>
                            </form>

                            {submissionWs.submissions.length > 0 && (
                                <div className='pt-2 border-t border-[#E2E8F0] space-y-1.5'>
                                    <div className='text-[11px] font-semibold text-[#64748B]'>Recorded Submission Audit Trail:</div>
                                    {submissionWs.submissions.map((s) => (
                                        <div
                                            key={s.id}
                                            className='p-2 rounded bg-[#F0FDFA] border border-[#99F6E4] text-[11px] text-[#0F172A]'
                                        >
                                            <strong>{s.portalName}</strong> · Ref: <span className='font-mono'>{s.receiptReference}</span> ·
                                            By {s.submittedBy} ({s.submittedAt ? new Date(s.submittedAt).toLocaleString() : ''})
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}
                </div>
            </div>
        </div>
    )
}

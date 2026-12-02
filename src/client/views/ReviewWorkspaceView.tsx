import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
    ArrowRight,
    Check,
    ChevronDown,
    ChevronLeft,
    ChevronRight,
    Download,
    Eye,
    FileSpreadsheet,
    FileText,
    Printer,
    RefreshCw,
    Save,
    Sparkles,
    UploadCloud,
    X
} from 'lucide-react'
import type { ActiveRoute } from '../components/AppShell'
import { apiFetchBytes, apiRequest } from '../lib/api'
import { fillPdfCoordinatesAndInspect, renderPdfPageToCanvas, type PdfOverlayResult } from '../lib/pdfOverlayFiller'
import type { CompanyProfile, FormFieldRecord, MasterDataConflictItem, TenderDetail } from '../types'

interface ReviewWorkspaceViewProps {
    tenderId: number
    onNavigate: (route: ActiveRoute) => void
    onTitleLoaded?: (title: string) => void
}

export function ReviewWorkspaceView({ tenderId, onNavigate, onTitleLoaded }: ReviewWorkspaceViewProps) {
    const [detail, setDetail] = useState<TenderDetail | null>(null)
    const [loading, setLoading] = useState(true)
    const [autofilling, setAutofilling] = useState(false)
    const [statusFilter, setStatusFilter] = useState<string>('all')
    const [activeFormType, setActiveFormType] = useState<string>('ALL')
    const [selectedFileIdx, setSelectedFileIdx] = useState(0)
    const [selectedPageNumber, setSelectedPageNumber] = useState(1)
    const [highlightSnippet, setHighlightSnippet] = useState('')
    const [draftValues, setDraftValues] = useState<Record<number, string>>({})
    const [busyFieldId, setBusyFieldId] = useState<number | null>(null)
    const [masterConflicts, setMasterConflicts] = useState<MasterDataConflictItem[]>([])
    const [profile, setProfile] = useState<CompanyProfile | null>(null)
    const [leftMode, setLeftMode] = useState<'overlay' | 'text' | 'sheet'>('overlay')
    const [origPdfBytes, setOrigPdfBytes] = useState<Uint8Array | null>(null)
    const [overlayResult, setOverlayResult] = useState<PdfOverlayResult | null>(null)
    const [overlayLoading, setOverlayLoading] = useState(false)
    const [overlayError, setOverlayError] = useState<string | null>(null)
    const [showAlignCheck, setShowAlignCheck] = useState(true)
    const [syncNotice, setSyncNotice] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)

    const origCanvasRef = useRef<HTMLCanvasElement | null>(null)
    const filledCanvasRef = useRef<HTMLCanvasElement | null>(null)

    const loadDetail = useCallback(async () => {
        setLoading(true)
        setError(null)
        try {
            const data = await apiRequest<TenderDetail>(`/api/autom8/tenders/${tenderId}`)
            const companyQuery = data.tender.companyId ? `?companyId=${data.tender.companyId}` : ''
            const [syncRes, profRes] = await Promise.all([
                apiRequest<{ conflicts: MasterDataConflictItem[] }>(`/api/autom8/vault/master-sync${companyQuery}`).catch(() => ({
                    conflicts: []
                })),
                apiRequest<CompanyProfile>(`/api/autom8/vault/profile${companyQuery}`).catch(() => null)
            ])
            setDetail(data)
            setMasterConflicts(syncRes.conflicts || [])
            setProfile(profRes)
            onTitleLoaded?.(data.tender.title)
            const initialDrafts: Record<number, string> = {}
            data.formFields.forEach((f) => {
                initialDrafts[f.id] = f.value || ''
            })
            setDraftValues(initialDrafts)
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to load review workspace.')
        } finally {
            setLoading(false)
        }
    }, [tenderId, onTitleLoaded])

    useEffect(() => {
        void loadDetail()
    }, [loadDetail])

    const activeFile = detail?.files[selectedFileIdx] || detail?.files[0]
    const isPdfFile = Boolean(activeFile && (activeFile.mimeType?.includes('pdf') || activeFile.fileName.toLowerCase().endsWith('.pdf')))

    // Load original PDF bytes once per active file
    useEffect(() => {
        if (!activeFile || !isPdfFile) {
            setOrigPdfBytes(null)
            setOverlayResult(null)
            return
        }
        let cancelled = false
        setOverlayLoading(true)
        setOverlayError(null)
        apiFetchBytes(`/api/autom8/tenders/${tenderId}/files/${activeFile.id}/download`)
            .then((bytes) => {
                if (!cancelled) setOrigPdfBytes(bytes)
            })
            .catch((err) => {
                if (!cancelled) {
                    setOverlayError(err instanceof Error ? err.message : 'Unable to stream PDF bytes.')
                    setOverlayLoading(false)
                }
            })
        return () => {
            cancelled = true
        }
    }, [tenderId, activeFile, isPdfFile])

    // Fill coordinates & inspect whenever origPdfBytes, formFields, or profile change
    useEffect(() => {
        if (!origPdfBytes || !detail) return
        let cancelled = false
        setOverlayLoading(true)
        setOverlayError(null)
        fillPdfCoordinatesAndInspect(origPdfBytes, detail.formFields, profile, {
            title: detail.tender.title,
            referenceNumber: detail.tender.referenceNumber,
            issuingOrganization: detail.tender.issuingOrganization
        })
            .then((res) => {
                if (!cancelled) setOverlayResult(res)
            })
            .catch((err) => {
                if (!cancelled) setOverlayError(err instanceof Error ? err.message : 'PDF coordinate overlay failed.')
            })
            .finally(() => {
                if (!cancelled) setOverlayLoading(false)
            })
        return () => {
            cancelled = true
        }
    }, [origPdfBytes, detail, profile])

    // Render Original + Filled pages onto side-by-side canvases when visible
    useEffect(() => {
        if (leftMode !== 'overlay' || !origPdfBytes || !overlayResult) return
        let cancelled = false
        const renderBoth = async () => {
            if (origCanvasRef.current) {
                await renderPdfPageToCanvas(origPdfBytes, selectedPageNumber, origCanvasRef.current, 1.05).catch(() => {})
            }
            if (!cancelled && filledCanvasRef.current) {
                await renderPdfPageToCanvas(overlayResult.filledBytes, selectedPageNumber, filledCanvasRef.current, 1.05).catch(() => {})
            }
        }
        void renderBoth()
        return () => {
            cancelled = true
        }
    }, [leftMode, origPdfBytes, overlayResult, selectedPageNumber])

    const handleRunAutofill = async () => {
        setAutofilling(true)
        setError(null)
        try {
            await apiRequest(`/api/autom8/tenders/${tenderId}/autofill`, { method: 'POST' })
            await loadDetail()
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Autofill failed.')
        } finally {
            setAutofilling(false)
        }
    }

    const handleFieldAction = async (field: FormFieldRecord, status: FormFieldRecord['status'], customValue?: string) => {
        setBusyFieldId(field.id)
        setError(null)
        try {
            const valueToSend = customValue !== undefined ? customValue : draftValues[field.id] ?? field.value ?? ''
            const updated = await apiRequest<FormFieldRecord>(`/api/autom8/tenders/${tenderId}/fields/${field.id}`, {
                method: 'PATCH',
                body: JSON.stringify({ value: valueToSend, status })
            })
            setDetail((prev) =>
                prev
                    ? {
                          ...prev,
                          formFields: prev.formFields.map((f) => (f.id === updated.id ? updated : f))
                      }
                    : prev
            )
            setDraftValues((prev) => ({ ...prev, [updated.id]: updated.value || '' }))
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to save field.')
        } finally {
            setBusyFieldId(null)
        }
    }

    const handleRegenerateRag = async (field: FormFieldRecord) => {
        setBusyFieldId(field.id)
        setError(null)
        try {
            const updated = await apiRequest<FormFieldRecord>(`/api/autom8/tenders/${tenderId}/fields/${field.id}/regenerate`, {
                method: 'POST',
                body: JSON.stringify({})
            })
            setDetail((prev) =>
                prev
                    ? {
                          ...prev,
                          formFields: prev.formFields.map((f) => (f.id === updated.id ? updated : f))
                      }
                    : prev
            )
            setDraftValues((prev) => ({ ...prev, [updated.id]: updated.value || '' }))
        } catch (err) {
            setError(err instanceof Error ? err.message : 'RAG regeneration failed.')
        } finally {
            setBusyFieldId(null)
        }
    }

    const isProfileSyncableField = (fieldKey: string) =>
        /(legal_name|company_name|contractor_name|trading_name|registration|physical_address|postal_address|vat|tax_pin|csd|bbbee_level|cidb|email|phone|signatory)/i.test(
            fieldKey
        )

    const handleSyncToProfile = async (field: FormFieldRecord) => {
        const val = (draftValues[field.id] ?? field.value ?? '').trim()
        if (!val) return
        setBusyFieldId(field.id)
        setError(null)
        setSyncNotice(null)
        try {
            const res = await apiRequest<{ updatedProfile: CompanyProfile; syncedField: string }>(
                `/api/autom8/tenders/${tenderId}/fields/sync-profile`,
                {
                    method: 'POST',
                    body: JSON.stringify({ fieldKey: field.fieldKey, value: val })
                }
            )
            setProfile(res.updatedProfile)
            setSyncNotice(`Synced "${field.label}" → Vault Company Profile (${res.syncedField}).`)
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to sync to Vault Profile.')
        } finally {
            setBusyFieldId(null)
        }
    }

    const handleDownloadFilledPdf = () => {
        if (!overlayResult || !activeFile) return
        const copy = new Uint8Array(overlayResult.filledBytes.byteLength)
        copy.set(overlayResult.filledBytes)
        const blob = new Blob([copy], { type: 'application/pdf' })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = `Autom8_Filled_${activeFile.fileName}`
        document.body.appendChild(a)
        a.click()
        a.remove()
        URL.revokeObjectURL(url)
    }

    const formGroups = useMemo(() => {
        const map = new Map<string, string>()
        ;(detail?.formFields || []).forEach((f) => {
            if (!map.has(f.formType)) map.set(f.formType, f.formLabel)
        })
        return Array.from(map.entries()).map(([formType, formLabel]) => ({ formType, formLabel }))
    }, [detail?.formFields])

    const visibleFields = useMemo(() => {
        return (detail?.formFields || []).filter((f) => {
            if (activeFormType !== 'ALL' && f.formType !== activeFormType) return false
            if (statusFilter !== 'all' && f.status !== statusFilter) return false
            return true
        })
    }, [detail?.formFields, activeFormType, statusFilter])

    const counts = useMemo(() => {
        const fields = detail?.formFields || []
        return {
            total: fields.length,
            approved: fields.filter((f) => f.status === 'approved' || f.status === 'auto_filled').length,
            needsReview: fields.filter((f) => f.status === 'needs_review').length,
            missing: fields.filter((f) => f.status === 'missing' || f.status === 'rejected').length
        }
    }, [detail?.formFields])

    const pageHits = useMemo(
        () => (overlayResult?.hits || []).filter((h) => h.pageNumber === selectedPageNumber),
        [overlayResult?.hits, selectedPageNumber]
    )

    if (loading && !detail) {
        return <div className='p-8 text-sm text-[#64748B]'>Loading split-screen HITL workspace...</div>
    }

    if (!detail) {
        return <div className='p-8 text-sm text-red-700'>{error || 'Unable to load tender workspace.'}</div>
    }

    const pages = activeFile?.parsedElements?.pages || []
    const activePage = pages.find((p) => p.pageNumber === selectedPageNumber) || pages[0] || null
    const totalPdfPages = Math.max(overlayResult?.pageCount || 0, pages.length, 1)

    const fieldStyle = (field: FormFieldRecord) => {
        if (field.status === 'approved' || field.status === 'auto_filled') {
            return {
                border: 'border-emerald-200',
                badge: 'bg-emerald-50 text-emerald-800 border-emerald-200',
                label: field.status === 'approved' ? 'Approved' : 'Auto-Filled'
            }
        }
        if (field.status === 'needs_review') {
            return {
                border: 'border-amber-300',
                badge: 'bg-amber-50 text-amber-800 border-amber-200',
                label: 'Needs Review (<80%)'
            }
        }
        return {
            border: 'border-red-300',
            badge: 'bg-red-50 text-red-700 border-red-200',
            label: field.status === 'rejected' ? 'Rejected' : 'Missing Mandatory'
        }
    }

    return (
        <div className='h-[calc(100vh-3.5rem)] flex flex-col'>
            {/* Top Status & Controls Bar */}
            <div className='bg-white border-b border-[#E2E8F0] px-5 py-2.5 flex flex-wrap items-center justify-between gap-3 shrink-0'>
                <div className='flex flex-wrap items-center gap-3 text-xs tabular-nums'>
                    <span className='font-semibold text-[#0F172A]'>{counts.total} Fields</span>
                    <span className='text-emerald-700 font-medium'>{counts.approved} Ready / Approved</span>
                    <span className='text-amber-700 font-medium'>{counts.needsReview} Needs Review</span>
                    <span className='text-red-700 font-medium'>{counts.missing} Missing / Rejected</span>
                </div>

                <div className='flex flex-wrap items-center gap-2'>
                    <select
                        aria-label='Filter by returnable form'
                        value={activeFormType}
                        onChange={(e) => setActiveFormType(e.target.value)}
                        className='px-2.5 py-1 text-xs border border-[#E2E8F0] rounded bg-white'
                    >
                        <option value='ALL'>All Returnables</option>
                        {formGroups.map((g) => (
                            <option key={g.formType} value={g.formType}>
                                {g.formType} · {g.formLabel}
                            </option>
                        ))}
                    </select>

                    <select
                        aria-label='Filter by verification status'
                        value={statusFilter}
                        onChange={(e) => setStatusFilter(e.target.value)}
                        className='px-2.5 py-1 text-xs border border-[#E2E8F0] rounded bg-white'
                    >
                        <option value='all'>All Statuses</option>
                        <option value='missing'>Missing Only</option>
                        <option value='needs_review'>Needs Review (&lt;80%)</option>
                        <option value='auto_filled'>Auto-Filled</option>
                        <option value='approved'>Approved</option>
                    </select>

                    <button
                        type='button'
                        onClick={handleRunAutofill}
                        disabled={autofilling}
                        className='inline-flex items-center gap-1 px-3 py-1 rounded border border-[#E2E8F0] hover:bg-[#F8FAFC] text-xs font-medium text-[#0F172A] cursor-pointer'
                    >
                        <RefreshCw className={`w-3.5 h-3.5 ${autofilling ? 'animate-spin' : ''}`} />
                        <span>{autofilling ? 'Populating...' : 'Re-run Autofill'}</span>
                    </button>

                    <button
                        type='button'
                        onClick={() => onNavigate({ view: 'export', tenderId })}
                        className='inline-flex items-center gap-1 px-3 py-1 rounded bg-[#0F766E] hover:bg-[#0D9488] text-white text-xs font-medium cursor-pointer'
                    >
                        <span>Export Pack</span>
                        <ArrowRight className='w-3.5 h-3.5' />
                    </button>
                </div>
            </div>

            {error && <div className='mx-5 mt-3 p-2.5 rounded border border-red-200 bg-red-50 text-xs text-red-700 shrink-0'>{error}</div>}
            {syncNotice && (
                <div className='mx-5 mt-3 p-2.5 rounded border border-emerald-200 bg-emerald-50 text-xs text-emerald-800 shrink-0 flex items-center justify-between'>
                    <span>{syncNotice}</span>
                    <button type='button' onClick={() => setSyncNotice(null)} className='underline cursor-pointer'>
                        Dismiss
                    </button>
                </div>
            )}
            {masterConflicts.length > 0 && (
                <div className='mx-5 mt-3 p-3 rounded border border-amber-300 bg-amber-50 text-xs text-amber-900 shrink-0 flex flex-wrap items-center justify-between gap-2'>
                    <div>
                        <strong>Master Data Sync Conflict ({masterConflicts.length}):</strong>{' '}
                        {masterConflicts
                            .map((c) => `${c.field} (Profile "${c.profileValue}" vs ${c.documentTitle} "${c.documentValue}")`)
                            .join(' · ')}
                    </div>
                    <button
                        type='button'
                        onClick={() => onNavigate({ view: 'vault' })}
                        className='underline font-medium text-amber-950 cursor-pointer'
                    >
                        Resolve in Knowledge Vault
                    </button>
                </div>
            )}

            {/* Split Screen Workspace */}
            <div className='flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12'>
                {/* Left Pane: Visual PDF Overlay / Parsed Text / Side-by-Side Form Sheet */}
                <section
                    aria-label='Original Tender Document Viewer'
                    className='lg:col-span-6 border-b lg:border-b-0 lg:border-r border-[#E2E8F0] bg-[#F8FAFC] flex flex-col min-h-0'
                >
                    <div className='px-4 py-2 bg-white border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2 shrink-0'>
                        <div className='flex flex-wrap items-center gap-2'>
                            <select
                                aria-label='Select tender file'
                                value={selectedFileIdx}
                                onChange={(e) => {
                                    setSelectedFileIdx(Number(e.target.value))
                                    setSelectedPageNumber(1)
                                }}
                                className='text-xs font-medium border border-[#E2E8F0] rounded px-2 py-1 bg-white max-w-[180px] truncate'
                            >
                                {detail.files.map((f, idx) => (
                                    <option key={f.id} value={idx}>
                                        {f.fileName}
                                    </option>
                                ))}
                            </select>

                            <div className='inline-flex rounded border border-[#E2E8F0] bg-[#F8FAFC] p-0.5 text-[11px] font-medium'>
                                <button
                                    type='button'
                                    onClick={() => setLeftMode('overlay')}
                                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded cursor-pointer ${
                                        leftMode === 'overlay' ? 'bg-white text-[#0F766E] shadow-2xs' : 'text-[#64748B]'
                                    }`}
                                >
                                    <Eye className='w-3 h-3' /> Visual PDF Overlay
                                </button>
                                <button
                                    type='button'
                                    onClick={() => setLeftMode('text')}
                                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded cursor-pointer ${
                                        leftMode === 'text' ? 'bg-white text-[#0F766E] shadow-2xs' : 'text-[#64748B]'
                                    }`}
                                >
                                    <FileText className='w-3 h-3' /> Parsed Text
                                </button>
                                <button
                                    type='button'
                                    onClick={() => setLeftMode('sheet')}
                                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded cursor-pointer ${
                                        leftMode === 'sheet' ? 'bg-white text-[#0F766E] shadow-2xs' : 'text-[#64748B]'
                                    }`}
                                >
                                    <FileSpreadsheet className='w-3 h-3' /> Form Sheet
                                </button>
                            </div>
                        </div>

                        <div className='flex items-center gap-1.5 text-xs tabular-nums'>
                            {leftMode === 'overlay' && overlayResult && (
                                <button
                                    type='button'
                                    onClick={handleDownloadFilledPdf}
                                    className='inline-flex items-center gap-1 px-2 py-1 rounded bg-[#0F766E] hover:bg-[#0D9488] text-white text-[11px] font-medium cursor-pointer mr-1'
                                >
                                    <Download className='w-3 h-3' />
                                    <span>Download Filled PDF</span>
                                </button>
                            )}
                            {leftMode === 'sheet' && (
                                <button
                                    type='button'
                                    onClick={() => window.print()}
                                    className='inline-flex items-center gap-1 px-2 py-1 rounded border border-[#E2E8F0] bg-white hover:bg-[#F1F5F9] text-[11px] font-medium text-[#0F172A] cursor-pointer mr-1'
                                >
                                    <Printer className='w-3 h-3' />
                                    <span>Print / Save PDF</span>
                                </button>
                            )}
                            <button
                                type='button'
                                disabled={selectedPageNumber <= 1}
                                onClick={() => setSelectedPageNumber((p) => Math.max(1, p - 1))}
                                aria-label='Previous page'
                                className='p-1 rounded border border-[#E2E8F0] disabled:opacity-40 bg-white cursor-pointer'
                            >
                                <ChevronLeft className='w-3.5 h-3.5' />
                            </button>
                            <span className='text-[#475569]'>
                                p.{selectedPageNumber}/{totalPdfPages}
                            </span>
                            <button
                                type='button'
                                disabled={selectedPageNumber >= totalPdfPages}
                                onClick={() => setSelectedPageNumber((p) => Math.min(totalPdfPages, p + 1))}
                                aria-label='Next page'
                                className='p-1 rounded border border-[#E2E8F0] disabled:opacity-40 bg-white cursor-pointer'
                            >
                                <ChevronRight className='w-3.5 h-3.5' />
                            </button>
                        </div>
                    </div>

                    <div className='flex-1 overflow-y-auto p-4 space-y-4'>
                        {highlightSnippet && (
                            <div className='p-3 rounded-md border border-teal-200 bg-teal-50 text-xs text-[#0F172A]'>
                                <div className='font-semibold text-[#0F766E] mb-1'>Matched Tender Clause / Snippet</div>
                                <p className='font-mono-code text-[11px] whitespace-pre-wrap'>{highlightSnippet}</p>
                            </div>
                        )}

                        {leftMode === 'overlay' ? (
                            !isPdfFile ? (
                                <div className='bg-white border border-[#E2E8F0] rounded-md p-6 text-xs text-[#64748B]'>
                                    Visual PDF overlay is available for PDF tender files. Switch to <strong>Parsed Text</strong> or{' '}
                                    <strong>Form Sheet</strong> to review this DOCX/text document.
                                </div>
                            ) : overlayError ? (
                                <div className='bg-white border border-red-200 rounded-md p-4 text-xs text-red-700'>{overlayError}</div>
                            ) : (
                                <div className='space-y-4'>
                                    <div className='flex flex-wrap items-center justify-between gap-2 text-[11px] bg-white border border-[#E2E8F0] rounded-md px-3 py-2'>
                                        <span className='font-medium text-[#0F172A]'>
                                            {overlayLoading
                                                ? 'Scanning PDF coordinates & stamping Vault fields...'
                                                : `Original vs Live Filled PDF Overlay (${pageHits.length} slot(s) mapped on Page ${selectedPageNumber})`}
                                        </span>
                                        <div className='flex items-center gap-3 text-[10px]'>
                                            <span className='inline-flex items-center gap-1 text-emerald-700'>
                                                <span className='w-2 h-2 rounded-xs bg-emerald-500 inline-block' /> Fit OK
                                            </span>
                                            <span className='inline-flex items-center gap-1 text-amber-700'>
                                                <span className='w-2 h-2 rounded-xs bg-amber-500 inline-block' /> Auto-shrunk
                                            </span>
                                            <span className='inline-flex items-center gap-1 text-red-700'>
                                                <span className='w-2 h-2 rounded-xs border border-red-600 inline-block' /> Manual / Over
                                            </span>
                                        </div>
                                    </div>

                                    <div className='grid grid-cols-1 xl:grid-cols-2 gap-3'>
                                        <div className='bg-white border border-[#E2E8F0] rounded-md p-2 space-y-1.5'>
                                            <div className='text-[10px] font-semibold uppercase tracking-wider text-[#64748B] px-1'>
                                                Original Tender Form (p.{selectedPageNumber})
                                            </div>
                                            <div className='relative overflow-hidden border border-[#E2E8F0] rounded bg-slate-100'>
                                                <canvas ref={origCanvasRef} className='w-full h-auto block' />
                                            </div>
                                        </div>

                                        <div className='bg-white border border-[#E2E8F0] rounded-md p-2 space-y-1.5'>
                                            <div className='text-[10px] font-semibold uppercase tracking-wider text-[#0F766E] px-1'>
                                                Autom8 Live Visual Fill (p.{selectedPageNumber})
                                            </div>
                                            <div className='relative overflow-hidden border border-[#E2E8F0] rounded bg-slate-100'>
                                                <canvas ref={filledCanvasRef} className='w-full h-auto block' />
                                                {pageHits.map((hit) => (
                                                    <div
                                                        key={hit.id}
                                                        title={`${hit.fieldLabel}: ${hit.note}`}
                                                        style={{
                                                            left: `${hit.xPct}%`,
                                                            top: `${hit.yPct}%`,
                                                            width: `${hit.wPct}%`,
                                                            height: `${hit.hPct}%`
                                                        }}
                                                        className={`absolute pointer-events-none rounded-[2px] ${
                                                            hit.status === 'ok'
                                                                ? 'border border-emerald-500/70 bg-emerald-400/10'
                                                                : hit.status === 'tight'
                                                                ? 'border border-amber-500/80 bg-amber-400/15'
                                                                : 'border border-dashed border-red-600 bg-red-500/10'
                                                        }`}
                                                    />
                                                ))}
                                            </div>
                                        </div>
                                    </div>

                                    {/* Compact Alignment Diagnostics */}
                                    <div className='bg-white border border-[#E2E8F0] rounded-md overflow-hidden'>
                                        <button
                                            type='button'
                                            onClick={() => setShowAlignCheck((prev) => !prev)}
                                            className='w-full px-3 py-2 flex items-center justify-between text-xs font-semibold text-[#0F172A] bg-[#F8FAFC] border-b border-[#E2E8F0] cursor-pointer'
                                        >
                                            <span>
                                                PDF Coordinate Alignment Check ({overlayResult?.hits.length || 0} total detected slots)
                                            </span>
                                            <ChevronDown
                                                className={`w-3.5 h-3.5 transition-transform ${showAlignCheck ? 'rotate-180' : ''}`}
                                            />
                                        </button>
                                        {showAlignCheck && (
                                            <div className='divide-y divide-[#E2E8F0] max-h-48 overflow-y-auto text-[11px]'>
                                                {(overlayResult?.hits || []).length === 0 ? (
                                                    <div className='p-3 text-[#64748B]'>
                                                        No explicit blank underline/AcroForm slots detected on this PDF — check Form Sheet
                                                        or Right Pane fields.
                                                    </div>
                                                ) : (
                                                    (overlayResult?.hits || []).map((hit) => (
                                                        <button
                                                            key={hit.id}
                                                            type='button'
                                                            onClick={() => setSelectedPageNumber(hit.pageNumber)}
                                                            className='w-full px-3 py-1.5 flex items-center justify-between gap-2 text-left hover:bg-[#F8FAFC] cursor-pointer'
                                                        >
                                                            <div className='min-w-0'>
                                                                <span className='font-mono text-[#64748B] mr-1.5'>p.{hit.pageNumber}</span>
                                                                <span className='font-medium text-[#0F172A] truncate'>
                                                                    {hit.fieldLabel}
                                                                </span>
                                                            </div>
                                                            <div className='flex items-center gap-2 shrink-0'>
                                                                <span className='text-[#64748B]'>{hit.fontSize}pt</span>
                                                                <span
                                                                    className={`px-1.5 py-0.5 rounded uppercase text-[10px] font-semibold ${
                                                                        hit.status === 'ok'
                                                                            ? 'bg-emerald-50 text-emerald-700'
                                                                            : hit.status === 'tight'
                                                                            ? 'bg-amber-50 text-amber-800'
                                                                            : 'bg-red-50 text-red-700'
                                                                    }`}
                                                                >
                                                                    {hit.status}
                                                                </span>
                                                            </div>
                                                        </button>
                                                    ))
                                                )}
                                            </div>
                                        )}
                                    </div>
                                </div>
                            )
                        ) : leftMode === 'sheet' ? (
                            <div className='paper-sheet space-y-4'>
                                <div className='border-b border-[#E2E8F0] pb-3'>
                                    <div className='text-[11px] font-semibold uppercase tracking-wider text-[#0F766E]'>
                                        Autom8 Clean Returnable Form Sheet
                                    </div>
                                    <h3 className='font-display text-lg font-bold text-[#0F172A]'>{detail.tender.title}</h3>
                                    <div className='text-xs text-[#64748B]'>
                                        Ref: {detail.tender.referenceNumber || `TND-${detail.tender.id}`} ·{' '}
                                        {detail.tender.issuingOrganization || 'Issuing Authority'}
                                    </div>
                                </div>
                                <div className='space-y-3'>
                                    {visibleFields.map((field) => (
                                        <div key={field.id} className='border-b border-[#F1F5F9] pb-2 text-xs'>
                                            <div className='flex items-center justify-between text-[#64748B]'>
                                                <span className='font-semibold text-[#0F172A]'>
                                                    [{field.formType}] {field.label}
                                                </span>
                                                <span className='font-mono text-[10px] uppercase'>{field.status}</span>
                                            </div>
                                            <div className='mt-1 text-[#1E293B] whitespace-pre-wrap'>
                                                {draftValues[field.id] || field.value || '— [Pending completion]'}
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        ) : activePage ? (
                            <div className='bg-white border border-[#E2E8F0] rounded-md p-4 space-y-3 shadow-2xs'>
                                {activePage.requiresManualReview && (
                                    <div className='p-2 rounded border border-amber-200 bg-amber-50 text-[11px] text-amber-800'>
                                        Low text density or scan detected on Page {activePage.pageNumber} — verify manually.
                                    </div>
                                )}

                                {activePage.headings.length > 0 && (
                                    <div className='space-y-1 border-b border-[#E2E8F0] pb-2'>
                                        <div className='text-[10px] font-semibold uppercase tracking-wider text-[#64748B]'>
                                            Detected Headings
                                        </div>
                                        {activePage.headings.map((h, idx) => (
                                            <div key={idx} className='text-xs font-semibold text-[#0F172A]'>
                                                {h}
                                            </div>
                                        ))}
                                    </div>
                                )}

                                <pre className='text-xs text-[#334155] whitespace-pre-wrap font-sans leading-relaxed'>
                                    {activePage.text || activeFile?.extractedText || 'No text extracted on this page.'}
                                </pre>

                                {activePage.tables.length > 0 && (
                                    <div className='space-y-2 pt-2 border-t border-[#E2E8F0]'>
                                        <div className='text-[10px] font-semibold uppercase tracking-wider text-[#64748B]'>
                                            Extracted Tables ({activePage.tables.length})
                                        </div>
                                        {activePage.tables.map((tbl, tIdx) => (
                                            <div key={tIdx} className='overflow-x-auto border border-[#E2E8F0] rounded'>
                                                <table className='w-full text-[11px] border-collapse'>
                                                    <tbody>
                                                        {tbl.rows.slice(0, 20).map((row, rIdx) => (
                                                            <tr key={rIdx} className='border-b border-[#E2E8F0] last:border-b-0'>
                                                                {row.map((cell, cIdx) => (
                                                                    <td
                                                                        key={cIdx}
                                                                        className='px-2 py-1 border-r border-[#E2E8F0] last:border-r-0'
                                                                    >
                                                                        {cell}
                                                                    </td>
                                                                ))}
                                                            </tr>
                                                        ))}
                                                    </tbody>
                                                </table>
                                            </div>
                                        ))}
                                    </div>
                                )}

                                {activePage.checkboxes.length > 0 && (
                                    <div className='space-y-1 pt-2 border-t border-[#E2E8F0]'>
                                        <div className='text-[10px] font-semibold uppercase tracking-wider text-[#64748B]'>
                                            Detected Checkboxes
                                        </div>
                                        {activePage.checkboxes.map((cb, idx) => (
                                            <div key={idx} className='text-xs text-[#334155]'>
                                                [{cb.checked ? 'X' : ' '}] {cb.label}
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        ) : (
                            <div className='p-6 text-xs text-[#64748B]'>No parsed pages available for this file.</div>
                        )}
                    </div>
                </section>

                {/* Right Pane: Auto-Populated Returnable Fields & HITL Controls */}
                <section aria-label='Auto-Populated Returnable Fields' className='lg:col-span-6 overflow-y-auto p-5 space-y-4 bg-white'>
                    {detail.formFields.length === 0 ? (
                        <div className='p-10 text-center border border-[#E2E8F0] rounded-lg bg-[#F8FAFC] space-y-3'>
                            <Sparkles className='w-8 h-8 text-[#0F766E] mx-auto' />
                            <h3 className='font-display text-base font-semibold text-[#0F172A]'>Returnable Forms Not Populated Yet</h3>
                            <p className='text-xs text-[#64748B] max-w-md mx-auto'>
                                Click Autofill Returnables to map your Company Knowledge Vault and RAG proposals into SBD 1, SBD 4, SBD 6.1,
                                pricing schedules, and detected PDF AcroForm fields.
                            </p>
                            <button
                                type='button'
                                onClick={handleRunAutofill}
                                disabled={autofilling}
                                className='px-4 py-2 rounded-md bg-[#0F766E] text-white text-xs font-medium cursor-pointer'
                            >
                                {autofilling ? 'Populating Returnables...' : 'Populate SBD & Returnables'}
                            </button>
                        </div>
                    ) : (
                        visibleFields.map((field) => {
                            const st = fieldStyle(field)
                            const draft = draftValues[field.id] ?? ''
                            const dirty = draft !== (field.value || '')
                            const isMultiline = field.formType === 'TECHNICAL' || field.formType === 'PRICING' || draft.length > 90

                            return (
                                <div
                                    key={field.id}
                                    onFocus={() => {
                                        if (field.sourcePage) setSelectedPageNumber(field.sourcePage)
                                        if (field.originalSnippet) setHighlightSnippet(field.originalSnippet)
                                    }}
                                    className={`p-4 rounded-lg border ${st.border} bg-[#F8FAFC] space-y-2.5`}
                                >
                                    <div className='flex flex-wrap items-center justify-between gap-2'>
                                        <div>
                                            <div className='flex items-center gap-2'>
                                                <span className='text-[11px] font-mono-code font-semibold text-[#0F172A] px-1.5 py-0.5 rounded bg-white border border-[#E2E8F0]'>
                                                    {field.formType}
                                                </span>
                                                <span className='text-sm font-semibold text-[#0F172A]'>
                                                    {field.label}
                                                    {field.mandatory && <span className='text-red-600 ml-0.5'>*</span>}
                                                </span>
                                            </div>
                                            <div className='text-[11px] text-[#64748B] mt-0.5 tabular-nums'>
                                                Source: <span className='font-mono-code'>{field.source || 'vault:profile'}</span> ·
                                                Confidence: {Math.round((field.confidence || 0) * 100)}%
                                                {field.sourceDocument ? ` · ${field.sourceDocument}` : ''}
                                            </div>
                                        </div>

                                        <div className='flex items-center gap-2'>
                                            {field.sourcePage && (
                                                <button
                                                    type='button'
                                                    onClick={() => {
                                                        setSelectedPageNumber(field.sourcePage!)
                                                        setHighlightSnippet(field.originalSnippet || '')
                                                    }}
                                                    className='text-[11px] font-mono-code text-[#0F766E] hover:underline cursor-pointer'
                                                >
                                                    Jump p.{field.sourcePage}
                                                </button>
                                            )}
                                            <span className={`px-2 py-0.5 text-[11px] font-medium rounded border ${st.badge}`}>
                                                {st.label}
                                            </span>
                                        </div>
                                    </div>

                                    {isMultiline ? (
                                        <textarea
                                            rows={4}
                                            value={draft}
                                            onChange={(e) => setDraftValues((prev) => ({ ...prev, [field.id]: e.target.value }))}
                                            placeholder='Enter verified value or draft via RAG...'
                                            className='w-full px-3 py-2 text-xs bg-white border border-[#E2E8F0] rounded-md font-sans leading-relaxed'
                                        />
                                    ) : (
                                        <input
                                            type='text'
                                            value={draft}
                                            onChange={(e) => setDraftValues((prev) => ({ ...prev, [field.id]: e.target.value }))}
                                            placeholder='Enter verified value...'
                                            className='w-full px-3 py-1.5 text-sm bg-white border border-[#E2E8F0] rounded-md'
                                        />
                                    )}

                                    <div className='flex flex-wrap items-center justify-between gap-2'>
                                        <div className='flex flex-wrap items-center gap-1.5'>
                                            <button
                                                type='button'
                                                disabled={busyFieldId === field.id}
                                                onClick={() => handleFieldAction(field, 'approved')}
                                                className='inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#0F766E] hover:bg-[#0D9488] text-white text-xs font-medium cursor-pointer'
                                            >
                                                <Check className='w-3 h-3' /> Approve
                                            </button>
                                            {dirty && (
                                                <button
                                                    type='button'
                                                    disabled={busyFieldId === field.id}
                                                    onClick={() => handleFieldAction(field, draft.trim() ? 'auto_filled' : 'missing')}
                                                    className='inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#E2E8F0] bg-white hover:bg-[#F1F5F9] text-xs font-medium text-[#0F172A] cursor-pointer'
                                                >
                                                    <Save className='w-3 h-3' /> Save Draft
                                                </button>
                                            )}
                                            <button
                                                type='button'
                                                disabled={busyFieldId === field.id}
                                                onClick={() => handleFieldAction(field, 'rejected')}
                                                className='inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#E2E8F0] bg-white hover:bg-red-50 text-xs font-medium text-[#64748B] hover:text-red-700 cursor-pointer'
                                            >
                                                <X className='w-3 h-3' /> Flag / Reject
                                            </button>
                                        </div>

                                        <div className='flex flex-wrap items-center gap-1.5'>
                                            {isProfileSyncableField(field.fieldKey) && draft.trim() && (
                                                <button
                                                    type='button'
                                                    disabled={busyFieldId === field.id}
                                                    onClick={() => void handleSyncToProfile(field)}
                                                    className='inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#E2E8F0] bg-white hover:bg-[#F1F5F9] text-xs font-medium text-[#0F172A] cursor-pointer'
                                                    title='Persist this corrected value back to your Company Knowledge Vault profile'
                                                >
                                                    <UploadCloud className='w-3 h-3 text-[#0F766E]' />
                                                    <span>Save to Vault Profile</span>
                                                </button>
                                            )}
                                            <button
                                                type='button'
                                                disabled={busyFieldId === field.id}
                                                onClick={() => handleRegenerateRag(field)}
                                                className='inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#E2E8F0] bg-white hover:bg-[#F1F5F9] text-xs font-medium text-[#0F766E] cursor-pointer'
                                            >
                                                <Sparkles className='w-3 h-3' />
                                                <span>{busyFieldId === field.id ? 'Drafting...' : 'AI Draft via RAG'}</span>
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            )
                        })
                    )}
                </section>
            </div>
        </div>
    )
}

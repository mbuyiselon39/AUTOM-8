import { useMemo, useState, type DragEvent } from 'react'
import { AlertTriangle, ArrowUpRight, FileText, FileUp, Search, Sparkles, Trash2, UploadCloud, X } from 'lucide-react'
import { apiRequest, apiUploadWithProgress } from '../lib/api'
import type { TenderListItem } from '../types'
import type { ActiveRoute } from '../components/AppShell'

interface TendersViewProps {
    tenders: TenderListItem[]
    loading: boolean
    uploadModalOpen: boolean
    onCloseUploadModal: () => void
    onOpenUploadModal: () => void
    onRefresh: () => Promise<void>
    onNavigate: (route: ActiveRoute) => void
}

export function TendersView({
    tenders,
    loading,
    uploadModalOpen,
    onCloseUploadModal,
    onOpenUploadModal,
    onRefresh,
    onNavigate
}: TendersViewProps) {
    const [search, setSearch] = useState('')
    const [statusFilter, setStatusFilter] = useState<string>('all')
    const [deletingId, setDeletingId] = useState<number | null>(null)
    const [actionError, setActionError] = useState<string | null>(null)

    // Uploader state
    const [selectedFiles, setSelectedFiles] = useState<File[]>([])
    const [dragActive, setDragActive] = useState(false)
    const [title, setTitle] = useState('')
    const [referenceNumber, setReferenceNumber] = useState('')
    const [issuingOrganization, setIssuingOrganization] = useState('')
    const [category, setCategory] = useState('services')
    const [closingDate, setClosingDate] = useState('')
    const [uploading, setUploading] = useState(false)
    const [uploadProgress, setUploadProgress] = useState(0)
    const [uploadStage, setUploadStage] = useState('')
    const [uploadError, setUploadError] = useState<string | null>(null)
    const [loadingSample, setLoadingSample] = useState(false)

    const filtered = useMemo(() => {
        const q = search.trim().toLowerCase()
        return tenders.filter((t) => {
            if (statusFilter !== 'all' && t.status !== statusFilter) return false
            if (!q) return true
            return (
                t.title.toLowerCase().includes(q) ||
                (t.referenceNumber || '').toLowerCase().includes(q) ||
                (t.issuingOrganization || '').toLowerCase().includes(q)
            )
        })
    }, [tenders, search, statusFilter])

    const metrics = useMemo(() => {
        const total = tenders.length
        const readyCount = tenders.filter((t) => t.status === 'ready' || t.status === 'exported').length
        const redFlags = tenders.reduce((sum, t) => sum + (t.redFlagCount || 0), 0)
        const analyzed = tenders.filter((t) => typeof t.winProbability === 'number' && t.winProbability > 0)
        const avgWin = analyzed.length > 0 ? Math.round(analyzed.reduce((sum, t) => sum + (t.winProbability || 0), 0) / analyzed.length) : 0
        return { total, readyCount, redFlags, avgWin }
    }, [tenders])

    const handleDrop = (e: DragEvent<HTMLDivElement>) => {
        e.preventDefault()
        setDragActive(false)
        const dropped = Array.from(e.dataTransfer.files)
        if (dropped.length > 0) {
            setSelectedFiles((prev) => [...prev, ...dropped].slice(0, 12))
        }
    }

    const handleUploadSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        if (selectedFiles.length === 0) {
            setUploadError('Attach at least one tender document (PDF, DOCX, or scanned image).')
            return
        }

        setUploading(true)
        setUploadError(null)
        setUploadProgress(5)
        setUploadStage('Uploading tender package...')

        try {
            const formData = new FormData()
            selectedFiles.forEach((file) => formData.append('files', file))
            if (title.trim()) formData.append('title', title.trim())
            if (referenceNumber.trim()) formData.append('referenceNumber', referenceNumber.trim())
            if (issuingOrganization.trim()) formData.append('issuingOrganization', issuingOrganization.trim())
            formData.append('category', category)
            if (closingDate) formData.append('closingDate', closingDate)

            const created = await apiUploadWithProgress<{ id?: number; tender?: { id: number } }>(
                '/api/autom8/tenders',
                formData,
                (pct) => {
                    setUploadProgress(pct)
                    if (pct >= 95) {
                        setUploadStage('Running layout-aware parsing, table detection & OCR...')
                    }
                }
            )

            const newTenderId = created.id ?? created.tender?.id
            setSelectedFiles([])
            setTitle('')
            setReferenceNumber('')
            setIssuingOrganization('')
            setClosingDate('')
            onCloseUploadModal()
            await onRefresh()
            if (newTenderId) {
                onNavigate({ view: 'briefing', tenderId: newTenderId })
            }
        } catch (error) {
            setUploadError(error instanceof Error ? error.message : 'Tender ingestion failed.')
        } finally {
            setUploading(false)
            setUploadProgress(0)
            setUploadStage('')
        }
    }

    const handleLoadSampleSaTender = async () => {
        setLoadingSample(true)
        setActionError(null)
        setUploadError(null)
        try {
            const created = await apiRequest<{ id?: number; tender?: { id: number } }>('/api/autom8/tenders/sample', {
                method: 'POST',
                body: JSON.stringify({})
            })
            const newTenderId = created.id ?? created.tender?.id
            onCloseUploadModal()
            await onRefresh()
            if (newTenderId) {
                onNavigate({ view: 'briefing', tenderId: newTenderId })
            }
        } catch (error) {
            const msg = error instanceof Error ? error.message : 'Failed to create Sample SA Tender.'
            setActionError(msg)
            setUploadError(msg)
        } finally {
            setLoadingSample(false)
        }
    }

    const handleDelete = async (id: number) => {
        setDeletingId(id)
        setActionError(null)
        try {
            await apiRequest(`/api/autom8/tenders/${id}`, { method: 'DELETE' })
            await onRefresh()
        } catch (error) {
            setActionError(error instanceof Error ? error.message : 'Failed to delete tender.')
        } finally {
            setDeletingId(null)
        }
    }

    const statusBadge = (status: string) => {
        switch (status) {
            case 'exported':
            case 'ready':
                return 'bg-emerald-50 text-emerald-800 border-emerald-200'
            case 'analyzed':
            case 'parsed':
                return 'bg-teal-50 text-teal-800 border-teal-200'
            case 'parsing':
            case 'analyzing':
                return 'bg-amber-50 text-amber-800 border-amber-200'
            default:
                return 'bg-slate-100 text-slate-700 border-slate-200'
        }
    }

    return (
        <div className='p-6 max-w-[1400px] mx-auto space-y-6'>
            {/* KPI Summary Strip */}
            <div className='grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4'>
                <div className='bg-white border border-[#E2E8F0] rounded-lg p-4'>
                    <div className='text-xs font-medium text-[#64748B]'>Active Tenders</div>
                    <div className='mt-1 font-display text-2xl font-bold text-[#0F172A] tabular-nums'>{metrics.total}</div>
                    <div className='mt-1 text-xs text-[#64748B]'>Ingested RFQs, RFPs & RFBs</div>
                </div>
                <div className='bg-white border border-[#E2E8F0] rounded-lg p-4'>
                    <div className='text-xs font-medium text-[#64748B]'>Submission Ready</div>
                    <div className='mt-1 font-display text-2xl font-bold text-[#0F766E] tabular-nums'>{metrics.readyCount}</div>
                    <div className='mt-1 text-xs text-[#64748B]'>Autofilled or exported packs</div>
                </div>
                <div className='bg-white border border-[#E2E8F0] rounded-lg p-4'>
                    <div className='text-xs font-medium text-[#64748B]'>Avg Win Probability</div>
                    <div className='mt-1 font-display text-2xl font-bold text-[#0F172A] tabular-nums'>
                        {metrics.avgWin > 0 ? `${metrics.avgWin}%` : '—'}
                    </div>
                    <div className='mt-1 text-xs text-[#64748B]'>Weighted compliance & scoring</div>
                </div>
                <div className='bg-white border border-[#E2E8F0] rounded-lg p-4'>
                    <div className='text-xs font-medium text-[#64748B]'>Disqualification Flags</div>
                    <div className='mt-1 font-display text-2xl font-bold text-[#B91C1C] tabular-nums'>{metrics.redFlags}</div>
                    <div className='mt-1 text-xs text-[#64748B]'>Items needing vault remediation</div>
                </div>
            </div>

            {/* Filters & Toolbar */}
            <div className='bg-white border border-[#E2E8F0] rounded-lg'>
                <div className='p-4 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3'>
                    <div className='relative flex-1 min-w-[240px] max-w-md'>
                        <Search className='w-4 h-4 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2' />
                        <input
                            type='text'
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            placeholder='Filter by tender title, reference number, or issuer...'
                            className='w-full pl-9 pr-3 py-1.5 text-sm border border-[#E2E8F0] rounded-md focus:outline-none focus:border-[#0F766E]'
                        />
                    </div>

                    <div className='flex flex-wrap items-center gap-2'>
                        <select
                            aria-label='Filter by tender status'
                            value={statusFilter}
                            onChange={(e) => setStatusFilter(e.target.value)}
                            className='px-3 py-1.5 text-xs font-medium border border-[#E2E8F0] rounded-md bg-white text-[#0F172A]'
                        >
                            <option value='all'>All statuses</option>
                            <option value='parsed'>Parsed</option>
                            <option value='analyzed'>Analyzed</option>
                            <option value='ready'>Autofilled / Ready</option>
                            <option value='exported'>Exported</option>
                        </select>
                        <button
                            type='button'
                            disabled={loadingSample}
                            onClick={() => void handleLoadSampleSaTender()}
                            className='inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-[#F1F5F9] text-xs font-medium text-[#0F172A] cursor-pointer disabled:opacity-60'
                        >
                            <Sparkles className='w-3.5 h-3.5 text-[#0F766E]' />
                            <span>{loadingSample ? 'Loading Sample...' : 'Load Sample SA Tender PDF'}</span>
                        </button>
                        <button
                            type='button'
                            onClick={onOpenUploadModal}
                            className='inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[#E2E8F0] hover:bg-[#F1F5F9] text-xs font-medium text-[#0F172A] cursor-pointer'
                        >
                            <FileUp className='w-3.5 h-3.5 text-[#0F766E]' />
                            <span>Upload RFQ / RFP</span>
                        </button>
                    </div>
                </div>

                {actionError && (
                    <div className='mx-4 mt-3 p-2.5 rounded-md border border-red-200 bg-red-50 text-xs text-red-700'>{actionError}</div>
                )}

                {loading ? (
                    <div className='p-10 text-center text-sm text-[#64748B]'>Loading tender pipeline...</div>
                ) : filtered.length === 0 ? (
                    <div className='p-12 text-center max-w-lg mx-auto'>
                        <UploadCloud className='w-10 h-10 text-[#94A3B8] mx-auto mb-3' />
                        <h2 className='font-display text-base font-semibold text-[#0F172A] mb-1'>
                            {tenders.length === 0 ? 'No tenders ingested yet' : 'No matching tenders found'}
                        </h2>
                        <p className='text-xs text-[#64748B] mb-5'>
                            Upload multi-page PDFs, DOCX bid books, or scanned annexures. Autom8 extracts metadata, tables, checkboxes,
                            mandatory returnables, and compliance flags against your Company Knowledge Vault.
                        </p>
                        <div className='flex flex-wrap items-center justify-center gap-2'>
                            <button
                                type='button'
                                onClick={onOpenUploadModal}
                                className='inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-[#0F766E] hover:bg-[#0D9488] text-white text-xs font-medium cursor-pointer'
                            >
                                <FileUp className='w-4 h-4' />
                                <span>Ingest First Tender</span>
                            </button>
                            <button
                                type='button'
                                disabled={loadingSample}
                                onClick={() => void handleLoadSampleSaTender()}
                                className='inline-flex items-center gap-1.5 px-4 py-2 rounded-md border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] text-[#0F172A] text-xs font-medium cursor-pointer'
                            >
                                <FileText className='w-4 h-4 text-[#0F766E]' />
                                <span>{loadingSample ? 'Creating SBD Sample...' : 'Load Sample SA Tender PDF'}</span>
                            </button>
                        </div>
                    </div>
                ) : (
                    <div className='overflow-x-auto'>
                        <table className='w-full text-left border-collapse'>
                            <thead>
                                <tr className='border-b border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-semibold uppercase tracking-wider text-[#64748B]'>
                                    <th className='py-2.5 px-4'>Tender & Reference</th>
                                    <th className='py-2.5 px-4'>Issuing Organisation</th>
                                    <th className='py-2.5 px-4'>Closing Date</th>
                                    <th className='py-2.5 px-4'>Confidence</th>
                                    <th className='py-2.5 px-4'>Win Prob</th>
                                    <th className='py-2.5 px-4'>Status</th>
                                    <th className='py-2.5 px-4 text-right'>Actions</th>
                                </tr>
                            </thead>
                            <tbody className='divide-y divide-[#E2E8F0] text-sm'>
                                {filtered.map((t) => (
                                    <tr key={t.id} className='hover:bg-[#F8FAFC] transition-colors'>
                                        <td className='py-3 px-4'>
                                            <button
                                                type='button'
                                                onClick={() => onNavigate({ view: 'briefing', tenderId: t.id })}
                                                className='text-left font-medium text-[#0F172A] hover:text-[#0F766E] cursor-pointer'
                                            >
                                                {t.title}
                                            </button>
                                            <div className='text-xs text-[#64748B] font-mono-code mt-0.5'>
                                                {t.referenceNumber || `TND-${t.id}`} · {t.category || 'services'}
                                            </div>
                                        </td>
                                        <td className='py-3 px-4 text-xs text-[#475569]'>{t.issuingOrganization || '—'}</td>
                                        <td className='py-3 px-4 text-xs text-[#475569] tabular-nums'>{t.closingDate || 'TBD'}</td>
                                        <td className='py-3 px-4 text-xs tabular-nums'>
                                            {t.extractionConfidence ? `${Math.round(t.extractionConfidence * 100)}%` : '—'}
                                        </td>
                                        <td className='py-3 px-4 text-xs tabular-nums'>
                                            <div className='flex items-center gap-2'>
                                                <span className='font-semibold text-[#0F172A]'>
                                                    {typeof t.winProbability === 'number' && t.winProbability > 0
                                                        ? `${t.winProbability}%`
                                                        : '—'}
                                                </span>
                                                {t.redFlagCount > 0 && (
                                                    <span className='inline-flex items-center gap-1 text-[11px] text-[#B91C1C]'>
                                                        <AlertTriangle className='w-3 h-3' />
                                                        {t.redFlagCount} flags
                                                    </span>
                                                )}
                                            </div>
                                        </td>
                                        <td className='py-3 px-4'>
                                            <span
                                                className={`inline-block px-2 py-0.5 text-[11px] font-medium border rounded ${statusBadge(
                                                    t.status
                                                )}`}
                                            >
                                                {t.status.replace(/_/g, ' ')}
                                            </span>
                                        </td>
                                        <td className='py-3 px-4 text-right'>
                                            <div className='inline-flex items-center gap-1.5'>
                                                <button
                                                    type='button'
                                                    onClick={() => onNavigate({ view: 'briefing', tenderId: t.id })}
                                                    className='inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#E2E8F0] hover:bg-[#F1F5F9] text-xs font-medium text-[#0F172A] cursor-pointer'
                                                >
                                                    <span>Briefing</span>
                                                    <ArrowUpRight className='w-3 h-3' />
                                                </button>
                                                <button
                                                    type='button'
                                                    onClick={() => onNavigate({ view: 'review', tenderId: t.id })}
                                                    className='px-2.5 py-1 rounded border border-[#E2E8F0] hover:bg-[#F1F5F9] text-xs font-medium text-[#0F766E] cursor-pointer'
                                                >
                                                    Review
                                                </button>
                                                <button
                                                    type='button'
                                                    onClick={() => handleDelete(t.id)}
                                                    disabled={deletingId === t.id}
                                                    aria-label={`Delete ${t.title}`}
                                                    className='p-1.5 rounded border border-transparent hover:border-red-200 hover:bg-red-50 text-[#94A3B8] hover:text-red-700 cursor-pointer'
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
                )}
            </div>

            {/* Drag & Drop Tender Upload Modal */}
            {uploadModalOpen && (
                <div
                    className='fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4'
                    role='dialog'
                    aria-modal='true'
                    aria-labelledby='ingest-tender-title'
                >
                    <div className='bg-white border border-[#E2E8F0] rounded-lg shadow-lg w-full max-w-2xl overflow-hidden'>
                        <div className='px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between'>
                            <div>
                                <h2 id='ingest-tender-title' className='font-display text-base font-semibold text-[#0F172A]'>
                                    Ingest Tender Documents
                                </h2>
                                <p className='text-xs text-[#64748B]'>
                                    Supports multi-page PDFs, DOCX files, scanned PDFs (OCR), tables, checkboxes & pricing schedules.
                                </p>
                            </div>
                            <button
                                type='button'
                                onClick={() => !uploading && onCloseUploadModal()}
                                aria-label='Close modal'
                                className='p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer'
                            >
                                <X className='w-4 h-4' />
                            </button>
                        </div>

                        <form onSubmit={handleUploadSubmit} className='p-5 space-y-4'>
                            <div
                                onDragOver={(e) => {
                                    e.preventDefault()
                                    setDragActive(true)
                                }}
                                onDragLeave={() => setDragActive(false)}
                                onDrop={handleDrop}
                                className={`border-2 border-dashed rounded-lg p-6 text-center transition-colors ${
                                    dragActive ? 'border-[#0F766E] bg-teal-50/50' : 'border-[#CBD5E1] bg-[#F8FAFC]'
                                }`}
                            >
                                <UploadCloud className='w-8 h-8 text-[#0F766E] mx-auto mb-2' />
                                <p className='text-sm font-medium text-[#0F172A]'>Drag and drop tender files here, or browse</p>
                                <p className='text-xs text-[#64748B] mt-1'>Up to 12 files (25 MB each) · PDF, DOCX, PNG, JPG, TXT</p>
                                <label className='mt-3 inline-block px-3.5 py-1.5 rounded-md border border-[#E2E8F0] bg-white hover:bg-[#F1F5F9] text-xs font-medium text-[#0F172A] cursor-pointer'>
                                    <span>Select Files</span>
                                    <input
                                        type='file'
                                        multiple
                                        accept='.pdf,.docx,.doc,.txt,.md,.csv,.png,.jpg,.jpeg,.webp'
                                        className='hidden'
                                        onChange={(e) => {
                                            const files = Array.from(e.target.files || [])
                                            setSelectedFiles((prev) => [...prev, ...files].slice(0, 12))
                                        }}
                                    />
                                </label>
                            </div>

                            {selectedFiles.length > 0 && (
                                <div className='border border-[#E2E8F0] rounded-md divide-y divide-[#E2E8F0] max-h-36 overflow-y-auto'>
                                    {selectedFiles.map((file, idx) => (
                                        <div key={`${file.name}-${idx}`} className='px-3 py-2 flex items-center justify-between text-xs'>
                                            <span className='font-medium text-[#0F172A] truncate'>{file.name}</span>
                                            <div className='flex items-center gap-3 shrink-0 text-[#64748B] tabular-nums'>
                                                <span>{(file.size / 1024).toFixed(0)} KB</span>
                                                <button
                                                    type='button'
                                                    onClick={() => setSelectedFiles((prev) => prev.filter((_, i) => i !== idx))}
                                                    className='text-red-600 hover:underline cursor-pointer'
                                                >
                                                    Remove
                                                </button>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            )}

                            <div className='grid grid-cols-1 sm:grid-cols-2 gap-3'>
                                <div>
                                    <label htmlFor='tender-title' className='block text-xs font-medium text-[#475569] mb-1'>
                                        Tender Title (optional — auto-detected)
                                    </label>
                                    <input
                                        id='tender-title'
                                        type='text'
                                        value={title}
                                        onChange={(e) => setTitle(e.target.value)}
                                        placeholder='e.g. Municipal Cloud ERP Implementation'
                                        className='w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-md'
                                    />
                                </div>
                                <div>
                                    <label htmlFor='tender-ref' className='block text-xs font-medium text-[#475569] mb-1'>
                                        Reference / Bid Number
                                    </label>
                                    <input
                                        id='tender-ref'
                                        type='text'
                                        value={referenceNumber}
                                        onChange={(e) => setReferenceNumber(e.target.value)}
                                        placeholder='e.g. RFP-2026-041'
                                        className='w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-md'
                                    />
                                </div>
                                <div>
                                    <label htmlFor='tender-issuer' className='block text-xs font-medium text-[#475569] mb-1'>
                                        Issuing Organisation
                                    </label>
                                    <input
                                        id='tender-issuer'
                                        type='text'
                                        value={issuingOrganization}
                                        onChange={(e) => setIssuingOrganization(e.target.value)}
                                        placeholder='e.g. National Treasury / City of Cape Town'
                                        className='w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-md'
                                    />
                                </div>
                                <div className='grid grid-cols-2 gap-2'>
                                    <div>
                                        <label htmlFor='tender-cat' className='block text-xs font-medium text-[#475569] mb-1'>
                                            Category
                                        </label>
                                        <select
                                            id='tender-cat'
                                            value={category}
                                            onChange={(e) => setCategory(e.target.value)}
                                            className='w-full px-2.5 py-1.5 text-sm border border-[#E2E8F0] rounded-md bg-white'
                                        >
                                            <option value='services'>Services / ICT</option>
                                            <option value='construction'>Construction / CIDB</option>
                                            <option value='goods'>Goods / Supply</option>
                                            <option value='consulting'>Professional Consulting</option>
                                        </select>
                                    </div>
                                    <div>
                                        <label htmlFor='tender-closing' className='block text-xs font-medium text-[#475569] mb-1'>
                                            Closing Date
                                        </label>
                                        <input
                                            id='tender-closing'
                                            type='date'
                                            value={closingDate}
                                            onChange={(e) => setClosingDate(e.target.value)}
                                            className='w-full px-2.5 py-1.5 text-sm border border-[#E2E8F0] rounded-md'
                                        />
                                    </div>
                                </div>
                            </div>

                            {uploading && (
                                <div className='space-y-1.5 bg-[#F8FAFC] border border-[#E2E8F0] rounded-md p-3'>
                                    <div className='flex items-center justify-between text-xs font-medium text-[#0F172A]'>
                                        <span>{uploadStage || 'Processing...'}</span>
                                        <span className='tabular-nums'>{uploadProgress}%</span>
                                    </div>
                                    <div className='w-full h-2 bg-[#E2E8F0] rounded overflow-hidden'>
                                        <div
                                            className='h-full bg-[#0F766E] transition-all duration-300'
                                            style={{ width: `${uploadProgress}%` }}
                                        />
                                    </div>
                                </div>
                            )}

                            {uploadError && (
                                <div className='p-2.5 rounded-md border border-red-200 bg-red-50 text-xs text-red-700'>{uploadError}</div>
                            )}

                            <div className='flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E2E8F0]'>
                                <button
                                    type='button'
                                    disabled={uploading || loadingSample}
                                    onClick={() => void handleLoadSampleSaTender()}
                                    className='inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[#CBD5E1] text-xs font-medium text-[#0F766E] hover:bg-[#F0FDFA] cursor-pointer disabled:opacity-50'
                                >
                                    <Sparkles className='w-3.5 h-3.5' />
                                    <span>{loadingSample ? 'Loading Sample...' : 'Load Sample SA Tender (SBD1/4/6.1/BOQ)'}</span>
                                </button>
                                <div className='flex items-center gap-2'>
                                    <button
                                        type='button'
                                        disabled={uploading || loadingSample}
                                        onClick={onCloseUploadModal}
                                        className='px-4 py-1.5 rounded-md border border-[#E2E8F0] text-xs font-medium text-[#475569] hover:bg-[#F1F5F9] cursor-pointer'
                                    >
                                        Cancel
                                    </button>
                                    <button
                                        type='submit'
                                        disabled={uploading || selectedFiles.length === 0}
                                        className='px-4 py-1.5 rounded-md bg-[#0F766E] hover:bg-[#0D9488] disabled:opacity-50 text-white text-xs font-medium cursor-pointer'
                                    >
                                        {uploading ? 'Parsing Tender...' : 'Ingest & Parse Tender'}
                                    </button>
                                </div>
                            </div>
                        </form>
                    </div>
                </div>
            )}
        </div>
    )
}

import { useCallback, useEffect, useState } from 'react'
import { Bookmark, CheckCircle2, Compass, Download, Plus, RefreshCw, Search, Sparkles } from 'lucide-react'
import type { ActiveRoute } from '../components/AppShell'
import { apiRequest } from '../lib/api'
import type { DiscoveredTenderRecord, SavedSearchRecord, TenderListItem } from '../types'

interface Props {
    onNavigate: (route: ActiveRoute) => void
    onTenderImported: () => Promise<void>
}

export function DiscoveryView({ onNavigate, onTenderImported }: Props) {
    const [feed, setFeed] = useState<DiscoveredTenderRecord[]>([])
    const [savedSearches, setSavedSearches] = useState<SavedSearchRecord[]>([])
    const [loading, setLoading] = useState(true)
    const [searchText, setSearchText] = useState('')
    const [provinceFilter, setProvinceFilter] = useState('All')
    const [sectorFilter, setSectorFilter] = useState('All')
    const [onlyBookmarked, setOnlyBookmarked] = useState(false)
    const [rescoring, setRescoring] = useState(false)
    const [importingId, setImportingId] = useState<number | null>(null)
    const [digest, setDigest] = useState<{
        headline: string
        summary: string
        prioritizedActions: string[]
    } | null>(null)
    const [showIngestForm, setShowIngestForm] = useState(false)
    const [ingestForm, setIngestForm] = useState({
        title: '',
        referenceNumber: '',
        buyer: '',
        sector: 'ICT & Digital',
        province: 'Gauteng',
        sourcePortal: 'eTenders Portal',
        closingDate: '',
        estimatedValue: '',
        cidbRequired: '',
        summary: ''
    })
    const [newSearchName, setNewSearchName] = useState('')
    const [message, setMessage] = useState<string | null>(null)

    const load = useCallback(async () => {
        setLoading(true)
        try {
            const res = await apiRequest<{ feed: DiscoveredTenderRecord[]; savedSearches: SavedSearchRecord[] }>('/api/autom8/discovery')
            setFeed(res.feed)
            setSavedSearches(res.savedSearches)
        } catch (err) {
            setMessage(err instanceof Error ? err.message : 'Failed to load discovery feed')
        } finally {
            setLoading(false)
        }
    }, [])

    useEffect(() => {
        void load()
    }, [load])

    const handleRescore = async () => {
        setRescoring(true)
        try {
            const updated = await apiRequest<DiscoveredTenderRecord[]>('/api/autom8/discovery/rescore', { method: 'POST' })
            setFeed(updated)
            setMessage('All opportunities re-scored against your live Knowledge Vault profile.')
        } finally {
            setRescoring(false)
        }
    }

    const handleDigest = async () => {
        const res = await apiRequest<{ headline: string; summary: string; prioritizedActions: string[] }>('/api/autom8/discovery/digest', {
            method: 'POST'
        })
        setDigest(res)
    }

    const handleBookmark = async (id: number) => {
        const updated = await apiRequest<DiscoveredTenderRecord>(`/api/autom8/discovery/${id}/bookmark`, { method: 'POST' })
        setFeed((prev) => prev.map((item) => (item.id === id ? updated : item)))
    }

    const handleImport = async (id: number) => {
        setImportingId(id)
        try {
            const created = await apiRequest<TenderListItem>(`/api/autom8/discovery/${id}/import`, { method: 'POST' })
            await onTenderImported()
            await load()
            onNavigate({ view: 'briefing', tenderId: created.id })
        } finally {
            setImportingId(null)
        }
    }

    const handleIngest = async (e: React.FormEvent) => {
        e.preventDefault()
        const res = await apiRequest<{ deduplicated: boolean; item: DiscoveredTenderRecord }>('/api/autom8/discovery/ingest', {
            method: 'POST',
            body: JSON.stringify(ingestForm)
        })
        setMessage(
            res.deduplicated
                ? `Duplicate/amendment merged into ${res.item.referenceNumber}.`
                : `Ingested ${res.item.referenceNumber} (Fit Score: ${res.item.fitScore}%).`
        )
        setShowIngestForm(false)
        setIngestForm({
            title: '',
            referenceNumber: '',
            buyer: '',
            sector: 'ICT & Digital',
            province: 'Gauteng',
            sourcePortal: 'eTenders Portal',
            closingDate: '',
            estimatedValue: '',
            cidbRequired: '',
            summary: ''
        })
        await load()
    }

    const handleSaveSearch = async () => {
        if (!newSearchName.trim()) return
        await apiRequest('/api/autom8/discovery/saved-searches', {
            method: 'POST',
            body: JSON.stringify({
                name: newSearchName.trim(),
                keywords: searchText,
                sectors: sectorFilter !== 'All' ? [sectorFilter] : [],
                provinces: provinceFilter !== 'All' ? [provinceFilter] : []
            })
        })
        setNewSearchName('')
        await load()
    }

    const provinces = ['All', ...Array.from(new Set(feed.map((f) => f.province)))]
    const sectors = ['All', ...Array.from(new Set(feed.map((f) => f.sector)))]

    const filtered = feed.filter((item) => {
        if (onlyBookmarked && !item.bookmarked) return false
        if (provinceFilter !== 'All' && item.province !== provinceFilter) return false
        if (sectorFilter !== 'All' && item.sector !== sectorFilter) return false
        if (searchText.trim()) {
            const q = searchText.toLowerCase()
            const hay = `${item.title} ${item.referenceNumber} ${item.buyer} ${item.summary || ''}`.toLowerCase()
            if (!hay.includes(q)) return false
        }
        return true
    })

    return (
        <div className='p-6 max-w-7xl mx-auto space-y-6'>
            <div className='bg-white border border-[#E2E8F0] rounded-lg p-5 flex flex-wrap items-center justify-between gap-4'>
                <div>
                    <h2 className='font-display text-base font-bold text-[#0F172A] flex items-center gap-2'>
                        <Compass className='w-4 h-4 text-[#0F766E]' />
                        <span>South African Multi-Portal Tender Discovery Engine</span>
                    </h2>
                    <p className='text-xs text-[#64748B] mt-1'>
                        Aggregates eTenders, municipal, SOE, and private notices with SHA-256 deduplication, amendment alerts, and
                        transparent Fit Scoring.
                    </p>
                </div>
                <div className='flex flex-wrap items-center gap-2'>
                    <button
                        type='button'
                        onClick={() => void handleRescore()}
                        disabled={rescoring}
                        className='inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] text-xs font-medium text-[#0F172A] cursor-pointer'
                    >
                        <RefreshCw className={`w-3.5 h-3.5 ${rescoring ? 'animate-spin' : ''}`} />
                        <span>Recalculate Fit Scores</span>
                    </button>
                    <button
                        type='button'
                        onClick={() => void handleDigest()}
                        className='inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[#0F766E] text-[#0F766E] hover:bg-[#F0FDFA] text-xs font-medium cursor-pointer'
                    >
                        <Sparkles className='w-3.5 h-3.5' />
                        <span>Daily Bid Digest</span>
                    </button>
                    <button
                        type='button'
                        onClick={() => setShowIngestForm((prev) => !prev)}
                        className='inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-[#0F766E] hover:bg-[#0D9488] text-white text-xs font-medium cursor-pointer'
                    >
                        <Plus className='w-3.5 h-3.5' />
                        <span>Ingest Portal Notice</span>
                    </button>
                </div>
            </div>

            {message && (
                <div className='bg-[#F0FDFA] border border-[#99F6E4] text-[#0F766E] rounded-md px-4 py-2.5 text-xs font-medium'>
                    {message}
                </div>
            )}

            {digest && (
                <div className='bg-white border border-[#99F6E4] rounded-lg p-5 space-y-2'>
                    <div className='flex items-center justify-between'>
                        <h3 className='font-display text-sm font-bold text-[#0F172A]'>{digest.headline}</h3>
                        <button
                            type='button'
                            onClick={() => setDigest(null)}
                            className='text-xs text-[#64748B] hover:text-[#0F172A] cursor-pointer'
                        >
                            Dismiss
                        </button>
                    </div>
                    <p className='text-xs text-[#334155]'>{digest.summary}</p>
                    <ul className='list-disc pl-5 text-xs text-[#475569] space-y-1'>
                        {digest.prioritizedActions.map((act, i) => (
                            <li key={i}>{act}</li>
                        ))}
                    </ul>
                </div>
            )}

            {showIngestForm && (
                <form onSubmit={(e) => void handleIngest(e)} className='bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4'>
                    <h3 className='font-display text-sm font-semibold text-[#0F172A]'>
                        Ingest External Tender Notice (Auto-Deduplicates & Detects Amendments)
                    </h3>
                    <div className='grid grid-cols-1 md:grid-cols-3 gap-3'>
                        <div>
                            <label htmlFor='disc-ref' className='block text-xs font-medium text-[#334155] mb-1'>
                                Reference Number *
                            </label>
                            <input
                                id='disc-ref'
                                required
                                value={ingestForm.referenceNumber}
                                onChange={(e) => setIngestForm({ ...ingestForm, referenceNumber: e.target.value })}
                                placeholder='e.g. COJ-BID-312/2026'
                                className='w-full px-3 py-1.5 rounded-md border border-[#CBD5E1] text-xs'
                            />
                        </div>
                        <div>
                            <label htmlFor='disc-title' className='block text-xs font-medium text-[#334155] mb-1'>
                                Tender Title *
                            </label>
                            <input
                                id='disc-title'
                                required
                                value={ingestForm.title}
                                onChange={(e) => setIngestForm({ ...ingestForm, title: e.target.value })}
                                className='w-full px-3 py-1.5 rounded-md border border-[#CBD5E1] text-xs'
                            />
                        </div>
                        <div>
                            <label htmlFor='disc-buyer' className='block text-xs font-medium text-[#334155] mb-1'>
                                Issuing Organisation *
                            </label>
                            <input
                                id='disc-buyer'
                                required
                                value={ingestForm.buyer}
                                onChange={(e) => setIngestForm({ ...ingestForm, buyer: e.target.value })}
                                className='w-full px-3 py-1.5 rounded-md border border-[#CBD5E1] text-xs'
                            />
                        </div>
                        <div>
                            <label htmlFor='disc-closing' className='block text-xs font-medium text-[#334155] mb-1'>
                                Closing Date *
                            </label>
                            <input
                                id='disc-closing'
                                type='date'
                                required
                                value={ingestForm.closingDate}
                                onChange={(e) => setIngestForm({ ...ingestForm, closingDate: e.target.value })}
                                className='w-full px-3 py-1.5 rounded-md border border-[#CBD5E1] text-xs'
                            />
                        </div>
                        <div>
                            <label htmlFor='disc-province' className='block text-xs font-medium text-[#334155] mb-1'>
                                Province
                            </label>
                            <input
                                id='disc-province'
                                value={ingestForm.province}
                                onChange={(e) => setIngestForm({ ...ingestForm, province: e.target.value })}
                                className='w-full px-3 py-1.5 rounded-md border border-[#CBD5E1] text-xs'
                            />
                        </div>
                        <div>
                            <label htmlFor='disc-cidb' className='block text-xs font-medium text-[#334155] mb-1'>
                                CIDB Grade (optional)
                            </label>
                            <input
                                id='disc-cidb'
                                value={ingestForm.cidbRequired}
                                onChange={(e) => setIngestForm({ ...ingestForm, cidbRequired: e.target.value })}
                                placeholder='e.g. 6CE'
                                className='w-full px-3 py-1.5 rounded-md border border-[#CBD5E1] text-xs'
                            />
                        </div>
                    </div>
                    <div className='flex justify-end gap-2'>
                        <button
                            type='button'
                            onClick={() => setShowIngestForm(false)}
                            className='px-3 py-1.5 rounded-md border border-[#CBD5E1] text-xs text-[#475569] cursor-pointer'
                        >
                            Cancel
                        </button>
                        <button type='submit' className='px-4 py-1.5 rounded-md bg-[#0F766E] text-white text-xs font-medium cursor-pointer'>
                            Save & Score Notice
                        </button>
                    </div>
                </form>
            )}

            {/* Filter & Saved Search Toolbar */}
            <div className='bg-white border border-[#E2E8F0] rounded-lg p-4 space-y-3'>
                <div className='grid grid-cols-1 md:grid-cols-4 gap-3'>
                    <div className='relative'>
                        <Search className='w-3.5 h-3.5 text-[#94A3B8] absolute left-3 top-2.5' />
                        <label htmlFor='disc-search' className='sr-only'>
                            Search notices
                        </label>
                        <input
                            id='disc-search'
                            value={searchText}
                            onChange={(e) => setSearchText(e.target.value)}
                            placeholder='Search ref, buyer, keywords...'
                            className='w-full pl-8 pr-3 py-1.5 rounded-md border border-[#CBD5E1] text-xs'
                        />
                    </div>
                    <div>
                        <label htmlFor='disc-filter-province' className='sr-only'>
                            Province filter
                        </label>
                        <select
                            id='disc-filter-province'
                            value={provinceFilter}
                            onChange={(e) => setProvinceFilter(e.target.value)}
                            className='w-full px-3 py-1.5 rounded-md border border-[#CBD5E1] text-xs bg-white'
                        >
                            {provinces.map((p) => (
                                <option key={p} value={p}>
                                    Province: {p}
                                </option>
                            ))}
                        </select>
                    </div>
                    <div>
                        <label htmlFor='disc-filter-sector' className='sr-only'>
                            Sector filter
                        </label>
                        <select
                            id='disc-filter-sector'
                            value={sectorFilter}
                            onChange={(e) => setSectorFilter(e.target.value)}
                            className='w-full px-3 py-1.5 rounded-md border border-[#CBD5E1] text-xs bg-white'
                        >
                            {sectors.map((s) => (
                                <option key={s} value={s}>
                                    Sector: {s}
                                </option>
                            ))}
                        </select>
                    </div>
                    <div className='flex items-center gap-2'>
                        <button
                            type='button'
                            onClick={() => setOnlyBookmarked((b) => !b)}
                            className={`px-3 py-1.5 rounded-md border text-xs font-medium cursor-pointer ${
                                onlyBookmarked ? 'bg-[#0F172A] text-white border-[#0F172A]' : 'bg-white text-[#475569] border-[#CBD5E1]'
                            }`}
                        >
                            Bookmarked Only
                        </button>
                    </div>
                </div>

                <div className='flex flex-wrap items-center gap-2 pt-2 border-t border-[#F1F5F9]'>
                    <input
                        aria-label='Save current search alert name'
                        value={newSearchName}
                        onChange={(e) => setNewSearchName(e.target.value)}
                        placeholder='Save alert rule name (e.g. Gauteng ICT RFPs)'
                        className='px-2.5 py-1 rounded border border-[#CBD5E1] text-xs w-64'
                    />
                    <button
                        type='button'
                        onClick={() => void handleSaveSearch()}
                        className='px-3 py-1 rounded bg-[#F1F5F9] hover:bg-[#E2E8F0] text-xs font-medium text-[#0F172A] cursor-pointer'
                    >
                        Save Search Alert
                    </button>
                    {savedSearches.map((s) => (
                        <button
                            key={s.id}
                            type='button'
                            onClick={() => {
                                setSearchText(s.keywords || '')
                                setProvinceFilter(s.provinces?.[0] || 'All')
                                setSectorFilter(s.sectors?.[0] || 'All')
                            }}
                            className='px-2.5 py-1 rounded border border-[#CBD5E1] bg-white text-[11px] text-[#334155] hover:bg-[#F8FAFC] cursor-pointer'
                        >
                            Alert: {s.name} ({s.digestFrequency})
                        </button>
                    ))}
                </div>
            </div>

            {loading ? (
                <div className='text-sm text-[#64748B]'>Loading multi-portal feed...</div>
            ) : (
                <div className='space-y-4'>
                    {filtered.map((item) => (
                        <article key={item.id} className='bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3'>
                            <div className='flex flex-wrap items-start justify-between gap-3'>
                                <div className='space-y-1 min-w-0 flex-1'>
                                    <div className='flex flex-wrap items-center gap-2'>
                                        <span className='font-mono text-xs font-semibold text-[#0F766E]'>{item.referenceNumber}</span>
                                        <span className='px-2 py-0.5 rounded text-[11px] font-medium bg-[#F1F5F9] text-[#334155]'>
                                            {item.sourcePortal}
                                        </span>
                                        <span className='px-2 py-0.5 rounded text-[11px] font-medium bg-[#F8FAFC] border border-[#E2E8F0] text-[#475569]'>
                                            {item.tenderType} · {item.province}
                                        </span>
                                        {item.cidbRequired && (
                                            <span className='px-2 py-0.5 rounded text-[11px] font-semibold bg-[#FEF3C7] text-[#B45309]'>
                                                CIDB {item.cidbRequired}
                                            </span>
                                        )}
                                        {item.amendmentStatus !== 'original' && (
                                            <span className='px-2 py-0.5 rounded text-[11px] font-semibold uppercase bg-[#FEE2E2] text-[#B91C1C]'>
                                                {item.amendmentStatus}
                                            </span>
                                        )}
                                    </div>
                                    <h3 className='font-display text-sm font-bold text-[#0F172A]'>{item.title}</h3>
                                    <p className='text-xs text-[#475569]'>
                                        <strong>Buyer:</strong> {item.buyer} · <strong>Sector:</strong> {item.sector} ·{' '}
                                        <strong>Est. Value:</strong> {item.estimatedValue || 'Not disclosed'} ·{' '}
                                        <strong className='tabular-nums'>Closes:</strong> {item.closingDate}
                                    </p>
                                </div>

                                <div className='flex items-center gap-2 shrink-0'>
                                    <div className='text-right px-3 py-1.5 rounded-md bg-[#F8FAFC] border border-[#E2E8F0]'>
                                        <div className='text-[10px] uppercase text-[#64748B] font-semibold'>Profile Fit</div>
                                        <div
                                            className={`text-base font-bold tabular-nums ${
                                                item.fitScore >= 75
                                                    ? 'text-[#0F766E]'
                                                    : item.fitScore >= 55
                                                    ? 'text-[#D97706]'
                                                    : 'text-[#B91C1C]'
                                            }`}
                                        >
                                            {item.fitScore}%
                                        </div>
                                    </div>

                                    <button
                                        type='button'
                                        aria-label='Bookmark opportunity'
                                        onClick={() => void handleBookmark(item.id)}
                                        className={`p-2 rounded-md border cursor-pointer ${
                                            item.bookmarked
                                                ? 'border-[#0F766E] bg-[#F0FDFA] text-[#0F766E]'
                                                : 'border-[#CBD5E1] text-[#64748B] hover:text-[#0F172A]'
                                        }`}
                                    >
                                        <Bookmark className='w-4 h-4' />
                                    </button>

                                    <button
                                        type='button'
                                        disabled={importingId === item.id}
                                        onClick={() => void handleImport(item.id)}
                                        className='inline-flex items-center gap-1.5 px-3 py-2 rounded-md bg-[#0F172A] hover:bg-[#1E293B] text-white text-xs font-medium cursor-pointer'
                                    >
                                        {item.importedTenderId ? (
                                            <>
                                                <CheckCircle2 className='w-3.5 h-3.5 text-[#2DD4BF]' />
                                                <span>Open in Pipeline</span>
                                            </>
                                        ) : (
                                            <>
                                                <Download className='w-3.5 h-3.5' />
                                                <span>{importingId === item.id ? 'Importing...' : 'Import to Bid Factory'}</span>
                                            </>
                                        )}
                                    </button>
                                </div>
                            </div>

                            {item.summary && <p className='text-xs text-[#334155] leading-relaxed'>{item.summary}</p>}
                            {item.amendmentNotes && (
                                <div className='px-3 py-2 rounded bg-[#FFFBEB] border border-[#FDE68A] text-xs text-[#92400E]'>
                                    <strong>Amendment / Addendum Alert:</strong> {item.amendmentNotes}
                                </div>
                            )}

                            {/* Transparent Fit Breakdown */}
                            <div className='grid grid-cols-1 md:grid-cols-3 gap-2 pt-2 border-t border-[#F1F5F9]'>
                                {(item.fitReasoning || []).map((reason, idx) => (
                                    <div key={idx} className='px-2.5 py-1.5 rounded bg-[#F8FAFC] border border-[#E2E8F0] text-[11px]'>
                                        <div className='flex items-center justify-between font-semibold text-[#0F172A]'>
                                            <span>{reason.criterion}</span>
                                            <span className={reason.matched ? 'text-[#0F766E]' : 'text-[#B91C1C]'}>
                                                {reason.scoreDelta >= 0 ? `+${reason.scoreDelta}` : reason.scoreDelta}
                                            </span>
                                        </div>
                                        <div className='text-[#64748B] mt-0.5'>{reason.detail}</div>
                                    </div>
                                ))}
                            </div>
                        </article>
                    ))}
                </div>
            )}
        </div>
    )
}

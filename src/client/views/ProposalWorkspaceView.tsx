import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, Bold, CheckCircle2, Copy, FileText, Flag, Heading2, Italic, List, Printer, Sparkles, Trash2 } from 'lucide-react'
import type { ActiveRoute } from '../components/AppShell'
import { apiRequest } from '../lib/api'
import type { CompanyProfile, PricingScheduleRecord, ProposalSectionRecord } from '../types'

interface Props {
    tenderId: number
    onNavigate: (route: ActiveRoute) => void
    onTitleLoaded?: (title: string) => void
}

function renderFormattedInline(text: string): React.ReactNode {
    // Render **bold**, *italic*, and [FLAG: ...] highlights safely via React nodes without HTML injection
    const tokens = text.split(/(\*\*[^*]+\*\*|\*[^*]+\*|\[FLAG:[^\]]+\])/g)
    return tokens.map((tok, i) => {
        if (tok.startsWith('**') && tok.endsWith('**')) {
            return <strong key={i}>{tok.slice(2, -2)}</strong>
        }
        if (tok.startsWith('*') && tok.endsWith('*')) {
            return <em key={i}>{tok.slice(1, -1)}</em>
        }
        if (tok.startsWith('[FLAG:') && tok.endsWith(']')) {
            return (
                <span key={i} className='px-1 py-0.5 rounded bg-amber-100 text-amber-900 font-semibold'>
                    {tok}
                </span>
            )
        }
        return tok
    })
}

function SafeRichText({ content }: { content: string }) {
    const lines = (content || '').split(/\r?\n/)
    return (
        <div className='space-y-1.5 text-xs text-[#1E293B] leading-relaxed'>
            {lines.map((line, idx) => {
                const trimmed = line.trim()
                if (!trimmed) return <div key={idx} className='h-1.5' />
                if (trimmed.startsWith('## ')) {
                    return (
                        <h5 key={idx} className='font-display text-sm font-bold text-[#0F172A] pt-1'>
                            {renderFormattedInline(trimmed.slice(3))}
                        </h5>
                    )
                }
                if (trimmed.startsWith('- ') || trimmed.startsWith('• ')) {
                    return (
                        <div key={idx} className='flex items-start gap-2 pl-2'>
                            <span className='text-[#0F766E] font-bold'>•</span>
                            <span>{renderFormattedInline(trimmed.slice(2))}</span>
                        </div>
                    )
                }
                return <p key={idx}>{renderFormattedInline(line)}</p>
            })}
        </div>
    )
}

export function ProposalWorkspaceView({ tenderId, onNavigate, onTitleLoaded }: Props) {
    const [tab, setTab] = useState<'editor' | 'portfolio'>('editor')
    const [portfolioPreset, setPortfolioPreset] = useState<'detailed' | '1page' | '2pages' | 'costing'>('detailed')
    const [sectionTypes, setSectionTypes] = useState<Array<{ key: string; label: string }>>([])
    const [sections, setSections] = useState<ProposalSectionRecord[]>([])
    const [library, setLibrary] = useState<ProposalSectionRecord[]>([])
    const [tenderMeta, setTenderMeta] = useState<{
        title: string
        referenceNumber?: string | null
        issuingOrganization?: string | null
    } | null>(null)
    const [profile, setProfile] = useState<CompanyProfile | null>(null)
    const [pricing, setPricing] = useState<PricingScheduleRecord | null>(null)
    const [selectedType, setSelectedType] = useState('executive_summary')
    const [buyerProfile, setBuyerProfile] = useState<'municipality' | 'government' | 'soe' | 'private'>('government')
    const [customGuidance, setCustomGuidance] = useState('')
    const [generating, setGenerating] = useState(false)
    const [editingId, setEditingId] = useState<number | null>(null)
    const [editContent, setEditContent] = useState('')
    const [autoSaveState, setAutoSaveState] = useState<'idle' | 'saving' | 'saved'>('idle')
    const [message, setMessage] = useState<string | null>(null)
    const textareaRef = useRef<HTMLTextAreaElement | null>(null)

    const load = useCallback(async () => {
        const [detailRes, propRes, profRes, schedRes] = await Promise.all([
            apiRequest<{ tender: { title: string; referenceNumber?: string | null; issuingOrganization?: string | null } }>(
                `/api/autom8/tenders/${tenderId}`
            ),
            apiRequest<{
                sectionTypes: Array<{ key: string; label: string }>
                sections: ProposalSectionRecord[]
                library: ProposalSectionRecord[]
            }>(`/api/autom8/proposals?tenderId=${tenderId}`),
            apiRequest<CompanyProfile>('/api/autom8/vault/profile').catch(() => null),
            apiRequest<PricingScheduleRecord>(`/api/autom8/tenders/${tenderId}/pricing`).catch(() => null)
        ])
        onTitleLoaded?.(detailRes.tender.title)
        setTenderMeta(detailRes.tender)
        setSectionTypes(propRes.sectionTypes)
        setSections(propRes.sections)
        setLibrary(propRes.library)
        setProfile(profRes)
        setPricing(schedRes)
    }, [tenderId, onTitleLoaded])

    useEffect(() => {
        void load()
    }, [load])

    // Debounced auto-save when editing a section
    useEffect(() => {
        if (!editingId) return
        const target = sections.find((s) => s.id === editingId)
        if (!target || editContent === target.content) return
        setAutoSaveState('saving')
        const timer = setTimeout(() => {
            void apiRequest<ProposalSectionRecord>(`/api/autom8/proposals/${editingId}`, {
                method: 'PATCH',
                body: JSON.stringify({ content: editContent })
            })
                .then((updated) => {
                    setSections((prev) => prev.map((s) => (s.id === updated.id ? updated : s)))
                    setAutoSaveState('saved')
                })
                .catch(() => {
                    setAutoSaveState('idle')
                })
        }, 1000)
        return () => clearTimeout(timer)
    }, [editContent, editingId, sections])

    const applyFormatting = (mode: 'bold' | 'italic' | 'bullet' | 'heading' | 'flag') => {
        const el = textareaRef.current
        const start = el?.selectionStart ?? editContent.length
        const end = el?.selectionEnd ?? editContent.length
        const selected = editContent.slice(start, end) || 'text'
        let replacement = selected
        if (mode === 'bold') replacement = `**${selected}**`
        else if (mode === 'italic') replacement = `*${selected}*`
        else if (mode === 'heading') replacement = `\n## ${selected}\n`
        else if (mode === 'bullet') replacement = `\n- ${selected}`
        else if (mode === 'flag') replacement = `[FLAG: Verify — ${selected}]`

        const next = `${editContent.slice(0, start)}${replacement}${editContent.slice(end)}`
        setEditContent(next)
    }

    const handleGenerate = async () => {
        setGenerating(true)
        setMessage(null)
        try {
            const created = await apiRequest<ProposalSectionRecord>('/api/autom8/proposals/generate', {
                method: 'POST',
                body: JSON.stringify({ tenderId, sectionType: selectedType, buyerProfile, customGuidance })
            })
            setSections((prev) => [created, ...prev])
            setCustomGuidance('')
            setMessage(`Drafted "${created.title}" strictly grounded in your Knowledge Vault.`)
        } catch (err) {
            setMessage(err instanceof Error ? err.message : 'Generation failed')
        } finally {
            setGenerating(false)
        }
    }

    const handleApprove = async (sec: ProposalSectionRecord) => {
        const updated = await apiRequest<ProposalSectionRecord>(`/api/autom8/proposals/${sec.id}`, {
            method: 'PATCH',
            body: JSON.stringify({ status: 'approved', content: editingId === sec.id ? editContent : sec.content })
        })
        setEditingId(null)
        setAutoSaveState('idle')
        setSections((prev) => prev.map((s) => (s.id === sec.id ? updated : s)))
    }

    const handleSaveEdit = async (sec: ProposalSectionRecord) => {
        const updated = await apiRequest<ProposalSectionRecord>(`/api/autom8/proposals/${sec.id}`, {
            method: 'PATCH',
            body: JSON.stringify({ content: editContent })
        })
        setEditingId(null)
        setAutoSaveState('saved')
        setSections((prev) => prev.map((s) => (s.id === sec.id ? updated : s)))
    }

    const handleAdapt = async (sourceId: number) => {
        setGenerating(true)
        try {
            const created = await apiRequest<ProposalSectionRecord>(`/api/autom8/proposals/${sourceId}/adapt`, {
                method: 'POST',
                body: JSON.stringify({ targetTenderId: tenderId, buyerProfile })
            })
            setSections((prev) => [created, ...prev])
            setMessage(`Adapted library section "${created.title}" to this tender.`)
        } finally {
            setGenerating(false)
        }
    }

    const handleDelete = async (id: number) => {
        await apiRequest(`/api/autom8/proposals/${id}`, { method: 'DELETE' })
        setSections((prev) => prev.filter((s) => s.id !== id))
    }

    const visiblePortfolioSections =
        portfolioPreset === '1page' ? sections.slice(0, 2) : portfolioPreset === '2pages' ? sections.slice(0, 4) : sections

    return (
        <div className='p-6 max-w-7xl mx-auto space-y-6'>
            {/* Header & Generator Controls */}
            <div className='bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4 no-print'>
                <div className='flex flex-wrap items-center justify-between gap-3'>
                    <div>
                        <h2 className='font-display text-base font-bold text-[#0F172A] flex items-center gap-2'>
                            <FileText className='w-4 h-4 text-[#0F766E]' />
                            <span>RAG Proposal Writer, Portfolio Preview & Reusable Library</span>
                        </h2>
                        <p className='text-xs text-[#64748B] mt-1'>
                            Drafts tender-ready technical sections strictly from verified Vault documents & project references, flagging
                            missing data.
                        </p>
                    </div>
                    <button
                        type='button'
                        onClick={() => onNavigate({ view: 'pricing', tenderId })}
                        className='px-3 py-1.5 rounded-md border border-[#CBD5E1] text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] cursor-pointer'
                    >
                        Next: Pricing & Bid/No-Bid →
                    </button>
                </div>

                <div className='grid grid-cols-1 md:grid-cols-3 gap-3'>
                    <div>
                        <label htmlFor='prop-type' className='block text-xs font-medium text-[#334155] mb-1'>
                            Proposal Section Type (14 Supported)
                        </label>
                        <select
                            id='prop-type'
                            value={selectedType}
                            onChange={(e) => setSelectedType(e.target.value)}
                            className='w-full px-3 py-1.5 rounded-md border border-[#CBD5E1] text-xs bg-white'
                        >
                            {sectionTypes.map((st) => (
                                <option key={st.key} value={st.key}>
                                    {st.label}
                                </option>
                            ))}
                        </select>
                    </div>

                    <div>
                        <label htmlFor='prop-buyer' className='block text-xs font-medium text-[#334155] mb-1'>
                            Buyer Profile & Compliance Tone
                        </label>
                        <select
                            id='prop-buyer'
                            value={buyerProfile}
                            onChange={(e) => setBuyerProfile(e.target.value as 'municipality' | 'government' | 'soe' | 'private')}
                            className='w-full px-3 py-1.5 rounded-md border border-[#CBD5E1] text-xs bg-white'
                        >
                            <option value='government'>National / Provincial Government (PFMA / PPPFA)</option>
                            <option value='municipality'>Municipality (MFMA / SCM Compliance)</option>
                            <option value='soe'>State-Owned Enterprise (Eskom / Transnet / SOE)</option>
                            <option value='private'>Private Sector Corporate RFP</option>
                        </select>
                    </div>

                    <div className='flex items-end'>
                        <button
                            type='button'
                            disabled={generating}
                            onClick={() => void handleGenerate()}
                            className='w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-md bg-[#0F766E] hover:bg-[#0D9488] text-white text-xs font-medium cursor-pointer disabled:opacity-60'
                        >
                            <Sparkles className='w-3.5 h-3.5' />
                            <span>{generating ? 'Drafting Grounded Section...' : 'Generate Grounded Draft'}</span>
                        </button>
                    </div>
                </div>

                <div>
                    <label htmlFor='prop-guidance' className='block text-xs font-medium text-[#334155] mb-1'>
                        Optional Reviewer Emphasis / Technical Notes
                    </label>
                    <input
                        id='prop-guidance'
                        value={customGuidance}
                        onChange={(e) => setCustomGuidance(e.target.value)}
                        placeholder='e.g. Emphasize 24/7 Gauteng response SLA and ISO 9001 audit readiness'
                        className='w-full px-3 py-1.5 rounded-md border border-[#CBD5E1] text-xs'
                    />
                </div>

                {message && (
                    <div className='bg-[#F0FDFA] border border-[#99F6E4] text-[#0F766E] rounded-md px-3 py-2 text-xs font-medium'>
                        {message}
                    </div>
                )}
            </div>

            {/* Sub-tab Switcher */}
            <div className='border-b border-[#E2E8F0] flex items-center justify-between gap-4 no-print'>
                <div className='flex items-center gap-6'>
                    <button
                        type='button'
                        onClick={() => setTab('editor')}
                        className={`pb-2.5 text-sm font-medium border-b-2 transition-colors cursor-pointer ${
                            tab === 'editor' ? 'border-[#0F766E] text-[#0F766E]' : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
                        }`}
                    >
                        Section Editor & Library ({sections.length})
                    </button>
                    <button
                        type='button'
                        onClick={() => setTab('portfolio')}
                        className={`pb-2.5 text-sm font-medium border-b-2 transition-colors cursor-pointer ${
                            tab === 'portfolio'
                                ? 'border-[#0F766E] text-[#0F766E]'
                                : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
                        }`}
                    >
                        Portfolio Preview (Printable A4)
                    </button>
                </div>
                {autoSaveState !== 'idle' && (
                    <span className='text-xs font-medium text-[#0F766E] pb-2'>{autoSaveState === 'saving' ? 'Saving…' : '✓ Saved'}</span>
                )}
            </div>

            {tab === 'editor' ? (
                <div className='grid grid-cols-1 lg:grid-cols-3 gap-6'>
                    {/* Drafted Tender Sections */}
                    <div className='lg:col-span-2 space-y-4'>
                        <h3 className='font-display text-sm font-semibold text-[#0F172A]'>
                            Drafted Sections for This Bid ({sections.length})
                        </h3>
                        {sections.length === 0 ? (
                            <div className='bg-white border border-[#E2E8F0] rounded-lg p-6 text-xs text-[#64748B]'>
                                No proposal sections drafted for this tender yet. Select a section type above or adapt an approved section
                                from your Reusable Library.
                            </div>
                        ) : (
                            sections.map((sec) => (
                                <article key={sec.id} className='bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3'>
                                    <div className='flex flex-wrap items-center justify-between gap-2'>
                                        <div>
                                            <div className='flex items-center gap-2'>
                                                <h4 className='font-display text-sm font-bold text-[#0F172A]'>{sec.title}</h4>
                                                <span
                                                    className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${
                                                        sec.status === 'approved'
                                                            ? 'bg-[#CCFBF1] text-[#0F766E]'
                                                            : sec.status === 'stale'
                                                            ? 'bg-[#FEE2E2] text-[#B91C1C]'
                                                            : 'bg-[#FEF3C7] text-[#B45309]'
                                                    }`}
                                                >
                                                    {sec.status} · v{sec.version}
                                                </span>
                                            </div>
                                            <div className='text-[11px] text-[#64748B] mt-0.5'>
                                                Tone: {sec.buyerProfile.toUpperCase()} · Grounding Confidence:{' '}
                                                <span className='tabular-nums font-semibold'>{Math.round(sec.confidence * 100)}%</span>
                                            </div>
                                        </div>

                                        <div className='flex items-center gap-1.5'>
                                            {editingId === sec.id ? (
                                                <button
                                                    type='button'
                                                    onClick={() => void handleSaveEdit(sec)}
                                                    className='px-2.5 py-1 rounded bg-[#0F172A] text-white text-xs cursor-pointer'
                                                >
                                                    Done Editing
                                                </button>
                                            ) : (
                                                <button
                                                    type='button'
                                                    onClick={() => {
                                                        setEditingId(sec.id)
                                                        setEditContent(sec.content)
                                                        setAutoSaveState('idle')
                                                    }}
                                                    className='px-2.5 py-1 rounded border border-[#CBD5E1] text-xs text-[#334155] cursor-pointer'
                                                >
                                                    Edit
                                                </button>
                                            )}
                                            <button
                                                type='button'
                                                onClick={() => void handleApprove(sec)}
                                                className='inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#0F766E] text-white text-xs font-medium cursor-pointer'
                                            >
                                                <CheckCircle2 className='w-3.5 h-3.5' />
                                                <span>Approve to Library</span>
                                            </button>
                                            <button
                                                type='button'
                                                aria-label='Delete section'
                                                onClick={() => void handleDelete(sec.id)}
                                                className='p-1.5 rounded border border-[#E2E8F0] text-[#94A3B8] hover:text-[#B91C1C] cursor-pointer'
                                            >
                                                <Trash2 className='w-3.5 h-3.5' />
                                            </button>
                                        </div>
                                    </div>

                                    {sec.staleReason && (
                                        <div className='flex items-center gap-2 px-3 py-2 rounded bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C]'>
                                            <AlertTriangle className='w-3.5 h-3.5 shrink-0' />
                                            <span>{sec.staleReason}</span>
                                        </div>
                                    )}

                                    {editingId === sec.id ? (
                                        <div className='space-y-2'>
                                            <div className='flex flex-wrap items-center gap-1 p-1.5 rounded border border-[#E2E8F0] bg-[#F8FAFC]'>
                                                <button
                                                    type='button'
                                                    onClick={() => applyFormatting('bold')}
                                                    className='inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-white text-[11px] font-medium text-[#0F172A] cursor-pointer'
                                                    title='Wrap selected text in **bold**'
                                                >
                                                    <Bold className='w-3 h-3' /> Bold
                                                </button>
                                                <button
                                                    type='button'
                                                    onClick={() => applyFormatting('italic')}
                                                    className='inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-white text-[11px] font-medium text-[#0F172A] cursor-pointer'
                                                    title='Wrap selected text in *italic*'
                                                >
                                                    <Italic className='w-3 h-3' /> Italic
                                                </button>
                                                <button
                                                    type='button'
                                                    onClick={() => applyFormatting('bullet')}
                                                    className='inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-white text-[11px] font-medium text-[#0F172A] cursor-pointer'
                                                    title='Insert bullet list item'
                                                >
                                                    <List className='w-3 h-3' /> Bullets
                                                </button>
                                                <button
                                                    type='button'
                                                    onClick={() => applyFormatting('heading')}
                                                    className='inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-white text-[11px] font-medium text-[#0F172A] cursor-pointer'
                                                    title='Insert section heading'
                                                >
                                                    <Heading2 className='w-3 h-3' /> Heading
                                                </button>
                                                <button
                                                    type='button'
                                                    onClick={() => applyFormatting('flag')}
                                                    className='inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-amber-50 text-[11px] font-medium text-amber-800 cursor-pointer'
                                                    title='Flag unverified claim for human confirmation'
                                                >
                                                    <Flag className='w-3 h-3' /> Flag Change
                                                </button>
                                            </div>
                                            <textarea
                                                ref={textareaRef}
                                                rows={10}
                                                value={editContent}
                                                onChange={(e) => setEditContent(e.target.value)}
                                                className='w-full p-3 rounded-md border border-[#CBD5E1] text-xs font-sans leading-relaxed'
                                            />
                                        </div>
                                    ) : (
                                        <div className='p-3 rounded-md bg-[#F8FAFC] border border-[#E2E8F0]'>
                                            <SafeRichText content={sec.content} />
                                        </div>
                                    )}

                                    {(sec.evidenceLinks || []).length > 0 && (
                                        <div className='pt-2 border-t border-[#F1F5F9]'>
                                            <div className='text-[11px] font-semibold text-[#64748B] mb-1'>Cited Vault Evidence:</div>
                                            <div className='flex flex-wrap gap-2'>
                                                {sec.evidenceLinks.map((ev, idx) => (
                                                    <span
                                                        key={idx}
                                                        className='px-2 py-1 rounded bg-[#F1F5F9] text-[11px] text-[#334155]'
                                                        title={ev.excerpt}
                                                    >
                                                        {ev.sourceTitle} ({ev.sourceType})
                                                    </span>
                                                ))}
                                            </div>
                                        </div>
                                    )}
                                </article>
                            ))
                        )}
                    </div>

                    {/* Reusable Approved Library */}
                    <aside className='space-y-3'>
                        <h3 className='font-display text-sm font-semibold text-[#0F172A]'>Approved Proposal Library ({library.length})</h3>
                        <div className='bg-white border border-[#E2E8F0] rounded-lg p-4 space-y-3'>
                            {library.length === 0 ? (
                                <p className='text-xs text-[#64748B]'>
                                    Approve high-performing sections to build your reusable company knowledge library across tenders.
                                </p>
                            ) : (
                                library.map((item) => (
                                    <div key={item.id} className='p-3 rounded-md border border-[#E2E8F0] space-y-1.5'>
                                        <div className='text-xs font-semibold text-[#0F172A]'>{item.title}</div>
                                        <div className='text-[11px] text-[#64748B]'>
                                            {item.sectionType} · v{item.version}
                                        </div>
                                        <button
                                            type='button'
                                            disabled={generating}
                                            onClick={() => void handleAdapt(item.id)}
                                            className='inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#F1F5F9] hover:bg-[#E2E8F0] text-[11px] font-medium text-[#0F172A] cursor-pointer'
                                        >
                                            <Copy className='w-3 h-3' />
                                            <span>Adapt for This Tender</span>
                                        </button>
                                    </div>
                                ))
                            )}
                        </div>
                    </aside>
                </div>
            ) : (
                <div className='space-y-4'>
                    <div className='bg-white border border-[#E2E8F0] rounded-lg p-4 flex flex-wrap items-center justify-between gap-3 no-print'>
                        <div className='flex flex-wrap items-center gap-2'>
                            <span className='text-xs font-medium text-[#475569]'>Portfolio Format:</span>
                            {(
                                [
                                    { id: 'detailed', label: 'Detailed Full Bid' },
                                    { id: '1page', label: '1-Page Executive Brief' },
                                    { id: '2pages', label: '2-Page Capability Pack' },
                                    { id: 'costing', label: 'Costing Focus' }
                                ] as const
                            ).map((preset) => (
                                <button
                                    key={preset.id}
                                    type='button'
                                    onClick={() => setPortfolioPreset(preset.id)}
                                    className={`px-2.5 py-1 rounded text-xs font-medium border cursor-pointer ${
                                        portfolioPreset === preset.id
                                            ? 'bg-[#0F172A] text-white border-[#0F172A]'
                                            : 'bg-white text-[#475569] border-[#E2E8F0]'
                                    }`}
                                >
                                    {preset.label}
                                </button>
                            ))}
                        </div>
                        <button
                            type='button'
                            onClick={() => window.print()}
                            className='inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded bg-[#0F766E] hover:bg-[#0D9488] text-white text-xs font-medium cursor-pointer'
                        >
                            <Printer className='w-3.5 h-3.5' />
                            <span>Print / Save Portfolio PDF</span>
                        </button>
                    </div>

                    <div className='paper-sheet space-y-6'>
                        <div className='border-b-2 border-[#0F766E] pb-4'>
                            <div className='text-xs font-semibold uppercase tracking-wider text-[#0F766E]'>
                                Autom8 Technical & Capability Portfolio
                            </div>
                            <h3 className='font-display text-2xl font-bold text-[#0F172A] mt-1'>
                                {tenderMeta?.title || 'Tender Proposal'}
                            </h3>
                            <div className='text-xs text-[#475569] mt-1'>
                                Submitted by <strong>{profile?.companyName || 'Your Company'}</strong> · Reg{' '}
                                {profile?.registrationNumber || 'Pending'} · CSD {profile?.csdNumber || 'Pending'} · B-BBEE{' '}
                                {profile?.bbbeeLevel || 'Pending'}
                            </div>
                            <div className='text-xs text-[#64748B] mt-0.5'>
                                Client: {tenderMeta?.issuingOrganization || 'Issuing Authority'} · Ref:{' '}
                                {tenderMeta?.referenceNumber || `TND-${tenderId}`}
                            </div>
                        </div>

                        {profile?.capabilityStatement && (
                            <section className='space-y-1.5'>
                                <h4 className='font-display text-sm font-bold text-[#0F172A] uppercase tracking-wider'>
                                    Corporate Capability Statement
                                </h4>
                                <p className='text-xs text-[#334155] leading-relaxed'>{profile.capabilityStatement}</p>
                            </section>
                        )}

                        {portfolioPreset === 'costing' && pricing && (
                            <section className='space-y-2 p-4 rounded border border-[#E2E8F0] bg-[#F8FAFC]'>
                                <h4 className='font-display text-sm font-bold text-[#0F172A]'>Commercial Offer Summary (ZAR)</h4>
                                <div className='grid grid-cols-3 gap-3 text-xs'>
                                    <div>
                                        <span className='text-[#64748B]'>Subtotal (Excl VAT):</span>{' '}
                                        <strong className='tabular-nums'>R {pricing.subtotal.toLocaleString('en-ZA')}</strong>
                                    </div>
                                    <div>
                                        <span className='text-[#64748B]'>VAT ({pricing.vatRate}%):</span>{' '}
                                        <strong className='tabular-nums'>R {pricing.vatAmount.toLocaleString('en-ZA')}</strong>
                                    </div>
                                    <div>
                                        <span className='text-[#0F766E] font-semibold'>Grand Total:</span>{' '}
                                        <strong className='tabular-nums text-[#0F766E]'>
                                            R {pricing.grandTotal.toLocaleString('en-ZA')}
                                        </strong>
                                    </div>
                                </div>
                            </section>
                        )}

                        {visiblePortfolioSections.length === 0 ? (
                            <div className='p-6 text-xs text-[#64748B] border border-[#E2E8F0] rounded'>
                                Generate proposal sections in Section Editor & Library to assemble this printable Portfolio.
                            </div>
                        ) : (
                            visiblePortfolioSections.map((sec, idx) => (
                                <section key={sec.id} className='space-y-2 border-t border-[#E2E8F0] pt-4'>
                                    <div className='flex items-center justify-between'>
                                        <h4 className='font-display text-sm font-bold text-[#0F172A]'>
                                            {idx + 1}. {sec.title}
                                        </h4>
                                        <span className='text-[10px] font-mono text-[#64748B] uppercase'>v{sec.version}</span>
                                    </div>
                                    <SafeRichText content={sec.content} />
                                </section>
                            ))
                        )}
                    </div>
                </div>
            )}
        </div>
    )
}

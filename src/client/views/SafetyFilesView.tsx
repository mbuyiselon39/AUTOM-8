import { useCallback, useEffect, useState } from 'react'
import {
    AlertTriangle,
    CheckCircle2,
    Download,
    FilePlus2,
    HardHat,
    Library,
    Plus,
    Printer,
    Save,
    ShieldCheck,
    Sparkles,
    Trash2
} from 'lucide-react'
import type { ActiveRoute } from '../components/AppShell'
import { apiDownloadFile, apiRequest } from '../lib/api'
import type { SafetyAppointmentItem, SafetyFileRecord, SafetyFileSectionItem, SafetyHazardItem } from '../types'

interface Props {
    tenderId?: number
    onNavigate?: (route: ActiveRoute) => void
    onTitleLoaded?: (title: string) => void
}

function expiryBadge(dateStr: string): { label: string; cls: string } {
    if (!dateStr) return { label: 'No Expiry', cls: 'bg-slate-100 text-slate-600 border-slate-200' }
    const ts = Date.parse(dateStr)
    if (Number.isNaN(ts)) return { label: 'Check Date', cls: 'bg-slate-100 text-slate-600 border-slate-200' }
    const diffDays = (ts - Date.now()) / (1000 * 60 * 60 * 24)
    if (diffDays < 0) return { label: 'Expired', cls: 'bg-red-50 text-red-700 border-red-200' }
    if (diffDays <= 30) return { label: 'Expiring Soon', cls: 'bg-amber-50 text-amber-800 border-amber-200' }
    return { label: 'Valid', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' }
}

function hazardRating(likelihood: number, severity: number) {
    const score = likelihood * severity
    if (score >= 15) return { score, label: 'HIGH', cls: 'bg-red-50 text-red-700 border-red-200' }
    if (score >= 8) return { score, label: 'MEDIUM', cls: 'bg-amber-50 text-amber-800 border-amber-200' }
    return { score, label: 'LOW', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' }
}

export function SafetyFilesView({ tenderId, onTitleLoaded }: Props) {
    const [files, setFiles] = useState<SafetyFileRecord[]>([])
    const [activeFile, setActiveFile] = useState<SafetyFileRecord | null>(null)
    const [tab, setTab] = useState<'sections' | 'hazards' | 'appointments' | 'preview'>('sections')
    const [loading, setLoading] = useState(true)
    const [saving, setSaving] = useState(false)
    const [busyAction, setBusyAction] = useState<string | null>(null)
    const [newModalOpen, setNewModalOpen] = useState(false)
    const [newTitle, setNewTitle] = useState('')
    const [newClient, setNewClient] = useState('')
    const [newSite, setNewSite] = useState('')
    const [newScope, setNewScope] = useState('')
    const [notice, setNotice] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)

    const loadAll = useCallback(async () => {
        setLoading(true)
        setError(null)
        try {
            if (tenderId) {
                const [sf, list, detail] = await Promise.all([
                    apiRequest<SafetyFileRecord>(`/api/autom8/safety-files/tender/${tenderId}`),
                    apiRequest<SafetyFileRecord[]>('/api/autom8/safety-files'),
                    apiRequest<{ tender: { title: string } }>(`/api/autom8/tenders/${tenderId}`).catch(() => null)
                ])
                if (detail?.tender?.title) onTitleLoaded?.(detail.tender.title)
                setActiveFile(sf)
                setFiles(list)
            } else {
                const list = await apiRequest<SafetyFileRecord[]>('/api/autom8/safety-files')
                setFiles(list)
                setActiveFile((prev) => (prev ? list.find((f) => f.id === prev.id) || list[0] || null : list[0] || null))
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to load Safety Files.')
        } finally {
            setLoading(false)
        }
    }, [tenderId, onTitleLoaded])

    useEffect(() => {
        void loadAll()
    }, [loadAll])

    const handleCreateFile = async (e: React.FormEvent) => {
        e.preventDefault()
        if (!newTitle.trim()) return
        setBusyAction('create')
        setError(null)
        try {
            const created = await apiRequest<SafetyFileRecord>('/api/autom8/safety-files', {
                method: 'POST',
                body: JSON.stringify({
                    title: newTitle.trim(),
                    clientName: newClient.trim(),
                    siteLocation: newSite.trim(),
                    projectScope: newScope.trim(),
                    tenderId: tenderId || null
                })
            })
            setFiles((prev) => [created, ...prev])
            setActiveFile(created)
            setNewModalOpen(false)
            setNewTitle('')
            setNewClient('')
            setNewSite('')
            setNewScope('')
            setNotice(`Created OHS Safety File "${created.title}".`)
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Could not create safety file.')
        } finally {
            setBusyAction(null)
        }
    }

    const handleSaveActive = async (override?: SafetyFileRecord) => {
        const target = override || activeFile
        if (!target) return
        setSaving(true)
        setError(null)
        try {
            const updated = await apiRequest<SafetyFileRecord>(`/api/autom8/safety-files/${target.id}`, {
                method: 'PUT',
                body: JSON.stringify({
                    title: target.title,
                    clientName: target.clientName || '',
                    siteLocation: target.siteLocation || '',
                    contractorName: target.contractorName || '',
                    projectScope: target.projectScope || '',
                    sections: target.sections,
                    hazards: target.hazards,
                    appointments: target.appointments
                })
            })
            setActiveFile(updated)
            setFiles((prev) => prev.map((f) => (f.id === updated.id ? updated : f)))
            setNotice('Safety File saved.')
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Save failed.')
        } finally {
            setSaving(false)
        }
    }

    const handleAiDraftSection = async (sectionId: string) => {
        if (!activeFile) return
        setBusyAction(sectionId)
        setError(null)
        try {
            // Persist metadata edits before AI draft
            await apiRequest(`/api/autom8/safety-files/${activeFile.id}`, {
                method: 'PUT',
                body: JSON.stringify({
                    clientName: activeFile.clientName || '',
                    siteLocation: activeFile.siteLocation || '',
                    contractorName: activeFile.contractorName || '',
                    projectScope: activeFile.projectScope || ''
                })
            })
            const updated = await apiRequest<SafetyFileRecord>(`/api/autom8/safety-files/${activeFile.id}/sections/${sectionId}/draft`, {
                method: 'POST'
            })
            setActiveFile(updated)
            setFiles((prev) => prev.map((f) => (f.id === updated.id ? updated : f)))
            setNotice('Section drafted from Vault & SA OHS standards — review and confirm before site mobilization.')
        } catch (err) {
            setError(err instanceof Error ? err.message : 'AI section drafting failed.')
        } finally {
            setBusyAction(null)
        }
    }

    const handleImportTemplates = async () => {
        if (!activeFile) return
        setBusyAction('templates')
        setError(null)
        try {
            const updated = await apiRequest<SafetyFileRecord>(`/api/autom8/safety-files/${activeFile.id}/import-templates`, {
                method: 'POST'
            })
            setActiveFile(updated)
            setFiles((prev) => prev.map((f) => (f.id === updated.id ? updated : f)))
            setNotice('Imported standard SA OHS Act 85 of 1993 templates & legal appointment roles.')
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Template import failed.')
        } finally {
            setBusyAction(null)
        }
    }

    const handleSuggestHazards = async () => {
        if (!activeFile) return
        setBusyAction('hazards')
        setError(null)
        try {
            const updated = await apiRequest<SafetyFileRecord>(`/api/autom8/safety-files/${activeFile.id}/suggest-hazards`, {
                method: 'POST'
            })
            setActiveFile(updated)
            setFiles((prev) => prev.map((f) => (f.id === updated.id ? updated : f)))
            setNotice('Added site-relevant HIRA hazards — verify controls and site scoring.')
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Hazard suggestion failed.')
        } finally {
            setBusyAction(null)
        }
    }

    const handleDeleteFile = async (id: number) => {
        setBusyAction(`del-${id}`)
        try {
            await apiRequest(`/api/autom8/safety-files/${id}`, { method: 'DELETE' })
            const nextList = files.filter((f) => f.id !== id)
            setFiles(nextList)
            if (activeFile?.id === id) setActiveFile(nextList[0] || null)
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Delete failed.')
        } finally {
            setBusyAction(null)
        }
    }

    const updateSection = (secId: string, patch: Partial<SafetyFileSectionItem>) => {
        if (!activeFile) return
        setActiveFile({
            ...activeFile,
            sections: (activeFile.sections || []).map((s) => (s.id === secId ? { ...s, ...patch } : s))
        })
    }

    const updateHazard = (hazId: string, patch: Partial<SafetyHazardItem>) => {
        if (!activeFile) return
        setActiveFile({
            ...activeFile,
            hazards: (activeFile.hazards || []).map((h) => (h.id === hazId ? { ...h, ...patch } : h))
        })
    }

    const updateAppointment = (appId: string, patch: Partial<SafetyAppointmentItem>) => {
        if (!activeFile) return
        setActiveFile({
            ...activeFile,
            appointments: (activeFile.appointments || []).map((a) => (a.id === appId ? { ...a, ...patch } : a))
        })
    }

    if (loading) {
        return <div className='p-6 text-sm text-[#64748B]'>Loading OHS Safety File Builder...</div>
    }

    const readySections = (activeFile?.sections || []).filter((s) => s.status === 'ready').length
    const totalSections = activeFile?.sections?.length || 9
    const pct = totalSections > 0 ? Math.round((readySections / totalSections) * 100) : 0

    return (
        <div className='p-6 max-w-[1400px] mx-auto space-y-6'>
            {/* Header & Switcher */}
            <div className='no-print bg-white border border-[#E2E8F0] rounded-lg p-5 flex flex-wrap items-center justify-between gap-4'>
                <div>
                    <h2 className='font-display text-base font-bold text-[#0F172A] flex items-center gap-2'>
                        <HardHat className='w-4 h-4 text-[#0F766E]' />
                        <span>OHS Safety File Builder (OHS Act 85 of 1993 & Construction Regs)</span>
                    </h2>
                    <p className='text-xs text-[#64748B] mt-1'>
                        Compile 9-section site safety files, Likelihood × Severity HIRA risk registers, statutory appointments, and
                        print-ready PDF packs.
                    </p>
                </div>

                <div className='flex flex-wrap items-center gap-2'>
                    {files.length > 0 && (
                        <select
                            aria-label='Select safety file'
                            value={activeFile?.id || ''}
                            onChange={(e) => {
                                const found = files.find((f) => f.id === Number(e.target.value))
                                if (found) setActiveFile(found)
                            }}
                            className='px-3 py-1.5 rounded-md border border-[#CBD5E1] text-xs bg-white max-w-[260px] truncate'
                        >
                            {files.map((f) => (
                                <option key={f.id} value={f.id}>
                                    {f.title}
                                </option>
                            ))}
                        </select>
                    )}

                    <button
                        type='button'
                        onClick={() => setNewModalOpen(true)}
                        className='inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#0F766E] hover:bg-[#0D9488] text-white text-xs font-medium cursor-pointer'
                    >
                        <FilePlus2 className='w-3.5 h-3.5' />
                        <span>New Safety File</span>
                    </button>
                </div>
            </div>

            {notice && (
                <div className='no-print p-3 rounded-md border border-emerald-200 bg-emerald-50 text-xs text-emerald-800 flex items-center justify-between'>
                    <span>{notice}</span>
                    <button type='button' onClick={() => setNotice(null)} className='underline cursor-pointer'>
                        Dismiss
                    </button>
                </div>
            )}
            {error && (
                <div className='no-print p-3 rounded-md border border-red-200 bg-red-50 text-xs text-red-700 flex items-center justify-between'>
                    <span>{error}</span>
                    <button type='button' onClick={() => setError(null)} className='underline cursor-pointer'>
                        Dismiss
                    </button>
                </div>
            )}

            {!activeFile ? (
                <div className='bg-white border border-[#E2E8F0] rounded-lg p-12 text-center space-y-3 max-w-xl mx-auto'>
                    <HardHat className='w-10 h-10 text-[#0F766E] mx-auto' />
                    <h3 className='font-display text-base font-semibold text-[#0F172A]'>No OHS Safety Files Yet</h3>
                    <p className='text-xs text-[#64748B]'>
                        Create your first South African OHS Safety File to manage mandatory 9-section policies, HIRA risk assessments, and
                        Section 16(2) / Construction Regulation appointments.
                    </p>
                    <button
                        type='button'
                        onClick={() => setNewModalOpen(true)}
                        className='inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-[#0F766E] text-white text-xs font-medium cursor-pointer'
                    >
                        <Plus className='w-4 h-4' />
                        <span>Create First Safety File</span>
                    </button>
                </div>
            ) : (
                <>
                    {/* Site Details + Progress + Primary Actions */}
                    <div className='no-print bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4'>
                        <div className='flex flex-wrap items-center justify-between gap-3'>
                            <div className='flex items-center gap-3'>
                                <span className='text-sm font-bold text-[#0F172A] tabular-nums'>
                                    {readySections} / {totalSections} Sections Ready ({pct}%)
                                </span>
                                <div className='w-36 h-2 bg-[#E2E8F0] rounded overflow-hidden'>
                                    <div className='h-full bg-[#0F766E] transition-all' style={{ width: `${pct}%` }} />
                                </div>
                            </div>

                            <div className='flex flex-wrap items-center gap-2'>
                                <button
                                    type='button'
                                    disabled={busyAction === 'templates'}
                                    onClick={() => void handleImportTemplates()}
                                    className='inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[#CBD5E1] text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] cursor-pointer'
                                >
                                    <Library className='w-3.5 h-3.5 text-[#0F766E]' />
                                    <span>{busyAction === 'templates' ? 'Importing...' : 'Import Expert Templates'}</span>
                                </button>
                                <button
                                    type='button'
                                    disabled={saving}
                                    onClick={() => void handleSaveActive()}
                                    className='inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-[#0F766E] hover:bg-[#0D9488] text-white text-xs font-medium cursor-pointer'
                                >
                                    <Save className='w-3.5 h-3.5' />
                                    <span>{saving ? 'Saving...' : 'Save Safety File'}</span>
                                </button>
                                <button
                                    type='button'
                                    onClick={() =>
                                        void apiDownloadFile(
                                            `/api/autom8/safety-files/${activeFile.id}/pdf`,
                                            `${activeFile.title.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`
                                        )
                                    }
                                    className='inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#0F172A] text-white text-xs font-medium cursor-pointer'
                                >
                                    <Download className='w-3.5 h-3.5' />
                                    <span>Download PDF</span>
                                </button>
                                {!tenderId && (
                                    <button
                                        type='button'
                                        onClick={() => void handleDeleteFile(activeFile.id)}
                                        aria-label='Delete safety file'
                                        className='p-1.5 rounded border border-[#E2E8F0] text-[#94A3B8] hover:text-red-700 cursor-pointer'
                                    >
                                        <Trash2 className='w-3.5 h-3.5' />
                                    </button>
                                )}
                            </div>
                        </div>

                        <div className='grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3'>
                            <div>
                                <label htmlFor='sf-contractor' className='block text-[11px] font-medium text-[#475569] mb-1'>
                                    Contractor Legal Name
                                </label>
                                <input
                                    id='sf-contractor'
                                    type='text'
                                    value={activeFile.contractorName || ''}
                                    onChange={(e) => setActiveFile({ ...activeFile, contractorName: e.target.value })}
                                    className='w-full px-2.5 py-1.5 rounded border border-[#E2E8F0] text-xs'
                                />
                            </div>
                            <div>
                                <label htmlFor='sf-client' className='block text-[11px] font-medium text-[#475569] mb-1'>
                                    Client / Principal
                                </label>
                                <input
                                    id='sf-client'
                                    type='text'
                                    value={activeFile.clientName || ''}
                                    onChange={(e) => setActiveFile({ ...activeFile, clientName: e.target.value })}
                                    className='w-full px-2.5 py-1.5 rounded border border-[#E2E8F0] text-xs'
                                />
                            </div>
                            <div>
                                <label htmlFor='sf-site' className='block text-[11px] font-medium text-[#475569] mb-1'>
                                    Site Location / Precinct
                                </label>
                                <input
                                    id='sf-site'
                                    type='text'
                                    value={activeFile.siteLocation || ''}
                                    onChange={(e) => setActiveFile({ ...activeFile, siteLocation: e.target.value })}
                                    placeholder='e.g. Pretoria CBD Municipal Depot'
                                    className='w-full px-2.5 py-1.5 rounded border border-[#E2E8F0] text-xs'
                                />
                            </div>
                            <div>
                                <label htmlFor='sf-scope' className='block text-[11px] font-medium text-[#475569] mb-1'>
                                    Project Scope Summary
                                </label>
                                <input
                                    id='sf-scope'
                                    type='text'
                                    value={activeFile.projectScope || ''}
                                    onChange={(e) => setActiveFile({ ...activeFile, projectScope: e.target.value })}
                                    className='w-full px-2.5 py-1.5 rounded border border-[#E2E8F0] text-xs'
                                />
                            </div>
                        </div>
                    </div>

                    {/* Sub-tabs */}
                    <div className='no-print border-b border-[#E2E8F0] flex flex-wrap items-center gap-6'>
                        {(
                            [
                                { id: 'sections', label: `Sections (${activeFile.sections.length})` },
                                { id: 'hazards', label: `Risk Register / HIRA (${activeFile.hazards.length})` },
                                { id: 'appointments', label: `Legal Appointments (${activeFile.appointments.length})` },
                                { id: 'preview', label: 'Printable OHS File Preview' }
                            ] as const
                        ).map((t) => (
                            <button
                                key={t.id}
                                type='button'
                                onClick={() => setTab(t.id)}
                                className={`pb-2.5 text-sm font-medium border-b-2 transition-colors cursor-pointer ${
                                    tab === t.id
                                        ? 'border-[#0F766E] text-[#0F766E]'
                                        : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
                                }`}
                            >
                                {t.label}
                            </button>
                        ))}
                    </div>

                    {/* TAB 1: 9 Standard SA OHS Sections */}
                    {tab === 'sections' && (
                        <div className='space-y-4'>
                            {activeFile.sections.map((sec) => (
                                <div key={sec.id} className='bg-white border border-[#E2E8F0] rounded-lg p-4 space-y-3'>
                                    <div className='flex flex-wrap items-center justify-between gap-2'>
                                        <div className='flex flex-wrap items-center gap-2'>
                                            <span className='font-mono-code text-xs font-bold px-2 py-0.5 rounded bg-[#F1F5F9] text-[#0F172A] border border-[#E2E8F0]'>
                                                {sec.code}
                                            </span>
                                            <h3 className='text-sm font-semibold text-[#0F172A]'>{sec.title}</h3>
                                            <span
                                                className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${
                                                    sec.mode === 'ai'
                                                        ? 'bg-teal-50 text-[#0F766E] border-teal-200'
                                                        : 'bg-amber-50 text-amber-800 border-amber-200'
                                                }`}
                                            >
                                                {sec.mode === 'ai' ? 'AI can draft' : 'Needs you (Upload / Sign-off)'}
                                            </span>
                                        </div>

                                        <div className='flex items-center gap-2'>
                                            <select
                                                aria-label={`Status for ${sec.title}`}
                                                value={sec.status}
                                                onChange={(e) =>
                                                    updateSection(sec.id, {
                                                        status: e.target.value as SafetyFileSectionItem['status']
                                                    })
                                                }
                                                className='px-2.5 py-1 rounded border border-[#CBD5E1] text-xs bg-white'
                                            >
                                                <option value='pending'>Pending</option>
                                                <option value='needs_review'>Needs Review</option>
                                                <option value='ready'>Ready / Verified</option>
                                            </select>

                                            {sec.mode === 'ai' && (
                                                <button
                                                    type='button'
                                                    disabled={busyAction === sec.id}
                                                    onClick={() => void handleAiDraftSection(sec.id)}
                                                    className='inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] text-xs font-medium text-[#0F766E] cursor-pointer'
                                                >
                                                    <Sparkles className='w-3.5 h-3.5' />
                                                    <span>{busyAction === sec.id ? 'Drafting...' : 'Draft with AI'}</span>
                                                </button>
                                            )}
                                        </div>
                                    </div>

                                    <textarea
                                        rows={4}
                                        value={sec.content}
                                        onChange={(e) => updateSection(sec.id, { content: e.target.value })}
                                        placeholder={
                                            sec.mode === 'ai'
                                                ? 'Click Draft with AI or enter site-specific OHS policy / procedure...'
                                                : 'Record certificate reference, storage verification note, or attach signed copy in Knowledge Vault...'
                                        }
                                        className='w-full px-3 py-2 rounded-md border border-[#E2E8F0] text-xs leading-relaxed bg-[#F8FAFC]'
                                    />
                                    {sec.sourceNote && <div className='text-[11px] text-[#64748B]'>{sec.sourceNote}</div>}
                                </div>
                            ))}
                        </div>
                    )}

                    {/* TAB 2: HIRA Risk Register */}
                    {tab === 'hazards' && (
                        <div className='bg-white border border-[#E2E8F0] rounded-lg overflow-hidden'>
                            <div className='px-4 py-3 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3'>
                                <div>
                                    <h3 className='font-display text-sm font-semibold text-[#0F172A]'>
                                        Baseline HIRA Risk Register (Likelihood 1–5 × Severity 1–5)
                                    </h3>
                                    <p className='text-xs text-[#64748B]'>
                                        Risk score 1–6 = Low · 8–12 = Medium · 15–25 = High (Permit-to-Work required).
                                    </p>
                                </div>
                                <div className='flex items-center gap-2'>
                                    <button
                                        type='button'
                                        disabled={busyAction === 'hazards'}
                                        onClick={() => void handleSuggestHazards()}
                                        className='inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-[#CBD5E1] text-xs font-medium text-[#0F766E] hover:bg-[#F8FAFC] cursor-pointer'
                                    >
                                        <Sparkles className='w-3.5 h-3.5' />
                                        <span>{busyAction === 'hazards' ? 'Suggesting...' : 'AI Suggest Hazards'}</span>
                                    </button>
                                    <button
                                        type='button'
                                        onClick={() =>
                                            setActiveFile({
                                                ...activeFile,
                                                hazards: [
                                                    ...(activeFile.hazards || []),
                                                    {
                                                        id: `haz-${Date.now()}`,
                                                        activity: '',
                                                        hazard: '',
                                                        likelihood: 3,
                                                        severity: 3,
                                                        control: ''
                                                    }
                                                ]
                                            })
                                        }
                                        className='inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#0F766E] text-white text-xs font-medium cursor-pointer'
                                    >
                                        <Plus className='w-3.5 h-3.5' />
                                        <span>Add Hazard</span>
                                    </button>
                                </div>
                            </div>

                            {activeFile.hazards.length === 0 ? (
                                <div className='p-8 text-center text-xs text-[#64748B]'>
                                    No HIRA hazards added yet. Click &ldquo;AI Suggest Hazards&rdquo; or &ldquo;Add Hazard&rdquo;.
                                </div>
                            ) : (
                                <div className='overflow-x-auto'>
                                    <table className='w-full text-left border-collapse text-xs'>
                                        <thead>
                                            <tr className='bg-[#F8FAFC] border-b border-[#E2E8F0] text-[#475569]'>
                                                <th className='px-3 py-2 font-semibold'>Task / Activity</th>
                                                <th className='px-3 py-2 font-semibold'>Identified Hazard</th>
                                                <th className='px-3 py-2 font-semibold w-16'>L (1–5)</th>
                                                <th className='px-3 py-2 font-semibold w-16'>S (1–5)</th>
                                                <th className='px-3 py-2 font-semibold w-28'>Rating</th>
                                                <th className='px-3 py-2 font-semibold'>Control Measures</th>
                                                <th className='px-3 py-2 w-10'></th>
                                            </tr>
                                        </thead>
                                        <tbody className='divide-y divide-[#E2E8F0]'>
                                            {activeFile.hazards.map((h) => {
                                                const rating = hazardRating(h.likelihood, h.severity)
                                                return (
                                                    <tr key={h.id}>
                                                        <td className='p-2'>
                                                            <input
                                                                type='text'
                                                                value={h.activity}
                                                                onChange={(e) => updateHazard(h.id, { activity: e.target.value })}
                                                                className='w-full px-2 py-1 rounded border border-[#CBD5E1] text-xs'
                                                            />
                                                        </td>
                                                        <td className='p-2'>
                                                            <input
                                                                type='text'
                                                                value={h.hazard}
                                                                onChange={(e) => updateHazard(h.id, { hazard: e.target.value })}
                                                                className='w-full px-2 py-1 rounded border border-[#CBD5E1] text-xs'
                                                            />
                                                        </td>
                                                        <td className='p-2'>
                                                            <input
                                                                type='number'
                                                                min={1}
                                                                max={5}
                                                                value={h.likelihood}
                                                                onChange={(e) => updateHazard(h.id, { likelihood: Number(e.target.value) })}
                                                                className='w-14 px-2 py-1 rounded border border-[#CBD5E1] text-xs tabular-nums'
                                                            />
                                                        </td>
                                                        <td className='p-2'>
                                                            <input
                                                                type='number'
                                                                min={1}
                                                                max={5}
                                                                value={h.severity}
                                                                onChange={(e) => updateHazard(h.id, { severity: Number(e.target.value) })}
                                                                className='w-14 px-2 py-1 rounded border border-[#CBD5E1] text-xs tabular-nums'
                                                            />
                                                        </td>
                                                        <td className='p-2'>
                                                            <span
                                                                className={`inline-block px-2 py-0.5 rounded border text-[11px] font-semibold tabular-nums ${rating.cls}`}
                                                            >
                                                                {rating.label} ({rating.score})
                                                            </span>
                                                        </td>
                                                        <td className='p-2'>
                                                            <input
                                                                type='text'
                                                                value={h.control}
                                                                onChange={(e) => updateHazard(h.id, { control: e.target.value })}
                                                                className='w-full px-2 py-1 rounded border border-[#CBD5E1] text-xs'
                                                            />
                                                        </td>
                                                        <td className='p-2 text-right'>
                                                            <button
                                                                type='button'
                                                                aria-label='Remove hazard'
                                                                onClick={() =>
                                                                    setActiveFile({
                                                                        ...activeFile,
                                                                        hazards: activeFile.hazards.filter((x) => x.id !== h.id)
                                                                    })
                                                                }
                                                                className='text-[#94A3B8] hover:text-red-700 cursor-pointer'
                                                            >
                                                                <Trash2 className='w-3.5 h-3.5' />
                                                            </button>
                                                        </td>
                                                    </tr>
                                                )
                                            })}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                        </div>
                    )}

                    {/* TAB 3: Legal Appointments */}
                    {tab === 'appointments' && (
                        <div className='bg-white border border-[#E2E8F0] rounded-lg overflow-hidden'>
                            <div className='px-4 py-3 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3'>
                                <div>
                                    <h3 className='font-display text-sm font-semibold text-[#0F172A]'>
                                        Statutory Legal Appointments & Competency Expiry Guard
                                    </h3>
                                    <p className='text-xs text-[#64748B]'>
                                        Flags expired or expiring First Aid, Working at Heights, SACPCMP, and Section 16(2) letters.
                                    </p>
                                </div>
                                <button
                                    type='button'
                                    onClick={() =>
                                        setActiveFile({
                                            ...activeFile,
                                            appointments: [
                                                ...(activeFile.appointments || []),
                                                {
                                                    id: `app-${Date.now()}`,
                                                    role: '',
                                                    regulation: 'OHS Act',
                                                    personName: '',
                                                    idOrRegNumber: '',
                                                    expiryDate: ''
                                                }
                                            ]
                                        })
                                    }
                                    className='inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#0F766E] text-white text-xs font-medium cursor-pointer'
                                >
                                    <Plus className='w-3.5 h-3.5' />
                                    <span>Add Appointment</span>
                                </button>
                            </div>

                            {activeFile.appointments.length === 0 ? (
                                <div className='p-8 text-center text-xs text-[#64748B]'>
                                    No statutory appointments logged yet. Use &ldquo;Import Expert Templates&rdquo; above or click
                                    &ldquo;Add Appointment&rdquo;.
                                </div>
                            ) : (
                                <div className='overflow-x-auto'>
                                    <table className='w-full text-left border-collapse text-xs'>
                                        <thead>
                                            <tr className='bg-[#F8FAFC] border-b border-[#E2E8F0] text-[#475569]'>
                                                <th className='px-3 py-2 font-semibold'>Role</th>
                                                <th className='px-3 py-2 font-semibold'>Regulation</th>
                                                <th className='px-3 py-2 font-semibold'>Appointed Person</th>
                                                <th className='px-3 py-2 font-semibold'>ID / Reg No.</th>
                                                <th className='px-3 py-2 font-semibold'>Expiry Date</th>
                                                <th className='px-3 py-2 font-semibold'>Status</th>
                                                <th className='px-3 py-2 w-10'></th>
                                            </tr>
                                        </thead>
                                        <tbody className='divide-y divide-[#E2E8F0]'>
                                            {activeFile.appointments.map((app) => {
                                                const st = expiryBadge(app.expiryDate)
                                                return (
                                                    <tr key={app.id}>
                                                        <td className='p-2'>
                                                            <input
                                                                type='text'
                                                                value={app.role}
                                                                onChange={(e) => updateAppointment(app.id, { role: e.target.value })}
                                                                className='w-full px-2 py-1 rounded border border-[#CBD5E1] text-xs'
                                                            />
                                                        </td>
                                                        <td className='p-2'>
                                                            <input
                                                                type='text'
                                                                value={app.regulation}
                                                                onChange={(e) => updateAppointment(app.id, { regulation: e.target.value })}
                                                                className='w-full px-2 py-1 rounded border border-[#CBD5E1] text-xs'
                                                            />
                                                        </td>
                                                        <td className='p-2'>
                                                            <input
                                                                type='text'
                                                                value={app.personName}
                                                                onChange={(e) => updateAppointment(app.id, { personName: e.target.value })}
                                                                placeholder='Full Legal Name'
                                                                className='w-full px-2 py-1 rounded border border-[#CBD5E1] text-xs'
                                                            />
                                                        </td>
                                                        <td className='p-2'>
                                                            <input
                                                                type='text'
                                                                value={app.idOrRegNumber}
                                                                onChange={(e) =>
                                                                    updateAppointment(app.id, { idOrRegNumber: e.target.value })
                                                                }
                                                                placeholder='ID / SACPCMP'
                                                                className='w-full px-2 py-1 rounded border border-[#CBD5E1] text-xs font-mono'
                                                            />
                                                        </td>
                                                        <td className='p-2'>
                                                            <input
                                                                type='date'
                                                                value={app.expiryDate}
                                                                onChange={(e) => updateAppointment(app.id, { expiryDate: e.target.value })}
                                                                className='px-2 py-1 rounded border border-[#CBD5E1] text-xs'
                                                            />
                                                        </td>
                                                        <td className='p-2'>
                                                            <span
                                                                className={`inline-block px-2 py-0.5 rounded border text-[11px] font-medium ${st.cls}`}
                                                            >
                                                                {st.label}
                                                            </span>
                                                        </td>
                                                        <td className='p-2 text-right'>
                                                            <button
                                                                type='button'
                                                                aria-label='Remove appointment'
                                                                onClick={() =>
                                                                    setActiveFile({
                                                                        ...activeFile,
                                                                        appointments: activeFile.appointments.filter((x) => x.id !== app.id)
                                                                    })
                                                                }
                                                                className='text-[#94A3B8] hover:text-red-700 cursor-pointer'
                                                            >
                                                                <Trash2 className='w-3.5 h-3.5' />
                                                            </button>
                                                        </td>
                                                    </tr>
                                                )
                                            })}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                        </div>
                    )}

                    {/* TAB 4: Print-Ready A4 OHS Safety File Preview */}
                    {tab === 'preview' && (
                        <div className='space-y-4'>
                            <div className='no-print flex items-center justify-between bg-white border border-[#E2E8F0] rounded-lg px-4 py-3'>
                                <span className='text-xs text-[#475569]'>
                                    A4 Printable OHS Safety File Dossier — clean layout hides navigation chrome automatically when printing.
                                </span>
                                <button
                                    type='button'
                                    onClick={() => window.print()}
                                    className='inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-[#0F766E] text-white text-xs font-medium cursor-pointer'
                                >
                                    <Printer className='w-3.5 h-3.5' />
                                    <span>Print / Save as PDF</span>
                                </button>
                            </div>

                            <div className='paper-sheet max-w-4xl mx-auto p-10 space-y-6'>
                                <div className='border-b-2 border-[#0F172A] pb-4'>
                                    <div className='text-xs font-semibold uppercase tracking-wider text-[#0F766E]'>
                                        OCCUPATIONAL HEALTH & SAFETY ACT 85 OF 1993 — SITE SAFETY FILE
                                    </div>
                                    <h1 className='font-display text-2xl font-bold text-[#0F172A] mt-1'>{activeFile.title}</h1>
                                    <div className='grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4 text-xs'>
                                        <div>
                                            <span className='text-[#64748B] block'>Contractor</span>
                                            <strong>{activeFile.contractorName || '[Pending]'}</strong>
                                        </div>
                                        <div>
                                            <span className='text-[#64748B] block'>Client / Principal</span>
                                            <strong>{activeFile.clientName || '[Pending]'}</strong>
                                        </div>
                                        <div>
                                            <span className='text-[#64748B] block'>Site Location</span>
                                            <strong>{activeFile.siteLocation || '[Pending]'}</strong>
                                        </div>
                                        <div>
                                            <span className='text-[#64748B] block'>Readiness</span>
                                            <strong className='tabular-nums'>
                                                {readySections}/{totalSections} Sections Ready
                                            </strong>
                                        </div>
                                    </div>
                                </div>

                                <div className='space-y-5'>
                                    {activeFile.sections.map((sec) => (
                                        <section key={sec.id} className='border-b border-[#E2E8F0] pb-4 last:border-b-0'>
                                            <div className='flex items-center justify-between gap-2 mb-1.5'>
                                                <h2 className='font-display text-sm font-bold text-[#0F172A]'>
                                                    {sec.code} · {sec.title}
                                                </h2>
                                                <span className='text-[11px] font-medium text-[#475569] uppercase'>
                                                    {sec.status.replace('_', ' ')}
                                                </span>
                                            </div>
                                            <p className='text-xs text-[#334155] whitespace-pre-wrap leading-relaxed'>
                                                {sec.content?.trim() || '[Pending document upload or wet signature]'}
                                            </p>
                                        </section>
                                    ))}
                                </div>

                                {activeFile.hazards.length > 0 && (
                                    <div className='pt-4 border-t border-[#E2E8F0] space-y-2'>
                                        <h2 className='font-display text-sm font-bold text-[#0F172A] flex items-center gap-1.5'>
                                            <AlertTriangle className='w-4 h-4 text-[#B45309]' />
                                            <span>Baseline HIRA Risk Register</span>
                                        </h2>
                                        <table className='w-full text-left border-collapse text-xs border border-[#E2E8F0]'>
                                            <thead>
                                                <tr className='bg-[#F8FAFC] border-b border-[#E2E8F0]'>
                                                    <th className='p-2'>Activity</th>
                                                    <th className='p-2'>Hazard</th>
                                                    <th className='p-2'>Risk Score</th>
                                                    <th className='p-2'>Controls</th>
                                                </tr>
                                            </thead>
                                            <tbody className='divide-y divide-[#E2E8F0]'>
                                                {activeFile.hazards.map((h) => {
                                                    const r = hazardRating(h.likelihood, h.severity)
                                                    return (
                                                        <tr key={h.id}>
                                                            <td className='p-2 font-medium'>{h.activity}</td>
                                                            <td className='p-2'>{h.hazard}</td>
                                                            <td className='p-2 font-semibold tabular-nums'>
                                                                {r.label} ({r.score})
                                                            </td>
                                                            <td className='p-2'>{h.control}</td>
                                                        </tr>
                                                    )
                                                })}
                                            </tbody>
                                        </table>
                                    </div>
                                )}

                                {activeFile.appointments.length > 0 && (
                                    <div className='pt-4 border-t border-[#E2E8F0] space-y-2'>
                                        <h2 className='font-display text-sm font-bold text-[#0F172A] flex items-center gap-1.5'>
                                            <ShieldCheck className='w-4 h-4 text-[#0F766E]' />
                                            <span>Statutory Legal Appointments</span>
                                        </h2>
                                        <table className='w-full text-left border-collapse text-xs border border-[#E2E8F0]'>
                                            <thead>
                                                <tr className='bg-[#F8FAFC] border-b border-[#E2E8F0]'>
                                                    <th className='p-2'>Role</th>
                                                    <th className='p-2'>Regulation</th>
                                                    <th className='p-2'>Appointee</th>
                                                    <th className='p-2'>ID / Reg No.</th>
                                                    <th className='p-2'>Expiry</th>
                                                </tr>
                                            </thead>
                                            <tbody className='divide-y divide-[#E2E8F0]'>
                                                {activeFile.appointments.map((a) => (
                                                    <tr key={a.id}>
                                                        <td className='p-2 font-medium'>{a.role}</td>
                                                        <td className='p-2'>{a.regulation}</td>
                                                        <td className='p-2'>{a.personName || '[Unassigned]'}</td>
                                                        <td className='p-2 font-mono'>{a.idOrRegNumber || '—'}</td>
                                                        <td className='p-2 tabular-nums'>{a.expiryDate || 'None'}</td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                )}

                                <div className='pt-6 border-t border-[#CBD5E1] grid grid-cols-3 gap-6 text-xs text-[#475569]'>
                                    <div>
                                        <div className='border-b border-[#94A3B8] h-8 mb-1' />
                                        <div>Section 16(1) CEO / Employer Signature</div>
                                    </div>
                                    <div>
                                        <div className='border-b border-[#94A3B8] h-8 mb-1' />
                                        <div>SACPCMP Health & Safety Officer</div>
                                    </div>
                                    <div>
                                        <div className='border-b border-[#94A3B8] h-8 mb-1' />
                                        <div>Date Compiled</div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}
                </>
            )}

            {/* Create Safety File Modal */}
            {newModalOpen && (
                <div className='fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4'>
                    <form
                        onSubmit={(e) => void handleCreateFile(e)}
                        className='bg-white rounded-lg border border-[#E2E8F0] w-full max-w-lg p-5 space-y-4'
                    >
                        <div className='flex items-center justify-between'>
                            <h3 className='font-display text-base font-semibold text-[#0F172A] flex items-center gap-2'>
                                <CheckCircle2 className='w-4 h-4 text-[#0F766E]' />
                                <span>New SA OHS Safety File</span>
                            </h3>
                            <button type='button' onClick={() => setNewModalOpen(false)} className='text-xs text-[#64748B] cursor-pointer'>
                                Close
                            </button>
                        </div>

                        <div className='space-y-3'>
                            <div>
                                <label htmlFor='sf-new-title' className='block text-xs font-medium text-[#334155] mb-1'>
                                    Safety File / Project Title *
                                </label>
                                <input
                                    id='sf-new-title'
                                    required
                                    type='text'
                                    value={newTitle}
                                    onChange={(e) => setNewTitle(e.target.value)}
                                    placeholder='e.g. Gauteng Precinct HVAC Maintenance OHS File'
                                    className='w-full px-3 py-1.5 rounded border border-[#CBD5E1] text-sm'
                                />
                            </div>
                            <div className='grid grid-cols-2 gap-3'>
                                <div>
                                    <label htmlFor='sf-new-client' className='block text-xs font-medium text-[#334155] mb-1'>
                                        Client / Employer
                                    </label>
                                    <input
                                        id='sf-new-client'
                                        type='text'
                                        value={newClient}
                                        onChange={(e) => setNewClient(e.target.value)}
                                        placeholder='e.g. DPWI / Eskom'
                                        className='w-full px-3 py-1.5 rounded border border-[#CBD5E1] text-xs'
                                    />
                                </div>
                                <div>
                                    <label htmlFor='sf-new-site' className='block text-xs font-medium text-[#334155] mb-1'>
                                        Site Location
                                    </label>
                                    <input
                                        id='sf-new-site'
                                        type='text'
                                        value={newSite}
                                        onChange={(e) => setNewSite(e.target.value)}
                                        placeholder='e.g. Johannesburg Metro'
                                        className='w-full px-3 py-1.5 rounded border border-[#CBD5E1] text-xs'
                                    />
                                </div>
                            </div>
                            <div>
                                <label htmlFor='sf-new-scope' className='block text-xs font-medium text-[#334155] mb-1'>
                                    Scope of Works
                                </label>
                                <textarea
                                    id='sf-new-scope'
                                    rows={3}
                                    value={newScope}
                                    onChange={(e) => setNewScope(e.target.value)}
                                    placeholder='Describe electrical, heights, civil, or mechanical site works for HIRA tailoring...'
                                    className='w-full px-3 py-1.5 rounded border border-[#CBD5E1] text-xs'
                                />
                            </div>
                        </div>

                        <div className='flex items-center justify-end gap-2 pt-2 border-t border-[#E2E8F0]'>
                            <button
                                type='button'
                                onClick={() => setNewModalOpen(false)}
                                className='px-3.5 py-1.5 rounded border border-[#E2E8F0] text-xs cursor-pointer'
                            >
                                Cancel
                            </button>
                            <button
                                type='submit'
                                disabled={busyAction === 'create'}
                                className='px-4 py-1.5 rounded bg-[#0F766E] text-white text-xs font-medium cursor-pointer'
                            >
                                {busyAction === 'create' ? 'Creating...' : 'Create Safety File'}
                            </button>
                        </div>
                    </form>
                </div>
            )}
        </div>
    )
}

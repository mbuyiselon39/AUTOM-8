import { useCallback, useEffect, useState } from 'react'
import { CheckCircle2, Download, FilePlus2, Plus, RefreshCw, Save, ShieldAlert, Sparkles, Trash2 } from 'lucide-react'
import { apiDownloadFile, apiRequest, apiUploadWithProgress } from '../lib/api'
import type {
    AuthorisedSignatory,
    CertificationRecord,
    CompanyProfile,
    ComplianceTaskRecord,
    DirectorRecord,
    MasterDataConflictItem,
    ProjectReference,
    TeamMemberRecord,
    VaultCoverage,
    VaultDocument
} from '../types'

const DOC_CATEGORIES = [
    { key: 'registration', label: 'CIPC Company Registration' },
    { key: 'tax', label: 'SARS Tax Clearance / PIN' },
    { key: 'csd', label: 'CSD Registration Summary' },
    { key: 'bbbee', label: 'B-BBEE Certificate / Sworn Affidavit' },
    { key: 'banking', label: 'Bank Confirmation Letter' },
    { key: 'director_id', label: 'Director ID Documents' },
    { key: 'company_profile', label: 'Company Profile & Capability Statement' },
    { key: 'project_reference', label: 'Past Project References / Completion Certs' },
    { key: 'cv', label: 'Key Personnel CVs' },
    { key: 'certification', label: 'CIDB / Accreditations / Licences' },
    { key: 'insurance', label: 'Insurance / COIDA Letter of Good Standing' },
    { key: 'past_proposal', label: 'Past Proposals & Methodology Samples' },
    { key: 'other', label: 'Other Compliance Documents' }
]

export function VaultView() {
    const [tab, setTab] = useState<'coverage' | 'radar' | 'sync' | 'profile' | 'documents'>('coverage')
    const [profile, setProfile] = useState<CompanyProfile | null>(null)
    const [coverage, setCoverage] = useState<VaultCoverage | null>(null)
    const [documents, setDocuments] = useState<VaultDocument[]>([])
    const [radarTasks, setRadarTasks] = useState<ComplianceTaskRecord[]>([])
    const [syncConflicts, setSyncConflicts] = useState<MasterDataConflictItem[]>([])
    const [loading, setLoading] = useState(true)
    const [savingProfile, setSavingProfile] = useState(false)
    const [notice, setNotice] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)

    // Document upload form state
    const [uploadFile, setUploadFile] = useState<File | null>(null)
    const [docCategory, setDocCategory] = useState('registration')
    const [docTitle, setDocTitle] = useState('')
    const [docNumber, setDocNumber] = useState('')
    const [issueDate, setIssueDate] = useState('')
    const [expiryDate, setExpiryDate] = useState('')
    const [docVerified, setDocVerified] = useState(true)
    const [uploadingDoc, setUploadingDoc] = useState(false)
    const [extractingFromDocs, setExtractingFromDocs] = useState(false)

    const loadVault = useCallback(async () => {
        setLoading(true)
        setError(null)
        try {
            const [prof, cov, docs, radarRes, syncRes] = await Promise.all([
                apiRequest<CompanyProfile>('/api/autom8/vault/profile'),
                apiRequest<VaultCoverage>('/api/autom8/vault/coverage'),
                apiRequest<VaultDocument[]>('/api/autom8/vault/documents'),
                apiRequest<{ tasks: ComplianceTaskRecord[] }>('/api/autom8/vault/radar').catch(() => ({ tasks: [] })),
                apiRequest<{ conflicts: MasterDataConflictItem[] }>('/api/autom8/vault/master-sync').catch(() => ({
                    conflicts: []
                }))
            ])
            setProfile(prof)
            setCoverage(cov)
            setDocuments(docs)
            setRadarTasks(radarRes.tasks || [])
            setSyncConflicts(syncRes.conflicts || [])
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to load Knowledge Vault.')
        } finally {
            setLoading(false)
        }
    }, [])

    useEffect(() => {
        void loadVault()
    }, [loadVault])

    const handleUpdateTaskStatus = async (taskId: number, status: 'open' | 'in_progress' | 'resolved') => {
        try {
            await apiRequest(`/api/autom8/vault/tasks/${taskId}`, {
                method: 'PATCH',
                body: JSON.stringify({ status })
            })
            setRadarTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, status } : t)))
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to update compliance task.')
        }
    }

    const handleSaveProfile = async (e: React.FormEvent) => {
        e.preventDefault()
        if (!profile) return
        setSavingProfile(true)
        setError(null)
        setNotice(null)
        try {
            const updated = await apiRequest<CompanyProfile>('/api/autom8/vault/profile', {
                method: 'PUT',
                body: JSON.stringify({
                    companyName: profile.companyName,
                    tradingName: profile.tradingName || '',
                    registrationNumber: profile.registrationNumber || '',
                    taxPin: profile.taxPin || '',
                    taxComplianceStatus: profile.taxComplianceStatus || 'pending',
                    taxExpiryDate: profile.taxExpiryDate || '',
                    vatNumber: profile.vatNumber || '',
                    csdNumber: profile.csdNumber || '',
                    csdStatus: profile.csdStatus || 'pending',
                    bbbeeLevel: profile.bbbeeLevel || '',
                    bbbeeCertificateNumber: profile.bbbeeCertificateNumber || '',
                    bbbeeExpiryDate: profile.bbbeeExpiryDate || '',
                    cidbGrading: profile.cidbGrading || '',
                    contactEmail: profile.contactEmail || '',
                    contactPhone: profile.contactPhone || '',
                    physicalAddress: profile.physicalAddress || '',
                    postalAddress: profile.postalAddress || '',
                    billingAddress: profile.billingAddress || '',
                    website: profile.website || '',
                    capabilityStatement: profile.capabilityStatement || '',
                    industryClassifications: profile.industryClassifications || [],
                    geographicCoverage: profile.geographicCoverage || [],
                    bankingDetails: profile.bankingDetails || {},
                    directors: profile.directors || [],
                    authorisedSignatories: profile.authorisedSignatories || [],
                    projectReferences: profile.projectReferences || [],
                    teamMembers: profile.teamMembers || [],
                    certifications: profile.certifications || []
                })
            })
            setProfile(updated)
            const [cov, syncRes] = await Promise.all([
                apiRequest<VaultCoverage>('/api/autom8/vault/coverage'),
                apiRequest<{ conflicts: MasterDataConflictItem[] }>('/api/autom8/vault/master-sync').catch(() => ({
                    conflicts: []
                }))
            ])
            setCoverage(cov)
            setSyncConflicts(syncRes.conflicts || [])
            setNotice(`Company profile saved (v${updated.version}) and indexed into pgvector RAG store.`)
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to save profile.')
        } finally {
            setSavingProfile(false)
        }
    }

    const handleUploadDocument = async (e: React.FormEvent) => {
        e.preventDefault()
        if (!uploadFile) {
            setError('Select a document file to upload.')
            return
        }
        setUploadingDoc(true)
        setError(null)
        setNotice(null)
        try {
            const fd = new FormData()
            fd.append('file', uploadFile)
            fd.append('category', docCategory)
            if (docTitle.trim()) fd.append('title', docTitle.trim())
            if (docNumber.trim()) fd.append('docNumber', docNumber.trim())
            if (issueDate) fd.append('issueDate', issueDate)
            if (expiryDate) fd.append('expiryDate', expiryDate)
            fd.append('verified', String(docVerified))

            const doc = await apiUploadWithProgress<VaultDocument & { autoFilledProfileFields?: string[] }>(
                '/api/autom8/vault/documents',
                fd
            )
            setUploadFile(null)
            setDocTitle('')
            setDocNumber('')
            setIssueDate('')
            setExpiryDate('')
            const autoNote =
                doc.autoFilledProfileFields && doc.autoFilledProfileFields.length > 0
                    ? ` · Auto-populated profile fields: ${doc.autoFilledProfileFields.join(', ')}.`
                    : ''
            setNotice(`Uploaded ${doc.title} (v${doc.version})${doc.vectorized ? ' and indexed into RAG vector vault.' : '.'}${autoNote}`)
            await loadVault()
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Document upload failed.')
        } finally {
            setUploadingDoc(false)
        }
    }

    const handleAutofillFromDocs = async () => {
        setExtractingFromDocs(true)
        setError(null)
        setNotice(null)
        try {
            const res = await apiRequest<{
                processedDocuments: number
                autoFilledProfileFields: string[]
                profile: CompanyProfile
            }>('/api/autom8/vault/autofill-from-docs', {
                method: 'POST',
                body: JSON.stringify({})
            })
            setProfile(res.profile)
            await loadVault()
            if (res.autoFilledProfileFields.length > 0) {
                setNotice(
                    `Scanned ${res.processedDocuments} uploaded Vault document(s) and auto-populated: ${res.autoFilledProfileFields.join(
                        ', '
                    )}.`
                )
            } else {
                setNotice(
                    `Scanned ${res.processedDocuments} uploaded Vault document(s). All detectable profile fields are already populated.`
                )
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to extract profile details from uploaded documents.')
        } finally {
            setExtractingFromDocs(false)
        }
    }

    const toggleVerify = async (doc: VaultDocument) => {
        try {
            await apiRequest(`/api/autom8/vault/documents/${doc.id}`, {
                method: 'PATCH',
                body: JSON.stringify({ verified: !doc.verified })
            })
            await loadVault()
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to update verification.')
        }
    }

    const handleDeleteDoc = async (id: number) => {
        try {
            await apiRequest(`/api/autom8/vault/documents/${id}`, { method: 'DELETE' })
            await loadVault()
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to delete document.')
        }
    }

    const handleRenewDoc = async (doc: VaultDocument) => {
        setError(null)
        setNotice(null)
        try {
            const baseDate = doc.expiryDate ? new Date(doc.expiryDate) : new Date()
            const targetDate = Number.isNaN(baseDate.getTime()) || baseDate < new Date() ? new Date() : baseDate
            targetDate.setFullYear(targetDate.getFullYear() + 1)
            const nextExpiry = targetDate.toISOString().slice(0, 10)
            await apiRequest(`/api/autom8/vault/documents/${doc.id}`, {
                method: 'PATCH',
                body: JSON.stringify({ expiryDate: nextExpiry, verified: true })
            })
            setNotice(`Renewed "${doc.title}" expiry to ${nextExpiry}.`)
            await loadVault()
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to renew document expiry.')
        }
    }

    if (loading && !profile) {
        return <div className='p-8 text-sm text-[#64748B]'>Loading Company Knowledge Vault...</div>
    }

    return (
        <div className='p-6 max-w-[1400px] mx-auto space-y-6'>
            {/* Top Vault KPIs */}
            {coverage && (
                <div className='grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4'>
                    <div className='bg-white border border-[#E2E8F0] rounded-lg p-4'>
                        <div className='text-xs font-medium text-[#64748B]'>Profile Completeness</div>
                        <div className='mt-1 font-display text-2xl font-bold text-[#0F172A] tabular-nums'>
                            {coverage.profileCompletePercent}%
                        </div>
                        <div className='mt-1 text-xs text-[#64748B]'>Structured corporate & tax fields</div>
                    </div>
                    <div className='bg-white border border-[#E2E8F0] rounded-lg p-4'>
                        <div className='text-xs font-medium text-[#64748B]'>Mandatory Doc Coverage</div>
                        <div className='mt-1 font-display text-2xl font-bold text-[#0F766E] tabular-nums'>
                            {coverage.mandatoryCoveragePercent}%
                        </div>
                        <div className='mt-1 text-xs text-[#64748B]'>Missing {coverage.missingMandatory.length} mandatory items</div>
                    </div>
                    <div className='bg-white border border-[#E2E8F0] rounded-lg p-4'>
                        <div className='text-xs font-medium text-[#64748B]'>Active Vault Documents</div>
                        <div className='mt-1 font-display text-2xl font-bold text-[#0F172A] tabular-nums'>{coverage.totalDocuments}</div>
                        <div className='mt-1 text-xs text-[#64748B]'>Versioned & RAG vectorized</div>
                    </div>
                    <div className='bg-white border border-[#E2E8F0] rounded-lg p-4'>
                        <div className='text-xs font-medium text-[#64748B]'>Expiry Alerts</div>
                        <div className='mt-1 font-display text-2xl font-bold text-[#B91C1C] tabular-nums'>
                            {coverage.expiredCount} expired · {coverage.expiringSoonCount} soon
                        </div>
                        <div className='mt-1 text-xs text-[#64748B]'>30-day renewal monitoring</div>
                    </div>
                </div>
            )}

            {/* Feedback banners */}
            {notice && (
                <div className='p-3 rounded-md border border-emerald-200 bg-emerald-50 text-xs text-emerald-800 flex items-center justify-between'>
                    <span>{notice}</span>
                    <button type='button' onClick={() => setNotice(null)} className='underline cursor-pointer'>
                        Dismiss
                    </button>
                </div>
            )}
            {error && (
                <div className='p-3 rounded-md border border-red-200 bg-red-50 text-xs text-red-700 flex items-center justify-between'>
                    <span>{error}</span>
                    <button type='button' onClick={() => setError(null)} className='underline cursor-pointer'>
                        Dismiss
                    </button>
                </div>
            )}

            {/* Tab Switcher */}
            <div className='border-b border-[#E2E8F0] flex flex-wrap items-center gap-6'>
                {(
                    [
                        { id: 'coverage', label: 'Compliance Matrix' },
                        { id: 'radar', label: `Expiry Radar (${radarTasks.filter((t) => t.status !== 'resolved').length})` },
                        { id: 'sync', label: `Master Data Sync (${syncConflicts.length})` },
                        { id: 'profile', label: 'Structured Company Profile' },
                        { id: 'documents', label: `Uploaded Documents (${documents.length})` }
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

            {/* Tab 1B: Compliance Expiry Radar */}
            {tab === 'radar' && (
                <div className='bg-white border border-[#E2E8F0] rounded-lg overflow-hidden'>
                    <div className='px-4 py-3 border-b border-[#E2E8F0] flex items-center justify-between'>
                        <div>
                            <h2 className='font-display text-sm font-semibold text-[#0F172A]'>Compliance Expiry Radar & Renewal Tasks</h2>
                            <p className='text-xs text-[#64748B]'>
                                Monitors 30-day & expired certificates, documents expiring before active tender closing dates, and JV gaps.
                            </p>
                        </div>
                        <span className='text-xs font-semibold text-[#0F766E] tabular-nums'>
                            Health Score: {coverage?.complianceHealthScore ?? 0}%
                        </span>
                    </div>
                    {radarTasks.length === 0 ? (
                        <div className='p-6 text-xs text-[#64748B]'>No active compliance renewal tasks detected.</div>
                    ) : (
                        <div className='divide-y divide-[#E2E8F0]'>
                            {radarTasks.map((task) => (
                                <div key={task.id} className='px-4 py-3 flex flex-wrap items-center justify-between gap-3'>
                                    <div className='space-y-0.5'>
                                        <div className='flex items-center gap-2'>
                                            <span
                                                className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase ${
                                                    task.severity === 'critical'
                                                        ? 'bg-[#FEE2E2] text-[#B91C1C]'
                                                        : 'bg-[#FEF3C7] text-[#B45309]'
                                                }`}
                                            >
                                                {task.severity}
                                            </span>
                                            <span className='text-xs font-semibold text-[#0F172A]'>{task.title}</span>
                                        </div>
                                        {task.evidenceNotes && <p className='text-xs text-[#64748B]'>{task.evidenceNotes}</p>}
                                        {task.expiryDate && (
                                            <div className='text-[11px] font-mono text-[#475569]'>Expiry: {task.expiryDate}</div>
                                        )}
                                    </div>
                                    <div className='flex items-center gap-2'>
                                        <select
                                            aria-label={`Task status for ${task.title}`}
                                            value={task.status}
                                            onChange={(e) =>
                                                void handleUpdateTaskStatus(task.id, e.target.value as 'open' | 'in_progress' | 'resolved')
                                            }
                                            className='px-2.5 py-1 rounded border border-[#CBD5E1] text-xs bg-white'
                                        >
                                            <option value='open'>Open</option>
                                            <option value='in_progress'>In Progress</option>
                                            <option value='resolved'>Resolved</option>
                                        </select>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            )}

            {/* Tab 1C: Master Data Sync */}
            {tab === 'sync' && (
                <div className='bg-white border border-[#E2E8F0] rounded-lg overflow-hidden'>
                    <div className='px-4 py-3 border-b border-[#E2E8F0] flex items-center justify-between'>
                        <div>
                            <h2 className='font-display text-sm font-semibold text-[#0F172A]'>
                                Master Data Sync & Document Conflict Guard
                            </h2>
                            <p className='text-xs text-[#64748B]'>
                                Cross-checks your Structured Company Profile against extracted CIPC, CSD, Tax PIN, and VAT numbers in
                                uploaded documents.
                            </p>
                        </div>
                        <button
                            type='button'
                            onClick={() => void loadVault()}
                            className='px-3 py-1.5 rounded border border-[#CBD5E1] text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] cursor-pointer'
                        >
                            Re-scan Conflicts
                        </button>
                    </div>
                    {syncConflicts.length === 0 ? (
                        <div className='p-6 text-xs text-[#0F766E] font-medium'>
                            Master Data in sync — zero CIPC, CSD, SARS Tax PIN, VAT, or signatory conflicts detected across active Vault
                            documents.
                        </div>
                    ) : (
                        <div className='divide-y divide-[#E2E8F0]'>
                            {syncConflicts.map((c) => (
                                <div key={c.id} className='px-4 py-3 space-y-1'>
                                    <div className='flex items-center gap-2'>
                                        <span
                                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase ${
                                                c.severity === 'high' ? 'bg-[#FEE2E2] text-[#B91C1C]' : 'bg-[#FEF3C7] text-[#B45309]'
                                            }`}
                                        >
                                            {c.severity} conflict
                                        </span>
                                        <span className='text-xs font-semibold text-[#0F172A]'>{c.field}</span>
                                    </div>
                                    <div className='text-xs text-[#334155]'>
                                        Profile value: <strong className='font-mono'>{c.profileValue}</strong> vs Document{' '}
                                        <strong>{c.documentTitle}</strong>:{' '}
                                        <strong className='font-mono text-[#B91C1C]'>{c.documentValue}</strong>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            )}

            {/* Tab 1: Compliance Coverage Matrix */}
            {tab === 'coverage' && coverage && (
                <div className='bg-white border border-[#E2E8F0] rounded-lg overflow-hidden'>
                    <div className='px-4 py-3 border-b border-[#E2E8F0] flex items-center justify-between'>
                        <div>
                            <h2 className='font-display text-sm font-semibold text-[#0F172A]'>Mandatory & Supporting Compliance Matrix</h2>
                            <p className='text-xs text-[#64748B]'>
                                Cross-referenced automatically during every tender compliance & disqualification check.
                            </p>
                        </div>
                        <button
                            type='button'
                            onClick={() => setTab('documents')}
                            className='px-3 py-1.5 rounded-md bg-[#0F766E] text-white text-xs font-medium cursor-pointer'
                        >
                            Upload Missing Document
                        </button>
                    </div>
                    <div className='divide-y divide-[#E2E8F0]'>
                        {coverage.categories.map((cat) => (
                            <div key={cat.key} className='px-4 py-3 flex flex-wrap items-center justify-between gap-3'>
                                <div>
                                    <div className='flex items-center gap-2'>
                                        <span className='text-sm font-medium text-[#0F172A]'>{cat.label}</span>
                                        {cat.mandatory && (
                                            <span className='text-[11px] font-medium px-1.5 py-0.5 rounded bg-slate-100 text-[#475569] border border-[#E2E8F0]'>
                                                Mandatory
                                            </span>
                                        )}
                                    </div>
                                    <div className='text-xs text-[#64748B] mt-0.5 tabular-nums'>
                                        {cat.documentCount} active file(s)
                                        {cat.latestExpiry ? ` · Latest expiry: ${cat.latestExpiry}` : ''}
                                        {cat.verified ? ' · Verified' : cat.documentCount > 0 ? ' · Unverified' : ''}
                                    </div>
                                </div>

                                <div className='flex items-center gap-3'>
                                    <span
                                        className={`px-2 py-0.5 text-[11px] font-medium rounded border ${
                                            cat.status === 'present'
                                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                                : cat.status === 'expiring_soon'
                                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                                : cat.status === 'expired'
                                                ? 'bg-red-50 text-red-700 border-red-200'
                                                : cat.mandatory
                                                ? 'bg-red-50 text-red-700 border-red-200'
                                                : 'bg-slate-100 text-slate-600 border-slate-200'
                                        }`}
                                    >
                                        {cat.status === 'present'
                                            ? 'Present'
                                            : cat.status === 'expiring_soon'
                                            ? 'Expiring Soon'
                                            : cat.status === 'expired'
                                            ? 'Expired'
                                            : 'Missing'}
                                    </span>
                                    <button
                                        type='button'
                                        onClick={() => {
                                            setDocCategory(cat.key)
                                            setTab('documents')
                                        }}
                                        className='text-xs font-medium text-[#0F766E] hover:underline cursor-pointer'
                                    >
                                        {cat.documentCount > 0 ? 'Upload New Version' : 'Upload'}
                                    </button>
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {/* Tab 2: Structured Company Profile */}
            {tab === 'profile' && profile && (
                <form onSubmit={handleSaveProfile} className='space-y-6'>
                    <div className='bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-5'>
                        <div className='flex items-center justify-between border-b border-[#E2E8F0] pb-3'>
                            <div>
                                <h2 className='font-display text-sm font-semibold text-[#0F172A]'>
                                    Corporate Registration, Tax, CSD & B-BBEE
                                </h2>
                                <p className='text-xs text-[#64748B]'>
                                    Profile version <span className='font-mono-code'>v{profile.version}</span> · Used to auto-populate SBD
                                    1, SBD 4, SBD 6.1 and tender bidder schedules.
                                </p>
                            </div>
                            <div className='flex flex-wrap items-center gap-2'>
                                <button
                                    type='button'
                                    disabled={extractingFromDocs || documents.length === 0}
                                    onClick={() => void handleAutofillFromDocs()}
                                    className='inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] disabled:opacity-50 text-[#0F766E] text-xs font-medium cursor-pointer'
                                >
                                    <Sparkles className='w-3.5 h-3.5' />
                                    <span>{extractingFromDocs ? 'Extracting from Docs...' : 'Auto-Fill from Uploaded Docs'}</span>
                                </button>
                                <button
                                    type='submit'
                                    disabled={savingProfile}
                                    className='inline-flex items-center gap-1.5 px-4 py-1.5 rounded-md bg-[#0F766E] hover:bg-[#0D9488] text-white text-xs font-medium cursor-pointer'
                                >
                                    <Save className='w-3.5 h-3.5' />
                                    <span>{savingProfile ? 'Saving & Indexing...' : 'Save Profile'}</span>
                                </button>
                            </div>
                        </div>

                        <div className='grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4'>
                            <div>
                                <label htmlFor='vault-company-name' className='block text-xs font-medium text-[#475569] mb-1'>
                                    Registered Legal Name
                                </label>
                                <input
                                    id='vault-company-name'
                                    type='text'
                                    value={profile.companyName || ''}
                                    onChange={(e) => setProfile({ ...profile, companyName: e.target.value })}
                                    className='w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-md'
                                />
                            </div>
                            <div>
                                <label htmlFor='vault-trading-name' className='block text-xs font-medium text-[#475569] mb-1'>
                                    Trading Name
                                </label>
                                <input
                                    id='vault-trading-name'
                                    type='text'
                                    value={profile.tradingName || ''}
                                    onChange={(e) => setProfile({ ...profile, tradingName: e.target.value })}
                                    className='w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-md'
                                />
                            </div>
                            <div>
                                <label htmlFor='vault-reg-no' className='block text-xs font-medium text-[#475569] mb-1'>
                                    CIPC Registration No.
                                </label>
                                <input
                                    id='vault-reg-no'
                                    type='text'
                                    value={profile.registrationNumber || ''}
                                    onChange={(e) => setProfile({ ...profile, registrationNumber: e.target.value })}
                                    placeholder='e.g. 2019/123456/07'
                                    className='w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-md'
                                />
                            </div>
                            <div>
                                <label htmlFor='vault-tax-pin' className='block text-xs font-medium text-[#475569] mb-1'>
                                    SARS Tax PIN
                                </label>
                                <input
                                    id='vault-tax-pin'
                                    type='text'
                                    value={profile.taxPin || ''}
                                    onChange={(e) => setProfile({ ...profile, taxPin: e.target.value })}
                                    className='w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-md'
                                />
                            </div>
                            <div>
                                <label htmlFor='vault-tax-status' className='block text-xs font-medium text-[#475569] mb-1'>
                                    Tax Compliance Status
                                </label>
                                <select
                                    id='vault-tax-status'
                                    value={profile.taxComplianceStatus || 'pending'}
                                    onChange={(e) => setProfile({ ...profile, taxComplianceStatus: e.target.value })}
                                    className='w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-md bg-white'
                                >
                                    <option value='compliant'>Compliant</option>
                                    <option value='pending'>Pending Verification</option>
                                    <option value='non_compliant'>Non-Compliant</option>
                                </select>
                            </div>
                            <div>
                                <label htmlFor='vault-tax-expiry' className='block text-xs font-medium text-[#475569] mb-1'>
                                    Tax Expiry Date
                                </label>
                                <input
                                    id='vault-tax-expiry'
                                    type='date'
                                    value={profile.taxExpiryDate || ''}
                                    onChange={(e) => setProfile({ ...profile, taxExpiryDate: e.target.value })}
                                    className='w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-md'
                                />
                            </div>
                            <div>
                                <label htmlFor='vault-csd-no' className='block text-xs font-medium text-[#475569] mb-1'>
                                    CSD Supplier Number
                                </label>
                                <input
                                    id='vault-csd-no'
                                    type='text'
                                    value={profile.csdNumber || ''}
                                    onChange={(e) => setProfile({ ...profile, csdNumber: e.target.value })}
                                    placeholder='e.g. MAAA0123456'
                                    className='w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-md'
                                />
                            </div>
                            <div>
                                <label htmlFor='vault-csd-status' className='block text-xs font-medium text-[#475569] mb-1'>
                                    CSD Status
                                </label>
                                <select
                                    id='vault-csd-status'
                                    value={profile.csdStatus || 'pending'}
                                    onChange={(e) => setProfile({ ...profile, csdStatus: e.target.value })}
                                    className='w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-md bg-white'
                                >
                                    <option value='active'>Active & Tax Compliant</option>
                                    <option value='pending'>Pending</option>
                                    <option value='suspended'>Suspended / Non-Compliant</option>
                                </select>
                            </div>
                            <div>
                                <label htmlFor='vault-vat-no' className='block text-xs font-medium text-[#475569] mb-1'>
                                    VAT Number
                                </label>
                                <input
                                    id='vault-vat-no'
                                    type='text'
                                    value={profile.vatNumber || ''}
                                    onChange={(e) => setProfile({ ...profile, vatNumber: e.target.value })}
                                    className='w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-md'
                                />
                            </div>
                            <div>
                                <label htmlFor='vault-bbbee-level' className='block text-xs font-medium text-[#475569] mb-1'>
                                    B-BBEE Level
                                </label>
                                <input
                                    id='vault-bbbee-level'
                                    type='text'
                                    value={profile.bbbeeLevel || ''}
                                    onChange={(e) => setProfile({ ...profile, bbbeeLevel: e.target.value })}
                                    placeholder='e.g. Level 1 Contributor'
                                    className='w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-md'
                                />
                            </div>
                            <div>
                                <label htmlFor='vault-bbbee-cert' className='block text-xs font-medium text-[#475569] mb-1'>
                                    B-BBEE Cert / Affidavit No.
                                </label>
                                <input
                                    id='vault-bbbee-cert'
                                    type='text'
                                    value={profile.bbbeeCertificateNumber || ''}
                                    onChange={(e) => setProfile({ ...profile, bbbeeCertificateNumber: e.target.value })}
                                    className='w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-md'
                                />
                            </div>
                            <div>
                                <label htmlFor='vault-bbbee-expiry' className='block text-xs font-medium text-[#475569] mb-1'>
                                    B-BBEE Expiry Date
                                </label>
                                <input
                                    id='vault-bbbee-expiry'
                                    type='date'
                                    value={profile.bbbeeExpiryDate || ''}
                                    onChange={(e) => setProfile({ ...profile, bbbeeExpiryDate: e.target.value })}
                                    className='w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-md'
                                />
                            </div>
                            <div>
                                <label htmlFor='vault-cidb' className='block text-xs font-medium text-[#475569] mb-1'>
                                    CIDB Grading
                                </label>
                                <input
                                    id='vault-cidb'
                                    type='text'
                                    value={profile.cidbGrading || ''}
                                    onChange={(e) => setProfile({ ...profile, cidbGrading: e.target.value })}
                                    placeholder='e.g. 6CE PE / 5GB'
                                    className='w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-md'
                                />
                            </div>
                            <div>
                                <label htmlFor='vault-email' className='block text-xs font-medium text-[#475569] mb-1'>
                                    Contact Email
                                </label>
                                <input
                                    id='vault-email'
                                    type='email'
                                    value={profile.contactEmail || ''}
                                    onChange={(e) => setProfile({ ...profile, contactEmail: e.target.value })}
                                    className='w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-md'
                                />
                            </div>
                            <div>
                                <label htmlFor='vault-phone' className='block text-xs font-medium text-[#475569] mb-1'>
                                    Contact Phone
                                </label>
                                <input
                                    id='vault-phone'
                                    type='text'
                                    value={profile.contactPhone || ''}
                                    onChange={(e) => setProfile({ ...profile, contactPhone: e.target.value })}
                                    className='w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-md'
                                />
                            </div>
                        </div>

                        <div className='grid grid-cols-1 sm:grid-cols-2 gap-4'>
                            <div>
                                <label htmlFor='vault-physical-address' className='block text-xs font-medium text-[#475569] mb-1'>
                                    Physical Address
                                </label>
                                <textarea
                                    id='vault-physical-address'
                                    rows={2}
                                    value={profile.physicalAddress || ''}
                                    onChange={(e) => setProfile({ ...profile, physicalAddress: e.target.value })}
                                    className='w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-md'
                                />
                            </div>
                            <div>
                                <label htmlFor='vault-postal-address' className='block text-xs font-medium text-[#475569] mb-1'>
                                    Postal Address
                                </label>
                                <textarea
                                    id='vault-postal-address'
                                    rows={2}
                                    value={profile.postalAddress || ''}
                                    onChange={(e) => setProfile({ ...profile, postalAddress: e.target.value })}
                                    className='w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-md'
                                />
                            </div>
                        </div>

                        <div>
                            <label htmlFor='vault-capability' className='block text-xs font-medium text-[#475569] mb-1'>
                                Company Profile & Capability Statement (Indexed into RAG)
                            </label>
                            <textarea
                                id='vault-capability'
                                rows={4}
                                value={profile.capabilityStatement || ''}
                                onChange={(e) => setProfile({ ...profile, capabilityStatement: e.target.value })}
                                placeholder='Describe core competencies, delivery methodology, QA standards, and sector experience...'
                                className='w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-md'
                            />
                        </div>

                        {/* Suite Discovery Matching & Billing / Authorised Signatories */}
                        <div className='grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-3 border-t border-[#E2E8F0]'>
                            <div>
                                <label htmlFor='vault-billing' className='block text-xs font-medium text-[#475569] mb-1'>
                                    Billing Address
                                </label>
                                <input
                                    id='vault-billing'
                                    type='text'
                                    value={profile.billingAddress || ''}
                                    onChange={(e) => setProfile({ ...profile, billingAddress: e.target.value })}
                                    className='w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-md'
                                />
                            </div>
                            <div>
                                <label htmlFor='vault-industries' className='block text-xs font-medium text-[#475569] mb-1'>
                                    Industries (comma-separated for Discovery Fit)
                                </label>
                                <input
                                    id='vault-industries'
                                    type='text'
                                    value={(profile.industryClassifications || []).join(', ')}
                                    onChange={(e) =>
                                        setProfile({
                                            ...profile,
                                            industryClassifications: e.target.value
                                                .split(',')
                                                .map((s) => s.trim())
                                                .filter(Boolean)
                                        })
                                    }
                                    placeholder='ICT & Digital, Construction, SHEQ'
                                    className='w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-md'
                                />
                            </div>
                            <div>
                                <label htmlFor='vault-geo' className='block text-xs font-medium text-[#475569] mb-1'>
                                    Provinces Covered (comma-separated)
                                </label>
                                <input
                                    id='vault-geo'
                                    type='text'
                                    value={(profile.geographicCoverage || []).join(', ')}
                                    onChange={(e) =>
                                        setProfile({
                                            ...profile,
                                            geographicCoverage: e.target.value
                                                .split(',')
                                                .map((s) => s.trim())
                                                .filter(Boolean)
                                        })
                                    }
                                    placeholder='National, Gauteng, Western Cape'
                                    className='w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-md'
                                />
                            </div>
                            <div>
                                <div className='block text-xs font-medium text-[#475569] mb-1'>Account Subscription Plan</div>
                                <div className='px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-md bg-[#F8FAFC] text-[#0F172A] font-medium uppercase'>
                                    {profile.subscriptionTier || 'pro'} Plan
                                    <span className='ml-2 text-[11px] font-normal normal-case text-[#64748B]'>
                                        {profile.subscriptionTier === 'premium' ? '(4+ Unlimited Companies)' : '(Up to 3 Companies)'}
                                    </span>
                                </div>
                            </div>
                        </div>

                        {/* Authorised Signatories */}
                        <div className='pt-3 border-t border-[#E2E8F0] space-y-2'>
                            <div className='flex items-center justify-between'>
                                <h3 className='text-xs font-semibold uppercase tracking-wider text-[#64748B]'>
                                    Authorised Signatories (Board Resolution)
                                </h3>
                                <button
                                    type='button'
                                    onClick={() =>
                                        setProfile({
                                            ...profile,
                                            authorisedSignatories: [
                                                ...(profile.authorisedSignatories || []),
                                                { name: '', title: '', email: '', signingLimit: 'Unlimited' }
                                            ]
                                        })
                                    }
                                    className='inline-flex items-center gap-1 text-xs font-medium text-[#0F766E] hover:underline cursor-pointer'
                                >
                                    <Plus className='w-3.5 h-3.5' /> Add Signatory
                                </button>
                            </div>
                            {(profile.authorisedSignatories || []).map((sig: AuthorisedSignatory, idx: number) => (
                                <div key={idx} className='grid grid-cols-1 sm:grid-cols-4 gap-2'>
                                    <input
                                        aria-label={`Signatory ${idx + 1} name`}
                                        placeholder='Full Name'
                                        value={sig.name}
                                        onChange={(e) => {
                                            const next = [...(profile.authorisedSignatories || [])]
                                            next[idx] = { ...next[idx], name: e.target.value }
                                            setProfile({ ...profile, authorisedSignatories: next })
                                        }}
                                        className='px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-md'
                                    />
                                    <input
                                        aria-label={`Signatory ${idx + 1} title`}
                                        placeholder='Title (e.g. Managing Director)'
                                        value={sig.title || ''}
                                        onChange={(e) => {
                                            const next = [...(profile.authorisedSignatories || [])]
                                            next[idx] = { ...next[idx], title: e.target.value }
                                            setProfile({ ...profile, authorisedSignatories: next })
                                        }}
                                        className='px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-md'
                                    />
                                    <input
                                        aria-label={`Signatory ${idx + 1} email`}
                                        placeholder='Email'
                                        value={sig.email || ''}
                                        onChange={(e) => {
                                            const next = [...(profile.authorisedSignatories || [])]
                                            next[idx] = { ...next[idx], email: e.target.value }
                                            setProfile({ ...profile, authorisedSignatories: next })
                                        }}
                                        className='px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-md'
                                    />
                                    <div className='flex gap-2'>
                                        <input
                                            aria-label={`Signatory ${idx + 1} limit`}
                                            placeholder='Signing Limit'
                                            value={sig.signingLimit || ''}
                                            onChange={(e) => {
                                                const next = [...(profile.authorisedSignatories || [])]
                                                next[idx] = { ...next[idx], signingLimit: e.target.value }
                                                setProfile({ ...profile, authorisedSignatories: next })
                                            }}
                                            className='w-full px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-md'
                                        />
                                        <button
                                            type='button'
                                            aria-label='Remove signatory'
                                            onClick={() => {
                                                const next = (profile.authorisedSignatories || []).filter((_, i) => i !== idx)
                                                setProfile({ ...profile, authorisedSignatories: next })
                                            }}
                                            className='px-2 text-xs text-[#94A3B8] hover:text-red-700 cursor-pointer'
                                        >
                                            ×
                                        </button>
                                    </div>
                                </div>
                            ))}
                        </div>

                        {/* Banking Details */}
                        <div className='pt-3 border-t border-[#E2E8F0]'>
                            <h3 className='text-xs font-semibold uppercase tracking-wider text-[#64748B] mb-3'>Banking Details</h3>
                            <div className='grid grid-cols-1 sm:grid-cols-4 gap-3'>
                                <input
                                    type='text'
                                    placeholder='Bank Name'
                                    value={profile.bankingDetails?.bankName || ''}
                                    onChange={(e) =>
                                        setProfile({
                                            ...profile,
                                            bankingDetails: { ...(profile.bankingDetails || {}), bankName: e.target.value }
                                        })
                                    }
                                    className='px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-md'
                                />
                                <input
                                    type='text'
                                    placeholder='Branch Code'
                                    value={profile.bankingDetails?.branchCode || ''}
                                    onChange={(e) =>
                                        setProfile({
                                            ...profile,
                                            bankingDetails: { ...(profile.bankingDetails || {}), branchCode: e.target.value }
                                        })
                                    }
                                    className='px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-md'
                                />
                                <input
                                    type='text'
                                    placeholder='Account Number'
                                    value={profile.bankingDetails?.accountNumber || ''}
                                    onChange={(e) =>
                                        setProfile({
                                            ...profile,
                                            bankingDetails: { ...(profile.bankingDetails || {}), accountNumber: e.target.value }
                                        })
                                    }
                                    className='px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-md'
                                />
                                <input
                                    type='text'
                                    placeholder='Account Type (e.g. Cheque)'
                                    value={profile.bankingDetails?.accountType || ''}
                                    onChange={(e) =>
                                        setProfile({
                                            ...profile,
                                            bankingDetails: { ...(profile.bankingDetails || {}), accountType: e.target.value }
                                        })
                                    }
                                    className='px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-md'
                                />
                            </div>
                        </div>

                        {/* Directors */}
                        <div className='pt-3 border-t border-[#E2E8F0] space-y-2'>
                            <div className='flex items-center justify-between'>
                                <h3 className='text-xs font-semibold uppercase tracking-wider text-[#64748B]'>
                                    Directors & Shareholders (SBD 4 / SBD 6.1)
                                </h3>
                                <button
                                    type='button'
                                    onClick={() =>
                                        setProfile({
                                            ...profile,
                                            directors: [
                                                ...(profile.directors || []),
                                                { name: '', idNumber: '', role: 'Director', ownershipPercent: 0 }
                                            ]
                                        })
                                    }
                                    className='inline-flex items-center gap-1 text-xs font-medium text-[#0F766E] cursor-pointer'
                                >
                                    <Plus className='w-3.5 h-3.5' /> Add Director
                                </button>
                            </div>
                            {(profile.directors || []).map((dir: DirectorRecord, i: number) => (
                                <div key={i} className='grid grid-cols-1 sm:grid-cols-5 gap-2 items-center'>
                                    <input
                                        type='text'
                                        placeholder='Full Name'
                                        value={dir.name}
                                        onChange={(e) => {
                                            const next = [...(profile.directors || [])]
                                            next[i] = { ...next[i], name: e.target.value }
                                            setProfile({ ...profile, directors: next })
                                        }}
                                        className='px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-md'
                                    />
                                    <input
                                        type='text'
                                        placeholder='ID / Passport Number'
                                        value={dir.idNumber || ''}
                                        onChange={(e) => {
                                            const next = [...(profile.directors || [])]
                                            next[i] = { ...next[i], idNumber: e.target.value }
                                            setProfile({ ...profile, directors: next })
                                        }}
                                        className='px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-md'
                                    />
                                    <input
                                        type='text'
                                        placeholder='Role'
                                        value={dir.role || ''}
                                        onChange={(e) => {
                                            const next = [...(profile.directors || [])]
                                            next[i] = { ...next[i], role: e.target.value }
                                            setProfile({ ...profile, directors: next })
                                        }}
                                        className='px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-md'
                                    />
                                    <input
                                        type='number'
                                        placeholder='Ownership %'
                                        value={dir.ownershipPercent ?? ''}
                                        onChange={(e) => {
                                            const next = [...(profile.directors || [])]
                                            next[i] = { ...next[i], ownershipPercent: Number(e.target.value) }
                                            setProfile({ ...profile, directors: next })
                                        }}
                                        className='px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-md'
                                    />
                                    <button
                                        type='button'
                                        onClick={() =>
                                            setProfile({
                                                ...profile,
                                                directors: (profile.directors || []).filter((_, idx) => idx !== i)
                                            })
                                        }
                                        className='text-xs text-red-600 hover:underline text-left cursor-pointer'
                                    >
                                        Remove
                                    </button>
                                </div>
                            ))}
                        </div>

                        {/* Project References */}
                        <div className='pt-3 border-t border-[#E2E8F0] space-y-2'>
                            <div className='flex items-center justify-between'>
                                <h3 className='text-xs font-semibold uppercase tracking-wider text-[#64748B]'>Past Project References</h3>
                                <button
                                    type='button'
                                    onClick={() =>
                                        setProfile({
                                            ...profile,
                                            projectReferences: [
                                                ...(profile.projectReferences || []),
                                                { client: '', projectName: '', contractValue: '', period: '', summary: '' }
                                            ]
                                        })
                                    }
                                    className='inline-flex items-center gap-1 text-xs font-medium text-[#0F766E] cursor-pointer'
                                >
                                    <Plus className='w-3.5 h-3.5' /> Add Project Reference
                                </button>
                            </div>
                            {(profile.projectReferences || []).map((proj: ProjectReference, i: number) => (
                                <div key={i} className='grid grid-cols-1 sm:grid-cols-5 gap-2 items-center'>
                                    <input
                                        type='text'
                                        placeholder='Client Organisation'
                                        value={proj.client}
                                        onChange={(e) => {
                                            const next = [...(profile.projectReferences || [])]
                                            next[i] = { ...next[i], client: e.target.value }
                                            setProfile({ ...profile, projectReferences: next })
                                        }}
                                        className='px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-md'
                                    />
                                    <input
                                        type='text'
                                        placeholder='Project Name'
                                        value={proj.projectName}
                                        onChange={(e) => {
                                            const next = [...(profile.projectReferences || [])]
                                            next[i] = { ...next[i], projectName: e.target.value }
                                            setProfile({ ...profile, projectReferences: next })
                                        }}
                                        className='px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-md'
                                    />
                                    <input
                                        type='text'
                                        placeholder='Value (e.g. R4.2M)'
                                        value={proj.contractValue || ''}
                                        onChange={(e) => {
                                            const next = [...(profile.projectReferences || [])]
                                            next[i] = { ...next[i], contractValue: e.target.value }
                                            setProfile({ ...profile, projectReferences: next })
                                        }}
                                        className='px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-md'
                                    />
                                    <input
                                        type='text'
                                        placeholder='Period (e.g. 2023-2025)'
                                        value={proj.period || ''}
                                        onChange={(e) => {
                                            const next = [...(profile.projectReferences || [])]
                                            next[i] = { ...next[i], period: e.target.value }
                                            setProfile({ ...profile, projectReferences: next })
                                        }}
                                        className='px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-md'
                                    />
                                    <button
                                        type='button'
                                        onClick={() =>
                                            setProfile({
                                                ...profile,
                                                projectReferences: (profile.projectReferences || []).filter((_, idx) => idx !== i)
                                            })
                                        }
                                        className='text-xs text-red-600 hover:underline text-left cursor-pointer'
                                    >
                                        Remove
                                    </button>
                                </div>
                            ))}
                        </div>

                        {/* Key Team & Certifications */}
                        <div className='pt-3 border-t border-[#E2E8F0] grid grid-cols-1 lg:grid-cols-2 gap-6'>
                            <div className='space-y-2'>
                                <div className='flex items-center justify-between'>
                                    <h3 className='text-xs font-semibold uppercase tracking-wider text-[#64748B]'>Key Personnel</h3>
                                    <button
                                        type='button'
                                        onClick={() =>
                                            setProfile({
                                                ...profile,
                                                teamMembers: [
                                                    ...(profile.teamMembers || []),
                                                    { name: '', role: '', qualification: '', yearsExperience: 5 }
                                                ]
                                            })
                                        }
                                        className='inline-flex items-center gap-1 text-xs font-medium text-[#0F766E] cursor-pointer'
                                    >
                                        <Plus className='w-3.5 h-3.5' /> Add Member
                                    </button>
                                </div>
                                {(profile.teamMembers || []).map((member: TeamMemberRecord, i: number) => (
                                    <div key={i} className='grid grid-cols-4 gap-2 items-center'>
                                        <input
                                            type='text'
                                            placeholder='Name'
                                            value={member.name}
                                            onChange={(e) => {
                                                const next = [...(profile.teamMembers || [])]
                                                next[i] = { ...next[i], name: e.target.value }
                                                setProfile({ ...profile, teamMembers: next })
                                            }}
                                            className='px-2 py-1.5 text-xs border border-[#E2E8F0] rounded-md'
                                        />
                                        <input
                                            type='text'
                                            placeholder='Role'
                                            value={member.role}
                                            onChange={(e) => {
                                                const next = [...(profile.teamMembers || [])]
                                                next[i] = { ...next[i], role: e.target.value }
                                                setProfile({ ...profile, teamMembers: next })
                                            }}
                                            className='px-2 py-1.5 text-xs border border-[#E2E8F0] rounded-md'
                                        />
                                        <input
                                            type='text'
                                            placeholder='Qualification'
                                            value={member.qualification || ''}
                                            onChange={(e) => {
                                                const next = [...(profile.teamMembers || [])]
                                                next[i] = { ...next[i], qualification: e.target.value }
                                                setProfile({ ...profile, teamMembers: next })
                                            }}
                                            className='px-2 py-1.5 text-xs border border-[#E2E8F0] rounded-md'
                                        />
                                        <button
                                            type='button'
                                            onClick={() =>
                                                setProfile({
                                                    ...profile,
                                                    teamMembers: (profile.teamMembers || []).filter((_, idx) => idx !== i)
                                                })
                                            }
                                            className='text-xs text-red-600 hover:underline text-left cursor-pointer'
                                        >
                                            Remove
                                        </button>
                                    </div>
                                ))}
                            </div>

                            <div className='space-y-2'>
                                <div className='flex items-center justify-between'>
                                    <h3 className='text-xs font-semibold uppercase tracking-wider text-[#64748B]'>
                                        Certifications & Licences
                                    </h3>
                                    <button
                                        type='button'
                                        onClick={() =>
                                            setProfile({
                                                ...profile,
                                                certifications: [
                                                    ...(profile.certifications || []),
                                                    { name: '', issuer: '', certificateNumber: '', expiryDate: '' }
                                                ]
                                            })
                                        }
                                        className='inline-flex items-center gap-1 text-xs font-medium text-[#0F766E] cursor-pointer'
                                    >
                                        <Plus className='w-3.5 h-3.5' /> Add Certification
                                    </button>
                                </div>
                                {(profile.certifications || []).map((cert: CertificationRecord, i: number) => (
                                    <div key={i} className='grid grid-cols-4 gap-2 items-center'>
                                        <input
                                            type='text'
                                            placeholder='Certification'
                                            value={cert.name}
                                            onChange={(e) => {
                                                const next = [...(profile.certifications || [])]
                                                next[i] = { ...next[i], name: e.target.value }
                                                setProfile({ ...profile, certifications: next })
                                            }}
                                            className='px-2 py-1.5 text-xs border border-[#E2E8F0] rounded-md'
                                        />
                                        <input
                                            type='text'
                                            placeholder='Issuer'
                                            value={cert.issuer || ''}
                                            onChange={(e) => {
                                                const next = [...(profile.certifications || [])]
                                                next[i] = { ...next[i], issuer: e.target.value }
                                                setProfile({ ...profile, certifications: next })
                                            }}
                                            className='px-2 py-1.5 text-xs border border-[#E2E8F0] rounded-md'
                                        />
                                        <input
                                            type='date'
                                            value={cert.expiryDate || ''}
                                            onChange={(e) => {
                                                const next = [...(profile.certifications || [])]
                                                next[i] = { ...next[i], expiryDate: e.target.value }
                                                setProfile({ ...profile, certifications: next })
                                            }}
                                            className='px-2 py-1.5 text-xs border border-[#E2E8F0] rounded-md'
                                        />
                                        <button
                                            type='button'
                                            onClick={() =>
                                                setProfile({
                                                    ...profile,
                                                    certifications: (profile.certifications || []).filter((_, idx) => idx !== i)
                                                })
                                            }
                                            className='text-xs text-red-600 hover:underline text-left cursor-pointer'
                                        >
                                            Remove
                                        </button>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </div>
                </form>
            )}

            {/* Tab 3: Vault Documents */}
            {tab === 'documents' && (
                <div className='grid grid-cols-1 lg:grid-cols-12 gap-6'>
                    <form
                        onSubmit={handleUploadDocument}
                        className='lg:col-span-4 bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3.5 h-fit'
                    >
                        <h2 className='font-display text-sm font-semibold text-[#0F172A] flex items-center gap-2'>
                            <FilePlus2 className='w-4 h-4 text-[#0F766E]' />
                            <span>Upload & Vectorize Document</span>
                        </h2>
                        <div>
                            <label htmlFor='vault-doc-cat' className='block text-xs font-medium text-[#475569] mb-1'>
                                Compliance Category
                            </label>
                            <select
                                id='vault-doc-cat'
                                value={docCategory}
                                onChange={(e) => setDocCategory(e.target.value)}
                                className='w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-md bg-white'
                            >
                                {DOC_CATEGORIES.map((c) => (
                                    <option key={c.key} value={c.key}>
                                        {c.label}
                                    </option>
                                ))}
                            </select>
                        </div>
                        <div>
                            <label htmlFor='vault-doc-title' className='block text-xs font-medium text-[#475569] mb-1'>
                                Document Title
                            </label>
                            <input
                                id='vault-doc-title'
                                type='text'
                                value={docTitle}
                                onChange={(e) => setDocTitle(e.target.value)}
                                placeholder='Defaults to filename (matching titles create new versions)'
                                className='w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-md'
                            />
                        </div>
                        <div>
                            <label htmlFor='vault-doc-number' className='block text-xs font-medium text-[#475569] mb-1'>
                                Reference / Certificate No.
                            </label>
                            <input
                                id='vault-doc-number'
                                type='text'
                                value={docNumber}
                                onChange={(e) => setDocNumber(e.target.value)}
                                className='w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-md'
                            />
                        </div>
                        <div className='grid grid-cols-2 gap-2'>
                            <div>
                                <label htmlFor='vault-doc-issue' className='block text-xs font-medium text-[#475569] mb-1'>
                                    Issue Date
                                </label>
                                <input
                                    id='vault-doc-issue'
                                    type='date'
                                    value={issueDate}
                                    onChange={(e) => setIssueDate(e.target.value)}
                                    className='w-full px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-md'
                                />
                            </div>
                            <div>
                                <label htmlFor='vault-doc-expiry' className='block text-xs font-medium text-[#475569] mb-1'>
                                    Expiry Date
                                </label>
                                <input
                                    id='vault-doc-expiry'
                                    type='date'
                                    value={expiryDate}
                                    onChange={(e) => setExpiryDate(e.target.value)}
                                    className='w-full px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-md'
                                />
                            </div>
                        </div>
                        <div>
                            <label htmlFor='vault-doc-file' className='block text-xs font-medium text-[#475569] mb-1'>
                                Select File
                            </label>
                            <input
                                id='vault-doc-file'
                                type='file'
                                accept='.pdf,.docx,.doc,.txt,.md,.csv,.png,.jpg,.jpeg,.webp'
                                onChange={(e) => setUploadFile(e.target.files?.[0] || null)}
                                className='w-full text-xs text-[#475569]'
                            />
                        </div>
                        <label className='flex items-center gap-2 text-xs text-[#475569] cursor-pointer'>
                            <input type='checkbox' checked={docVerified} onChange={(e) => setDocVerified(e.target.checked)} />
                            <span>Mark as verified by authorised officer</span>
                        </label>
                        <button
                            type='submit'
                            disabled={uploadingDoc || !uploadFile}
                            className='w-full py-2 px-4 rounded-md bg-[#0F766E] hover:bg-[#0D9488] disabled:opacity-50 text-white text-xs font-medium cursor-pointer'
                        >
                            {uploadingDoc ? 'Uploading & Indexing...' : 'Upload to Vault'}
                        </button>
                    </form>

                    <div className='lg:col-span-8 bg-white border border-[#E2E8F0] rounded-lg overflow-hidden'>
                        <div className='px-4 py-3 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2'>
                            <h2 className='font-display text-sm font-semibold text-[#0F172A]'>
                                Vault Document Repository & Version History
                            </h2>
                            <button
                                type='button'
                                disabled={extractingFromDocs || documents.length === 0}
                                onClick={() => void handleAutofillFromDocs()}
                                className='inline-flex items-center gap-1.5 px-3 py-1 rounded border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] disabled:opacity-50 text-[#0F766E] text-xs font-medium cursor-pointer'
                            >
                                <Sparkles className='w-3.5 h-3.5' />
                                <span>{extractingFromDocs ? 'Extracting...' : 'Auto-Fill Profile from Docs'}</span>
                            </button>
                        </div>
                        {documents.length === 0 ? (
                            <div className='p-8 text-center text-xs text-[#64748B]'>
                                No documents uploaded yet. Upload your CIPC registration, Tax PIN, CSD, B-BBEE certificate, and past
                                proposals to enable full compliance verification and RAG proposal drafting.
                            </div>
                        ) : (
                            <div className='overflow-x-auto'>
                                <table className='w-full text-left border-collapse'>
                                    <thead>
                                        <tr className='border-b border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-semibold uppercase tracking-wider text-[#64748B]'>
                                            <th className='py-2.5 px-4'>Document</th>
                                            <th className='py-2.5 px-4'>Version</th>
                                            <th className='py-2.5 px-4'>Expiry</th>
                                            <th className='py-2.5 px-4'>Status</th>
                                            <th className='py-2.5 px-4 text-right'>Actions</th>
                                        </tr>
                                    </thead>
                                    <tbody className='divide-y divide-[#E2E8F0] text-xs'>
                                        {documents.map((doc) => (
                                            <tr key={doc.id} className={doc.computedStatus === 'superseded' ? 'opacity-60' : ''}>
                                                <td className='py-3 px-4'>
                                                    <div className='font-medium text-[#0F172A]'>{doc.title}</div>
                                                    <div className='text-[#64748B]'>
                                                        {doc.category} · {doc.fileName}
                                                        {doc.vectorized ? ' · RAG indexed' : ''}
                                                    </div>
                                                </td>
                                                <td className='py-3 px-4 font-mono-code tabular-nums'>v{doc.version}</td>
                                                <td className='py-3 px-4 tabular-nums'>{doc.expiryDate || 'No expiry'}</td>
                                                <td className='py-3 px-4'>
                                                    <div className='flex flex-col gap-1'>
                                                        <span
                                                            className={`inline-block w-fit px-1.5 py-0.5 rounded border text-[11px] font-medium ${
                                                                doc.computedStatus === 'active'
                                                                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                                                    : doc.computedStatus === 'expiring_soon'
                                                                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                                                                    : doc.computedStatus === 'expired'
                                                                    ? 'bg-red-50 text-red-700 border-red-200'
                                                                    : 'bg-slate-100 text-slate-600 border-slate-200'
                                                            }`}
                                                        >
                                                            {doc.computedStatus.replace(/_/g, ' ')}
                                                        </span>
                                                        <button
                                                            type='button'
                                                            onClick={() => toggleVerify(doc)}
                                                            className='inline-flex items-center gap-1 text-[11px] text-[#475569] hover:text-[#0F766E] cursor-pointer'
                                                        >
                                                            {doc.verified ? (
                                                                <>
                                                                    <CheckCircle2 className='w-3 h-3 text-[#0F766E]' /> Verified
                                                                </>
                                                            ) : (
                                                                <>
                                                                    <ShieldAlert className='w-3 h-3 text-amber-600' /> Mark verified
                                                                </>
                                                            )}
                                                        </button>
                                                    </div>
                                                </td>
                                                <td className='py-3 px-4 text-right'>
                                                    <div className='inline-flex items-center gap-2'>
                                                        {(doc.computedStatus === 'expired' || doc.computedStatus === 'expiring_soon') && (
                                                            <button
                                                                type='button'
                                                                onClick={() => void handleRenewDoc(doc)}
                                                                className='inline-flex items-center gap-1 px-2 py-1 rounded border border-amber-300 bg-amber-50 hover:bg-amber-100 text-[11px] font-medium text-amber-900 cursor-pointer'
                                                                title='Extend expiry date by 12 months and mark verified'
                                                            >
                                                                <RefreshCw className='w-3 h-3' />
                                                                <span>Renew +12 mo</span>
                                                            </button>
                                                        )}
                                                        <button
                                                            type='button'
                                                            onClick={() =>
                                                                apiDownloadFile(
                                                                    `/api/autom8/vault/documents/${doc.id}/download`,
                                                                    doc.fileName
                                                                )
                                                            }
                                                            aria-label={`Download ${doc.title}`}
                                                            className='p-1.5 rounded border border-[#E2E8F0] hover:bg-[#F1F5F9] text-[#0F172A] cursor-pointer'
                                                        >
                                                            <Download className='w-3.5 h-3.5' />
                                                        </button>
                                                        <button
                                                            type='button'
                                                            onClick={() => handleDeleteDoc(doc.id)}
                                                            aria-label={`Delete ${doc.title}`}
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
                </div>
            )}
        </div>
    )
}

import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2, Copy, Plus, Trash2, Users } from 'lucide-react'
import type { ActiveRoute } from '../components/AppShell'
import { apiRequest } from '../lib/api'
import type { JvPartnerRecord, JvWorkspaceData } from '../types'

interface Props {
    tenderId: number
    onNavigate: (route: ActiveRoute) => void
    onTitleLoaded?: (title: string) => void
}

export function JvWorkspaceView({ tenderId, onNavigate, onTitleLoaded }: Props) {
    const [data, setData] = useState<JvWorkspaceData | null>(null)
    const [loading, setLoading] = useState(true)
    const [consortiumName, setConsortiumName] = useState('')
    const [agreementStatus, setAgreementStatus] = useState<'drafting' | 'review' | 'signed'>('drafting')
    const [notes, setNotes] = useState('')
    const [showAdd, setShowAdd] = useState(false)
    const [copiedToken, setCopiedToken] = useState<string | null>(null)
    const [newPartner, setNewPartner] = useState({
        companyName: '',
        registrationNumber: '',
        role: 'partner' as 'lead' | 'partner' | 'subcontractor',
        workSharePercent: 30,
        csdNumber: '',
        csdStatus: 'pending',
        taxPinStatus: 'pending',
        bbbeeLevel: '',
        cidbGrading: '',
        insuranceStatus: 'pending',
        signatoryName: '',
        signatoryEmail: '',
        deliverables: ''
    })

    const load = useCallback(async () => {
        setLoading(true)
        try {
            const [detail, jv] = await Promise.all([
                apiRequest<{ tender: { title: string } }>(`/api/autom8/tenders/${tenderId}`),
                apiRequest<JvWorkspaceData>(`/api/autom8/tenders/${tenderId}/jv`)
            ])
            onTitleLoaded?.(detail.tender.title)
            setData(jv)
            setConsortiumName(jv.consortium.name)
            setAgreementStatus(jv.consortium.agreementStatus)
            setNotes(jv.consortium.notes || '')
        } finally {
            setLoading(false)
        }
    }, [tenderId, onTitleLoaded])

    useEffect(() => {
        void load()
    }, [load])

    const handleSaveConsortium = async () => {
        const updated = await apiRequest<JvWorkspaceData>(`/api/autom8/tenders/${tenderId}/jv`, {
            method: 'PUT',
            body: JSON.stringify({ name: consortiumName, agreementStatus, notes })
        })
        setData(updated)
    }

    const handleAddPartner = async (e: React.FormEvent) => {
        e.preventDefault()
        const updated = await apiRequest<JvWorkspaceData>(`/api/autom8/tenders/${tenderId}/jv/partners`, {
            method: 'POST',
            body: JSON.stringify(newPartner)
        })
        setData(updated)
        setShowAdd(false)
        setNewPartner({
            companyName: '',
            registrationNumber: '',
            role: 'partner',
            workSharePercent: 30,
            csdNumber: '',
            csdStatus: 'pending',
            taxPinStatus: 'pending',
            bbbeeLevel: '',
            cidbGrading: '',
            insuranceStatus: 'pending',
            signatoryName: '',
            signatoryEmail: '',
            deliverables: ''
        })
    }

    const handleUpdatePartnerStatus = async (p: JvPartnerRecord, patch: Partial<JvPartnerRecord>) => {
        const updated = await apiRequest<JvWorkspaceData>(`/api/autom8/tenders/${tenderId}/jv/partners`, {
            method: 'POST',
            body: JSON.stringify({ ...p, ...patch })
        })
        setData(updated)
    }

    const handleRemovePartner = async (partnerId: number) => {
        const updated = await apiRequest<JvWorkspaceData>(`/api/autom8/tenders/${tenderId}/jv/partners/${partnerId}`, {
            method: 'DELETE'
        })
        setData(updated)
    }

    const copyShareLink = (token: string) => {
        const url = `${window.location.origin}/jv-request/${token}`
        void navigator.clipboard?.writeText(url)
        setCopiedToken(token)
        setTimeout(() => setCopiedToken(null), 2000)
    }

    if (loading || !data) {
        return <div className='p-6 text-sm text-[#64748B]'>Loading JV / Consortium Workspace...</div>
    }

    const { validation, partners } = data

    return (
        <div className='p-6 max-w-7xl mx-auto space-y-6'>
            <div className='bg-white border border-[#E2E8F0] rounded-lg p-5 flex flex-wrap items-center justify-between gap-4'>
                <div>
                    <h2 className='font-display text-base font-bold text-[#0F172A] flex items-center gap-2'>
                        <Users className='w-4 h-4 text-[#0F766E]' />
                        <span>JV / Consortium & Subcontractor Compliance Workspace</span>
                    </h2>
                    <p className='text-xs text-[#64748B] mt-1'>
                        Validates 100% work-share splits, partner CSD/Tax/B-BBEE/CIDB/insurance status, and consortium approval gates.
                    </p>
                </div>

                <div className='flex items-center gap-2'>
                    <button
                        type='button'
                        onClick={() => setShowAdd((prev) => !prev)}
                        className='inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#0F766E] hover:bg-[#0D9488] text-white text-xs font-medium cursor-pointer'
                    >
                        <Plus className='w-3.5 h-3.5' />
                        <span>Add JV Partner / Subcontractor</span>
                    </button>
                    <button
                        type='button'
                        onClick={() => onNavigate({ view: 'export', tenderId })}
                        className='px-3 py-1.5 rounded-md border border-[#CBD5E1] text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] cursor-pointer'
                    >
                        Next: Export & Submission →
                    </button>
                </div>
            </div>

            {/* Work-Share & Consortium Readiness Gate */}
            <div className='grid grid-cols-1 md:grid-cols-3 gap-4'>
                <div className='bg-white border border-[#E2E8F0] rounded-lg p-4'>
                    <div className='text-xs text-[#64748B]'>Total Work-Share Allocation</div>
                    <div
                        className={`mt-1 text-2xl font-bold tabular-nums ${
                            validation.workShareValid ? 'text-[#0F766E]' : 'text-[#B91C1C]'
                        }`}
                    >
                        {validation.totalWorkShare}%
                    </div>
                    <div className='text-[11px] text-[#64748B] mt-1'>Must equal exactly 100% across all entities.</div>
                </div>
                <div className='bg-white border border-[#E2E8F0] rounded-lg p-4'>
                    <div className='text-xs text-[#64748B]'>Entities in Structure</div>
                    <div className='mt-1 text-2xl font-bold tabular-nums text-[#0F172A]'>{validation.partnerCount}</div>
                    <div className='text-[11px] text-[#64748B] mt-1'>Agreement status: {agreementStatus.toUpperCase()}</div>
                </div>
                <div className='bg-white border border-[#E2E8F0] rounded-lg p-4'>
                    <div className='text-xs text-[#64748B]'>JV Submission Gate</div>
                    <div className='mt-1 flex items-center gap-1.5'>
                        {validation.readyForSubmission ? (
                            <span className='inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#CCFBF1] text-[#0F766E] text-xs font-bold'>
                                <CheckCircle2 className='w-3.5 h-3.5' /> Ready
                            </span>
                        ) : (
                            <span className='inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#FEE2E2] text-[#B91C1C] text-xs font-bold'>
                                <AlertTriangle className='w-3.5 h-3.5' /> {validation.blockingGaps.length} Blocker(s)
                            </span>
                        )}
                    </div>
                </div>
            </div>

            {validation.blockingGaps.length > 0 && (
                <div className='bg-[#FFFBEB] border border-[#FDE68A] rounded-lg p-4 space-y-1'>
                    <div className='text-xs font-semibold text-[#92400E]'>Consortium Gaps Requiring Action:</div>
                    {validation.blockingGaps.map((g, i) => (
                        <div key={i} className='text-xs text-[#92400E]'>
                            • {g}
                        </div>
                    ))}
                </div>
            )}

            {/* Consortium Settings */}
            <div className='bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3'>
                <h3 className='font-display text-sm font-semibold text-[#0F172A]'>Consortium Structure & Agreement</h3>
                <div className='grid grid-cols-1 md:grid-cols-3 gap-3'>
                    <div>
                        <label htmlFor='jv-name' className='block text-xs text-[#475569] mb-1'>
                            Consortium / JV Name
                        </label>
                        <input
                            id='jv-name'
                            value={consortiumName}
                            onChange={(e) => setConsortiumName(e.target.value)}
                            className='w-full px-3 py-1.5 rounded border border-[#CBD5E1] text-xs'
                        />
                    </div>
                    <div>
                        <label htmlFor='jv-agreement' className='block text-xs text-[#475569] mb-1'>
                            JV Agreement Status
                        </label>
                        <select
                            id='jv-agreement'
                            value={agreementStatus}
                            onChange={(e) => setAgreementStatus(e.target.value as 'drafting' | 'review' | 'signed')}
                            className='w-full px-3 py-1.5 rounded border border-[#CBD5E1] text-xs bg-white'
                        >
                            <option value='drafting'>Drafting</option>
                            <option value='review'>Legal Review</option>
                            <option value='signed'>Signed & Witnessed</option>
                        </select>
                    </div>
                    <div className='flex items-end'>
                        <button
                            type='button'
                            onClick={() => void handleSaveConsortium()}
                            className='px-4 py-1.5 rounded bg-[#0F172A] text-white text-xs font-medium cursor-pointer'
                        >
                            Save Structure
                        </button>
                    </div>
                </div>
                <div>
                    <label htmlFor='jv-notes' className='block text-xs text-[#475569] mb-1'>
                        Governance & Joint Liability Notes
                    </label>
                    <input
                        id='jv-notes'
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        className='w-full px-3 py-1.5 rounded border border-[#CBD5E1] text-xs'
                    />
                </div>
            </div>

            {showAdd && (
                <form onSubmit={(e) => void handleAddPartner(e)} className='bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-4'>
                    <h3 className='font-display text-sm font-semibold text-[#0F172A]'>Add Consortium Partner / Subcontractor</h3>
                    <div className='grid grid-cols-1 md:grid-cols-3 gap-3'>
                        <div>
                            <label htmlFor='jvp-name' className='block text-xs text-[#334155] mb-1'>
                                Legal Entity Name *
                            </label>
                            <input
                                id='jvp-name'
                                required
                                value={newPartner.companyName}
                                onChange={(e) => setNewPartner({ ...newPartner, companyName: e.target.value })}
                                className='w-full px-3 py-1.5 rounded border border-[#CBD5E1] text-xs'
                            />
                        </div>
                        <div>
                            <label htmlFor='jvp-role' className='block text-xs text-[#334155] mb-1'>
                                Role
                            </label>
                            <select
                                id='jvp-role'
                                value={newPartner.role}
                                onChange={(e) =>
                                    setNewPartner({ ...newPartner, role: e.target.value as 'lead' | 'partner' | 'subcontractor' })
                                }
                                className='w-full px-3 py-1.5 rounded border border-[#CBD5E1] text-xs bg-white'
                            >
                                <option value='partner'>JV Partner</option>
                                <option value='subcontractor'>Subcontractor (Designated)</option>
                                <option value='lead'>Lead Partner</option>
                            </select>
                        </div>
                        <div>
                            <label htmlFor='jvp-share' className='block text-xs text-[#334155] mb-1'>
                                Work Share %
                            </label>
                            <input
                                id='jvp-share'
                                type='number'
                                min='0'
                                max='100'
                                value={newPartner.workSharePercent}
                                onChange={(e) => setNewPartner({ ...newPartner, workSharePercent: Number(e.target.value) })}
                                className='w-full px-3 py-1.5 rounded border border-[#CBD5E1] text-xs tabular-nums'
                            />
                        </div>
                        <div>
                            <label htmlFor='jvp-csd' className='block text-xs text-[#334155] mb-1'>
                                CSD Number
                            </label>
                            <input
                                id='jvp-csd'
                                value={newPartner.csdNumber}
                                onChange={(e) => setNewPartner({ ...newPartner, csdNumber: e.target.value })}
                                placeholder='MAAA...'
                                className='w-full px-3 py-1.5 rounded border border-[#CBD5E1] text-xs'
                            />
                        </div>
                        <div>
                            <label htmlFor='jvp-bbbee' className='block text-xs text-[#334155] mb-1'>
                                B-BBEE Level
                            </label>
                            <input
                                id='jvp-bbbee'
                                value={newPartner.bbbeeLevel}
                                onChange={(e) => setNewPartner({ ...newPartner, bbbeeLevel: e.target.value })}
                                placeholder='Level 1'
                                className='w-full px-3 py-1.5 rounded border border-[#CBD5E1] text-xs'
                            />
                        </div>
                        <div>
                            <label htmlFor='jvp-sig' className='block text-xs text-[#334155] mb-1'>
                                Signatory Name
                            </label>
                            <input
                                id='jvp-sig'
                                value={newPartner.signatoryName}
                                onChange={(e) => setNewPartner({ ...newPartner, signatoryName: e.target.value })}
                                className='w-full px-3 py-1.5 rounded border border-[#CBD5E1] text-xs'
                            />
                        </div>
                    </div>
                    <div className='flex justify-end gap-2'>
                        <button
                            type='button'
                            onClick={() => setShowAdd(false)}
                            className='px-3 py-1.5 rounded border border-[#CBD5E1] text-xs cursor-pointer'
                        >
                            Cancel
                        </button>
                        <button type='submit' className='px-4 py-1.5 rounded bg-[#0F766E] text-white text-xs font-medium cursor-pointer'>
                            Save Partner
                        </button>
                    </div>
                </form>
            )}

            {/* Partner Cards */}
            <div className='space-y-3'>
                {partners.map((p) => (
                    <div key={p.id} className='bg-white border border-[#E2E8F0] rounded-lg p-4 space-y-3'>
                        <div className='flex flex-wrap items-center justify-between gap-3'>
                            <div>
                                <div className='flex items-center gap-2'>
                                    <span className='font-display text-sm font-bold text-[#0F172A]'>{p.companyName}</span>
                                    <span className='px-2 py-0.5 rounded text-[10px] font-semibold uppercase bg-[#F1F5F9] text-[#334155]'>
                                        {p.role}
                                    </span>
                                    <span className='px-2 py-0.5 rounded text-[11px] font-bold tabular-nums bg-[#CCFBF1] text-[#0F766E]'>
                                        {p.workSharePercent}% Work Share
                                    </span>
                                </div>
                                <div className='text-[11px] text-[#64748B] mt-1'>
                                    CSD: <span className='font-mono'>{p.csdNumber || 'Missing'}</span> ({p.csdStatus}) · Tax PIN:{' '}
                                    {p.taxPinStatus} · B-BBEE: {p.bbbeeLevel || 'Missing'} · Insurance: {p.insuranceStatus}
                                </div>
                            </div>

                            <div className='flex flex-wrap items-center gap-2'>
                                <button
                                    type='button'
                                    onClick={() => copyShareLink(p.shareToken)}
                                    className='inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#CBD5E1] text-[11px] text-[#334155] hover:bg-[#F8FAFC] cursor-pointer'
                                >
                                    <Copy className='w-3 h-3' />
                                    <span>{copiedToken === p.shareToken ? 'Token Copied' : 'Copy Doc Request Link'}</span>
                                </button>
                                <select
                                    aria-label={`Approval status for ${p.companyName}`}
                                    value={p.approvalStatus}
                                    onChange={(e) =>
                                        void handleUpdatePartnerStatus(p, {
                                            approvalStatus: e.target.value as 'pending' | 'approved' | 'blocked'
                                        })
                                    }
                                    className='px-2.5 py-1 rounded border border-[#CBD5E1] text-xs bg-white'
                                >
                                    <option value='pending'>Pending Review</option>
                                    <option value='approved'>Approved</option>
                                    <option value='blocked'>Blocked</option>
                                </select>
                                {partners.length > 1 && (
                                    <button
                                        type='button'
                                        aria-label={`Remove ${p.companyName}`}
                                        onClick={() => void handleRemovePartner(p.id)}
                                        className='p-1.5 rounded border border-[#E2E8F0] text-[#94A3B8] hover:text-[#B91C1C] cursor-pointer'
                                    >
                                        <Trash2 className='w-3.5 h-3.5' />
                                    </button>
                                )}
                            </div>
                        </div>

                        <div className='grid grid-cols-1 md:grid-cols-4 gap-2 text-xs'>
                            <div>
                                <label htmlFor={`share-${p.id}`} className='block text-[10px] text-[#64748B]'>
                                    Work Share (%)
                                </label>
                                <input
                                    id={`share-${p.id}`}
                                    type='number'
                                    defaultValue={p.workSharePercent}
                                    onBlur={(e) => void handleUpdatePartnerStatus(p, { workSharePercent: Number(e.target.value) })}
                                    className='w-full px-2 py-1 rounded border border-[#CBD5E1] text-xs tabular-nums'
                                />
                            </div>
                            <div>
                                <label htmlFor={`csd-${p.id}`} className='block text-[10px] text-[#64748B]'>
                                    CSD Verification
                                </label>
                                <select
                                    id={`csd-${p.id}`}
                                    value={p.csdStatus || 'pending'}
                                    onChange={(e) => void handleUpdatePartnerStatus(p, { csdStatus: e.target.value })}
                                    className='w-full px-2 py-1 rounded border border-[#CBD5E1] text-xs bg-white'
                                >
                                    <option value='pending'>Pending</option>
                                    <option value='verified'>Verified Active</option>
                                </select>
                            </div>
                            <div>
                                <label htmlFor={`tax-${p.id}`} className='block text-[10px] text-[#64748B]'>
                                    SARS Tax PIN
                                </label>
                                <select
                                    id={`tax-${p.id}`}
                                    value={p.taxPinStatus || 'pending'}
                                    onChange={(e) => void handleUpdatePartnerStatus(p, { taxPinStatus: e.target.value })}
                                    className='w-full px-2 py-1 rounded border border-[#CBD5E1] text-xs bg-white'
                                >
                                    <option value='pending'>Pending</option>
                                    <option value='compliant'>Compliant</option>
                                    <option value='expired'>Expired</option>
                                </select>
                            </div>
                            <div>
                                <label htmlFor={`ins-${p.id}`} className='block text-[10px] text-[#64748B]'>
                                    Insurance Status
                                </label>
                                <select
                                    id={`ins-${p.id}`}
                                    value={p.insuranceStatus || 'pending'}
                                    onChange={(e) => void handleUpdatePartnerStatus(p, { insuranceStatus: e.target.value })}
                                    className='w-full px-2 py-1 rounded border border-[#CBD5E1] text-xs bg-white'
                                >
                                    <option value='pending'>Pending</option>
                                    <option value='verified'>Verified Active</option>
                                </select>
                            </div>
                        </div>
                    </div>
                ))}
            </div>
        </div>
    )
}

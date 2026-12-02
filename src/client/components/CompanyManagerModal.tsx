import { useState } from 'react'
import {
    Building2,
    Check,
    Crown,
    FileCheck2,
    Loader2,
    Pencil,
    Plus,
    ShieldCheck,
    Sparkles,
    Trash2,
    Upload,
    UserPlus,
    X
} from 'lucide-react'
import { apiRequest, apiUploadWithProgress } from '../lib/api'
import type {
    CertificateExtractResponse,
    CompaniesSummary,
    CompanyProfile,
    DirectorRecord,
    ExtractedCompanyCertificateDetails
} from '../types'

interface CompanyManagerModalProps {
    summary: CompaniesSummary
    onClose: () => void
    onUpdated: (next: CompaniesSummary) => Promise<void> | void
}

interface AttachedCertificateItem {
    id: string
    slot: 'registration' | 'bbbee' | 'tax_csd'
    file: File
    detectedCategory?: string
    title?: string
    docNumber?: string
    issueDate?: string
    expiryDate?: string
}

interface CompanyFormState {
    companyName: string
    tradingName: string
    registrationNumber: string
    taxPin: string
    taxComplianceStatus: string
    taxExpiryDate: string
    vatNumber: string
    csdNumber: string
    csdStatus: string
    bbbeeLevel: string
    bbbeeCertificateNumber: string
    bbbeeExpiryDate: string
    cidbGrading: string
    contactEmail: string
    contactPhone: string
    physicalAddress: string
    postalAddress: string
    sameAsPhysical: boolean
    billingAddress: string
    directors: DirectorRecord[]
}

function emptyFormState(): CompanyFormState {
    return {
        companyName: '',
        tradingName: '',
        registrationNumber: '',
        taxPin: '',
        taxComplianceStatus: 'pending',
        taxExpiryDate: '',
        vatNumber: '',
        csdNumber: '',
        csdStatus: 'pending',
        bbbeeLevel: '',
        bbbeeCertificateNumber: '',
        bbbeeExpiryDate: '',
        cidbGrading: '',
        contactEmail: '',
        contactPhone: '',
        physicalAddress: '',
        postalAddress: '',
        sameAsPhysical: true,
        billingAddress: '',
        directors: []
    }
}

function formStateFromCompany(comp: CompanyProfile): CompanyFormState {
    const physical = (comp.physicalAddress || '').trim()
    const postal = (comp.postalAddress || '').trim()
    const isSame = !postal || (Boolean(physical) && postal === physical)
    return {
        companyName: comp.companyName || '',
        tradingName: comp.tradingName || '',
        registrationNumber: comp.registrationNumber || '',
        taxPin: comp.taxPin || '',
        taxComplianceStatus: comp.taxComplianceStatus || 'pending',
        taxExpiryDate: comp.taxExpiryDate || '',
        vatNumber: comp.vatNumber || '',
        csdNumber: comp.csdNumber || '',
        csdStatus: comp.csdStatus || 'pending',
        bbbeeLevel: comp.bbbeeLevel || '',
        bbbeeCertificateNumber: comp.bbbeeCertificateNumber || '',
        bbbeeExpiryDate: comp.bbbeeExpiryDate || '',
        cidbGrading: comp.cidbGrading || '',
        contactEmail: comp.contactEmail || '',
        contactPhone: comp.contactPhone || '',
        physicalAddress: physical,
        postalAddress: isSame ? physical : postal,
        sameAsPhysical: isSame,
        billingAddress: comp.billingAddress || '',
        directors: Array.isArray(comp.directors) ? comp.directors : []
    }
}

export function CompanyManagerModal({ summary, onClose, onUpdated }: CompanyManagerModalProps) {
    const [editingCompanyId, setEditingCompanyId] = useState<number | null>(null)
    const [form, setForm] = useState<CompanyFormState>(emptyFormState)
    const [attachedCerts, setAttachedCerts] = useState<AttachedCertificateItem[]>([])
    const [saveCertsToVault, setSaveCertsToVault] = useState(true)
    const [extracting, setExtracting] = useState(false)
    const [extractionMeta, setExtractionMeta] = useState<{
        confidence: number
        notes: string[]
        filledFields: string[]
        postalDerivedFromPhysical: boolean
    } | null>(null)

    const [submitting, setSubmitting] = useState(false)
    const [upgrading, setUpgrading] = useState(false)
    const [showUpgradePrompt, setShowUpgradePrompt] = useState(summary.requiresPremiumForMore)
    const [error, setError] = useState<string | null>(null)
    const [notice, setNotice] = useState<string | null>(null)

    const isPremium = summary.subscriptionTier === 'premium'
    const limitReached = !isPremium && summary.currentCount >= 3
    const isEditing = editingCompanyId !== null
    const formLocked = limitReached && !isEditing

    const resetToAddMode = () => {
        setEditingCompanyId(null)
        setForm(emptyFormState())
        setAttachedCerts([])
        setExtractionMeta(null)
        setError(null)
    }

    const startEditingCompany = (comp: CompanyProfile) => {
        setEditingCompanyId(comp.id)
        setForm(formStateFromCompany(comp))
        setAttachedCerts([])
        setExtractionMeta(null)
        setError(null)
        setNotice(
            `Editing "${comp.companyName || `Company #${comp.id}`}". Upload CoR 15 or B-BBEE certificates to auto-fill missing details.`
        )
    }

    const handlePhysicalAddressChange = (value: string) => {
        setForm((prev) => ({
            ...prev,
            physicalAddress: value,
            postalAddress: prev.sameAsPhysical ? value : prev.postalAddress
        }))
    }

    const handleToggleSameAsPhysical = (checked: boolean) => {
        setForm((prev) => ({
            ...prev,
            sameAsPhysical: checked,
            postalAddress: checked ? prev.physicalAddress : prev.postalAddress
        }))
    }

    const handleActivate = async (companyId: number) => {
        setError(null)
        setNotice(null)
        try {
            const res = await apiRequest<{ summary: CompaniesSummary }>(`/api/autom8/companies/${companyId}/activate`, {
                method: 'POST'
            })
            await onUpdated(res.summary)
            setNotice('Switched active company workspace.')
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Unable to switch company.')
        }
    }

    const runCertificateExtraction = async (itemsToScan: AttachedCertificateItem[]) => {
        if (itemsToScan.length === 0) return
        setExtracting(true)
        setError(null)
        try {
            const fd = new FormData()
            const hints: string[] = []
            for (const item of itemsToScan.slice(0, 6)) {
                fd.append('files', item.file)
                hints.push(item.slot === 'registration' ? 'registration' : item.slot === 'bbbee' ? 'bbbee' : 'auto')
            }
            fd.append('hints', JSON.stringify(hints))

            const res = await apiRequest<CertificateExtractResponse>('/api/autom8/companies/extract-certificates', {
                method: 'POST',
                body: fd
            })

            const ex: ExtractedCompanyCertificateDetails = res.extracted
            const filled: string[] = []

            setForm((prev) => {
                const next = { ...prev }
                const applyString = (key: keyof CompanyFormState, label: string, val?: string) => {
                    if (val && val.trim()) {
                        ;(next[key] as string) = val.trim()
                        filled.push(label)
                    }
                }

                applyString('companyName', 'Legal Name', ex.companyName)
                applyString('tradingName', 'Trading Name', ex.tradingName)
                applyString('registrationNumber', 'CIPC Reg No.', ex.registrationNumber)
                applyString('taxPin', 'SARS Tax PIN', ex.taxPin)
                if (ex.taxComplianceStatus) {
                    next.taxComplianceStatus = ex.taxComplianceStatus
                    filled.push('Tax Status')
                }
                applyString('taxExpiryDate', 'Tax Expiry', ex.taxExpiryDate)
                applyString('vatNumber', 'VAT No.', ex.vatNumber)
                applyString('csdNumber', 'CSD Number', ex.csdNumber)
                if (ex.csdStatus) {
                    next.csdStatus = ex.csdStatus
                    filled.push('CSD Status')
                }
                applyString('bbbeeLevel', 'B-BBEE Level', ex.bbbeeLevel)
                applyString('bbbeeCertificateNumber', 'B-BBEE Cert No.', ex.bbbeeCertificateNumber)
                applyString('bbbeeExpiryDate', 'B-BBEE Expiry', ex.bbbeeExpiryDate)
                applyString('cidbGrading', 'CIDB Grading', ex.cidbGrading)
                applyString('contactEmail', 'Contact Email', ex.contactEmail)
                applyString('contactPhone', 'Contact Phone', ex.contactPhone)

                if (ex.physicalAddress && ex.physicalAddress.trim()) {
                    next.physicalAddress = ex.physicalAddress.trim()
                    filled.push('Physical Address')
                }

                const extractedPostal = (ex.postalAddress || '').trim()
                const resolvedPhysical = (next.physicalAddress || '').trim()

                if (res.postalDerivedFromPhysical || (extractedPostal && extractedPostal === resolvedPhysical)) {
                    next.sameAsPhysical = true
                    next.postalAddress = resolvedPhysical
                    if (resolvedPhysical) filled.push('Postal Address (derived from Physical)')
                } else if (extractedPostal) {
                    next.sameAsPhysical = false
                    next.postalAddress = extractedPostal
                    filled.push('Postal Address')
                } else if (next.sameAsPhysical && resolvedPhysical) {
                    next.postalAddress = resolvedPhysical
                }

                if (Array.isArray(ex.directors) && ex.directors.length > 0) {
                    next.directors = ex.directors
                    filled.push(`${ex.directors.length} Director(s)`)
                }

                return next
            })

            // Attach detected category/doc metadata back onto attached files for Vault saving
            setAttachedCerts((prev) =>
                prev.map((item) => {
                    const match = ex.detectedDocuments.find((d) => d.fileName.toLowerCase() === item.file.name.toLowerCase())
                    const fallbackCategory = item.slot === 'registration' ? 'registration' : item.slot === 'bbbee' ? 'bbbee' : 'other'
                    return {
                        ...item,
                        detectedCategory: match?.detectedCategory || item.detectedCategory || fallbackCategory,
                        title: match?.title || item.title || item.file.name.replace(/\.[^.]+$/, ''),
                        docNumber: match?.docNumber || item.docNumber || '',
                        issueDate: match?.issueDate || item.issueDate || '',
                        expiryDate: match?.expiryDate || item.expiryDate || ''
                    }
                })
            )

            setExtractionMeta({
                confidence: ex.confidence,
                notes: ex.notes,
                filledFields: filled,
                postalDerivedFromPhysical: res.postalDerivedFromPhysical
            })

            if (filled.length > 0) {
                setNotice(`Auto-filled ${filled.length} company field(s) from uploaded certificate(s). Please verify before saving.`)
            } else {
                setNotice('Certificates scanned, but no structured fields could be reliably extracted. Please enter details manually.')
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to extract details from certificates.')
        } finally {
            setExtracting(false)
        }
    }

    const handleAttachFiles = (slot: AttachedCertificateItem['slot'], fileList: FileList | null) => {
        if (!fileList || fileList.length === 0) return
        const incoming = Array.from(fileList).map((file, idx) => ({
            id: `${slot}-${file.name}-${Date.now()}-${idx}`,
            slot,
            file,
            detectedCategory: slot === 'registration' ? 'registration' : slot === 'bbbee' ? 'bbbee' : undefined,
            title: file.name.replace(/\.[^.]+$/, '')
        }))

        const merged =
            slot === 'tax_csd'
                ? [...attachedCerts, ...incoming].slice(0, 6)
                : [...attachedCerts.filter((item) => item.slot !== slot), ...incoming].slice(0, 6)

        setAttachedCerts(merged)
        void runCertificateExtraction(merged)
    }

    const removeAttachedCert = (id: string) => {
        setAttachedCerts((prev) => prev.filter((item) => item.id !== id))
    }

    const handleAddDirector = () => {
        setForm((prev) => ({
            ...prev,
            directors: [...prev.directors, { name: '', idNumber: '', role: 'Director' }]
        }))
    }

    const handleUpdateDirector = (idx: number, field: keyof DirectorRecord, val: string) => {
        setForm((prev) => {
            const next = [...prev.directors]
            const current = { ...next[idx] }
            if (field === 'ownershipPercent') {
                const parsed = Number.parseFloat(val)
                current.ownershipPercent = Number.isFinite(parsed) ? parsed : undefined
            } else {
                ;(current[field] as string) = val
            }
            next[idx] = current
            return { ...prev, directors: next }
        })
    }

    const handleRemoveDirector = (idx: number) => {
        setForm((prev) => ({
            ...prev,
            directors: prev.directors.filter((_, i) => i !== idx)
        }))
    }

    const validateMandatoryFields = (): string[] => {
        const missing: string[] = []
        if (!form.companyName.trim()) missing.push('Registered Legal Company Name')
        if (!form.registrationNumber.trim()) missing.push('CIPC Registration Number')
        if (!form.taxPin.trim()) missing.push('SARS Tax Compliance PIN')
        if (!form.csdNumber.trim()) missing.push('CSD Supplier Number')
        if (!form.bbbeeLevel.trim()) missing.push('B-BBEE Level')
        if (!form.contactEmail.trim()) missing.push('Official Contact Email')
        if (!form.contactPhone.trim()) missing.push('Official Contact Phone')
        if (!form.physicalAddress.trim()) missing.push('Physical Address')
        const effectivePostal = form.sameAsPhysical ? form.physicalAddress.trim() : form.postalAddress.trim()
        if (!effectivePostal) missing.push('Postal Address')
        return missing
    }

    const uploadAttachedCertificatesToVault = async (targetCompanyId: number) => {
        if (!saveCertsToVault || attachedCerts.length === 0) return 0
        let savedCount = 0
        for (const item of attachedCerts) {
            const fd = new FormData()
            fd.append('file', item.file)
            fd.append('companyId', String(targetCompanyId))
            fd.append(
                'category',
                item.detectedCategory || (item.slot === 'registration' ? 'registration' : item.slot === 'bbbee' ? 'bbbee' : 'other')
            )
            fd.append('title', item.title || item.file.name.replace(/\.[^.]+$/, ''))
            if (item.docNumber) fd.append('docNumber', item.docNumber)
            if (item.issueDate) fd.append('issueDate', item.issueDate)
            if (item.expiryDate) fd.append('expiryDate', item.expiryDate)

            await apiUploadWithProgress('/api/autom8/vault/documents', fd)
            savedCount += 1
        }
        return savedCount
    }

    const handleSubmitCompany = async (e: React.FormEvent) => {
        e.preventDefault()
        setError(null)
        setNotice(null)

        if (formLocked) {
            setShowUpgradePrompt(true)
            setError(
                `Your ${summary.subscriptionTier.toUpperCase()} plan allows up to 3 companies. Subscribe to Premium to add a 4th or more company.`
            )
            return
        }

        const missing = validateMandatoryFields()
        if (missing.length > 0) {
            setError(`Please complete all mandatory company fields: ${missing.join(', ')}.`)
            return
        }

        const effectivePostal = form.sameAsPhysical ? form.physicalAddress.trim() : form.postalAddress.trim()
        const cleanDirectors = form.directors.filter((d) => d.name.trim().length > 0)

        const payload = {
            companyName: form.companyName.trim(),
            tradingName: form.tradingName.trim(),
            registrationNumber: form.registrationNumber.trim(),
            taxPin: form.taxPin.trim(),
            taxComplianceStatus: form.taxComplianceStatus || 'pending',
            taxExpiryDate: form.taxExpiryDate.trim(),
            vatNumber: form.vatNumber.trim(),
            csdNumber: form.csdNumber.trim(),
            csdStatus: form.csdStatus || 'pending',
            bbbeeLevel: form.bbbeeLevel.trim(),
            bbbeeCertificateNumber: form.bbbeeCertificateNumber.trim(),
            bbbeeExpiryDate: form.bbbeeExpiryDate.trim(),
            cidbGrading: form.cidbGrading.trim(),
            contactEmail: form.contactEmail.trim(),
            contactPhone: form.contactPhone.trim(),
            physicalAddress: form.physicalAddress.trim(),
            postalAddress: effectivePostal,
            sameAsPhysical: form.sameAsPhysical,
            billingAddress: form.billingAddress.trim() || form.physicalAddress.trim(),
            directors: cleanDirectors
        }

        setSubmitting(true)
        try {
            if (isEditing && editingCompanyId) {
                const res = await apiRequest<{ company: CompanyProfile; summary: CompaniesSummary }>(
                    `/api/autom8/companies/${editingCompanyId}`,
                    {
                        method: 'PUT',
                        body: JSON.stringify(payload)
                    }
                )
                const savedDocs = await uploadAttachedCertificatesToVault(res.company.id)
                await onUpdated(res.summary)
                setAttachedCerts([])
                setExtractionMeta(null)
                setEditingCompanyId(null)
                setForm(emptyFormState())
                setNotice(
                    savedDocs > 0
                        ? `Updated "${res.company.companyName}" and stored ${savedDocs} certificate(s) in its Knowledge Vault.`
                        : `Updated "${res.company.companyName}" details.`
                )
            } else {
                const res = await apiRequest<{ company: CompanyProfile; summary: CompaniesSummary }>('/api/autom8/companies', {
                    method: 'POST',
                    body: JSON.stringify(payload)
                })
                const savedDocs = await uploadAttachedCertificatesToVault(res.company.id)
                await onUpdated(res.summary)
                setAttachedCerts([])
                setExtractionMeta(null)
                setForm(emptyFormState())
                setNotice(
                    savedDocs > 0
                        ? `Company "${res.company.companyName}" added, activated, and ${savedDocs} certificate(s) saved to its Knowledge Vault.`
                        : `Company "${res.company.companyName}" added and activated in your Knowledge Vault.`
                )
            }
        } catch (err) {
            const msg = err instanceof Error ? err.message : 'Failed to save company details.'
            setError(msg)
            if (msg.toLowerCase().includes('premium')) {
                setShowUpgradePrompt(true)
            }
        } finally {
            setSubmitting(false)
        }
    }

    const handleDeleteCompany = async (companyId: number) => {
        setError(null)
        setNotice(null)
        try {
            const res = await apiRequest<{ summary: CompaniesSummary }>(`/api/autom8/companies/${companyId}`, {
                method: 'DELETE'
            })
            if (editingCompanyId === companyId) {
                resetToAddMode()
            }
            await onUpdated(res.summary)
            setShowUpgradePrompt(res.summary.requiresPremiumForMore)
            setNotice('Company removed from account.')
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to remove company.')
        }
    }

    const handleSubscribeTier = async (tier: 'free' | 'pro' | 'team' | 'premium') => {
        setUpgrading(true)
        setError(null)
        setNotice(null)
        try {
            const next = await apiRequest<CompaniesSummary>('/api/autom8/subscription', {
                method: 'POST',
                body: JSON.stringify({ subscriptionTier: tier })
            })
            await onUpdated(next)
            setShowUpgradePrompt(next.requiresPremiumForMore)
            setNotice(
                tier === 'premium'
                    ? 'Subscribed to Autom8 Premium — 4+ unlimited company workspaces are now unlocked.'
                    : `Account plan updated to ${tier.toUpperCase()}.`
            )
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Subscription update failed.')
        } finally {
            setUpgrading(false)
        }
    }

    const regCert = attachedCerts.find((c) => c.slot === 'registration')
    const bbbeeCert = attachedCerts.find((c) => c.slot === 'bbbee')
    const supportCerts = attachedCerts.filter((c) => c.slot === 'tax_csd')

    return (
        <div
            className='fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4'
            role='dialog'
            aria-modal='true'
            aria-label='Manage Companies and Plan'
        >
            <div className='bg-white border border-[#E2E8F0] rounded-lg shadow-xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden'>
                <div className='px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between shrink-0'>
                    <div className='flex items-center gap-2'>
                        <Building2 className='w-4 h-4 text-[#0F766E]' />
                        <div>
                            <h3 className='font-display text-sm font-semibold text-[#0F172A]'>
                                Multi-Company Workspaces & Plan Entitlement
                            </h3>
                            <p className='text-[11px] text-[#64748B]'>
                                {isPremium
                                    ? `Premium Plan active · ${summary.currentCount} companies (Unlimited)`
                                    : `${summary.subscriptionTier.toUpperCase()} Plan · ${
                                          summary.currentCount
                                      } / 3 companies used (4+ requires Premium)`}
                            </p>
                        </div>
                    </div>
                    <button
                        type='button'
                        onClick={onClose}
                        aria-label='Close company manager'
                        className='p-1 text-[#64748B] hover:text-[#0F172A] cursor-pointer'
                    >
                        <X className='w-4 h-4' />
                    </button>
                </div>

                <div className='p-5 overflow-y-auto space-y-5'>
                    {notice && (
                        <div className='p-3 rounded-md border border-emerald-200 bg-emerald-50 text-xs text-emerald-800'>{notice}</div>
                    )}
                    {error && <div className='p-3 rounded-md border border-red-200 bg-red-50 text-xs text-red-700'>{error}</div>}

                    {/* Subscription Tier Banner & Premium Gate */}
                    <div
                        className={`rounded-lg border p-4 flex flex-wrap items-center justify-between gap-3 ${
                            limitReached || showUpgradePrompt ? 'border-amber-300 bg-amber-50/70' : 'border-[#E2E8F0] bg-[#F8FAFC]'
                        }`}
                    >
                        <div className='space-y-1 max-w-xl'>
                            <div className='flex items-center gap-2'>
                                <Crown className={`w-4 h-4 ${isPremium ? 'text-[#0F766E]' : 'text-amber-600'}`} />
                                <span className='text-xs font-semibold text-[#0F172A] uppercase tracking-wide'>
                                    Current Subscription: {summary.subscriptionTier} Plan
                                </span>
                            </div>
                            <p className='text-xs text-[#475569]'>
                                {isPremium
                                    ? 'You can create and manage 4 or more separate companies under your account, each with its own CIPC, SARS Tax PIN, CSD, B-BBEE Vault, and tender pipeline.'
                                    : limitReached
                                    ? 'You have reached the 3-company limit on your current plan. From the 4th company upward, you cannot stay on Pro — subscribe to Premium to add more companies.'
                                    : `You can add up to 3 companies on your ${summary.subscriptionTier.toUpperCase()} plan. Adding a 4th company requires upgrading to Premium.`}
                            </p>
                        </div>

                        <div className='flex items-center gap-2'>
                            {!isPremium ? (
                                <button
                                    type='button'
                                    disabled={upgrading}
                                    onClick={() => void handleSubscribeTier('premium')}
                                    className='inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-[#0F172A] hover:bg-[#1E293B] text-white text-xs font-medium cursor-pointer disabled:opacity-50'
                                >
                                    <Crown className='w-3.5 h-3.5 text-amber-300' />
                                    <span>{upgrading ? 'Upgrading...' : 'Subscribe to Premium'}</span>
                                </button>
                            ) : (
                                <button
                                    type='button'
                                    disabled={upgrading || summary.currentCount > 3}
                                    onClick={() => void handleSubscribeTier('pro')}
                                    title={
                                        summary.currentCount > 3
                                            ? 'Remove companies down to 3 or fewer before switching back to Pro'
                                            : 'Switch to Pro Plan (max 3 companies)'
                                    }
                                    className='px-3 py-1.5 rounded-md border border-[#CBD5E1] bg-white text-xs font-medium text-[#475569] hover:bg-[#F1F5F9] disabled:opacity-50 cursor-pointer'
                                >
                                    Switch to Pro (Max 3)
                                </button>
                            )}
                        </div>
                    </div>

                    {/* Registered Companies List */}
                    <div className='space-y-2'>
                        <h4 className='text-xs font-semibold uppercase tracking-wider text-[#64748B]'>
                            Companies Under Your Name ({summary.currentCount})
                        </h4>
                        <div className='divide-y divide-[#E2E8F0] border border-[#E2E8F0] rounded-lg'>
                            {summary.companies.map((comp, index) => {
                                const isActive = comp.id === summary.activeCompanyId
                                const isBeingEdited = comp.id === editingCompanyId
                                const missingMandatory =
                                    !comp.companyName ||
                                    !comp.registrationNumber ||
                                    !comp.taxPin ||
                                    !comp.csdNumber ||
                                    !comp.bbbeeLevel ||
                                    !comp.physicalAddress ||
                                    !comp.contactEmail
                                return (
                                    <div
                                        key={comp.id}
                                        className={`p-3 flex flex-wrap items-center justify-between gap-3 ${
                                            isBeingEdited ? 'bg-teal-50/50' : 'bg-white'
                                        }`}
                                    >
                                        <div className='min-w-0 flex-1'>
                                            <div className='flex flex-wrap items-center gap-2'>
                                                <span className='text-xs font-mono text-[#64748B]'>#{index + 1}</span>
                                                <span className='text-sm font-semibold text-[#0F172A] truncate'>
                                                    {comp.companyName || `Company Entity #${comp.id}`}
                                                </span>
                                                {isActive && (
                                                    <span className='inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10px] font-semibold'>
                                                        <ShieldCheck className='w-3 h-3' /> Active
                                                    </span>
                                                )}
                                                {missingMandatory && (
                                                    <span className='inline-flex items-center px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-medium'>
                                                        Incomplete Mandatory Details
                                                    </span>
                                                )}
                                            </div>
                                            <div className='text-xs text-[#64748B] mt-0.5'>
                                                CIPC: {comp.registrationNumber || 'Not set'} · Tax PIN: {comp.taxPin || 'Not set'} · CSD:{' '}
                                                {comp.csdNumber || 'Not set'} · B-BBEE: {comp.bbbeeLevel || 'Not set'}
                                            </div>
                                            {comp.physicalAddress && (
                                                <div className='text-[11px] text-[#64748B] mt-0.5 truncate'>
                                                    Physical: {comp.physicalAddress}
                                                </div>
                                            )}
                                        </div>

                                        <div className='flex items-center gap-1.5 shrink-0'>
                                            <button
                                                type='button'
                                                onClick={() => startEditingCompany(comp)}
                                                className='inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#CBD5E1] text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] cursor-pointer'
                                            >
                                                <Pencil className='w-3 h-3 text-[#475569]' />
                                                <span>Edit</span>
                                            </button>
                                            {!isActive && (
                                                <button
                                                    type='button'
                                                    onClick={() => void handleActivate(comp.id)}
                                                    className='inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#CBD5E1] text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] cursor-pointer'
                                                >
                                                    <Check className='w-3 h-3 text-[#0F766E]' />
                                                    <span>Switch</span>
                                                </button>
                                            )}
                                            {summary.companies.length > 1 && (
                                                <button
                                                    type='button'
                                                    onClick={() => void handleDeleteCompany(comp.id)}
                                                    aria-label={`Remove ${comp.companyName || `company ${comp.id}`}`}
                                                    className='p-1.5 rounded border border-[#E2E8F0] text-[#64748B] hover:text-red-700 hover:bg-red-50 cursor-pointer'
                                                >
                                                    <Trash2 className='w-3.5 h-3.5' />
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                )
                            })}
                        </div>
                    </div>

                    {/* Add / Edit Company Form */}
                    <form onSubmit={handleSubmitCompany} className='border border-[#E2E8F0] rounded-lg p-4 bg-[#F8FAFC] space-y-5'>
                        <div className='flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E2E8F0]'>
                            <div>
                                <h4 className='text-xs font-semibold uppercase tracking-wider text-[#0F172A] flex items-center gap-1.5'>
                                    {isEditing ? (
                                        <Pencil className='w-3.5 h-3.5 text-[#0F766E]' />
                                    ) : (
                                        <Plus className='w-3.5 h-3.5 text-[#0F766E]' />
                                    )}
                                    <span>
                                        {isEditing
                                            ? `Update Company Details (${form.companyName || `Entity #${editingCompanyId}`})`
                                            : 'Add Another Company Under Your Account'}
                                    </span>
                                </h4>
                                <p className='text-[11px] text-[#64748B] mt-0.5'>
                                    Fields marked with <span className='text-red-600 font-semibold'>*</span> are mandatory for SA tender
                                    compliance and auto-population.
                                </p>
                            </div>
                            <div className='flex items-center gap-2'>
                                {isEditing && !limitReached && (
                                    <button
                                        type='button'
                                        onClick={resetToAddMode}
                                        className='px-2.5 py-1 rounded border border-[#CBD5E1] bg-white text-[11px] font-medium text-[#475569] hover:bg-[#F1F5F9] cursor-pointer'
                                    >
                                        Switch to Add New Company
                                    </button>
                                )}
                                <span className='text-[11px] font-medium text-[#64748B]'>
                                    {isEditing
                                        ? `Editing #${editingCompanyId}`
                                        : limitReached
                                        ? 'Upgrade to Premium required for #4+'
                                        : `Slot #${summary.currentCount + 1}`}
                                </span>
                            </div>
                        </div>

                        {/* Certificate Auto-Find Zone */}
                        <div className='rounded-lg border border-teal-200 bg-white p-3.5 space-y-3'>
                            <div className='flex flex-wrap items-start justify-between gap-2'>
                                <div>
                                    <div className='flex items-center gap-1.5 text-xs font-semibold text-[#0F172A]'>
                                        <Sparkles className='w-3.5 h-3.5 text-[#0F766E]' />
                                        <span>Auto-Fill Details from Company Certificates (CoR 15 / CIPC & B-BBEE)</span>
                                    </div>
                                    <p className='text-[11px] text-[#64748B] mt-0.5'>
                                        Upload your CIPC Registration Certificate (CoR 14.3 / CoR 15), B-BBEE Certificate / Sworn Affidavit,
                                        and optional Tax PIN or CSD Summary to automatically extract company details.
                                    </p>
                                </div>
                                {attachedCerts.length > 0 && (
                                    <button
                                        type='button'
                                        disabled={extracting || formLocked}
                                        onClick={() => void runCertificateExtraction(attachedCerts)}
                                        className='inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#0F766E] hover:bg-[#0D9488] text-white text-[11px] font-medium disabled:opacity-50 cursor-pointer'
                                    >
                                        {extracting ? (
                                            <Loader2 className='w-3.5 h-3.5 animate-spin' />
                                        ) : (
                                            <Sparkles className='w-3.5 h-3.5' />
                                        )}
                                        <span>{extracting ? 'Extracting Details...' : 'Re-Scan Certificates'}</span>
                                    </button>
                                )}
                            </div>

                            <div className='grid grid-cols-1 sm:grid-cols-3 gap-2.5'>
                                {/* CoR 15 / CIPC Registration Upload */}
                                <div className='border border-dashed border-[#CBD5E1] rounded-md p-2.5 bg-[#F8FAFC]'>
                                    <label
                                        htmlFor='cert-cor15-input'
                                        className='block text-[11px] font-semibold text-[#0F172A] mb-1 cursor-pointer'
                                    >
                                        1. CoR 15 / CIPC Reg. Certificate
                                    </label>
                                    <input
                                        id='cert-cor15-input'
                                        type='file'
                                        accept='.pdf,.docx,.doc,.png,.jpg,.jpeg,.webp'
                                        disabled={formLocked || extracting}
                                        onChange={(e) => {
                                            handleAttachFiles('registration', e.target.files)
                                            e.target.value = ''
                                        }}
                                        className='block w-full text-[11px] text-[#475569] file:mr-2 file:py-1 file:px-2 file:rounded file:border-0 file:text-[11px] file:font-medium file:bg-[#0F766E]/10 file:text-[#0F766E] hover:file:bg-[#0F766E]/20 cursor-pointer disabled:opacity-50'
                                    />
                                    {regCert && (
                                        <div className='mt-1.5 flex items-center justify-between gap-1 text-[11px] text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200'>
                                            <span className='truncate flex items-center gap-1'>
                                                <FileCheck2 className='w-3 h-3 shrink-0' />
                                                <span className='truncate'>{regCert.file.name}</span>
                                            </span>
                                            <button
                                                type='button'
                                                onClick={() => removeAttachedCert(regCert.id)}
                                                aria-label={`Remove ${regCert.file.name}`}
                                                className='text-[#64748B] hover:text-red-700 cursor-pointer'
                                            >
                                                <X className='w-3 h-3' />
                                            </button>
                                        </div>
                                    )}
                                </div>

                                {/* B-BBEE Certificate / Sworn Affidavit Upload */}
                                <div className='border border-dashed border-[#CBD5E1] rounded-md p-2.5 bg-[#F8FAFC]'>
                                    <label
                                        htmlFor='cert-bbbee-input'
                                        className='block text-[11px] font-semibold text-[#0F172A] mb-1 cursor-pointer'
                                    >
                                        2. B-BBEE Cert / Sworn Affidavit
                                    </label>
                                    <input
                                        id='cert-bbbee-input'
                                        type='file'
                                        accept='.pdf,.docx,.doc,.png,.jpg,.jpeg,.webp'
                                        disabled={formLocked || extracting}
                                        onChange={(e) => {
                                            handleAttachFiles('bbbee', e.target.files)
                                            e.target.value = ''
                                        }}
                                        className='block w-full text-[11px] text-[#475569] file:mr-2 file:py-1 file:px-2 file:rounded file:border-0 file:text-[11px] file:font-medium file:bg-[#0F766E]/10 file:text-[#0F766E] hover:file:bg-[#0F766E]/20 cursor-pointer disabled:opacity-50'
                                    />
                                    {bbbeeCert && (
                                        <div className='mt-1.5 flex items-center justify-between gap-1 text-[11px] text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200'>
                                            <span className='truncate flex items-center gap-1'>
                                                <FileCheck2 className='w-3 h-3 shrink-0' />
                                                <span className='truncate'>{bbbeeCert.file.name}</span>
                                            </span>
                                            <button
                                                type='button'
                                                onClick={() => removeAttachedCert(bbbeeCert.id)}
                                                aria-label={`Remove ${bbbeeCert.file.name}`}
                                                className='text-[#64748B] hover:text-red-700 cursor-pointer'
                                            >
                                                <X className='w-3 h-3' />
                                            </button>
                                        </div>
                                    )}
                                </div>

                                {/* Optional SARS Tax PIN / CSD Report Upload */}
                                <div className='border border-dashed border-[#CBD5E1] rounded-md p-2.5 bg-[#F8FAFC]'>
                                    <label
                                        htmlFor='cert-tax-csd-input'
                                        className='block text-[11px] font-semibold text-[#0F172A] mb-1 cursor-pointer'
                                    >
                                        3. Optional: Tax PIN / CSD Report
                                    </label>
                                    <input
                                        id='cert-tax-csd-input'
                                        type='file'
                                        multiple
                                        accept='.pdf,.docx,.doc,.png,.jpg,.jpeg,.webp'
                                        disabled={formLocked || extracting}
                                        onChange={(e) => {
                                            handleAttachFiles('tax_csd', e.target.files)
                                            e.target.value = ''
                                        }}
                                        className='block w-full text-[11px] text-[#475569] file:mr-2 file:py-1 file:px-2 file:rounded file:border-0 file:text-[11px] file:font-medium file:bg-[#0F766E]/10 file:text-[#0F766E] hover:file:bg-[#0F766E]/20 cursor-pointer disabled:opacity-50'
                                    />
                                    {supportCerts.length > 0 && (
                                        <div className='mt-1.5 space-y-1'>
                                            {supportCerts.map((sc) => (
                                                <div
                                                    key={sc.id}
                                                    className='flex items-center justify-between gap-1 text-[11px] text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200'
                                                >
                                                    <span className='truncate flex items-center gap-1'>
                                                        <Upload className='w-3 h-3 shrink-0' />
                                                        <span className='truncate'>{sc.file.name}</span>
                                                    </span>
                                                    <button
                                                        type='button'
                                                        onClick={() => removeAttachedCert(sc.id)}
                                                        aria-label={`Remove ${sc.file.name}`}
                                                        className='text-[#64748B] hover:text-red-700 cursor-pointer'
                                                    >
                                                        <X className='w-3 h-3' />
                                                    </button>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            </div>

                            {extracting && (
                                <div className='flex items-center gap-2 text-xs text-[#0F766E] bg-teal-50 border border-teal-200 px-3 py-2 rounded'>
                                    <Loader2 className='w-3.5 h-3.5 animate-spin' />
                                    <span>Reading uploaded certificates (CoR 15 / B-BBEE / Tax / CSD) and auto-filling fields...</span>
                                </div>
                            )}

                            {extractionMeta && !extracting && (
                                <div className='text-[11px] bg-slate-50 border border-[#E2E8F0] rounded p-2.5 space-y-1'>
                                    <div className='flex items-center justify-between font-semibold text-[#0F172A]'>
                                        <span>Extraction Summary ({Math.round(extractionMeta.confidence * 100)}% confidence)</span>
                                        {extractionMeta.filledFields.length > 0 && (
                                            <span className='text-[#0F766E]'>{extractionMeta.filledFields.length} field(s) populated</span>
                                        )}
                                    </div>
                                    {extractionMeta.filledFields.length > 0 && (
                                        <div className='text-[#475569]'>Populated: {extractionMeta.filledFields.join(', ')}</div>
                                    )}
                                    {extractionMeta.notes.length > 0 && (
                                        <ul className='list-disc list-inside text-[#64748B] space-y-0.5'>
                                            {extractionMeta.notes.map((note, idx) => (
                                                <li key={idx}>{note}</li>
                                            ))}
                                        </ul>
                                    )}
                                </div>
                            )}

                            {attachedCerts.length > 0 && (
                                <div className='flex items-center gap-2 pt-1'>
                                    <input
                                        id='save-certs-to-vault'
                                        type='checkbox'
                                        checked={saveCertsToVault}
                                        disabled={formLocked}
                                        onChange={(e) => setSaveCertsToVault(e.target.checked)}
                                        className='rounded border-[#CBD5E1] text-[#0F766E] focus:ring-[#0F766E]'
                                    />
                                    <label htmlFor='save-certs-to-vault' className='text-xs text-[#334155] cursor-pointer'>
                                        Automatically save attached certificates into this company&apos;s Knowledge Vault upon submit
                                    </label>
                                </div>
                            )}
                        </div>

                        {/* Mandatory Corporate Registration, Tax, CSD & B-BBEE */}
                        <div className='space-y-3'>
                            <h5 className='text-[11px] font-semibold uppercase tracking-wider text-[#475569]'>
                                Mandatory Corporate, SARS, CSD & B-BBEE Details
                            </h5>
                            <div className='grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3'>
                                <div>
                                    <label htmlFor='new-comp-name' className='block text-xs font-medium text-[#475569] mb-1'>
                                        Registered Legal Company Name <span className='text-red-600'>*</span>
                                    </label>
                                    <input
                                        id='new-comp-name'
                                        type='text'
                                        required
                                        value={form.companyName}
                                        onChange={(e) => setForm({ ...form, companyName: e.target.value })}
                                        placeholder='e.g. Mbuyiselo Infrastructure (Pty) Ltd'
                                        disabled={formLocked}
                                        className='w-full px-3 py-1.5 text-xs border border-[#E2E8F0] rounded-md bg-white disabled:bg-slate-100'
                                    />
                                </div>
                                <div>
                                    <label htmlFor='new-comp-trading' className='block text-xs font-medium text-[#475569] mb-1'>
                                        Trading Name
                                    </label>
                                    <input
                                        id='new-comp-trading'
                                        type='text'
                                        value={form.tradingName}
                                        onChange={(e) => setForm({ ...form, tradingName: e.target.value })}
                                        placeholder='Optional trading name'
                                        disabled={formLocked}
                                        className='w-full px-3 py-1.5 text-xs border border-[#E2E8F0] rounded-md bg-white disabled:bg-slate-100'
                                    />
                                </div>
                                <div>
                                    <label htmlFor='new-comp-reg' className='block text-xs font-medium text-[#475569] mb-1'>
                                        CIPC Registration Number <span className='text-red-600'>*</span>
                                    </label>
                                    <input
                                        id='new-comp-reg'
                                        type='text'
                                        required
                                        value={form.registrationNumber}
                                        onChange={(e) => setForm({ ...form, registrationNumber: e.target.value })}
                                        placeholder='e.g. 2024/654321/07'
                                        disabled={formLocked}
                                        className='w-full px-3 py-1.5 text-xs border border-[#E2E8F0] rounded-md bg-white disabled:bg-slate-100'
                                    />
                                </div>
                                <div>
                                    <label htmlFor='new-comp-tax-pin' className='block text-xs font-medium text-[#475569] mb-1'>
                                        SARS Tax Compliance PIN <span className='text-red-600'>*</span>
                                    </label>
                                    <input
                                        id='new-comp-tax-pin'
                                        type='text'
                                        required
                                        value={form.taxPin}
                                        onChange={(e) => setForm({ ...form, taxPin: e.target.value })}
                                        placeholder='e.g. 9012345678 / TCS PIN'
                                        disabled={formLocked}
                                        className='w-full px-3 py-1.5 text-xs border border-[#E2E8F0] rounded-md bg-white disabled:bg-slate-100'
                                    />
                                </div>
                                <div>
                                    <label htmlFor='new-comp-tax-status' className='block text-xs font-medium text-[#475569] mb-1'>
                                        Tax Compliance Status
                                    </label>
                                    <select
                                        id='new-comp-tax-status'
                                        value={form.taxComplianceStatus}
                                        onChange={(e) => setForm({ ...form, taxComplianceStatus: e.target.value })}
                                        disabled={formLocked}
                                        className='w-full px-3 py-1.5 text-xs border border-[#E2E8F0] rounded-md bg-white disabled:bg-slate-100'
                                    >
                                        <option value='compliant'>Compliant</option>
                                        <option value='pending'>Pending Verification</option>
                                        <option value='non_compliant'>Non-Compliant</option>
                                    </select>
                                </div>
                                <div>
                                    <label htmlFor='new-comp-tax-expiry' className='block text-xs font-medium text-[#475569] mb-1'>
                                        Tax PIN Expiry Date
                                    </label>
                                    <input
                                        id='new-comp-tax-expiry'
                                        type='date'
                                        value={form.taxExpiryDate}
                                        onChange={(e) => setForm({ ...form, taxExpiryDate: e.target.value })}
                                        disabled={formLocked}
                                        className='w-full px-3 py-1.5 text-xs border border-[#E2E8F0] rounded-md bg-white disabled:bg-slate-100'
                                    />
                                </div>
                                <div>
                                    <label htmlFor='new-comp-csd' className='block text-xs font-medium text-[#475569] mb-1'>
                                        CSD Supplier Number <span className='text-red-600'>*</span>
                                    </label>
                                    <input
                                        id='new-comp-csd'
                                        type='text'
                                        required
                                        value={form.csdNumber}
                                        onChange={(e) => setForm({ ...form, csdNumber: e.target.value })}
                                        placeholder='e.g. MAAA0987654'
                                        disabled={formLocked}
                                        className='w-full px-3 py-1.5 text-xs border border-[#E2E8F0] rounded-md bg-white disabled:bg-slate-100'
                                    />
                                </div>
                                <div>
                                    <label htmlFor='new-comp-csd-status' className='block text-xs font-medium text-[#475569] mb-1'>
                                        CSD Status
                                    </label>
                                    <select
                                        id='new-comp-csd-status'
                                        value={form.csdStatus}
                                        onChange={(e) => setForm({ ...form, csdStatus: e.target.value })}
                                        disabled={formLocked}
                                        className='w-full px-3 py-1.5 text-xs border border-[#E2E8F0] rounded-md bg-white disabled:bg-slate-100'
                                    >
                                        <option value='active'>Active & Tax Compliant</option>
                                        <option value='pending'>Pending</option>
                                        <option value='suspended'>Suspended / Non-Compliant</option>
                                    </select>
                                </div>
                                <div>
                                    <label htmlFor='new-comp-vat' className='block text-xs font-medium text-[#475569] mb-1'>
                                        VAT Registration Number
                                    </label>
                                    <input
                                        id='new-comp-vat'
                                        type='text'
                                        value={form.vatNumber}
                                        onChange={(e) => setForm({ ...form, vatNumber: e.target.value })}
                                        placeholder='e.g. 4012345678 (if VAT registered)'
                                        disabled={formLocked}
                                        className='w-full px-3 py-1.5 text-xs border border-[#E2E8F0] rounded-md bg-white disabled:bg-slate-100'
                                    />
                                </div>
                                <div>
                                    <label htmlFor='new-comp-bbbee' className='block text-xs font-medium text-[#475569] mb-1'>
                                        B-BBEE Level <span className='text-red-600'>*</span>
                                    </label>
                                    <input
                                        id='new-comp-bbbee'
                                        type='text'
                                        required
                                        value={form.bbbeeLevel}
                                        onChange={(e) => setForm({ ...form, bbbeeLevel: e.target.value })}
                                        placeholder='e.g. Level 1 EME (135%)'
                                        disabled={formLocked}
                                        className='w-full px-3 py-1.5 text-xs border border-[#E2E8F0] rounded-md bg-white disabled:bg-slate-100'
                                    />
                                </div>
                                <div>
                                    <label htmlFor='new-comp-bbbee-cert' className='block text-xs font-medium text-[#475569] mb-1'>
                                        B-BBEE Cert / Affidavit No.
                                    </label>
                                    <input
                                        id='new-comp-bbbee-cert'
                                        type='text'
                                        value={form.bbbeeCertificateNumber}
                                        onChange={(e) => setForm({ ...form, bbbeeCertificateNumber: e.target.value })}
                                        placeholder='Certificate or affidavit ref'
                                        disabled={formLocked}
                                        className='w-full px-3 py-1.5 text-xs border border-[#E2E8F0] rounded-md bg-white disabled:bg-slate-100'
                                    />
                                </div>
                                <div>
                                    <label htmlFor='new-comp-bbbee-expiry' className='block text-xs font-medium text-[#475569] mb-1'>
                                        B-BBEE Expiry Date
                                    </label>
                                    <input
                                        id='new-comp-bbbee-expiry'
                                        type='date'
                                        value={form.bbbeeExpiryDate}
                                        onChange={(e) => setForm({ ...form, bbbeeExpiryDate: e.target.value })}
                                        disabled={formLocked}
                                        className='w-full px-3 py-1.5 text-xs border border-[#E2E8F0] rounded-md bg-white disabled:bg-slate-100'
                                    />
                                </div>
                                <div>
                                    <label htmlFor='new-comp-cidb' className='block text-xs font-medium text-[#475569] mb-1'>
                                        CIDB Grading
                                    </label>
                                    <input
                                        id='new-comp-cidb'
                                        type='text'
                                        value={form.cidbGrading}
                                        onChange={(e) => setForm({ ...form, cidbGrading: e.target.value })}
                                        placeholder='e.g. 6CE PE / 5GB'
                                        disabled={formLocked}
                                        className='w-full px-3 py-1.5 text-xs border border-[#E2E8F0] rounded-md bg-white disabled:bg-slate-100'
                                    />
                                </div>
                                <div>
                                    <label htmlFor='new-comp-email' className='block text-xs font-medium text-[#475569] mb-1'>
                                        Official Contact Email <span className='text-red-600'>*</span>
                                    </label>
                                    <input
                                        id='new-comp-email'
                                        type='email'
                                        required
                                        value={form.contactEmail}
                                        onChange={(e) => setForm({ ...form, contactEmail: e.target.value })}
                                        placeholder='tenders@company.co.za'
                                        disabled={formLocked}
                                        className='w-full px-3 py-1.5 text-xs border border-[#E2E8F0] rounded-md bg-white disabled:bg-slate-100'
                                    />
                                </div>
                                <div>
                                    <label htmlFor='new-comp-phone' className='block text-xs font-medium text-[#475569] mb-1'>
                                        Official Contact Phone <span className='text-red-600'>*</span>
                                    </label>
                                    <input
                                        id='new-comp-phone'
                                        type='text'
                                        required
                                        value={form.contactPhone}
                                        onChange={(e) => setForm({ ...form, contactPhone: e.target.value })}
                                        placeholder='+27 11 000 0000'
                                        disabled={formLocked}
                                        className='w-full px-3 py-1.5 text-xs border border-[#E2E8F0] rounded-md bg-white disabled:bg-slate-100'
                                    />
                                </div>
                            </div>
                        </div>

                        {/* Mandatory Physical & Postal Addresses */}
                        <div className='space-y-3 pt-2 border-t border-[#E2E8F0]'>
                            <div className='flex flex-wrap items-center justify-between gap-2'>
                                <h5 className='text-[11px] font-semibold uppercase tracking-wider text-[#475569]'>
                                    Registered Physical & Postal Addresses
                                </h5>
                                <div className='flex items-center gap-2'>
                                    <input
                                        id='new-comp-same-postal'
                                        type='checkbox'
                                        checked={form.sameAsPhysical}
                                        disabled={formLocked}
                                        onChange={(e) => handleToggleSameAsPhysical(e.target.checked)}
                                        className='rounded border-[#CBD5E1] text-[#0F766E] focus:ring-[#0F766E]'
                                    />
                                    <label htmlFor='new-comp-same-postal' className='text-xs font-medium text-[#0F172A] cursor-pointer'>
                                        Derive Postal Address from Physical Address
                                    </label>
                                </div>
                            </div>

                            <div className='grid grid-cols-1 sm:grid-cols-2 gap-3'>
                                <div>
                                    <label htmlFor='new-comp-physical' className='block text-xs font-medium text-[#475569] mb-1'>
                                        Physical / Registered Business Address <span className='text-red-600'>*</span>
                                    </label>
                                    <textarea
                                        id='new-comp-physical'
                                        rows={3}
                                        required
                                        value={form.physicalAddress}
                                        onChange={(e) => handlePhysicalAddressChange(e.target.value)}
                                        placeholder='Street number & name, suburb, city, province, postal code'
                                        disabled={formLocked}
                                        className='w-full px-3 py-1.5 text-xs border border-[#E2E8F0] rounded-md bg-white disabled:bg-slate-100'
                                    />
                                </div>
                                <div>
                                    <div className='flex items-center justify-between mb-1'>
                                        <label htmlFor='new-comp-postal' className='block text-xs font-medium text-[#475569]'>
                                            Postal Address <span className='text-red-600'>*</span>
                                        </label>
                                        {form.sameAsPhysical && (
                                            <span className='text-[10px] font-medium text-[#0F766E] bg-teal-50 border border-teal-200 px-1.5 py-0.5 rounded'>
                                                Derived from Physical Address
                                            </span>
                                        )}
                                    </div>
                                    <textarea
                                        id='new-comp-postal'
                                        rows={3}
                                        required
                                        readOnly={form.sameAsPhysical}
                                        value={form.sameAsPhysical ? form.physicalAddress : form.postalAddress}
                                        onChange={(e) => setForm({ ...form, postalAddress: e.target.value })}
                                        placeholder='P.O. Box or street address for postal correspondence'
                                        disabled={formLocked}
                                        className={`w-full px-3 py-1.5 text-xs border border-[#E2E8F0] rounded-md ${
                                            form.sameAsPhysical ? 'bg-slate-100 text-[#475569]' : 'bg-white'
                                        } disabled:bg-slate-100`}
                                    />
                                </div>
                            </div>
                        </div>

                        {/* Directors (Auto-populated from CoR 15 / CIPC or manually added) */}
                        <div className='space-y-2 pt-2 border-t border-[#E2E8F0]'>
                            <div className='flex items-center justify-between'>
                                <h5 className='text-[11px] font-semibold uppercase tracking-wider text-[#475569]'>
                                    Company Directors / Members ({form.directors.length})
                                </h5>
                                <button
                                    type='button'
                                    disabled={formLocked}
                                    onClick={handleAddDirector}
                                    className='inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#CBD5E1] bg-white text-[11px] font-medium text-[#0F172A] hover:bg-[#F1F5F9] cursor-pointer disabled:opacity-50'
                                >
                                    <UserPlus className='w-3 h-3 text-[#0F766E]' />
                                    <span>Add Director</span>
                                </button>
                            </div>

                            {form.directors.length === 0 ? (
                                <p className='text-[11px] text-[#64748B]'>
                                    Upload a CoR 15 / CIPC Registration Certificate above to auto-populate directors, or add manually.
                                </p>
                            ) : (
                                <div className='space-y-2'>
                                    {form.directors.map((dir, idx) => (
                                        <div
                                            key={idx}
                                            className='grid grid-cols-1 sm:grid-cols-12 gap-2 items-end bg-white p-2 rounded border border-[#E2E8F0]'
                                        >
                                            <div className='sm:col-span-4'>
                                                <label
                                                    htmlFor={`dir-name-${idx}`}
                                                    className='block text-[10px] font-medium text-[#64748B] mb-0.5'
                                                >
                                                    Full Name
                                                </label>
                                                <input
                                                    id={`dir-name-${idx}`}
                                                    type='text'
                                                    value={dir.name}
                                                    onChange={(e) => handleUpdateDirector(idx, 'name', e.target.value)}
                                                    placeholder='Director full name'
                                                    disabled={formLocked}
                                                    className='w-full px-2 py-1 text-xs border border-[#E2E8F0] rounded'
                                                />
                                            </div>
                                            <div className='sm:col-span-3'>
                                                <label
                                                    htmlFor={`dir-id-${idx}`}
                                                    className='block text-[10px] font-medium text-[#64748B] mb-0.5'
                                                >
                                                    ID / Passport No.
                                                </label>
                                                <input
                                                    id={`dir-id-${idx}`}
                                                    type='text'
                                                    value={dir.idNumber || ''}
                                                    onChange={(e) => handleUpdateDirector(idx, 'idNumber', e.target.value)}
                                                    placeholder='RSA ID Number'
                                                    disabled={formLocked}
                                                    className='w-full px-2 py-1 text-xs border border-[#E2E8F0] rounded'
                                                />
                                            </div>
                                            <div className='sm:col-span-2'>
                                                <label
                                                    htmlFor={`dir-role-${idx}`}
                                                    className='block text-[10px] font-medium text-[#64748B] mb-0.5'
                                                >
                                                    Role
                                                </label>
                                                <input
                                                    id={`dir-role-${idx}`}
                                                    type='text'
                                                    value={dir.role || ''}
                                                    onChange={(e) => handleUpdateDirector(idx, 'role', e.target.value)}
                                                    placeholder='Director'
                                                    disabled={formLocked}
                                                    className='w-full px-2 py-1 text-xs border border-[#E2E8F0] rounded'
                                                />
                                            </div>
                                            <div className='sm:col-span-2'>
                                                <label
                                                    htmlFor={`dir-own-${idx}`}
                                                    className='block text-[10px] font-medium text-[#64748B] mb-0.5'
                                                >
                                                    Ownership %
                                                </label>
                                                <input
                                                    id={`dir-own-${idx}`}
                                                    type='number'
                                                    min={0}
                                                    max={100}
                                                    value={dir.ownershipPercent ?? ''}
                                                    onChange={(e) => handleUpdateDirector(idx, 'ownershipPercent', e.target.value)}
                                                    placeholder='%'
                                                    disabled={formLocked}
                                                    className='w-full px-2 py-1 text-xs border border-[#E2E8F0] rounded'
                                                />
                                            </div>
                                            <div className='sm:col-span-1 flex justify-end'>
                                                <button
                                                    type='button'
                                                    onClick={() => handleRemoveDirector(idx)}
                                                    aria-label={`Remove director ${dir.name || idx + 1}`}
                                                    disabled={formLocked}
                                                    className='p-1.5 rounded border border-[#E2E8F0] text-[#64748B] hover:text-red-700 hover:bg-red-50 cursor-pointer'
                                                >
                                                    <Trash2 className='w-3.5 h-3.5' />
                                                </button>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>

                        <div className='flex justify-end pt-2 border-t border-[#E2E8F0]'>
                            {formLocked ? (
                                <button
                                    type='button'
                                    disabled={upgrading}
                                    onClick={() => void handleSubscribeTier('premium')}
                                    className='inline-flex items-center gap-1.5 px-4 py-1.5 rounded-md bg-[#0F172A] hover:bg-[#1E293B] text-white text-xs font-medium cursor-pointer'
                                >
                                    <Crown className='w-3.5 h-3.5 text-amber-300' />
                                    <span>{upgrading ? 'Upgrading...' : 'Subscribe to Premium to Add 4th+ Company'}</span>
                                </button>
                            ) : (
                                <button
                                    type='submit'
                                    disabled={submitting || extracting}
                                    className='inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-[#0F766E] hover:bg-[#0D9488] text-white text-xs font-medium disabled:opacity-50 cursor-pointer'
                                >
                                    {submitting ? <Loader2 className='w-3.5 h-3.5 animate-spin' /> : <Plus className='w-3.5 h-3.5' />}
                                    <span>
                                        {submitting
                                            ? 'Saving Company & Certificates...'
                                            : isEditing
                                            ? 'Save Company Details'
                                            : 'Add & Switch to Company'}
                                    </span>
                                </button>
                            )}
                        </div>
                    </form>
                </div>
            </div>
        </div>
    )
}

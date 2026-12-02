import { Router } from 'express'
import multer from 'multer'
import { type AuthRequest } from '../middleware/auth.ts'
import {
    createDeadline,
    generateIcsCalendar,
    generateWinLossRetrospective,
    getCommandOverview,
    getSubmissionWorkspace,
    listNotifications,
    listOutcomesAndAnalytics,
    markAllNotificationsRead,
    markNotificationRead,
    recordHumanSubmissionReceipt,
    syncDeadlinesFromTendersAndVault,
    updateDeadlineStatus,
    upsertTenderOutcome
} from '../services/commandCentreService.ts'
import {
    createSavedSearch,
    deleteSavedSearch,
    generateDailyDigest,
    importDiscoveredToPipeline,
    ingestDiscoveryNotice,
    listDiscoveredTenders,
    listSavedSearches,
    rescoreDiscoveryFeed,
    toggleBookmarkDiscoveredTender
} from '../services/discoveryService.ts'
import { getJvWorkspace, removeJvPartner, updateJvConsortium, upsertJvPartner } from '../services/jvService.ts'
import {
    extractPricingFromTender,
    getOrCreatePricingSchedule,
    logSupplierQuoteRequest,
    savePricingSchedule,
    scoutMarketPrices
} from '../services/pricingService.ts'
import {
    adaptLibrarySectionToTender,
    deleteProposalSection,
    generateProposalSection,
    listProposalSections,
    PROPOSAL_SECTION_TYPES,
    updateProposalSection
} from '../services/proposalService.ts'
import {
    createSafetyFile,
    deleteSafetyFile,
    draftSafetySectionWithAi,
    generateSafetyFilePdfBuffer,
    getOrCreateTenderSafetyFile,
    getSafetyFileById,
    importExpertOhsTemplates,
    listSafetyFiles,
    suggestHazardsWithAi,
    updateSafetyFile
} from '../services/safetyFileService.ts'
import { createRateLimiter, sanitizeErrorMessage } from '../lib/security.ts'
import {
    createCompanyProfile,
    deleteCompanyProfile,
    detectMasterDataConflicts,
    extractCompanyDetailsFromCertificates,
    getComplianceExpiryRadar,
    listUserCompanies,
    PlanUpgradeRequiredError,
    switchActiveCompany,
    updateCompanyProfile,
    updateComplianceTaskStatus,
    updateSubscriptionTier
} from '../services/vaultService.ts'

function parseId(raw: string | string[] | undefined): number {
    const val = Array.isArray(raw) ? raw[0] : raw
    if (!val || !/^\d{1,12}$/.test(val)) {
        throw new Error('Invalid numeric identifier.')
    }
    const num = Number.parseInt(val, 10)
    if (!Number.isFinite(num) || num <= 0) {
        throw new Error('Invalid numeric identifier.')
    }
    return num
}

export const suiteRouter = Router()

const certUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 25 * 1024 * 1024, files: 6 },
    fileFilter: (_req, file, cb) => {
        const extOk = /\.(pdf|docx|doc|txt|md|csv|png|jpg|jpeg|webp)$/i.test(file.originalname)
        if (extOk || file.mimetype === 'application/pdf' || file.mimetype.startsWith('image/')) {
            cb(null, true)
        } else {
            cb(new Error(`Unsupported certificate file type: ${file.originalname}`))
        }
    }
})

const certExtractRateLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 20,
    keyPrefix: 'company-cert-extract',
    message: 'Too many certificate extraction requests. Please wait a minute and try again.'
})

// ── Multi-Company Accounts & Subscription Plan Gates ──────────────────────────

suiteRouter.get('/companies', async (req: AuthRequest, res) => {
    try {
        const data = await listUserCompanies(req.user!.uid)
        res.json(data)
    } catch (error) {
        res.status(500).json({ error: sanitizeErrorMessage(error, 'Failed to load companies') })
    }
})

suiteRouter.post('/companies/extract-certificates', certExtractRateLimiter, certUpload.array('files', 6), async (req: AuthRequest, res) => {
    try {
        const uploadedFiles = (req.files as Express.Multer.File[]) || []
        if (uploadedFiles.length === 0) {
            res.status(400).json({ error: 'Please attach at least one certificate (CoR 15, CIPC, or B-BBEE).' })
            return
        }

        let hints: string[] = []
        if (typeof req.body?.hints === 'string') {
            try {
                const parsedHints = JSON.parse(req.body.hints)
                if (Array.isArray(parsedHints)) {
                    hints = parsedHints.map((h) => String(h || 'auto'))
                }
            } catch {
                hints = []
            }
        }

        const result = await extractCompanyDetailsFromCertificates({
            files: uploadedFiles.map((file, idx) => ({
                buffer: file.buffer,
                originalname: file.originalname,
                mimetype: file.mimetype,
                hintCategory: hints[idx] || 'auto'
            }))
        })

        res.json(result)
    } catch (error) {
        res.status(400).json({ error: sanitizeErrorMessage(error, 'Certificate extraction failed') })
    }
})

suiteRouter.post('/companies', async (req: AuthRequest, res) => {
    try {
        const created = await createCompanyProfile(req.user!.uid, req.user!.email || req.user!.uid, req.body || {})
        const summary = await listUserCompanies(req.user!.uid)
        res.status(201).json({ company: created, summary })
    } catch (error) {
        if (error instanceof PlanUpgradeRequiredError) {
            res.status(403).json({
                error: error.message,
                code: error.code,
                currentCount: error.currentCount,
                maxAllowed: error.maxAllowed,
                currentTier: error.currentTier
            })
            return
        }
        res.status(400).json({ error: sanitizeErrorMessage(error, 'Failed to add company') })
    }
})

suiteRouter.put('/companies/:id', async (req: AuthRequest, res) => {
    try {
        const companyId = parseId(req.params.id)
        const updated = await updateCompanyProfile(req.user!.uid, req.user!.email || req.user!.uid, req.body || {}, companyId)
        const summary = await listUserCompanies(req.user!.uid)
        res.json({ company: updated, summary })
    } catch (error) {
        res.status(400).json({ error: sanitizeErrorMessage(error, 'Failed to update company details') })
    }
})

suiteRouter.post('/companies/:id/activate', async (req: AuthRequest, res) => {
    try {
        const company = await switchActiveCompany(req.user!.uid, req.user!.email || req.user!.uid, parseId(req.params.id))
        const summary = await listUserCompanies(req.user!.uid)
        res.json({ company, summary })
    } catch (error) {
        res.status(404).json({ error: sanitizeErrorMessage(error, 'Company not found') })
    }
})

suiteRouter.delete('/companies/:id', async (req: AuthRequest, res) => {
    try {
        await deleteCompanyProfile(req.user!.uid, req.user!.email || req.user!.uid, parseId(req.params.id))
        const summary = await listUserCompanies(req.user!.uid)
        res.json({ success: true, summary })
    } catch (error) {
        res.status(400).json({ error: sanitizeErrorMessage(error, 'Failed to delete company') })
    }
})

suiteRouter.post('/subscription', async (req: AuthRequest, res) => {
    try {
        const tier = String(req.body?.subscriptionTier || '')
        const summary = await updateSubscriptionTier(req.user!.uid, req.user!.email || req.user!.uid, tier)
        res.json(summary)
    } catch (error) {
        res.status(400).json({ error: sanitizeErrorMessage(error, 'Subscription update failed') })
    }
})

// ── Command Overview & Notifications ──────────────────────────────────────────

suiteRouter.get('/overview', async (req: AuthRequest, res) => {
    try {
        const data = await getCommandOverview(req.user!.uid, req.user!.email || req.user!.uid)
        res.json(data)
    } catch (error) {
        res.status(500).json({ error: sanitizeErrorMessage(error, 'Failed to load command overview') })
    }
})

suiteRouter.get('/notifications', async (req: AuthRequest, res) => {
    try {
        const rows = await listNotifications(req.user!.uid)
        res.json(rows)
    } catch (error) {
        res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load notifications' })
    }
})

suiteRouter.post('/notifications/:id/read', async (req: AuthRequest, res) => {
    try {
        const updated = await markNotificationRead(req.user!.uid, parseId(req.params.id))
        res.json(updated)
    } catch (error) {
        res.status(400).json({ error: error instanceof Error ? error.message : 'Failed to mark notification read' })
    }
})

suiteRouter.post('/notifications/read-all', async (req: AuthRequest, res) => {
    try {
        await markAllNotificationsRead(req.user!.uid)
        res.json({ success: true })
    } catch (error) {
        res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to mark notifications read' })
    }
})

// ── Tender Discovery Engine ───────────────────────────────────────────────────

suiteRouter.get('/discovery', async (req: AuthRequest, res) => {
    try {
        const [feed, savedSearches] = await Promise.all([listDiscoveredTenders(req.user!.uid), listSavedSearches(req.user!.uid)])
        res.json({ feed, savedSearches })
    } catch (error) {
        res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load discovery feed' })
    }
})

suiteRouter.post('/discovery/rescore', async (req: AuthRequest, res) => {
    try {
        const feed = await rescoreDiscoveryFeed(req.user!.uid)
        res.json(feed)
    } catch (error) {
        res.status(500).json({ error: error instanceof Error ? error.message : 'Rescore failed' })
    }
})

suiteRouter.post('/discovery/ingest', async (req: AuthRequest, res) => {
    try {
        if (!req.body?.title || !req.body?.referenceNumber || !req.body?.buyer || !req.body?.closingDate) {
            res.status(400).json({ error: 'Title, referenceNumber, buyer, and closingDate are required.' })
            return
        }
        const result = await ingestDiscoveryNotice({
            userId: req.user!.uid,
            actorEmail: req.user!.email || req.user!.uid,
            title: String(req.body.title),
            referenceNumber: String(req.body.referenceNumber),
            buyer: String(req.body.buyer),
            sector: req.body.sector ? String(req.body.sector) : undefined,
            province: req.body.province ? String(req.body.province) : undefined,
            tenderType: req.body.tenderType ? String(req.body.tenderType) : undefined,
            sourcePortal: req.body.sourcePortal ? String(req.body.sourcePortal) : undefined,
            cidbRequired: req.body.cidbRequired ? String(req.body.cidbRequired) : undefined,
            estimatedValue: req.body.estimatedValue ? String(req.body.estimatedValue) : undefined,
            closingDate: String(req.body.closingDate),
            briefingDate: req.body.briefingDate ? String(req.body.briefingDate) : undefined,
            summary: req.body.summary ? String(req.body.summary) : undefined,
            amendmentStatus: req.body.amendmentStatus ? String(req.body.amendmentStatus) : undefined,
            amendmentNotes: req.body.amendmentNotes ? String(req.body.amendmentNotes) : undefined
        })
        res.status(201).json(result)
    } catch (error) {
        res.status(400).json({ error: error instanceof Error ? error.message : 'Ingest failed' })
    }
})

suiteRouter.post('/discovery/:id/bookmark', async (req: AuthRequest, res) => {
    try {
        const updated = await toggleBookmarkDiscoveredTender(req.user!.uid, parseId(req.params.id))
        res.json(updated)
    } catch (error) {
        res.status(404).json({ error: error instanceof Error ? error.message : 'Bookmark toggle failed' })
    }
})

suiteRouter.post('/discovery/:id/import', async (req: AuthRequest, res) => {
    try {
        const created = await importDiscoveredToPipeline(req.user!.uid, req.user!.email || req.user!.uid, parseId(req.params.id))
        res.status(201).json(created)
    } catch (error) {
        res.status(400).json({ error: error instanceof Error ? error.message : 'Import failed' })
    }
})

suiteRouter.post('/discovery/saved-searches', async (req: AuthRequest, res) => {
    try {
        if (!req.body?.name) {
            res.status(400).json({ error: 'Saved search name is required.' })
            return
        }
        const created = await createSavedSearch({
            userId: req.user!.uid,
            name: String(req.body.name),
            keywords: req.body.keywords ? String(req.body.keywords) : '',
            sectors: Array.isArray(req.body.sectors) ? req.body.sectors.map(String) : [],
            provinces: Array.isArray(req.body.provinces) ? req.body.provinces.map(String) : [],
            minCidb: req.body.minCidb ? String(req.body.minCidb) : '',
            channels: Array.isArray(req.body.channels) ? req.body.channels.map(String) : ['in_app', 'email'],
            digestFrequency: req.body.digestFrequency ? String(req.body.digestFrequency) : 'daily'
        })
        res.status(201).json(created)
    } catch (error) {
        res.status(400).json({ error: error instanceof Error ? error.message : 'Failed to save search' })
    }
})

suiteRouter.delete('/discovery/saved-searches/:id', async (req: AuthRequest, res) => {
    try {
        await deleteSavedSearch(req.user!.uid, parseId(req.params.id))
        res.json({ success: true })
    } catch (error) {
        res.status(404).json({ error: error instanceof Error ? error.message : 'Failed to delete saved search' })
    }
})

suiteRouter.post('/discovery/digest', async (req: AuthRequest, res) => {
    try {
        const digest = await generateDailyDigest(req.user!.uid)
        res.json(digest)
    } catch (error) {
        res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to generate digest' })
    }
})

// ── Compliance Expiry Radar & Master Data Sync ────────────────────────────────

suiteRouter.get('/vault/radar', async (req: AuthRequest, res) => {
    try {
        const companyId = req.query.companyId ? parseId(String(req.query.companyId)) : undefined
        const radar = await getComplianceExpiryRadar(req.user!.uid, req.user!.email || req.user!.uid, companyId)
        res.json(radar)
    } catch (error) {
        res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load expiry radar' })
    }
})

suiteRouter.get('/vault/master-sync', async (req: AuthRequest, res) => {
    try {
        const companyId = req.query.companyId ? parseId(String(req.query.companyId)) : undefined
        const result = await detectMasterDataConflicts(req.user!.uid, companyId)
        res.json(result)
    } catch (error) {
        res.status(500).json({ error: error instanceof Error ? error.message : 'Master data sync check failed' })
    }
})

suiteRouter.patch('/vault/tasks/:id', async (req: AuthRequest, res) => {
    try {
        const updated = await updateComplianceTaskStatus(req.user!.uid, req.user!.email || req.user!.uid, parseId(req.params.id), {
            status: req.body?.status,
            evidenceNotes: typeof req.body?.evidenceNotes === 'string' ? req.body.evidenceNotes : undefined
        })
        res.json(updated)
    } catch (error) {
        res.status(400).json({ error: error instanceof Error ? error.message : 'Task update failed' })
    }
})

// ── RAG Proposal Writer & Reusable Library ────────────────────────────────────

suiteRouter.get('/proposals', async (req: AuthRequest, res) => {
    try {
        const tenderId = req.query.tenderId ? parseId(String(req.query.tenderId)) : undefined
        const [sections, library] = await Promise.all([
            listProposalSections(req.user!.uid, tenderId),
            tenderId ? listProposalSections(req.user!.uid) : Promise.resolve([])
        ])
        res.json({
            sectionTypes: PROPOSAL_SECTION_TYPES,
            sections,
            library: tenderId ? library.filter((s) => s.status === 'approved' && s.tenderId !== tenderId) : sections
        })
    } catch (error) {
        res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load proposal sections' })
    }
})

suiteRouter.post('/proposals/generate', async (req: AuthRequest, res) => {
    try {
        const tenderId = parseId(String(req.body?.tenderId || ''))
        const sectionType = String(req.body?.sectionType || 'executive_summary')
        const created = await generateProposalSection({
            userId: req.user!.uid,
            actorEmail: req.user!.email || req.user!.uid,
            tenderId,
            sectionType,
            buyerProfile: req.body?.buyerProfile,
            customGuidance: req.body?.customGuidance ? String(req.body.customGuidance) : undefined
        })
        res.status(201).json(created)
    } catch (error) {
        res.status(500).json({ error: error instanceof Error ? error.message : 'Proposal draft generation failed' })
    }
})

suiteRouter.patch('/proposals/:id', async (req: AuthRequest, res) => {
    try {
        const updated = await updateProposalSection({
            userId: req.user!.uid,
            actorEmail: req.user!.email || req.user!.uid,
            sectionId: parseId(req.params.id),
            title: typeof req.body?.title === 'string' ? req.body.title : undefined,
            content: typeof req.body?.content === 'string' ? req.body.content : undefined,
            status: req.body?.status
        })
        res.json(updated)
    } catch (error) {
        res.status(400).json({ error: error instanceof Error ? error.message : 'Proposal update failed' })
    }
})

suiteRouter.post('/proposals/:id/adapt', async (req: AuthRequest, res) => {
    try {
        const targetTenderId = parseId(String(req.body?.targetTenderId || ''))
        const adapted = await adaptLibrarySectionToTender({
            userId: req.user!.uid,
            actorEmail: req.user!.email || req.user!.uid,
            sourceSectionId: parseId(req.params.id),
            targetTenderId,
            buyerProfile: req.body?.buyerProfile
        })
        res.status(201).json(adapted)
    } catch (error) {
        res.status(500).json({ error: error instanceof Error ? error.message : 'Adapt failed' })
    }
})

suiteRouter.delete('/proposals/:id', async (req: AuthRequest, res) => {
    try {
        await deleteProposalSection(req.user!.uid, parseId(req.params.id))
        res.json({ success: true })
    } catch (error) {
        res.status(404).json({ error: error instanceof Error ? error.message : 'Delete failed' })
    }
})

// ── Pricing Assistant & Bid/No-Bid Advisor ────────────────────────────────────

suiteRouter.get('/tenders/:id/pricing', async (req: AuthRequest, res) => {
    try {
        const schedule = await getOrCreatePricingSchedule(req.user!.uid, parseId(req.params.id))
        res.json(schedule)
    } catch (error) {
        res.status(404).json({ error: error instanceof Error ? error.message : 'Failed to load pricing schedule' })
    }
})

suiteRouter.put('/tenders/:id/pricing', async (req: AuthRequest, res) => {
    try {
        const updated = await savePricingSchedule({
            userId: req.user!.uid,
            actorEmail: req.user!.email || req.user!.uid,
            tenderId: parseId(req.params.id),
            vatRate: typeof req.body?.vatRate === 'number' ? req.body.vatRate : undefined,
            overheadPercent: typeof req.body?.overheadPercent === 'number' ? req.body.overheadPercent : undefined,
            targetMarginPercent: typeof req.body?.targetMarginPercent === 'number' ? req.body.targetMarginPercent : undefined,
            paymentTerms: typeof req.body?.paymentTerms === 'string' ? req.body.paymentTerms : undefined,
            cashflowNotes: typeof req.body?.cashflowNotes === 'string' ? req.body.cashflowNotes : undefined,
            lineItems: Array.isArray(req.body?.lineItems) ? req.body.lineItems : undefined,
            quotations: Array.isArray(req.body?.quotations) ? req.body.quotations : undefined
        })
        res.json(updated)
    } catch (error) {
        res.status(400).json({ error: sanitizeErrorMessage(error, 'Failed to save pricing schedule') })
    }
})

suiteRouter.post('/tenders/:id/pricing/extract', async (req: AuthRequest, res) => {
    try {
        const extracted = await extractPricingFromTender({
            userId: req.user!.uid,
            actorEmail: req.user!.email || req.user!.uid,
            tenderId: parseId(req.params.id)
        })
        res.json(extracted)
    } catch (error) {
        res.status(500).json({ error: sanitizeErrorMessage(error, 'BOQ extraction failed') })
    }
})

suiteRouter.post('/tenders/:id/pricing/scout', async (req: AuthRequest, res) => {
    try {
        const result = await scoutMarketPrices({
            userId: req.user!.uid,
            tenderId: parseId(req.params.id),
            description: String(req.body?.description || ''),
            unit: String(req.body?.unit || 'ea'),
            quantity: Number(req.body?.quantity || 1),
            currentUnitRate: req.body?.currentUnitRate !== undefined ? Number(req.body.currentUnitRate) : undefined
        })
        res.json(result)
    } catch (error) {
        res.status(400).json({ error: sanitizeErrorMessage(error, 'Price Scout lookup failed') })
    }
})

suiteRouter.post('/tenders/:id/pricing/request-quote', async (req: AuthRequest, res) => {
    try {
        const result = await logSupplierQuoteRequest({
            userId: req.user!.uid,
            actorEmail: req.user!.email || req.user!.uid,
            tenderId: parseId(req.params.id),
            itemName: String(req.body?.itemName || ''),
            supplier: String(req.body?.supplier || ''),
            contact: String(req.body?.contact || ''),
            amount: Number(req.body?.amount || 0),
            sourceType: req.body?.sourceType,
            notes: typeof req.body?.notes === 'string' ? req.body.notes : undefined
        })
        res.status(201).json(result)
    } catch (error) {
        res.status(400).json({ error: sanitizeErrorMessage(error, 'Failed to log supplier quotation') })
    }
})

// ── JV / Consortium Workspace ─────────────────────────────────────────────────

suiteRouter.get('/tenders/:id/jv', async (req: AuthRequest, res) => {
    try {
        const ws = await getJvWorkspace(req.user!.uid, parseId(req.params.id))
        res.json(ws)
    } catch (error) {
        res.status(404).json({ error: error instanceof Error ? error.message : 'Failed to load JV workspace' })
    }
})

suiteRouter.put('/tenders/:id/jv', async (req: AuthRequest, res) => {
    try {
        const ws = await updateJvConsortium({
            userId: req.user!.uid,
            actorEmail: req.user!.email || req.user!.uid,
            tenderId: parseId(req.params.id),
            name: typeof req.body?.name === 'string' ? req.body.name : undefined,
            leadPartnerName: typeof req.body?.leadPartnerName === 'string' ? req.body.leadPartnerName : undefined,
            agreementStatus: req.body?.agreementStatus,
            notes: typeof req.body?.notes === 'string' ? req.body.notes : undefined
        })
        res.json(ws)
    } catch (error) {
        res.status(400).json({ error: error instanceof Error ? error.message : 'JV update failed' })
    }
})

suiteRouter.post('/tenders/:id/jv/partners', async (req: AuthRequest, res) => {
    try {
        if (!req.body?.companyName) {
            res.status(400).json({ error: 'Partner companyName is required.' })
            return
        }
        const ws = await upsertJvPartner({
            userId: req.user!.uid,
            actorEmail: req.user!.email || req.user!.uid,
            tenderId: parseId(req.params.id),
            partnerId: req.body.id ? Number(req.body.id) : undefined,
            companyName: String(req.body.companyName),
            registrationNumber: req.body.registrationNumber ? String(req.body.registrationNumber) : undefined,
            role: req.body.role,
            workSharePercent:
                typeof req.body.workSharePercent === 'number' ? req.body.workSharePercent : Number(req.body.workSharePercent || 0),
            csdNumber: req.body.csdNumber ? String(req.body.csdNumber) : undefined,
            csdStatus: req.body.csdStatus ? String(req.body.csdStatus) : undefined,
            taxPinStatus: req.body.taxPinStatus ? String(req.body.taxPinStatus) : undefined,
            bbbeeLevel: req.body.bbbeeLevel ? String(req.body.bbbeeLevel) : undefined,
            cidbGrading: req.body.cidbGrading ? String(req.body.cidbGrading) : undefined,
            insuranceStatus: req.body.insuranceStatus ? String(req.body.insuranceStatus) : undefined,
            signatoryName: req.body.signatoryName ? String(req.body.signatoryName) : undefined,
            signatoryEmail: req.body.signatoryEmail ? String(req.body.signatoryEmail) : undefined,
            deliverables: req.body.deliverables ? String(req.body.deliverables) : undefined,
            approvalStatus: req.body.approvalStatus
        })
        res.status(201).json(ws)
    } catch (error) {
        res.status(400).json({ error: error instanceof Error ? error.message : 'Partner save failed' })
    }
})

suiteRouter.delete('/tenders/:id/jv/partners/:partnerId', async (req: AuthRequest, res) => {
    try {
        const ws = await removeJvPartner(
            req.user!.uid,
            req.user!.email || req.user!.uid,
            parseId(req.params.id),
            parseId(req.params.partnerId)
        )
        res.json(ws)
    } catch (error) {
        res.status(404).json({ error: error instanceof Error ? error.message : 'Partner removal failed' })
    }
})

// ── Submission Assistant ──────────────────────────────────────────────────────

suiteRouter.get('/tenders/:id/submission', async (req: AuthRequest, res) => {
    try {
        const ws = await getSubmissionWorkspace(req.user!.uid, parseId(req.params.id))
        res.json(ws)
    } catch (error) {
        res.status(404).json({ error: error instanceof Error ? error.message : 'Failed to load submission readiness' })
    }
})

suiteRouter.post('/tenders/:id/submission/confirm', async (req: AuthRequest, res) => {
    try {
        const receipt = await recordHumanSubmissionReceipt({
            userId: req.user!.uid,
            actorEmail: req.user!.email || req.user!.uid,
            tenderId: parseId(req.params.id),
            portalName: String(req.body?.portalName || 'National Treasury eTenders'),
            submissionMethod: String(req.body?.submissionMethod || 'Electronic Portal Upload'),
            receiptReference: String(req.body?.receiptReference || ''),
            notes: req.body?.notes ? String(req.body.notes) : '',
            humanConfirmed: Boolean(req.body?.humanConfirmed)
        })
        res.status(201).json(receipt)
    } catch (error) {
        res.status(400).json({ error: error instanceof Error ? error.message : 'Submission confirmation failed' })
    }
})

// ── Deadline Command Centre & ICS Calendar ────────────────────────────────────

suiteRouter.get('/deadlines', async (req: AuthRequest, res) => {
    try {
        const list = await syncDeadlinesFromTendersAndVault(req.user!.uid, req.user!.email || req.user!.uid)
        res.json(list)
    } catch (error) {
        res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load deadlines' })
    }
})

suiteRouter.post('/deadlines', async (req: AuthRequest, res) => {
    try {
        if (!req.body?.title || !req.body?.dueAt) {
            res.status(400).json({ error: 'Title and dueAt are required.' })
            return
        }
        const created = await createDeadline({
            userId: req.user!.uid,
            actorEmail: req.user!.email || req.user!.uid,
            tenderId: req.body.tenderId ? Number(req.body.tenderId) : null,
            title: String(req.body.title),
            eventType: String(req.body.eventType || 'closing'),
            dueAt: String(req.body.dueAt),
            ownerEmail: req.body.ownerEmail ? String(req.body.ownerEmail) : undefined,
            locationOrUrl: req.body.locationOrUrl ? String(req.body.locationOrUrl) : undefined,
            mandatory: typeof req.body.mandatory === 'boolean' ? req.body.mandatory : true,
            notes: req.body.notes ? String(req.body.notes) : undefined
        })
        res.status(201).json(created)
    } catch (error) {
        res.status(400).json({ error: error instanceof Error ? error.message : 'Failed to create deadline' })
    }
})

suiteRouter.patch('/deadlines/:id', async (req: AuthRequest, res) => {
    try {
        const updated = await updateDeadlineStatus(
            req.user!.uid,
            req.user!.email || req.user!.uid,
            parseId(req.params.id),
            req.body?.status || 'completed'
        )
        res.json(updated)
    } catch (error) {
        res.status(400).json({ error: error instanceof Error ? error.message : 'Failed to update deadline' })
    }
})

suiteRouter.get('/deadlines/calendar.ics', async (req: AuthRequest, res) => {
    try {
        const ics = await generateIcsCalendar(req.user!.uid, req.user!.email || req.user!.uid)
        res.setHeader('Content-Type', 'text/calendar; charset=utf-8')
        res.setHeader('Content-Disposition', 'attachment; filename="autom8-deadlines.ics"')
        res.send(ics)
    } catch (error) {
        res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to export calendar' })
    }
})

// ── Win / Loss Intelligence & Analytics ───────────────────────────────────────

suiteRouter.get('/analytics', async (req: AuthRequest, res) => {
    try {
        const data = await listOutcomesAndAnalytics(req.user!.uid)
        res.json(data)
    } catch (error) {
        res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load analytics' })
    }
})

suiteRouter.put('/analytics/outcomes/:tenderId', async (req: AuthRequest, res) => {
    try {
        const record = await upsertTenderOutcome({
            userId: req.user!.uid,
            actorEmail: req.user!.email || req.user!.uid,
            tenderId: parseId(req.params.tenderId),
            outcome: req.body?.outcome || 'pending',
            buyer: typeof req.body?.buyer === 'string' ? req.body.buyer : undefined,
            sector: typeof req.body?.sector === 'string' ? req.body.sector : undefined,
            tenderType: typeof req.body?.tenderType === 'string' ? req.body.tenderType : undefined,
            awardValue: req.body?.awardValue !== undefined && req.body?.awardValue !== '' ? Number(req.body.awardValue) : null,
            ourBidAmount: req.body?.ourBidAmount !== undefined && req.body?.ourBidAmount !== '' ? Number(req.body.ourBidAmount) : null,
            winningBidAmount:
                req.body?.winningBidAmount !== undefined && req.body?.winningBidAmount !== '' ? Number(req.body.winningBidAmount) : null,
            winningBidder: typeof req.body?.winningBidder === 'string' ? req.body.winningBidder : undefined,
            functionalityScore:
                req.body?.functionalityScore !== undefined && req.body?.functionalityScore !== ''
                    ? Number(req.body.functionalityScore)
                    : null,
            priceScore: req.body?.priceScore !== undefined && req.body?.priceScore !== '' ? Number(req.body.priceScore) : null,
            bbbeeScore: req.body?.bbbeeScore !== undefined && req.body?.bbbeeScore !== '' ? Number(req.body.bbbeeScore) : null,
            disqualificationReason: typeof req.body?.disqualificationReason === 'string' ? req.body.disqualificationReason : undefined,
            lessonsLearned: typeof req.body?.lessonsLearned === 'string' ? req.body.lessonsLearned : undefined,
            weakSections: Array.isArray(req.body?.weakSections) ? req.body.weakSections.map(String) : undefined,
            awardDate: typeof req.body?.awardDate === 'string' ? req.body.awardDate : undefined
        })
        res.json(record)
    } catch (error) {
        res.status(400).json({ error: error instanceof Error ? error.message : 'Failed to record outcome' })
    }
})

suiteRouter.post('/analytics/retrospective', async (req: AuthRequest, res) => {
    try {
        const insights = await generateWinLossRetrospective(req.user!.uid)
        res.json(insights)
    } catch (error) {
        res.status(500).json({ error: sanitizeErrorMessage(error, 'Failed to generate retrospective') })
    }
})

// ── OHS Safety Files Module ───────────────────────────────────────────────────

suiteRouter.get('/safety-files', async (req: AuthRequest, res) => {
    try {
        const files = await listSafetyFiles(req.user!.uid)
        res.json(files)
    } catch (error) {
        res.status(500).json({ error: sanitizeErrorMessage(error, 'Failed to load safety files') })
    }
})

suiteRouter.post('/safety-files', async (req: AuthRequest, res) => {
    try {
        const created = await createSafetyFile(req.user!.uid, req.user!.email || req.user!.uid, {
            title: String(req.body?.title || ''),
            clientName: typeof req.body?.clientName === 'string' ? req.body.clientName : '',
            siteLocation: typeof req.body?.siteLocation === 'string' ? req.body.siteLocation : '',
            contractorName: typeof req.body?.contractorName === 'string' ? req.body.contractorName : '',
            projectScope: typeof req.body?.projectScope === 'string' ? req.body.projectScope : '',
            tenderId: req.body?.tenderId ? parseId(String(req.body.tenderId)) : null
        })
        res.status(201).json(created)
    } catch (error) {
        res.status(400).json({ error: sanitizeErrorMessage(error, 'Failed to create safety file') })
    }
})

suiteRouter.get('/safety-files/tender/:tenderId', async (req: AuthRequest, res) => {
    try {
        const sf = await getOrCreateTenderSafetyFile(req.user!.uid, req.user!.email || req.user!.uid, parseId(req.params.tenderId))
        res.json(sf)
    } catch (error) {
        res.status(404).json({ error: sanitizeErrorMessage(error, 'Failed to open tender safety file') })
    }
})

suiteRouter.get('/safety-files/:id', async (req: AuthRequest, res) => {
    try {
        const sf = await getSafetyFileById(req.user!.uid, parseId(req.params.id))
        res.json(sf)
    } catch (error) {
        res.status(404).json({ error: sanitizeErrorMessage(error, 'Safety file not found') })
    }
})

suiteRouter.put('/safety-files/:id', async (req: AuthRequest, res) => {
    try {
        const updated = await updateSafetyFile(req.user!.uid, req.user!.email || req.user!.uid, parseId(req.params.id), req.body || {})
        res.json(updated)
    } catch (error) {
        res.status(400).json({ error: sanitizeErrorMessage(error, 'Failed to update safety file') })
    }
})

suiteRouter.post('/safety-files/:id/sections/:sectionId/draft', async (req: AuthRequest, res) => {
    try {
        const updated = await draftSafetySectionWithAi(
            req.user!.uid,
            req.user!.email || req.user!.uid,
            parseId(req.params.id),
            String(req.params.sectionId).slice(0, 40)
        )
        res.json(updated)
    } catch (error) {
        res.status(500).json({ error: sanitizeErrorMessage(error, 'Failed to draft safety section') })
    }
})

suiteRouter.post('/safety-files/:id/suggest-hazards', async (req: AuthRequest, res) => {
    try {
        const updated = await suggestHazardsWithAi(req.user!.uid, req.user!.email || req.user!.uid, parseId(req.params.id))
        res.json(updated)
    } catch (error) {
        res.status(500).json({ error: sanitizeErrorMessage(error, 'Failed to suggest hazards') })
    }
})

suiteRouter.post('/safety-files/:id/import-templates', async (req: AuthRequest, res) => {
    try {
        const updated = await importExpertOhsTemplates(req.user!.uid, req.user!.email || req.user!.uid, parseId(req.params.id))
        res.json(updated)
    } catch (error) {
        res.status(400).json({ error: sanitizeErrorMessage(error, 'Failed to import expert templates') })
    }
})

suiteRouter.get('/safety-files/:id/pdf', async (req: AuthRequest, res) => {
    try {
        const { file, buffer } = await generateSafetyFilePdfBuffer(req.user!.uid, parseId(req.params.id))
        const safeName = `${file.title.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`
        res.setHeader('Content-Type', 'application/pdf')
        res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`)
        res.send(buffer)
    } catch (error) {
        res.status(404).json({ error: sanitizeErrorMessage(error, 'Safety file PDF export failed') })
    }
})

suiteRouter.delete('/safety-files/:id', async (req: AuthRequest, res) => {
    try {
        await deleteSafetyFile(req.user!.uid, req.user!.email || req.user!.uid, parseId(req.params.id))
        res.json({ success: true })
    } catch (error) {
        res.status(404).json({ error: sanitizeErrorMessage(error, 'Failed to delete safety file') })
    }
})

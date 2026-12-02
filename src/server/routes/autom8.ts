import { Router } from 'express'
import multer from 'multer'
import { sanitizeErrorMessage } from '../lib/security.ts'
import { type AuthRequest, requireAuth } from '../middleware/auth.ts'
import { listAuditLogs } from '../services/auditService.ts'
import {
    analyzeTender,
    autofillTenderForms,
    createSampleSaTender,
    createTenderWithFiles,
    deleteTenderRecord,
    downloadTenderExport,
    draftEligibleRequirements,
    generateSubmissionExport,
    getTenderDetail,
    getTenderFileDownload,
    importExpertRequirements,
    listTenders,
    regenerateFormFieldWithRag,
    syncFieldToCompanyProfile,
    toggleRequirementStatus,
    updateAdviceDecision,
    updateFormField,
    updateSubmissionChecklist
} from '../services/tenderService.ts'
import {
    autofillProfileFromExistingVaultDocs,
    computeVaultComplianceCoverage,
    deleteVaultDocument,
    downloadVaultDocumentBuffer,
    getOrCreateProfile,
    listUserCompanies,
    listVaultDocuments,
    updateCompanyProfile,
    updateVaultDocumentMetadata,
    uploadVaultDocument
} from '../services/vaultService.ts'
import { suiteRouter } from './suite.ts'

const ALLOWED_MIME_TYPES = new Set([
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/msword',
    'text/plain',
    'text/markdown',
    'text/csv',
    'image/png',
    'image/jpeg',
    'image/webp'
])

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 25 * 1024 * 1024, files: 12 },
    fileFilter: (_req, file, cb) => {
        const extOk = /\.(pdf|docx|doc|txt|md|csv|png|jpg|jpeg|webp)$/i.test(file.originalname)
        if (ALLOWED_MIME_TYPES.has(file.mimetype) && extOk) {
            cb(null, true)
        } else if (ALLOWED_MIME_TYPES.has(file.mimetype) || extOk) {
            cb(null, true)
        } else {
            cb(new Error(`Unsupported file type: ${file.originalname}`))
        }
    }
})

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

export const autom8Router = Router()

autom8Router.use(requireAuth)
autom8Router.use(suiteRouter)

autom8Router.get('/me', async (req: AuthRequest, res) => {
    try {
        const companySummary = await listUserCompanies(req.user!.uid)
        res.json({
            uid: req.user!.uid,
            email: req.user!.email,
            name: req.user!.name || req.user!.email,
            role: req.user!.dbRole || 'admin',
            subscriptionTier: companySummary.subscriptionTier,
            activeCompanyId: companySummary.activeCompanyId,
            companyCount: companySummary.currentCount,
            maxAllowedForPlan: companySummary.maxAllowedForPlan
        })
    } catch (error) {
        res.status(500).json({ error: sanitizeErrorMessage(error, 'Failed to load user profile') })
    }
})

// ── Company Knowledge Vault ────────────────────────────────────────────────────

autom8Router.get('/vault/profile', async (req: AuthRequest, res) => {
    try {
        const companyId = req.query.companyId ? parseId(String(req.query.companyId)) : undefined
        const profile = await getOrCreateProfile(req.user!.uid, companyId)
        res.json(profile)
    } catch (error) {
        res.status(500).json({ error: sanitizeErrorMessage(error, 'Failed to load profile') })
    }
})

autom8Router.put('/vault/profile', async (req: AuthRequest, res) => {
    try {
        const companyId =
            req.body?.companyId !== undefined && req.body?.companyId !== null && req.body?.companyId !== ''
                ? parseId(String(req.body.companyId))
                : undefined
        const updated = await updateCompanyProfile(req.user!.uid, req.user!.email || req.user!.uid, req.body || {}, companyId)
        res.json(updated)
    } catch (error) {
        res.status(400).json({ error: sanitizeErrorMessage(error, 'Failed to update profile') })
    }
})

autom8Router.post('/vault/autofill-from-docs', async (req: AuthRequest, res) => {
    try {
        const companyId =
            req.body?.companyId !== undefined && req.body?.companyId !== null && req.body?.companyId !== ''
                ? parseId(String(req.body.companyId))
                : undefined
        const result = await autofillProfileFromExistingVaultDocs(req.user!.uid, req.user!.email || req.user!.uid, companyId)
        res.json(result)
    } catch (error) {
        res.status(500).json({ error: sanitizeErrorMessage(error, 'Failed to extract profile details from Vault documents') })
    }
})

autom8Router.get('/vault/coverage', async (req: AuthRequest, res) => {
    try {
        const companyId = req.query.companyId ? parseId(String(req.query.companyId)) : undefined
        const coverage = await computeVaultComplianceCoverage(req.user!.uid, companyId)
        res.json(coverage)
    } catch (error) {
        res.status(500).json({ error: sanitizeErrorMessage(error, 'Failed to calculate coverage') })
    }
})

autom8Router.get('/vault/documents', async (req: AuthRequest, res) => {
    try {
        const companyId = req.query.companyId ? parseId(String(req.query.companyId)) : undefined
        const docs = await listVaultDocuments(req.user!.uid, companyId)
        res.json(docs)
    } catch (error) {
        res.status(500).json({ error: sanitizeErrorMessage(error, 'Failed to list documents') })
    }
})

autom8Router.post('/vault/documents', upload.single('file'), async (req: AuthRequest, res) => {
    try {
        if (!req.file) {
            res.status(400).json({ error: 'No file provided.' })
            return
        }
        const category = String(req.body?.category || 'other').trim()
        const companyId =
            req.body?.companyId !== undefined && req.body?.companyId !== null && req.body?.companyId !== ''
                ? parseId(String(req.body.companyId))
                : undefined
        const doc = await uploadVaultDocument({
            userId: req.user!.uid,
            actorEmail: req.user!.email || req.user!.uid,
            companyId,
            file: req.file,
            category,
            title: req.body?.title ? String(req.body.title) : undefined,
            docNumber: req.body?.docNumber ? String(req.body.docNumber) : undefined,
            issueDate: req.body?.issueDate ? String(req.body.issueDate) : undefined,
            expiryDate: req.body?.expiryDate ? String(req.body.expiryDate) : undefined,
            verified: req.body?.verified === 'true' || req.body?.verified === true
        })
        res.status(201).json(doc)
    } catch (error) {
        res.status(400).json({ error: sanitizeErrorMessage(error, 'Upload failed') })
    }
})

autom8Router.patch('/vault/documents/:id', async (req: AuthRequest, res) => {
    try {
        const id = parseId(req.params.id)
        const updated = await updateVaultDocumentMetadata({
            userId: req.user!.uid,
            actorEmail: req.user!.email || req.user!.uid,
            documentId: id,
            verified: typeof req.body?.verified === 'boolean' ? req.body.verified : undefined,
            expiryDate: typeof req.body?.expiryDate === 'string' ? req.body.expiryDate : undefined,
            docNumber: typeof req.body?.docNumber === 'string' ? req.body.docNumber : undefined,
            category: typeof req.body?.category === 'string' ? req.body.category : undefined,
            title: typeof req.body?.title === 'string' ? req.body.title : undefined
        })
        res.json(updated)
    } catch (error) {
        res.status(400).json({ error: sanitizeErrorMessage(error, 'Update failed') })
    }
})

autom8Router.delete('/vault/documents/:id', async (req: AuthRequest, res) => {
    try {
        const id = parseId(req.params.id)
        await deleteVaultDocument(req.user!.uid, req.user!.email || req.user!.uid, id)
        res.json({ success: true })
    } catch (error) {
        res.status(404).json({ error: sanitizeErrorMessage(error, 'Delete failed') })
    }
})

autom8Router.get('/vault/documents/:id/download', async (req: AuthRequest, res) => {
    try {
        const id = parseId(req.params.id)
        const { doc, buffer } = await downloadVaultDocumentBuffer(req.user!.uid, id)
        const safeFileName = doc.fileName.replace(/["\r\n]/g, '_')
        res.setHeader('Content-Type', doc.mimeType || 'application/octet-stream')
        res.setHeader('Content-Disposition', `attachment; filename="${safeFileName}"`)
        res.send(buffer)
    } catch (error) {
        res.status(404).json({ error: sanitizeErrorMessage(error, 'Download failed') })
    }
})

// ── Tenders & AI Pipeline ──────────────────────────────────────────────────────

autom8Router.get('/tenders', async (req: AuthRequest, res) => {
    try {
        const rows = await listTenders(req.user!.uid)
        res.json(rows)
    } catch (error) {
        res.status(500).json({ error: sanitizeErrorMessage(error, 'Failed to list tenders') })
    }
})

autom8Router.post('/tenders', upload.array('files', 12), async (req: AuthRequest, res) => {
    try {
        const files = (req.files as Express.Multer.File[]) || []
        if (files.length === 0) {
            res.status(400).json({ error: 'Please attach at least one tender document (PDF, DOCX, or scan).' })
            return
        }
        const created = await createTenderWithFiles({
            userId: req.user!.uid,
            actorEmail: req.user!.email || req.user!.uid,
            title: req.body?.title ? String(req.body.title) : undefined,
            referenceNumber: req.body?.referenceNumber ? String(req.body.referenceNumber) : undefined,
            issuingOrganization: req.body?.issuingOrganization ? String(req.body.issuingOrganization) : undefined,
            category: req.body?.category ? String(req.body.category) : undefined,
            closingDate: req.body?.closingDate ? String(req.body.closingDate) : undefined,
            files
        })
        res.status(201).json(created)
    } catch (error) {
        res.status(400).json({ error: sanitizeErrorMessage(error, 'Tender upload failed') })
    }
})

autom8Router.post('/tenders/sample', async (req: AuthRequest, res) => {
    try {
        const created = await createSampleSaTender(req.user!.uid, req.user!.email || req.user!.uid)
        res.status(201).json(created)
    } catch (error) {
        res.status(500).json({ error: sanitizeErrorMessage(error, 'Sample SA tender creation failed') })
    }
})

autom8Router.get('/tenders/:id/files/:fileId/download', async (req: AuthRequest, res) => {
    try {
        const tenderId = parseId(req.params.id)
        const fileId = parseId(req.params.fileId)
        const { file, buffer } = await getTenderFileDownload(req.user!.uid, tenderId, fileId)
        const safeName = file.fileName.replace(/["\r\n]/g, '_')
        res.setHeader('Content-Type', file.mimeType || 'application/pdf')
        res.setHeader('Content-Disposition', `inline; filename="${safeName}"`)
        res.send(buffer)
    } catch (error) {
        res.status(404).json({ error: sanitizeErrorMessage(error, 'Tender source file not found') })
    }
})

autom8Router.get('/tenders/:id', async (req: AuthRequest, res) => {
    try {
        const id = parseId(req.params.id)
        const detail = await getTenderDetail(req.user!.uid, id)
        res.json(detail)
    } catch (error) {
        res.status(404).json({ error: sanitizeErrorMessage(error, 'Tender not found') })
    }
})

autom8Router.delete('/tenders/:id', async (req: AuthRequest, res) => {
    try {
        const id = parseId(req.params.id)
        await deleteTenderRecord(req.user!.uid, req.user!.email || req.user!.uid, id)
        res.json({ success: true })
    } catch (error) {
        res.status(404).json({ error: sanitizeErrorMessage(error, 'Delete failed') })
    }
})

autom8Router.post('/tenders/:id/analyze', async (req: AuthRequest, res) => {
    try {
        const id = parseId(req.params.id)
        const analysis = await analyzeTender({
            userId: req.user!.uid,
            actorEmail: req.user!.email || req.user!.uid,
            tenderId: id
        })
        res.json(analysis)
    } catch (error) {
        console.error('Tender analysis failed:', error)
        res.status(500).json({ error: sanitizeErrorMessage(error, 'Analysis failed') })
    }
})

autom8Router.patch('/tenders/:id/advice/:adviceId', async (req: AuthRequest, res) => {
    try {
        const id = parseId(req.params.id)
        const adviceId = String(req.params.adviceId).slice(0, 80)
        const decision = String(req.body?.decision || 'pending') as 'pending' | 'accepted' | 'rejected' | 'edited'
        const updated = await updateAdviceDecision({
            userId: req.user!.uid,
            actorEmail: req.user!.email || req.user!.uid,
            tenderId: id,
            adviceId,
            decision,
            recommendation: typeof req.body?.recommendation === 'string' ? req.body.recommendation : undefined,
            userFeedback: typeof req.body?.userFeedback === 'string' ? req.body.userFeedback : undefined
        })
        res.json(updated)
    } catch (error) {
        res.status(400).json({ error: sanitizeErrorMessage(error, 'Advice update failed') })
    }
})

autom8Router.post('/tenders/:id/autofill', async (req: AuthRequest, res) => {
    try {
        const id = parseId(req.params.id)
        const fields = await autofillTenderForms({
            userId: req.user!.uid,
            actorEmail: req.user!.email || req.user!.uid,
            tenderId: id
        })
        res.json(fields)
    } catch (error) {
        console.error('Tender autofill failed:', error)
        res.status(500).json({ error: sanitizeErrorMessage(error, 'Autofill failed') })
    }
})

autom8Router.patch('/tenders/:id/fields/:fieldId', async (req: AuthRequest, res) => {
    try {
        const tenderId = parseId(req.params.id)
        const fieldId = parseId(req.params.fieldId)
        const updated = await updateFormField({
            userId: req.user!.uid,
            actorEmail: req.user!.email || req.user!.uid,
            tenderId,
            fieldId,
            value: typeof req.body?.value === 'string' ? req.body.value : undefined,
            status: req.body?.status
        })
        res.json(updated)
    } catch (error) {
        res.status(400).json({ error: sanitizeErrorMessage(error, 'Field update failed') })
    }
})

autom8Router.post('/tenders/:id/fields/:fieldId/regenerate', async (req: AuthRequest, res) => {
    try {
        const tenderId = parseId(req.params.id)
        const fieldId = parseId(req.params.fieldId)
        const updated = await regenerateFormFieldWithRag({
            userId: req.user!.uid,
            actorEmail: req.user!.email || req.user!.uid,
            tenderId,
            fieldId,
            instruction: typeof req.body?.instruction === 'string' ? req.body.instruction : undefined
        })
        res.json(updated)
    } catch (error) {
        res.status(500).json({ error: sanitizeErrorMessage(error, 'Regeneration failed') })
    }
})

autom8Router.patch('/tenders/:id/requirements/:reqId', async (req: AuthRequest, res) => {
    try {
        const tenderId = parseId(req.params.id)
        const reqId = String(req.params.reqId).slice(0, 80)
        const updated = await toggleRequirementStatus({
            userId: req.user!.uid,
            actorEmail: req.user!.email || req.user!.uid,
            tenderId,
            reqId,
            satisfied: Boolean(req.body?.satisfied)
        })
        res.json(updated)
    } catch (error) {
        res.status(400).json({ error: sanitizeErrorMessage(error, 'Requirement update failed') })
    }
})

autom8Router.post('/tenders/:id/requirements/ai-draft', async (req: AuthRequest, res) => {
    try {
        const updated = await draftEligibleRequirements({
            userId: req.user!.uid,
            actorEmail: req.user!.email || req.user!.uid,
            tenderId: parseId(req.params.id)
        })
        res.json(updated)
    } catch (error) {
        res.status(400).json({ error: sanitizeErrorMessage(error, 'AI requirement drafting failed') })
    }
})

autom8Router.post('/tenders/:id/requirements/import-library', async (req: AuthRequest, res) => {
    try {
        const updated = await importExpertRequirements({
            userId: req.user!.uid,
            actorEmail: req.user!.email || req.user!.uid,
            tenderId: parseId(req.params.id)
        })
        res.json(updated)
    } catch (error) {
        res.status(400).json({ error: sanitizeErrorMessage(error, 'Expert library import failed') })
    }
})

autom8Router.patch('/tenders/:id/submission-checklist', async (req: AuthRequest, res) => {
    try {
        const checklist = Array.isArray(req.body?.checklist) ? req.body.checklist.map(Boolean) : []
        const updated = await updateSubmissionChecklist({
            userId: req.user!.uid,
            actorEmail: req.user!.email || req.user!.uid,
            tenderId: parseId(req.params.id),
            checklist
        })
        res.json(updated)
    } catch (error) {
        res.status(400).json({ error: sanitizeErrorMessage(error, 'Checklist update failed') })
    }
})

autom8Router.post('/tenders/:id/fields/sync-profile', async (req: AuthRequest, res) => {
    try {
        const result = await syncFieldToCompanyProfile({
            userId: req.user!.uid,
            actorEmail: req.user!.email || req.user!.uid,
            tenderId: parseId(req.params.id),
            fieldKey: String(req.body?.fieldKey || ''),
            value: String(req.body?.value || '')
        })
        res.json(result)
    } catch (error) {
        res.status(400).json({ error: sanitizeErrorMessage(error, 'Failed to sync field to Company Profile') })
    }
})

autom8Router.post('/tenders/:id/export', async (req: AuthRequest, res) => {
    try {
        const tenderId = parseId(req.params.id)
        const format = req.body?.format === 'pdf' ? 'pdf' : 'zip'
        const documentOrder = Array.isArray(req.body?.documentOrder) ? req.body.documentOrder.map(String) : undefined
        const savedExport = await generateSubmissionExport({
            userId: req.user!.uid,
            actorEmail: req.user!.email || req.user!.uid,
            tenderId,
            format,
            documentOrder,
            confirmPreSubmissionWarnings: Boolean(req.body?.confirmPreSubmissionWarnings)
        })
        res.status(201).json(savedExport)
    } catch (error) {
        console.error('Export generation failed:', error)
        res.status(500).json({ error: sanitizeErrorMessage(error, 'Export failed') })
    }
})

autom8Router.get('/tenders/:id/exports/:exportId/download', async (req: AuthRequest, res) => {
    try {
        const tenderId = parseId(req.params.id)
        const exportId = parseId(req.params.exportId)
        const { exportRecord, buffer } = await downloadTenderExport(req.user!.uid, tenderId, exportId)
        const safeName = exportRecord.fileName.replace(/["\r\n]/g, '_')
        res.setHeader('Content-Type', exportRecord.exportFormat === 'pdf' ? 'application/pdf' : 'application/zip')
        res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`)
        res.send(buffer)
    } catch (error) {
        res.status(404).json({ error: sanitizeErrorMessage(error, 'Download failed') })
    }
})

// ── Audit Trail ────────────────────────────────────────────────────────────────

autom8Router.get('/audit-logs', async (req: AuthRequest, res) => {
    try {
        const logs = await listAuditLogs(req.user!.uid, 120)
        res.json(logs)
    } catch (error) {
        res.status(500).json({ error: sanitizeErrorMessage(error, 'Failed to load audit logs') })
    }
})

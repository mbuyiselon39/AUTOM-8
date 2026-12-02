import { and, asc, desc, eq, isNull } from 'drizzle-orm'
import { db } from '../../db/index.ts'
import {
    companyDocuments,
    companyProfiles,
    complianceTasks,
    jvPartners,
    notifications,
    tenders,
    users,
    vaultChunks,
    type AuthorisedSignatory,
    type BankingDetails,
    type CertificationRecord,
    type DirectorRecord,
    type MasterDataConflictItem,
    type ProjectReference,
    type TeamMemberRecord
} from '../../db/schema.ts'
import { GEMINI_TEXT_MODEL, getGeminiClient, ThinkingLevel, Type } from '../lib/gemini.ts'
import { assertAllowedEnum, cleanText, validateSafeExternalUrl } from '../lib/security.ts'
import { deleteStorageFile, readStorageFile, saveStorageFile } from '../lib/storage.ts'
import { recordAuditLog } from './auditService.ts'
import { parseUploadedDocument } from './documentParser.ts'
import { indexDocumentChunks } from './ragService.ts'

export const NON_PREMIUM_MAX_COMPANIES = 3
export const ALLOWED_SUBSCRIPTION_TIERS = ['free', 'pro', 'team', 'premium'] as const
export type AccountSubscriptionTier = (typeof ALLOWED_SUBSCRIPTION_TIERS)[number]

export class PlanUpgradeRequiredError extends Error {
    statusCode = 403
    code = 'PREMIUM_REQUIRED'
    currentCount: number
    maxAllowed: number
    currentTier: string

    constructor(message: string, currentCount: number, maxAllowed: number, currentTier: string) {
        super(message)
        this.name = 'PlanUpgradeRequiredError'
        this.currentCount = currentCount
        this.maxAllowed = maxAllowed
        this.currentTier = currentTier
    }
}

export const VAULT_DOCUMENT_CATEGORIES = [
    { key: 'registration', label: 'CIPC Company Registration', mandatory: true },
    { key: 'tax', label: 'SARS Tax Clearance / PIN', mandatory: true },
    { key: 'csd', label: 'CSD Registration Summary', mandatory: true },
    { key: 'bbbee', label: 'B-BBEE Certificate / Sworn Affidavit', mandatory: true },
    { key: 'banking', label: 'Bank Confirmation Letter', mandatory: true },
    { key: 'director_id', label: 'Director ID Documents', mandatory: true },
    { key: 'company_profile', label: 'Company Profile & Capability Statement', mandatory: true },
    { key: 'project_reference', label: 'Past Project References / Completion Certs', mandatory: false },
    { key: 'cv', label: 'Key Personnel CVs', mandatory: false },
    { key: 'certification', label: 'CIDB / Accreditations / Licences', mandatory: false },
    { key: 'insurance', label: 'Insurance / COIDA Letter of Good Standing', mandatory: true },
    { key: 'past_proposal', label: 'Past Proposals & Methodology Samples', mandatory: false },
    { key: 'other', label: 'Other Compliance Documents', mandatory: false }
] as const

export function computeDocExpiryStatus(expiryDate?: string | null): 'active' | 'expiring_soon' | 'expired' {
    if (!expiryDate) return 'active'
    const parsed = Date.parse(expiryDate)
    if (Number.isNaN(parsed)) return 'active'
    const now = Date.now()
    if (parsed < now) return 'expired'
    const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000
    if (parsed - now <= thirtyDaysMs) return 'expiring_soon'
    return 'active'
}

async function getUserRow(userId: string) {
    const [row] = await db.select().from(users).where(eq(users.uid, userId)).limit(1)
    return row
}

async function ensurePrimaryMigration(userId: string, primaryCompanyId: number) {
    await Promise.all([
        db
            .update(companyDocuments)
            .set({ companyId: primaryCompanyId })
            .where(and(eq(companyDocuments.userId, userId), isNull(companyDocuments.companyId))),
        db
            .update(vaultChunks)
            .set({ companyId: primaryCompanyId })
            .where(and(eq(vaultChunks.userId, userId), isNull(vaultChunks.companyId))),
        db
            .update(tenders)
            .set({ companyId: primaryCompanyId })
            .where(and(eq(tenders.userId, userId), isNull(tenders.companyId)))
    ])
}

export async function getOrCreateProfile(userId: string, requestedCompanyId?: number | null) {
    try {
        const userRow = await getUserRow(userId)
        const tier = assertAllowedEnum(userRow?.subscriptionTier, ALLOWED_SUBSCRIPTION_TIERS, 'pro')
        const companies = await db.select().from(companyProfiles).where(eq(companyProfiles.userId, userId)).orderBy(asc(companyProfiles.id))

        if (companies.length === 0) {
            const [inserted] = await db
                .insert(companyProfiles)
                .values({
                    userId,
                    isPrimary: true,
                    companyName: '',
                    subscriptionTier: tier,
                    bankingDetails: {},
                    directors: [],
                    authorisedSignatories: [],
                    projectReferences: [],
                    teamMembers: [],
                    certifications: []
                })
                .returning()

            await db.update(users).set({ activeCompanyId: inserted.id, updatedAt: new Date() }).where(eq(users.uid, userId))
            await ensurePrimaryMigration(userId, inserted.id)
            return { ...inserted, subscriptionTier: tier }
        }

        let primary = companies.find((c) => c.isPrimary) || companies[0]
        if (!primary.isPrimary) {
            const [updatedPrimary] = await db
                .update(companyProfiles)
                .set({ isPrimary: true })
                .where(and(eq(companyProfiles.id, primary.id), eq(companyProfiles.userId, userId)))
                .returning()
            if (updatedPrimary) primary = updatedPrimary
            await ensurePrimaryMigration(userId, primary.id)
        }

        const targetId = requestedCompanyId ?? userRow?.activeCompanyId ?? primary.id
        const resolved = companies.find((c) => c.id === targetId) || primary

        if (userRow && userRow.activeCompanyId !== resolved.id && !requestedCompanyId) {
            await db.update(users).set({ activeCompanyId: resolved.id }).where(eq(users.uid, userId))
        }

        return { ...resolved, subscriptionTier: tier }
    } catch (error) {
        console.error('Failed to get/create company profile:', error)
        throw new Error('Failed to load company profile.', { cause: error })
    }
}

export async function listUserCompanies(userId: string) {
    const activeProfile = await getOrCreateProfile(userId)
    const userRow = await getUserRow(userId)
    const tier = assertAllowedEnum(userRow?.subscriptionTier, ALLOWED_SUBSCRIPTION_TIERS, 'pro')
    const companies = await db.select().from(companyProfiles).where(eq(companyProfiles.userId, userId)).orderBy(asc(companyProfiles.id))

    const currentCount = companies.length
    const isPremium = tier === 'premium'

    return {
        subscriptionTier: tier,
        activeCompanyId: activeProfile.id,
        currentCount,
        maxAllowedForPlan: isPremium ? null : NON_PREMIUM_MAX_COMPANIES,
        requiresPremiumForMore: !isPremium && currentCount >= NON_PREMIUM_MAX_COMPANIES,
        companies: companies.map((c) => ({
            ...c,
            subscriptionTier: tier
        }))
    }
}

export async function createCompanyProfile(userId: string, actorEmail: string, input: UpsertProfileInput) {
    // Ensure initial company & primary state exist first
    await getOrCreateProfile(userId)
    const userRow = await getUserRow(userId)
    const tier = assertAllowedEnum(userRow?.subscriptionTier, ALLOWED_SUBSCRIPTION_TIERS, 'pro')
    const existingCompanies = await db
        .select()
        .from(companyProfiles)
        .where(eq(companyProfiles.userId, userId))
        .orderBy(asc(companyProfiles.id))

    // Enforce plan limit: 1-3 companies allowed on Free/Pro/Team; 4+ strictly requires Premium
    if (existingCompanies.length >= NON_PREMIUM_MAX_COMPANIES && tier !== 'premium') {
        throw new PlanUpgradeRequiredError(
            `Your ${tier.toUpperCase()} plan allows up to ${NON_PREMIUM_MAX_COMPANIES} companies under your account. Subscribe to Premium to register 4 or more companies.`,
            existingCompanies.length,
            NON_PREMIUM_MAX_COMPANIES,
            tier
        )
    }

    const companyName = cleanText(input.companyName, 180)
    const registrationNumber = cleanText(input.registrationNumber, 80)
    const taxPin = cleanText(input.taxPin, 80)
    const csdNumber = cleanText(input.csdNumber, 60)
    const bbbeeLevel = cleanText(input.bbbeeLevel, 80)
    const contactEmail = cleanText(input.contactEmail, 160)
    const contactPhone = cleanText(input.contactPhone, 60)
    const physicalAddress = cleanText(input.physicalAddress, 500)
    const rawPostal = cleanText(input.postalAddress, 500)
    const postalAddress = input.sameAsPhysical || !rawPostal ? physicalAddress : rawPostal

    const missingFields: string[] = []
    if (!companyName) missingFields.push('Registered Legal Company Name')
    if (!registrationNumber) missingFields.push('CIPC Registration Number')
    if (!taxPin) missingFields.push('SARS Tax PIN')
    if (!csdNumber) missingFields.push('CSD Supplier Number')
    if (!bbbeeLevel) missingFields.push('B-BBEE Level')
    if (!contactEmail) missingFields.push('Contact Email')
    if (!contactPhone) missingFields.push('Contact Phone')
    if (!physicalAddress) missingFields.push('Physical Address')
    if (!postalAddress) missingFields.push('Postal Address')

    if (missingFields.length > 0) {
        throw new Error(`Please complete all mandatory company details: ${missingFields.join(', ')}.`)
    }

    if (input.website && input.website.trim()) {
        validateSafeExternalUrl(input.website)
    }

    const [created] = await db
        .insert(companyProfiles)
        .values({
            userId,
            isPrimary: existingCompanies.length === 0,
            companyName,
            tradingName: cleanText(input.tradingName, 180),
            registrationNumber,
            taxPin,
            taxComplianceStatus: cleanText(input.taxComplianceStatus || 'pending', 40) || 'pending',
            taxExpiryDate: cleanText(input.taxExpiryDate, 40),
            vatNumber: cleanText(input.vatNumber, 60),
            csdNumber,
            csdStatus: cleanText(input.csdStatus || 'pending', 40) || 'pending',
            bbbeeLevel,
            bbbeeCertificateNumber: cleanText(input.bbbeeCertificateNumber, 80),
            bbbeeExpiryDate: cleanText(input.bbbeeExpiryDate, 40),
            cidbGrading: cleanText(input.cidbGrading, 80),
            contactEmail,
            contactPhone,
            physicalAddress,
            postalAddress,
            billingAddress: cleanText(input.billingAddress, 500) || physicalAddress,
            website: cleanText(input.website, 260),
            capabilityStatement: cleanText(input.capabilityStatement, 8000),
            industryClassifications: Array.isArray(input.industryClassifications) ? input.industryClassifications.slice(0, 30) : [],
            geographicCoverage: Array.isArray(input.geographicCoverage) ? input.geographicCoverage.slice(0, 20) : [],
            subscriptionTier: tier,
            bankingDetails: input.bankingDetails || {},
            directors: Array.isArray(input.directors) ? input.directors.slice(0, 40) : [],
            authorisedSignatories: Array.isArray(input.authorisedSignatories) ? input.authorisedSignatories.slice(0, 30) : [],
            projectReferences: Array.isArray(input.projectReferences) ? input.projectReferences.slice(0, 50) : [],
            teamMembers: Array.isArray(input.teamMembers) ? input.teamMembers.slice(0, 50) : [],
            certifications: Array.isArray(input.certifications) ? input.certifications.slice(0, 50) : []
        })
        .returning()

    await db.update(users).set({ activeCompanyId: created.id, updatedAt: new Date() }).where(eq(users.uid, userId))

    await indexDocumentChunks({
        userId,
        companyId: created.id,
        documentId: null,
        sourceType: 'profile',
        text: buildProfileRagCorpus(created),
        metadata: {
            category: 'company_profile',
            title: `${created.companyName || 'Company'} Profile v1`
        }
    })

    await recordAuditLog({
        userId,
        actorEmail,
        entityType: 'company_profile',
        entityId: created.id,
        action: 'create',
        details: {
            companyName: created.companyName,
            companyCount: existingCompanies.length + 1,
            subscriptionTier: tier
        }
    })

    return { ...created, subscriptionTier: tier }
}

function buildProfileRagCorpus(profile: typeof companyProfiles.$inferSelect): string {
    return [
        `Company Name: ${profile.companyName} (Trading as: ${profile.tradingName || 'N/A'})`,
        `Registration: ${profile.registrationNumber}, VAT: ${profile.vatNumber}, CSD: ${profile.csdNumber} (${profile.csdStatus})`,
        `Tax PIN: ${profile.taxPin} (${profile.taxComplianceStatus}, Expiry: ${profile.taxExpiryDate || 'N/A'})`,
        `B-BBEE Level: ${profile.bbbeeLevel}, Certificate: ${profile.bbbeeCertificateNumber}, Expiry: ${profile.bbbeeExpiryDate || 'N/A'}`,
        `CIDB Grading: ${profile.cidbGrading || 'N/A'}`,
        `Contact: ${profile.contactEmail || 'N/A'} | ${profile.contactPhone || 'N/A'}`,
        `Physical Address: ${profile.physicalAddress || 'N/A'}`,
        `Postal Address: ${profile.postalAddress || 'N/A'}`,
        `Capability Statement:\n${profile.capabilityStatement || ''}`,
        `Directors:\n${(profile.directors || [])
            .map((d) => `- ${d.name} (${d.role || 'Director'}, Ownership: ${d.ownershipPercent ?? 'N/A'}%)`)
            .join('\n')}`,
        `Past Project References:\n${(profile.projectReferences || [])
            .map((p) => `- ${p.projectName} for ${p.client} (${p.contractValue || 'N/A'}, ${p.period || 'N/A'}): ${p.summary || ''}`)
            .join('\n')}`,
        `Key Team Members:\n${(profile.teamMembers || [])
            .map((t) => `- ${t.name} — ${t.role} (${t.qualification || ''}, ${t.yearsExperience ?? 0} yrs exp)`)
            .join('\n')}`,
        `Certifications:\n${(profile.certifications || [])
            .map((c) => `- ${c.name} (${c.issuer || ''}, No: ${c.certificateNumber || ''}, Exp: ${c.expiryDate || 'N/A'})`)
            .join('\n')}`
    ].join('\n\n')
}

export async function switchActiveCompany(userId: string, actorEmail: string, companyId: number) {
    const [target] = await db
        .select()
        .from(companyProfiles)
        .where(and(eq(companyProfiles.id, companyId), eq(companyProfiles.userId, userId)))
        .limit(1)

    if (!target) {
        throw new Error('Company profile not found under your account.')
    }

    await db.update(users).set({ activeCompanyId: target.id, updatedAt: new Date() }).where(eq(users.uid, userId))

    await recordAuditLog({
        userId,
        actorEmail,
        entityType: 'company_profile',
        entityId: target.id,
        action: 'switch_company',
        details: { companyName: target.companyName }
    })

    return target
}

export async function deleteCompanyProfile(userId: string, actorEmail: string, companyId: number) {
    const companies = await db.select().from(companyProfiles).where(eq(companyProfiles.userId, userId)).orderBy(asc(companyProfiles.id))

    const target = companies.find((c) => c.id === companyId)
    if (!target) {
        throw new Error('Company not found.')
    }
    if (companies.length <= 1) {
        throw new Error('At least one company profile must remain active on your account.')
    }

    await db.delete(companyProfiles).where(and(eq(companyProfiles.id, companyId), eq(companyProfiles.userId, userId)))

    const remaining = companies.filter((c) => c.id !== companyId)
    const nextActive = remaining.find((c) => c.isPrimary) || remaining[0]
    if (nextActive && !nextActive.isPrimary) {
        await db.update(companyProfiles).set({ isPrimary: true }).where(eq(companyProfiles.id, nextActive.id))
    }
    await db
        .update(users)
        .set({ activeCompanyId: nextActive?.id ?? null, updatedAt: new Date() })
        .where(eq(users.uid, userId))

    await recordAuditLog({
        userId,
        actorEmail,
        entityType: 'company_profile',
        entityId: companyId,
        action: 'delete',
        details: { companyName: target.companyName }
    })
}

export async function updateSubscriptionTier(userId: string, actorEmail: string, requestedTier: string) {
    if (!(ALLOWED_SUBSCRIPTION_TIERS as readonly string[]).includes(requestedTier)) {
        throw new Error('Invalid subscription tier. Allowed plans: free, pro, team, premium.')
    }
    const nextTier = requestedTier as AccountSubscriptionTier

    const companies = await db.select().from(companyProfiles).where(eq(companyProfiles.userId, userId))
    if (nextTier !== 'premium' && companies.length > NON_PREMIUM_MAX_COMPANIES) {
        throw new Error(
            `You currently manage ${companies.length} companies. Remove companies down to ${NON_PREMIUM_MAX_COMPANIES} or fewer before downgrading from Premium.`
        )
    }

    await db.update(users).set({ subscriptionTier: nextTier, updatedAt: new Date() }).where(eq(users.uid, userId))
    await db.update(companyProfiles).set({ subscriptionTier: nextTier, updatedAt: new Date() }).where(eq(companyProfiles.userId, userId))

    await recordAuditLog({
        userId,
        actorEmail,
        entityType: 'company_profile',
        entityId: userId,
        action: 'subscription_change',
        details: { subscriptionTier: nextTier, companyCount: companies.length }
    })

    return listUserCompanies(userId)
}

export interface UpsertProfileInput {
    companyName?: string
    tradingName?: string
    registrationNumber?: string
    taxPin?: string
    taxComplianceStatus?: string
    taxExpiryDate?: string
    vatNumber?: string
    csdNumber?: string
    csdStatus?: string
    bbbeeLevel?: string
    bbbeeCertificateNumber?: string
    bbbeeExpiryDate?: string
    cidbGrading?: string
    contactEmail?: string
    contactPhone?: string
    physicalAddress?: string
    postalAddress?: string
    sameAsPhysical?: boolean
    billingAddress?: string
    website?: string
    capabilityStatement?: string
    industryClassifications?: string[]
    geographicCoverage?: string[]
    bankingDetails?: BankingDetails
    directors?: DirectorRecord[]
    authorisedSignatories?: AuthorisedSignatory[]
    projectReferences?: ProjectReference[]
    teamMembers?: TeamMemberRecord[]
    certifications?: CertificationRecord[]
}

export async function updateCompanyProfile(userId: string, actorEmail: string, input: UpsertProfileInput, companyId?: number | null) {
    const current = await getOrCreateProfile(userId, companyId)
    const nextVersion = (current.version || 1) + 1

    if (input.website && input.website.trim()) {
        validateSafeExternalUrl(input.website)
    }

    const nextPhysical = input.physicalAddress !== undefined ? cleanText(input.physicalAddress, 500) : current.physicalAddress || ''
    const nextPostal =
        input.sameAsPhysical === true
            ? nextPhysical
            : input.postalAddress !== undefined
            ? cleanText(input.postalAddress, 500) || nextPhysical
            : undefined

    try {
        // Note: subscriptionTier is never accepted from profile edits; it is managed solely via /subscription
        const [updated] = await db
            .update(companyProfiles)
            .set({
                ...(input.companyName !== undefined ? { companyName: cleanText(input.companyName, 180) } : {}),
                ...(input.tradingName !== undefined ? { tradingName: cleanText(input.tradingName, 180) } : {}),
                ...(input.registrationNumber !== undefined ? { registrationNumber: cleanText(input.registrationNumber, 80) } : {}),
                ...(input.taxPin !== undefined ? { taxPin: cleanText(input.taxPin, 80) } : {}),
                ...(input.taxComplianceStatus !== undefined ? { taxComplianceStatus: cleanText(input.taxComplianceStatus, 40) } : {}),
                ...(input.taxExpiryDate !== undefined ? { taxExpiryDate: cleanText(input.taxExpiryDate, 40) } : {}),
                ...(input.vatNumber !== undefined ? { vatNumber: cleanText(input.vatNumber, 60) } : {}),
                ...(input.csdNumber !== undefined ? { csdNumber: cleanText(input.csdNumber, 60) } : {}),
                ...(input.csdStatus !== undefined ? { csdStatus: cleanText(input.csdStatus, 40) } : {}),
                ...(input.bbbeeLevel !== undefined ? { bbbeeLevel: cleanText(input.bbbeeLevel, 80) } : {}),
                ...(input.bbbeeCertificateNumber !== undefined
                    ? { bbbeeCertificateNumber: cleanText(input.bbbeeCertificateNumber, 80) }
                    : {}),
                ...(input.bbbeeExpiryDate !== undefined ? { bbbeeExpiryDate: cleanText(input.bbbeeExpiryDate, 40) } : {}),
                ...(input.cidbGrading !== undefined ? { cidbGrading: cleanText(input.cidbGrading, 80) } : {}),
                ...(input.contactEmail !== undefined ? { contactEmail: cleanText(input.contactEmail, 160) } : {}),
                ...(input.contactPhone !== undefined ? { contactPhone: cleanText(input.contactPhone, 60) } : {}),
                ...(input.physicalAddress !== undefined ? { physicalAddress: nextPhysical } : {}),
                ...(nextPostal !== undefined ? { postalAddress: nextPostal } : {}),
                ...(input.billingAddress !== undefined ? { billingAddress: cleanText(input.billingAddress, 500) } : {}),
                ...(input.website !== undefined ? { website: cleanText(input.website, 260) } : {}),
                ...(input.capabilityStatement !== undefined ? { capabilityStatement: cleanText(input.capabilityStatement, 8000) } : {}),
                ...(input.industryClassifications !== undefined
                    ? { industryClassifications: input.industryClassifications.slice(0, 30) }
                    : {}),
                ...(input.geographicCoverage !== undefined ? { geographicCoverage: input.geographicCoverage.slice(0, 20) } : {}),
                ...(input.bankingDetails !== undefined ? { bankingDetails: input.bankingDetails } : {}),
                ...(input.directors !== undefined ? { directors: input.directors.slice(0, 40) } : {}),
                ...(input.authorisedSignatories !== undefined ? { authorisedSignatories: input.authorisedSignatories.slice(0, 30) } : {}),
                ...(input.projectReferences !== undefined ? { projectReferences: input.projectReferences.slice(0, 50) } : {}),
                ...(input.teamMembers !== undefined ? { teamMembers: input.teamMembers.slice(0, 50) } : {}),
                ...(input.certifications !== undefined ? { certifications: input.certifications.slice(0, 50) } : {}),
                version: nextVersion,
                updatedAt: new Date()
            })
            .where(and(eq(companyProfiles.id, current.id), eq(companyProfiles.userId, userId)))
            .returning()

        await indexDocumentChunks({
            userId,
            companyId: updated.id,
            documentId: null,
            sourceType: 'profile',
            text: buildProfileRagCorpus(updated),
            metadata: {
                category: 'company_profile',
                title: `${updated.companyName || 'Company'} Profile v${nextVersion}`
            }
        })

        await recordAuditLog({
            userId,
            actorEmail,
            entityType: 'company_profile',
            entityId: updated.id,
            action: 'update',
            details: { version: nextVersion, companyName: updated.companyName }
        })

        return updated
    } catch (error) {
        console.error('Failed to update company profile:', error)
        throw new Error('Failed to save company profile.', { cause: error })
    }
}

export async function listVaultDocuments(userId: string, companyId?: number | null) {
    try {
        const profile = await getOrCreateProfile(userId, companyId)
        const docs = await db
            .select()
            .from(companyDocuments)
            .where(and(eq(companyDocuments.userId, userId), eq(companyDocuments.companyId, profile.id)))
            .orderBy(desc(companyDocuments.createdAt))

        return docs.map((doc) => {
            const expiryState = computeDocExpiryStatus(doc.expiryDate)
            return {
                ...doc,
                computedStatus: doc.status === 'superseded' ? 'superseded' : expiryState
            }
        })
    } catch (error) {
        console.error('Failed to list vault documents:', error)
        throw new Error('Failed to retrieve vault documents.', { cause: error })
    }
}

export async function uploadVaultDocument(params: {
    userId: string
    actorEmail: string
    companyId?: number | null
    file: Express.Multer.File
    category: string
    title?: string
    docNumber?: string
    issueDate?: string
    expiryDate?: string
    verified?: boolean
}) {
    const profile = await getOrCreateProfile(params.userId, params.companyId)
    const storageKey = await saveStorageFile({
        userId: params.userId,
        namespace: 'vault',
        fileName: params.file.originalname,
        buffer: params.file.buffer
    })

    const safeCategory = cleanText(params.category || 'other', 60) || 'other'
    // Check if previous versions exist in same company + category + title
    const existingDocs = await db
        .select()
        .from(companyDocuments)
        .where(
            and(
                eq(companyDocuments.userId, params.userId),
                eq(companyDocuments.companyId, profile.id),
                eq(companyDocuments.category, safeCategory)
            )
        )
        .orderBy(desc(companyDocuments.version))

    const title = cleanText(params.title, 200) || cleanText(params.file.originalname, 200) || 'Document'
    const matchingPrev = existingDocs.find((d) => d.status !== 'superseded' && d.title.toLowerCase() === title.toLowerCase())
    const nextVersion = matchingPrev ? matchingPrev.version + 1 : 1

    if (matchingPrev) {
        await db
            .update(companyDocuments)
            .set({ status: 'superseded', updatedAt: new Date() })
            .where(and(eq(companyDocuments.id, matchingPrev.id), eq(companyDocuments.userId, params.userId)))
    }

    let extractedText = ''
    try {
        const parsed = await parseUploadedDocument({
            buffer: params.file.buffer,
            fileName: params.file.originalname,
            mimeType: params.file.mimetype
        })
        extractedText = parsed.extractedText
    } catch (error) {
        console.warn('Vault document text extraction failed:', error)
    }

    const providedDocNum = cleanText(params.docNumber, 100)
    const providedIssue = cleanText(params.issueDate, 40)
    const providedExpiry = cleanText(params.expiryDate, 40)
    const expiryState = computeDocExpiryStatus(providedExpiry)
    const status = expiryState === 'expired' ? 'expired' : 'active'

    const [inserted] = await db
        .insert(companyDocuments)
        .values({
            userId: params.userId,
            companyId: profile.id,
            category: safeCategory,
            title,
            fileName: cleanText(params.file.originalname, 240) || 'document',
            mimeType: params.file.mimetype,
            fileSize: params.file.size,
            storageKey,
            docNumber: providedDocNum,
            issueDate: providedIssue,
            expiryDate: providedExpiry,
            verified: Boolean(params.verified),
            verifiedBy: params.verified ? params.actorEmail : null,
            verifiedAt: params.verified ? new Date() : null,
            status,
            version: nextVersion,
            parentDocId: matchingPrev ? matchingPrev.id : null,
            extractedText,
            vectorized: false
        })
        .returning()

    let finalDoc = inserted
    let autoFilledProfileFields: string[] = []

    // Auto-extract document metadata (docNumber/issueDate/expiryDate) & populate empty Company Profile fields
    try {
        const mergeResult = await extractAndMergeVaultDocument({
            userId: params.userId,
            actorEmail: params.actorEmail,
            companyId: profile.id,
            doc: inserted,
            fileBuffer: params.file.buffer,
            mimeType: params.file.mimetype
        })
        finalDoc = mergeResult.updatedDoc
        autoFilledProfileFields = mergeResult.autoFilledProfileFields
    } catch (err) {
        console.warn('Vault upload auto-extraction skipped:', err)
    }

    if (extractedText.trim().length > 0) {
        const chunkCount = await indexDocumentChunks({
            userId: params.userId,
            companyId: profile.id,
            documentId: finalDoc.id,
            sourceType: 'document',
            text: extractedText,
            metadata: {
                category: finalDoc.category,
                title: finalDoc.title,
                fileName: finalDoc.fileName
            }
        })
        if (chunkCount > 0) {
            await db.update(companyDocuments).set({ vectorized: true }).where(eq(companyDocuments.id, finalDoc.id))
            finalDoc = { ...finalDoc, vectorized: true }
        }
    }

    await recordAuditLog({
        userId: params.userId,
        actorEmail: params.actorEmail,
        entityType: 'company_document',
        entityId: finalDoc.id,
        action: 'upload',
        details: {
            companyId: profile.id,
            category: finalDoc.category,
            title: finalDoc.title,
            version: finalDoc.version,
            vectorized: finalDoc.vectorized,
            autoFilledProfileFields
        }
    })

    return {
        ...finalDoc,
        autoFilledProfileFields
    }
}

export async function updateVaultDocumentMetadata(params: {
    userId: string
    actorEmail: string
    documentId: number
    verified?: boolean
    expiryDate?: string
    docNumber?: string
    category?: string
    title?: string
}) {
    const [existing] = await db
        .select()
        .from(companyDocuments)
        .where(and(eq(companyDocuments.id, params.documentId), eq(companyDocuments.userId, params.userId)))
        .limit(1)

    if (!existing) {
        throw new Error('Document not found.')
    }

    const nextExpiry = params.expiryDate !== undefined ? cleanText(params.expiryDate, 40) : existing.expiryDate
    const expiryState = computeDocExpiryStatus(nextExpiry)
    const nextStatus = existing.status === 'superseded' ? 'superseded' : expiryState === 'expired' ? 'expired' : 'active'

    const [updated] = await db
        .update(companyDocuments)
        .set({
            ...(params.title !== undefined ? { title: cleanText(params.title, 200) } : {}),
            ...(params.category !== undefined ? { category: cleanText(params.category, 60) } : {}),
            ...(params.docNumber !== undefined ? { docNumber: cleanText(params.docNumber, 100) } : {}),
            ...(params.expiryDate !== undefined ? { expiryDate: nextExpiry } : {}),
            ...(params.verified !== undefined
                ? {
                      verified: params.verified,
                      verifiedBy: params.verified ? params.actorEmail : null,
                      verifiedAt: params.verified ? new Date() : null
                  }
                : {}),
            status: nextStatus,
            updatedAt: new Date()
        })
        .where(and(eq(companyDocuments.id, params.documentId), eq(companyDocuments.userId, params.userId)))
        .returning()

    await recordAuditLog({
        userId: params.userId,
        actorEmail: params.actorEmail,
        entityType: 'company_document',
        entityId: updated.id,
        action: params.verified !== undefined ? (params.verified ? 'verify' : 'unverify') : 'update',
        details: { title: updated.title, verified: updated.verified, expiryDate: updated.expiryDate }
    })

    return updated
}

export async function deleteVaultDocument(userId: string, actorEmail: string, documentId: number) {
    const [existing] = await db
        .select()
        .from(companyDocuments)
        .where(and(eq(companyDocuments.id, documentId), eq(companyDocuments.userId, userId)))
        .limit(1)

    if (!existing) {
        throw new Error('Document not found.')
    }

    await db.delete(companyDocuments).where(and(eq(companyDocuments.id, documentId), eq(companyDocuments.userId, userId)))
    await deleteStorageFile(existing.storageKey)

    await recordAuditLog({
        userId,
        actorEmail,
        entityType: 'company_document',
        entityId: documentId,
        action: 'delete',
        details: { title: existing.title, fileName: existing.fileName }
    })
}

export async function downloadVaultDocumentBuffer(userId: string, documentId: number) {
    const [doc] = await db
        .select()
        .from(companyDocuments)
        .where(and(eq(companyDocuments.id, documentId), eq(companyDocuments.userId, userId)))
        .limit(1)

    if (!doc) {
        throw new Error('Document not found.')
    }
    const buffer = await readStorageFile(doc.storageKey)
    return { doc, buffer }
}

export async function computeVaultComplianceCoverage(userId: string, companyId?: number | null) {
    const profile = await getOrCreateProfile(userId, companyId)
    const docs = await listVaultDocuments(userId, profile.id)
    const activeDocs = docs.filter((d) => d.status !== 'superseded')

    const items = VAULT_DOCUMENT_CATEGORIES.map((cat) => {
        const matching = activeDocs.filter((d) => d.category === cat.key)
        const nonExpired = matching.filter((d) => computeDocExpiryStatus(d.expiryDate) !== 'expired')
        const expiringSoon = matching.some((d) => computeDocExpiryStatus(d.expiryDate) === 'expiring_soon')
        const verified = matching.some((d) => d.verified)
        const latestDoc = matching[0] || null

        let state: 'present' | 'expiring_soon' | 'expired' | 'missing' = 'missing'
        if (nonExpired.length > 0) {
            state = expiringSoon ? 'expiring_soon' : 'present'
        } else if (matching.length > 0) {
            state = 'expired'
        }

        return {
            key: cat.key,
            category: cat.key,
            label: cat.label,
            mandatory: cat.mandatory,
            state,
            status: state,
            verified,
            documentCount: matching.length,
            latestDocId: latestDoc?.id ?? null,
            latestExpiry: latestDoc?.expiryDate || null
        }
    })

    const mandatoryItems = items.filter((i) => i.mandatory)
    const presentCount = mandatoryItems.filter((i) => i.state === 'present' || i.state === 'expiring_soon').length
    const expiredCount = items.filter((i) => i.state === 'expired').length
    const expiringSoonCount = items.filter((i) => i.state === 'expiring_soon').length
    const missingMandatory = mandatoryItems.filter((i) => i.state === 'missing').map((i) => i.label)

    const profileFields = [
        profile.companyName,
        profile.registrationNumber,
        profile.taxPin,
        profile.csdNumber,
        profile.bbbeeLevel,
        profile.contactEmail,
        profile.physicalAddress,
        profile.capabilityStatement,
        profile.bankingDetails?.accountNumber,
        (profile.directors || []).length > 0 ? 'ok' : ''
    ]
    const profileFilled = profileFields.filter((v) => Boolean(v && String(v).trim())).length
    const profileCompletePercent = Math.round((profileFilled / profileFields.length) * 100)
    const mandatoryCoveragePercent = mandatoryItems.length > 0 ? Math.round((presentCount / mandatoryItems.length) * 100) : 100

    const complianceHealthScore = Math.max(
        0,
        Math.min(100, Math.round(profileCompletePercent * 0.4 + mandatoryCoveragePercent * 0.6 - expiredCount * 10))
    )

    return {
        companyId: profile.id,
        companyName: profile.companyName || 'Unnamed Company',
        items,
        categories: items,
        profileCompletePercent,
        mandatoryCoveragePercent,
        totalDocuments: activeDocs.length,
        expiredCount,
        expiringSoonCount,
        missingMandatory,
        complianceHealthScore,
        summary: {
            mandatoryTotal: mandatoryItems.length,
            mandatoryPresent: presentCount,
            expiredCount,
            missingMandatoryCount: missingMandatory.length,
            profileComplete: Boolean(profile.companyName && profile.registrationNumber && profile.taxPin && profile.csdNumber)
        }
    }
}

export async function detectMasterDataConflicts(userId: string, companyId?: number | null) {
    const profile = await getOrCreateProfile(userId, companyId)
    const docs = await listVaultDocuments(userId, profile.id)
    const activeDocs = docs.filter((d) => d.status !== 'superseded')
    const conflicts: MasterDataConflictItem[] = []

    const normalize = (val?: string | null) => (val || '').replace(/\s+/g, '').toUpperCase()

    for (const doc of activeDocs) {
        const text = (doc.extractedText || '').toUpperCase()
        const docNum = normalize(doc.docNumber)

        if (doc.category === 'registration' && profile.registrationNumber) {
            const regPattern = /\b\d{4}\/\d{6}\/\d{2}\b/g
            const matches = text.match(regPattern) || []
            const normProfileReg = normalize(profile.registrationNumber)
            if (matches.length > 0 && !matches.some((m) => normalize(m) === normProfileReg)) {
                conflicts.push({
                    id: `reg-${doc.id}`,
                    field: 'CIPC Registration Number',
                    profileValue: profile.registrationNumber,
                    documentTitle: doc.title,
                    documentValue: matches[0] || '',
                    severity: 'high',
                    resolved: false
                })
            } else if (docNum && normProfileReg && docNum !== normProfileReg && /\d{4}\/\d{6}\/\d{2}/.test(docNum)) {
                conflicts.push({
                    id: `reg-docnum-${doc.id}`,
                    field: 'CIPC Registration Number',
                    profileValue: profile.registrationNumber,
                    documentTitle: doc.title,
                    documentValue: doc.docNumber || docNum,
                    severity: 'high',
                    resolved: false
                })
            }
        }

        if (doc.category === 'csd' && profile.csdNumber) {
            const csdMatches = text.match(/\bMAAA\d{7}\b/g) || []
            const normCsd = normalize(profile.csdNumber)
            if (csdMatches.length > 0 && !csdMatches.some((m) => normalize(m) === normCsd)) {
                conflicts.push({
                    id: `csd-${doc.id}`,
                    field: 'CSD Supplier Number',
                    profileValue: profile.csdNumber,
                    documentTitle: doc.title,
                    documentValue: csdMatches[0] || '',
                    severity: 'high',
                    resolved: false
                })
            }
        }

        if (doc.category === 'tax' && profile.taxPin && docNum && docNum.length >= 6 && docNum !== normalize(profile.taxPin)) {
            conflicts.push({
                id: `tax-${doc.id}`,
                field: 'SARS Tax PIN / Reference',
                profileValue: profile.taxPin,
                documentTitle: doc.title,
                documentValue: doc.docNumber || docNum,
                severity: 'high',
                resolved: false
            })
        }

        if (profile.vatNumber && text.includes('VAT') && /\b4\d{9}\b/.test(text)) {
            const vatMatches = text.match(/\b4\d{9}\b/g) || []
            if (vatMatches.length > 0 && !vatMatches.some((v) => v === normalize(profile.vatNumber))) {
                conflicts.push({
                    id: `vat-${doc.id}`,
                    field: 'VAT Registration Number',
                    profileValue: profile.vatNumber,
                    documentTitle: doc.title,
                    documentValue: vatMatches[0] || '',
                    severity: 'medium',
                    resolved: false
                })
            }
        }
    }

    await db
        .update(companyProfiles)
        .set({ masterDataConflicts: conflicts, updatedAt: new Date() })
        .where(and(eq(companyProfiles.id, profile.id), eq(companyProfiles.userId, userId)))

    return {
        companyId: profile.id,
        profileVersion: profile.version,
        conflicts,
        inSync: conflicts.length === 0
    }
}

export async function getComplianceExpiryRadar(userId: string, actorEmail: string, companyId?: number | null) {
    const profile = await getOrCreateProfile(userId, companyId)
    const docs = await listVaultDocuments(userId, profile.id)
    const activeDocs = docs.filter((d) => d.status !== 'superseded')
    const userTenders = await db
        .select()
        .from(tenders)
        .where(and(eq(tenders.userId, userId), eq(tenders.companyId, profile.id)))
    const existingTasks = await db
        .select()
        .from(complianceTasks)
        .where(eq(complianceTasks.userId, userId))
        .orderBy(desc(complianceTasks.createdAt))

    const partnerDocsIssues = await db.select().from(jvPartners).where(eq(jvPartners.userId, userId))

    const ensureTask = async (candidate: {
        documentId?: number | null
        tenderId?: number | null
        category: string
        title: string
        dueDate?: string
        expiryDate?: string
        severity: 'critical' | 'warning' | 'info'
        evidenceNotes: string
    }) => {
        const duplicate = existingTasks.find(
            (t) =>
                t.status !== 'resolved' &&
                t.category === candidate.category &&
                t.title === candidate.title &&
                (candidate.documentId ? t.documentId === candidate.documentId : true)
        )
        if (duplicate) return duplicate

        const [created] = await db
            .insert(complianceTasks)
            .values({
                userId,
                documentId: candidate.documentId ?? null,
                tenderId: candidate.tenderId ?? null,
                category: candidate.category,
                title: candidate.title,
                ownerEmail: actorEmail,
                dueDate: candidate.dueDate || '',
                expiryDate: candidate.expiryDate || '',
                severity: candidate.severity,
                status: 'open',
                evidenceNotes: candidate.evidenceNotes
            })
            .returning()

        if (candidate.severity === 'critical') {
            await db.insert(notifications).values({
                userId,
                category: 'expiry',
                severity: 'critical',
                title: candidate.title,
                message: candidate.evidenceNotes,
                channel: 'in_app',
                actionRoute: '/vault'
            })
        }
        return created
    }

    for (const doc of activeDocs) {
        const state = computeDocExpiryStatus(doc.expiryDate)
        if (state === 'expired') {
            await ensureTask({
                documentId: doc.id,
                category: doc.category,
                title: `Renew expired ${doc.title}`,
                dueDate: doc.expiryDate || '',
                expiryDate: doc.expiryDate || '',
                severity: 'critical',
                evidenceNotes: `Document "${doc.fileName}" expired on ${doc.expiryDate}. Immediate renewal required to avoid administrative disqualification.`
            })
        } else if (state === 'expiring_soon') {
            await ensureTask({
                documentId: doc.id,
                category: doc.category,
                title: `Expiring within 30 days: ${doc.title}`,
                dueDate: doc.expiryDate || '',
                expiryDate: doc.expiryDate || '',
                severity: 'warning',
                evidenceNotes: `Document "${doc.fileName}" expires on ${doc.expiryDate}. Schedule renewal before submission cut-offs.`
            })
        }

        if (doc.expiryDate) {
            const docExpMs = Date.parse(doc.expiryDate)
            for (const tender of userTenders) {
                if (tender.closingDate) {
                    const closeMs = Date.parse(tender.closingDate)
                    if (!Number.isNaN(docExpMs) && !Number.isNaN(closeMs) && docExpMs < closeMs) {
                        await ensureTask({
                            documentId: doc.id,
                            tenderId: tender.id,
                            category: doc.category,
                            title: `${doc.title} expires before closing of ${tender.referenceNumber || tender.title}`,
                            dueDate: tender.closingDate,
                            expiryDate: doc.expiryDate,
                            severity: 'critical',
                            evidenceNotes: `Document expires ${doc.expiryDate}, which is prior to tender closing date ${tender.closingDate}.`
                        })
                    }
                }
            }
        }
    }

    const coverage = await computeVaultComplianceCoverage(userId, profile.id)
    for (const missingLabel of coverage.missingMandatory) {
        await ensureTask({
            category: 'missing_mandatory',
            title: `[${profile.companyName || `Company #${profile.id}`}] Upload missing mandatory compliance item: ${missingLabel}`,
            severity: 'warning',
            evidenceNotes: `Required across South African public tenders. Upload verified proof to Company Knowledge Vault.`
        })
    }

    if (profile.taxExpiryDate && computeDocExpiryStatus(profile.taxExpiryDate) !== 'active') {
        await ensureTask({
            category: 'tax',
            title: `[${profile.companyName || `Company #${profile.id}`}] SARS Tax Compliance PIN ${
                computeDocExpiryStatus(profile.taxExpiryDate) === 'expired' ? 'expired' : 'expiring soon'
            }`,
            expiryDate: profile.taxExpiryDate,
            dueDate: profile.taxExpiryDate,
            severity: 'critical',
            evidenceNotes: `Profile Tax Compliance expiry date is ${profile.taxExpiryDate}.`
        })
    }

    for (const partner of partnerDocsIssues) {
        if ((partner.outstandingDocs || []).length > 0 || partner.csdStatus !== 'active') {
            await ensureTask({
                category: 'jv_partner',
                title: `JV Partner verification needed: ${partner.companyName}`,
                severity: 'warning',
                evidenceNotes: `Outstanding JV partner docs: ${(partner.outstandingDocs || []).join(', ') || partner.csdStatus}.`
            })
        }
    }

    const tasks = await db.select().from(complianceTasks).where(eq(complianceTasks.userId, userId)).orderBy(desc(complianceTasks.createdAt))

    return {
        healthScore: coverage.complianceHealthScore,
        coverage,
        tasks
    }
}

export async function updateComplianceTaskStatus(
    userId: string,
    actorEmail: string,
    taskId: number,
    updates: { status?: 'open' | 'in_progress' | 'resolved'; evidenceNotes?: string }
) {
    const [existing] = await db
        .select()
        .from(complianceTasks)
        .where(and(eq(complianceTasks.id, taskId), eq(complianceTasks.userId, userId)))
        .limit(1)

    if (!existing) {
        throw new Error('Compliance task not found.')
    }

    const nextStatus = updates.status ? assertAllowedEnum(updates.status, ['open', 'in_progress', 'resolved'] as const, 'open') : undefined

    const [updated] = await db
        .update(complianceTasks)
        .set({
            ...(nextStatus ? { status: nextStatus } : {}),
            ...(updates.evidenceNotes !== undefined ? { evidenceNotes: cleanText(updates.evidenceNotes, 1000) } : {}),
            updatedAt: new Date()
        })
        .where(and(eq(complianceTasks.id, taskId), eq(complianceTasks.userId, userId)))
        .returning()

    await recordAuditLog({
        userId,
        actorEmail,
        entityType: 'compliance_task',
        entityId: taskId,
        action: nextStatus || 'update',
        details: { title: updated.title, status: updated.status }
    })

    return updated
}

export interface ExtractedCompanyCertificateDetails {
    companyName: string
    tradingName: string
    registrationNumber: string
    taxPin: string
    taxComplianceStatus: 'compliant' | 'pending' | 'non_compliant' | ''
    taxExpiryDate: string
    vatNumber: string
    csdNumber: string
    csdStatus: 'active' | 'pending' | 'suspended' | ''
    bbbeeLevel: string
    bbbeeCertificateNumber: string
    bbbeeExpiryDate: string
    cidbGrading: string
    contactEmail: string
    contactPhone: string
    physicalAddress: string
    postalAddress: string
    directors: DirectorRecord[]
    detectedDocuments: Array<{
        fileName: string
        detectedCategory: string
        title: string
        docNumber: string
        issueDate: string
        expiryDate: string
        summary: string
    }>
    confidence: number
    notes: string[]
}

export async function extractCompanyDetailsFromCertificates(params: {
    files: Array<{
        buffer: Buffer
        originalname: string
        mimetype: string
        hintCategory?: string
    }>
}): Promise<{
    extracted: ExtractedCompanyCertificateDetails
    postalDerivedFromPhysical: boolean
}> {
    if (!params.files || params.files.length === 0) {
        throw new Error('Please upload at least one company certificate (e.g. CoR 15, CIPC Registration, or B-BBEE Certificate).')
    }

    const ai = getGeminiClient()
    const parts: Array<Record<string, unknown>> = []

    for (let i = 0; i < Math.min(params.files.length, 6); i++) {
        const file = params.files[i]
        const lowerName = file.originalname.toLowerCase()
        const isPdf = file.mimetype === 'application/pdf' || lowerName.endsWith('.pdf')
        const isImage = file.mimetype.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(lowerName)
        const resolvedMime = isPdf
            ? 'application/pdf'
            : lowerName.endsWith('.png')
            ? 'image/png'
            : lowerName.endsWith('.webp')
            ? 'image/webp'
            : file.mimetype.startsWith('image/')
            ? file.mimetype
            : 'image/jpeg'

        parts.push({
            text: `Document #${i + 1}: "${file.originalname}" (User slot hint: ${file.hintCategory || 'auto'})`
        })

        if ((isPdf || isImage) && file.buffer.length <= 15 * 1024 * 1024) {
            parts.push({
                inlineData: {
                    mimeType: resolvedMime,
                    data: file.buffer.toString('base64')
                }
            })
        } else {
            const parsed = await parseUploadedDocument({
                buffer: file.buffer,
                fileName: file.originalname,
                mimeType: file.mimetype
            })
            parts.push({
                text: parsed.extractedText.slice(0, 45000)
            })
        }
    }

    parts.push({
        text: 'Inspect all attached company registration, CIPC (CoR 14.3 / CoR 15 / CK1), B-BBEE certificate / sworn affidavit, SARS Tax Compliance PIN, and CSD documents. Extract every verified detail present in the documents.'
    })

    const response = await ai.models.generateContent({
        model: GEMINI_TEXT_MODEL,
        contents: { parts: parts as never },
        config: {
            systemInstruction: [
                'You are an expert South African corporate compliance document parser (CIPC CoR 14.3, CoR 15.1, CoR 15.3, CK1/CK2, B-BBEE SANAS certificates, B-BBEE Sworn Affidavits, SARS Tax Compliance Status PINs, and National Treasury CSD Reports).',
                'Extract ONLY facts visibly present in the uploaded documents. NEVER invent, guess, or fabricate any registration number, tax PIN, CSD number, address, B-BBEE level, director ID, or expiry date.',
                'Leave missing string fields as "" and missing arrays as [].',
                'Format dates strictly as YYYY-MM-DD when clearly stated; otherwise return "".',
                'For physicalAddress and postalAddress: format multi-part street/PO Box addresses cleanly as single readable lines separated by commas. If postalAddress is explicitly shown, extract it verbatim; if postalAddress is not shown separately (or says "Same as physical"), return "" for postalAddress so the application can derive it from physicalAddress.',
                'For directors extracted from CoR 14.3 / CoR 15 / CIPC: include full name, RSA ID/passport number if printed, role (e.g. Director / Member), and ownershipPercent if stated.',
                'For detectedDocuments: classify each uploaded file into one of: registration, bbbee, tax, csd, company_profile, certification, insurance, banking, other.'
            ].join(' '),
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: {
                type: Type.OBJECT,
                properties: {
                    companyName: { type: Type.STRING },
                    tradingName: { type: Type.STRING },
                    registrationNumber: { type: Type.STRING },
                    taxPin: { type: Type.STRING },
                    taxComplianceStatus: { type: Type.STRING },
                    taxExpiryDate: { type: Type.STRING },
                    vatNumber: { type: Type.STRING },
                    csdNumber: { type: Type.STRING },
                    csdStatus: { type: Type.STRING },
                    bbbeeLevel: { type: Type.STRING },
                    bbbeeCertificateNumber: { type: Type.STRING },
                    bbbeeExpiryDate: { type: Type.STRING },
                    cidbGrading: { type: Type.STRING },
                    contactEmail: { type: Type.STRING },
                    contactPhone: { type: Type.STRING },
                    physicalAddress: { type: Type.STRING },
                    postalAddress: { type: Type.STRING },
                    directors: {
                        type: Type.ARRAY,
                        items: {
                            type: Type.OBJECT,
                            properties: {
                                name: { type: Type.STRING },
                                idNumber: { type: Type.STRING },
                                role: { type: Type.STRING },
                                ownershipPercent: { type: Type.NUMBER },
                                appointmentDate: { type: Type.STRING },
                                hdStatus: { type: Type.STRING }
                            }
                        }
                    },
                    detectedDocuments: {
                        type: Type.ARRAY,
                        items: {
                            type: Type.OBJECT,
                            properties: {
                                fileName: { type: Type.STRING },
                                detectedCategory: { type: Type.STRING },
                                title: { type: Type.STRING },
                                docNumber: { type: Type.STRING },
                                issueDate: { type: Type.STRING },
                                expiryDate: { type: Type.STRING },
                                summary: { type: Type.STRING }
                            }
                        }
                    },
                    confidence: { type: Type.NUMBER },
                    notes: { type: Type.ARRAY, items: { type: Type.STRING } }
                }
            }
        }
    })

    const rawText = (response.text ?? '').trim()
    if (!rawText) {
        throw new Error('Certificate extraction returned an empty response.')
    }

    const parsed = JSON.parse(rawText) as Partial<ExtractedCompanyCertificateDetails>

    const physicalAddress = cleanText(parsed.physicalAddress, 500)
    const rawPostal = cleanText(parsed.postalAddress, 500)
    const postalDerivedFromPhysical = Boolean(physicalAddress && !rawPostal)
    const postalAddress = rawPostal || physicalAddress

    const allowedCategories = new Set(VAULT_DOCUMENT_CATEGORIES.map((c) => c.key as string))
    const rawTaxStatus = cleanText(parsed.taxComplianceStatus, 40).toLowerCase()
    const taxComplianceStatus: ExtractedCompanyCertificateDetails['taxComplianceStatus'] =
        rawTaxStatus === 'compliant' || rawTaxStatus === 'pending' || rawTaxStatus === 'non_compliant' ? rawTaxStatus : ''

    const rawCsdStatus = cleanText(parsed.csdStatus, 40).toLowerCase()
    const csdStatus: ExtractedCompanyCertificateDetails['csdStatus'] =
        rawCsdStatus === 'active' || rawCsdStatus === 'pending' || rawCsdStatus === 'suspended' ? rawCsdStatus : ''

    const directors: DirectorRecord[] = Array.isArray(parsed.directors)
        ? parsed.directors
              .filter((d) => d && cleanText(d.name, 140))
              .slice(0, 40)
              .map((d) => ({
                  name: cleanText(d.name, 140),
                  idNumber: cleanText(d.idNumber, 40) || undefined,
                  role: cleanText(d.role, 80) || 'Director',
                  ownershipPercent:
                      typeof d.ownershipPercent === 'number' && Number.isFinite(d.ownershipPercent) ? d.ownershipPercent : undefined,
                  appointmentDate: cleanText(d.appointmentDate, 40) || undefined,
                  hdStatus: cleanText(d.hdStatus, 60) || undefined
              }))
        : []

    const detectedDocuments = Array.isArray(parsed.detectedDocuments)
        ? parsed.detectedDocuments.slice(0, 6).map((doc) => {
              const cat = cleanText(doc.detectedCategory, 60).toLowerCase()
              return {
                  fileName: cleanText(doc.fileName, 240),
                  detectedCategory: allowedCategories.has(cat) ? cat : 'other',
                  title: cleanText(doc.title, 200) || cleanText(doc.fileName, 200) || 'Company Certificate',
                  docNumber: cleanText(doc.docNumber, 100),
                  issueDate: cleanText(doc.issueDate, 40),
                  expiryDate: cleanText(doc.expiryDate, 40),
                  summary: cleanText(doc.summary, 300)
              }
          })
        : []

    const notes = Array.isArray(parsed.notes)
        ? parsed.notes
              .map((n) => cleanText(n, 240))
              .filter(Boolean)
              .slice(0, 8)
        : []
    if (postalDerivedFromPhysical) {
        notes.push('Postal address was automatically derived from the extracted physical address.')
    }

    const extracted: ExtractedCompanyCertificateDetails = {
        companyName: cleanText(parsed.companyName, 180),
        tradingName: cleanText(parsed.tradingName, 180),
        registrationNumber: cleanText(parsed.registrationNumber, 80),
        taxPin: cleanText(parsed.taxPin, 80),
        taxComplianceStatus,
        taxExpiryDate: cleanText(parsed.taxExpiryDate, 40),
        vatNumber: cleanText(parsed.vatNumber, 60),
        csdNumber: cleanText(parsed.csdNumber, 60),
        csdStatus,
        bbbeeLevel: cleanText(parsed.bbbeeLevel, 80),
        bbbeeCertificateNumber: cleanText(parsed.bbbeeCertificateNumber, 80),
        bbbeeExpiryDate: cleanText(parsed.bbbeeExpiryDate, 40),
        cidbGrading: cleanText(parsed.cidbGrading, 80),
        contactEmail: cleanText(parsed.contactEmail, 160),
        contactPhone: cleanText(parsed.contactPhone, 60),
        physicalAddress,
        postalAddress,
        directors,
        detectedDocuments,
        confidence:
            typeof parsed.confidence === 'number' && Number.isFinite(parsed.confidence)
                ? Math.max(0, Math.min(1, parsed.confidence))
                : 0.85,
        notes
    }

    return {
        extracted,
        postalDerivedFromPhysical
    }
}

interface VaultDocAutoExtraction {
    docNumber?: string
    issueDate?: string
    expiryDate?: string
    companyName?: string
    tradingName?: string
    registrationNumber?: string
    taxPin?: string
    taxComplianceStatus?: 'compliant' | 'pending' | 'non_compliant' | ''
    taxExpiryDate?: string
    vatNumber?: string
    csdNumber?: string
    csdStatus?: 'active' | 'pending' | 'suspended' | ''
    bbbeeLevel?: string
    bbbeeCertificateNumber?: string
    bbbeeExpiryDate?: string
    cidbGrading?: string
    contactEmail?: string
    contactPhone?: string
    physicalAddress?: string
    postalAddress?: string
    capabilityStatement?: string
    bankingDetails?: {
        bankName?: string
        branchCode?: string
        accountName?: string
        accountNumber?: string
        accountType?: string
    }
    directors?: DirectorRecord[]
    teamMembers?: TeamMemberRecord[]
    projectReferences?: ProjectReference[]
    certifications?: CertificationRecord[]
}

function deterministicDocRegexExtract(text: string): Partial<VaultDocAutoExtraction> {
    const out: Partial<VaultDocAutoExtraction> = {}
    const regMatch = text.match(/\b(\d{4}\/\d{6}\/\d{2})\b/)
    if (regMatch) out.registrationNumber = regMatch[1]

    const csdMatch = text.match(/\b(MAAA\d{7})\b/i)
    if (csdMatch) out.csdNumber = csdMatch[1].toUpperCase()

    const vatMatch = text.match(/VAT[^0-9]{0,25}\b(4\d{9})\b/i)
    if (vatMatch) out.vatNumber = vatMatch[1]

    const emailMatch = text.match(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i)
    if (emailMatch) out.contactEmail = emailMatch[0]

    const bbbeeMatch = text.match(/Level\s+([1-8])\b/i)
    if (bbbeeMatch) out.bbbeeLevel = `Level ${bbbeeMatch[1]}`

    const cidbMatch = text.match(/\b([1-9](?:GB|CE|ME|EB|EP|SJ|SQ|SH|SI|SL|SO|SP))\b/i)
    if (cidbMatch) out.cidbGrading = cidbMatch[1].toUpperCase()

    return out
}

export async function extractAndMergeVaultDocument(params: {
    userId: string
    actorEmail: string
    companyId: number
    doc: typeof companyDocuments.$inferSelect
    fileBuffer?: Buffer
    mimeType?: string
}): Promise<{
    updatedDoc: typeof companyDocuments.$inferSelect
    autoFilledProfileFields: string[]
}> {
    const profile = await getOrCreateProfile(params.userId, params.companyId)
    const rawText = (params.doc.extractedText || '').trim()
    const regexFallback = deterministicDocRegexExtract(rawText)

    let aiParsed: VaultDocAutoExtraction = {}

    if (process.env.GEMINI_API_KEY && (params.fileBuffer || rawText.length >= 25)) {
        try {
            const ai = getGeminiClient()
            const parts: Array<Record<string, unknown>> = []
            const lowerName = (params.doc.fileName || '').toLowerCase()
            const resolvedMime = params.mimeType || params.doc.mimeType || 'application/pdf'
            const isPdf = resolvedMime === 'application/pdf' || lowerName.endsWith('.pdf')
            const isImage = resolvedMime.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(lowerName)

            if (params.fileBuffer && (isPdf || isImage) && params.fileBuffer.length <= 15 * 1024 * 1024) {
                parts.push({
                    inlineData: {
                        mimeType: isPdf ? 'application/pdf' : resolvedMime,
                        data: params.fileBuffer.toString('base64')
                    }
                })
            }

            if (rawText) {
                parts.push({
                    text: `Parsed text from "${params.doc.fileName}" (Category: ${params.doc.category}):\n${rawText.slice(0, 38000)}`
                })
            }

            parts.push({
                text: `Extract ALL verified metadata and company profile particulars visible in this document (category hint: ${params.doc.category}). Never invent values.`
            })

            const response = await ai.models.generateContent({
                model: GEMINI_TEXT_MODEL,
                contents: { parts: parts as never },
                config: {
                    systemInstruction: [
                        'You extract verified South African corporate compliance & tender knowledge vault details from uploaded files (CIPC CoR 14.3/15, SARS Tax PIN, CSD reports, B-BBEE certificates, Bank Confirmation letters, COIDA, Director IDs, CVs, Project References, Company Profiles, Certifications).',
                        'Extract ONLY facts explicitly written in the document. Return "" for missing strings and [] for missing arrays.',
                        'Format dates strictly as YYYY-MM-DD when clearly present.',
                        'If postalAddress is not printed separately from physicalAddress, leave postalAddress as "".'
                    ].join(' '),
                    thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                    responseMimeType: 'application/json',
                    responseSchema: {
                        type: Type.OBJECT,
                        properties: {
                            docNumber: { type: Type.STRING },
                            issueDate: { type: Type.STRING },
                            expiryDate: { type: Type.STRING },
                            companyName: { type: Type.STRING },
                            tradingName: { type: Type.STRING },
                            registrationNumber: { type: Type.STRING },
                            taxPin: { type: Type.STRING },
                            taxComplianceStatus: { type: Type.STRING },
                            taxExpiryDate: { type: Type.STRING },
                            vatNumber: { type: Type.STRING },
                            csdNumber: { type: Type.STRING },
                            csdStatus: { type: Type.STRING },
                            bbbeeLevel: { type: Type.STRING },
                            bbbeeCertificateNumber: { type: Type.STRING },
                            bbbeeExpiryDate: { type: Type.STRING },
                            cidbGrading: { type: Type.STRING },
                            contactEmail: { type: Type.STRING },
                            contactPhone: { type: Type.STRING },
                            physicalAddress: { type: Type.STRING },
                            postalAddress: { type: Type.STRING },
                            capabilityStatement: { type: Type.STRING },
                            bankingDetails: {
                                type: Type.OBJECT,
                                properties: {
                                    bankName: { type: Type.STRING },
                                    branchCode: { type: Type.STRING },
                                    accountName: { type: Type.STRING },
                                    accountNumber: { type: Type.STRING },
                                    accountType: { type: Type.STRING }
                                }
                            },
                            directors: {
                                type: Type.ARRAY,
                                items: {
                                    type: Type.OBJECT,
                                    properties: {
                                        name: { type: Type.STRING },
                                        idNumber: { type: Type.STRING },
                                        role: { type: Type.STRING },
                                        ownershipPercent: { type: Type.NUMBER }
                                    }
                                }
                            },
                            teamMembers: {
                                type: Type.ARRAY,
                                items: {
                                    type: Type.OBJECT,
                                    properties: {
                                        name: { type: Type.STRING },
                                        role: { type: Type.STRING },
                                        qualification: { type: Type.STRING },
                                        yearsExperience: { type: Type.NUMBER },
                                        professionalReg: { type: Type.STRING }
                                    }
                                }
                            },
                            projectReferences: {
                                type: Type.ARRAY,
                                items: {
                                    type: Type.OBJECT,
                                    properties: {
                                        client: { type: Type.STRING },
                                        projectName: { type: Type.STRING },
                                        contractValue: { type: Type.STRING },
                                        period: { type: Type.STRING },
                                        summary: { type: Type.STRING }
                                    }
                                }
                            },
                            certifications: {
                                type: Type.ARRAY,
                                items: {
                                    type: Type.OBJECT,
                                    properties: {
                                        name: { type: Type.STRING },
                                        issuer: { type: Type.STRING },
                                        certificateNumber: { type: Type.STRING },
                                        expiryDate: { type: Type.STRING }
                                    }
                                }
                            }
                        }
                    }
                }
            })

            const txt = (response.text ?? '').trim()
            if (txt) {
                aiParsed = JSON.parse(txt) as VaultDocAutoExtraction
            }
        } catch (err) {
            console.warn('Gemini vault doc extraction fallback to regex:', err)
        }
    }

    const merged: VaultDocAutoExtraction = {
        ...regexFallback,
        ...aiParsed,
        registrationNumber: cleanText(aiParsed.registrationNumber || regexFallback.registrationNumber, 80),
        csdNumber: cleanText(aiParsed.csdNumber || regexFallback.csdNumber, 60),
        vatNumber: cleanText(aiParsed.vatNumber || regexFallback.vatNumber, 60),
        contactEmail: cleanText(aiParsed.contactEmail || regexFallback.contactEmail, 160),
        bbbeeLevel: cleanText(aiParsed.bbbeeLevel || regexFallback.bbbeeLevel, 80),
        cidbGrading: cleanText(aiParsed.cidbGrading || regexFallback.cidbGrading, 80)
    }

    // 1. Update missing doc metadata (docNumber / issueDate / expiryDate)
    const nextDocNumber = params.doc.docNumber || cleanText(merged.docNumber, 100)
    const nextIssueDate = params.doc.issueDate || cleanText(merged.issueDate, 40)
    const nextExpiryDate = params.doc.expiryDate || cleanText(merged.expiryDate, 40)
    const nextExpiryState = computeDocExpiryStatus(nextExpiryDate)
    const nextDocStatus = params.doc.status === 'superseded' ? 'superseded' : nextExpiryState === 'expired' ? 'expired' : 'active'

    let updatedDoc = params.doc
    if (
        nextDocNumber !== (params.doc.docNumber || '') ||
        nextIssueDate !== (params.doc.issueDate || '') ||
        nextExpiryDate !== (params.doc.expiryDate || '') ||
        nextDocStatus !== params.doc.status
    ) {
        const [savedDoc] = await db
            .update(companyDocuments)
            .set({
                docNumber: nextDocNumber,
                issueDate: nextIssueDate,
                expiryDate: nextExpiryDate,
                status: nextDocStatus,
                updatedAt: new Date()
            })
            .where(eq(companyDocuments.id, params.doc.id))
            .returning()
        if (savedDoc) updatedDoc = savedDoc
    }

    // 2. Non-destructively fill empty structured fields on Company Profile
    const patch: UpsertProfileInput = {}
    const filled: string[] = []

    const assignIfEmpty = (
        key: keyof UpsertProfileInput,
        currentVal: string | null | undefined,
        candidate: string | undefined,
        label: string
    ) => {
        const cleanCand = (candidate || '').trim()
        if (!(currentVal || '').trim() && cleanCand) {
            ;(patch as Record<string, unknown>)[key] = cleanCand
            filled.push(label)
        }
    }

    assignIfEmpty('companyName', profile.companyName, merged.companyName, 'Company Name')
    assignIfEmpty('tradingName', profile.tradingName, merged.tradingName, 'Trading Name')
    assignIfEmpty('registrationNumber', profile.registrationNumber, merged.registrationNumber, 'CIPC Registration No.')
    assignIfEmpty('taxPin', profile.taxPin, merged.taxPin, 'SARS Tax PIN')
    assignIfEmpty('taxExpiryDate', profile.taxExpiryDate, merged.taxExpiryDate, 'Tax Expiry Date')
    assignIfEmpty('vatNumber', profile.vatNumber, merged.vatNumber, 'VAT Number')
    assignIfEmpty('csdNumber', profile.csdNumber, merged.csdNumber, 'CSD Number')
    assignIfEmpty('bbbeeLevel', profile.bbbeeLevel, merged.bbbeeLevel, 'B-BBEE Level')
    assignIfEmpty('bbbeeCertificateNumber', profile.bbbeeCertificateNumber, merged.bbbeeCertificateNumber, 'B-BBEE Cert No.')
    assignIfEmpty('bbbeeExpiryDate', profile.bbbeeExpiryDate, merged.bbbeeExpiryDate, 'B-BBEE Expiry')
    assignIfEmpty('cidbGrading', profile.cidbGrading, merged.cidbGrading, 'CIDB Grading')
    assignIfEmpty('contactEmail', profile.contactEmail, merged.contactEmail, 'Contact Email')
    assignIfEmpty('contactPhone', profile.contactPhone, merged.contactPhone, 'Contact Phone')
    assignIfEmpty('physicalAddress', profile.physicalAddress, merged.physicalAddress, 'Physical Address')
    assignIfEmpty('capabilityStatement', profile.capabilityStatement, merged.capabilityStatement, 'Capability Statement')

    const effectivePhysical = (patch.physicalAddress || profile.physicalAddress || '').trim()
    const candidatePostal = (merged.postalAddress || '').trim() || effectivePhysical
    if (!(profile.postalAddress || '').trim() && candidatePostal) {
        patch.postalAddress = candidatePostal
        filled.push('Postal Address')
    }

    if (
        (profile.taxComplianceStatus === 'pending' || !profile.taxComplianceStatus) &&
        merged.taxComplianceStatus &&
        ['compliant', 'non_compliant'].includes(merged.taxComplianceStatus)
    ) {
        patch.taxComplianceStatus = merged.taxComplianceStatus
        filled.push('Tax Compliance Status')
    }

    if ((profile.csdStatus === 'pending' || !profile.csdStatus) && merged.csdStatus && ['active', 'suspended'].includes(merged.csdStatus)) {
        patch.csdStatus = merged.csdStatus
        filled.push('CSD Status')
    }

    // Banking details
    const curBank = profile.bankingDetails || {}
    const candBank = merged.bankingDetails || {}
    if (
        (candBank.bankName || candBank.accountNumber || candBank.branchCode) &&
        (!curBank.bankName || !curBank.accountNumber || !curBank.branchCode)
    ) {
        patch.bankingDetails = {
            bankName: curBank.bankName || cleanText(candBank.bankName, 120) || '',
            branchCode: curBank.branchCode || cleanText(candBank.branchCode, 40) || '',
            accountName: curBank.accountName || cleanText(candBank.accountName, 160) || '',
            accountNumber: curBank.accountNumber || cleanText(candBank.accountNumber, 60) || '',
            accountType: curBank.accountType || cleanText(candBank.accountType, 60) || ''
        }
        filled.push('Banking Details')
    }

    // Directors
    if (Array.isArray(merged.directors) && merged.directors.length > 0) {
        const existingDirs = profile.directors || []
        const existingNames = new Set(existingDirs.map((d) => d.name.trim().toLowerCase()))
        const newDirs = merged.directors
            .filter((d) => d.name && !existingNames.has(d.name.trim().toLowerCase()))
            .map((d) => ({
                name: cleanText(d.name, 140),
                idNumber: cleanText(d.idNumber, 40) || undefined,
                role: cleanText(d.role, 80) || 'Director',
                ownershipPercent: typeof d.ownershipPercent === 'number' ? d.ownershipPercent : undefined
            }))
        if (newDirs.length > 0) {
            patch.directors = [...existingDirs, ...newDirs]
            filled.push(`Directors (+${newDirs.length})`)
        }
    }

    // Team members / CVs
    if (Array.isArray(merged.teamMembers) && merged.teamMembers.length > 0) {
        const existingTeam = profile.teamMembers || []
        const existingNames = new Set(existingTeam.map((t) => t.name.trim().toLowerCase()))
        const newMembers = merged.teamMembers
            .filter((t) => t.name && !existingNames.has(t.name.trim().toLowerCase()))
            .map((t) => ({
                name: cleanText(t.name, 140),
                role: cleanText(t.role, 120) || 'Specialist',
                qualification: cleanText(t.qualification, 160) || undefined,
                yearsExperience: typeof t.yearsExperience === 'number' ? t.yearsExperience : undefined,
                professionalReg: cleanText(t.professionalReg, 100) || undefined
            }))
        if (newMembers.length > 0) {
            patch.teamMembers = [...existingTeam, ...newMembers]
            filled.push(`Key Personnel (+${newMembers.length})`)
        }
    }

    // Project references
    if (Array.isArray(merged.projectReferences) && merged.projectReferences.length > 0) {
        const existingRefs = profile.projectReferences || []
        const existingProjKeys = new Set(existingRefs.map((p) => `${p.client}|${p.projectName}`.toLowerCase()))
        const newRefs = merged.projectReferences
            .filter((p) => (p.projectName || p.client) && !existingProjKeys.has(`${p.client}|${p.projectName}`.toLowerCase()))
            .map((p) => ({
                client: cleanText(p.client, 160),
                projectName: cleanText(p.projectName, 200),
                contractValue: cleanText(p.contractValue, 80) || undefined,
                period: cleanText(p.period, 80) || undefined,
                summary: cleanText(p.summary, 400) || undefined
            }))
        if (newRefs.length > 0) {
            patch.projectReferences = [...existingRefs, ...newRefs]
            filled.push(`Project References (+${newRefs.length})`)
        }
    }

    // Certifications
    if (Array.isArray(merged.certifications) && merged.certifications.length > 0) {
        const existingCerts = profile.certifications || []
        const existingCertKeys = new Set(existingCerts.map((c) => c.name.trim().toLowerCase()))
        const newCerts = merged.certifications
            .filter((c) => c.name && !existingCertKeys.has(c.name.trim().toLowerCase()))
            .map((c) => ({
                name: cleanText(c.name, 160),
                issuer: cleanText(c.issuer, 160) || undefined,
                certificateNumber: cleanText(c.certificateNumber, 100) || undefined,
                expiryDate: cleanText(c.expiryDate, 40) || undefined
            }))
        if (newCerts.length > 0) {
            patch.certifications = [...existingCerts, ...newCerts]
            filled.push(`Certifications (+${newCerts.length})`)
        }
    }

    if (filled.length > 0) {
        await updateCompanyProfile(params.userId, params.actorEmail, patch, profile.id)
    }

    return {
        updatedDoc,
        autoFilledProfileFields: filled
    }
}

export async function autofillProfileFromExistingVaultDocs(userId: string, actorEmail: string, companyId?: number | null) {
    const profile = await getOrCreateProfile(userId, companyId)
    const docs = await listVaultDocuments(userId, profile.id)
    const activeDocs = docs.filter((d) => d.status !== 'superseded')
    const allFilled = new Set<string>()
    let processedCount = 0

    for (const doc of activeDocs) {
        let buf: Buffer | undefined
        try {
            buf = await readStorageFile(doc.storageKey)
        } catch {
            buf = undefined
        }
        const res = await extractAndMergeVaultDocument({
            userId,
            actorEmail,
            companyId: profile.id,
            doc,
            fileBuffer: buf,
            mimeType: doc.mimeType
        })
        res.autoFilledProfileFields.forEach((f) => allFilled.add(f))
        processedCount++
    }

    const updatedProfile = await getOrCreateProfile(userId, profile.id)
    return {
        processedDocuments: processedCount,
        autoFilledProfileFields: Array.from(allFilled),
        profile: updatedProfile
    }
}

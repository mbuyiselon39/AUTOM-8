import crypto from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { db } from '../../db/index.ts'
import { jvConsortiums, jvPartners } from '../../db/schema.ts'
import { recordAuditLog } from './auditService.ts'
import { getTenderDetail } from './tenderService.ts'
import { getOrCreateProfile } from './vaultService.ts'

export interface JvValidationSummary {
    totalWorkShare: number
    workShareValid: boolean
    partnerCount: number
    allPartnersApproved: boolean
    blockingGaps: string[]
    readyForSubmission: boolean
}

function computePartnerOutstandingDocs(partner: {
    csdNumber: string | null
    csdStatus: string | null
    taxPinStatus: string | null
    bbbeeLevel: string | null
    insuranceStatus: string | null
    signatoryName: string | null
}): string[] {
    const gaps: string[] = []
    if (!partner.csdNumber || partner.csdStatus !== 'verified') {
        gaps.push('Verified CSD Registration (MAAA)')
    }
    if (partner.taxPinStatus !== 'compliant') {
        gaps.push('Valid SARS Tax Compliance PIN')
    }
    if (!partner.bbbeeLevel) {
        gaps.push('B-BBEE Certificate / Sworn Affidavit')
    }
    if (partner.insuranceStatus !== 'verified') {
        gaps.push('Public Liability / Professional Indemnity Insurance')
    }
    if (!partner.signatoryName) {
        gaps.push('Authorised Signatory & Resolution')
    }
    return gaps
}

export async function getJvWorkspace(userId: string, tenderId: number) {
    const detail = await getTenderDetail(userId, tenderId)
    const profile = await getOrCreateProfile(userId, detail.tender.companyId)

    let [consortium] = await db
        .select()
        .from(jvConsortiums)
        .where(and(eq(jvConsortiums.tenderId, tenderId), eq(jvConsortiums.userId, userId)))
        .limit(1)

    if (!consortium) {
        const [created] = await db
            .insert(jvConsortiums)
            .values({
                tenderId,
                userId,
                name: `${profile.companyName || 'Lead Bidder'} Consortium — ${
                    detail.tender.referenceNumber || detail.tender.title.slice(0, 32)
                }`,
                leadPartnerName: profile.companyName || 'Lead Bidder',
                agreementStatus: 'drafting',
                notes: 'Ensure JV agreement clearly stipulates work-share percentages, consolidated B-BBEE certificate, and joint & several liability.'
            })
            .returning()
        consortium = created

        // Seed lead bidder from verified vault profile as initial 100% lead partner
        await db.insert(jvPartners).values({
            consortiumId: consortium.id,
            userId,
            companyName: profile.companyName || 'Primary Bidding Entity',
            registrationNumber: profile.registrationNumber || '',
            role: 'lead',
            workSharePercent: 100,
            csdNumber: profile.csdNumber || '',
            csdStatus: profile.csdStatus || 'pending',
            taxPinStatus: profile.taxComplianceStatus || 'pending',
            bbbeeLevel: profile.bbbeeLevel || '',
            cidbGrading: profile.cidbGrading || '',
            insuranceStatus: 'pending',
            signatoryName: profile.authorisedSignatories?.[0]?.name || profile.directors?.[0]?.name || '',
            signatoryEmail: profile.authorisedSignatories?.[0]?.email || profile.contactEmail || '',
            deliverables: 'Lead contract administration, billing, and primary technical delivery.',
            outstandingDocs: [],
            approvalStatus: 'approved',
            shareToken: crypto.randomBytes(12).toString('hex')
        })
    }

    const partners = await db
        .select()
        .from(jvPartners)
        .where(and(eq(jvPartners.consortiumId, consortium.id), eq(jvPartners.userId, userId)))

    const enrichedPartners = partners.map((p) => {
        const gaps = computePartnerOutstandingDocs(p)
        return {
            ...p,
            outstandingDocs: p.outstandingDocs && p.outstandingDocs.length > 0 ? p.outstandingDocs : gaps
        }
    })

    const totalWorkShare = Math.round(enrichedPartners.reduce((sum, p) => sum + Number(p.workSharePercent || 0), 0) * 100) / 100
    const workShareValid = enrichedPartners.length > 0 && Math.abs(totalWorkShare - 100) < 0.01
    const allPartnersApproved = enrichedPartners.length > 0 && enrichedPartners.every((p) => p.approvalStatus === 'approved')

    const blockingGaps: string[] = []
    if (!workShareValid) {
        blockingGaps.push(`Partner work-share allocation totals ${totalWorkShare}% (must equal 100%).`)
    }
    if (enrichedPartners.length > 1 && consortium.agreementStatus !== 'signed') {
        blockingGaps.push('Multi-party JV / Consortium Agreement is not yet marked as Signed.')
    }
    for (const p of enrichedPartners) {
        if (p.outstandingDocs.length > 0) {
            blockingGaps.push(`${p.companyName}: ${p.outstandingDocs.join(', ')}`)
        }
        if (p.approvalStatus !== 'approved') {
            blockingGaps.push(`${p.companyName}: Awaiting internal JV compliance approval.`)
        }
    }

    const validation: JvValidationSummary = {
        totalWorkShare,
        workShareValid,
        partnerCount: enrichedPartners.length,
        allPartnersApproved,
        blockingGaps,
        readyForSubmission: blockingGaps.length === 0
    }

    return { consortium, partners: enrichedPartners, validation }
}

export async function updateJvConsortium(params: {
    userId: string
    actorEmail: string
    tenderId: number
    name?: string
    leadPartnerName?: string
    agreementStatus?: 'drafting' | 'review' | 'signed'
    notes?: string
}) {
    const workspace = await getJvWorkspace(params.userId, params.tenderId)
    const [updated] = await db
        .update(jvConsortiums)
        .set({
            ...(params.name !== undefined ? { name: params.name } : {}),
            ...(params.leadPartnerName !== undefined ? { leadPartnerName: params.leadPartnerName } : {}),
            ...(params.agreementStatus !== undefined ? { agreementStatus: params.agreementStatus } : {}),
            ...(params.notes !== undefined ? { notes: params.notes } : {}),
            updatedAt: new Date()
        })
        .where(and(eq(jvConsortiums.id, workspace.consortium.id), eq(jvConsortiums.userId, params.userId)))
        .returning()

    await recordAuditLog({
        userId: params.userId,
        actorEmail: params.actorEmail,
        entityType: 'jv_consortium',
        entityId: updated.id,
        action: 'update',
        details: { tenderId: params.tenderId, agreementStatus: updated.agreementStatus }
    })

    return getJvWorkspace(params.userId, params.tenderId)
}

export async function upsertJvPartner(params: {
    userId: string
    actorEmail: string
    tenderId: number
    partnerId?: number
    companyName: string
    registrationNumber?: string
    role?: 'lead' | 'partner' | 'subcontractor'
    workSharePercent?: number
    csdNumber?: string
    csdStatus?: string
    taxPinStatus?: string
    bbbeeLevel?: string
    cidbGrading?: string
    insuranceStatus?: string
    signatoryName?: string
    signatoryEmail?: string
    deliverables?: string
    approvalStatus?: 'pending' | 'approved' | 'blocked'
}) {
    const workspace = await getJvWorkspace(params.userId, params.tenderId)
    const payload = {
        companyName: params.companyName.trim(),
        registrationNumber: params.registrationNumber || '',
        role: params.role || 'partner',
        workSharePercent: Number(params.workSharePercent ?? 0),
        csdNumber: params.csdNumber || '',
        csdStatus: params.csdStatus || 'pending',
        taxPinStatus: params.taxPinStatus || 'pending',
        bbbeeLevel: params.bbbeeLevel || '',
        cidbGrading: params.cidbGrading || '',
        insuranceStatus: params.insuranceStatus || 'pending',
        signatoryName: params.signatoryName || '',
        signatoryEmail: params.signatoryEmail || '',
        deliverables: params.deliverables || '',
        approvalStatus: params.approvalStatus || 'pending',
        updatedAt: new Date()
    }

    const outstandingDocs = computePartnerOutstandingDocs({
        csdNumber: payload.csdNumber,
        csdStatus: payload.csdStatus,
        taxPinStatus: payload.taxPinStatus,
        bbbeeLevel: payload.bbbeeLevel,
        insuranceStatus: payload.insuranceStatus,
        signatoryName: payload.signatoryName
    })

    if (params.partnerId) {
        const [existing] = await db
            .select()
            .from(jvPartners)
            .where(and(eq(jvPartners.id, params.partnerId), eq(jvPartners.userId, params.userId)))
            .limit(1)
        if (!existing) throw new Error('JV partner not found.')

        await db
            .update(jvPartners)
            .set({ ...payload, outstandingDocs })
            .where(and(eq(jvPartners.id, params.partnerId), eq(jvPartners.userId, params.userId)))
    } else {
        await db.insert(jvPartners).values({
            consortiumId: workspace.consortium.id,
            userId: params.userId,
            ...payload,
            outstandingDocs,
            shareToken: crypto.randomBytes(12).toString('hex')
        })
    }

    await recordAuditLog({
        userId: params.userId,
        actorEmail: params.actorEmail,
        entityType: 'jv_partner',
        entityId: params.partnerId || workspace.consortium.id,
        action: params.partnerId ? 'update_partner' : 'add_partner',
        details: { companyName: payload.companyName, workSharePercent: payload.workSharePercent, approvalStatus: payload.approvalStatus }
    })

    return getJvWorkspace(params.userId, params.tenderId)
}

export async function removeJvPartner(userId: string, actorEmail: string, tenderId: number, partnerId: number) {
    const [existing] = await db
        .select()
        .from(jvPartners)
        .where(and(eq(jvPartners.id, partnerId), eq(jvPartners.userId, userId)))
        .limit(1)
    if (!existing) throw new Error('JV partner not found.')

    await db.delete(jvPartners).where(and(eq(jvPartners.id, partnerId), eq(jvPartners.userId, userId)))

    await recordAuditLog({
        userId,
        actorEmail,
        entityType: 'jv_partner',
        entityId: partnerId,
        action: 'remove_partner',
        details: { companyName: existing.companyName, tenderId }
    })

    return getJvWorkspace(userId, tenderId)
}

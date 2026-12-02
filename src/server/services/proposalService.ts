import { and, desc, eq } from 'drizzle-orm'
import { db } from '../../db/index.ts'
import { proposalLibrarySections, type ProposalEvidenceLink } from '../../db/schema.ts'
import { generateStructuredJson, ThinkingLevel, Type } from '../lib/gemini.ts'
import { recordAuditLog } from './auditService.ts'
import { retrieveRelevantVaultChunks } from './ragService.ts'
import { getTenderDetail } from './tenderService.ts'
import { getOrCreateProfile, listVaultDocuments } from './vaultService.ts'

export const PROPOSAL_SECTION_TYPES = [
    { key: 'executive_summary', label: 'Executive Summary' },
    { key: 'company_profile', label: 'Company Profile & Track Record' },
    { key: 'methodology', label: 'Technical Methodology & Approach' },
    { key: 'implementation_plan', label: 'Implementation & Rollout Plan' },
    { key: 'wbs', label: 'Work Breakdown Structure (WBS)' },
    { key: 'risk_register', label: 'Risk Register & Mitigation Plan' },
    { key: 'qa_plan', label: 'Quality Assurance (QA) Plan' },
    { key: 'ohs_plan', label: 'Occupational Health & Safety (OHS) Plan' },
    { key: 'environmental_plan', label: 'Environmental Management Plan' },
    { key: 'transformation_localisation', label: 'Transformation & Localisation Response' },
    { key: 'team_organogram', label: 'Project Team, Organogram & CVs' },
    { key: 'clarification_questions', label: 'Tender Clarification Questions' },
    { key: 'cover_letter', label: 'Formal Submission Cover Letter' },
    { key: 'case_study', label: 'Reusable Project Case Study' }
] as const

export async function listProposalSections(userId: string, tenderId?: number) {
    const rows = await db
        .select()
        .from(proposalLibrarySections)
        .where(
            tenderId
                ? and(eq(proposalLibrarySections.userId, userId), eq(proposalLibrarySections.tenderId, tenderId))
                : eq(proposalLibrarySections.userId, userId)
        )
        .orderBy(desc(proposalLibrarySections.updatedAt))

    // Detect stale content if referenced vault documents expired
    const docs = await listVaultDocuments(userId)
    const expiredTitles = new Set(docs.filter((d) => d.computedStatus === 'expired').map((d) => d.title.toLowerCase()))

    return rows.map((row) => {
        const hasExpiredRef = (row.evidenceLinks || []).some((e) => expiredTitles.has((e.sourceTitle || '').toLowerCase()))
        if (hasExpiredRef && row.status !== 'stale') {
            return {
                ...row,
                status: 'stale',
                staleReason: 'One or more cited vault documents have expired and require review.'
            }
        }
        return row
    })
}

export async function generateProposalSection(params: {
    userId: string
    actorEmail: string
    tenderId: number
    sectionType: string
    buyerProfile?: 'municipality' | 'government' | 'soe' | 'private'
    customGuidance?: string
}) {
    const detail = await getTenderDetail(params.userId, params.tenderId)
    const profile = await getOrCreateProfile(params.userId, detail.tender.companyId)
    const buyerProfile = params.buyerProfile || 'government'
    const sectionMeta = PROPOSAL_SECTION_TYPES.find((s) => s.key === params.sectionType)
    const sectionLabel = sectionMeta?.label || params.sectionType

    const ragChunks = await retrieveRelevantVaultChunks({
        userId: params.userId,
        companyId: profile.id,
        query: `${detail.tender.title} ${sectionLabel} ${detail.tender.category || ''} ${params.customGuidance || ''}`,
        topK: 8
    })

    const verifiedCompanyContext = {
        companyName: profile.companyName || 'Company (Name not set in Vault)',
        registrationNumber: profile.registrationNumber || 'Not set',
        bbbeeLevel: profile.bbbeeLevel || 'Not specified',
        cidbGrading: profile.cidbGrading || 'Not specified',
        capabilityStatement: profile.capabilityStatement || '',
        directors: profile.directors || [],
        projectReferences: profile.projectReferences || [],
        teamMembers: profile.teamMembers || [],
        certifications: profile.certifications || []
    }

    const tenderBriefContext = {
        title: detail.tender.title,
        referenceNumber: detail.tender.referenceNumber,
        issuingOrganization: detail.tender.issuingOrganization,
        summary: detail.analysis?.briefing?.tenderSummary || '',
        mandatoryRequirements: (detail.analysis?.mandatoryRequirements || []).slice(0, 12),
        evaluationCriteria: detail.analysis?.evaluationCriteria || null,
        acceptedAdvice: (detail.analysis?.strategicAdvice || []).filter((a) => a.userDecision === 'accepted' || a.userDecision === 'edited')
    }

    const evidenceContext = ragChunks.map((c) => ({
        sourceTitle: c.metadata?.title || c.sourceType,
        sourceType: c.sourceType,
        excerpt: c.content.slice(0, 500)
    }))

    const generated = await generateStructuredJson<{
        title: string
        content: string
        confidence: number
        evidenceLinks: ProposalEvidenceLink[]
        gapsOrPlaceholders: string[]
    }>({
        systemInstruction: `You are Autom8's RAG Proposal Writer for South African public and private procurement.
Strict Grounding Rules:
1. ONLY use facts, project references, certifications, team members, and capabilities present in VERIFIED_COMPANY_CONTEXT and VAULT_RAG_EVIDENCE.
2. NEVER fabricate experience, certifications, staff qualifications, client names, or B-BBEE status.
3. If required information is missing from the Vault, explicitly mark [REQUIRED FROM USER: ...] and list it in gapsOrPlaceholders.
4. Adapt tone and terminology appropriately for buyerProfile="${buyerProfile}" (e.g., municipal MFMA/SCM precision, SOE technical compliance, national government PFMA/PPPFA framing, or private-sector SLA ROI).
5. Return evidenceLinks referencing the exact source titles used.`,
        prompt: `Draft the "${sectionLabel}" section for Tender ${detail.tender.referenceNumber || detail.tender.id} (${
            detail.tender.title
        }).
${params.customGuidance ? `Additional user instructions: ${params.customGuidance}` : ''}

TENDER BRIEF & SCORING:
${JSON.stringify(tenderBriefContext, null, 2)}

VERIFIED_COMPANY_CONTEXT:
${JSON.stringify(verifiedCompanyContext, null, 2)}

VAULT_RAG_EVIDENCE:
${JSON.stringify(evidenceContext, null, 2)}`,
        thinkingLevel: ThinkingLevel.MEDIUM,
        responseSchema: {
            type: Type.OBJECT,
            properties: {
                title: { type: Type.STRING },
                content: { type: Type.STRING },
                confidence: { type: Type.NUMBER },
                evidenceLinks: {
                    type: Type.ARRAY,
                    items: {
                        type: Type.OBJECT,
                        properties: {
                            sourceTitle: { type: Type.STRING },
                            sourceType: { type: Type.STRING },
                            excerpt: { type: Type.STRING }
                        }
                    }
                },
                gapsOrPlaceholders: { type: Type.ARRAY, items: { type: Type.STRING } }
            }
        }
    })

    const finalContent =
        generated.gapsOrPlaceholders && generated.gapsOrPlaceholders.length > 0
            ? `${generated.content}\n\n---\nInformation Requiring Human Confirmation:\n${generated.gapsOrPlaceholders
                  .map((g) => `- ${g}`)
                  .join('\n')}`
            : generated.content

    const [saved] = await db
        .insert(proposalLibrarySections)
        .values({
            userId: params.userId,
            tenderId: params.tenderId,
            sectionType: params.sectionType,
            title: generated.title || `${sectionLabel} — ${detail.tender.referenceNumber || detail.tender.title}`,
            buyerProfile,
            content: finalContent,
            evidenceLinks: generated.evidenceLinks?.length ? generated.evidenceLinks : evidenceContext.slice(0, 3),
            confidence: Math.max(0.35, Math.min(0.98, Number(generated.confidence ?? 0.82))),
            status: 'draft',
            version: 1
        })
        .returning()

    await recordAuditLog({
        userId: params.userId,
        actorEmail: params.actorEmail,
        entityType: 'proposal_section',
        entityId: saved.id,
        action: 'generate_rag',
        details: { tenderId: params.tenderId, sectionType: params.sectionType, buyerProfile }
    })

    return saved
}

export async function updateProposalSection(params: {
    userId: string
    actorEmail: string
    sectionId: number
    title?: string
    content?: string
    status?: 'draft' | 'approved' | 'stale'
}) {
    const [existing] = await db
        .select()
        .from(proposalLibrarySections)
        .where(and(eq(proposalLibrarySections.id, params.sectionId), eq(proposalLibrarySections.userId, params.userId)))
        .limit(1)

    if (!existing) throw new Error('Proposal section not found.')

    const nextVersion = params.content !== undefined && params.content !== existing.content ? existing.version + 1 : existing.version
    const [updated] = await db
        .update(proposalLibrarySections)
        .set({
            ...(params.title !== undefined ? { title: params.title } : {}),
            ...(params.content !== undefined ? { content: params.content } : {}),
            ...(params.status !== undefined ? { status: params.status } : {}),
            ...(params.status === 'approved' ? { approvedBy: params.actorEmail, approvedAt: new Date(), staleReason: '' } : {}),
            version: nextVersion,
            updatedAt: new Date()
        })
        .where(eq(proposalLibrarySections.id, params.sectionId))
        .returning()

    await recordAuditLog({
        userId: params.userId,
        actorEmail: params.actorEmail,
        entityType: 'proposal_section',
        entityId: updated.id,
        action: params.status === 'approved' ? 'approve' : 'update',
        details: { title: updated.title, version: updated.version }
    })

    return updated
}

export async function adaptLibrarySectionToTender(params: {
    userId: string
    actorEmail: string
    sourceSectionId: number
    targetTenderId: number
    buyerProfile?: 'municipality' | 'government' | 'soe' | 'private'
}) {
    const [source] = await db
        .select()
        .from(proposalLibrarySections)
        .where(and(eq(proposalLibrarySections.id, params.sourceSectionId), eq(proposalLibrarySections.userId, params.userId)))
        .limit(1)

    if (!source) throw new Error('Source proposal library section not found.')

    return generateProposalSection({
        userId: params.userId,
        actorEmail: params.actorEmail,
        tenderId: params.targetTenderId,
        sectionType: source.sectionType,
        buyerProfile: params.buyerProfile || (source.buyerProfile as 'municipality' | 'government' | 'soe' | 'private'),
        customGuidance: `Adapt and refine the following previously approved library template without inventing facts:\n${source.content.slice(
            0,
            3500
        )}`
    })
}

export async function deleteProposalSection(userId: string, sectionId: number) {
    await db
        .delete(proposalLibrarySections)
        .where(and(eq(proposalLibrarySections.id, sectionId), eq(proposalLibrarySections.userId, userId)))
}

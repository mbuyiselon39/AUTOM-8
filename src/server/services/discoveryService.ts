import crypto from 'node:crypto'
import { and, desc, eq } from 'drizzle-orm'
import { db } from '../../db/index.ts'
import { discoveredTenders, discoverySavedSearches, notifications, tenderDeadlines, tenders, type FitReasonItem } from '../../db/schema.ts'
import { generateStructuredJson, Type } from '../lib/gemini.ts'
import { recordAuditLog } from './auditService.ts'
import { getOrCreateProfile, listVaultDocuments } from './vaultService.ts'

interface SeedOpportunity {
    externalId: string
    sourcePortal: string
    title: string
    referenceNumber: string
    buyer: string
    sector: string
    province: string
    tenderType: string
    cidbRequired: string
    estimatedValue: string
    closingDaysAhead: number
    briefingDaysAhead: number
    amendmentStatus: string
    amendmentNotes: string
    summary: string
}

const SOUTH_AFRICAN_PORTAL_FEED: SeedOpportunity[] = [
    {
        externalId: 'etenders-nt-2026-084',
        sourcePortal: 'National Treasury eTenders',
        title: 'Enterprise Document Management, Compliance Workflow & Cloud Migration Services',
        referenceNumber: 'NT-RFP-2026-084',
        buyer: 'National Treasury of South Africa',
        sector: 'ICT & Digital',
        province: 'Gauteng',
        tenderType: 'RFP',
        cidbRequired: '',
        estimatedValue: 'R14,500,000',
        closingDaysAhead: 18,
        briefingDaysAhead: 6,
        amendmentStatus: 'original',
        amendmentNotes: '',
        summary:
            'Design, supply, and implementation of an enterprise digital records compliance and workflow automation platform with POPIA controls and CSD/SARS integration.'
    },
    {
        externalId: 'coj-mun-2026-312',
        sourcePortal: 'Municipal Procurement Portal',
        title: 'Supply, Upgrade & Maintenance of Municipal Smart Metering Telemetry Network',
        referenceNumber: 'COJ-BID-312/2026',
        buyer: 'City of Johannesburg Metropolitan Municipality',
        sector: 'Engineering & Infrastructure',
        province: 'Gauteng',
        tenderType: 'RFB',
        cidbRequired: '6CE / 6EP',
        estimatedValue: 'R28,000,000',
        closingDaysAhead: 24,
        briefingDaysAhead: 9,
        amendmentStatus: 'extended',
        amendmentNotes: 'Closing date extended by 7 calendar days via Addendum No. 1; compulsory briefing venue updated.',
        summary:
            'Turnkey smart infrastructure rollout covering field installation, SCADA telemetry, safety compliance files, and 36-month SLA maintenance.'
    },
    {
        externalId: 'wcg-pt-2026-019',
        sourcePortal: 'Western Cape eProcurement',
        title: 'Cybersecurity Operations Centre (SOC) Monitoring & Incident Response Advisory',
        referenceNumber: 'WCG-DOTP-019/26',
        buyer: 'Western Cape Department of the Premier',
        sector: 'ICT & Digital',
        province: 'Western Cape',
        tenderType: 'RFP',
        cidbRequired: '',
        estimatedValue: 'R9,200,000',
        closingDaysAhead: 14,
        briefingDaysAhead: 4,
        amendmentStatus: 'original',
        amendmentNotes: '',
        summary:
            '24/7 managed threat detection, vulnerability assessment, ISO 27001 advisory, and quarterly executive compliance reporting.'
    },
    {
        externalId: 'eskom-soe-2026-501',
        sourcePortal: 'Eskom Tender Bulletin (SOE)',
        title: 'Civil & Substation Access Road Rehabilitation Package — Mpumalanga Grid',
        referenceNumber: 'MWP-2026-501-CIV',
        buyer: 'Eskom Holdings SOC Ltd',
        sector: 'Construction & Civil',
        province: 'Mpumalanga',
        tenderType: 'RFB',
        cidbRequired: '7CE',
        estimatedValue: 'R42,000,000',
        closingDaysAhead: 29,
        briefingDaysAhead: 11,
        amendmentStatus: 'amended',
        amendmentNotes: 'Bill of Quantities Section 4 revised to reflect updated haulage quantities.',
        summary:
            'Rehabilitation of heavy-duty access roads, stormwater drainage, and environmental rehabilitation around transmission substations.'
    },
    {
        externalId: 'transnet-soe-2026-118',
        sourcePortal: 'Transnet National Ports Authority (SOE)',
        title: 'Digital Fleet Logistics & Port Gate Compliance Automation System',
        referenceNumber: 'TNPA-2026-118-DIG',
        buyer: 'Transnet SOC Ltd',
        sector: 'Logistics & Supply Chain',
        province: 'KwaZulu-Natal',
        tenderType: 'RFP',
        cidbRequired: '',
        estimatedValue: 'R19,800,000',
        closingDaysAhead: 21,
        briefingDaysAhead: 7,
        amendmentStatus: 'original',
        amendmentNotes: '',
        summary:
            'Implementation of automated port gate OCR verification, carrier compliance checks, and real-time terminal slot scheduling.'
    },
    {
        externalId: 'priv-sasol-2026-042',
        sourcePortal: 'Private Sector RFP Network',
        title: 'Occupational Health, Safety & Environmental (SHEQ) Compliance Audit Services',
        referenceNumber: 'SSL-SHEQ-2026-042',
        buyer: 'Sasol South Africa (Pty) Ltd',
        sector: 'Professional Services & Advisory',
        province: 'Free State',
        tenderType: 'RFQ',
        cidbRequired: '',
        estimatedValue: 'R4,600,000',
        closingDaysAhead: 12,
        briefingDaysAhead: 3,
        amendmentStatus: 'original',
        amendmentNotes: '',
        summary:
            'Annual multi-site ISO 45001 and ISO 14001 legal compliance audits, contractor safety-file verification, and corrective-action tracking.'
    }
]

function addDaysIso(days: number): string {
    const dt = new Date(Date.now() + days * 24 * 60 * 60 * 1000)
    return dt.toISOString().slice(0, 10)
}

function buildDedupKey(refNumber: string, buyer: string, title: string): string {
    const normalized = `${refNumber.trim().toLowerCase()}|${buyer.trim().toLowerCase().slice(0, 25)}|${title
        .trim()
        .toLowerCase()
        .slice(0, 32)}`
    return crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 24)
}

function parseCidbLevel(cidb?: string | null): number {
    const m = /(\d)/.exec(cidb || '')
    return m ? Number(m[1]) : 0
}

export function computeFitScore(
    opportunity: {
        title: string
        sector: string
        province: string
        cidbRequired?: string | null
        summary?: string | null
    },
    profile: Awaited<ReturnType<typeof getOrCreateProfile>>,
    docCount: number
): { fitScore: number; fitReasoning: FitReasonItem[] } {
    const reasons: FitReasonItem[] = []
    let score = 42 // baseline eligibility

    const industries = (profile.industryClassifications || []).map((s) => s.toLowerCase())
    const capText = `${profile.capabilityStatement || ''} ${industries.join(' ')}`.toLowerCase()
    const oppTokens = `${opportunity.title} ${opportunity.sector} ${opportunity.summary || ''}`.toLowerCase()

    const sectorHit =
        industries.some((ind) => oppTokens.includes(ind)) ||
        opportunity.sector
            .toLowerCase()
            .split(/\W+/)
            .some((word) => word.length > 3 && capText.includes(word))

    if (sectorHit) {
        score += 20
        reasons.push({
            criterion: 'Sector & Capability Alignment',
            matched: true,
            scoreDelta: 20,
            detail: `Matches company capability statement / classification (${opportunity.sector}).`
        })
    } else {
        reasons.push({
            criterion: 'Sector & Capability Alignment',
            matched: false,
            scoreDelta: 0,
            detail: `No explicit match in Capability Statement for ${opportunity.sector} — consider JV partner.`
        })
    }

    const reqCidb = parseCidbLevel(opportunity.cidbRequired)
    const companyCidb = parseCidbLevel(profile.cidbGrading)
    if (reqCidb > 0) {
        if (companyCidb >= reqCidb) {
            score += 15
            reasons.push({
                criterion: `CIDB Grade (${opportunity.cidbRequired})`,
                matched: true,
                scoreDelta: 15,
                detail: `Company grading (${profile.cidbGrading}) meets required ${opportunity.cidbRequired}.`
            })
        } else {
            score -= 18
            reasons.push({
                criterion: `CIDB Grade (${opportunity.cidbRequired})`,
                matched: false,
                scoreDelta: -18,
                detail: `Requires ${opportunity.cidbRequired}; profile lists ${profile.cidbGrading || 'none'}. JV partner needed.`
            })
        }
    } else {
        score += 8
        reasons.push({
            criterion: 'CIDB Grading',
            matched: true,
            scoreDelta: 8,
            detail: 'No CIDB construction grade required for this opportunity.'
        })
    }

    const geoList = (profile.geographicCoverage || []).map((g) => g.toLowerCase())
    const geoMatch =
        geoList.length === 0 ||
        geoList.includes('national') ||
        geoList.includes(opportunity.province.toLowerCase()) ||
        (profile.physicalAddress || '').toLowerCase().includes(opportunity.province.toLowerCase())
    if (geoMatch) {
        score += 10
        reasons.push({
            criterion: 'Geographic Coverage',
            matched: true,
            scoreDelta: 10,
            detail: `Covers ${opportunity.province}.`
        })
    }

    if (profile.csdNumber && profile.taxComplianceStatus === 'compliant') {
        score += 12
        reasons.push({
            criterion: 'CSD & SARS Tax Readiness',
            matched: true,
            scoreDelta: 12,
            detail: `CSD ${profile.csdNumber} active and SARS Tax PIN compliant.`
        })
    } else {
        score -= 8
        reasons.push({
            criterion: 'CSD & SARS Tax Readiness',
            matched: false,
            scoreDelta: -8,
            detail: 'Complete CSD number and Tax compliance status in Knowledge Vault.'
        })
    }

    if (profile.bbbeeLevel) {
        score += 8
        reasons.push({
            criterion: 'B-BBEE Preference Points',
            matched: true,
            scoreDelta: 8,
            detail: `Profile B-BBEE status (${profile.bbbeeLevel}) supports 80/20 or 90/10 scoring.`
        })
    }

    if ((profile.projectReferences || []).length > 0 || docCount >= 3) {
        score += 5
        reasons.push({
            criterion: 'Track Record & Vault Evidence',
            matched: true,
            scoreDelta: 5,
            detail: `${(profile.projectReferences || []).length} project references & ${docCount} vault documents available.`
        })
    }

    return {
        fitScore: Math.max(5, Math.min(99, Math.round(score))),
        fitReasoning: reasons
    }
}

export async function listDiscoveredTenders(userId: string) {
    const profile = await getOrCreateProfile(userId)
    const docs = await listVaultDocuments(userId)
    const activeDocCount = docs.filter((d) => d.status !== 'superseded').length

    let rows = await db
        .select()
        .from(discoveredTenders)
        .where(eq(discoveredTenders.userId, userId))
        .orderBy(desc(discoveredTenders.fitScore), desc(discoveredTenders.createdAt))

    if (rows.length === 0) {
        const seededValues = SOUTH_AFRICAN_PORTAL_FEED.map((item) => {
            const fit = computeFitScore(item, profile, activeDocCount)
            return {
                userId,
                externalId: item.externalId,
                sourcePortal: item.sourcePortal,
                title: item.title,
                referenceNumber: item.referenceNumber,
                dedupKey: buildDedupKey(item.referenceNumber, item.buyer, item.title),
                buyer: item.buyer,
                sector: item.sector,
                province: item.province,
                tenderType: item.tenderType,
                cidbRequired: item.cidbRequired,
                estimatedValue: item.estimatedValue,
                closingDate: addDaysIso(item.closingDaysAhead),
                briefingDate: addDaysIso(item.briefingDaysAhead),
                publishedDate: addDaysIso(-3),
                summary: item.summary,
                sourceUrl: '',
                amendmentStatus: item.amendmentStatus,
                amendmentNotes: item.amendmentNotes,
                fitScore: fit.fitScore,
                fitReasoning: fit.fitReasoning
            }
        })
        rows = await db.insert(discoveredTenders).values(seededValues).returning()
        rows.sort((a, b) => b.fitScore - a.fitScore)
    }

    return rows
}

export async function rescoreDiscoveryFeed(userId: string) {
    const profile = await getOrCreateProfile(userId)
    const docs = await listVaultDocuments(userId)
    const activeDocCount = docs.filter((d) => d.status !== 'superseded').length
    const rows = await listDiscoveredTenders(userId)

    const updatedRows = []
    for (const row of rows) {
        const fit = computeFitScore(row, profile, activeDocCount)
        const [updated] = await db
            .update(discoveredTenders)
            .set({
                fitScore: fit.fitScore,
                fitReasoning: fit.fitReasoning,
                updatedAt: new Date()
            })
            .where(and(eq(discoveredTenders.id, row.id), eq(discoveredTenders.userId, userId)))
            .returning()
        updatedRows.push(updated)
    }

    updatedRows.sort((a, b) => b.fitScore - a.fitScore)
    return updatedRows
}

export async function ingestDiscoveryNotice(params: {
    userId: string
    actorEmail: string
    title: string
    referenceNumber: string
    buyer: string
    sector?: string
    province?: string
    tenderType?: string
    sourcePortal?: string
    cidbRequired?: string
    estimatedValue?: string
    closingDate: string
    briefingDate?: string
    summary?: string
    amendmentStatus?: string
    amendmentNotes?: string
}) {
    const dedupKey = buildDedupKey(params.referenceNumber, params.buyer, params.title)
    const existing = await db
        .select()
        .from(discoveredTenders)
        .where(and(eq(discoveredTenders.userId, params.userId), eq(discoveredTenders.dedupKey, dedupKey)))
        .limit(1)

    const profile = await getOrCreateProfile(params.userId)
    const docs = await listVaultDocuments(params.userId)
    const fit = computeFitScore(
        {
            title: params.title,
            sector: params.sector || 'ICT & Digital',
            province: params.province || 'National',
            cidbRequired: params.cidbRequired,
            summary: params.summary
        },
        profile,
        docs.filter((d) => d.status !== 'superseded').length
    )

    if (existing[0]) {
        const [updated] = await db
            .update(discoveredTenders)
            .set({
                closingDate: params.closingDate,
                briefingDate: params.briefingDate || existing[0].briefingDate,
                amendmentStatus: params.amendmentStatus || 'amended',
                amendmentNotes:
                    params.amendmentNotes || `Duplicate/amendment notice merged automatically on ${new Date().toISOString().slice(0, 10)}.`,
                fitScore: fit.fitScore,
                fitReasoning: fit.fitReasoning,
                updatedAt: new Date()
            })
            .where(eq(discoveredTenders.id, existing[0].id))
            .returning()

        await db.insert(notifications).values({
            userId: params.userId,
            category: 'discovery',
            severity: 'warning',
            title: `Tender Amendment / Duplicate Merged: ${updated.referenceNumber}`,
            message: updated.amendmentNotes || 'Closing date or notice updated.',
            channel: 'in_app',
            actionRoute: '/discovery'
        })

        return { deduplicated: true, item: updated }
    }

    const [created] = await db
        .insert(discoveredTenders)
        .values({
            userId: params.userId,
            sourcePortal: params.sourcePortal || 'Manual Portal Import',
            title: params.title,
            referenceNumber: params.referenceNumber,
            dedupKey,
            buyer: params.buyer,
            sector: params.sector || 'ICT & Digital',
            province: params.province || 'National',
            tenderType: params.tenderType || 'RFP',
            cidbRequired: params.cidbRequired || '',
            estimatedValue: params.estimatedValue || '',
            closingDate: params.closingDate,
            briefingDate: params.briefingDate || '',
            publishedDate: new Date().toISOString().slice(0, 10),
            summary: params.summary || '',
            amendmentStatus: params.amendmentStatus || 'original',
            amendmentNotes: params.amendmentNotes || '',
            fitScore: fit.fitScore,
            fitReasoning: fit.fitReasoning
        })
        .returning()

    await recordAuditLog({
        userId: params.userId,
        actorEmail: params.actorEmail,
        entityType: 'discovered_tender',
        entityId: created.id,
        action: 'ingest',
        details: { referenceNumber: created.referenceNumber, fitScore: created.fitScore }
    })

    return { deduplicated: false, item: created }
}

export async function toggleBookmarkDiscoveredTender(userId: string, id: number) {
    const [existing] = await db
        .select()
        .from(discoveredTenders)
        .where(and(eq(discoveredTenders.id, id), eq(discoveredTenders.userId, userId)))
        .limit(1)

    if (!existing) throw new Error('Discovered tender not found.')

    const [updated] = await db
        .update(discoveredTenders)
        .set({ bookmarked: !existing.bookmarked, updatedAt: new Date() })
        .where(eq(discoveredTenders.id, id))
        .returning()

    return updated
}

export async function importDiscoveredToPipeline(userId: string, actorEmail: string, discoveredId: number) {
    const [disc] = await db
        .select()
        .from(discoveredTenders)
        .where(and(eq(discoveredTenders.id, discoveredId), eq(discoveredTenders.userId, userId)))
        .limit(1)

    if (!disc) throw new Error('Discovered tender not found.')

    if (disc.importedTenderId) {
        const [existingTender] = await db
            .select()
            .from(tenders)
            .where(and(eq(tenders.id, disc.importedTenderId), eq(tenders.userId, userId)))
            .limit(1)
        if (existingTender) return existingTender
    }

    const activeProfile = await getOrCreateProfile(userId)

    const [createdTender] = await db
        .insert(tenders)
        .values({
            userId,
            companyId: activeProfile.id,
            title: disc.title,
            referenceNumber: disc.referenceNumber,
            issuingOrganization: disc.buyer,
            category: disc.sector,
            closingDate: disc.closingDate,
            briefingDate: disc.briefingDate || '',
            estimatedValue: disc.estimatedValue || '',
            submissionMethod: disc.sourcePortal,
            status: 'uploaded',
            processingProgress: 100,
            processingStage: 'Imported from Discovery Engine — upload RFP/RFQ documents to parse & analyze',
            metadata: {
                tenderNumber: disc.referenceNumber,
                issuingOrganization: disc.buyer,
                closingDate: disc.closingDate,
                briefingSession: disc.briefingDate || ''
            }
        })
        .returning()

    await db
        .update(discoveredTenders)
        .set({ importedTenderId: createdTender.id, updatedAt: new Date() })
        .where(eq(discoveredTenders.id, disc.id))

    if (disc.closingDate && !Number.isNaN(Date.parse(disc.closingDate))) {
        await db.insert(tenderDeadlines).values({
            userId,
            tenderId: createdTender.id,
            title: `Submission Cut-off: ${disc.referenceNumber}`,
            eventType: 'closing',
            dueAt: new Date(`${disc.closingDate}T11:00:00Z`),
            ownerEmail: actorEmail,
            mandatory: true,
            status: 'upcoming',
            notes: disc.title
        })
    }

    if (disc.briefingDate && !Number.isNaN(Date.parse(disc.briefingDate))) {
        await db.insert(tenderDeadlines).values({
            userId,
            tenderId: createdTender.id,
            title: `Briefing Session: ${disc.referenceNumber}`,
            eventType: 'briefing',
            dueAt: new Date(`${disc.briefingDate}T10:00:00Z`),
            ownerEmail: actorEmail,
            mandatory: true,
            status: 'upcoming',
            notes: disc.buyer
        })
    }

    await recordAuditLog({
        userId,
        actorEmail,
        entityType: 'tender',
        entityId: createdTender.id,
        action: 'import_from_discovery',
        details: { discoveredId: disc.id, referenceNumber: disc.referenceNumber }
    })

    return createdTender
}

export async function listSavedSearches(userId: string) {
    return db
        .select()
        .from(discoverySavedSearches)
        .where(eq(discoverySavedSearches.userId, userId))
        .orderBy(desc(discoverySavedSearches.createdAt))
}

export async function createSavedSearch(params: {
    userId: string
    name: string
    keywords?: string
    sectors?: string[]
    provinces?: string[]
    minCidb?: string
    channels?: string[]
    digestFrequency?: string
}) {
    const [created] = await db
        .insert(discoverySavedSearches)
        .values({
            userId: params.userId,
            name: params.name,
            keywords: params.keywords || '',
            sectors: params.sectors || [],
            provinces: params.provinces || [],
            minCidb: params.minCidb || '',
            channels: params.channels || ['in_app', 'email'],
            digestFrequency: params.digestFrequency || 'daily'
        })
        .returning()
    return created
}

export async function deleteSavedSearch(userId: string, searchId: number) {
    await db.delete(discoverySavedSearches).where(and(eq(discoverySavedSearches.id, searchId), eq(discoverySavedSearches.userId, userId)))
}

export async function generateDailyDigest(userId: string) {
    const feed = await listDiscoveredTenders(userId)
    const topMatches = feed.slice(0, 4)

    if (process.env.GEMINI_API_KEY && topMatches.length > 0) {
        try {
            const digest = await generateStructuredJson<{
                headline: string
                summary: string
                prioritizedActions: string[]
            }>({
                systemInstruction:
                    'Summarize today’s top tender opportunities concisely for a South African procurement team. Reference only the exact opportunities supplied.',
                prompt: `Top matched opportunities:\n${JSON.stringify(
                    topMatches.map((m) => ({
                        ref: m.referenceNumber,
                        title: m.title,
                        buyer: m.buyer,
                        closingDate: m.closingDate,
                        fitScore: m.fitScore,
                        amendmentStatus: m.amendmentStatus
                    }))
                )}`,
                responseSchema: {
                    type: Type.OBJECT,
                    properties: {
                        headline: { type: Type.STRING },
                        summary: { type: Type.STRING },
                        prioritizedActions: { type: Type.ARRAY, items: { type: Type.STRING } }
                    }
                }
            })
            return { generatedAt: new Date().toISOString(), matches: topMatches, ...digest }
        } catch {
            // fallback to deterministic digest
        }
    }

    return {
        generatedAt: new Date().toISOString(),
        headline: `${topMatches.length} High-Fit Tender Opportunities Identified`,
        summary: `Top match: ${topMatches[0]?.referenceNumber || 'N/A'} (${topMatches[0]?.fitScore || 0}% fit) closing ${
            topMatches[0]?.closingDate || 'soon'
        }.`,
        prioritizedActions: topMatches.map(
            (m) => `Review ${m.referenceNumber} (${m.buyer}) — Fit ${m.fitScore}% · Closing ${m.closingDate}`
        ),
        matches: topMatches
    }
}

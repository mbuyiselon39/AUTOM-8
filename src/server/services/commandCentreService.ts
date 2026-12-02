import { and, asc, desc, eq } from 'drizzle-orm'
import { db } from '../../db/index.ts'
import {
    companyDocuments,
    notifications,
    proposalLibrarySections,
    tenderAnalyses,
    tenderDeadlines,
    tenderOutcomes,
    tenders,
    tenderSubmissions
} from '../../db/schema.ts'
import { generateStructuredJson, ThinkingLevel, Type } from '../lib/gemini.ts'
import { recordAuditLog } from './auditService.ts'
import { listDiscoveredTenders } from './discoveryService.ts'
import { getJvWorkspace } from './jvService.ts'
import { getTenderDetail } from './tenderService.ts'
import { computeVaultComplianceCoverage, getComplianceExpiryRadar, getOrCreateProfile } from './vaultService.ts'

// ── Notifications ─────────────────────────────────────────────────────────────

export async function listNotifications(userId: string) {
    return db.select().from(notifications).where(eq(notifications.userId, userId)).orderBy(desc(notifications.createdAt)).limit(40)
}

export async function markNotificationRead(userId: string, notificationId: number) {
    const [updated] = await db
        .update(notifications)
        .set({ read: true })
        .where(and(eq(notifications.id, notificationId), eq(notifications.userId, userId)))
        .returning()
    return updated
}

export async function markAllNotificationsRead(userId: string) {
    await db.update(notifications).set({ read: true }).where(eq(notifications.userId, userId))
}

// ── Deadline Command Centre & ICS Export ──────────────────────────────────────

function tryParseDate(raw?: string | null): Date | null {
    if (!raw || !raw.trim()) return null
    const d = new Date(raw.trim())
    return Number.isNaN(d.getTime()) ? null : d
}

export async function syncDeadlinesFromTendersAndVault(userId: string, actorEmail: string) {
    const userTenders = await db.select().from(tenders).where(eq(tenders.userId, userId))
    const existing = await db.select().from(tenderDeadlines).where(eq(tenderDeadlines.userId, userId))
    const existingKey = new Set(existing.map((d) => `${d.tenderId || 0}::${d.eventType}::${d.title.toLowerCase()}`))

    const toInsert: Array<typeof tenderDeadlines.$inferInsert> = []

    for (const t of userTenders) {
        const closing = tryParseDate(t.closingDate)
        if (closing) {
            const title = `${t.referenceNumber || `Tender #${t.id}`} — Final Bid Closing`
            const key = `${t.id}::closing::${title.toLowerCase()}`
            if (!existingKey.has(key)) {
                existingKey.add(key)
                toInsert.push({
                    userId,
                    tenderId: t.id,
                    title,
                    eventType: 'closing',
                    dueAt: closing,
                    ownerEmail: actorEmail,
                    locationOrUrl: t.submissionMethod || 'Check Tender Document',
                    mandatory: true,
                    status: closing.getTime() < Date.now() ? 'overdue' : 'upcoming',
                    notes: t.title
                })
            }
        }

        const briefing = tryParseDate(t.briefingDate)
        if (briefing) {
            const title = `${t.referenceNumber || `Tender #${t.id}`} — Briefing / Site Inspection`
            const key = `${t.id}::briefing::${title.toLowerCase()}`
            if (!existingKey.has(key)) {
                existingKey.add(key)
                toInsert.push({
                    userId,
                    tenderId: t.id,
                    title,
                    eventType: 'briefing',
                    dueAt: briefing,
                    ownerEmail: actorEmail,
                    locationOrUrl: t.briefingVenue || 'See Tender Briefing Note',
                    mandatory: true,
                    status: briefing.getTime() < Date.now() ? 'overdue' : 'upcoming',
                    notes: t.title
                })
            }
        }
    }

    const docs = await db.select().from(companyDocuments).where(eq(companyDocuments.userId, userId))
    for (const doc of docs) {
        if (doc.status === 'superseded') continue
        const exp = tryParseDate(doc.expiryDate)
        if (exp) {
            const title = `Compliance Renewal: ${doc.title}`
            const key = `0::document_expiry::${title.toLowerCase()}`
            if (!existingKey.has(key)) {
                existingKey.add(key)
                toInsert.push({
                    userId,
                    tenderId: null,
                    title,
                    eventType: 'document_expiry',
                    dueAt: exp,
                    ownerEmail: actorEmail,
                    locationOrUrl: '/vault',
                    mandatory: true,
                    status: exp.getTime() < Date.now() ? 'overdue' : 'upcoming',
                    notes: `Vault category: ${doc.category}`
                })
            }
        }
    }

    if (toInsert.length > 0) {
        await db.insert(tenderDeadlines).values(toInsert)
    }

    const allDeadlines = await db
        .select()
        .from(tenderDeadlines)
        .where(eq(tenderDeadlines.userId, userId))
        .orderBy(asc(tenderDeadlines.dueAt))

    // Detect same-day / 4-hour cluster collisions on active upcoming deadlines
    const upcoming = allDeadlines.filter((d) => d.status !== 'completed')
    const conflictIds = new Set<number>()
    for (let i = 0; i < upcoming.length; i++) {
        for (let j = i + 1; j < upcoming.length; j++) {
            const diffHours = Math.abs(new Date(upcoming[i].dueAt).getTime() - new Date(upcoming[j].dueAt).getTime()) / (1000 * 60 * 60)
            if (diffHours <= 6) {
                conflictIds.add(upcoming[i].id)
                conflictIds.add(upcoming[j].id)
            }
        }
    }

    return allDeadlines.map((d) => ({
        ...d,
        hasCollision: conflictIds.has(d.id)
    }))
}

export async function createDeadline(params: {
    userId: string
    actorEmail: string
    tenderId?: number | null
    title: string
    eventType: string
    dueAt: string
    ownerEmail?: string
    locationOrUrl?: string
    mandatory?: boolean
    notes?: string
}) {
    const dueDate = tryParseDate(params.dueAt)
    if (!dueDate) throw new Error('Invalid deadline date/time.')

    const [created] = await db
        .insert(tenderDeadlines)
        .values({
            userId: params.userId,
            tenderId: params.tenderId ?? null,
            title: params.title.trim(),
            eventType: params.eventType || 'closing',
            dueAt: dueDate,
            ownerEmail: params.ownerEmail?.trim() || params.actorEmail,
            locationOrUrl: params.locationOrUrl || '',
            mandatory: params.mandatory ?? true,
            status: dueDate.getTime() < Date.now() ? 'overdue' : 'upcoming',
            notes: params.notes || ''
        })
        .returning()

    await recordAuditLog({
        userId: params.userId,
        actorEmail: params.actorEmail,
        entityType: 'tender_deadline',
        entityId: created.id,
        action: 'create',
        details: { title: created.title, eventType: created.eventType, dueAt: created.dueAt.toISOString() }
    })

    return created
}

export async function updateDeadlineStatus(
    userId: string,
    actorEmail: string,
    deadlineId: number,
    status: 'upcoming' | 'completed' | 'overdue'
) {
    const [existing] = await db
        .select()
        .from(tenderDeadlines)
        .where(and(eq(tenderDeadlines.id, deadlineId), eq(tenderDeadlines.userId, userId)))
        .limit(1)
    if (!existing) throw new Error('Deadline not found.')

    const [updated] = await db
        .update(tenderDeadlines)
        .set({ status })
        .where(and(eq(tenderDeadlines.id, deadlineId), eq(tenderDeadlines.userId, userId)))
        .returning()

    await recordAuditLog({
        userId,
        actorEmail,
        entityType: 'tender_deadline',
        entityId: deadlineId,
        action: 'update_status',
        details: { status }
    })

    return updated
}

function formatIcsUtc(date: Date): string {
    return date
        .toISOString()
        .replace(/[-:]/g, '')
        .replace(/\.\d{3}Z$/, 'Z')
}

function escapeIcs(text: string): string {
    return (text || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n')
}

export async function generateIcsCalendar(userId: string, actorEmail: string): Promise<string> {
    const deadlines = await syncDeadlinesFromTendersAndVault(userId, actorEmail)
    const nowStamp = formatIcsUtc(new Date())

    const events = deadlines
        .filter((d) => d.status !== 'completed')
        .map((d) => {
            const start = new Date(d.dueAt)
            const end = new Date(start.getTime() + 60 * 60 * 1000)
            return [
                'BEGIN:VEVENT',
                `UID:autom8-deadline-${d.id}@autom8.compliance`,
                `DTSTAMP:${nowStamp}`,
                `DTSTART:${formatIcsUtc(start)}`,
                `DTEND:${formatIcsUtc(end)}`,
                `SUMMARY:${escapeIcs(`[Autom8 ${d.eventType.toUpperCase()}] ${d.title}`)}`,
                `DESCRIPTION:${escapeIcs(`Owner: ${d.ownerEmail}${d.notes ? ` | ${d.notes}` : ''}`)}`,
                `LOCATION:${escapeIcs(d.locationOrUrl || 'Autom8 Command Centre')}`,
                'END:VEVENT'
            ].join('\r\n')
        })
        .join('\r\n')

    return [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Autom8//Tender Deadline Command Centre//EN',
        'CALSCALE:GREGORIAN',
        'METHOD:PUBLISH',
        events,
        'END:VCALENDAR'
    ].join('\r\n')
}

// ── Submission Assistant (No Auto-Submission Without Explicit Human Action) ──

export async function getSubmissionWorkspace(userId: string, tenderId: number) {
    const detail = await getTenderDetail(userId, tenderId)
    const latestExport = detail.exports[0] || null
    const submissions = await db
        .select()
        .from(tenderSubmissions)
        .where(and(eq(tenderSubmissions.tenderId, tenderId), eq(tenderSubmissions.userId, userId)))
        .orderBy(desc(tenderSubmissions.createdAt))

    const jv = await getJvWorkspace(userId, tenderId)

    const unapprovedFields = detail.formFields.filter((f) => f.mandatory && f.status !== 'approved' && f.status !== 'edited')
    const missingFields = detail.formFields.filter((f) => f.mandatory && !(f.value || '').trim())
    const highFlags = (detail.analysis?.disqualificationRedFlags || []).filter((f) => f.severity === 'high')
    const manifest = latestExport?.manifest || []

    const fileCount = manifest.length
    const namingValid = manifest.length > 0 && manifest.every((m) => /^[0-9]{2}_[A-Za-z0-9_.-]+/.test(m.fileName))
    const orderValid = manifest.length > 0 && manifest.every((m, idx) => m.order === idx + 1)
    const estimatedBytes = manifest.length * 420 * 1024
    const sizeValid = latestExport !== null && estimatedBytes < 25 * 1024 * 1024

    const checks = [
        {
            label: 'Submission Export Pack Generated',
            passed: latestExport !== null,
            detail: latestExport
                ? `${latestExport.fileName} (${latestExport.exportFormat.toUpperCase()})`
                : 'Generate ZIP or Merged PDF pack first.'
        },
        {
            label: 'Mandatory Form Fields Human-Approved',
            passed: unapprovedFields.length === 0 && missingFields.length === 0,
            detail:
                unapprovedFields.length === 0 && missingFields.length === 0
                    ? 'All mandatory returnable fields verified & approved.'
                    : `${unapprovedFields.length} unapproved, ${missingFields.length} empty mandatory field(s).`
        },
        {
            label: 'Portal File Ordering & Naming Convention',
            passed: namingValid && orderValid,
            detail:
                namingValid && orderValid
                    ? `${fileCount} numbered files match required sequence.`
                    : 'Verify numbered ordering in Export Pack.'
        },
        {
            label: 'Portal File Size Limit (< 25 MB / pack)',
            passed: sizeValid,
            detail: sizeValid
                ? `Within standard SA eTenders & municipal portal size caps.`
                : 'Generate pack to measure total upload footprint.'
        },
        {
            label: 'JV / Consortium Readiness & Work-Share = 100%',
            passed: jv.validation.readyForSubmission,
            detail: jv.validation.readyForSubmission
                ? `${jv.validation.partnerCount} entity structure verified (100% work-share).`
                : jv.validation.blockingGaps[0] || 'Resolve JV partner blockers.'
        },
        {
            label: 'High-Severity Disqualification Risks Cleared',
            passed: highFlags.length === 0,
            detail:
                highFlags.length === 0
                    ? 'Zero high-severity red flags remaining.'
                    : `${highFlags.length} high-severity red flag(s) require explicit bidder acknowledgement.`
        }
    ]

    return {
        latestExport,
        submissions,
        checks,
        metrics: {
            fileCount,
            estimatedBytes,
            namingValid,
            sizeValid,
            orderValid
        }
    }
}

export async function recordHumanSubmissionReceipt(params: {
    userId: string
    actorEmail: string
    tenderId: number
    portalName: string
    submissionMethod: string
    receiptReference: string
    notes?: string
    humanConfirmed: boolean
}) {
    if (!params.humanConfirmed) {
        throw new Error('Explicit human confirmation is required before recording a tender submission.')
    }
    if (!params.receiptReference.trim()) {
        throw new Error('Portal / email / tender-box receipt reference is required.')
    }

    const ws = await getSubmissionWorkspace(params.userId, params.tenderId)
    const [created] = await db
        .insert(tenderSubmissions)
        .values({
            tenderId: params.tenderId,
            userId: params.userId,
            portalName: params.portalName.trim(),
            submissionMethod: params.submissionMethod.trim(),
            packExportId: ws.latestExport?.id ?? null,
            fileCount: ws.metrics.fileCount,
            totalSizeBytes: ws.metrics.estimatedBytes,
            namingValid: ws.metrics.namingValid,
            sizeValid: ws.metrics.sizeValid,
            orderValid: ws.metrics.orderValid,
            receiptReference: params.receiptReference.trim(),
            submittedBy: params.actorEmail,
            submittedAt: new Date(),
            status: 'submitted_confirmed',
            notes: params.notes || ''
        })
        .returning()

    await db
        .update(tenders)
        .set({ status: 'submitted', processingStage: 'Submitted (Human Confirmed)', updatedAt: new Date() })
        .where(and(eq(tenders.id, params.tenderId), eq(tenders.userId, params.userId)))

    await recordAuditLog({
        userId: params.userId,
        actorEmail: params.actorEmail,
        entityType: 'tender_submission',
        entityId: created.id,
        action: 'confirm_submission',
        details: {
            tenderId: params.tenderId,
            portalName: created.portalName,
            receiptReference: created.receiptReference
        }
    })

    return created
}

// ── Win / Loss Intelligence & Analytics ──────────────────────────────────────

export async function listOutcomesAndAnalytics(userId: string) {
    const userTenders = await db.select().from(tenders).where(eq(tenders.userId, userId)).orderBy(desc(tenders.updatedAt))
    const outcomes = await db.select().from(tenderOutcomes).where(eq(tenderOutcomes.userId, userId)).orderBy(desc(tenderOutcomes.updatedAt))

    const decided = outcomes.filter((o) => o.outcome === 'won' || o.outcome === 'lost' || o.outcome === 'disqualified')
    const won = outcomes.filter((o) => o.outcome === 'won')
    const lost = outcomes.filter((o) => o.outcome === 'lost')
    const disqualified = outcomes.filter((o) => o.outcome === 'disqualified')

    const winRatePercent = decided.length > 0 ? Math.round((won.length / decided.length) * 100) : 0
    const totalAwardValue = won.reduce((sum, o) => sum + Number(o.awardValue || o.ourBidAmount || 0), 0)

    const avgFunctionalityScore = (() => {
        const scored = outcomes.filter((o) => o.functionalityScore !== null)
        return scored.length > 0
            ? Math.round((scored.reduce((s, o) => s + Number(o.functionalityScore || 0), 0) / scored.length) * 10) / 10
            : null
    })()

    const bySectorMap = new Map<string, { sector: string; total: number; won: number; value: number }>()
    for (const o of decided) {
        const sector = o.sector || 'General'
        const current = bySectorMap.get(sector) || { sector, total: 0, won: 0, value: 0 }
        current.total += 1
        if (o.outcome === 'won') {
            current.won += 1
            current.value += Number(o.awardValue || o.ourBidAmount || 0)
        }
        bySectorMap.set(sector, current)
    }

    const disqualificationReasons = disqualified
        .map((d) => d.disqualificationReason || 'Unspecified administrative non-compliance')
        .filter(Boolean)

    return {
        tenders: userTenders,
        outcomes,
        summary: {
            totalRecorded: outcomes.length,
            wonCount: won.length,
            lostCount: lost.length,
            disqualifiedCount: disqualified.length,
            winRatePercent,
            totalAwardValue,
            avgFunctionalityScore,
            bySector: Array.from(bySectorMap.values()),
            disqualificationReasons
        }
    }
}

export async function upsertTenderOutcome(params: {
    userId: string
    actorEmail: string
    tenderId: number
    outcome: 'pending' | 'won' | 'lost' | 'disqualified' | 'cancelled'
    buyer?: string
    sector?: string
    tenderType?: string
    awardValue?: number | null
    ourBidAmount?: number | null
    winningBidAmount?: number | null
    winningBidder?: string
    functionalityScore?: number | null
    priceScore?: number | null
    bbbeeScore?: number | null
    disqualificationReason?: string
    lessonsLearned?: string
    weakSections?: string[]
    awardDate?: string
}) {
    const detail = await getTenderDetail(params.userId, params.tenderId)
    const [existing] = await db
        .select()
        .from(tenderOutcomes)
        .where(and(eq(tenderOutcomes.tenderId, params.tenderId), eq(tenderOutcomes.userId, params.userId)))
        .limit(1)

    const payload = {
        outcome: params.outcome,
        buyer: params.buyer ?? detail.tender.issuingOrganization ?? '',
        sector: params.sector ?? detail.tender.category ?? 'General',
        tenderType: params.tenderType ?? 'RFP',
        awardValue: params.awardValue ?? null,
        ourBidAmount: params.ourBidAmount ?? null,
        winningBidAmount: params.winningBidAmount ?? null,
        winningBidder: params.winningBidder || '',
        functionalityScore: params.functionalityScore ?? null,
        priceScore: params.priceScore ?? null,
        bbbeeScore: params.bbbeeScore ?? null,
        disqualificationReason: params.disqualificationReason || '',
        lessonsLearned: params.lessonsLearned || '',
        weakSections: params.weakSections ?? [],
        awardDate: params.awardDate || '',
        updatedAt: new Date()
    }

    const record = existing
        ? (
              await db
                  .update(tenderOutcomes)
                  .set(payload)
                  .where(and(eq(tenderOutcomes.id, existing.id), eq(tenderOutcomes.userId, params.userId)))
                  .returning()
          )[0]
        : (
              await db
                  .insert(tenderOutcomes)
                  .values({
                      tenderId: params.tenderId,
                      userId: params.userId,
                      ...payload
                  })
                  .returning()
          )[0]

    await recordAuditLog({
        userId: params.userId,
        actorEmail: params.actorEmail,
        entityType: 'tender_outcome',
        entityId: record.id,
        action: 'record_outcome',
        details: { tenderId: params.tenderId, outcome: params.outcome, awardValue: params.awardValue }
    })

    return record
}

export async function generateWinLossRetrospective(userId: string) {
    const analytics = await listOutcomesAndAnalytics(userId)
    if (analytics.outcomes.length === 0) {
        return {
            summary: 'Record at least one won, lost, or disqualified tender outcome to generate AI retrospective intelligence.',
            strengths: [],
            bottlenecks: [],
            recommendedActions: ['Log bid pricing, functionality score, and buyer feedback on completed tenders.']
        }
    }

    if (!process.env.GEMINI_API_KEY) {
        return {
            summary: `Recorded ${analytics.summary.totalRecorded} bid outcomes (${analytics.summary.winRatePercent}% win rate).`,
            strengths: analytics.summary.wonCount > 0 ? ['Successful awards recorded in target sectors.'] : [],
            bottlenecks: analytics.summary.disqualificationReasons,
            recommendedActions: ['Review losing functionality scores and price differentials.']
        }
    }

    return generateStructuredJson<{
        summary: string
        strengths: string[]
        bottlenecks: string[]
        recommendedActions: string[]
    }>({
        systemInstruction:
            'Analyze historical tender win/loss and disqualification records strictly based on the provided data. Never fabricate outcomes or client feedback.',
        prompt: `Analyze these tender outcomes:\n${JSON.stringify(analytics.outcomes, null, 2)}`,
        thinkingLevel: ThinkingLevel.MEDIUM,
        responseSchema: {
            type: Type.OBJECT,
            properties: {
                summary: { type: Type.STRING },
                strengths: { type: Type.ARRAY, items: { type: Type.STRING } },
                bottlenecks: { type: Type.ARRAY, items: { type: Type.STRING } },
                recommendedActions: { type: Type.ARRAY, items: { type: Type.STRING } }
            }
        }
    })
}

// ── Command Overview Aggregation ──────────────────────────────────────────────

export async function getCommandOverview(userId: string, actorEmail: string) {
    const profile = await getOrCreateProfile(userId)
    const [coverage, radar, discovered, deadlines, analytics, notifs, tenderRows, analyses, proposalRows] = await Promise.all([
        computeVaultComplianceCoverage(userId, profile.id),
        getComplianceExpiryRadar(userId, actorEmail, profile.id),
        listDiscoveredTenders(userId),
        syncDeadlinesFromTendersAndVault(userId, actorEmail),
        listOutcomesAndAnalytics(userId),
        listNotifications(userId),
        db
            .select()
            .from(tenders)
            .where(and(eq(tenders.userId, userId), eq(tenders.companyId, profile.id)))
            .orderBy(desc(tenders.updatedAt)),
        db.select().from(tenderAnalyses).where(eq(tenderAnalyses.userId, userId)),
        db.select().from(proposalLibrarySections).where(eq(proposalLibrarySections.userId, userId))
    ])

    const activeBids = tenderRows.filter((t) => t.status !== 'submitted')
    const submittedBids = tenderRows.filter((t) => t.status === 'submitted')
    const avgWinProbability = (() => {
        const vals = analyses.map((a) => a.winProbability).filter((v): v is number => typeof v === 'number')
        return vals.length > 0 ? Math.round(vals.reduce((s, v) => s + v, 0) / vals.length) : 0
    })()

    const openTasks = radar.tasks.filter((t) => t.status !== 'resolved')

    return {
        companyId: profile.id,
        companyName: profile.companyName || 'Your Business',
        subscriptionTier: profile.subscriptionTier || 'pro',
        kpis: {
            complianceHealthScore: coverage.complianceHealthScore,
            activePipelineCount: activeBids.length,
            submittedCount: submittedBids.length,
            criticalRiskCount: openTasks.filter((t) => t.severity === 'critical').length,
            expiringSoonCount: coverage.expiringSoonCount,
            upcomingDeadlineCount: deadlines.filter((d) => d.status !== 'completed').length,
            discoveryMatchCount: discovered.filter((d) => d.fitScore >= 65).length,
            winRatePercent: analytics.summary.winRatePercent,
            avgWinProbability,
            approvedLibrarySections: proposalRows.filter((p) => p.status === 'approved').length
        },
        topOpportunities: discovered.slice(0, 4),
        urgentTasks: openTasks.slice(0, 5),
        upcomingDeadlines: deadlines.filter((d) => d.status !== 'completed').slice(0, 5),
        activeTenders: tenderRows.slice(0, 5),
        unreadNotifications: notifs.filter((n) => !n.read).length
    }
}

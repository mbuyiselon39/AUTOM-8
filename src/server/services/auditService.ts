import { desc, eq } from 'drizzle-orm'
import { db } from '../../db/index.ts'
import { auditLogs } from '../../db/schema.ts'

export async function recordAuditLog(params: {
    userId: string
    actorEmail: string
    entityType:
        | 'company_profile'
        | 'company_document'
        | 'tender'
        | 'tender_analysis'
        | 'tender_form_field'
        | 'tender_export'
        | 'chatflow'
        | 'discovered_tender'
        | 'compliance_task'
        | 'proposal_section'
        | 'tender_pricing'
        | 'jv_consortium'
        | 'jv_partner'
        | 'tender_deadline'
        | 'tender_submission'
        | 'tender_outcome'
        | 'safety_file'
    entityId: string | number
    action: string
    details?: Record<string, unknown>
}) {
    try {
        await db.insert(auditLogs).values({
            userId: params.userId,
            actorEmail: params.actorEmail,
            entityType: params.entityType,
            entityId: String(params.entityId),
            action: params.action,
            details: params.details ?? {}
        })
    } catch (error) {
        console.error('Audit log insert failed:', error)
    }
}

export async function listAuditLogs(userId: string, limit = 100) {
    try {
        return await db.select().from(auditLogs).where(eq(auditLogs.userId, userId)).orderBy(desc(auditLogs.createdAt)).limit(limit)
    } catch (error) {
        console.error('Failed to query audit logs:', error)
        throw new Error('Failed to load audit trail.', { cause: error })
    }
}

import { useCallback, useEffect, useState } from 'react'
import { History } from 'lucide-react'
import { apiRequest } from '../lib/api'
import type { AuditLogRecord } from '../types'

export function AuditLogView() {
    const [logs, setLogs] = useState<AuditLogRecord[]>([])
    const [entityFilter, setEntityFilter] = useState('all')
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)

    const loadLogs = useCallback(async () => {
        setLoading(true)
        setError(null)
        try {
            const data = await apiRequest<AuditLogRecord[]>('/api/autom8/audit-logs')
            setLogs(data)
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to load audit trail.')
        } finally {
            setLoading(false)
        }
    }, [])

    useEffect(() => {
        void loadLogs()
    }, [loadLogs])

    const filtered = logs.filter((l) => (entityFilter === 'all' ? true : l.entityType === entityFilter))

    return (
        <div className='p-6 max-w-[1400px] mx-auto space-y-5'>
            <div className='bg-white border border-[#E2E8F0] rounded-lg overflow-hidden'>
                <div className='px-5 py-3.5 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3'>
                    <div className='flex items-center gap-2'>
                        <History className='w-4 h-4 text-[#0F766E]' />
                        <h2 className='font-display text-sm font-semibold text-[#0F172A]'>Compliance & Document Audit Trail</h2>
                    </div>

                    <select
                        aria-label='Filter audit logs by entity type'
                        value={entityFilter}
                        onChange={(e) => setEntityFilter(e.target.value)}
                        className='px-3 py-1 text-xs border border-[#E2E8F0] rounded bg-white'
                    >
                        <option value='all'>All Event Types</option>
                        <option value='tender'>Tender Ingestion</option>
                        <option value='tender_analysis'>AI Compliance Analysis</option>
                        <option value='tender_form_field'>Returnable Field HITL Edits</option>
                        <option value='tender_export'>Submission Pack Exports</option>
                        <option value='company_profile'>Company Profile Versions</option>
                        <option value='company_document'>Vault Document Versions</option>
                        <option value='chatflow'>Agentflow Workflows</option>
                    </select>
                </div>

                {error && <div className='m-4 p-3 rounded border border-red-200 bg-red-50 text-xs text-red-700'>{error}</div>}

                {loading ? (
                    <div className='p-8 text-xs text-[#64748B]'>Loading audit trail...</div>
                ) : filtered.length === 0 ? (
                    <div className='p-8 text-xs text-[#64748B]'>No audit events recorded yet.</div>
                ) : (
                    <div className='overflow-x-auto'>
                        <table className='w-full text-left border-collapse text-xs'>
                            <thead>
                                <tr className='bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold uppercase tracking-wider text-[#64748B]'>
                                    <th className='py-2.5 px-4'>Timestamp</th>
                                    <th className='py-2.5 px-4'>Actor</th>
                                    <th className='py-2.5 px-4'>Entity</th>
                                    <th className='py-2.5 px-4'>Action</th>
                                    <th className='py-2.5 px-4'>Details</th>
                                </tr>
                            </thead>
                            <tbody className='divide-y divide-[#E2E8F0]'>
                                {filtered.map((log) => (
                                    <tr key={log.id} className='hover:bg-[#F8FAFC]'>
                                        <td className='py-2.5 px-4 tabular-nums text-[#64748B] whitespace-nowrap'>
                                            {new Date(log.createdAt).toLocaleString()}
                                        </td>
                                        <td className='py-2.5 px-4 font-medium text-[#0F172A]'>{log.actorEmail}</td>
                                        <td className='py-2.5 px-4 font-mono-code text-[#475569]'>
                                            {log.entityType} #{log.entityId}
                                        </td>
                                        <td className='py-2.5 px-4 font-medium text-[#0F766E]'>{log.action}</td>
                                        <td className='py-2.5 px-4 font-mono-code text-[11px] text-[#475569]'>
                                            {log.details ? JSON.stringify(log.details) : '—'}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>
        </div>
    )
}

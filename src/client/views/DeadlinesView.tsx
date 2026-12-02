import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, CalendarClock, CheckCircle2, Download, Plus } from 'lucide-react'
import { apiDownloadFile, apiRequest } from '../lib/api'
import type { DeadlineRecord } from '../types'

export function DeadlinesView() {
    const [deadlines, setDeadlines] = useState<DeadlineRecord[]>([])
    const [loading, setLoading] = useState(true)
    const [showNew, setShowNew] = useState(false)
    const [form, setForm] = useState({
        title: '',
        eventType: 'closing',
        dueAt: '',
        locationOrUrl: '',
        notes: ''
    })

    const load = useCallback(async () => {
        setLoading(true)
        try {
            const list = await apiRequest<DeadlineRecord[]>('/api/autom8/deadlines')
            setDeadlines(list)
        } finally {
            setLoading(false)
        }
    }, [])

    useEffect(() => {
        void load()
    }, [load])

    const handleCreate = async (e: React.FormEvent) => {
        e.preventDefault()
        await apiRequest('/api/autom8/deadlines', {
            method: 'POST',
            body: JSON.stringify(form)
        })
        setForm({ title: '', eventType: 'closing', dueAt: '', locationOrUrl: '', notes: '' })
        setShowNew(false)
        await load()
    }

    const handleToggleComplete = async (d: DeadlineRecord) => {
        const nextStatus = d.status === 'completed' ? 'upcoming' : 'completed'
        await apiRequest(`/api/autom8/deadlines/${d.id}`, {
            method: 'PATCH',
            body: JSON.stringify({ status: nextStatus })
        })
        await load()
    }

    const handleExportIcs = async () => {
        await apiDownloadFile('/api/autom8/deadlines/calendar.ics', 'autom8-deadlines.ics')
    }

    return (
        <div className='p-6 max-w-6xl mx-auto space-y-6'>
            <div className='bg-white border border-[#E2E8F0] rounded-lg p-5 flex flex-wrap items-center justify-between gap-4'>
                <div>
                    <h2 className='font-display text-base font-bold text-[#0F172A] flex items-center gap-2'>
                        <CalendarClock className='w-4 h-4 text-[#0F766E]' />
                        <span>Tender Deadline Command Centre</span>
                    </h2>
                    <p className='text-xs text-[#64748B] mt-1'>
                        Centralized tracking of tender closings, compulsory briefings, clarifications, addenda, and Vault document expiries
                        with .ics calendar sync.
                    </p>
                </div>
                <div className='flex items-center gap-2'>
                    <button
                        type='button'
                        onClick={() => void handleExportIcs()}
                        className='inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[#CBD5E1] text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] cursor-pointer'
                    >
                        <Download className='w-3.5 h-3.5' />
                        <span>Export .ICS (Google / Outlook)</span>
                    </button>
                    <button
                        type='button'
                        onClick={() => setShowNew((prev) => !prev)}
                        className='inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-[#0F766E] hover:bg-[#0D9488] text-white text-xs font-medium cursor-pointer'
                    >
                        <Plus className='w-3.5 h-3.5' />
                        <span>Add Milestone</span>
                    </button>
                </div>
            </div>

            {showNew && (
                <form onSubmit={(e) => void handleCreate(e)} className='bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3'>
                    <div className='grid grid-cols-1 md:grid-cols-4 gap-3'>
                        <div className='md:col-span-2'>
                            <label htmlFor='dl-title' className='block text-xs text-[#334155] mb-1'>
                                Milestone Title *
                            </label>
                            <input
                                id='dl-title'
                                required
                                value={form.title}
                                onChange={(e) => setForm({ ...form, title: e.target.value })}
                                placeholder='e.g. Clarification Cut-off — NT-RFP-2026-084'
                                className='w-full px-3 py-1.5 rounded border border-[#CBD5E1] text-xs'
                            />
                        </div>
                        <div>
                            <label htmlFor='dl-type' className='block text-xs text-[#334155] mb-1'>
                                Event Type
                            </label>
                            <select
                                id='dl-type'
                                value={form.eventType}
                                onChange={(e) => setForm({ ...form, eventType: e.target.value })}
                                className='w-full px-3 py-1.5 rounded border border-[#CBD5E1] text-xs bg-white'
                            >
                                <option value='closing'>Closing Cut-off</option>
                                <option value='briefing'>Compulsory Briefing</option>
                                <option value='site_inspection'>Site Inspection</option>
                                <option value='clarification'>Clarification Deadline</option>
                                <option value='addendum'>Addendum Window</option>
                                <option value='document_expiry'>Compliance Doc Expiry</option>
                                <option value='award'>Expected Award</option>
                                <option value='commencement'>Contract Commencement</option>
                            </select>
                        </div>
                        <div>
                            <label htmlFor='dl-due' className='block text-xs text-[#334155] mb-1'>
                                Due Date & Time *
                            </label>
                            <input
                                id='dl-due'
                                type='datetime-local'
                                required
                                value={form.dueAt}
                                onChange={(e) => setForm({ ...form, dueAt: e.target.value })}
                                className='w-full px-3 py-1.5 rounded border border-[#CBD5E1] text-xs'
                            />
                        </div>
                    </div>
                    <div className='flex justify-end gap-2'>
                        <button
                            type='button'
                            onClick={() => setShowNew(false)}
                            className='px-3 py-1.5 rounded border border-[#CBD5E1] text-xs cursor-pointer'
                        >
                            Cancel
                        </button>
                        <button type='submit' className='px-4 py-1.5 rounded bg-[#0F766E] text-white text-xs font-medium cursor-pointer'>
                            Save Deadline
                        </button>
                    </div>
                </form>
            )}

            {loading ? (
                <div className='text-sm text-[#64748B]'>Synchronizing deadlines from Tenders and Vault...</div>
            ) : deadlines.length === 0 ? (
                <div className='bg-white border border-[#E2E8F0] rounded-lg p-6 text-xs text-[#64748B]'>
                    No deadlines recorded yet. Import or upload a tender, or set document expiry dates in Knowledge Vault.
                </div>
            ) : (
                <div className='bg-white border border-[#E2E8F0] rounded-lg overflow-hidden'>
                    <table className='w-full text-left border-collapse text-xs'>
                        <thead>
                            <tr className='bg-[#F8FAFC] border-b border-[#E2E8F0] text-[#475569]'>
                                <th className='px-4 py-2.5 font-semibold'>Milestone</th>
                                <th className='px-4 py-2.5 font-semibold'>Type</th>
                                <th className='px-4 py-2.5 font-semibold'>Due Date</th>
                                <th className='px-4 py-2.5 font-semibold'>Owner</th>
                                <th className='px-4 py-2.5 font-semibold'>Status</th>
                                <th className='px-4 py-2.5 text-right font-semibold'>Action</th>
                            </tr>
                        </thead>
                        <tbody>
                            {deadlines.map((d) => (
                                <tr key={d.id} className='border-b border-[#F1F5F9]'>
                                    <td className='px-4 py-3'>
                                        <div className='font-semibold text-[#0F172A]'>{d.title}</div>
                                        {d.locationOrUrl && <div className='text-[11px] text-[#64748B]'>{d.locationOrUrl}</div>}
                                        {d.hasCollision && (
                                            <div className='inline-flex items-center gap-1 mt-1 px-2 py-0.5 rounded bg-[#FEF2F2] text-[#B91C1C] text-[10px] font-semibold'>
                                                <AlertTriangle className='w-3 h-3' /> Schedule Collision (&lt;6h gap)
                                            </div>
                                        )}
                                    </td>
                                    <td className='px-4 py-3 uppercase text-[11px] font-medium text-[#475569]'>{d.eventType}</td>
                                    <td className='px-4 py-3 font-mono tabular-nums text-[#0F172A]'>
                                        {new Date(d.dueAt).toLocaleString()}
                                    </td>
                                    <td className='px-4 py-3 text-[#475569]'>{d.ownerEmail}</td>
                                    <td className='px-4 py-3'>
                                        <span
                                            className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${
                                                d.status === 'completed'
                                                    ? 'bg-[#CCFBF1] text-[#0F766E]'
                                                    : d.status === 'overdue'
                                                    ? 'bg-[#FEE2E2] text-[#B91C1C]'
                                                    : 'bg-[#FEF3C7] text-[#B45309]'
                                            }`}
                                        >
                                            {d.status}
                                        </span>
                                    </td>
                                    <td className='px-4 py-3 text-right'>
                                        <button
                                            type='button'
                                            onClick={() => void handleToggleComplete(d)}
                                            className='inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#CBD5E1] hover:bg-[#F8FAFC] text-[11px] font-medium text-[#0F172A] cursor-pointer'
                                        >
                                            <CheckCircle2 className='w-3 h-3 text-[#0F766E]' />
                                            <span>{d.status === 'completed' ? 'Reopen' : 'Mark Done'}</span>
                                        </button>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </div>
    )
}

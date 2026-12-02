import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, ArrowRight, CalendarClock, Compass, ShieldCheck, TrendingUp } from 'lucide-react'
import type { ActiveRoute } from '../components/AppShell'
import { apiRequest } from '../lib/api'
import type { CommandOverviewData } from '../types'

interface Props {
    onNavigate: (route: ActiveRoute) => void
    onOpenNewTender: () => void
}

export function CommandOverviewView({ onNavigate, onOpenNewTender }: Props) {
    const [data, setData] = useState<CommandOverviewData | null>(null)
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)

    const load = useCallback(async () => {
        setLoading(true)
        setError(null)
        try {
            const res = await apiRequest<CommandOverviewData>('/api/autom8/overview')
            setData(res)
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Unable to load command overview.')
        } finally {
            setLoading(false)
        }
    }, [])

    useEffect(() => {
        void load()
    }, [load])

    if (loading) {
        return <div className='p-6 text-sm text-[#64748B]'>Loading Autom8 Command Overview...</div>
    }

    if (error || !data) {
        return (
            <div className='p-6'>
                <div className='bg-white border border-[#FECACA] text-[#B91C1C] rounded-lg p-4 text-sm'>
                    {error || 'Command overview unavailable.'}
                </div>
            </div>
        )
    }

    const { kpis } = data

    return (
        <div className='p-6 max-w-7xl mx-auto space-y-6'>
            {/* Header Strip */}
            <div className='bg-white border border-[#E2E8F0] rounded-lg p-5 flex flex-wrap items-center justify-between gap-4'>
                <div>
                    <div className='flex items-center gap-2'>
                        <h2 className='font-display text-lg font-bold text-[#0F172A]'>{data.companyName} — Tender Operating System</h2>
                        <span className='px-2 py-0.5 rounded text-[11px] font-semibold uppercase tracking-wide bg-[#F1F5F9] text-[#0F172A] border border-[#CBD5E1]'>
                            {data.subscriptionTier} Plan
                        </span>
                    </div>
                    <p className='text-xs text-[#64748B] mt-1'>
                        Live readiness across Discovery, Knowledge Vault Expiry Radar, Bid Pipeline, Deadlines, and Win Intelligence.
                    </p>
                </div>

                <div className='flex items-center gap-2'>
                    <button
                        type='button'
                        onClick={() => onNavigate({ view: 'discovery' })}
                        className='px-3.5 py-2 rounded-md border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] text-xs font-medium text-[#0F172A] cursor-pointer'
                    >
                        Explore Tender Feed
                    </button>
                    <button
                        type='button'
                        onClick={onOpenNewTender}
                        className='px-3.5 py-2 rounded-md bg-[#0F766E] hover:bg-[#0D9488] text-white text-xs font-medium cursor-pointer'
                    >
                        Upload RFP / RFQ
                    </button>
                </div>
            </div>

            {/* 5 Core KPI Cards */}
            <div className='grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4'>
                <div className='bg-white border border-[#E2E8F0] rounded-lg p-4'>
                    <div className='flex items-center justify-between text-xs text-[#64748B]'>
                        <span>Compliance Health</span>
                        <ShieldCheck className='w-4 h-4 text-[#0F766E]' />
                    </div>
                    <div className='mt-2 text-2xl font-bold text-[#0F172A] tabular-nums'>{kpis.complianceHealthScore}%</div>
                    <div className='text-[11px] text-[#64748B] mt-1'>{kpis.expiringSoonCount} doc(s) expiring within 30d</div>
                </div>

                <div className='bg-white border border-[#E2E8F0] rounded-lg p-4'>
                    <div className='flex items-center justify-between text-xs text-[#64748B]'>
                        <span>Critical Risk Tasks</span>
                        <AlertTriangle className='w-4 h-4 text-[#DC2626]' />
                    </div>
                    <div className='mt-2 text-2xl font-bold text-[#B91C1C] tabular-nums'>{kpis.criticalRiskCount}</div>
                    <button
                        type='button'
                        onClick={() => onNavigate({ view: 'vault' })}
                        className='text-[11px] font-medium text-[#0F766E] hover:underline mt-1 cursor-pointer'
                    >
                        Open Expiry Radar →
                    </button>
                </div>

                <div className='bg-white border border-[#E2E8F0] rounded-lg p-4'>
                    <div className='flex items-center justify-between text-xs text-[#64748B]'>
                        <span>Active Bid Pipeline</span>
                        <TrendingUp className='w-4 h-4 text-[#0F172A]' />
                    </div>
                    <div className='mt-2 text-2xl font-bold text-[#0F172A] tabular-nums'>
                        {kpis.activePipelineCount}{' '}
                        <span className='text-xs font-normal text-[#64748B]'>({kpis.submittedCount} submitted)</span>
                    </div>
                    <div className='text-[11px] text-[#64748B] mt-1'>Avg Win Prob: {kpis.avgWinProbability}%</div>
                </div>

                <div className='bg-white border border-[#E2E8F0] rounded-lg p-4'>
                    <div className='flex items-center justify-between text-xs text-[#64748B]'>
                        <span>High-Fit Opportunities</span>
                        <Compass className='w-4 h-4 text-[#0F766E]' />
                    </div>
                    <div className='mt-2 text-2xl font-bold text-[#0F172A] tabular-nums'>{kpis.discoveryMatchCount}</div>
                    <button
                        type='button'
                        onClick={() => onNavigate({ view: 'discovery' })}
                        className='text-[11px] font-medium text-[#0F766E] hover:underline mt-1 cursor-pointer'
                    >
                        Review Matched Notices →
                    </button>
                </div>

                <div className='bg-white border border-[#E2E8F0] rounded-lg p-4'>
                    <div className='flex items-center justify-between text-xs text-[#64748B]'>
                        <span>Upcoming Deadlines</span>
                        <CalendarClock className='w-4 h-4 text-[#D97706]' />
                    </div>
                    <div className='mt-2 text-2xl font-bold text-[#0F172A] tabular-nums'>{kpis.upcomingDeadlineCount}</div>
                    <div className='text-[11px] text-[#64748B] mt-1'>
                        Historical Win Rate: {kpis.winRatePercent}% · Library: {kpis.approvedLibrarySections}
                    </div>
                </div>
            </div>

            {/* Two-Column Action Grid */}
            <div className='grid grid-cols-1 lg:grid-cols-2 gap-6'>
                {/* Urgent Compliance Expiry & Gap Tasks */}
                <section className='bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3'>
                    <div className='flex items-center justify-between'>
                        <h3 className='font-display text-sm font-semibold text-[#0F172A]'>Compliance Expiry & Renewal Radar</h3>
                        <button
                            type='button'
                            onClick={() => onNavigate({ view: 'vault' })}
                            className='text-xs font-medium text-[#0F766E] hover:underline cursor-pointer'
                        >
                            Manage Vault
                        </button>
                    </div>
                    {data.urgentTasks.length === 0 ? (
                        <p className='text-xs text-[#64748B] py-4'>All monitored vault items and tender timelines are clear.</p>
                    ) : (
                        <div className='space-y-2'>
                            {data.urgentTasks.map((task) => (
                                <div key={task.id} className='p-3 rounded-md border border-[#E2E8F0] bg-[#F8FAFC]'>
                                    <div className='flex items-center justify-between gap-2'>
                                        <span className='text-xs font-semibold text-[#0F172A]'>{task.title}</span>
                                        <span
                                            className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${
                                                task.severity === 'critical' ? 'bg-[#FEE2E2] text-[#B91C1C]' : 'bg-[#FEF3C7] text-[#B45309]'
                                            }`}
                                        >
                                            {task.severity}
                                        </span>
                                    </div>
                                    {task.evidenceNotes && <p className='text-[11px] text-[#64748B] mt-1'>{task.evidenceNotes}</p>}
                                </div>
                            ))}
                        </div>
                    )}
                </section>

                {/* Top Matched Discovery Opportunities */}
                <section className='bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3'>
                    <div className='flex items-center justify-between'>
                        <h3 className='font-display text-sm font-semibold text-[#0F172A]'>Top Matched Tender Opportunities</h3>
                        <button
                            type='button'
                            onClick={() => onNavigate({ view: 'discovery' })}
                            className='text-xs font-medium text-[#0F766E] hover:underline cursor-pointer'
                        >
                            Full Feed
                        </button>
                    </div>
                    <div className='space-y-2'>
                        {data.topOpportunities.map((opp) => (
                            <div key={opp.id} className='p-3 rounded-md border border-[#E2E8F0] hover:bg-[#F8FAFC]'>
                                <div className='flex items-center justify-between gap-2'>
                                    <span className='font-mono text-[11px] text-[#0F766E] font-medium'>{opp.referenceNumber}</span>
                                    <span className='px-2 py-0.5 rounded text-[11px] font-semibold tabular-nums bg-[#CCFBF1] text-[#0F766E]'>
                                        Fit {opp.fitScore}%
                                    </span>
                                </div>
                                <div className='text-xs font-semibold text-[#0F172A] mt-1 line-clamp-1'>{opp.title}</div>
                                <div className='flex items-center justify-between text-[11px] text-[#64748B] mt-1'>
                                    <span>
                                        {opp.buyer} · {opp.province}
                                    </span>
                                    <span className='tabular-nums'>Closes {opp.closingDate}</span>
                                </div>
                            </div>
                        ))}
                    </div>
                </section>

                {/* Upcoming Deadlines */}
                <section className='bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3'>
                    <div className='flex items-center justify-between'>
                        <h3 className='font-display text-sm font-semibold text-[#0F172A]'>Critical Deadlines & Briefings</h3>
                        <button
                            type='button'
                            onClick={() => onNavigate({ view: 'deadlines' })}
                            className='text-xs font-medium text-[#0F766E] hover:underline cursor-pointer'
                        >
                            Command Centre
                        </button>
                    </div>
                    {data.upcomingDeadlines.length === 0 ? (
                        <p className='text-xs text-[#64748B] py-4'>No upcoming deadlines logged yet.</p>
                    ) : (
                        <div className='space-y-2'>
                            {data.upcomingDeadlines.map((dl) => (
                                <div key={dl.id} className='p-3 rounded-md border border-[#E2E8F0] flex items-center justify-between gap-3'>
                                    <div className='min-w-0'>
                                        <div className='text-xs font-semibold text-[#0F172A] truncate'>{dl.title}</div>
                                        <div className='text-[11px] text-[#64748B]'>
                                            {dl.eventType.toUpperCase()} · {dl.ownerEmail}
                                        </div>
                                    </div>
                                    <div className='text-right shrink-0'>
                                        <div className='text-xs font-mono font-semibold text-[#0F172A] tabular-nums'>
                                            {new Date(dl.dueAt).toLocaleDateString()}
                                        </div>
                                        {dl.hasCollision && (
                                            <span className='text-[10px] font-semibold text-[#B91C1C]'>Schedule Collision</span>
                                        )}
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </section>

                {/* Active Bid Pipeline Quick Jump */}
                <section className='bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3'>
                    <div className='flex items-center justify-between'>
                        <h3 className='font-display text-sm font-semibold text-[#0F172A]'>Recent Tenders in Bid Factory</h3>
                        <button
                            type='button'
                            onClick={() => onNavigate({ view: 'tenders' })}
                            className='text-xs font-medium text-[#0F766E] hover:underline cursor-pointer'
                        >
                            All Tenders
                        </button>
                    </div>
                    {data.activeTenders.length === 0 ? (
                        <div className='py-4 text-xs text-[#64748B]'>
                            No active tenders yet. Import from Tender Discovery or upload an RFP/RFQ PDF.
                        </div>
                    ) : (
                        <div className='space-y-2'>
                            {data.activeTenders.map((t) => (
                                <button
                                    key={t.id}
                                    type='button'
                                    onClick={() => onNavigate({ view: 'briefing', tenderId: t.id })}
                                    className='w-full text-left p-3 rounded-md border border-[#E2E8F0] hover:bg-[#F8FAFC] flex items-center justify-between gap-3 cursor-pointer'
                                >
                                    <div className='min-w-0'>
                                        <div className='text-xs font-semibold text-[#0F172A] truncate'>{t.title}</div>
                                        <div className='text-[11px] text-[#64748B] truncate'>
                                            {t.referenceNumber || `ID #${t.id}`} · {t.issuingOrganization || 'Issuing Entity'}
                                        </div>
                                    </div>
                                    <ArrowRight className='w-4 h-4 text-[#64748B] shrink-0' />
                                </button>
                            ))}
                        </div>
                    )}
                </section>
            </div>
        </div>
    )
}

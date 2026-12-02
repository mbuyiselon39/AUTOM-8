import { useCallback, useEffect, useState } from 'react'
import { BarChart3, Sparkles } from 'lucide-react'
import { apiRequest } from '../lib/api'
import type { TenderListItem, TenderOutcomeRecord } from '../types'

interface AnalyticsResponse {
    tenders: TenderListItem[]
    outcomes: TenderOutcomeRecord[]
    summary: {
        totalRecorded: number
        wonCount: number
        lostCount: number
        disqualifiedCount: number
        winRatePercent: number
        totalAwardValue: number
        avgFunctionalityScore: number | null
        bySector: Array<{ sector: string; total: number; won: number; value: number }>
        disqualificationReasons: string[]
    }
}

export function AnalyticsView() {
    const [data, setData] = useState<AnalyticsResponse | null>(null)
    const [loading, setLoading] = useState(true)
    const [selectedTenderId, setSelectedTenderId] = useState<number>(0)
    const [outcome, setOutcome] = useState<'won' | 'lost' | 'disqualified' | 'pending' | 'cancelled'>('won')
    const [ourBidAmount, setOurBidAmount] = useState('')
    const [awardValue, setAwardValue] = useState('')
    const [functionalityScore, setFunctionalityScore] = useState('')
    const [priceScore, setPriceScore] = useState('')
    const [bbbeeScore, setBbbeeScore] = useState('')
    const [disqualificationReason, setDisqualificationReason] = useState('')
    const [lessonsLearned, setLessonsLearned] = useState('')
    const [retrospective, setRetrospective] = useState<{
        summary: string
        strengths: string[]
        bottlenecks: string[]
        recommendedActions: string[]
    } | null>(null)
    const [loadingRetro, setLoadingRetro] = useState(false)

    const load = useCallback(async () => {
        setLoading(true)
        try {
            const res = await apiRequest<AnalyticsResponse>('/api/autom8/analytics')
            setData(res)
            if (res.tenders.length > 0 && selectedTenderId === 0) {
                setSelectedTenderId(res.tenders[0].id)
            }
        } finally {
            setLoading(false)
        }
    }, [selectedTenderId])

    useEffect(() => {
        void load()
    }, [load])

    const handleRecordOutcome = async (e: React.FormEvent) => {
        e.preventDefault()
        if (!selectedTenderId) return
        await apiRequest(`/api/autom8/analytics/outcomes/${selectedTenderId}`, {
            method: 'PUT',
            body: JSON.stringify({
                outcome,
                ourBidAmount: ourBidAmount ? Number(ourBidAmount) : null,
                awardValue: awardValue ? Number(awardValue) : null,
                functionalityScore: functionalityScore ? Number(functionalityScore) : null,
                priceScore: priceScore ? Number(priceScore) : null,
                bbbeeScore: bbbeeScore ? Number(bbbeeScore) : null,
                disqualificationReason,
                lessonsLearned
            })
        })
        await load()
    }

    const handleRetrospective = async () => {
        setLoadingRetro(true)
        try {
            const res = await apiRequest<{
                summary: string
                strengths: string[]
                bottlenecks: string[]
                recommendedActions: string[]
            }>('/api/autom8/analytics/retrospective', { method: 'POST' })
            setRetrospective(res)
        } finally {
            setLoadingRetro(false)
        }
    }

    if (loading || !data) {
        return <div className='p-6 text-sm text-[#64748B]'>Loading Win / Loss Intelligence...</div>
    }

    const { summary } = data

    return (
        <div className='p-6 max-w-7xl mx-auto space-y-6'>
            <div className='bg-white border border-[#E2E8F0] rounded-lg p-5 flex flex-wrap items-center justify-between gap-4'>
                <div>
                    <h2 className='font-display text-base font-bold text-[#0F172A] flex items-center gap-2'>
                        <BarChart3 className='w-4 h-4 text-[#0F766E]' />
                        <span>Win / Loss Intelligence & Post-Bid Retrospective Engine</span>
                    </h2>
                    <p className='text-xs text-[#64748B] mt-1'>
                        Tracks tender outcomes, award values, functionality/price/B-BBEE scoring splits, and disqualification root causes.
                    </p>
                </div>
                <button
                    type='button'
                    disabled={loadingRetro}
                    onClick={() => void handleRetrospective()}
                    className='inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-[#0F766E] hover:bg-[#0D9488] text-white text-xs font-medium cursor-pointer'
                >
                    <Sparkles className='w-3.5 h-3.5' />
                    <span>{loadingRetro ? 'Analyzing Outcomes...' : 'Generate AI Retrospective'}</span>
                </button>
            </div>

            {/* KPI Strip */}
            <div className='grid grid-cols-1 sm:grid-cols-4 gap-4'>
                <div className='bg-white border border-[#E2E8F0] rounded-lg p-4'>
                    <div className='text-xs text-[#64748B]'>Win Rate</div>
                    <div className='mt-1 text-2xl font-bold text-[#0F766E] tabular-nums'>{summary.winRatePercent}%</div>
                    <div className='text-[11px] text-[#64748B]'>
                        {summary.wonCount} won / {summary.lostCount} lost / {summary.disqualifiedCount} DQ
                    </div>
                </div>
                <div className='bg-white border border-[#E2E8F0] rounded-lg p-4'>
                    <div className='text-xs text-[#64748B]'>Total Awarded Value</div>
                    <div className='mt-1 text-2xl font-bold text-[#0F172A] tabular-nums'>
                        R {summary.totalAwardValue.toLocaleString('en-ZA')}
                    </div>
                </div>
                <div className='bg-white border border-[#E2E8F0] rounded-lg p-4'>
                    <div className='text-xs text-[#64748B]'>Avg Functionality Score</div>
                    <div className='mt-1 text-2xl font-bold text-[#0F172A] tabular-nums'>
                        {summary.avgFunctionalityScore !== null ? `${summary.avgFunctionalityScore}/100` : '—'}
                    </div>
                </div>
                <div className='bg-white border border-[#E2E8F0] rounded-lg p-4'>
                    <div className='text-xs text-[#64748B]'>Outcomes Logged</div>
                    <div className='mt-1 text-2xl font-bold text-[#0F172A] tabular-nums'>{summary.totalRecorded}</div>
                </div>
            </div>

            {retrospective && (
                <div className='bg-white border border-[#99F6E4] rounded-lg p-5 space-y-3'>
                    <h3 className='font-display text-sm font-bold text-[#0F172A]'>AI Retrospective Summary</h3>
                    <p className='text-xs text-[#334155]'>{retrospective.summary}</p>
                    <div className='grid grid-cols-1 md:grid-cols-3 gap-4 text-xs'>
                        <div>
                            <div className='font-semibold text-[#0F766E] mb-1'>Observed Strengths</div>
                            <ul className='list-disc pl-4 space-y-1 text-[#334155]'>
                                {retrospective.strengths.map((s, i) => (
                                    <li key={i}>{s}</li>
                                ))}
                            </ul>
                        </div>
                        <div>
                            <div className='font-semibold text-[#B91C1C] mb-1'>Disqualification & Loss Drivers</div>
                            <ul className='list-disc pl-4 space-y-1 text-[#334155]'>
                                {retrospective.bottlenecks.map((b, i) => (
                                    <li key={i}>{b}</li>
                                ))}
                            </ul>
                        </div>
                        <div>
                            <div className='font-semibold text-[#0F172A] mb-1'>Next Bid Improvements</div>
                            <ul className='list-disc pl-4 space-y-1 text-[#334155]'>
                                {retrospective.recommendedActions.map((a, i) => (
                                    <li key={i}>{a}</li>
                                ))}
                            </ul>
                        </div>
                    </div>
                </div>
            )}

            <div className='grid grid-cols-1 lg:grid-cols-2 gap-6'>
                {/* Record Outcome Form */}
                <form onSubmit={(e) => void handleRecordOutcome(e)} className='bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3'>
                    <h3 className='font-display text-sm font-semibold text-[#0F172A]'>Log Tender Outcome & Debriefing Scores</h3>
                    {data.tenders.length === 0 ? (
                        <p className='text-xs text-[#64748B]'>Upload or import a tender first to record outcome analytics.</p>
                    ) : (
                        <>
                            <div className='grid grid-cols-1 md:grid-cols-2 gap-3'>
                                <div>
                                    <label htmlFor='out-tender' className='block text-xs text-[#334155] mb-1'>
                                        Tender
                                    </label>
                                    <select
                                        id='out-tender'
                                        value={selectedTenderId}
                                        onChange={(e) => setSelectedTenderId(Number(e.target.value))}
                                        className='w-full px-3 py-1.5 rounded border border-[#CBD5E1] text-xs bg-white'
                                    >
                                        {data.tenders.map((t) => (
                                            <option key={t.id} value={t.id}>
                                                {t.referenceNumber || `#${t.id}`} — {t.title}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                                <div>
                                    <label htmlFor='out-status' className='block text-xs text-[#334155] mb-1'>
                                        Result
                                    </label>
                                    <select
                                        id='out-status'
                                        value={outcome}
                                        onChange={(e) =>
                                            setOutcome(e.target.value as 'won' | 'lost' | 'disqualified' | 'pending' | 'cancelled')
                                        }
                                        className='w-full px-3 py-1.5 rounded border border-[#CBD5E1] text-xs bg-white'
                                    >
                                        <option value='won'>Won / Awarded</option>
                                        <option value='lost'>Lost on Points / Price</option>
                                        <option value='disqualified'>Disqualified (Non-Compliant)</option>
                                        <option value='pending'>Pending Evaluation</option>
                                        <option value='cancelled'>Cancelled by Buyer</option>
                                    </select>
                                </div>
                                <div>
                                    <label htmlFor='out-bid' className='block text-xs text-[#334155] mb-1'>
                                        Our Bid Total (ZAR)
                                    </label>
                                    <input
                                        id='out-bid'
                                        type='number'
                                        value={ourBidAmount}
                                        onChange={(e) => setOurBidAmount(e.target.value)}
                                        className='w-full px-3 py-1.5 rounded border border-[#CBD5E1] text-xs tabular-nums'
                                    />
                                </div>
                                <div>
                                    <label htmlFor='out-award' className='block text-xs text-[#334155] mb-1'>
                                        Final Award Value (ZAR)
                                    </label>
                                    <input
                                        id='out-award'
                                        type='number'
                                        value={awardValue}
                                        onChange={(e) => setAwardValue(e.target.value)}
                                        className='w-full px-3 py-1.5 rounded border border-[#CBD5E1] text-xs tabular-nums'
                                    />
                                </div>
                                <div>
                                    <label htmlFor='out-func' className='block text-xs text-[#334155] mb-1'>
                                        Functionality Score (/100)
                                    </label>
                                    <input
                                        id='out-func'
                                        type='number'
                                        step='0.1'
                                        value={functionalityScore}
                                        onChange={(e) => setFunctionalityScore(e.target.value)}
                                        className='w-full px-3 py-1.5 rounded border border-[#CBD5E1] text-xs tabular-nums'
                                    />
                                </div>
                                <div>
                                    <label htmlFor='out-price' className='block text-xs text-[#334155] mb-1'>
                                        Price + B-BBEE Points
                                    </label>
                                    <div className='grid grid-cols-2 gap-2'>
                                        <input
                                            id='out-price'
                                            type='number'
                                            placeholder='Price'
                                            value={priceScore}
                                            onChange={(e) => setPriceScore(e.target.value)}
                                            className='w-full px-2 py-1.5 rounded border border-[#CBD5E1] text-xs tabular-nums'
                                        />
                                        <input
                                            aria-label='B-BBEE points'
                                            type='number'
                                            placeholder='B-BBEE'
                                            value={bbbeeScore}
                                            onChange={(e) => setBbbeeScore(e.target.value)}
                                            className='w-full px-2 py-1.5 rounded border border-[#CBD5E1] text-xs tabular-nums'
                                        />
                                    </div>
                                </div>
                            </div>

                            {outcome === 'disqualified' && (
                                <div>
                                    <label htmlFor='out-dq' className='block text-xs text-[#334155] mb-1'>
                                        Disqualification Reason
                                    </label>
                                    <input
                                        id='out-dq'
                                        value={disqualificationReason}
                                        onChange={(e) => setDisqualificationReason(e.target.value)}
                                        placeholder='e.g. Unsigned SBD 4 / expired Tax PIN'
                                        className='w-full px-3 py-1.5 rounded border border-[#CBD5E1] text-xs'
                                    />
                                </div>
                            )}

                            <div>
                                <label htmlFor='out-lessons' className='block text-xs text-[#334155] mb-1'>
                                    Post-Tender Lessons Learned
                                </label>
                                <textarea
                                    id='out-lessons'
                                    rows={2}
                                    value={lessonsLearned}
                                    onChange={(e) => setLessonsLearned(e.target.value)}
                                    className='w-full px-3 py-1.5 rounded border border-[#CBD5E1] text-xs'
                                />
                            </div>

                            <button
                                type='submit'
                                className='px-4 py-1.5 rounded bg-[#0F172A] text-white text-xs font-medium cursor-pointer'
                            >
                                Save Outcome Record
                            </button>
                        </>
                    )}
                </form>

                {/* Outcome History */}
                <div className='bg-white border border-[#E2E8F0] rounded-lg p-5 space-y-3'>
                    <h3 className='font-display text-sm font-semibold text-[#0F172A]'>Recorded Outcomes & Sector Breakdown</h3>
                    {data.outcomes.length === 0 ? (
                        <p className='text-xs text-[#64748B]'>No tender outcomes logged yet.</p>
                    ) : (
                        <div className='space-y-2'>
                            {data.outcomes.map((o) => (
                                <div key={o.id} className='p-3 rounded border border-[#E2E8F0] bg-[#F8FAFC] space-y-1'>
                                    <div className='flex items-center justify-between'>
                                        <span className='text-xs font-semibold text-[#0F172A]'>
                                            {o.buyer || `Tender #${o.tenderId}`} · {o.sector}
                                        </span>
                                        <span
                                            className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                                                o.outcome === 'won'
                                                    ? 'bg-[#CCFBF1] text-[#0F766E]'
                                                    : o.outcome === 'disqualified'
                                                    ? 'bg-[#FEE2E2] text-[#B91C1C]'
                                                    : 'bg-[#FEF3C7] text-[#B45309]'
                                            }`}
                                        >
                                            {o.outcome}
                                        </span>
                                    </div>
                                    <div className='text-[11px] text-[#475569] tabular-nums'>
                                        Bid: {o.ourBidAmount ? `R ${o.ourBidAmount.toLocaleString('en-ZA')}` : '—'} · Functionality:{' '}
                                        {o.functionalityScore ?? '—'} · Price: {o.priceScore ?? '—'}
                                    </div>
                                    {o.disqualificationReason && (
                                        <div className='text-[11px] text-[#B91C1C]'>DQ: {o.disqualificationReason}</div>
                                    )}
                                    {o.lessonsLearned && <div className='text-[11px] text-[#64748B]'>{o.lessonsLearned}</div>}
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            </div>
        </div>
    )
}

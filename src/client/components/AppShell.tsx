import { useEffect, useState, type ReactNode } from 'react'
import {
    BarChart3,
    Bell,
    Building2,
    Calculator,
    CalendarClock,
    Compass,
    FileSpreadsheet,
    FileText,
    FolderLock,
    HardHat,
    History,
    LayoutDashboard,
    LogOut,
    PackageCheck,
    Plus,
    ScanSearch,
    ShieldAlert,
    Users,
    Workflow
} from 'lucide-react'
import { apiRequest } from '../lib/api'
import type { CompaniesSummary, NotificationRecord, UserSession } from '../types'
import { Autom8Logo } from './AuthGate'
import { CompanyManagerModal } from './CompanyManagerModal'

export type ActiveRoute =
    | { view: 'overview' }
    | { view: 'discovery' }
    | { view: 'tenders' }
    | { view: 'vault' }
    | { view: 'safety-files' }
    | { view: 'deadlines' }
    | { view: 'analytics' }
    | { view: 'briefing'; tenderId: number }
    | { view: 'review'; tenderId: number }
    | { view: 'proposal'; tenderId: number }
    | { view: 'pricing'; tenderId: number }
    | { view: 'jv'; tenderId: number }
    | { view: 'export'; tenderId: number }
    | { view: 'safety-file'; tenderId: number }
    | { view: 'automation' }
    | { view: 'audit' }

interface AppShellProps {
    user: UserSession
    route: ActiveRoute
    activeTenderTitle?: string
    onNavigate: (route: ActiveRoute) => void
    onOpenNewTender?: () => void
    onCompanyChanged?: () => void
    onSignOut: () => void
    children: ReactNode
}

export function AppShell({
    user,
    route,
    activeTenderTitle,
    onNavigate,
    onOpenNewTender,
    onCompanyChanged,
    onSignOut,
    children
}: AppShellProps) {
    const [notifications, setNotifications] = useState<NotificationRecord[]>([])
    const [notifOpen, setNotifOpen] = useState(false)
    const [companySummary, setCompanySummary] = useState<CompaniesSummary | null>(null)
    const [companyModalOpen, setCompanyModalOpen] = useState(false)

    useEffect(() => {
        let active = true
        const load = async () => {
            try {
                const [rows, companies] = await Promise.all([
                    apiRequest<NotificationRecord[]>('/api/autom8/notifications'),
                    apiRequest<CompaniesSummary>('/api/autom8/companies').catch(() => null)
                ])
                if (active) {
                    setNotifications(rows)
                    if (companies) setCompanySummary(companies)
                }
            } catch {
                // silent fallback
            }
        }
        void load()
        return () => {
            active = false
        }
    }, [route.view])

    const handleCompanyUpdated = (next: CompaniesSummary) => {
        setCompanySummary(next)
        onCompanyChanged?.()
    }

    const activeCompany = companySummary?.companies.find((c) => c.id === companySummary.activeCompanyId)
    const unreadCount = notifications.filter((n) => !n.read).length

    const markRead = async (id: number, actionRoute?: string | null) => {
        try {
            await apiRequest(`/api/autom8/notifications/${id}/read`, { method: 'POST' })
            setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)))
            if (actionRoute === '/vault') onNavigate({ view: 'vault' })
            else if (actionRoute === '/discovery') onNavigate({ view: 'discovery' })
            else if (actionRoute === '/deadlines') onNavigate({ view: 'deadlines' })
            setNotifOpen(false)
        } catch {
            // ignore
        }
    }

    const markAllRead = async () => {
        try {
            await apiRequest('/api/autom8/notifications/read-all', { method: 'POST' })
            setNotifications((prev) => prev.map((n) => ({ ...n, read: true })))
        } catch {
            // ignore
        }
    }

    const activeTenderId =
        route.view === 'briefing' ||
        route.view === 'review' ||
        route.view === 'proposal' ||
        route.view === 'pricing' ||
        route.view === 'jv' ||
        route.view === 'export' ||
        route.view === 'safety-file'
            ? route.tenderId
            : null

    const navItems: Array<{
        key: string
        label: string
        icon: ReactNode
        active: boolean
        target: ActiveRoute
    }> = [
        {
            key: 'overview',
            label: 'Command Overview',
            icon: <LayoutDashboard className='w-4 h-4' />,
            active: route.view === 'overview',
            target: { view: 'overview' }
        },
        {
            key: 'discovery',
            label: 'Tender Discovery',
            icon: <Compass className='w-4 h-4' />,
            active: route.view === 'discovery',
            target: { view: 'discovery' }
        },
        {
            key: 'tenders',
            label: 'Bid Pipeline',
            icon: <FileSpreadsheet className='w-4 h-4' />,
            active: route.view === 'tenders' || activeTenderId !== null,
            target: { view: 'tenders' }
        },
        {
            key: 'vault',
            label: 'Knowledge Vault',
            icon: <FolderLock className='w-4 h-4' />,
            active: route.view === 'vault',
            target: { view: 'vault' }
        },
        {
            key: 'safety-files',
            label: 'Safety Files (OHS)',
            icon: <HardHat className='w-4 h-4' />,
            active: route.view === 'safety-files',
            target: { view: 'safety-files' }
        },
        {
            key: 'deadlines',
            label: 'Deadline Centre',
            icon: <CalendarClock className='w-4 h-4' />,
            active: route.view === 'deadlines',
            target: { view: 'deadlines' }
        },
        {
            key: 'analytics',
            label: 'Win / Loss Intel',
            icon: <BarChart3 className='w-4 h-4' />,
            active: route.view === 'analytics',
            target: { view: 'analytics' }
        },
        {
            key: 'automation',
            label: 'Automation Studio',
            icon: <Workflow className='w-4 h-4' />,
            active: route.view === 'automation',
            target: { view: 'automation' }
        },
        {
            key: 'audit',
            label: 'Audit Trail',
            icon: <History className='w-4 h-4' />,
            active: route.view === 'audit',
            target: { view: 'audit' }
        }
    ]

    const breadcrumbLabel = (() => {
        switch (route.view) {
            case 'overview':
                return 'Autom8 Command Centre'
            case 'discovery':
                return 'Multi-Portal Tender Discovery Engine'
            case 'tenders':
                return 'Tender Workspace & Bid Factory'
            case 'vault':
                return 'Knowledge Vault · Expiry Radar & Master Data Sync'
            case 'safety-files':
                return 'OHS Safety Files · HIRA & Statutory Appointments'
            case 'deadlines':
                return 'Tender Deadline Command Centre'
            case 'analytics':
                return 'Win / Loss Intelligence & Retrospectives'
            case 'briefing':
                return `${activeTenderTitle || `Tender #${route.tenderId}`} · Briefing & Risk Register`
            case 'review':
                return `${activeTenderTitle || `Tender #${route.tenderId}`} · HITL Form Review`
            case 'proposal':
                return `${activeTenderTitle || `Tender #${route.tenderId}`} · RAG Proposal Writer`
            case 'pricing':
                return `${activeTenderTitle || `Tender #${route.tenderId}`} · Pricing & Bid/No-Bid`
            case 'jv':
                return `${activeTenderTitle || `Tender #${route.tenderId}`} · JV / Consortium`
            case 'export':
                return `${activeTenderTitle || `Tender #${route.tenderId}`} · Submission Pack`
            case 'safety-file':
                return `${activeTenderTitle || `Tender #${route.tenderId}`} · OHS Safety File`
            case 'automation':
                return 'Agentflow Automation Studio'
            case 'audit':
                return 'Compliance Audit Trail'
        }
    })()

    return (
        <div className='min-h-screen bg-[#F8FAFC] text-[#0F172A] flex'>
            {/* Left Fixed Sidebar */}
            <aside className='w-64 shrink-0 bg-white border-r border-[#E2E8F0] flex flex-col justify-between'>
                <div className='overflow-y-auto'>
                    <div className='h-14 px-5 border-b border-[#E2E8F0] flex items-center gap-2.5'>
                        <Autom8Logo size={26} />
                        <div className='leading-tight'>
                            <div className='font-display font-bold text-base tracking-tight text-[#0F172A]'>Autom8</div>
                            <div className='text-[11px] text-[#64748B]'>Tender Compliance OS</div>
                        </div>
                    </div>

                    <nav aria-label='Primary Navigation' className='p-3 space-y-1'>
                        {navItems.map((item) => (
                            <button
                                key={item.key}
                                type='button'
                                onClick={() => onNavigate(item.target)}
                                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium transition-colors cursor-pointer ${
                                    item.active ? 'bg-[#0F172A] text-white' : 'text-[#475569] hover:bg-[#F1F5F9] hover:text-[#0F172A]'
                                }`}
                            >
                                {item.icon}
                                <span>{item.label}</span>
                            </button>
                        ))}
                    </nav>

                    {activeTenderId !== null && (
                        <div className='mx-3 mt-2 pt-3 border-t border-[#E2E8F0] pb-4'>
                            <p className='px-3 mb-2 text-[11px] font-semibold uppercase tracking-wider text-[#64748B]'>Active Bid Steps</p>
                            <div className='space-y-1'>
                                <button
                                    type='button'
                                    onClick={() => onNavigate({ view: 'briefing', tenderId: activeTenderId })}
                                    className={`w-full flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                                        route.view === 'briefing' ? 'bg-[#CCFBF1] text-[#0F766E]' : 'text-[#475569] hover:bg-[#F1F5F9]'
                                    }`}
                                >
                                    <ShieldAlert className='w-3.5 h-3.5' />
                                    <span>1. Briefing & Risk Register</span>
                                </button>
                                <button
                                    type='button'
                                    onClick={() => onNavigate({ view: 'review', tenderId: activeTenderId })}
                                    className={`w-full flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                                        route.view === 'review' ? 'bg-[#CCFBF1] text-[#0F766E]' : 'text-[#475569] hover:bg-[#F1F5F9]'
                                    }`}
                                >
                                    <ScanSearch className='w-3.5 h-3.5' />
                                    <span>2. HITL Returnables</span>
                                </button>
                                <button
                                    type='button'
                                    onClick={() => onNavigate({ view: 'proposal', tenderId: activeTenderId })}
                                    className={`w-full flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                                        route.view === 'proposal' ? 'bg-[#CCFBF1] text-[#0F766E]' : 'text-[#475569] hover:bg-[#F1F5F9]'
                                    }`}
                                >
                                    <FileText className='w-3.5 h-3.5' />
                                    <span>3. RAG Proposal Writer</span>
                                </button>
                                <button
                                    type='button'
                                    onClick={() => onNavigate({ view: 'pricing', tenderId: activeTenderId })}
                                    className={`w-full flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                                        route.view === 'pricing' ? 'bg-[#CCFBF1] text-[#0F766E]' : 'text-[#475569] hover:bg-[#F1F5F9]'
                                    }`}
                                >
                                    <Calculator className='w-3.5 h-3.5' />
                                    <span>4. Pricing & Bid/No-Bid</span>
                                </button>
                                <button
                                    type='button'
                                    onClick={() => onNavigate({ view: 'jv', tenderId: activeTenderId })}
                                    className={`w-full flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                                        route.view === 'jv' ? 'bg-[#CCFBF1] text-[#0F766E]' : 'text-[#475569] hover:bg-[#F1F5F9]'
                                    }`}
                                >
                                    <Users className='w-3.5 h-3.5' />
                                    <span>5. JV / Consortium</span>
                                </button>
                                <button
                                    type='button'
                                    onClick={() => onNavigate({ view: 'export', tenderId: activeTenderId })}
                                    className={`w-full flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                                        route.view === 'export' ? 'bg-[#CCFBF1] text-[#0F766E]' : 'text-[#475569] hover:bg-[#F1F5F9]'
                                    }`}
                                >
                                    <PackageCheck className='w-3.5 h-3.5' />
                                    <span>6. Export & Submission</span>
                                </button>
                                <button
                                    type='button'
                                    onClick={() => onNavigate({ view: 'safety-file', tenderId: activeTenderId })}
                                    className={`w-full flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                                        route.view === 'safety-file' ? 'bg-[#CCFBF1] text-[#0F766E]' : 'text-[#475569] hover:bg-[#F1F5F9]'
                                    }`}
                                >
                                    <HardHat className='w-3.5 h-3.5' />
                                    <span>7. OHS Safety File</span>
                                </button>
                            </div>
                        </div>
                    )}
                </div>

                <div className='p-4 border-t border-[#E2E8F0] space-y-3'>
                    <div className='text-xs'>
                        <div className='font-medium text-[#0F172A] truncate'>{user.name || user.email}</div>
                        <div className='text-[#64748B] truncate'>{user.email}</div>
                    </div>
                    <button
                        type='button'
                        onClick={onSignOut}
                        className='w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md border border-[#E2E8F0] text-xs font-medium text-[#475569] hover:bg-[#F1F5F9] hover:text-[#0F172A] cursor-pointer'
                    >
                        <LogOut className='w-3.5 h-3.5' />
                        <span>Sign out</span>
                    </button>
                    <p className='text-[10px] text-[#94A3B8] leading-snug'>
                        Autom8 Compliance OS · Human sign-off & explicit confirmation required before submission.
                    </p>
                </div>
            </aside>

            {/* Main Content Workspace */}
            <div className='flex-1 min-w-0 flex flex-col'>
                <header className='h-14 bg-white border-b border-[#E2E8F0] px-6 flex items-center justify-between gap-4 shrink-0 relative'>
                    <div className='min-w-0'>
                        <h1 className='font-display text-sm font-semibold text-[#0F172A] truncate'>{breadcrumbLabel}</h1>
                    </div>

                    <div className='flex items-center gap-2.5 shrink-0'>
                        {companySummary && (
                            <button
                                type='button'
                                onClick={() => setCompanyModalOpen(true)}
                                className='inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-[#F1F5F9] text-xs font-medium text-[#0F172A] cursor-pointer'
                                title='Switch active company or manage subscription tier'
                            >
                                <Building2 className='w-3.5 h-3.5 text-[#0F766E]' />
                                <span className='max-w-[140px] truncate'>
                                    {activeCompany?.companyName || `Company #${companySummary.activeCompanyId}`}
                                </span>
                                <span className='px-1.5 py-0.5 rounded bg-white border border-[#CBD5E1] text-[10px] font-semibold uppercase text-[#475569]'>
                                    {companySummary.subscriptionTier === 'premium'
                                        ? `Premium (${companySummary.currentCount})`
                                        : `${companySummary.subscriptionTier} ${companySummary.currentCount}/3`}
                                </span>
                            </button>
                        )}

                        <button
                            type='button'
                            aria-label='Compliance & Deadline Alerts'
                            onClick={() => setNotifOpen((prev) => !prev)}
                            className='relative inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] text-xs font-medium text-[#334155] cursor-pointer'
                        >
                            <Bell className='w-3.5 h-3.5' />
                            <span className='tabular-nums'>{unreadCount}</span>
                        </button>

                        {onOpenNewTender && (
                            <button
                                type='button'
                                onClick={onOpenNewTender}
                                className='inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-[#0F766E] hover:bg-[#0D9488] text-white text-xs font-medium transition-colors cursor-pointer'
                            >
                                <Plus className='w-3.5 h-3.5' />
                                <span>Ingest Tender</span>
                            </button>
                        )}
                    </div>

                    {notifOpen && (
                        <div className='absolute right-6 top-14 z-50 w-96 bg-white border border-[#E2E8F0] rounded-lg shadow-lg p-3'>
                            <div className='flex items-center justify-between pb-2 mb-2 border-b border-[#E2E8F0]'>
                                <span className='text-xs font-semibold text-[#0F172A]'>Compliance & Bid Alerts</span>
                                <button
                                    type='button'
                                    onClick={() => void markAllRead()}
                                    className='text-[11px] font-medium text-[#0F766E] hover:underline cursor-pointer'
                                >
                                    Mark all read
                                </button>
                            </div>
                            <div className='max-h-72 overflow-y-auto space-y-2'>
                                {notifications.length === 0 ? (
                                    <p className='text-xs text-[#64748B] py-4 text-center'>No alerts right now.</p>
                                ) : (
                                    notifications.slice(0, 10).map((n) => (
                                        <button
                                            key={n.id}
                                            type='button'
                                            onClick={() => void markRead(n.id, n.actionRoute)}
                                            className={`w-full text-left p-2.5 rounded-md border transition-colors cursor-pointer ${
                                                n.read
                                                    ? 'border-[#E2E8F0] bg-white opacity-75'
                                                    : 'border-[#CBD5E1] bg-[#F8FAFC] hover:bg-[#F1F5F9]'
                                            }`}
                                        >
                                            <div className='flex items-center justify-between gap-2 mb-0.5'>
                                                <span
                                                    className={`text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded ${
                                                        n.severity === 'critical'
                                                            ? 'bg-[#FEE2E2] text-[#B91C1C]'
                                                            : n.severity === 'warning'
                                                            ? 'bg-[#FEF3C7] text-[#B45309]'
                                                            : 'bg-[#E0F2FE] text-[#0369A1]'
                                                    }`}
                                                >
                                                    {n.severity}
                                                </span>
                                                <span className='text-[10px] text-[#94A3B8]'>{n.category}</span>
                                            </div>
                                            <div className='text-xs font-semibold text-[#0F172A]'>{n.title}</div>
                                            <div className='text-[11px] text-[#64748B] line-clamp-2 mt-0.5'>{n.message}</div>
                                        </button>
                                    ))
                                )}
                            </div>
                        </div>
                    )}
                </header>

                <main className='flex-1 min-h-0 overflow-auto'>{children}</main>
            </div>

            {companyModalOpen && companySummary && (
                <CompanyManagerModal summary={companySummary} onClose={() => setCompanyModalOpen(false)} onUpdated={handleCompanyUpdated} />
            )}
        </div>
    )
}

import { useCallback, useEffect, useState } from 'react'
import { AppShell, type ActiveRoute } from './components/AppShell'
import { AuthGate } from './components/AuthGate'
import { apiRequest } from './lib/api'
import { signOutUser, subscribeToAuth } from './lib/firebase'
import type { TenderListItem, UserSession } from './types'
import { AnalyticsView } from './views/AnalyticsView'
import { AuditLogView } from './views/AuditLogView'
import { AutomationStudioView } from './views/AutomationStudioView'
import { CommandOverviewView } from './views/CommandOverviewView'
import { DeadlinesView } from './views/DeadlinesView'
import { DiscoveryView } from './views/DiscoveryView'
import { ExportPackView } from './views/ExportPackView'
import { JvWorkspaceView } from './views/JvWorkspaceView'
import { PricingWorkspaceView } from './views/PricingWorkspaceView'
import { ProposalWorkspaceView } from './views/ProposalWorkspaceView'
import { ReviewWorkspaceView } from './views/ReviewWorkspaceView'
import { SafetyFilesView } from './views/SafetyFilesView'
import { TenderBriefingView } from './views/TenderBriefingView'
import { TendersView } from './views/TendersView'
import { VaultView } from './views/VaultView'

function parseLocationRoute(pathname: string): ActiveRoute {
    const clean = pathname.replace(/\/+$/, '') || '/'

    // Legacy Flowise / deep-link redirects -> /automation
    if (clean === '/agentflow' || clean === '/chatflows' || clean === '/canvas' || clean === '/workflows' || clean === '/automation') {
        if (clean !== '/automation') {
            window.history.replaceState(null, '', '/automation')
        }
        return { view: 'automation' }
    }

    if (clean === '/' || clean === '/overview') return { view: 'overview' }
    if (clean === '/discovery') return { view: 'discovery' }
    if (clean === '/tenders') return { view: 'tenders' }
    if (clean === '/vault') return { view: 'vault' }
    if (clean === '/safety-files') return { view: 'safety-files' }
    if (clean === '/deadlines') return { view: 'deadlines' }
    if (clean === '/analytics') return { view: 'analytics' }
    if (clean === '/audit') return { view: 'audit' }

    const reviewMatch = /^\/tenders\/(\d+)\/review$/.exec(clean)
    if (reviewMatch) return { view: 'review', tenderId: Number(reviewMatch[1]) }

    const proposalMatch = /^\/tenders\/(\d+)\/proposal$/.exec(clean)
    if (proposalMatch) return { view: 'proposal', tenderId: Number(proposalMatch[1]) }

    const pricingMatch = /^\/tenders\/(\d+)\/pricing$/.exec(clean)
    if (pricingMatch) return { view: 'pricing', tenderId: Number(pricingMatch[1]) }

    const jvMatch = /^\/tenders\/(\d+)\/jv$/.exec(clean)
    if (jvMatch) return { view: 'jv', tenderId: Number(jvMatch[1]) }

    const exportMatch = /^\/tenders\/(\d+)\/export$/.exec(clean)
    if (exportMatch) return { view: 'export', tenderId: Number(exportMatch[1]) }

    const safetyMatch = /^\/tenders\/(\d+)\/safety-file$/.exec(clean)
    if (safetyMatch) return { view: 'safety-file', tenderId: Number(safetyMatch[1]) }

    const briefingMatch = /^\/tenders\/(\d+)(?:\/briefing)?$/.exec(clean)
    if (briefingMatch) return { view: 'briefing', tenderId: Number(briefingMatch[1]) }

    return { view: 'overview' }
}

function routeToPath(route: ActiveRoute): string {
    switch (route.view) {
        case 'overview':
            return '/'
        case 'discovery':
            return '/discovery'
        case 'tenders':
            return '/tenders'
        case 'vault':
            return '/vault'
        case 'safety-files':
            return '/safety-files'
        case 'deadlines':
            return '/deadlines'
        case 'analytics':
            return '/analytics'
        case 'briefing':
            return `/tenders/${route.tenderId}/briefing`
        case 'review':
            return `/tenders/${route.tenderId}/review`
        case 'proposal':
            return `/tenders/${route.tenderId}/proposal`
        case 'pricing':
            return `/tenders/${route.tenderId}/pricing`
        case 'jv':
            return `/tenders/${route.tenderId}/jv`
        case 'export':
            return `/tenders/${route.tenderId}/export`
        case 'safety-file':
            return `/tenders/${route.tenderId}/safety-file`
        case 'automation':
            return '/automation'
        case 'audit':
            return '/audit'
    }
}

export function App() {
    const [authReady, setAuthReady] = useState(false)
    const [session, setSession] = useState<UserSession | null>(null)
    const [authError, setAuthError] = useState<string | null>(null)
    const [route, setRoute] = useState<ActiveRoute>(() => parseLocationRoute(window.location.pathname))
    const [tenders, setTenders] = useState<TenderListItem[]>([])
    const [tendersLoading, setTendersLoading] = useState(false)
    const [activeTenderTitle, setActiveTenderTitle] = useState<string | undefined>(undefined)
    const [uploadModalOpen, setUploadModalOpen] = useState(false)
    const [companyVersion, setCompanyVersion] = useState(0)

    const navigate = useCallback((next: ActiveRoute) => {
        setRoute(next)
        const targetPath = routeToPath(next)
        if (window.location.pathname !== targetPath) {
            window.history.pushState(null, '', targetPath)
        }
    }, [])

    useEffect(() => {
        const onPopState = () => {
            setRoute(parseLocationRoute(window.location.pathname))
        }
        window.addEventListener('popstate', onPopState)
        return () => window.removeEventListener('popstate', onPopState)
    }, [])

    const refreshTenders = useCallback(async () => {
        setTendersLoading(true)
        try {
            const list = await apiRequest<TenderListItem[]>('/api/autom8/tenders')
            setTenders(list)
        } catch {
            // handled per view
        } finally {
            setTendersLoading(false)
        }
    }, [])

    useEffect(() => {
        const unsubscribe = subscribeToAuth(async (firebaseUser) => {
            if (!firebaseUser) {
                setSession(null)
                setAuthReady(true)
                return
            }

            try {
                setAuthError(null)
                const me = await apiRequest<UserSession>('/api/autom8/me')
                setSession(me)
                await refreshTenders()
            } catch (error) {
                setAuthError(error instanceof Error ? error.message : 'Unable to establish Autom8 session.')
                setSession(null)
            } finally {
                setAuthReady(true)
            }
        })

        return () => unsubscribe()
    }, [refreshTenders])

    const handleOpenNewTender = useCallback(() => {
        if (route.view !== 'tenders') {
            navigate({ view: 'tenders' })
        }
        setUploadModalOpen(true)
    }, [route.view, navigate])

    const handleCompanyChanged = useCallback(() => {
        setCompanyVersion((v) => v + 1)
        void refreshTenders()
    }, [refreshTenders])

    const handleSignOut = async () => {
        await signOutUser()
        setSession(null)
        setTenders([])
    }

    if (!authReady) {
        return (
            <div className='min-h-screen bg-[#F8FAFC] flex items-center justify-center text-sm text-[#64748B]'>
                Initialising Autom8 Compliance OS...
            </div>
        )
    }

    if (!session) {
        return <AuthGate errorMessage={authError} />
    }

    const tenderTitleForShell =
        route.view === 'briefing' ||
        route.view === 'review' ||
        route.view === 'proposal' ||
        route.view === 'pricing' ||
        route.view === 'jv' ||
        route.view === 'export' ||
        route.view === 'safety-file'
            ? activeTenderTitle || tenders.find((t) => t.id === route.tenderId)?.title
            : undefined

    return (
        <AppShell
            user={session}
            route={route}
            activeTenderTitle={tenderTitleForShell}
            onNavigate={navigate}
            onOpenNewTender={handleOpenNewTender}
            onCompanyChanged={handleCompanyChanged}
            onSignOut={() => void handleSignOut()}
        >
            {route.view === 'overview' && (
                <CommandOverviewView key={`overview-${companyVersion}`} onNavigate={navigate} onOpenNewTender={handleOpenNewTender} />
            )}

            {route.view === 'discovery' && (
                <DiscoveryView key={`discovery-${companyVersion}`} onNavigate={navigate} onTenderImported={refreshTenders} />
            )}

            {route.view === 'tenders' && (
                <TendersView
                    key={`tenders-${companyVersion}`}
                    tenders={tenders}
                    loading={tendersLoading}
                    uploadModalOpen={uploadModalOpen}
                    onOpenUploadModal={() => setUploadModalOpen(true)}
                    onCloseUploadModal={() => setUploadModalOpen(false)}
                    onRefresh={refreshTenders}
                    onNavigate={navigate}
                />
            )}

            {route.view === 'vault' && <VaultView key={`vault-${companyVersion}`} />}

            {route.view === 'safety-files' && <SafetyFilesView key={`safety-${companyVersion}`} onNavigate={navigate} />}

            {route.view === 'deadlines' && <DeadlinesView key={`deadlines-${companyVersion}`} />}

            {route.view === 'analytics' && <AnalyticsView key={`analytics-${companyVersion}`} />}

            {route.view === 'briefing' && (
                <TenderBriefingView tenderId={route.tenderId} onNavigate={navigate} onTitleLoaded={setActiveTenderTitle} />
            )}

            {route.view === 'review' && (
                <ReviewWorkspaceView tenderId={route.tenderId} onNavigate={navigate} onTitleLoaded={setActiveTenderTitle} />
            )}

            {route.view === 'proposal' && (
                <ProposalWorkspaceView tenderId={route.tenderId} onNavigate={navigate} onTitleLoaded={setActiveTenderTitle} />
            )}

            {route.view === 'pricing' && (
                <PricingWorkspaceView tenderId={route.tenderId} onNavigate={navigate} onTitleLoaded={setActiveTenderTitle} />
            )}

            {route.view === 'jv' && (
                <JvWorkspaceView tenderId={route.tenderId} onNavigate={navigate} onTitleLoaded={setActiveTenderTitle} />
            )}

            {route.view === 'export' && (
                <ExportPackView tenderId={route.tenderId} onNavigate={navigate} onTitleLoaded={setActiveTenderTitle} />
            )}

            {route.view === 'safety-file' && (
                <SafetyFilesView
                    key={`safety-t-${route.tenderId}`}
                    tenderId={route.tenderId}
                    onNavigate={navigate}
                    onTitleLoaded={setActiveTenderTitle}
                />
            )}

            {route.view === 'automation' && <AutomationStudioView key={`automation-${companyVersion}`} tenders={tenders} />}

            {route.view === 'audit' && <AuditLogView />}
        </AppShell>
    )
}

export default App

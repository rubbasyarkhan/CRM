import { CheckCircle2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import type { AuthState, DashboardData, Owner, PipelineStage } from '../shared/types.ts'
import { api } from './api.ts'
import { AuthModal } from './components/AuthModal.tsx'
import { CommandPalette } from './components/CommandPalette.tsx'
import { CsvImportModal } from './components/CsvImportModal.tsx'
import { type CreateEntityKind, QuickCreateModal } from './components/QuickCreateModal.tsx'
import { type DrawerTarget, RecordDrawer } from './components/RecordDrawer.tsx'
import { type NavRoute, Sidebar } from './components/Sidebar.tsx'
import { TopBar } from './components/TopBar.tsx'
import { AutomationPage } from './pages/AutomationPage.tsx'
import { CompaniesPage } from './pages/CompaniesPage.tsx'
import { ContactsPage } from './pages/ContactsPage.tsx'
import { DashboardPage } from './pages/DashboardPage.tsx'
import { DealsPage } from './pages/DealsPage.tsx'
import { FormsPage } from './pages/FormsPage.tsx'
import { IntegrationsPage } from './pages/IntegrationsPage.tsx'
import { MailPage } from './pages/MailPage.tsx'
import { MarketingPage } from './pages/MarketingPage.tsx'
import { MeetingsPage } from './pages/MeetingsPage.tsx'
import { QuotesPage } from './pages/QuotesPage.tsx'
import { SequencesPage } from './pages/SequencesPage.tsx'
import { SettingsPage } from './pages/SettingsPage.tsx'
import { TasksPage } from './pages/TasksPage.tsx'
import { TicketsPage } from './pages/TicketsPage.tsx'
import { WebsiteFormPage } from './pages/WebsiteFormPage.tsx'

interface ToastItem {
  id: number
  message: string
}

function getStandaloneFormRoute(): 'landing_page' | 'contact_page' | null {
  if (typeof window === 'undefined') return null
  const normalized = window.location.pathname.replace(/\/+$/, '').toLowerCase()
  if (normalized === '/bookkeeping-offer') return 'landing_page'
  if (normalized === '/contact') return 'contact_page'
  return null
}

function CrmWorkspaceApp() {
  const [route, setRoute] = useState<NavRoute>('dashboard')
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [owners, setOwners] = useState<Owner[]>([])
  const [stages, setStages] = useState<PipelineStage[]>([])
  const [activeOwnerId, setActiveOwnerId] = useState(1)
  const [dashboard, setDashboard] = useState<DashboardData | null>(null)
  const [authState, setAuthState] = useState<AuthState | null>(null)
  const [authModalOpen, setAuthModalOpen] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)

  const [searchOpen, setSearchOpen] = useState(false)
  const [csvImportOpen, setCsvImportOpen] = useState(false)
  const [createModal, setCreateModal] = useState<{ open: boolean; kind: CreateEntityKind }>({
    open: false,
    kind: 'contact',
  })
  const [drawerTarget, setDrawerTarget] = useState<DrawerTarget | null>(null)
  const [toasts, setToasts] = useState<ToastItem[]>([])

  const pushToast = useCallback((message: string) => {
    const id = Date.now() + Math.random()
    setToasts((prev) => [...prev, { id, message }])
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id))
    }, 3400)
  }, [])

  const refreshGlobal = useCallback(async () => {
    const auth = await api.getAuthMe()
    setAuthState(auth)
    if (auth.user) {
      setActiveOwnerId(auth.user.id)
    }
    if (auth.enforceAuth && !auth.authenticated) {
      setAuthModalOpen(true)
      return
    }
    const [ownersData, stagesData, dashData] = await Promise.all([
      api.getOwners(),
      api.getPipelineStages(),
      api.getDashboard(),
    ])
    setOwners(ownersData)
    setStages(stagesData)
    setDashboard(dashData)
  }, [])

  useEffect(() => {
    refreshGlobal().catch(() => undefined)
  }, [refreshGlobal, refreshKey])

  // Global Cmd+K / Ctrl+K shortcut
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setSearchOpen((prev) => !prev)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  function triggerDataRefresh(message?: string) {
    setRefreshKey((k) => k + 1)
    if (message) pushToast(message)
  }

  function openCreate(kind: CreateEntityKind) {
    setCreateModal({ open: true, kind })
  }

  const mustSignIn = Boolean(authState?.enforceAuth && !authState?.authenticated)

  return (
    <div className="app-shell">
      <Sidebar
        activeRoute={route}
        onNavigate={setRoute}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        badges={
          dashboard
            ? {
                openDeals: dashboard.kpis.openDealsCount,
                upcomingMeetings: dashboard.kpis.upcomingMeetingsCount,
                unreadEmails: dashboard.kpis.unreadEmailsCount,
                openTickets: dashboard.kpis.openTicketsCount,
                overdueTasks: dashboard.kpis.overdueTasksCount,
              }
            : undefined
        }
      />

      <div className="main-column">
        <TopBar
          owners={owners}
          activeOwnerId={activeOwnerId}
          authState={authState}
          onSelectOwner={setActiveOwnerId}
          onOpenSearch={() => setSearchOpen(true)}
          onQuickCreate={openCreate}
          onOpenAuth={() => setAuthModalOpen(true)}
        />

        <main className="workspace-content">
          {route === 'dashboard' && (
            <DashboardPage
              data={dashboard}
              onNavigate={setRoute}
              onOpenRecord={setDrawerTarget}
              onRefresh={() => triggerDataRefresh()}
              onToast={pushToast}
            />
          )}

          {route === 'contacts' && (
            <ContactsPage
              refreshKey={refreshKey}
              onOpenRecord={setDrawerTarget}
              onCreateContact={() => openCreate('contact')}
              onImportCsv={() => setCsvImportOpen(true)}
            />
          )}

          {route === 'companies' && (
            <CompaniesPage
              refreshKey={refreshKey}
              onOpenRecord={setDrawerTarget}
              onCreateCompany={() => openCreate('company')}
            />
          )}

          {route === 'forms' && (
            <FormsPage
              refreshKey={refreshKey}
              onChanged={(msg) => triggerDataRefresh(msg || undefined)}
            />
          )}

          {route === 'sequences' && (
            <SequencesPage
              refreshKey={refreshKey}
              onOpenRecord={setDrawerTarget}
              onChanged={(msg) => triggerDataRefresh(msg || undefined)}
            />
          )}

          {route === 'meetings' && (
            <MeetingsPage
              authState={authState}
              activeOwnerId={activeOwnerId}
              refreshKey={refreshKey}
              onOpenRecord={setDrawerTarget}
              onChanged={(msg) => triggerDataRefresh(msg || undefined)}
            />
          )}

          {route === 'mail' && (
            <MailPage
              authState={authState}
              activeOwnerId={activeOwnerId}
              refreshKey={refreshKey}
              onOpenRecord={setDrawerTarget}
              onChanged={(msg) => triggerDataRefresh(msg || undefined)}
            />
          )}

          {route === 'deals' && (
            <DealsPage
              stages={stages}
              refreshKey={refreshKey}
              onOpenRecord={setDrawerTarget}
              onCreateDeal={() => openCreate('deal')}
              onChanged={(msg) => triggerDataRefresh(msg)}
            />
          )}

          {route === 'quotes' && (
            <QuotesPage
              refreshKey={refreshKey}
              onOpenRecord={setDrawerTarget}
              onChanged={(msg) => triggerDataRefresh(msg || undefined)}
            />
          )}

          {route === 'tickets' && (
            <TicketsPage
              refreshKey={refreshKey}
              onOpenRecord={setDrawerTarget}
              onCreateTicket={() => openCreate('ticket')}
              onChanged={(msg) => triggerDataRefresh(msg)}
            />
          )}

          {route === 'tasks' && (
            <TasksPage
              refreshKey={refreshKey}
              onOpenRecord={setDrawerTarget}
              onCreateTask={() => openCreate('task')}
              onChanged={(msg) => triggerDataRefresh(msg)}
            />
          )}

          {route === 'marketing' && (
            <MarketingPage
              refreshKey={refreshKey}
              onCreateCampaign={() => openCreate('campaign')}
              onChanged={(msg) => triggerDataRefresh(msg)}
            />
          )}

          {route === 'automation' && (
            <AutomationPage
              refreshKey={refreshKey}
              onCreateWorkflow={() => openCreate('workflow')}
              onChanged={(msg) => triggerDataRefresh(msg)}
            />
          )}

          {route === 'integrations' && (
            <IntegrationsPage
              authState={authState}
              refreshKey={refreshKey}
              onChanged={(msg) => triggerDataRefresh(msg)}
            />
          )}

          {route === 'settings' && (
            <SettingsPage
              owners={owners}
              stages={stages}
              authState={authState}
              refreshKey={refreshKey}
              onOpenAuth={() => setAuthModalOpen(true)}
              onChanged={(msg) => triggerDataRefresh(msg)}
            />
          )}
        </main>
      </div>

      <CommandPalette
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        onSelectRecord={setDrawerTarget}
        onJumpToTasks={() => setRoute('tasks')}
      />

      <QuickCreateModal
        open={createModal.open}
        initialKind={createModal.kind}
        owners={owners}
        stages={stages}
        activeOwnerId={activeOwnerId}
        onClose={() => setCreateModal((prev) => ({ ...prev, open: false }))}
        onCreated={(msg) => triggerDataRefresh(msg)}
      />

      <RecordDrawer
        target={drawerTarget}
        owners={owners}
        stages={stages}
        activeOwnerId={activeOwnerId}
        onClose={() => setDrawerTarget(null)}
        onSelectRecord={setDrawerTarget}
        onChanged={(msg) => triggerDataRefresh(msg)}
      />

      <AuthModal
        open={authModalOpen || mustSignIn}
        locked={mustSignIn}
        onClose={() => setAuthModalOpen(false)}
        onSuccess={(msg) => triggerDataRefresh(msg)}
      />

      <CsvImportModal
        open={csvImportOpen}
        activeOwnerId={activeOwnerId}
        onClose={() => setCsvImportOpen(false)}
        onImported={(msg) => triggerDataRefresh(msg)}
      />

      <div className="toast-stack" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className="toast">
            <CheckCircle2 size={15} color="#34d399" />
            <span>{t.message}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

export function App() {
  const standaloneForm = getStandaloneFormRoute()
  if (standaloneForm) {
    return <WebsiteFormPage formType={standaloneForm} />
  }
  return <CrmWorkspaceApp />
}

export default App

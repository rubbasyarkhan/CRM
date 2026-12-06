import {
  Building2,
  Calendar,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  FileInput,
  FileText,
  Inbox,
  Kanban,
  LayoutDashboard,
  LifeBuoy,
  Mail,
  Plug,
  Repeat,
  Settings,
  Sparkles,
  Users,
  Workflow,
} from 'lucide-react'

export type NavRoute =
  | 'dashboard'
  | 'contacts'
  | 'companies'
  | 'forms'
  | 'sequences'
  | 'meetings'
  | 'mail'
  | 'deals'
  | 'quotes'
  | 'tickets'
  | 'tasks'
  | 'marketing'
  | 'automation'
  | 'integrations'
  | 'settings'

interface SidebarProps {
  activeRoute: NavRoute
  onNavigate: (route: NavRoute) => void
  collapsed: boolean
  onToggleCollapse: () => void
  badges?: {
    openDeals?: number
    upcomingMeetings?: number
    unreadEmails?: number
    openTickets?: number
    overdueTasks?: number
  }
}

export function Sidebar({
  activeRoute,
  onNavigate,
  collapsed,
  onToggleCollapse,
  badges,
}: SidebarProps) {
  return (
    <aside className={`sidebar ${collapsed ? 'collapsed' : ''}`} aria-label="Primary navigation">
      <div className="sidebar-brand">
        <div className="brand-mark">
          <div className="brand-icon" aria-hidden="true">
            <Sparkles size={17} />
          </div>
          {!collapsed && (
            <div className="brand-name">
              Pulse<span>CRM</span>
            </div>
          )}
        </div>
        <button
          id="btn-toggle-sidebar"
          className="rail-toggle-btn"
          onClick={onToggleCollapse}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {collapsed ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
        </button>
      </div>

      <nav className="sidebar-nav">
        <div>
          {!collapsed && <div className="nav-section-label">Overview</div>}
          <div className="nav-list">
            <button
              id="nav-dashboard"
              className={`nav-item ${activeRoute === 'dashboard' ? 'active' : ''}`}
              onClick={() => onNavigate('dashboard')}
              title="Dashboard & Reports"
            >
              <LayoutDashboard size={18} />
              {!collapsed && <span>Dashboard</span>}
            </button>
          </div>
        </div>

        <div>
          {!collapsed && <div className="nav-section-label">Lead Gen & Outreach</div>}
          <div className="nav-list">
            <button
              id="nav-contacts"
              className={`nav-item ${activeRoute === 'contacts' ? 'active' : ''}`}
              onClick={() => onNavigate('contacts')}
              title="Contacts & Lead Scores"
            >
              <Users size={18} />
              {!collapsed && <span>Contacts</span>}
            </button>
            <button
              id="nav-companies"
              className={`nav-item ${activeRoute === 'companies' ? 'active' : ''}`}
              onClick={() => onNavigate('companies')}
              title="Companies"
            >
              <Building2 size={18} />
              {!collapsed && <span>Companies</span>}
            </button>
            <button
              id="nav-forms"
              className={`nav-item ${activeRoute === 'forms' ? 'active' : ''}`}
              onClick={() => onNavigate('forms')}
              title="Lead Capture Forms"
            >
              <FileInput size={18} />
              {!collapsed && <span>Lead Forms</span>}
            </button>
            <button
              id="nav-sequences"
              className={`nav-item ${activeRoute === 'sequences' ? 'active' : ''}`}
              onClick={() => onNavigate('sequences')}
              title="Sales Sequences"
            >
              <Repeat size={18} />
              {!collapsed && <span>Sequences</span>}
            </button>
            <button
              id="nav-meetings"
              className={`nav-item ${activeRoute === 'meetings' ? 'active' : ''}`}
              onClick={() => onNavigate('meetings')}
              title="Meetings & Calendly"
            >
              <Calendar size={18} />
              {!collapsed && (
                <>
                  <span>Meetings</span>
                  {badges?.upcomingMeetings ? (
                    <span className="nav-badge">{badges.upcomingMeetings}</span>
                  ) : null}
                </>
              )}
            </button>
            <button
              id="nav-mail"
              className={`nav-item ${activeRoute === 'mail' ? 'active' : ''}`}
              onClick={() => onNavigate('mail')}
              title="Mail Inbox"
            >
              <Inbox size={18} />
              {!collapsed && (
                <>
                  <span>Mail Inbox</span>
                  {badges?.unreadEmails ? (
                    <span
                      className="nav-badge"
                      style={{ background: 'rgba(0, 145, 174, 0.35)', color: '#aef0ff' }}
                    >
                      {badges.unreadEmails}
                    </span>
                  ) : null}
                </>
              )}
            </button>
          </div>
        </div>

        <div>
          {!collapsed && <div className="nav-section-label">Revenue & Service</div>}
          <div className="nav-list">
            <button
              id="nav-deals"
              className={`nav-item ${activeRoute === 'deals' ? 'active' : ''}`}
              onClick={() => onNavigate('deals')}
              title="Deals Pipeline"
            >
              <Kanban size={18} />
              {!collapsed && (
                <>
                  <span>Deals</span>
                  {badges?.openDeals ? <span className="nav-badge">{badges.openDeals}</span> : null}
                </>
              )}
            </button>
            <button
              id="nav-quotes"
              className={`nav-item ${activeRoute === 'quotes' ? 'active' : ''}`}
              onClick={() => onNavigate('quotes')}
              title="Quotes & Products"
            >
              <FileText size={18} />
              {!collapsed && <span>Quotes</span>}
            </button>
            <button
              id="nav-tickets"
              className={`nav-item ${activeRoute === 'tickets' ? 'active' : ''}`}
              onClick={() => onNavigate('tickets')}
              title="Service Tickets"
            >
              <LifeBuoy size={18} />
              {!collapsed && (
                <>
                  <span>Tickets</span>
                  {badges?.openTickets ? (
                    <span className="nav-badge">{badges.openTickets}</span>
                  ) : null}
                </>
              )}
            </button>
            <button
              id="nav-tasks"
              className={`nav-item ${activeRoute === 'tasks' ? 'active' : ''}`}
              onClick={() => onNavigate('tasks')}
              title="Tasks"
            >
              <CheckSquare size={18} />
              {!collapsed && (
                <>
                  <span>Tasks</span>
                  {badges?.overdueTasks ? (
                    <span
                      className="nav-badge"
                      style={{ background: 'rgba(255, 92, 53, 0.28)', color: '#ffb3a1' }}
                    >
                      {badges.overdueTasks}
                    </span>
                  ) : null}
                </>
              )}
            </button>
          </div>
        </div>

        <div>
          {!collapsed && <div className="nav-section-label">Marketing & Ops</div>}
          <div className="nav-list">
            <button
              id="nav-marketing"
              className={`nav-item ${activeRoute === 'marketing' ? 'active' : ''}`}
              onClick={() => onNavigate('marketing')}
              title="Email Campaigns"
            >
              <Mail size={18} />
              {!collapsed && <span>Campaigns</span>}
            </button>
            <button
              id="nav-automation"
              className={`nav-item ${activeRoute === 'automation' ? 'active' : ''}`}
              onClick={() => onNavigate('automation')}
              title="Workflow Automation"
            >
              <Workflow size={18} />
              {!collapsed && <span>Workflows</span>}
            </button>
            <button
              id="nav-integrations"
              className={`nav-item ${activeRoute === 'integrations' ? 'active' : ''}`}
              onClick={() => onNavigate('integrations')}
              title="Integrations & Webhooks"
            >
              <Plug size={18} />
              {!collapsed && <span>Integrations</span>}
            </button>
          </div>
        </div>
      </nav>

      <div className="sidebar-footer">
        <button
          id="nav-settings"
          className={`nav-item ${activeRoute === 'settings' ? 'active' : ''}`}
          onClick={() => onNavigate('settings')}
          title="Workspace Settings"
        >
          <Settings size={18} />
          {!collapsed && <span>Settings</span>}
        </button>
      </div>
    </aside>
  )
}

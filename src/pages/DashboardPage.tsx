import {
  Activity,
  ArrowUpRight,
  Building2,
  Calendar,
  CheckCircle2,
  DollarSign,
  LifeBuoy,
  Sparkles,
  Target,
  TrendingUp,
  Users,
  X,
} from 'lucide-react'
import { useState } from 'react'
import type { DashboardData } from '../../shared/types.ts'
import { api } from '../api.ts'
import type { DrawerTarget } from '../components/RecordDrawer.tsx'
import type { NavRoute } from '../components/Sidebar.tsx'
import {
  formatCompactCurrency,
  formatCurrency,
  formatRelativeTime,
  lifecycleBadgeClass,
  lifecycleLabel,
  priorityBadgeClass,
} from '../utils.ts'

interface DashboardPageProps {
  data: DashboardData | null
  onNavigate: (route: NavRoute) => void
  onOpenRecord: (target: DrawerTarget) => void
  onRefresh: () => void
  onToast: (msg: string) => void
}

export function DashboardPage({
  data,
  onNavigate,
  onOpenRecord,
  onRefresh,
  onToast,
}: DashboardPageProps) {
  const [showQuickStart, setShowQuickStart] = useState(true)

  if (!data) {
    return <div className="empty-state">Loading live revenue analytics...</div>
  }

  const { kpis, funnel, monthlyRevenue, recentActivities, upcomingTasks, upcomingMeetings = [] } =
    data
  const maxFunnelAmount = Math.max(1, ...funnel.map((f) => f.amount))
  const maxMonthly = Math.max(
    1,
    ...monthlyRevenue.map((m) => Math.max(m.won, m.pipeline))
  )

  async function toggleTask(id: number, completed: number) {
    await api.updateTask(id, { completed: completed ? 0 : 1 })
    onToast(completed ? 'Task reopened' : 'Task marked complete')
    onRefresh()
  }

  return (
    <div>
      <div className="page-header">
        <div className="page-title-group">
          <h1>Revenue & Lead-Gen Dashboard</h1>
          <p className="page-subtitle">
            Real-time Sales Pipeline, Scheduled Calendly Meetings, Client Status, and Mail Pulse
          </p>
        </div>
        <div className="page-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => onNavigate('meetings')}
          >
            <Calendar size={15} />
            <span>Meetings ({kpis.upcomingMeetingsCount ?? 0})</span>
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => onNavigate('deals')}
          >
            <span>Open Deal Pipeline</span>
            <ArrowUpRight size={15} />
          </button>
        </div>
      </div>

      {/* BEGINNER-FRIENDLY 5-STEP QUICK-START GUIDE */}
      {showQuickStart && (
        <div
          className="card"
          style={{
            marginBottom: 18,
            background: 'linear-gradient(90deg, #ffffff 0%, #f5fbfd 100%)',
          }}
        >
          <div
            style={{
              padding: '12px 18px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Sparkles size={16} color="var(--brand)" />
              <strong style={{ fontSize: 13.5 }}>Quick-Start Workflow:</strong>
              <span className="sub-text" style={{ marginTop: 0 }}>
                Jump straight to any stage of your lead-to-revenue engine
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => onNavigate('forms')}
              >
                1. Lead Forms
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => onNavigate('contacts')}
              >
                2. Import & Score Leads
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => onNavigate('sequences')}
              >
                3. Outbound Sequences
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => onNavigate('meetings')}
              >
                4. Calendly Meetings
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => onNavigate('quotes')}
              >
                5. Quotes & Close Deal
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                onClick={() => setShowQuickStart(false)}
                aria-label="Dismiss quick start"
                title="Dismiss quick start"
              >
                <X size={15} />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* KPI ROW */}
      <section className="kpi-grid" aria-label="Key Performance Indicators">
        <div className="kpi-card">
          <div className="kpi-top">
            <span>Open Pipeline</span>
            <div className="kpi-icon" style={{ background: 'var(--teal-soft)', color: 'var(--teal)' }}>
              <DollarSign size={17} />
            </div>
          </div>
          <div className="kpi-value tabular">{formatCurrency(kpis.openPipelineValue)}</div>
          <div className="kpi-meta">{kpis.openDealsCount} active opportunities</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-top">
            <span>Weighted Forecast</span>
            <div className="kpi-icon" style={{ background: 'var(--brand-soft)', color: 'var(--brand)' }}>
              <Target size={17} />
            </div>
          </div>
          <div className="kpi-value tabular">{formatCurrency(kpis.weightedForecast)}</div>
          <div className="kpi-meta">Probability-adjusted open pipeline</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-top">
            <span>Closed Won Revenue</span>
            <div className="kpi-icon" style={{ background: 'var(--emerald-soft)', color: 'var(--emerald)' }}>
              <TrendingUp size={17} />
            </div>
          </div>
          <div className="kpi-value tabular">{formatCurrency(kpis.closedWonRevenue)}</div>
          <div className="kpi-meta">{kpis.winRate}% overall win rate</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-top">
            <span>Clients & Accounts</span>
            <div className="kpi-icon" style={{ background: 'var(--indigo-soft)', color: 'var(--indigo)' }}>
              <Users size={17} />
            </div>
          </div>
          <div className="kpi-value tabular">{kpis.totalContacts}</div>
          <div className="kpi-meta">
            <Building2 size={12} style={{ verticalAlign: -2, marginRight: 4 }} />
            {kpis.totalCompanies} active B2B companies
          </div>
        </div>

        <div className="kpi-card">
          <div className="kpi-top">
            <span>Meetings & Inbox</span>
            <div className="kpi-icon" style={{ background: 'var(--amber-soft)', color: 'var(--amber)' }}>
              <LifeBuoy size={17} />
            </div>
          </div>
          <div className="kpi-value tabular">{kpis.upcomingMeetingsCount ?? 0}</div>
          <div className="kpi-meta">
            {kpis.unreadEmailsCount ?? 0} unread email{(kpis.unreadEmailsCount ?? 0) === 1 ? '' : 's'} ·{' '}
            {kpis.openTicketsCount} open tickets
          </div>
        </div>
      </section>

      {/* UPCOMING CALENDLY MEETINGS STRIP */}
      {upcomingMeetings.length > 0 && (
        <div className="card" style={{ marginBottom: 18 }}>
          <div className="card-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Calendar size={16} color="var(--teal)" />
              <h2>Upcoming Scheduled Meetings (Calendly)</h2>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => onNavigate('meetings')}
            >
              Manage All Meetings
            </button>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Meeting</th>
                  <th>Client & Company</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {upcomingMeetings.map((m) => (
                  <tr
                    key={m.id}
                    onClick={() =>
                      m.contact_id
                        ? onOpenRecord({ type: 'contact', id: m.contact_id })
                        : onNavigate('meetings')
                    }
                  >
                    <td className="tabular" style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
                      {new Date(m.start_time).toLocaleString('en-US', {
                        month: 'short',
                        day: 'numeric',
                        hour: 'numeric',
                        minute: '2-digit',
                      })}
                    </td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{m.title}</div>
                      <div className="sub-text">{m.event_type}</div>
                    </td>
                    <td>
                      <div className="record-link">{m.contact_name || m.invitee_name}</div>
                      <div className="sub-text">{m.company_name || m.invitee_email}</div>
                    </td>
                    <td>
                      {m.contact_lifecycle ? (
                        <span className={`badge ${lifecycleBadgeClass(m.contact_lifecycle)}`}>
                          {lifecycleLabel(m.contact_lifecycle)}
                        </span>
                      ) : (
                        <span className="badge badge-teal">Scheduled</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* CHARTS ROW */}
      <div className="dashboard-grid">
        <div className="card">
          <div className="card-header">
            <div>
              <h2>Sales Pipeline Funnel</h2>
              <div className="sub-text">Deal volume & weighted forecast by stage</div>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => onNavigate('deals')}
            >
              View Board
            </button>
          </div>
          <div className="card-body">
            {funnel.map((stage) => {
              const pct = Math.max(8, Math.round((stage.amount / maxFunnelAmount) * 100))
              return (
                <div key={stage.key} className="funnel-row">
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>{stage.label}</div>
                    <div className="sub-text">
                      {stage.count} deal{stage.count === 1 ? '' : 's'} · {stage.probability}% prob
                    </div>
                  </div>
                  <div className="funnel-bar-track">
                    <div
                      className="funnel-bar-fill tabular"
                      style={{
                        width: `${stage.amount > 0 ? pct : 0}%`,
                        background: stage.color,
                        minWidth: stage.amount > 0 ? 10 : 0,
                        paddingLeft: pct >= 26 ? 10 : 0,
                      }}
                    >
                      {pct >= 26 ? formatCompactCurrency(stage.amount) : ''}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div className="tabular" style={{ fontWeight: 700, fontSize: 13 }}>
                      {formatCurrency(stage.amount)}
                    </div>
                    <div className="sub-text tabular">
                      Wtd {formatCompactCurrency(stage.weightedAmount)}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div>
              <h2>Revenue vs. Pipeline Trend</h2>
              <div className="sub-text">6-month closed-won and scheduled close dates</div>
            </div>
            <div style={{ display: 'flex', gap: 12, fontSize: 12, color: 'var(--text-secondary)' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <span style={{ width: 9, height: 9, borderRadius: 3, background: 'var(--emerald)' }} />
                Closed Won
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <span style={{ width: 9, height: 9, borderRadius: 3, background: 'var(--teal)' }} />
                Open Pipeline
              </span>
            </div>
          </div>
          <div className="card-body">
            <div className="chart-bars">
              {monthlyRevenue.map((m) => (
                <div key={m.month} className="chart-col">
                  <div className="chart-bar-pair">
                    <div
                      className="chart-bar won"
                      style={{ height: `${Math.max(4, Math.round((m.won / maxMonthly) * 140))}px` }}
                      title={`${m.month} Closed Won: ${formatCurrency(m.won)}`}
                    />
                    <div
                      className="chart-bar pipeline"
                      style={{
                        height: `${Math.max(4, Math.round((m.pipeline / maxMonthly) * 140))}px`,
                      }}
                      title={`${m.month} Open Pipeline: ${formatCurrency(m.pipeline)}`}
                    />
                  </div>
                  <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)' }}>
                    {m.month}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* BOTTOM ROW: ACTIVITIES & UPCOMING TASKS */}
      <div className="dashboard-grid">
        <div className="card">
          <div className="card-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Activity size={16} color="var(--brand)" />
              <h2>Recent CRM Activity</h2>
            </div>
          </div>
          <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {recentActivities.slice(0, 7).map((act) => (
              <div
                key={act.id}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  gap: 12,
                  paddingBottom: 10,
                  borderBottom: '1px solid #f0f4f8',
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 13.5 }}>{act.subject}</div>
                  {act.body && (
                    <div
                      className="sub-text"
                      style={{
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        maxWidth: 460,
                      }}
                    >
                      {act.body}
                    </div>
                  )}
                  <div className="sub-text" style={{ marginTop: 3 }}>
                    {act.owner_name ?? 'System'}
                    {act.company_name ? ` · ${act.company_name}` : ''}
                    {act.contact_name ? ` · ${act.contact_name}` : ''}
                  </div>
                </div>
                <span className="timeline-item-time">{formatRelativeTime(act.created_at)}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <CheckCircle2 size={16} color="var(--emerald)" />
              <h2>Upcoming Tasks</h2>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => onNavigate('tasks')}
            >
              All Tasks
            </button>
          </div>
          <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {upcomingTasks.length === 0 ? (
              <div className="empty-state" style={{ padding: 20 }}>
                All caught up! No pending tasks.
              </div>
            ) : (
              upcomingTasks.map((tk) => (
                <div
                  key={tk.id}
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 10,
                    paddingBottom: 10,
                    borderBottom: '1px solid #f0f4f8',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={Boolean(tk.completed)}
                    onChange={() => toggleTask(tk.id, tk.completed)}
                    style={{ marginTop: 3, width: 16, height: 16, accentColor: 'var(--emerald)' }}
                  />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 13.5 }}>{tk.title}</div>
                    <div className="sub-text">
                      Due {tk.due_date}
                      {tk.contact_name ? ` · ${tk.contact_name}` : ''}
                      {tk.deal_title ? ` · ${tk.deal_title}` : ''}
                    </div>
                  </div>
                  <span className={`badge ${priorityBadgeClass(tk.priority)}`}>{tk.priority}</span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  )
}


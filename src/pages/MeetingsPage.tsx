import {
  Calendar,
  CalendarCheck,
  CalendarX,
  Check,
  Copy,
  ExternalLink,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Video,
  X,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import type { AuthState, Meeting, MeetingStatus } from '../../shared/types.ts'
import { api } from '../api.ts'
import type { DrawerTarget } from '../components/RecordDrawer.tsx'
import { lifecycleBadgeClass, lifecycleLabel } from '../utils.ts'

interface MeetingsPageProps {
  authState: AuthState | null
  activeOwnerId: number
  refreshKey: number
  onOpenRecord: (target: DrawerTarget) => void
  onChanged: (msg: string) => void
}

function formatDateTime(iso: string): string {
  const dt = new Date(iso)
  return dt.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

export function MeetingsPage({
  authState,
  activeOwnerId,
  refreshKey,
  onOpenRecord,
  onChanged,
}: MeetingsPageProps) {
  const [tab, setTab] = useState<'upcoming' | 'all' | 'completed' | 'setup'>('upcoming')
  const [meetings, setMeetings] = useState<Meeting[]>([])
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)

  // Schedule modal state
  const [modalOpen, setModalOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [eventType, setEventType] = useState('Discovery Call (30m)')
  const [inviteeName, setInviteeName] = useState('')
  const [inviteeEmail, setInviteeEmail] = useState('')
  const [companyName, setCompanyName] = useState('')
  const [startTime, setStartTime] = useState(() => {
    const dt = new Date(Date.now() + 24 * 3600 * 1000)
    return dt.toISOString().slice(0, 16)
  })
  const [meetingUrl, setMeetingUrl] = useState('https://meet.google.com/')
  const [notes, setNotes] = useState('')
  const [saving, setSaving] = useState(false)

  // Calendly Setup & Simulator state
  const [calendlyToken, setCalendlyToken] = useState('')
  const [syncingLive, setSyncingLive] = useState(false)
  const [syncError, setSyncError] = useState<string | null>(null)
  const [simName, setSimName] = useState('Jordan Patel')
  const [simEmail, setSimEmail] = useState('jordan.patel@vertexgrowth.io')
  const [simCompany, setSimCompany] = useState('Vertex Growth Partners')
  const [simEventType, setSimEventType] = useState('Lead Gen Discovery Call (30m)')
  const [simulating, setSimulating] = useState(false)
  const [copied, setCopied] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const rows = await api.getMeetings({ status: 'all', search })
        if (active) setMeetings(rows)
      } catch (err) {
        console.error('Failed to load meetings:', err)
      } finally {
        if (active) setLoading(false)
      }
    })()
    return () => {
      active = false
    }
  }, [search, refreshKey])

  const visibleMeetings = meetings.filter((m) => {
    if (tab === 'upcoming') return m.status === 'scheduled'
    if (tab === 'completed') return m.status === 'completed'
    return true
  })

  async function handleStatusChange(m: Meeting, nextStatus: MeetingStatus) {
    setMeetings((prev) => prev.map((x) => (x.id === m.id ? { ...x, status: nextStatus } : x)))
    await api.updateMeeting(m.id, { status: nextStatus })
    onChanged(`Meeting marked ${nextStatus.replace('_', ' ')} & logged to client timeline`)
  }

  async function handleDelete(id: number) {
    await api.deleteMeeting(id)
    setMeetings((prev) => prev.filter((x) => x.id !== id))
    onChanged('Meeting removed')
  }

  async function handleCreateMeeting(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    try {
      await api.createMeeting({
        title,
        event_type: eventType,
        invitee_name: inviteeName,
        invitee_email: inviteeEmail,
        company_name: companyName,
        start_time: new Date(startTime).toISOString(),
        meeting_url: meetingUrl,
        notes,
        owner_id: activeOwnerId || 1,
      })
      setTitle('')
      setInviteeName('')
      setInviteeEmail('')
      setCompanyName('')
      setNotes('')
      setModalOpen(false)
      onChanged('Meeting scheduled and linked to client profile')
    } finally {
      setSaving(false)
    }
  }

  async function handleSaveAndSyncCalendly(e: React.FormEvent) {
    e.preventDefault()
    setSyncingLive(true)
    setSyncError(null)
    try {
      if (calendlyToken.trim()) {
        await api.connectIntegration('calendly', { api_key: calendlyToken.trim() })
      }
      const res = await api.syncCalendly(calendlyToken.trim() || undefined)
      setCalendlyToken('')
      onChanged(res.message)
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Calendly sync failed')
    } finally {
      setSyncingLive(false)
    }
  }

  async function handleSimulateCalendly(e: React.FormEvent) {
    e.preventDefault()
    setSimulating(true)
    try {
      const res = await api.simulateCalendlyBooking({
        name: simName,
        email: simEmail,
        company: simCompany,
        event_type: simEventType,
      })
      setTab('upcoming')
      onChanged(
        `Calendly booking synced: ${res.meeting.invitee_name} (${res.contactCreated ? 'New SQL Contact + Company + Deal created' : 'Existing client updated'})`
      )
    } finally {
      setSimulating(false)
    }
  }

  function copyValue(key: string, value: string) {
    navigator.clipboard?.writeText(value).catch(() => undefined)
    setCopied(key)
    setTimeout(() => setCopied(null), 1800)
  }

  const scheduledCount = meetings.filter((m) => m.status === 'scheduled').length
  const completedCount = meetings.filter((m) => m.status === 'completed').length
  const missedCount = meetings.filter(
    (m) => m.status === 'no_show' || m.status === 'canceled'
  ).length
  const calendlyCount = meetings.filter((m) => m.source === 'calendly').length

  const token = authState?.inboundWebhookToken || 'inb_demo_token'
  const calendlyWebhookCurl = `curl -X POST http://localhost:4000/api/webhooks/calendly \\
  -H "Content-Type: application/json" \\
  -H "X-Webhook-Token: ${token}" \\
  -d '{"event":"invitee.created","payload":{"name":"Jordan Patel","email":"jordan@vertexgrowth.io","company":"Vertex Growth","scheduled_event":{"name":"Discovery Call (30m)","start_time":"2026-12-08T18:00:00Z","location":{"join_url":"https://zoom.us/j/123456"}}}}'`

  return (
    <div>
      <div className="page-header">
        <div className="page-title-group">
          <h1>Meetings & Calendly Sync</h1>
          <p className="page-subtitle">
            Scheduled lead calls, client status, and live Calendly auto-population into Contacts & Deals
          </p>
        </div>
        <div className="page-actions">
          <button
            id="btn-calendly-setup"
            type="button"
            className="btn btn-secondary"
            onClick={() => setTab('setup')}
          >
            <RefreshCw size={15} />
            <span>Calendly Sync & Test</span>
          </button>
          <button
            id="btn-schedule-meeting"
            type="button"
            className="btn btn-primary"
            onClick={() => setModalOpen(true)}
          >
            <Plus size={16} />
            <span>Schedule Meeting</span>
          </button>
        </div>
      </div>

      <section className="kpi-grid cols-4">
        <div className="kpi-card">
          <div className="kpi-top">
            <span>Scheduled Upcoming</span>
            <div className="kpi-icon" style={{ background: 'var(--teal-soft)', color: 'var(--teal)' }}>
              <Calendar size={17} />
            </div>
          </div>
          <div className="kpi-value tabular">{scheduledCount}</div>
          <div className="kpi-meta">Ready for sales outreach</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-top">
            <span>Completed Calls</span>
            <div className="kpi-icon" style={{ background: 'var(--emerald-soft)', color: 'var(--emerald)' }}>
              <CalendarCheck size={17} />
            </div>
          </div>
          <div className="kpi-value tabular">{completedCount}</div>
          <div className="kpi-meta">Logged on client timelines</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-top">
            <span>No-Show / Canceled</span>
            <div className="kpi-icon" style={{ background: 'var(--amber-soft)', color: 'var(--amber)' }}>
              <CalendarX size={17} />
            </div>
          </div>
          <div className="kpi-value tabular">{missedCount}</div>
          <div className="kpi-meta">Re-engagement candidates</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-top">
            <span>Calendly Auto-Populated</span>
            <div className="kpi-icon" style={{ background: 'var(--brand-soft)', color: 'var(--brand)' }}>
              <Sparkles size={17} />
            </div>
          </div>
          <div className="kpi-value tabular">{calendlyCount}</div>
          <div className="kpi-meta">Auto-linked to Contacts & Deals</div>
        </div>
      </section>

      <div className="card">
        <div className="toolbar">
          <div className="toolbar-left">
            <div className="segmented-control">
              <button
                id="tab-meetings-upcoming"
                type="button"
                className={`segmented-btn ${tab === 'upcoming' ? 'active' : ''}`}
                onClick={() => setTab('upcoming')}
              >
                Upcoming
              </button>
              <button
                id="tab-meetings-all"
                type="button"
                className={`segmented-btn ${tab === 'all' ? 'active' : ''}`}
                onClick={() => setTab('all')}
              >
                All Meetings
              </button>
              <button
                type="button"
                className={`segmented-btn ${tab === 'completed' ? 'active' : ''}`}
                onClick={() => setTab('completed')}
              >
                Completed
              </button>
              <button
                id="tab-meetings-setup"
                type="button"
                className={`segmented-btn ${tab === 'setup' ? 'active' : ''}`}
                onClick={() => setTab('setup')}
              >
                Calendly Setup & Live Test
              </button>
            </div>

            {tab !== 'setup' && (
              <div className="search-input-wrap" style={{ maxWidth: 300 }}>
                <Search size={15} />
                <input
                  className="input"
                  placeholder="Search client, email, company..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
            )}
          </div>
        </div>

        {tab === 'setup' ? (
          <div className="card-body">
            <div className="dashboard-grid" style={{ marginBottom: 0 }}>
              {/* Real Calendly Connection */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div>
                  <h3 style={{ marginBottom: 4 }}>Connect Live Calendly Account</h3>
                  <p className="sub-text" style={{ margin: 0 }}>
                    Paste your Calendly Personal Access Token to pull upcoming bookings directly, or point a Calendly Webhook to your endpoint below.
                  </p>
                </div>

                {syncError && (
                  <div style={{ background: 'var(--crimson-soft)', color: 'var(--crimson)', padding: '9px 12px', borderRadius: 7, fontSize: 13 }}>
                    {syncError}
                  </div>
                )}

                <form onSubmit={handleSaveAndSyncCalendly} style={{ display: 'flex', gap: 8 }}>
                  <input
                    className="input"
                    type="password"
                    placeholder="Calendly Personal Access Token (optional for live pull)"
                    value={calendlyToken}
                    onChange={(e) => setCalendlyToken(e.target.value)}
                  />
                  <button type="submit" className="btn btn-secondary" disabled={syncingLive}>
                    <RefreshCw size={14} />
                    <span>{syncingLive ? 'Syncing...' : 'Pull Live Events'}</span>
                  </button>
                </form>

                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5 }}>
                    <span style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-muted)' }}>
                      CALENDLY WEBHOOK ENDPOINT (invitee.created / invitee.canceled)
                    </span>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => copyValue('cal-curl', calendlyWebhookCurl)}
                    >
                      {copied === 'cal-curl' ? <Check size={12} /> : <Copy size={12} />}
                      <span>{copied === 'cal-curl' ? 'Copied' : 'Copy cURL'}</span>
                    </button>
                  </div>
                  <div className="code-box" style={{ marginBottom: 8 }}>
                    POST /api/webhooks/calendly
                  </div>
                  <pre className="code-block">{calendlyWebhookCurl}</pre>
                </div>
              </div>

              {/* Interactive Live Booking Simulator */}
              <div
                style={{
                  padding: 18,
                  borderRadius: 10,
                  background: 'var(--bg-surface-subtle)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                <h3 style={{ marginBottom: 4 }}>Test Live Calendly Booking Auto-Population</h3>
                <p className="sub-text" style={{ marginTop: 0, marginBottom: 14 }}>
                  Runs the real Calendly ingestion pipeline: creates the Company, promotes/creates the Client (`SQL`), opens a Deal in `Appointment Scheduled`, schedules the Meeting, and logs the Timeline event.
                </p>

                <form onSubmit={handleSimulateCalendly} style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
                  <div className="form-grid-2">
                    <div className="form-field">
                      <label>Client Full Name *</label>
                      <input
                        className="input"
                        required
                        value={simName}
                        onChange={(e) => setSimName(e.target.value)}
                      />
                    </div>
                    <div className="form-field">
                      <label>Client Work Email *</label>
                      <input
                        className="input"
                        type="email"
                        required
                        value={simEmail}
                        onChange={(e) => setSimEmail(e.target.value)}
                      />
                    </div>
                  </div>
                  <div className="form-grid-2">
                    <div className="form-field">
                      <label>Company Name</label>
                      <input
                        className="input"
                        value={simCompany}
                        onChange={(e) => setSimCompany(e.target.value)}
                      />
                    </div>
                    <div className="form-field">
                      <label>Calendly Event Type</label>
                      <input
                        className="input"
                        value={simEventType}
                        onChange={(e) => setSimEventType(e.target.value)}
                      />
                    </div>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 4 }}>
                    <button
                      id="btn-simulate-calendly"
                      type="submit"
                      className="btn btn-primary"
                      disabled={simulating}
                    >
                      <Sparkles size={14} />
                      <span>{simulating ? 'Ingesting Booking...' : 'Simulate Calendly Booking'}</span>
                    </button>
                  </div>
                </form>
              </div>
            </div>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Meeting & Source</th>
                  <th>Client & Company</th>
                  <th>Client Status</th>
                  <th>Meeting Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={6} className="empty-state">
                      Loading scheduled meetings...
                    </td>
                  </tr>
                ) : visibleMeetings.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="empty-state">
                      No meetings match this view. Schedule one or simulate a Calendly booking.
                    </td>
                  </tr>
                ) : (
                  visibleMeetings.map((m) => (
                    <tr key={m.id} style={{ cursor: 'default' }}>
                      <td className="tabular" style={{ whiteSpace: 'nowrap', fontWeight: 600 }}>
                        {formatDateTime(m.start_time)}
                        <div className="sub-text">{m.event_type}</div>
                      </td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{m.title}</div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 3 }}>
                          <span
                            className={`badge ${
                              m.source === 'calendly' ? 'badge-teal' : 'badge-neutral'
                            }`}
                          >
                            {m.source}
                          </span>
                          {m.deal_id && m.deal_title && (
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              style={{ padding: '1px 6px', fontSize: 11.5, color: 'var(--teal)' }}
                              onClick={() => onOpenRecord({ type: 'deal', id: m.deal_id! })}
                            >
                              Deal: {m.deal_title}
                            </button>
                          )}
                        </div>
                      </td>
                      <td>
                        {m.contact_id ? (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            style={{ padding: 0, color: 'var(--teal)', fontWeight: 600 }}
                            onClick={() => onOpenRecord({ type: 'contact', id: m.contact_id! })}
                          >
                            {m.contact_name || m.invitee_name}
                          </button>
                        ) : (
                          <div style={{ fontWeight: 600 }}>{m.invitee_name}</div>
                        )}
                        <div className="sub-text">
                          {m.company_name ? `${m.company_name} · ` : ''}
                          {m.invitee_email}
                        </div>
                      </td>
                      <td>
                        {m.contact_lifecycle ? (
                          <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                            <span className={`badge ${lifecycleBadgeClass(m.contact_lifecycle)}`}>
                              {lifecycleLabel(m.contact_lifecycle)}
                            </span>
                            {m.contact_lead_status && (
                              <span className="badge badge-neutral">
                                {m.contact_lead_status.replace('_', ' ')}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="sub-text">—</span>
                        )}
                      </td>
                      <td>
                        <select
                          className="select"
                          style={{ padding: '4px 8px', width: 'auto', fontSize: 12.5 }}
                          value={m.status}
                          onChange={(e) =>
                            handleStatusChange(m, e.target.value as MeetingStatus)
                          }
                        >
                          <option value="scheduled">Scheduled</option>
                          <option value="completed">Completed</option>
                          <option value="no_show">No-Show</option>
                          <option value="canceled">Canceled</option>
                        </select>
                      </td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          {m.meeting_url && (
                            <a
                              href={m.meeting_url}
                              target="_blank"
                              rel="noreferrer"
                              className="btn btn-secondary btn-sm"
                              style={{ textDecoration: 'none' }}
                            >
                              <Video size={13} />
                              <span>Join</span>
                              <ExternalLink size={11} />
                            </a>
                          )}
                          <button
                            type="button"
                            className="btn btn-ghost btn-icon"
                            onClick={() => handleDelete(m.id)}
                            title="Delete meeting"
                          >
                            <Trash2 size={14} color="var(--text-muted)" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* SCHEDULE MEETING MODAL */}
      {modalOpen && (
        <div className="modal-backdrop" onClick={() => setModalOpen(false)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <h3>Schedule Client Meeting</h3>
                <div className="sub-text">Auto-links to existing clients or creates a new SQL contact</div>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                onClick={() => setModalOpen(false)}
                aria-label="Close modal"
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleCreateMeeting}>
              <div className="modal-body">
                <div className="form-field">
                  <label>Meeting Title *</label>
                  <input
                    className="input"
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Discovery Call — Acme Corp"
                  />
                </div>
                <div className="form-grid-2">
                  <div className="form-field">
                    <label>Client Name *</label>
                    <input
                      className="input"
                      required
                      value={inviteeName}
                      onChange={(e) => setInviteeName(e.target.value)}
                      placeholder="Jordan Patel"
                    />
                  </div>
                  <div className="form-field">
                    <label>Client Email *</label>
                    <input
                      className="input"
                      type="email"
                      required
                      value={inviteeEmail}
                      onChange={(e) => setInviteeEmail(e.target.value)}
                      placeholder="jordan@acmecorp.io"
                    />
                  </div>
                </div>
                <div className="form-grid-2">
                  <div className="form-field">
                    <label>Company</label>
                    <input
                      className="input"
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                      placeholder="Acme Corp"
                    />
                  </div>
                  <div className="form-field">
                    <label>Event Type</label>
                    <input
                      className="input"
                      value={eventType}
                      onChange={(e) => setEventType(e.target.value)}
                    />
                  </div>
                </div>
                <div className="form-grid-2">
                  <div className="form-field">
                    <label>Date & Time *</label>
                    <input
                      className="input"
                      type="datetime-local"
                      required
                      value={startTime}
                      onChange={(e) => setStartTime(e.target.value)}
                    />
                  </div>
                  <div className="form-field">
                    <label>Video Call Link</label>
                    <input
                      className="input"
                      value={meetingUrl}
                      onChange={(e) => setMeetingUrl(e.target.value)}
                    />
                  </div>
                </div>
                <div className="form-field">
                  <label>Agenda / Notes</label>
                  <textarea
                    className="textarea"
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Key lead-gen questions and pricing goals..."
                  />
                </div>
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setModalOpen(false)}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving ? 'Scheduling...' : 'Schedule Meeting'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}

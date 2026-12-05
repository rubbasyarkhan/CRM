import {
  Check,
  Copy,
  KeyRound,
  Link2,
  Plug,
  Plus,
  RefreshCw,
  Search,
  Send,
  Shield,
  Trash2,
  Unplug,
  Webhook,
  X,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import type { AuthState, IntegrationApp, OutboundWebhook } from '../../shared/types.ts'
import { api } from '../api.ts'
import { formatRelativeTime } from '../utils.ts'

interface IntegrationsPageProps {
  authState: AuthState | null
  refreshKey: number
  onChanged: (msg: string) => void
}

const CATEGORIES = [
  { key: 'all', label: 'All Apps' },
  { key: 'email_calendar', label: 'Email & Calendar' },
  { key: 'messaging', label: 'Messaging' },
  { key: 'commerce', label: 'Commerce & Billing' },
  { key: 'marketing', label: 'Marketing & Ads' },
  { key: 'developer', label: 'Dev & Ops' },
]

function configFieldsFor(app: IntegrationApp): Array<{
  key: string
  label: string
  placeholder: string
  secret?: boolean
}> {
  if (app.slug === 'slack') {
    return [
      { key: 'channel', label: 'Target Slack Channel', placeholder: '#revenue-alerts' },
      {
        key: 'webhook_url',
        label: 'Incoming Webhook URL',
        placeholder: 'https://hooks.slack.com/services/...',
        secret: true,
      },
    ]
  }
  if (app.auth_type === 'webhook') {
    return [
      { key: 'workspace_label', label: 'Account / Form Name', placeholder: 'Main Website Leads' },
      {
        key: 'webhook_url',
        label: 'Callback Webhook URL (optional)',
        placeholder: 'https://hooks.example.com/...',
        secret: true,
      },
    ]
  }
  if (app.auth_type === 'api_key') {
    return [
      { key: 'account_label', label: 'Workspace / Environment', placeholder: 'Production' },
      { key: 'api_key', label: 'API Key / Secret Token', placeholder: 'sk_live_...', secret: true },
    ]
  }
  return [
    { key: 'account_email', label: 'Connected Account Email', placeholder: 'you@company.com' },
    { key: 'sync_direction', label: 'Sync Mode', placeholder: 'two_way' },
  ]
}

export function IntegrationsPage({
  authState,
  refreshKey,
  onChanged,
}: IntegrationsPageProps) {
  const [tab, setTab] = useState<'marketplace' | 'webhooks' | 'inbound'>('marketplace')
  const [category, setCategory] = useState('all')
  const [search, setSearch] = useState('')
  const [apps, setApps] = useState<IntegrationApp[]>([])
  const [webhooks, setWebhooks] = useState<OutboundWebhook[]>([])
  const [loading, setLoading] = useState(true)

  // Connect modal state
  const [connectingApp, setConnectingApp] = useState<IntegrationApp | null>(null)
  const [configDraft, setConfigDraft] = useState<Record<string, string>>({})
  const [savingConnect, setSavingConnect] = useState(false)
  const [connectError, setConnectError] = useState<string | null>(null)
  const [syncingSlug, setSyncingSlug] = useState<string | null>(null)

  // New Webhook modal state
  const [whModalOpen, setWhModalOpen] = useState(false)
  const [whName, setWhName] = useState('')
  const [whUrl, setWhUrl] = useState('')
  const [whEvents, setWhEvents] = useState('contact.created,deal.stage_changed,ticket.created')
  const [whError, setWhError] = useState<string | null>(null)
  const [newWhSecret, setNewWhSecret] = useState<string | null>(null)

  // Inbound lead test form
  const [leadFirst, setLeadFirst] = useState('Ava')
  const [leadLast, setLeadLast] = useState('Sinclair')
  const [leadEmail, setLeadEmail] = useState('ava.sinclair@acmecorp.io')
  const [leadCompany, setLeadCompany] = useState('Acme Robotics')
  const [leadSource, setLeadSource] = useState('Typeform Website Demo')
  const [sendingLead, setSendingLead] = useState(false)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const [intList, whList] = await Promise.all([
          api.getIntegrations({ category, search }),
          api.getWebhooks(),
        ])
        if (active) {
          setApps(intList)
          setWebhooks(whList)
        }
      } catch (err) {
        console.error('Failed to load integrations:', err)
      } finally {
        if (active) setLoading(false)
      }
    })()
    return () => {
      active = false
    }
  }, [category, search, refreshKey])

  function openConnectModal(app: IntegrationApp) {
    setConnectingApp(app)
    setConfigDraft({ ...app.config })
    setConnectError(null)
  }

  async function submitConnect(e: React.FormEvent) {
    e.preventDefault()
    if (!connectingApp) return
    setSavingConnect(true)
    setConnectError(null)
    try {
      const updated = await api.connectIntegration(connectingApp.slug, configDraft)
      setApps((prev) => prev.map((a) => (a.slug === updated.slug ? updated : a)))
      setConnectingApp(null)
      onChanged(`Connected ${updated.name}`)
    } catch (err) {
      setConnectError(err instanceof Error ? err.message : 'Connection failed')
    } finally {
      setSavingConnect(false)
    }
  }

  async function handleSync(app: IntegrationApp) {
    setSyncingSlug(app.slug)
    try {
      const res = await api.syncIntegration(app.slug)
      setApps((prev) => prev.map((a) => (a.slug === app.slug ? res.integration : a)))
      onChanged(res.message)
    } finally {
      setSyncingSlug(null)
    }
  }

  async function handleDisconnect(app: IntegrationApp) {
    if (!window.confirm(`Disconnect ${app.name} and clear stored credentials?`)) return
    const updated = await api.disconnectIntegration(app.slug)
    setApps((prev) => prev.map((a) => (a.slug === app.slug ? updated : a)))
    onChanged(`Disconnected ${app.name}`)
  }

  async function handleCreateWebhook(e: React.FormEvent) {
    e.preventDefault()
    setWhError(null)
    try {
      const res = await api.createWebhook({ name: whName, target_url: whUrl, events: whEvents })
      setWebhooks((prev) => [res.webhook, ...prev])
      setNewWhSecret(res.signing_secret)
      setWhName('')
      setWhUrl('')
      setWhModalOpen(false)
      onChanged(`Webhook "${res.webhook.name}" registered with HMAC-SHA256 secret`)
    } catch (err) {
      setWhError(err instanceof Error ? err.message : 'Failed to create webhook')
    }
  }

  async function handleToggleWebhook(wh: OutboundWebhook) {
    const next = wh.is_active ? 0 : 1
    await api.toggleWebhook(wh.id, next)
    setWebhooks((prev) => prev.map((w) => (w.id === wh.id ? { ...w, is_active: next } : w)))
    onChanged(`Webhook "${wh.name}" ${next ? 'enabled' : 'paused'}`)
  }

  async function handleTestWebhook(wh: OutboundWebhook) {
    await api.testWebhook(wh.id)
    const fresh = await api.getWebhooks()
    setWebhooks(fresh)
    onChanged(`Signed HMAC-SHA256 test event dispatched to ${wh.name}`)
  }

  async function handleDeleteWebhook(id: number) {
    await api.deleteWebhook(id)
    setWebhooks((prev) => prev.filter((w) => w.id !== id))
    onChanged('Webhook deleted')
  }

  async function handleSendTestLead(e: React.FormEvent) {
    e.preventDefault()
    if (!authState?.inboundWebhookToken) return
    setSendingLead(true)
    try {
      const res = await api.sendInboundLead(authState.inboundWebhookToken, {
        first_name: leadFirst,
        last_name: leadLast,
        email: leadEmail,
        company: leadCompany,
        source: leadSource,
        notes: 'Captured via PulseCRM Inbound Lead Webhook test.',
      })
      onChanged(
        `${res.created ? 'Created' : 'Updated'} contact ${res.contact.first_name} ${res.contact.last_name} via Inbound Webhook`
      )
    } finally {
      setSendingLead(false)
    }
  }

  function copyText(id: string, text: string) {
    navigator.clipboard?.writeText(text).catch(() => undefined)
    setCopiedKey(id)
    setTimeout(() => setCopiedKey(null), 1800)
  }

  const connectedCount = apps.filter((a) => a.status === 'connected').length
  const inboundToken = authState?.inboundWebhookToken || 'inb_demo_token'
  const curlSnippet = `curl -X POST http://localhost:4000/api/webhooks/inbound/lead \\
  -H "Content-Type: application/json" \\
  -H "X-Webhook-Token: ${inboundToken}" \\
  -d '{"first_name":"Ava","last_name":"Sinclair","email":"ava@acmecorp.io","company":"Acme Corp","source":"Website Form"}'`

  return (
    <div>
      <div className="page-header">
        <div className="page-title-group">
          <h1>Integrations & Webhooks</h1>
          <p className="page-subtitle">
            Connect email, calendars, Slack, Stripe, ads, and custom webhooks — all protected with masked secrets & HMAC-SHA256 signing
          </p>
        </div>
        <div className="page-actions">
          <div className="segmented-control">
            <button
              id="tab-integrations-marketplace"
              type="button"
              className={`segmented-btn ${tab === 'marketplace' ? 'active' : ''}`}
              onClick={() => setTab('marketplace')}
            >
              <Plug size={14} />
              <span>App Marketplace ({connectedCount}/{apps.length})</span>
            </button>
            <button
              id="tab-integrations-webhooks"
              type="button"
              className={`segmented-btn ${tab === 'webhooks' ? 'active' : ''}`}
              onClick={() => setTab('webhooks')}
            >
              <Webhook size={14} />
              <span>Outbound Webhooks ({webhooks.length})</span>
            </button>
            <button
              id="tab-integrations-inbound"
              type="button"
              className={`segmented-btn ${tab === 'inbound' ? 'active' : ''}`}
              onClick={() => setTab('inbound')}
            >
              <Link2 size={14} />
              <span>Inbound Lead Capture</span>
            </button>
          </div>
        </div>
      </div>

      {/* TAB 1: MARKETPLACE */}
      {tab === 'marketplace' && (
        <>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap',
              marginBottom: 16,
            }}
          >
            <div className="segmented-control" style={{ flexWrap: 'wrap' }}>
              {CATEGORIES.map((c) => (
                <button
                  key={c.key}
                  type="button"
                  className={`segmented-btn ${category === c.key ? 'active' : ''}`}
                  onClick={() => setCategory(c.key)}
                >
                  {c.label}
                </button>
              ))}
            </div>
            <div className="search-input-wrap" style={{ maxWidth: 280 }}>
              <Search size={15} />
              <input
                id="input-search-integrations"
                className="input"
                placeholder="Filter apps (Slack, Stripe, Gmail...)"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </div>

          {loading ? (
            <div className="card empty-state">Loading ecosystem connectors...</div>
          ) : (
            <div className="integrations-grid">
              {apps.map((app) => {
                const isConnected = app.status === 'connected'
                return (
                  <div key={app.slug} className="card integration-card">
                    <div className="integration-card-top">
                      <div>
                        <h3 style={{ fontSize: 15 }}>{app.name}</h3>
                        <div className="sub-text" style={{ textTransform: 'uppercase', fontSize: 10.5, letterSpacing: '0.05em' }}>
                          {app.auth_type.replace('_', ' ')}
                        </div>
                      </div>
                      <span className={`badge ${isConnected ? 'badge-emerald' : 'badge-neutral'}`}>
                        {isConnected ? 'Connected' : 'Available'}
                      </span>
                    </div>

                    <p className="integration-desc">{app.description}</p>

                    {isConnected && (
                      <div className="integration-meta">
                        <span>{app.sync_count} syncs</span>
                        <span>
                          {app.last_synced_at
                            ? `Synced ${formatRelativeTime(app.last_synced_at)}`
                            : 'Ready'}
                        </span>
                      </div>
                    )}

                    <div className="integration-actions">
                      {isConnected ? (
                        <>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={syncingSlug === app.slug}
                            onClick={() => handleSync(app)}
                          >
                            <RefreshCw size={13} />
                            <span>{syncingSlug === app.slug ? 'Syncing...' : 'Sync Now'}</span>
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => openConnectModal(app)}
                          >
                            Configure
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-icon"
                            onClick={() => handleDisconnect(app)}
                            title={`Disconnect ${app.name}`}
                          >
                            <Unplug size={14} color="var(--crimson)" />
                          </button>
                        </>
                      ) : (
                        <button
                          id={`btn-connect-${app.slug}`}
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => openConnectModal(app)}
                        >
                          <Plug size={13} />
                          <span>Connect</span>
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </>
      )}

      {/* TAB 2: OUTBOUND WEBHOOKS */}
      {tab === 'webhooks' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {newWhSecret && (
            <div className="card" style={{ borderColor: 'var(--emerald)', background: 'var(--emerald-soft)' }}>
              <div className="card-body" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                <div>
                  <div style={{ fontWeight: 700, color: '#00664d', display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Shield size={15} /> Copy your HMAC-SHA256 signing secret now (shown only once)
                  </div>
                  <code className="code-pill" style={{ marginTop: 6, display: 'inline-block' }}>
                    {newWhSecret}
                  </code>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => copyText('wh-sec', newWhSecret)}
                  >
                    {copiedKey === 'wh-sec' ? <Check size={13} /> : <Copy size={13} />}
                    <span>{copiedKey === 'wh-sec' ? 'Copied' : 'Copy Secret'}</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setNewWhSecret(null)}
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div className="sub-text">
              Every outbound event includes an <code>X-PulseCRM-Signature</code> HMAC-SHA256 header and blocks private/loopback SSRF targets.
            </div>
            <button
              id="btn-new-webhook"
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                setWhModalOpen(true)
                setWhError(null)
              }}
            >
              <Plus size={14} />
              <span>Add Outbound Webhook</span>
            </button>
          </div>

          {webhooks.map((wh) => (
            <div key={wh.id} className="card">
              <div className="card-header">
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <h3>{wh.name}</h3>
                    <span className={`badge ${wh.is_active ? 'badge-emerald' : 'badge-neutral'}`}>
                      {wh.is_active ? 'Active' : 'Paused'}
                    </span>
                  </div>
                  <div className="sub-text">
                    <code>{wh.target_url}</code> · Secret: <code>{wh.signing_secret_preview}</code>
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <button
                    type="button"
                    className={`switch-toggle ${wh.is_active ? 'on' : ''}`}
                    onClick={() => handleToggleWebhook(wh)}
                    aria-label="Toggle webhook"
                  >
                    <span className="switch-knob" />
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => handleTestWebhook(wh)}
                  >
                    <Send size={13} />
                    <span>Send Test Event</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon"
                    onClick={() => handleDeleteWebhook(wh.id)}
                    title="Delete webhook"
                  >
                    <Trash2 size={14} color="var(--text-muted)" />
                  </button>
                </div>
              </div>
              <div className="card-body">
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
                  {wh.events.split(',').map((ev) => (
                    <span key={ev} className="badge badge-teal">
                      {ev.trim()}
                    </span>
                  ))}
                  <span className="sub-text" style={{ marginLeft: 'auto' }}>
                    {wh.delivery_count} deliveries
                    {wh.last_triggered_at ? ` · Last ${formatRelativeTime(wh.last_triggered_at)}` : ''}
                  </span>
                </div>
                {wh.recent_deliveries && wh.recent_deliveries.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {wh.recent_deliveries.slice(0, 3).map((d) => (
                      <div
                        key={d.id}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          gap: 12,
                          fontSize: 12.5,
                          color: 'var(--text-secondary)',
                          padding: '6px 10px',
                          background: 'var(--bg-surface-subtle)',
                          borderRadius: 6,
                        }}
                      >
                        <span>
                          <strong>{d.event_name}</strong> — {d.payload_summary}
                        </span>
                        <span className="sub-text" style={{ whiteSpace: 'nowrap' }}>
                          HTTP {d.status_code} · {formatRelativeTime(d.delivered_at)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* TAB 3: INBOUND LEAD CAPTURE */}
      {tab === 'inbound' && (
        <div className="dashboard-grid">
          <div className="card">
            <div className="card-header">
              <div>
                <h2>Inbound Lead Capture Endpoint</h2>
                <div className="sub-text">
                  Connect Typeform, Webflow, Zapier, Calendly, LinkedIn Ads, or custom forms
                </div>
              </div>
            </div>
            <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-muted)', marginBottom: 5 }}>
                  ENDPOINT URL
                </div>
                <div className="code-box">POST /api/webhooks/inbound/lead</div>
              </div>

              <div>
                <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-muted)', marginBottom: 5 }}>
                  AUTHENTICATION TOKEN (X-Webhook-Token)
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <code className="code-pill" style={{ flex: 1 }}>
                    {inboundToken}
                  </code>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => copyText('inb', inboundToken)}
                  >
                    {copiedKey === 'inb' ? <Check size={13} /> : <Copy size={13} />}
                    <span>{copiedKey === 'inb' ? 'Copied' : 'Copy'}</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={async () => {
                      await api.updateSecuritySettings({ rotateInboundToken: true })
                      onChanged('Inbound webhook token rotated')
                    }}
                  >
                    <KeyRound size={13} />
                    <span>Rotate</span>
                  </button>
                </div>
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5 }}>
                  <span style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-muted)' }}>
                    READY-TO-PASTE CURL SNIPPET
                  </span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => copyText('curl', curlSnippet)}
                  >
                    {copiedKey === 'curl' ? <Check size={12} /> : <Copy size={12} />}
                    <span>{copiedKey === 'curl' ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
                <pre className="code-block">{curlSnippet}</pre>
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <div>
                <h2>Test Live Lead Ingestion</h2>
                <div className="sub-text">
                  Simulates an external website or Typeform lead hitting your CRM API
                </div>
              </div>
            </div>
            <form onSubmit={handleSendTestLead} className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="form-grid-2">
                <div className="form-field">
                  <label>First Name *</label>
                  <input
                    className="input"
                    required
                    value={leadFirst}
                    onChange={(e) => setLeadFirst(e.target.value)}
                  />
                </div>
                <div className="form-field">
                  <label>Last Name</label>
                  <input
                    className="input"
                    value={leadLast}
                    onChange={(e) => setLeadLast(e.target.value)}
                  />
                </div>
              </div>
              <div className="form-field">
                <label>Work Email *</label>
                <input
                  className="input"
                  type="email"
                  required
                  value={leadEmail}
                  onChange={(e) => setLeadEmail(e.target.value)}
                />
              </div>
              <div className="form-grid-2">
                <div className="form-field">
                  <label>Company</label>
                  <input
                    className="input"
                    value={leadCompany}
                    onChange={(e) => setLeadCompany(e.target.value)}
                  />
                </div>
                <div className="form-field">
                  <label>Lead Source</label>
                  <input
                    className="input"
                    value={leadSource}
                    onChange={(e) => setLeadSource(e.target.value)}
                  />
                </div>
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 4 }}>
                <button
                  id="btn-send-test-lead"
                  type="submit"
                  className="btn btn-primary"
                  disabled={sendingLead}
                >
                  <Send size={14} />
                  <span>{sendingLead ? 'Capturing...' : 'Send Test Inbound Lead'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CONNECT INTEGRATION MODAL */}
      {connectingApp && (
        <div className="modal-backdrop" onClick={() => setConnectingApp(null)}>
          <div className="modal-panel" style={{ width: 'min(480px, 100%)' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <h3>Connect {connectingApp.name}</h3>
                <div className="sub-text">Credentials are masked in API responses & audited</div>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                onClick={() => setConnectingApp(null)}
                aria-label="Close modal"
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={submitConnect}>
              <div className="modal-body">
                {connectError && (
                  <div style={{ background: 'var(--crimson-soft)', color: 'var(--crimson)', padding: '9px 12px', borderRadius: 7, fontSize: 13 }}>
                    {connectError}
                  </div>
                )}
                {configFieldsFor(connectingApp).map((f) => (
                  <div key={f.key} className="form-field">
                    <label>{f.label}</label>
                    <input
                      className="input"
                      type={f.secret ? 'password' : 'text'}
                      value={configDraft[f.key] ?? ''}
                      onChange={(e) =>
                        setConfigDraft((prev) => ({ ...prev, [f.key]: e.target.value }))
                      }
                      placeholder={f.placeholder}
                    />
                  </div>
                ))}
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setConnectingApp(null)}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={savingConnect}>
                  {savingConnect ? 'Connecting...' : `Save & Connect ${connectingApp.name}`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* NEW WEBHOOK MODAL */}
      {whModalOpen && (
        <div className="modal-backdrop" onClick={() => setWhModalOpen(false)}>
          <div className="modal-panel" style={{ width: 'min(480px, 100%)' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <h3>Register Outbound Webhook</h3>
                <div className="sub-text">Signed with HMAC-SHA256 on every CRM event</div>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                onClick={() => setWhModalOpen(false)}
                aria-label="Close modal"
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleCreateWebhook}>
              <div className="modal-body">
                {whError && (
                  <div style={{ background: 'var(--crimson-soft)', color: 'var(--crimson)', padding: '9px 12px', borderRadius: 7, fontSize: 13 }}>
                    {whError}
                  </div>
                )}
                <div className="form-field">
                  <label>Webhook Name *</label>
                  <input
                    className="input"
                    required
                    value={whName}
                    onChange={(e) => setWhName(e.target.value)}
                    placeholder="Slack Deal Won Listener"
                  />
                </div>
                <div className="form-field">
                  <label>Public Target URL (https://) *</label>
                  <input
                    className="input"
                    type="url"
                    required
                    value={whUrl}
                    onChange={(e) => setWhUrl(e.target.value)}
                    placeholder="https://hooks.zapier.com/hooks/catch/..."
                  />
                </div>
                <div className="form-field">
                  <label>Subscribed Events (comma-separated or *)</label>
                  <input
                    className="input"
                    value={whEvents}
                    onChange={(e) => setWhEvents(e.target.value)}
                  />
                </div>
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setWhModalOpen(false)}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary">
                  Create Webhook
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}

import {
  Check,
  Copy,
  Database,
  Download,
  KeyRound,
  Lock,
  LogOut,
  Plus,
  RotateCcw,
  Save,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import type {
  ApiKeyRecord,
  AuditLogEntry,
  AuthState,
  Owner,
  PipelineStage,
} from '../../shared/types.ts'
import { api } from '../api.ts'
import { formatRelativeTime, initials } from '../utils.ts'

interface SettingsPageProps {
  owners: Owner[]
  stages: PipelineStage[]
  authState: AuthState | null
  refreshKey: number
  onOpenAuth: () => void
  onChanged: (msg: string) => void
}

export function SettingsPage({
  owners,
  stages,
  authState,
  refreshKey,
  onOpenAuth,
  onChanged,
}: SettingsPageProps) {
  const [tab, setTab] = useState<'workspace' | 'security'>('workspace')
  const [stageEdits, setStageEdits] = useState<Record<number, { label: string; probability: number }>>(
    {}
  )
  const [health, setHealth] = useState<{
    database: string
    storage?: string
    ephemeral?: boolean
    counts: Record<string, number>
  } | null>(null)
  const [resetting, setResetting] = useState(false)
  const [clearing, setClearing] = useState(false)

  // Security Center state
  const [apiKeys, setApiKeys] = useState<ApiKeyRecord[]>([])
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([])
  const [newKeyName, setNewKeyName] = useState('')
  const [newKeyScopes, setNewKeyScopes] = useState('read:crm,write:crm')
  const [createdKeyPlaintext, setCreatedKeyPlaintext] = useState<string | null>(null)
  const [copiedKey, setCopiedKey] = useState(false)
  const [securityError, setSecurityError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const [h, keys, logs] = await Promise.all([
          api.getHealth(),
          api.getApiKeys(),
          api.getAuditLogs(30),
        ])
        if (active) {
          setHealth(h)
          setApiKeys(keys)
          setAuditLogs(logs)
        }
      } catch (err) {
        console.error('Failed to load settings data:', err)
      }
    })()
    return () => {
      active = false
    }
  }, [refreshKey])

  async function saveStage(st: PipelineStage) {
    const edited = stageEdits[st.id]
    const label = edited?.label ?? st.label
    const probability = edited?.probability ?? st.probability
    await api.updatePipelineStage(st.id, { label, probability })
    onChanged(`Saved "${label}" (${probability}% probability)`)
  }

  async function handleClearAllData() {
    if (
      !window.confirm(
        'Permanently delete ALL contacts, companies, deals, tickets, webhooks, and disconnect all integrations? This gives you a 100% clean workspace.'
      )
    ) {
      return
    }
    setClearing(true)
    try {
      await api.clearAllData()
      onChanged('All dummy & CRM records cleared — workspace is now 100% clean')
    } finally {
      setClearing(false)
    }
  }

  async function handleResetDemo() {
    if (
      !window.confirm(
        'Populate the database with sample demo data? Existing records will be replaced.'
      )
    ) {
      return
    }
    setResetting(true)
    try {
      await api.resetDemoData()
      onChanged('Sample demo dataset loaded')
    } finally {
      setResetting(false)
    }
  }

  async function handleCreateApiKey(e: React.FormEvent) {
    e.preventDefault()
    if (!newKeyName.trim()) return
    setSecurityError(null)
    try {
      const res = await api.createApiKey(newKeyName.trim(), newKeyScopes)
      setApiKeys((prev) => [res.key, ...prev])
      setCreatedKeyPlaintext(res.plaintext)
      setNewKeyName('')
      onChanged(`API key "${res.key.name}" created`)
    } catch (err) {
      setSecurityError(err instanceof Error ? err.message : 'Failed to create API key')
    }
  }

  async function handleRevokeKey(id: number) {
    if (!window.confirm('Revoke this API key? External apps using it will immediately lose access.'))
      return
    await api.revokeApiKey(id)
    onChanged(`API key #${id} revoked`)
  }

  async function handleToggleEnforceAuth() {
    if (!authState) return
    setSecurityError(null)
    try {
      await api.updateSecuritySettings({ enforceAuth: !authState.enforceAuth })
      onChanged(
        !authState.enforceAuth
          ? 'Strict API authentication enforcement enabled'
          : 'Strict API authentication enforcement disabled'
      )
    } catch (err) {
      setSecurityError(err instanceof Error ? err.message : 'Unable to update auth setting')
    }
  }

  async function handleSignOut() {
    await api.logout()
    onChanged('Signed out cleanly')
  }

  return (
    <div>
      <div className="page-header">
        <div className="page-title-group">
          <h1>Workspace Settings & Security</h1>
          <p className="page-subtitle">
            Manage pipeline probabilities, team RBAC roles, scoped API keys, session security, and audit logs
          </p>
        </div>
        <div className="page-actions">
          <div className="segmented-control">
            <button
              id="tab-settings-workspace"
              type="button"
              className={`segmented-btn ${tab === 'workspace' ? 'active' : ''}`}
              onClick={() => setTab('workspace')}
            >
              <Database size={14} />
              <span>Workspace & Pipeline</span>
            </button>
            <button
              id="tab-settings-security"
              type="button"
              className={`segmented-btn ${tab === 'security' ? 'active' : ''}`}
              onClick={() => setTab('security')}
            >
              <ShieldCheck size={14} />
              <span>Security, API Keys & Audit</span>
            </button>
          </div>
        </div>
      </div>

      {tab === 'workspace' && (
        <div className="dashboard-grid">
          {/* Pipeline Stages Editor */}
          <div className="card">
            <div className="card-header">
              <div>
                <h2>Sales Pipeline Stages & Forecast Weights</h2>
                <div className="sub-text">
                  Adjusting stage win probabilities dynamically recalculates your Weighted Forecast
                </div>
              </div>
            </div>
            <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {stages.map((st) => {
                const labelVal = stageEdits[st.id]?.label ?? st.label
                const probVal = stageEdits[st.id]?.probability ?? st.probability
                return (
                  <div
                    key={st.id}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '14px 1fr 90px auto',
                      alignItems: 'center',
                      gap: 10,
                    }}
                  >
                    <span
                      style={{
                        width: 12,
                        height: 12,
                        borderRadius: 4,
                        background: st.color,
                      }}
                    />
                    <input
                      className="input"
                      value={labelVal}
                      onChange={(e) =>
                        setStageEdits((prev) => ({
                          ...prev,
                          [st.id]: { label: e.target.value, probability: probVal },
                        }))
                      }
                    />
                    <input
                      className="input tabular"
                      type="number"
                      min={0}
                      max={100}
                      value={probVal}
                      onChange={(e) =>
                        setStageEdits((prev) => ({
                          ...prev,
                          [st.id]: { label: labelVal, probability: Number(e.target.value) },
                        }))
                      }
                    />
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => saveStage(st)}
                    >
                      <Save size={13} />
                      <span>Save</span>
                    </button>
                  </div>
                )
              })}
            </div>
          </div>

          {/* Team + Data Management */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
            <div className="card">
              <div className="card-header">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Users size={16} color="var(--teal)" />
                  <h2>Team Members & RBAC ({owners.length})</h2>
                </div>
              </div>
              <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {owners.map((o) => (
                  <div
                    key={o.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      paddingBottom: 8,
                      borderBottom: '1px solid #f0f4f8',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <div className="avatar-circle" style={{ background: o.avatar_color }}>
                        {initials(o.name)}
                      </div>
                      <div>
                        <div style={{ fontWeight: 600 }}>{o.name}</div>
                        <div className="sub-text">{o.email}</div>
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <span className="badge badge-neutral">{o.role}</span>
                      <span
                        className={`badge ${
                          o.rbac_role === 'admin'
                            ? 'badge-coral'
                            : o.rbac_role === 'manager'
                              ? 'badge-teal'
                              : 'badge-indigo'
                        }`}
                      >
                        {o.rbac_role ?? 'rep'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="card">
              <div className="card-header">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Database size={16} color="var(--brand)" />
                  <h2>Data Export & SQLite Maintenance</h2>
                </div>
              </div>
              <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                {health && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div className="sub-text">
                      Engine: <strong>SQLite (node:sqlite)</strong> · Storage:{' '}
                      <code>{health.storage ?? 'local SQLite file'}</code>
                    </div>
                    <div className="sub-text tabular">
                      Records: <strong>{health.counts.contacts}</strong> contacts ·{' '}
                      <strong>{health.counts.companies}</strong> companies ·{' '}
                      <strong>{health.counts.deals}</strong> deals ·{' '}
                      <strong>{health.counts.tickets}</strong> tickets
                    </div>
                    {health.ephemeral && (
                      <div
                        style={{
                          padding: '8px 10px',
                          borderRadius: 7,
                          background: 'var(--amber-soft)',
                          color: '#92400e',
                          fontSize: 12.5,
                        }}
                      >
                        Running on Vercel serverless ephemeral <code>/tmp</code> SQLite storage —
                        connect PostgreSQL (Neon/Supabase) or Turso for permanent cloud persistence across
                        cold starts.
                      </div>
                    )}
                  </div>
                )}

                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <a
                    href="/api/contacts/export.csv"
                    className="btn btn-secondary btn-sm"
                    style={{ textDecoration: 'none' }}
                  >
                    <Download size={14} /> Contacts CSV
                  </a>
                  <a
                    href="/api/companies/export.csv"
                    className="btn btn-secondary btn-sm"
                    style={{ textDecoration: 'none' }}
                  >
                    <Download size={14} /> Companies CSV
                  </a>
                  <a
                    href="/api/deals/export.csv"
                    className="btn btn-secondary btn-sm"
                    style={{ textDecoration: 'none' }}
                  >
                    <Download size={14} /> Deals CSV
                  </a>
                </div>

                <div
                  style={{
                    paddingTop: 12,
                    borderTop: '1px solid var(--border-subtle)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 13 }}>Clear All Data (Zero Dummy Data)</div>
                    <div className="sub-text">
                      Remove all contacts, deals, webhooks, and disconnect all integrations for a clean workspace
                    </div>
                  </div>
                  <button
                    id="btn-clear-all-data"
                    type="button"
                    className="btn btn-danger btn-sm"
                    disabled={clearing}
                    onClick={handleClearAllData}
                  >
                    <Trash2 size={13} />
                    <span>{clearing ? 'Clearing...' : 'Clear All Data'}</span>
                  </button>
                </div>

                <div
                  style={{
                    paddingTop: 12,
                    borderTop: '1px solid var(--border-subtle)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 13 }}>Load Optional Sample Data</div>
                    <div className="sub-text">Populate sample records for testing or demonstrations</div>
                  </div>
                  <button
                    id="btn-reset-demo"
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={resetting}
                    onClick={handleResetDemo}
                  >
                    <RotateCcw size={13} />
                    <span>{resetting ? 'Loading...' : 'Load Sample Data'}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'security' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          {securityError && (
            <div style={{ background: 'var(--crimson-soft)', color: 'var(--crimson)', padding: '10px 14px', borderRadius: 8, fontSize: 13, fontWeight: 500 }}>
              {securityError}
            </div>
          )}

          {createdKeyPlaintext && (
            <div className="card" style={{ borderColor: 'var(--emerald)', background: 'var(--emerald-soft)' }}>
              <div className="card-body" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                <div>
                  <div style={{ fontWeight: 700, color: '#00664d' }}>
                    Save this API key now — it is SHA-256 hashed at rest and will not be shown again:
                  </div>
                  <code className="code-pill" style={{ marginTop: 6, display: 'inline-block' }}>
                    {createdKeyPlaintext}
                  </code>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      navigator.clipboard?.writeText(createdKeyPlaintext).catch(() => undefined)
                      setCopiedKey(true)
                      setTimeout(() => setCopiedKey(false), 1800)
                    }}
                  >
                    {copiedKey ? <Check size={13} /> : <Copy size={13} />}
                    <span>{copiedKey ? 'Copied' : 'Copy Key'}</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setCreatedKeyPlaintext(null)}
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="dashboard-grid">
            {/* Session & Access Control */}
            <div className="card">
              <div className="card-header">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Lock size={16} color="var(--brand)" />
                  <h2>Session & Access Control</h2>
                </div>
                <span className={`badge ${authState?.authenticated ? 'badge-emerald' : 'badge-amber'}`}>
                  {authState?.authenticated ? 'Authenticated' : 'Guest Demo Mode'}
                </span>
              </div>
              <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                  <div>
                    <div style={{ fontWeight: 600 }}>
                      {authState?.user
                        ? `Signed in as ${authState.user.name} (${authState.user.email})`
                        : 'Not signed into a personal session'}
                    </div>
                    <div className="sub-text">
                      Passwords protected with scrypt · {authState?.activeSessions ?? 0} active session(s)
                    </div>
                  </div>
                  {authState?.authenticated ? (
                    <button type="button" className="btn btn-secondary btn-sm" onClick={handleSignOut}>
                      <LogOut size={13} />
                      <span>Sign Out</span>
                    </button>
                  ) : (
                    <button type="button" className="btn btn-primary btn-sm" onClick={onOpenAuth}>
                      <Lock size={13} />
                      <span>Sign In</span>
                    </button>
                  )}
                </div>

                <div
                  style={{
                    paddingTop: 12,
                    borderTop: '1px solid var(--border-subtle)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 13.5 }}>
                      Require Sign-In or API Key for All API Requests
                    </div>
                    <div className="sub-text">
                      Enforces 401 Unauthorized on unauthenticated API calls (recommended for production)
                    </div>
                  </div>
                  <button
                    id="toggle-enforce-auth"
                    type="button"
                    className={`switch-toggle ${authState?.enforceAuth ? 'on' : ''}`}
                    onClick={handleToggleEnforceAuth}
                    aria-label="Toggle strict API auth enforcement"
                  >
                    <span className="switch-knob" />
                  </button>
                </div>
              </div>
            </div>

            {/* Scoped API Keys */}
            <div className="card">
              <div className="card-header">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <KeyRound size={16} color="var(--teal)" />
                  <h2>Scoped API Keys ({apiKeys.filter((k) => !k.revoked_at).length} active)</h2>
                </div>
              </div>
              <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <form
                  onSubmit={handleCreateApiKey}
                  style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
                >
                  <input
                    id="input-api-key-name"
                    className="input"
                    required
                    placeholder="Key name (e.g., Zapier Production)"
                    value={newKeyName}
                    onChange={(e) => setNewKeyName(e.target.value)}
                  />
                  <div style={{ display: 'flex', gap: 8 }}>
                    <select
                      className="select"
                      style={{ flex: 1 }}
                      value={newKeyScopes}
                      onChange={(e) => setNewKeyScopes(e.target.value)}
                    >
                      <option value="read:crm">Read Only (read:crm)</option>
                      <option value="read:crm,write:crm">Read & Write CRM</option>
                      <option value="read:crm,write:crm,webhooks:manage">Full Integration Access</option>
                    </select>
                    <button id="btn-create-api-key" type="submit" className="btn btn-primary btn-sm">
                      <Plus size={14} />
                      <span>Generate Key</span>
                    </button>
                  </div>
                </form>

                {apiKeys.length === 0 ? (
                  <div className="sub-text">
                    No API keys generated yet. Create a scoped key to connect Zapier, Stripe, or custom scripts.
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {apiKeys.map((k) => (
                      <div
                        key={k.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 10,
                          padding: '8px 10px',
                          background: 'var(--bg-surface-subtle)',
                          borderRadius: 8,
                        }}
                      >
                        <div>
                          <div style={{ fontWeight: 600, fontSize: 13 }}>
                            {k.name}{' '}
                            {k.revoked_at && <span className="badge badge-crimson">Revoked</span>}
                          </div>
                          <div className="sub-text">
                            <code>{k.key_prefix}••••</code> · {k.scopes}
                            {k.last_used_at ? ` · Used ${formatRelativeTime(k.last_used_at)}` : ''}
                          </div>
                        </div>
                        {!k.revoked_at && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-icon"
                            onClick={() => handleRevokeKey(k.id)}
                            title="Revoke API key"
                          >
                            <Trash2 size={14} color="var(--crimson)" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Security Audit Log */}
          <div className="card">
            <div className="card-header">
              <div>
                <h2>Security Audit Trail</h2>
                <div className="sub-text">
                  Immutable log of sign-ins, API key lifecycle, webhook triggers, and integration changes
                </div>
              </div>
            </div>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Event</th>
                    <th>Actor</th>
                    <th>Details</th>
                    <th>Time</th>
                  </tr>
                </thead>
                <tbody>
                  {auditLogs.map((log) => (
                    <tr key={log.id} style={{ cursor: 'default' }}>
                      <td>
                        <span className="badge badge-neutral">{log.action}</span>
                      </td>
                      <td style={{ fontWeight: 600 }}>{log.actor_name}</td>
                      <td style={{ color: 'var(--text-secondary)' }}>{log.details}</td>
                      <td className="sub-text">{formatRelativeTime(log.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

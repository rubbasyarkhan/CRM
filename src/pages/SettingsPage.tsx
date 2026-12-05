import { Database, Download, RotateCcw, Save, Users } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Owner, PipelineStage } from '../../shared/types.ts'
import { api } from '../api.ts'
import { initials } from '../utils.ts'

interface SettingsPageProps {
  owners: Owner[]
  stages: PipelineStage[]
  onChanged: (msg: string) => void
}

export function SettingsPage({ owners, stages, onChanged }: SettingsPageProps) {
  const [stageDrafts, setStageDrafts] = useState<PipelineStage[]>(stages)
  const [health, setHealth] = useState<{
    database: string
    counts: Record<string, number>
  } | null>(null)
  const [resetting, setResetting] = useState(false)

  useEffect(() => {
    setStageDrafts(stages)
  }, [stages])

  useEffect(() => {
    api
      .getHealth()
      .then((h) => setHealth(h))
      .catch(() => undefined)
  }, [stages])

  async function saveStage(st: PipelineStage) {
    await api.updatePipelineStage(st.id, {
      label: st.label,
      probability: st.probability,
    })
    onChanged(`Saved "${st.label}" (${st.probability}% probability)`)
  }

  async function handleResetDemo() {
    if (
      !window.confirm(
        'Reset the entire SQLite database back to fresh demo data? Any custom edits will be overwritten.'
      )
    ) {
      return
    }
    setResetting(true)
    try {
      await api.resetDemoData()
      const h = await api.getHealth()
      setHealth(h)
      onChanged('Workspace reset to fresh B2B demo dataset')
    } finally {
      setResetting(false)
    }
  }

  return (
    <div>
      <div className="page-header">
        <div className="page-title-group">
          <h1>Workspace Settings</h1>
          <p className="page-subtitle">
            Configure deal pipeline stage probabilities, export CRM data, and inspect database health
          </p>
        </div>
      </div>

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
            {stageDrafts.map((st, idx) => (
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
                  value={st.label}
                  onChange={(e) => {
                    const next = [...stageDrafts]
                    next[idx] = { ...st, label: e.target.value }
                    setStageDrafts(next)
                  }}
                />
                <input
                  className="input tabular"
                  type="number"
                  min={0}
                  max={100}
                  value={st.probability}
                  onChange={(e) => {
                    const next = [...stageDrafts]
                    next[idx] = { ...st, probability: Number(e.target.value) }
                    setStageDrafts(next)
                  }}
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
            ))}
          </div>
        </div>

        {/* Team + Data Management */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div className="card">
            <div className="card-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Users size={16} color="var(--teal)" />
                <h2>Team Members ({owners.length})</h2>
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
                  <span className="badge badge-neutral">{o.role}</span>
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
                <div className="sub-text">
                  Engine: <strong>SQLite (node:sqlite WAL)</strong> · {health.counts.contacts}{' '}
                  contacts · {health.counts.companies} companies · {health.counts.deals} deals ·{' '}
                  {health.counts.tickets} tickets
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
                  <div style={{ fontWeight: 600, fontSize: 13 }}>Reset Demo Workspace</div>
                  <div className="sub-text">Restore clean seeded companies, deals, and timelines</div>
                </div>
                <button
                  id="btn-reset-demo"
                  type="button"
                  className="btn btn-danger btn-sm"
                  disabled={resetting}
                  onClick={handleResetDemo}
                >
                  <RotateCcw size={13} />
                  <span>{resetting ? 'Resetting...' : 'Reset Demo Data'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

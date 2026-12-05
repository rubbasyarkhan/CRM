import { ArrowRight, Play, Plus, Trash2, Zap } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Workflow } from '../../shared/types.ts'
import { api } from '../api.ts'
import { formatRelativeTime } from '../utils.ts'

interface AutomationPageProps {
  refreshKey: number
  onCreateWorkflow: () => void
  onChanged: (msg: string) => void
}

function triggerLabel(wf: Workflow): string {
  if (wf.trigger_type === 'contact_lifecycle') {
    return `Contact Lifecycle = ${wf.trigger_value.toUpperCase()}`
  }
  if (wf.trigger_type === 'deal_stage') {
    return `Deal Stage = ${wf.trigger_value.replace(/_/g, ' ')}`
  }
  return `Ticket Priority = ${wf.trigger_value}`
}

function actionLabel(wf: Workflow): string {
  if (wf.action_type === 'create_task') return `Create Task: "${wf.action_config}"`
  if (wf.action_type === 'log_activity') return `Log Note: "${wf.action_config}"`
  return `Set Lead Status → ${wf.action_config}`
}

export function AutomationPage({
  refreshKey,
  onCreateWorkflow,
  onChanged,
}: AutomationPageProps) {
  const [workflows, setWorkflows] = useState<Workflow[]>([])
  const [runningId, setRunningId] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const rows = await api.getWorkflows()
        if (active) setWorkflows(rows)
      } catch (err) {
        console.error('Failed to load workflows:', err)
      } finally {
        if (active) setLoading(false)
      }
    })()
    return () => {
      active = false
    }
  }, [refreshKey])

  async function toggleActive(wf: Workflow) {
    const next = wf.is_active ? 0 : 1
    const updated = await api.updateWorkflow(wf.id, { is_active: next })
    setWorkflows((prev) => prev.map((w) => (w.id === wf.id ? updated : w)))
    onChanged(`Workflow "${wf.name}" ${next ? 'activated' : 'paused'}`)
  }

  async function runNow(wf: Workflow) {
    setRunningId(wf.id)
    try {
      const res = await api.runWorkflow(wf.id)
      setWorkflows((prev) => prev.map((w) => (w.id === wf.id ? res.workflow : w)))
      onChanged(res.summary)
    } finally {
      setRunningId(null)
    }
  }

  async function deleteWf(id: number) {
    await api.deleteWorkflow(id)
    setWorkflows((prev) => prev.filter((w) => w.id !== id))
    onChanged('Workflow removed')
  }

  return (
    <div>
      <div className="page-header">
        <div className="page-title-group">
          <h1>Operations Hub — Workflow Automation</h1>
          <p className="page-subtitle">
            Automate SDR follow-ups, legal review checklists, ticket escalations, and lead routing
          </p>
        </div>
        <div className="page-actions">
          <button
            id="btn-new-workflow"
            type="button"
            className="btn btn-primary"
            onClick={onCreateWorkflow}
          >
            <Plus size={16} />
            <span>Create Workflow</span>
          </button>
        </div>
      </div>

      {loading ? (
        <div className="card empty-state">Loading automation workflows...</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {workflows.map((wf) => (
            <div key={wf.id} className="card">
              <div className="card-header">
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <div
                    className="kpi-icon"
                    style={{
                      background: wf.is_active ? 'var(--emerald-soft)' : '#edf2f7',
                      color: wf.is_active ? 'var(--emerald)' : 'var(--text-muted)',
                    }}
                  >
                    <Zap size={17} />
                  </div>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <h3>{wf.name}</h3>
                      <span className={`badge ${wf.is_active ? 'badge-emerald' : 'badge-neutral'}`}>
                        {wf.is_active ? 'Active' : 'Paused'}
                      </span>
                    </div>
                    <div className="sub-text">{wf.description}</div>
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <button
                    type="button"
                    className={`switch-toggle ${wf.is_active ? 'on' : ''}`}
                    onClick={() => toggleActive(wf)}
                    aria-label={wf.is_active ? 'Pause workflow' : 'Activate workflow'}
                    title={wf.is_active ? 'Pause workflow' : 'Activate workflow'}
                  >
                    <span className="switch-knob" />
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={runningId === wf.id}
                    onClick={() => runNow(wf)}
                  >
                    <Play size={13} />
                    <span>{runningId === wf.id ? 'Running...' : 'Run Now'}</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon"
                    onClick={() => deleteWf(wf.id)}
                    title="Delete workflow"
                  >
                    <Trash2 size={14} color="var(--text-muted)" />
                  </button>
                </div>
              </div>

              <div className="card-body">
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    flexWrap: 'wrap',
                    padding: '12px 14px',
                    background: 'var(--bg-surface-subtle)',
                    borderRadius: 8,
                    border: '1px solid var(--border-subtle)',
                    marginBottom: 14,
                  }}
                >
                  <span className="badge badge-teal">WHEN</span>
                  <strong style={{ fontSize: 13 }}>{triggerLabel(wf)}</strong>
                  <ArrowRight size={15} color="var(--text-muted)" />
                  <span className="badge badge-coral">THEN</span>
                  <strong style={{ fontSize: 13 }}>{actionLabel(wf)}</strong>
                  <span className="sub-text" style={{ marginLeft: 'auto' }}>
                    {wf.run_count} execution{wf.run_count === 1 ? '' : 's'}
                    {wf.last_run_at ? ` · Last run ${formatRelativeTime(wf.last_run_at)}` : ''}
                  </span>
                </div>

                {wf.recent_runs && wf.recent_runs.length > 0 && (
                  <div>
                    <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-muted)', marginBottom: 6 }}>
                      RECENT EXECUTIONS
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {wf.recent_runs.slice(0, 3).map((run) => (
                        <div
                          key={run.id}
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            gap: 12,
                            fontSize: 12.5,
                            color: 'var(--text-secondary)',
                          }}
                        >
                          <span>{run.summary}</span>
                          <span className="sub-text" style={{ whiteSpace: 'nowrap' }}>
                            {formatRelativeTime(run.executed_at)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

import {
  Building2,
  Calendar,
  Download,
  Kanban,
  List,
  Plus,
  Search,
  User,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Deal, PipelineStage } from '../../shared/types.ts'
import { api } from '../api.ts'
import type { DrawerTarget } from '../components/RecordDrawer.tsx'
import {
  formatCompactCurrency,
  formatCurrency,
  initials,
  priorityBadgeClass,
} from '../utils.ts'

interface DealsPageProps {
  stages: PipelineStage[]
  refreshKey: number
  onOpenRecord: (target: DrawerTarget) => void
  onCreateDeal: () => void
  onChanged: (msg: string) => void
}

export function DealsPage({
  stages,
  refreshKey,
  onOpenRecord,
  onCreateDeal,
  onChanged,
}: DealsPageProps) {
  const [deals, setDeals] = useState<Deal[]>([])
  const [search, setSearch] = useState('')
  const [viewMode, setViewMode] = useState<'board' | 'list'>('board')
  const [dragDealId, setDragDealId] = useState<number | null>(null)
  const [dragOverStage, setDragOverStage] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const rows = await api.getDeals({ search })
        if (active) setDeals(rows)
      } catch (err) {
        console.error('Failed to load deals:', err)
      } finally {
        if (active) setLoading(false)
      }
    })()
    return () => {
      active = false
    }
  }, [search, refreshKey])

  async function moveDealToStage(dealId: number, targetStage: string) {
    const deal = deals.find((d) => d.id === dealId)
    if (!deal || deal.stage === targetStage) return

    const stageObj = stages.find((s) => s.key === targetStage)
    // Optimistic UI update
    setDeals((prev) =>
      prev.map((d) =>
        d.id === dealId
          ? {
              ...d,
              stage: targetStage,
              stage_label: stageObj?.label ?? targetStage,
              stage_probability: stageObj?.probability ?? d.stage_probability,
              stage_color: stageObj?.color ?? d.stage_color,
            }
          : d
      )
    )

    try {
      await api.updateDeal(dealId, { stage: targetStage })
      onChanged(`Moved "${deal.title}" → ${stageObj?.label ?? targetStage}`)
    } catch {
      onChanged('Failed to move deal stage')
    }
  }

  const totalOpen = deals
    .filter((d) => d.stage !== 'closed_won' && d.stage !== 'closed_lost')
    .reduce((acc, d) => acc + d.amount, 0)

  const totalWeighted = deals
    .filter((d) => d.stage !== 'closed_won' && d.stage !== 'closed_lost')
    .reduce((acc, d) => {
      const prob = stages.find((s) => s.key === d.stage)?.probability ?? 50
      return acc + d.amount * (prob / 100)
    }, 0)

  return (
    <div>
      <div className="page-header">
        <div className="page-title-group">
          <h1>Deals Pipeline</h1>
          <p className="page-subtitle tabular">
            Open Pipeline: <strong>{formatCurrency(totalOpen)}</strong> · Weighted Forecast:{' '}
            <strong>{formatCurrency(Math.round(totalWeighted))}</strong> · Drag cards to move stages
          </p>
        </div>
        <div className="page-actions">
          <div className="segmented-control">
            <button
              id="btn-deals-board"
              type="button"
              className={`segmented-btn ${viewMode === 'board' ? 'active' : ''}`}
              onClick={() => setViewMode('board')}
            >
              <Kanban size={14} />
              <span>Board</span>
            </button>
            <button
              id="btn-deals-list"
              type="button"
              className={`segmented-btn ${viewMode === 'list' ? 'active' : ''}`}
              onClick={() => setViewMode('list')}
            >
              <List size={14} />
              <span>List</span>
            </button>
          </div>
          <a
            href="/api/deals/export.csv"
            className="btn btn-secondary"
            style={{ textDecoration: 'none' }}
          >
            <Download size={15} />
            <span>Export CSV</span>
          </a>
          <button
            id="btn-new-deal"
            type="button"
            className="btn btn-primary"
            onClick={onCreateDeal}
          >
            <Plus size={16} />
            <span>Create Deal</span>
          </button>
        </div>
      </div>

      <div style={{ marginBottom: 14, display: 'flex', alignItems: 'center', gap: 12 }}>
        <div className="search-input-wrap" style={{ maxWidth: 360 }}>
          <Search size={15} />
          <input
            id="input-search-deals"
            className="input"
            placeholder="Filter deals by title, company, or contact..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      {loading ? (
        <div className="card empty-state">Loading sales pipeline...</div>
      ) : viewMode === 'board' ? (
        <div className="kanban-board">
          {stages.map((stage) => {
            const colDeals = deals.filter((d) => d.stage === stage.key)
            const colSum = colDeals.reduce((acc, d) => acc + d.amount, 0)
            const colWeighted = Math.round(colSum * (stage.probability / 100))

            return (
              <div
                key={stage.key}
                className={`kanban-column ${dragOverStage === stage.key ? 'drag-over' : ''}`}
                onDragOver={(e) => {
                  e.preventDefault()
                  setDragOverStage(stage.key)
                }}
                onDragLeave={() => {
                  if (dragOverStage === stage.key) setDragOverStage(null)
                }}
                onDrop={(e) => {
                  e.preventDefault()
                  setDragOverStage(null)
                  const rawId = e.dataTransfer.getData('text/plain')
                  const droppedId = rawId ? Number(rawId) : dragDealId
                  if (droppedId) {
                    moveDealToStage(droppedId, stage.key)
                  }
                  setDragDealId(null)
                }}
              >
                <div className="kanban-col-header" style={{ borderTopColor: stage.color }}>
                  <div className="kanban-col-title-row">
                    <span className="kanban-col-title">{stage.label}</span>
                    <span className="kanban-col-count">{colDeals.length}</span>
                  </div>
                  <div className="kanban-col-totals tabular">
                    <strong>{formatCompactCurrency(colSum)}</strong>
                    <span>
                      {stage.probability}% · Wtd {formatCompactCurrency(colWeighted)}
                    </span>
                  </div>
                </div>

                <div className="kanban-cards">
                  {colDeals.length === 0 ? (
                    <div
                      style={{
                        textAlign: 'center',
                        padding: '22px 10px',
                        fontSize: 12,
                        color: 'var(--text-muted)',
                        border: '1px dashed #cbd6e2',
                        borderRadius: 8,
                      }}
                    >
                      Drop deals here
                    </div>
                  ) : (
                    colDeals.map((deal) => (
                      <div
                        key={deal.id}
                        className="kanban-card"
                        draggable
                        onDragStart={(e) => {
                          setDragDealId(deal.id)
                          e.dataTransfer.setData('text/plain', String(deal.id))
                        }}
                        onDragEnd={() => {
                          setDragDealId(null)
                          setDragOverStage(null)
                        }}
                        onClick={() => onOpenRecord({ type: 'deal', id: deal.id })}
                      >
                        <div className="kanban-card-title">{deal.title}</div>
                        <div className="kanban-card-amount tabular">
                          {formatCurrency(deal.amount)}
                        </div>
                        <div className="kanban-card-meta">
                          {deal.company_name && (
                            <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                              <Building2 size={12} /> {deal.company_name}
                            </span>
                          )}
                          {deal.contact_name && (
                            <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                              <User size={12} /> {deal.contact_name}
                            </span>
                          )}
                          <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                            <Calendar size={12} /> Close {deal.close_date}
                          </span>
                        </div>
                        <div className="kanban-card-footer">
                          <span className={`badge ${priorityBadgeClass(deal.priority)}`}>
                            {deal.priority}
                          </span>
                          <div
                            className="avatar-circle sm"
                            style={{ background: deal.owner_color || '#0091ae' }}
                            title={deal.owner_name || 'Unassigned'}
                          >
                            {initials(deal.owner_name)}
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )
          })}
        </div>
      ) : (
        <div className="card">
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Deal Name</th>
                  <th>Amount</th>
                  <th>Stage</th>
                  <th>Priority</th>
                  <th>Company</th>
                  <th>Close Date</th>
                  <th>Owner</th>
                </tr>
              </thead>
              <tbody>
                {deals.map((deal) => (
                  <tr
                    key={deal.id}
                    onClick={() => onOpenRecord({ type: 'deal', id: deal.id })}
                  >
                    <td className="record-link">{deal.title}</td>
                    <td className="tabular" style={{ fontWeight: 700 }}>
                      {formatCurrency(deal.amount)}
                    </td>
                    <td>
                      <select
                        className="select"
                        style={{ padding: '4px 8px', width: 'auto', fontSize: 12.5 }}
                        value={deal.stage}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => moveDealToStage(deal.id, e.target.value)}
                      >
                        {stages.map((s) => (
                          <option key={s.key} value={s.key}>
                            {s.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <span className={`badge ${priorityBadgeClass(deal.priority)}`}>
                        {deal.priority}
                      </span>
                    </td>
                    <td>{deal.company_name || '—'}</td>
                    <td className="tabular">{deal.close_date}</td>
                    <td>{deal.owner_name || 'Unassigned'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}

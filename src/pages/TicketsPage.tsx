import { Building2, Kanban, List, Plus, Search, User } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Ticket, TicketStatus } from '../../shared/types.ts'
import { api } from '../api.ts'
import type { DrawerTarget } from '../components/RecordDrawer.tsx'
import {
  formatRelativeTime,
  initials,
  priorityBadgeClass,
  TICKET_STATUSES,
  ticketStatusLabel,
} from '../utils.ts'

interface TicketsPageProps {
  refreshKey: number
  onOpenRecord: (target: DrawerTarget) => void
  onCreateTicket: () => void
  onChanged: (msg: string) => void
}

export function TicketsPage({
  refreshKey,
  onOpenRecord,
  onCreateTicket,
  onChanged,
}: TicketsPageProps) {
  const [tickets, setTickets] = useState<Ticket[]>([])
  const [search, setSearch] = useState('')
  const [priority, setPriority] = useState('all')
  const [viewMode, setViewMode] = useState<'board' | 'list'>('board')
  const [dragId, setDragId] = useState<number | null>(null)
  const [dragCol, setDragCol] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const rows = await api.getTickets({ search, priority })
        if (active) setTickets(rows)
      } catch (err) {
        console.error('Failed to load tickets:', err)
      } finally {
        if (active) setLoading(false)
      }
    })()
    return () => {
      active = false
    }
  }, [search, priority, refreshKey])

  async function moveTicket(id: number, nextStatus: TicketStatus) {
    const tk = tickets.find((t) => t.id === id)
    if (!tk || tk.status === nextStatus) return
    setTickets((prev) => prev.map((t) => (t.id === id ? { ...t, status: nextStatus } : t)))
    await api.updateTicket(id, { status: nextStatus })
    onChanged(`Ticket #${id} moved to ${ticketStatusLabel(nextStatus)}`)
  }

  return (
    <div>
      <div className="page-header">
        <div className="page-title-group">
          <h1>Service Hub — Support Tickets</h1>
          <p className="page-subtitle">
            Track customer issues, SLA urgency, and resolution stages across accounts
          </p>
        </div>
        <div className="page-actions">
          <div className="segmented-control">
            <button
              type="button"
              className={`segmented-btn ${viewMode === 'board' ? 'active' : ''}`}
              onClick={() => setViewMode('board')}
            >
              <Kanban size={14} />
              <span>Board</span>
            </button>
            <button
              type="button"
              className={`segmented-btn ${viewMode === 'list' ? 'active' : ''}`}
              onClick={() => setViewMode('list')}
            >
              <List size={14} />
              <span>List</span>
            </button>
          </div>
          <button
            id="btn-new-ticket"
            type="button"
            className="btn btn-primary"
            onClick={onCreateTicket}
          >
            <Plus size={16} />
            <span>Create Ticket</span>
          </button>
        </div>
      </div>

      <div style={{ marginBottom: 14, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <div className="search-input-wrap" style={{ maxWidth: 340 }}>
          <Search size={15} />
          <input
            className="input"
            placeholder="Search tickets by subject or company..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <select
          className="select compact"
          value={priority}
          onChange={(e) => setPriority(e.target.value)}
        >
          <option value="all">All Priorities</option>
          <option value="urgent">Urgent</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </select>
      </div>

      {loading ? (
        <div className="card empty-state">Loading support tickets...</div>
      ) : viewMode === 'board' ? (
        <div className="kanban-board">
          {TICKET_STATUSES.map((col) => {
            const colTickets = tickets.filter((t) => t.status === col.key)
            return (
              <div
                key={col.key}
                className={`kanban-column ${dragCol === col.key ? 'drag-over' : ''}`}
                style={{ flex: '1 0 265px' }}
                onDragOver={(e) => {
                  e.preventDefault()
                  setDragCol(col.key)
                }}
                onDragLeave={() => {
                  if (dragCol === col.key) setDragCol(null)
                }}
                onDrop={(e) => {
                  e.preventDefault()
                  setDragCol(null)
                  const raw = e.dataTransfer.getData('text/plain')
                  const dropped = raw ? Number(raw) : dragId
                  if (dropped) moveTicket(dropped, col.key)
                  setDragId(null)
                }}
              >
                <div className="kanban-col-header" style={{ borderTopColor: col.color }}>
                  <div className="kanban-col-title-row">
                    <span className="kanban-col-title">{col.label}</span>
                    <span className="kanban-col-count">{colTickets.length}</span>
                  </div>
                </div>
                <div className="kanban-cards">
                  {colTickets.map((tk) => (
                    <div
                      key={tk.id}
                      className="kanban-card"
                      draggable
                      onDragStart={(e) => {
                        setDragId(tk.id)
                        e.dataTransfer.setData('text/plain', String(tk.id))
                      }}
                      onDragEnd={() => {
                        setDragId(null)
                        setDragCol(null)
                      }}
                      onClick={() => onOpenRecord({ type: 'ticket', id: tk.id })}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                        <span className="sub-text">#{tk.id} · {tk.category}</span>
                        <span className={`badge ${priorityBadgeClass(tk.priority)}`}>
                          {tk.priority}
                        </span>
                      </div>
                      <div className="kanban-card-title">{tk.subject}</div>
                      <div className="kanban-card-meta">
                        {tk.company_name && (
                          <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                            <Building2 size={12} /> {tk.company_name}
                          </span>
                        )}
                        {tk.contact_name && (
                          <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                            <User size={12} /> {tk.contact_name}
                          </span>
                        )}
                      </div>
                      <div className="kanban-card-footer">
                        <span>{formatRelativeTime(tk.updated_at)}</span>
                        <div
                          className="avatar-circle sm"
                          style={{ background: tk.owner_color || '#d97706' }}
                          title={tk.owner_name || 'Unassigned'}
                        >
                          {initials(tk.owner_name)}
                        </div>
                      </div>
                    </div>
                  ))}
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
                  <th>Ticket</th>
                  <th>Status</th>
                  <th>Priority</th>
                  <th>Company</th>
                  <th>Contact</th>
                  <th>Owner</th>
                  <th>Updated</th>
                </tr>
              </thead>
              <tbody>
                {tickets.map((tk) => (
                  <tr
                    key={tk.id}
                    onClick={() => onOpenRecord({ type: 'ticket', id: tk.id })}
                  >
                    <td>
                      <div className="record-link">{tk.subject}</div>
                      <div className="sub-text">#{tk.id} · {tk.category}</div>
                    </td>
                    <td>
                      <select
                        className="select"
                        style={{ padding: '4px 8px', width: 'auto', fontSize: 12.5 }}
                        value={tk.status}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => moveTicket(tk.id, e.target.value as TicketStatus)}
                      >
                        {TICKET_STATUSES.map((s) => (
                          <option key={s.key} value={s.key}>
                            {s.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <span className={`badge ${priorityBadgeClass(tk.priority)}`}>
                        {tk.priority}
                      </span>
                    </td>
                    <td>{tk.company_name || '—'}</td>
                    <td>{tk.contact_name || '—'}</td>
                    <td>{tk.owner_name || 'Unassigned'}</td>
                    <td className="sub-text">{formatRelativeTime(tk.updated_at)}</td>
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

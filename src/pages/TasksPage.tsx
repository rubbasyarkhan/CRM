import { Calendar, CheckSquare, Mail, Phone, Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Task } from '../../shared/types.ts'
import { api } from '../api.ts'
import type { DrawerTarget } from '../components/RecordDrawer.tsx'
import { priorityBadgeClass } from '../utils.ts'

interface TasksPageProps {
  refreshKey: number
  onOpenRecord: (target: DrawerTarget) => void
  onCreateTask: () => void
  onChanged: (msg: string) => void
}

const TASK_FILTERS = [
  { key: 'all', label: 'All Tasks' },
  { key: 'open', label: 'Open' },
  { key: 'today', label: 'Due Today' },
  { key: 'overdue', label: 'Overdue' },
  { key: 'completed', label: 'Completed' },
]

function TaskTypeIcon({ type }: { type: Task['type'] }) {
  if (type === 'call') return <Phone size={14} color="var(--emerald)" />
  if (type === 'email') return <Mail size={14} color="var(--teal)" />
  if (type === 'meeting') return <Calendar size={14} color="var(--indigo)" />
  return <CheckSquare size={14} color="var(--brand)" />
}

export function TasksPage({
  refreshKey,
  onOpenRecord,
  onCreateTask,
  onChanged,
}: TasksPageProps) {
  const [tasks, setTasks] = useState<Task[]>([])
  const [filter, setFilter] = useState('open')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const rows = await api.getTasks(filter)
        if (active) setTasks(rows)
      } catch (err) {
        console.error('Failed to load tasks:', err)
      } finally {
        if (active) setLoading(false)
      }
    })()
    return () => {
      active = false
    }
  }, [filter, refreshKey])

  async function toggleTask(tk: Task) {
    const next = tk.completed ? 0 : 1
    setTasks((prev) => prev.map((t) => (t.id === tk.id ? { ...t, completed: next } : t)))
    await api.updateTask(tk.id, { completed: next })
    onChanged(next ? 'Task completed' : 'Task reopened')
  }

  async function removeTask(id: number) {
    await api.deleteTask(id)
    setTasks((prev) => prev.filter((t) => t.id !== id))
    onChanged('Task deleted')
  }

  const todayStr = new Date().toISOString().slice(0, 10)

  return (
    <div>
      <div className="page-header">
        <div className="page-title-group">
          <h1>Tasks Queue</h1>
          <p className="page-subtitle">
            Execute daily calls, follow-up emails, meetings, and deal closing checklists
          </p>
        </div>
        <div className="page-actions">
          <button
            id="btn-new-task"
            type="button"
            className="btn btn-primary"
            onClick={onCreateTask}
          >
            <Plus size={16} />
            <span>Create Task</span>
          </button>
        </div>
      </div>

      <div className="card">
        <div className="toolbar">
          <div className="segmented-control">
            {TASK_FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                className={`segmented-btn ${filter === f.key ? 'active' : ''}`}
                onClick={() => setFilter(f.key)}
              >
                {f.label}
              </button>
            ))}
          </div>
          <span className="sub-text">{tasks.length} tasks shown</span>
        </div>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th style={{ width: 42 }}>Done</th>
                <th>Task</th>
                <th>Type</th>
                <th>Priority</th>
                <th>Associated Record</th>
                <th>Due Date</th>
                <th>Owner</th>
                <th style={{ width: 52 }} />
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={8} className="empty-state">
                    Loading task queue...
                  </td>
                </tr>
              ) : tasks.length === 0 ? (
                <tr>
                  <td colSpan={8} className="empty-state">
                    No tasks in this queue.
                  </td>
                </tr>
              ) : (
                tasks.map((tk) => {
                  const isOverdue = !tk.completed && tk.due_date < todayStr
                  return (
                    <tr key={tk.id} style={{ cursor: 'default' }}>
                      <td>
                        <input
                          type="checkbox"
                          checked={Boolean(tk.completed)}
                          onChange={() => toggleTask(tk)}
                          style={{ width: 17, height: 17, accentColor: 'var(--emerald)', cursor: 'pointer' }}
                        />
                      </td>
                      <td
                        style={{
                          fontWeight: 600,
                          textDecoration: tk.completed ? 'line-through' : 'none',
                          color: tk.completed ? 'var(--text-muted)' : 'var(--text-primary)',
                        }}
                      >
                        {tk.title}
                      </td>
                      <td>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, textTransform: 'capitalize' }}>
                          <TaskTypeIcon type={tk.type} />
                          {tk.type}
                        </span>
                      </td>
                      <td>
                        <span className={`badge ${priorityBadgeClass(tk.priority)}`}>
                          {tk.priority}
                        </span>
                      </td>
                      <td>
                        {tk.deal_id && tk.deal_title ? (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            style={{ padding: '2px 6px', color: 'var(--teal)' }}
                            onClick={() => onOpenRecord({ type: 'deal', id: tk.deal_id! })}
                          >
                            {tk.deal_title}
                          </button>
                        ) : tk.contact_id && tk.contact_name ? (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            style={{ padding: '2px 6px', color: 'var(--teal)' }}
                            onClick={() => onOpenRecord({ type: 'contact', id: tk.contact_id! })}
                          >
                            {tk.contact_name}
                          </button>
                        ) : (
                          <span className="sub-text">—</span>
                        )}
                      </td>
                      <td
                        className="tabular"
                        style={{
                          color: isOverdue ? 'var(--crimson)' : 'var(--text-primary)',
                          fontWeight: isOverdue ? 700 : 500,
                        }}
                      >
                        {tk.due_date}
                        {isOverdue ? ' (Overdue)' : ''}
                      </td>
                      <td>{tk.owner_name || 'Unassigned'}</td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon"
                          onClick={() => removeTask(tk.id)}
                          title="Delete task"
                        >
                          <Trash2 size={15} color="var(--text-muted)" />
                        </button>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

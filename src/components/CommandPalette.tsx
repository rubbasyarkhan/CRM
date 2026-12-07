import { Building2, CheckSquare, Kanban, LifeBuoy, Search, Users, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { SearchResults } from '../../shared/types.ts'
import { api } from '../api.ts'
import { formatCurrency } from '../utils.ts'
import type { DrawerTarget } from './RecordDrawer.tsx'

interface CommandPaletteProps {
  open: boolean
  onClose: () => void
  onSelectRecord: (target: DrawerTarget) => void
  onJumpToTasks: () => void
}

export function CommandPalette({
  open,
  onClose,
  onSelectRecord,
  onJumpToTasks,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<SearchResults | null>(null)
  const [loading, setLoading] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 20)
    } else {
      setQuery('')
      setResults(null)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const trimmed = query.trim()
    if (!trimmed) {
      setResults(null)
      return
    }
    const timer = setTimeout(async () => {
      setLoading(true)
      try {
        const data = await api.search(trimmed)
        setResults(data)
      } finally {
        setLoading(false)
      }
    }, 160)
    return () => clearTimeout(timer)
  }, [query, open])

  if (!open) return null

  const hasResults =
    results &&
    (results.contacts.length > 0 ||
      results.companies.length > 0 ||
      results.deals.length > 0 ||
      results.tickets.length > 0 ||
      results.tasks.length > 0)

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="cmd-panel" onClick={(e) => e.stopPropagation()}>
        <div className="cmd-input-row">
          <Search size={18} color="var(--text-muted)" />
          <input
            ref={inputRef}
            id="cmd-palette-input"
            className="cmd-input"
            placeholder="Type to search contacts, companies, deals, tickets, or tasks..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose()
            }}
          />
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={onClose}
            aria-label="Close search"
          >
            <X size={16} />
          </button>
        </div>

        <div className="cmd-results">
          {!query.trim() && (
            <div className="empty-state" style={{ padding: '28px 16px' }}>
              Start typing a name, company domain, deal title, or ticket subject.
            </div>
          )}

          {loading && (
            <div className="empty-state" style={{ padding: '24px 16px' }}>
              Searching CRM records...
            </div>
          )}

          {!loading && query.trim() && !hasResults && (
            <div className="empty-state" style={{ padding: '28px 16px' }}>
              No matching records found for "{query}".
            </div>
          )}

          {results && results.contacts.length > 0 && (
            <div>
              <div className="cmd-group-title">Contacts</div>
              {results.contacts.map((c) => (
                <button
                  key={`c-${c.id}`}
                  className="cmd-item"
                  onClick={() => {
                    onSelectRecord({ type: 'contact', id: c.id })
                    onClose()
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <Users size={15} color="var(--teal)" />
                    <div>
                      <div style={{ fontWeight: 600 }}>
                        {[c.first_name, c.last_name].filter(Boolean).join(' ')}
                      </div>
                      <div className="sub-text">
                        {c.email} {c.company_name ? `· ${c.company_name}` : ''}
                      </div>
                    </div>
                  </div>
                  <span className="badge badge-neutral">{c.lifecycle_stage}</span>
                </button>
              ))}
            </div>
          )}

          {results && results.companies.length > 0 && (
            <div>
              <div className="cmd-group-title">Companies</div>
              {results.companies.map((co) => (
                <button
                  key={`co-${co.id}`}
                  className="cmd-item"
                  onClick={() => {
                    onSelectRecord({ type: 'company', id: co.id })
                    onClose()
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <Building2 size={15} color="var(--indigo)" />
                    <div>
                      <div style={{ fontWeight: 600 }}>{co.name}</div>
                      <div className="sub-text">
                        {co.domain} · {co.industry}
                      </div>
                    </div>
                  </div>
                  <span className="badge badge-neutral">{co.city}</span>
                </button>
              ))}
            </div>
          )}

          {results && results.deals.length > 0 && (
            <div>
              <div className="cmd-group-title">Deals</div>
              {results.deals.map((d) => (
                <button
                  key={`d-${d.id}`}
                  className="cmd-item"
                  onClick={() => {
                    onSelectRecord({ type: 'deal', id: d.id })
                    onClose()
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <Kanban size={15} color="var(--brand)" />
                    <div>
                      <div style={{ fontWeight: 600 }}>{d.title}</div>
                      <div className="sub-text">{d.company_name ?? 'No company'}</div>
                    </div>
                  </div>
                  <strong className="tabular">{formatCurrency(d.amount)}</strong>
                </button>
              ))}
            </div>
          )}

          {results && results.tickets.length > 0 && (
            <div>
              <div className="cmd-group-title">Tickets</div>
              {results.tickets.map((t) => (
                <button
                  key={`t-${t.id}`}
                  className="cmd-item"
                  onClick={() => {
                    onSelectRecord({ type: 'ticket', id: t.id })
                    onClose()
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <LifeBuoy size={15} color="var(--amber)" />
                    <div>
                      <div style={{ fontWeight: 600 }}>{t.subject}</div>
                      <div className="sub-text">{t.company_name ?? t.category}</div>
                    </div>
                  </div>
                  <span className="badge badge-amber">{t.priority}</span>
                </button>
              ))}
            </div>
          )}

          {results && results.tasks.length > 0 && (
            <div>
              <div className="cmd-group-title">Tasks</div>
              {results.tasks.map((tk) => (
                <button
                  key={`tk-${tk.id}`}
                  className="cmd-item"
                  onClick={() => {
                    onJumpToTasks()
                    onClose()
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <CheckSquare size={15} color="var(--emerald)" />
                    <div>
                      <div style={{ fontWeight: 600 }}>{tk.title}</div>
                      <div className="sub-text">Due {tk.due_date}</div>
                    </div>
                  </div>
                  <span className="badge badge-neutral">{tk.type}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

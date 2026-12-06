import { Download, Plus, Search, Upload } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Contact } from '../../shared/types.ts'
import { api } from '../api.ts'
import type { DrawerTarget } from '../components/RecordDrawer.tsx'
import {
  formatRelativeTime,
  initials,
  LIFECYCLE_STAGES,
  lifecycleBadgeClass,
  lifecycleLabel,
} from '../utils.ts'

interface ContactsPageProps {
  refreshKey: number
  onOpenRecord: (target: DrawerTarget) => void
  onCreateContact: () => void
  onImportCsv: () => void
}

export function ContactsPage({
  refreshKey,
  onOpenRecord,
  onCreateContact,
  onImportCsv,
}: ContactsPageProps) {
  const [contacts, setContacts] = useState<Contact[]>([])
  const [search, setSearch] = useState('')
  const [lifecycle, setLifecycle] = useState('all')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const rows = await api.getContacts({ search, lifecycle })
        if (active) setContacts(rows)
      } catch (err) {
        console.error('Failed to load contacts:', err)
      } finally {
        if (active) setLoading(false)
      }
    })()
    return () => {
      active = false
    }
  }, [search, lifecycle, refreshKey])

  return (
    <div>
      <div className="page-header">
        <div className="page-title-group">
          <h1>Contacts</h1>
          <p className="page-subtitle">
            {contacts.length} contact{contacts.length === 1 ? '' : 's'} across your unified CRM directory
          </p>
        </div>
        <div className="page-actions">
          <button
            id="btn-import-csv"
            type="button"
            className="btn btn-secondary"
            onClick={onImportCsv}
          >
            <Upload size={15} />
            <span>Import CSV</span>
          </button>
          <a
            href="/api/contacts/export.csv"
            className="btn btn-secondary"
            style={{ textDecoration: 'none' }}
          >
            <Download size={15} />
            <span>Export CSV</span>
          </a>
          <button
            id="btn-new-contact"
            type="button"
            className="btn btn-primary"
            onClick={onCreateContact}
          >
            <Plus size={16} />
            <span>Create Contact</span>
          </button>
        </div>
      </div>

      <div className="card">
        <div className="toolbar">
          <div className="toolbar-left">
            <div className="search-input-wrap">
              <Search size={15} />
              <input
                id="input-search-contacts"
                className="input"
                placeholder="Search name, email, title, or company..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            <select
              id="select-contact-lifecycle"
              className="select compact"
              value={lifecycle}
              onChange={(e) => setLifecycle(e.target.value)}
            >
              <option value="all">All Lifecycle Stages</option>
              {LIFECYCLE_STAGES.map((st) => (
                <option key={st} value={st}>
                  {lifecycleLabel(st)}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Contact</th>
                <th>Company</th>
                <th>Lifecycle Stage</th>
                <th>Lead Status</th>
                <th>Owner</th>
                <th>Source</th>
                <th>Updated</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={7} className="empty-state">
                    Loading contacts...
                  </td>
                </tr>
              ) : contacts.length === 0 ? (
                <tr>
                  <td colSpan={7} className="empty-state">
                    No contacts match your current filters.
                  </td>
                </tr>
              ) : (
                contacts.map((c) => (
                  <tr
                    key={c.id}
                    onClick={() => onOpenRecord({ type: 'contact', id: c.id })}
                  >
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <div
                          className="avatar-circle"
                          style={{ background: c.owner_color || '#0091ae' }}
                        >
                          {initials(`${c.first_name} ${c.last_name}`)}
                        </div>
                        <div>
                          <div className="record-link">
                            {c.first_name} {c.last_name}
                          </div>
                          <div className="sub-text">
                            {c.job_title ? `${c.job_title} · ` : ''}
                            {c.email}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td>{c.company_name || <span className="sub-text">—</span>}</td>
                    <td>
                      <span className={`badge ${lifecycleBadgeClass(c.lifecycle_stage)}`}>
                        {lifecycleLabel(c.lifecycle_stage)}
                      </span>
                    </td>
                    <td>
                      <span className="badge badge-neutral">
                        {c.lead_status.replace('_', ' ')}
                      </span>
                    </td>
                    <td>{c.owner_name || 'Unassigned'}</td>
                    <td style={{ color: 'var(--text-secondary)' }}>{c.source}</td>
                    <td className="sub-text">{formatRelativeTime(c.updated_at)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

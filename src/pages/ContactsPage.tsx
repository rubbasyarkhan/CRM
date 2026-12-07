import { Download, Flame, Plus, Search, Upload } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Contact } from '../../shared/types.ts'
import { api } from '../api.ts'
import type { DrawerTarget } from '../components/RecordDrawer.tsx'
import {
  formatRelativeTime,
  formSourceBadgeClass,
  formSourceLabel,
  initials,
  leadTypeBadgeClass,
  leadTypeLabel,
  LIFECYCLE_STAGES,
  lifecycleBadgeClass,
  lifecycleLabel,
  trafficSourceBadgeClass,
  trafficSourceLabel,
} from '../utils.ts'

interface ContactsPageProps {
  refreshKey: number
  onOpenRecord: (target: DrawerTarget) => void
  onCreateContact: () => void
  onImportCsv: () => void
}

function scoreBadge(score: number): { label: string; cls: string } {
  if (score >= 70) return { label: `Hot · ${score}`, cls: 'badge-coral' }
  if (score >= 45) return { label: `Warm · ${score}`, cls: 'badge-amber' }
  return { label: `Cold · ${score}`, cls: 'badge-neutral' }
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
  const [leadType, setLeadType] = useState('all')
  const [trafficSource, setTrafficSource] = useState('all')
  const [formSource, setFormSource] = useState('all')
  const [hotOnly, setHotOnly] = useState(false)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const rows = await api.getContacts({
          search,
          lifecycle,
          minScore: hotOnly ? 70 : undefined,
          leadType,
          trafficSource,
          formSource,
        })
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
  }, [search, lifecycle, leadType, trafficSource, formSource, hotOnly, refreshKey])

  return (
    <div>
      <div className="page-header">
        <div className="page-title-group">
          <h1>Contacts & Lead Scoring</h1>
          <p className="page-subtitle">
            {contacts.length} contact{contacts.length === 1 ? '' : 's'} with automatic 0–100 engagement lead scores (Meetings, Mail, Deals & Stage)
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
        <div className="toolbar" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div className="toolbar-left" style={{ flexWrap: 'wrap', gap: 8 }}>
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
              aria-label="Filter by Lifecycle Stage"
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

            <select
              id="select-contact-lead-type"
              aria-label="Filter by Lead Type"
              className="select compact"
              value={leadType}
              onChange={(e) => setLeadType(e.target.value)}
            >
              <option value="all">All Lead Types (Paid / Organic)</option>
              <option value="paid">Paid</option>
              <option value="organic">Organic</option>
            </select>

            <select
              id="select-contact-traffic-source"
              aria-label="Filter by Traffic Source"
              className="select compact"
              value={trafficSource}
              onChange={(e) => setTrafficSource(e.target.value)}
            >
              <option value="all">All Traffic Sources</option>
              <option value="google">Google</option>
              <option value="meta">Meta</option>
              <option value="direct/other">Direct / Other</option>
            </select>

            <select
              id="select-contact-form-source"
              aria-label="Filter by Form Source"
              className="select compact"
              value={formSource}
              onChange={(e) => setFormSource(e.target.value)}
            >
              <option value="all">All Form Sources</option>
              <option value="landing_page">Landing Page</option>
              <option value="contact_page">Contact Page</option>
            </select>

            <button
              id="btn-filter-hot-leads"
              type="button"
              className={`btn btn-sm ${hotOnly ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setHotOnly((v) => !v)}
            >
              <Flame size={14} />
              <span>Hot Leads (70+)</span>
            </button>
          </div>
        </div>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Contact</th>
                <th>Company</th>
                <th>Lead Score</th>
                <th>Lifecycle Stage</th>
                <th>Lead Status</th>
                <th>Lead Type</th>
                <th>Traffic Source</th>
                <th>Form Source</th>
                <th>Owner</th>
                <th>Source</th>
                <th>Updated</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={11} className="empty-state">
                    Loading contacts...
                  </td>
                </tr>
              ) : contacts.length === 0 ? (
                <tr>
                  <td colSpan={11} className="empty-state">
                    No contacts match your current filters.
                  </td>
                </tr>
              ) : (
                contacts.map((c) => {
                  const badge = scoreBadge(c.lead_score ?? 25)
                  const displayName = [c.first_name, c.last_name].filter(Boolean).join(' ')
                  return (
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
                            {initials(displayName)}
                          </div>
                          <div>
                            <div className="record-link">{displayName}</div>
                            <div className="sub-text">
                              {c.job_title ? `${c.job_title} · ` : ''}
                              {c.email}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td>{c.company_name || <span className="sub-text">—</span>}</td>
                      <td>
                        <span className={`badge tabular ${badge.cls}`}>{badge.label}</span>
                      </td>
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
                      <td>
                        <span className={`badge ${leadTypeBadgeClass(c.lead_type)}`}>
                          {leadTypeLabel(c.lead_type)}
                        </span>
                      </td>
                      <td>
                        <span className={`badge ${trafficSourceBadgeClass(c.traffic_source)}`}>
                          {trafficSourceLabel(c.traffic_source)}
                        </span>
                      </td>
                      <td>
                        <span className={`badge ${formSourceBadgeClass(c.form_source)}`}>
                          {formSourceLabel(c.form_source)}
                        </span>
                      </td>
                      <td>{c.owner_name || 'Unassigned'}</td>
                      <td style={{ color: 'var(--text-secondary)' }}>{c.source}</td>
                      <td className="sub-text">{formatRelativeTime(c.updated_at)}</td>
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

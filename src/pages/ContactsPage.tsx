import { Download, ExternalLink, Plus, Search, Upload } from 'lucide-react'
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
  trafficSourceBadgeClass,
  trafficSourceLabel,
} from '../utils.ts'

interface ContactsPageProps {
  refreshKey: number
  onOpenRecord: (target: DrawerTarget) => void
  onCreateContact: () => void
  onImportCsv: () => void
}

type TableViewMode = 'both' | 'contact_info' | 'attribution'

function compactUrl(raw?: string | null): string {
  if (!raw) return '—'
  try {
    const parsed = new URL(raw)
    const pathAndQuery = `${parsed.pathname}${parsed.search}`
    const display = `${parsed.hostname}${pathAndQuery}`
    return display.length > 52 ? `${display.slice(0, 49)}...` : display
  } catch {
    return raw.length > 52 ? `${raw.slice(0, 49)}...` : raw
  }
}

export function ContactsPage({
  refreshKey,
  onOpenRecord,
  onCreateContact,
  onImportCsv,
}: ContactsPageProps) {
  const [contacts, setContacts] = useState<Contact[]>([])
  const [search, setSearch] = useState('')
  const [leadType, setLeadType] = useState('all')
  const [trafficSource, setTrafficSource] = useState('all')
  const [formSource, setFormSource] = useState('all')
  const [viewMode, setViewMode] = useState<TableViewMode>('both')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const rows = await api.getContacts({
          search,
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
  }, [search, leadType, trafficSource, formSource, refreshKey])

  const paidCount = contacts.filter((c) => c.lead_type === 'paid').length
  const organicCount = contacts.filter((c) => c.lead_type === 'organic').length
  const googleCount = contacts.filter((c) => c.traffic_source === 'google').length
  const metaCount = contacts.filter((c) => c.traffic_source === 'meta').length
  const landingCount = contacts.filter((c) => c.form_source === 'landing_page').length
  const contactPageCount = contacts.filter((c) => c.form_source === 'contact_page').length

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div className="page-title-group">
          <h1>Contacts & Website Lead Tracking</h1>
          <p className="page-subtitle">
            Separated Contact Information (exact outsourceaccountants.com form fields, no Title) and Lead Source Tracking (Paid vs Organic · Google vs Meta · Landing Page vs Contact Us)
          </p>
        </div>
        <div className="page-actions" style={{ flexWrap: 'wrap' }}>
          <a
            href="/bookkeeping-offer/"
            className="btn btn-secondary"
            style={{ textDecoration: 'none' }}
          >
            <ExternalLink size={14} />
            <span>Landing Page Form</span>
          </a>
          <a
            href="/contact/"
            className="btn btn-secondary"
            style={{ textDecoration: 'none' }}
          >
            <ExternalLink size={14} />
            <span>Contact Us Form</span>
          </a>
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

      {/* ATTRIBUTION SUMMARY STRIP */}
      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">Filtered Leads</div>
          <div className="kpi-value tabular">{contacts.length}</div>
          <div className="sub-text">
            Landing Page: <strong className="tabular">{landingCount}</strong> · Contact Us:{' '}
            <strong className="tabular">{contactPageCount}</strong>
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Paid Leads</div>
          <div className="kpi-value tabular" style={{ color: 'var(--brand)' }}>
            {paidCount}
          </div>
          <div className="sub-text">Google / Meta Paid Ads &amp; Landing Page</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Organic / Free Leads</div>
          <div className="kpi-value tabular" style={{ color: 'var(--emerald)' }}>
            {organicCount}
          </div>
          <div className="sub-text">Organic Search, Social &amp; Direct Contact Us</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Google vs Meta</div>
          <div className="kpi-value tabular" style={{ fontSize: 18, whiteSpace: 'nowrap' }}>
            Google {googleCount} · Meta {metaCount}
          </div>
          <div className="sub-text">
            Direct / Other:{' '}
            <strong className="tabular">
              {contacts.filter((c) => c.traffic_source === 'direct/other').length}
            </strong>
          </div>
        </div>
      </div>

      {/* SHARED FILTER TOOLBAR */}
      <div className="card">
        <div className="toolbar" style={{ flexWrap: 'wrap', gap: 8 }}>
          <div className="toolbar-left" style={{ flexWrap: 'wrap', gap: 8 }}>
            <div className="search-input-wrap" style={{ minWidth: 210 }}>
              <Search size={15} />
              <input
                id="input-search-contacts"
                className="input"
                placeholder="Search name, email, phone, business..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            <select
              id="select-contact-lead-type"
              aria-label="Filter by Lead Type"
              className="select compact"
              value={leadType}
              onChange={(e) => setLeadType(e.target.value)}
            >
              <option value="all">Paid / Organic (All)</option>
              <option value="paid">Paid</option>
              <option value="organic">Organic (Free)</option>
            </select>

            <select
              id="select-contact-traffic-source"
              aria-label="Filter by Traffic Source"
              className="select compact"
              value={trafficSource}
              onChange={(e) => setTrafficSource(e.target.value)}
            >
              <option value="all">Google / Meta / Direct</option>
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
              <option value="all">Landing / Contact (All)</option>
              <option value="landing_page">Landing Page</option>
              <option value="contact_page">Contact Us</option>
            </select>
          </div>

          <div className="segmented-control" role="group" aria-label="Select table layout">
            <button
              type="button"
              className={`segmented-btn ${viewMode === 'both' ? 'active' : ''}`}
              onClick={() => setViewMode('both')}
            >
              Both Tables
            </button>
            <button
              type="button"
              className={`segmented-btn ${viewMode === 'contact_info' ? 'active' : ''}`}
              onClick={() => setViewMode('contact_info')}
            >
              Contact Info
            </button>
            <button
              type="button"
              className={`segmented-btn ${viewMode === 'attribution' ? 'active' : ''}`}
              onClick={() => setViewMode('attribution')}
            >
              Lead Tracking
            </button>
          </div>
        </div>
      </div>

      {/* TABLE 1: SEPARATE CONTACT INFORMATION TABLE (WEBSITE FORM FIELDS ONLY — NO TITLE) */}
      {(viewMode === 'both' || viewMode === 'contact_info') && (
        <section className="card" aria-label="Contact Information">
          <div className="card-header">
            <div>
              <h2>Contact Information</h2>
              <div className="sub-text">
                Website form contact fields only — First/Full Name, Email, Phone, Business/Firm Name, I am a, Books Behind, Current Software, Primary Service, Help Notes &amp; Consent
              </div>
            </div>
            <span className="badge badge-teal tabular">{contacts.length} Contacts</span>
          </div>

          <div className="table-wrap">
            <table id="table-contact-information" className="data-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Phone</th>
                  <th>Business / Firm</th>
                  <th>I am a</th>
                  <th>Books Behind?</th>
                  <th>Current Software</th>
                  <th>Primary Service</th>
                  <th>Help With</th>
                  <th>Consent</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={10} className="empty-state">
                      Loading contact information...
                    </td>
                  </tr>
                ) : contacts.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="empty-state">
                      No contacts match your current filters.
                    </td>
                  </tr>
                ) : (
                  contacts.map((c) => {
                    const displayName = [c.first_name, c.last_name].filter(Boolean).join(' ')
                    return (
                      <tr
                        key={`info-${c.id}`}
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
                            <div className="record-link">{displayName}</div>
                          </div>
                        </td>
                        <td style={{ color: 'var(--text-secondary)' }}>{c.email}</td>
                        <td className="tabular" style={{ whiteSpace: 'nowrap' }}>
                          {c.phone || <span className="sub-text">—</span>}
                        </td>
                        <td>{c.company_name || <span className="sub-text">—</span>}</td>
                        <td>
                          {c.client_type ? (
                            <span className="badge badge-indigo">{c.client_type}</span>
                          ) : (
                            <span className="sub-text">—</span>
                          )}
                        </td>
                        <td>
                          {c.books_behind ? (
                            <span
                              className={`badge ${c.books_behind === 'Yes' ? 'badge-amber' : 'badge-emerald'}`}
                            >
                              {c.books_behind}
                            </span>
                          ) : (
                            <span className="sub-text">—</span>
                          )}
                        </td>
                        <td>{c.current_software || <span className="sub-text">—</span>}</td>
                        <td>{c.primary_service || <span className="sub-text">—</span>}</td>
                        <td
                          style={{
                            maxWidth: 210,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            color: 'var(--text-secondary)',
                          }}
                          title={c.help_message || ''}
                        >
                          {c.help_message || <span className="sub-text">—</span>}
                        </td>
                        <td>
                          {c.consent ? (
                            <span className="badge badge-emerald">Yes</span>
                          ) : (
                            <span className="badge badge-neutral">No</span>
                          )}
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TABLE 2: SEPARATE LEAD SOURCE & ATTRIBUTION TRACKING TABLE */}
      {(viewMode === 'both' || viewMode === 'attribution') && (
        <section className="card" aria-label="Lead Source and Attribution Tracking">
          <div className="card-header">
            <div>
              <h2>Lead Source &amp; Attribution Tracking</h2>
              <div className="sub-text">
                First-touch tracking — Form Source (Landing Page vs Contact Us), Lead Type (Paid vs Organic), Traffic Source (Google vs Meta vs Direct/Other), UTMs &amp; Click IDs
              </div>
            </div>
            <span className="badge badge-coral tabular">
              {paidCount} Paid · {organicCount} Organic
            </span>
          </div>

          <div className="table-wrap">
            <table id="table-lead-attribution" className="data-table">
              <thead>
                <tr>
                  <th>Lead</th>
                  <th>Form Source</th>
                  <th>Lead Type</th>
                  <th>Traffic Source</th>
                  <th>UTMs (Source / Medium / Campaign)</th>
                  <th>Click ID</th>
                  <th>Landing URL / Referrer</th>
                  <th>Updated</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={8} className="empty-state">
                      Loading lead attribution data...
                    </td>
                  </tr>
                ) : contacts.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="empty-state">
                      No attribution records match your current filters.
                    </td>
                  </tr>
                ) : (
                  contacts.map((c) => {
                    const displayName = [c.first_name, c.last_name].filter(Boolean).join(' ')
                    const utmSummary = [c.utm_source, c.utm_medium, c.utm_campaign]
                      .filter(Boolean)
                      .join(' / ')
                    const clickId = c.gclid
                      ? `gclid: ${c.gclid}`
                      : c.fbclid
                        ? `fbclid: ${c.fbclid}`
                        : ''
                    return (
                      <tr
                        key={`attr-${c.id}`}
                        onClick={() => onOpenRecord({ type: 'contact', id: c.id })}
                      >
                        <td>
                          <div className="record-link">{displayName}</div>
                          <div className="sub-text">{c.email}</div>
                        </td>
                        <td>
                          <span className={`badge ${formSourceBadgeClass(c.form_source)}`}>
                            {formSourceLabel(c.form_source)}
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
                        <td style={{ color: 'var(--text-secondary)', fontSize: 12.5 }}>
                          {utmSummary || <span className="sub-text">—</span>}
                        </td>
                        <td
                          style={{
                            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                            fontSize: 11.5,
                            color: 'var(--text-secondary)',
                          }}
                        >
                          {clickId || <span className="sub-text">—</span>}
                        </td>
                        <td style={{ maxWidth: 240 }}>
                          <div
                            style={{
                              fontSize: 12,
                              color: 'var(--text-primary)',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                            title={c.landing_url || ''}
                          >
                            {compactUrl(c.landing_url)}
                          </div>
                          {c.referrer && (
                            <div
                              className="sub-text"
                              style={{
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                              title={c.referrer}
                            >
                              Ref: {compactUrl(c.referrer)}
                            </div>
                          )}
                        </td>
                        <td className="sub-text">{formatRelativeTime(c.updated_at)}</td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  )
}

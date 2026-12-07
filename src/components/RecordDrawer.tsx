import {
  Building2,
  Calendar,
  CheckCircle2,
  Kanban,
  LifeBuoy,
  Mail,
  MessageSquare,
  Phone,
  Save,
  Trash2,
  User,
  Workflow,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import {
  BOOKS_BEHIND_OPTIONS,
  CLIENT_TYPE_OPTIONS,
  CURRENT_SOFTWARE_OPTIONS,
  PRIMARY_SERVICE_OPTIONS,
} from '../../shared/leadTrackingConstants.ts'
import type {
  Activity,
  ActivityType,
  BooksBehind,
  ClientType,
  Company,
  CompanyDetail,
  Contact,
  ContactDetail,
  CurrentSoftware,
  Deal,
  DealDetail,
  Owner,
  PipelineStage,
  PrimaryService,
  Task,
  Ticket,
  TicketDetail,
} from '../../shared/types.ts'
import { api } from '../api.ts'
import {
  formatCurrency,
  formatRelativeTime,
  formSourceBadgeClass,
  formSourceLabel,
  initials,
  LEAD_STATUSES,
  leadTypeBadgeClass,
  leadTypeLabel,
  LIFECYCLE_STAGES,
  lifecycleLabel,
  priorityBadgeClass,
  TICKET_STATUSES,
  trafficSourceBadgeClass,
  trafficSourceLabel,
} from '../utils.ts'

export interface DrawerTarget {
  type: 'contact' | 'company' | 'deal' | 'ticket'
  id: number
}

interface RecordDrawerProps {
  target: DrawerTarget | null
  owners: Owner[]
  stages: PipelineStage[]
  activeOwnerId: number
  onClose: () => void
  onSelectRecord: (target: DrawerTarget) => void
  onChanged: (message: string) => void
}

function ActivityIcon({ type }: { type: ActivityType }) {
  switch (type) {
    case 'email':
    case 'campaign':
      return <Mail size={14} color="var(--teal)" />
    case 'call':
      return <Phone size={14} color="var(--emerald)" />
    case 'meeting':
      return <Calendar size={14} color="var(--indigo)" />
    case 'deal_stage':
      return <Kanban size={14} color="var(--brand)" />
    case 'workflow':
      return <Workflow size={14} color="var(--amber)" />
    default:
      return <MessageSquare size={14} color="var(--text-secondary)" />
  }
}

export function RecordDrawer({
  target,
  owners,
  stages,
  activeOwnerId,
  onClose,
  onSelectRecord,
  onChanged,
}: RecordDrawerProps) {
  const [loading, setLoading] = useState(false)
  const [contactDetail, setContactDetail] = useState<ContactDetail | null>(null)
  const [companyDetail, setCompanyDetail] = useState<CompanyDetail | null>(null)
  const [dealDetail, setDealDetail] = useState<DealDetail | null>(null)
  const [ticketDetail, setTicketDetail] = useState<TicketDetail | null>(null)
  const [allCompanies, setAllCompanies] = useState<Company[]>([])

  // Editable form draft state
  const [draft, setDraft] = useState<Record<string, string | number | null>>({})
  const [saving, setSaving] = useState(false)

  // Activity composer
  const [actType, setActType] = useState<'note' | 'email' | 'call' | 'meeting'>('note')
  const [actSubject, setActSubject] = useState('')
  const [actBody, setActBody] = useState('')
  const [loggingAct, setLoggingAct] = useState(false)

  const fetchRecordData = useCallback(
    async (
      t: DrawerTarget
    ): Promise<{
      companies: Company[]
      contact?: ContactDetail
      company?: CompanyDetail
      deal?: DealDetail
      ticket?: TicketDetail
      draft: Record<string, string | number | null>
    }> => {
      const companies = await api.getCompanies()
      if (t.type === 'contact') {
        const d = await api.getContactDetail(t.id)
        return {
          companies,
          contact: d,
          draft: {
            first_name: d.record.first_name,
            last_name: d.record.last_name,
            email: d.record.email,
            phone: d.record.phone,
            job_title: d.record.job_title,
            lifecycle_stage: d.record.lifecycle_stage,
            lead_status: d.record.lead_status,
            company_id: d.record.company_id ?? '',
            owner_id: d.record.owner_id ?? 1,
            client_type: d.record.client_type ?? '',
            books_behind: d.record.books_behind ?? '',
            current_software: d.record.current_software ?? '',
            primary_service: d.record.primary_service ?? '',
            help_message: d.record.help_message ?? '',
          },
        }
      }
      if (t.type === 'company') {
        const d = await api.getCompanyDetail(t.id)
        return {
          companies,
          company: d,
          draft: {
            name: d.record.name,
            domain: d.record.domain,
            industry: d.record.industry,
            employees: d.record.employees,
            annual_revenue: d.record.annual_revenue,
            city: d.record.city,
            country: d.record.country,
            lifecycle_stage: d.record.lifecycle_stage,
            owner_id: d.record.owner_id ?? 1,
          },
        }
      }
      if (t.type === 'deal') {
        const d = await api.getDealDetail(t.id)
        return {
          companies,
          deal: d,
          draft: {
            title: d.record.title,
            amount: d.record.amount,
            stage: d.record.stage,
            priority: d.record.priority,
            close_date: d.record.close_date,
            owner_id: d.record.owner_id ?? 1,
          },
        }
      }
      const d = await api.getTicketDetail(t.id)
      return {
        companies,
        ticket: d,
        draft: {
          subject: d.record.subject,
          description: d.record.description,
          status: d.record.status,
          priority: d.record.priority,
          category: d.record.category,
          owner_id: d.record.owner_id ?? 4,
        },
      }
    },
    []
  )

  const applyFetched = useCallback(
    (res: Awaited<ReturnType<typeof fetchRecordData>>) => {
      setAllCompanies(res.companies)
      setContactDetail(res.contact ?? null)
      setCompanyDetail(res.company ?? null)
      setDealDetail(res.deal ?? null)
      setTicketDetail(res.ticket ?? null)
      setDraft(res.draft)
    },
    []
  )

  const loadRecord = useCallback(async () => {
    if (!target) return
    setLoading(true)
    try {
      const res = await fetchRecordData(target)
      applyFetched(res)
    } catch (err) {
      console.error('Failed to reload record:', err)
    } finally {
      setLoading(false)
    }
  }, [target, fetchRecordData, applyFetched])

  useEffect(() => {
    if (!target) return
    let active = true
    ;(async () => {
      try {
        const res = await fetchRecordData(target)
        if (active) applyFetched(res)
      } catch (err) {
        console.error('Failed to load record:', err)
      } finally {
        if (active) setLoading(false)
      }
    })()
    return () => {
      active = false
    }
  }, [target, fetchRecordData, applyFetched])

  if (!target) return null

  const activities: Activity[] =
    contactDetail?.activities ??
    companyDetail?.activities ??
    dealDetail?.activities ??
    ticketDetail?.activities ??
    []

  const tasks: Task[] =
    contactDetail?.tasks ?? companyDetail?.tasks ?? dealDetail?.tasks ?? []

  async function handleSave() {
    if (!target) return
    setSaving(true)
    try {
      if (target.type === 'contact') {
        await api.updateContact(target.id, {
          first_name: String(draft.first_name ?? ''),
          last_name: String(draft.last_name ?? ''),
          email: String(draft.email ?? ''),
          phone: String(draft.phone ?? ''),
          job_title: String(draft.job_title ?? ''),
          lifecycle_stage: String(draft.lifecycle_stage) as Contact['lifecycle_stage'],
          lead_status: String(draft.lead_status) as Contact['lead_status'],
          company_id: draft.company_id ? Number(draft.company_id) : null,
          owner_id: Number(draft.owner_id) || 1,
          client_type: (draft.client_type ? String(draft.client_type) : null) as ClientType | null,
          books_behind: (draft.books_behind ? String(draft.books_behind) : null) as BooksBehind | null,
          current_software: (draft.current_software
            ? String(draft.current_software)
            : null) as CurrentSoftware | null,
          primary_service: (draft.primary_service
            ? String(draft.primary_service)
            : null) as PrimaryService | null,
          help_message: draft.help_message ? String(draft.help_message) : null,
        })
      } else if (target.type === 'company') {
        await api.updateCompany(target.id, {
          name: String(draft.name ?? ''),
          domain: String(draft.domain ?? ''),
          industry: String(draft.industry ?? ''),
          employees: Number(draft.employees) || 0,
          annual_revenue: Number(draft.annual_revenue) || 0,
          city: String(draft.city ?? ''),
          country: String(draft.country ?? ''),
          lifecycle_stage: String(draft.lifecycle_stage) as Company['lifecycle_stage'],
          owner_id: Number(draft.owner_id) || 1,
        })
      } else if (target.type === 'deal') {
        await api.updateDeal(target.id, {
          title: String(draft.title ?? ''),
          amount: Number(draft.amount) || 0,
          stage: String(draft.stage),
          priority: String(draft.priority) as Deal['priority'],
          close_date: String(draft.close_date),
          owner_id: Number(draft.owner_id) || 1,
        })
      } else if (target.type === 'ticket') {
        await api.updateTicket(target.id, {
          subject: String(draft.subject ?? ''),
          description: String(draft.description ?? ''),
          status: String(draft.status) as Ticket['status'],
          priority: String(draft.priority) as Ticket['priority'],
          category: String(draft.category ?? ''),
          owner_id: Number(draft.owner_id) || 4,
        })
      }
      await loadRecord()
      onChanged('Changes saved')
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete() {
    if (!target) return
    if (!window.confirm(`Delete this ${target.type}? This cannot be undone.`)) return
    if (target.type === 'contact') await api.deleteContact(target.id)
    if (target.type === 'company') await api.deleteCompany(target.id)
    if (target.type === 'deal') await api.deleteDeal(target.id)
    if (target.type === 'ticket') await api.deleteTicket(target.id)
    onChanged(`${target.type[0].toUpperCase()}${target.type.slice(1)} deleted`)
    onClose()
  }

  async function handleLogActivity(e: React.FormEvent) {
    e.preventDefault()
    if (!target || !actSubject.trim()) return
    setLoggingAct(true)
    try {
      await api.createActivity({
        type: actType,
        subject: actSubject.trim(),
        body: actBody.trim(),
        contact_id:
          target.type === 'contact'
            ? target.id
            : dealDetail?.record.contact_id ?? ticketDetail?.record.contact_id ?? null,
        company_id:
          target.type === 'company'
            ? target.id
            : contactDetail?.record.company_id ??
              dealDetail?.record.company_id ??
              ticketDetail?.record.company_id ??
              null,
        deal_id: target.type === 'deal' ? target.id : null,
        ticket_id: target.type === 'ticket' ? target.id : null,
        owner_id: activeOwnerId || 1,
      })
      setActSubject('')
      setActBody('')
      await loadRecord()
      onChanged('Activity logged to timeline')
    } finally {
      setLoggingAct(false)
    }
  }

  const headerTitle =
    target.type === 'contact' && contactDetail
      ? `${contactDetail.record.first_name} ${contactDetail.record.last_name}`
      : target.type === 'company' && companyDetail
        ? companyDetail.record.name
        : target.type === 'deal' && dealDetail
          ? dealDetail.record.title
          : target.type === 'ticket' && ticketDetail
            ? ticketDetail.record.subject
            : 'Loading record...'

  const headerSub =
    target.type === 'contact' && contactDetail
      ? `${contactDetail.record.job_title || 'Contact'} · ${contactDetail.record.email}`
      : target.type === 'company' && companyDetail
        ? `${companyDetail.record.industry} · ${companyDetail.record.domain}`
        : target.type === 'deal' && dealDetail
          ? `${formatCurrency(dealDetail.record.amount)} · Close ${dealDetail.record.close_date}`
          : target.type === 'ticket' && ticketDetail
            ? `Ticket #${ticketDetail.record.id} · ${ticketDetail.record.category}`
            : ''

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside className="record-drawer" onClick={(e) => e.stopPropagation()} aria-label="Record details">
        <div className="drawer-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, minWidth: 0 }}>
            <div
              className="avatar-circle lg"
              style={{
                background:
                  target.type === 'contact'
                    ? '#0091ae'
                    : target.type === 'company'
                      ? '#4f46e5'
                      : target.type === 'deal'
                        ? '#ff5c35'
                        : '#d97706',
              }}
            >
              {initials(headerTitle)}
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <h2 style={{ fontSize: 18, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {headerTitle}
                </h2>
                <span className="badge badge-neutral">{target.type}</span>
              </div>
              <div className="sub-text">{headerSub}</div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              id="btn-drawer-save"
              type="button"
              className="btn btn-primary btn-sm"
              onClick={handleSave}
              disabled={saving || loading}
            >
              <Save size={14} />
              <span>{saving ? 'Saving...' : 'Save'}</span>
            </button>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              onClick={handleDelete}
              disabled={loading}
              title="Delete record"
            >
              <Trash2 size={14} />
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              onClick={onClose}
              aria-label="Close drawer"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {loading ? (
          <div className="empty-state">Loading 3-column CRM workspace...</div>
        ) : (
          <div className="drawer-body-3col">
            {/* LEFT COLUMN: ABOUT PROPERTIES */}
            <div className="drawer-col drawer-col-left">
              <h3 style={{ fontSize: 13, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--text-muted)', marginBottom: 14 }}>
                About this {target.type}
              </h3>

              <div className="prop-group">
                {target.type === 'contact' && (
                  <>
                    <div className="prop-field">
                      <label>First Name</label>
                      <input
                        className="input"
                        value={String(draft.first_name ?? '')}
                        onChange={(e) => setDraft({ ...draft, first_name: e.target.value })}
                      />
                    </div>
                    <div className="prop-field">
                      <label>Last Name</label>
                      <input
                        className="input"
                        value={String(draft.last_name ?? '')}
                        onChange={(e) => setDraft({ ...draft, last_name: e.target.value })}
                      />
                    </div>
                    <div className="prop-field">
                      <label>Email</label>
                      <input
                        className="input"
                        value={String(draft.email ?? '')}
                        onChange={(e) => setDraft({ ...draft, email: e.target.value })}
                      />
                    </div>
                    <div className="prop-field">
                      <label>Phone</label>
                      <input
                        className="input"
                        value={String(draft.phone ?? '')}
                        onChange={(e) => setDraft({ ...draft, phone: e.target.value })}
                      />
                    </div>
                    <div className="prop-field">
                      <label>Job Title</label>
                      <input
                        className="input"
                        value={String(draft.job_title ?? '')}
                        onChange={(e) => setDraft({ ...draft, job_title: e.target.value })}
                      />
                    </div>
                    <div className="prop-field">
                      <label>Lifecycle Stage</label>
                      <select
                        className="select"
                        value={String(draft.lifecycle_stage ?? 'lead')}
                        onChange={(e) => setDraft({ ...draft, lifecycle_stage: e.target.value })}
                      >
                        {LIFECYCLE_STAGES.map((st) => (
                          <option key={st} value={st}>
                            {lifecycleLabel(st)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="prop-field">
                      <label>Lead Status</label>
                      <select
                        className="select"
                        value={String(draft.lead_status ?? 'new')}
                        onChange={(e) => setDraft({ ...draft, lead_status: e.target.value })}
                      >
                        {LEAD_STATUSES.map((st) => (
                          <option key={st} value={st}>
                            {st.replace('_', ' ')}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="prop-field">
                      <label>Company</label>
                      <select
                        className="select"
                        value={String(draft.company_id ?? '')}
                        onChange={(e) => setDraft({ ...draft, company_id: e.target.value })}
                      >
                        <option value="">Unassigned</option>
                        {allCompanies.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="prop-field">
                      <label>Client Type (I am a)</label>
                      <select
                        className="select"
                        value={String(draft.client_type ?? '')}
                        onChange={(e) => setDraft({ ...draft, client_type: e.target.value })}
                      >
                        <option value="">—</option>
                        {CLIENT_TYPE_OPTIONS.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="prop-field">
                      <label>Books Currently Behind</label>
                      <select
                        className="select"
                        value={String(draft.books_behind ?? '')}
                        onChange={(e) => setDraft({ ...draft, books_behind: e.target.value })}
                      >
                        <option value="">—</option>
                        {BOOKS_BEHIND_OPTIONS.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="prop-field">
                      <label>Current Software</label>
                      <select
                        className="select"
                        value={String(draft.current_software ?? '')}
                        onChange={(e) => setDraft({ ...draft, current_software: e.target.value })}
                      >
                        <option value="">—</option>
                        {CURRENT_SOFTWARE_OPTIONS.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="prop-field">
                      <label>Primary Service</label>
                      <select
                        className="select"
                        value={String(draft.primary_service ?? '')}
                        onChange={(e) => setDraft({ ...draft, primary_service: e.target.value })}
                      >
                        <option value="">—</option>
                        {PRIMARY_SERVICE_OPTIONS.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="prop-field">
                      <label>Help Message</label>
                      <textarea
                        className="textarea"
                        rows={2}
                        value={String(draft.help_message ?? '')}
                        onChange={(e) => setDraft({ ...draft, help_message: e.target.value })}
                      />
                    </div>
                    <div className="prop-field">
                      <label>Consent Status</label>
                      <div className="sub-text" style={{ paddingTop: 2 }}>
                        {contactDetail?.record.consent
                          ? `Confirmed${contactDetail.record.consent_at ? ` (${new Date(contactDetail.record.consent_at).toLocaleDateString()})` : ''}`
                          : 'Not recorded'}
                      </div>
                    </div>
                  </>
                )}

                {target.type === 'company' && (
                  <>
                    <div className="prop-field">
                      <label>Company Name</label>
                      <input
                        className="input"
                        value={String(draft.name ?? '')}
                        onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                      />
                    </div>
                    <div className="prop-field">
                      <label>Domain</label>
                      <input
                        className="input"
                        value={String(draft.domain ?? '')}
                        onChange={(e) => setDraft({ ...draft, domain: e.target.value })}
                      />
                    </div>
                    <div className="prop-field">
                      <label>Industry</label>
                      <input
                        className="input"
                        value={String(draft.industry ?? '')}
                        onChange={(e) => setDraft({ ...draft, industry: e.target.value })}
                      />
                    </div>
                    <div className="prop-field">
                      <label>Employees</label>
                      <input
                        className="input"
                        type="number"
                        value={String(draft.employees ?? 0)}
                        onChange={(e) => setDraft({ ...draft, employees: Number(e.target.value) })}
                      />
                    </div>
                    <div className="prop-field">
                      <label>Annual Revenue (USD)</label>
                      <input
                        className="input"
                        type="number"
                        value={String(draft.annual_revenue ?? 0)}
                        onChange={(e) =>
                          setDraft({ ...draft, annual_revenue: Number(e.target.value) })
                        }
                      />
                    </div>
                    <div className="prop-field">
                      <label>City</label>
                      <input
                        className="input"
                        value={String(draft.city ?? '')}
                        onChange={(e) => setDraft({ ...draft, city: e.target.value })}
                      />
                    </div>
                    <div className="prop-field">
                      <label>Lifecycle Stage</label>
                      <select
                        className="select"
                        value={String(draft.lifecycle_stage ?? 'lead')}
                        onChange={(e) => setDraft({ ...draft, lifecycle_stage: e.target.value })}
                      >
                        {LIFECYCLE_STAGES.map((st) => (
                          <option key={st} value={st}>
                            {lifecycleLabel(st)}
                          </option>
                        ))}
                      </select>
                    </div>
                  </>
                )}

                {target.type === 'deal' && (
                  <>
                    <div className="prop-field">
                      <label>Deal Name</label>
                      <input
                        className="input"
                        value={String(draft.title ?? '')}
                        onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                      />
                    </div>
                    <div className="prop-field">
                      <label>Amount (USD)</label>
                      <input
                        className="input"
                        type="number"
                        value={String(draft.amount ?? 0)}
                        onChange={(e) => setDraft({ ...draft, amount: Number(e.target.value) })}
                      />
                    </div>
                    <div className="prop-field">
                      <label>Pipeline Stage</label>
                      <select
                        className="select"
                        value={String(draft.stage ?? '')}
                        onChange={(e) => setDraft({ ...draft, stage: e.target.value })}
                      >
                        {stages.map((s) => (
                          <option key={s.key} value={s.key}>
                            {s.label} ({s.probability}%)
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="prop-field">
                      <label>Priority</label>
                      <select
                        className="select"
                        value={String(draft.priority ?? 'medium')}
                        onChange={(e) => setDraft({ ...draft, priority: e.target.value })}
                      >
                        <option value="low">Low</option>
                        <option value="medium">Medium</option>
                        <option value="high">High</option>
                        <option value="urgent">Urgent</option>
                      </select>
                    </div>
                    <div className="prop-field">
                      <label>Close Date</label>
                      <input
                        className="input"
                        type="date"
                        value={String(draft.close_date ?? '')}
                        onChange={(e) => setDraft({ ...draft, close_date: e.target.value })}
                      />
                    </div>
                  </>
                )}

                {target.type === 'ticket' && (
                  <>
                    <div className="prop-field">
                      <label>Subject</label>
                      <input
                        className="input"
                        value={String(draft.subject ?? '')}
                        onChange={(e) => setDraft({ ...draft, subject: e.target.value })}
                      />
                    </div>
                    <div className="prop-field">
                      <label>Status</label>
                      <select
                        className="select"
                        value={String(draft.status ?? 'new')}
                        onChange={(e) => setDraft({ ...draft, status: e.target.value })}
                      >
                        {TICKET_STATUSES.map((s) => (
                          <option key={s.key} value={s.key}>
                            {s.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="prop-field">
                      <label>Priority</label>
                      <select
                        className="select"
                        value={String(draft.priority ?? 'medium')}
                        onChange={(e) => setDraft({ ...draft, priority: e.target.value })}
                      >
                        <option value="low">Low</option>
                        <option value="medium">Medium</option>
                        <option value="high">High</option>
                        <option value="urgent">Urgent</option>
                      </select>
                    </div>
                    <div className="prop-field">
                      <label>Category</label>
                      <input
                        className="input"
                        value={String(draft.category ?? '')}
                        onChange={(e) => setDraft({ ...draft, category: e.target.value })}
                      />
                    </div>
                    <div className="prop-field">
                      <label>Description</label>
                      <textarea
                        className="textarea"
                        rows={4}
                        value={String(draft.description ?? '')}
                        onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                      />
                    </div>
                  </>
                )}

                <div className="prop-field">
                  <label>Owner</label>
                  <select
                    className="select"
                    value={String(draft.owner_id ?? 1)}
                    onChange={(e) => setDraft({ ...draft, owner_id: Number(e.target.value) })}
                  >
                    {owners.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {/* CENTER COLUMN: ACTIVITY COMPOSER + TIMELINE */}
            <div className="drawer-col drawer-col-center">
              <div className="card" style={{ marginBottom: 16 }}>
                <div
                  style={{
                    padding: '10px 14px',
                    borderBottom: '1px solid var(--border-subtle)',
                    display: 'flex',
                    gap: 6,
                  }}
                >
                  {(['note', 'email', 'call', 'meeting'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      className={`segmented-btn ${actType === t ? 'active' : ''}`}
                      onClick={() => setActType(t)}
                      style={{ textTransform: 'capitalize' }}
                    >
                      {t}
                    </button>
                  ))}
                </div>
                <form onSubmit={handleLogActivity} style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <input
                    className="input"
                    required
                    value={actSubject}
                    onChange={(e) => setActSubject(e.target.value)}
                    placeholder={`Log a ${actType} summary...`}
                  />
                  <textarea
                    className="textarea"
                    rows={2}
                    value={actBody}
                    onChange={(e) => setActBody(e.target.value)}
                    placeholder="Add detailed notes, outcomes, or next steps..."
                  />
                  <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    <button
                      id="btn-log-activity"
                      type="submit"
                      className="btn btn-primary btn-sm"
                      disabled={loggingAct}
                    >
                      {loggingAct ? 'Logging...' : `Log ${actType}`}
                    </button>
                  </div>
                </form>
              </div>

              <h3 style={{ fontSize: 13, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--text-muted)', marginBottom: 12 }}>
                Activity Timeline ({activities.length})
              </h3>

              {activities.length === 0 ? (
                <div className="card empty-state" style={{ padding: 28 }}>
                  No timeline entries yet. Log a note, email, call, or meeting above.
                </div>
              ) : (
                <div className="timeline-list">
                  {activities.map((a) => (
                    <div key={a.id} className="timeline-item">
                      <div className="timeline-item-header">
                        <div className="timeline-item-title">
                          <ActivityIcon type={a.type} />
                          <span>{a.subject}</span>
                        </div>
                        <span className="timeline-item-time">{formatRelativeTime(a.created_at)}</span>
                      </div>
                      {a.body && <div className="timeline-item-body">{a.body}</div>}
                      <div className="sub-text" style={{ marginTop: 8 }}>
                        {a.owner_name ? `By ${a.owner_name}` : 'System'} · {a.type.replace('_', ' ')}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* RIGHT COLUMN: LEAD ATTRIBUTION & ASSOCIATIONS */}
            <div className="drawer-col drawer-col-right">
              {target.type === 'contact' && (
                <section
                  id="contact-attribution-section"
                  aria-label="Lead Attribution"
                  className="card attribution-section"
                  style={{ marginBottom: 18 }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      marginBottom: 10,
                    }}
                  >
                    <h3
                      style={{
                        fontSize: 12.5,
                        textTransform: 'uppercase',
                        letterSpacing: '0.06em',
                        color: 'var(--text-primary)',
                      }}
                    >
                      Lead Attribution (First-Touch)
                    </h3>
                    {contactDetail?.attribution && (
                      <span
                        className={`badge ${leadTypeBadgeClass(contactDetail.attribution.lead_type)}`}
                      >
                        {leadTypeLabel(contactDetail.attribution.lead_type)}
                      </span>
                    )}
                  </div>

                  {!contactDetail?.attribution ? (
                    <div className="sub-text">
                      No website attribution captured for this contact yet.
                    </div>
                  ) : (
                    <div className="attribution-grid">
                      <div className="attribution-row">
                        <span className="attribution-label">Lead Type</span>
                        <span className="attribution-value">
                          <span
                            className={`badge ${leadTypeBadgeClass(contactDetail.attribution.lead_type)}`}
                          >
                            {leadTypeLabel(contactDetail.attribution.lead_type)}
                          </span>
                        </span>
                      </div>
                      <div className="attribution-row">
                        <span className="attribution-label">Traffic Source</span>
                        <span className="attribution-value">
                          <span
                            className={`badge ${trafficSourceBadgeClass(contactDetail.attribution.traffic_source)}`}
                          >
                            {trafficSourceLabel(contactDetail.attribution.traffic_source)}
                          </span>
                        </span>
                      </div>
                      <div className="attribution-row">
                        <span className="attribution-label">Form Source</span>
                        <span className="attribution-value">
                          <span
                            className={`badge ${formSourceBadgeClass(contactDetail.attribution.form_source)}`}
                          >
                            {formSourceLabel(contactDetail.attribution.form_source)}
                          </span>
                        </span>
                      </div>
                      <div className="attribution-row">
                        <span className="attribution-label">UTM Source</span>
                        <span className="attribution-value">
                          {contactDetail.attribution.utm_source || '—'}
                        </span>
                      </div>
                      <div className="attribution-row">
                        <span className="attribution-label">UTM Medium</span>
                        <span className="attribution-value">
                          {contactDetail.attribution.utm_medium || '—'}
                        </span>
                      </div>
                      <div className="attribution-row">
                        <span className="attribution-label">UTM Campaign</span>
                        <span className="attribution-value">
                          {contactDetail.attribution.utm_campaign || '—'}
                        </span>
                      </div>
                      <div className="attribution-row">
                        <span className="attribution-label">UTM Content</span>
                        <span className="attribution-value">
                          {contactDetail.attribution.utm_content || '—'}
                        </span>
                      </div>
                      <div className="attribution-row">
                        <span className="attribution-label">UTM Term</span>
                        <span className="attribution-value">
                          {contactDetail.attribution.utm_term || '—'}
                        </span>
                      </div>
                      <div className="attribution-row">
                        <span className="attribution-label">Google Click ID</span>
                        <span className="attribution-value">
                          {contactDetail.attribution.gclid || '—'}
                        </span>
                      </div>
                      <div className="attribution-row">
                        <span className="attribution-label">Meta Click ID</span>
                        <span className="attribution-value">
                          {contactDetail.attribution.fbclid || '—'}
                        </span>
                      </div>
                      <div className="attribution-row">
                        <span className="attribution-label">Landing URL</span>
                        <span className="attribution-value">
                          {contactDetail.attribution.landing_url || '—'}
                        </span>
                      </div>
                      <div className="attribution-row">
                        <span className="attribution-label">Referrer</span>
                        <span className="attribution-value">
                          {contactDetail.attribution.referrer || '—'}
                        </span>
                      </div>
                    </div>
                  )}
                </section>
              )}

              <h3 style={{ fontSize: 13, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--text-muted)', marginBottom: 14 }}>
                Associations
              </h3>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                {/* Associated Company */}
                {(contactDetail?.company || dealDetail?.company || ticketDetail?.company) && (
                  <div className="card" style={{ padding: 12 }}>
                    <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-muted)', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                      <Building2 size={13} /> COMPANY
                    </div>
                    {(() => {
                      const co =
                        contactDetail?.company ?? dealDetail?.company ?? ticketDetail?.company
                      if (!co) return null
                      return (
                        <button
                          type="button"
                          className="cmd-item"
                          style={{ padding: 6 }}
                          onClick={() => onSelectRecord({ type: 'company', id: co.id })}
                        >
                          <div>
                            <div className="record-link">{co.name}</div>
                            <div className="sub-text">{co.domain || co.industry}</div>
                          </div>
                        </button>
                      )
                    })()}
                  </div>
                )}

                {/* Associated Contact */}
                {(dealDetail?.contact || ticketDetail?.contact) && (
                  <div className="card" style={{ padding: 12 }}>
                    <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-muted)', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                      <User size={13} /> PRIMARY CONTACT
                    </div>
                    {(() => {
                      const ct = dealDetail?.contact ?? ticketDetail?.contact
                      if (!ct) return null
                      return (
                        <button
                          type="button"
                          className="cmd-item"
                          style={{ padding: 6 }}
                          onClick={() => onSelectRecord({ type: 'contact', id: ct.id })}
                        >
                          <div>
                            <div className="record-link">
                              {ct.first_name} {ct.last_name}
                            </div>
                            <div className="sub-text">{ct.job_title || ct.email}</div>
                          </div>
                        </button>
                      )
                    })()}
                  </div>
                )}

                {/* Company's Contacts */}
                {companyDetail && (
                  <div className="card" style={{ padding: 12 }}>
                    <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-muted)', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                      <User size={13} /> CONTACTS ({companyDetail.contacts.length})
                    </div>
                    {companyDetail.contacts.length === 0 ? (
                      <div className="sub-text">No contacts linked</div>
                    ) : (
                      companyDetail.contacts.map((ct) => (
                        <button
                          key={ct.id}
                          type="button"
                          className="cmd-item"
                          style={{ padding: '6px 4px' }}
                          onClick={() => onSelectRecord({ type: 'contact', id: ct.id })}
                        >
                          <div>
                            <div className="record-link">
                              {ct.first_name} {ct.last_name}
                            </div>
                            <div className="sub-text">{ct.job_title}</div>
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                )}

                {/* Associated Deals */}
                {(contactDetail || companyDetail) && (
                  <div className="card" style={{ padding: 12 }}>
                    <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-muted)', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                      <Kanban size={13} /> DEALS (
                      {(contactDetail?.deals ?? companyDetail?.deals ?? []).length})
                    </div>
                    {(contactDetail?.deals ?? companyDetail?.deals ?? []).length === 0 ? (
                      <div className="sub-text">No deals associated</div>
                    ) : (
                      (contactDetail?.deals ?? companyDetail?.deals ?? []).map((dl) => (
                        <button
                          key={dl.id}
                          type="button"
                          className="cmd-item"
                          style={{ padding: '6px 4px' }}
                          onClick={() => onSelectRecord({ type: 'deal', id: dl.id })}
                        >
                          <div>
                            <div className="record-link">{dl.title}</div>
                            <div className="sub-text">
                              {formatCurrency(dl.amount)} · {dl.stage_label ?? dl.stage}
                            </div>
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                )}

                {/* Associated Tickets */}
                {(contactDetail || companyDetail) && (
                  <div className="card" style={{ padding: 12 }}>
                    <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-muted)', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                      <LifeBuoy size={13} /> TICKETS (
                      {(contactDetail?.tickets ?? companyDetail?.tickets ?? []).length})
                    </div>
                    {(contactDetail?.tickets ?? companyDetail?.tickets ?? []).length === 0 ? (
                      <div className="sub-text">No support tickets</div>
                    ) : (
                      (contactDetail?.tickets ?? companyDetail?.tickets ?? []).map((tk) => (
                        <button
                          key={tk.id}
                          type="button"
                          className="cmd-item"
                          style={{ padding: '6px 4px' }}
                          onClick={() => onSelectRecord({ type: 'ticket', id: tk.id })}
                        >
                          <div>
                            <div className="record-link">{tk.subject}</div>
                            <div style={{ marginTop: 3 }}>
                              <span className={`badge ${priorityBadgeClass(tk.priority)}`}>
                                {tk.priority}
                              </span>
                            </div>
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                )}

                {/* Linked Meetings (Calendly & Scheduled) */}
                {((contactDetail?.meetings?.length ?? 0) > 0 ||
                  (companyDetail?.meetings?.length ?? 0) > 0) && (
                  <div className="card" style={{ padding: 12 }}>
                    <div
                      style={{
                        fontSize: 11.5,
                        fontWeight: 700,
                        color: 'var(--text-muted)',
                        marginBottom: 8,
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                      }}
                    >
                      <Calendar size={13} /> MEETINGS (
                      {(contactDetail?.meetings ?? companyDetail?.meetings ?? []).length})
                    </div>
                    {(contactDetail?.meetings ?? companyDetail?.meetings ?? []).map((mt) => (
                      <div
                        key={mt.id}
                        style={{
                          padding: '6px 0',
                          borderBottom: '1px solid #f1f5f9',
                          fontSize: 12.5,
                        }}
                      >
                        <div style={{ fontWeight: 600 }}>{mt.title}</div>
                        <div className="sub-text">
                          {new Date(mt.start_time).toLocaleString('en-US', {
                            month: 'short',
                            day: 'numeric',
                            hour: 'numeric',
                            minute: '2-digit',
                          })}{' '}
                          · {mt.status} ({mt.source})
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Linked Emails */}
                {((contactDetail?.emails?.length ?? 0) > 0 ||
                  (companyDetail?.emails?.length ?? 0) > 0) && (
                  <div className="card" style={{ padding: 12 }}>
                    <div
                      style={{
                        fontSize: 11.5,
                        fontWeight: 700,
                        color: 'var(--text-muted)',
                        marginBottom: 8,
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                      }}
                    >
                      <Mail size={13} /> SYNCED EMAILS (
                      {(contactDetail?.emails ?? companyDetail?.emails ?? []).length})
                    </div>
                    {(contactDetail?.emails ?? companyDetail?.emails ?? [])
                      .slice(0, 4)
                      .map((em) => (
                        <div
                          key={em.id}
                          style={{
                            padding: '6px 0',
                            borderBottom: '1px solid #f1f5f9',
                            fontSize: 12.5,
                          }}
                        >
                          <div style={{ fontWeight: 600 }}>{em.subject}</div>
                          <div className="sub-text">
                            {em.direction === 'inbound' ? 'Inbound' : 'Sent'} ·{' '}
                            {formatRelativeTime(em.sent_at)}
                          </div>
                        </div>
                      ))}
                  </div>
                )}

                {/* Linked Tasks */}
                {tasks.length > 0 && (
                  <div className="card" style={{ padding: 12 }}>
                    <div style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-muted)', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                      <CheckCircle2 size={13} /> TASKS ({tasks.length})
                    </div>
                    {tasks.map((tk) => (
                      <div
                        key={tk.id}
                        style={{
                          padding: '6px 0',
                          borderBottom: '1px solid #f1f5f9',
                          fontSize: 12.5,
                          textDecoration: tk.completed ? 'line-through' : 'none',
                          color: tk.completed ? 'var(--text-muted)' : 'var(--text-primary)',
                        }}
                      >
                        <div style={{ fontWeight: 500 }}>{tk.title}</div>
                        <div className="sub-text">Due {tk.due_date}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </aside>
    </div>
  )
}

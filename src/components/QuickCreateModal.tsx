import { X } from 'lucide-react'
import { useEffect, useState } from 'react'
import {
  BOOKS_BEHIND_OPTIONS,
  CLIENT_TYPE_OPTIONS,
  CURRENT_SOFTWARE_OPTIONS,
  PRIMARY_SERVICE_OPTIONS,
} from '../../shared/leadTrackingConstants.ts'
import type {
  BooksBehind,
  ClientType,
  Company,
  Contact,
  CurrentSoftware,
  Owner,
  PipelineStage,
  PrimaryService,
} from '../../shared/types.ts'
import { api } from '../api.ts'
import { LEAD_STATUSES, LIFECYCLE_STAGES, lifecycleLabel } from '../utils.ts'

export type CreateEntityKind =
  | 'contact'
  | 'company'
  | 'deal'
  | 'ticket'
  | 'task'
  | 'campaign'
  | 'workflow'

interface QuickCreateModalProps {
  open: boolean
  initialKind: CreateEntityKind
  owners: Owner[]
  stages: PipelineStage[]
  activeOwnerId: number
  onClose: () => void
  onCreated: (message: string) => void
}

const ENTITY_TABS: Array<{ key: CreateEntityKind; label: string }> = [
  { key: 'contact', label: 'Contact' },
  { key: 'company', label: 'Company' },
  { key: 'deal', label: 'Deal' },
  { key: 'ticket', label: 'Ticket' },
  { key: 'task', label: 'Task' },
  { key: 'campaign', label: 'Campaign' },
  { key: 'workflow', label: 'Workflow' },
]

export function QuickCreateModal({
  open,
  initialKind,
  owners,
  stages,
  activeOwnerId,
  onClose,
  onCreated,
}: QuickCreateModalProps) {
  const [kind, setKind] = useState<CreateEntityKind>(initialKind)
  const [companies, setCompanies] = useState<Company[]>([])
  const [contacts, setContacts] = useState<Contact[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Contact fields (exact website form fields — no Job Title)
  const [firstName, setFirstName] = useState('')
  const [lastName, setLastName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [clientType, setClientType] = useState<ClientType | ''>('')
  const [booksBehind, setBooksBehind] = useState<BooksBehind | ''>('')
  const [currentSoftware, setCurrentSoftware] = useState<CurrentSoftware | ''>('')
  const [primaryService, setPrimaryService] = useState<PrimaryService | ''>('')
  const [helpMessage, setHelpMessage] = useState('')
  const [lifecycle, setLifecycle] = useState('lead')
  const [leadStatus, setLeadStatus] = useState('new')
  const [source, setSource] = useState('Website — Contact Us')

  // Company fields
  const [companyName, setCompanyName] = useState('')
  const [domain, setDomain] = useState('')
  const [industry, setIndustry] = useState('Technology')
  const [employees, setEmployees] = useState('50')
  const [annualRevenue, setAnnualRevenue] = useState('5000000')
  const [city, setCity] = useState('')
  const [country, setCountry] = useState('United States')

  // Deal fields
  const [dealTitle, setDealTitle] = useState('')
  const [dealAmount, setDealAmount] = useState('25000')
  const [dealStage, setDealStage] = useState('appointment_scheduled')
  const [priority, setPriority] = useState<'low' | 'medium' | 'high' | 'urgent'>('medium')
  const [closeDate, setCloseDate] = useState(() => {
    const d = new Date()
    d.setDate(d.getDate() + 30)
    return d.toISOString().slice(0, 10)
  })

  // Ticket fields
  const [ticketSubject, setTicketSubject] = useState('')
  const [ticketDescription, setTicketDescription] = useState('')
  const [ticketCategory, setTicketCategory] = useState('Technical Support')

  // Task fields
  const [taskTitle, setTaskTitle] = useState('')
  const [taskType, setTaskType] = useState<'call' | 'email' | 'todo' | 'meeting'>('call')
  const [taskDue, setTaskDue] = useState(() => new Date().toISOString().slice(0, 10))

  // Campaign fields
  const [campName, setCampName] = useState('')
  const [campSubject, setCampSubject] = useState('')
  const [campBody, setCampBody] = useState('')
  const [campSegment, setCampSegment] = useState('all')

  // Workflow fields
  const [wfName, setWfName] = useState('')
  const [wfDesc, setWfDesc] = useState('')
  const [wfTriggerType, setWfTriggerType] = useState<
    'contact_lifecycle' | 'deal_stage' | 'ticket_priority'
  >('contact_lifecycle')
  const [wfTriggerVal, setWfTriggerVal] = useState('mql')
  const [wfActionType, setWfActionType] = useState<
    'create_task' | 'log_activity' | 'promote_lead_status'
  >('create_task')
  const [wfActionCfg, setWfActionCfg] = useState('Call lead within 2 hours')

  // Shared associations
  const [selectedCompanyId, setSelectedCompanyId] = useState('')
  const [selectedContactId, setSelectedContactId] = useState('')
  const [ownerId, setOwnerId] = useState(String(activeOwnerId || 1))

  useEffect(() => {
    setKind(initialKind)
    setError(null)
  }, [initialKind, open])

  useEffect(() => {
    setOwnerId(String(activeOwnerId || 1))
  }, [activeOwnerId])

  useEffect(() => {
    if (!open) return
    Promise.all([api.getCompanies(), api.getContacts()])
      .then(([co, ct]) => {
        setCompanies(co)
        setContacts(ct)
      })
      .catch(() => undefined)
  }, [open])

  if (!open) return null

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError(null)
    try {
      if (kind === 'contact') {
        await api.createContact({
          first_name: firstName,
          last_name: lastName,
          email,
          phone,
          client_type: (clientType || null) as ClientType | null,
          books_behind: (booksBehind || null) as BooksBehind | null,
          current_software: (currentSoftware || null) as CurrentSoftware | null,
          primary_service: (primaryService || null) as PrimaryService | null,
          help_message: helpMessage.trim() || null,
          consent: 1,
          lifecycle_stage: lifecycle as Contact['lifecycle_stage'],
          lead_status: leadStatus as Contact['lead_status'],
          source,
          company_id: selectedCompanyId ? Number(selectedCompanyId) : null,
          owner_id: Number(ownerId) || 1,
        })
        setFirstName('')
        setLastName('')
        setEmail('')
        setPhone('')
        setClientType('')
        setBooksBehind('')
        setCurrentSoftware('')
        setPrimaryService('')
        setHelpMessage('')
        onCreated('Contact created successfully')
      } else if (kind === 'company') {
        await api.createCompany({
          name: companyName,
          domain,
          industry,
          employees: Number(employees) || 0,
          annual_revenue: Number(annualRevenue) || 0,
          city,
          country,
          lifecycle_stage: lifecycle as Company['lifecycle_stage'],
          owner_id: Number(ownerId) || 1,
        })
        setCompanyName('')
        setDomain('')
        setCity('')
        onCreated('Company created successfully')
      } else if (kind === 'deal') {
        await api.createDeal({
          title: dealTitle,
          amount: Number(dealAmount) || 0,
          stage: dealStage,
          priority,
          close_date: closeDate,
          company_id: selectedCompanyId ? Number(selectedCompanyId) : null,
          contact_id: selectedContactId ? Number(selectedContactId) : null,
          owner_id: Number(ownerId) || 1,
        })
        setDealTitle('')
        onCreated('Deal added to pipeline')
      } else if (kind === 'ticket') {
        await api.createTicket({
          subject: ticketSubject,
          description: ticketDescription,
          priority,
          category: ticketCategory,
          company_id: selectedCompanyId ? Number(selectedCompanyId) : null,
          contact_id: selectedContactId ? Number(selectedContactId) : null,
          owner_id: Number(ownerId) || 4,
        })
        setTicketSubject('')
        setTicketDescription('')
        onCreated('Support ticket created')
      } else if (kind === 'task') {
        await api.createTask({
          title: taskTitle,
          type: taskType,
          priority,
          due_date: taskDue,
          contact_id: selectedContactId ? Number(selectedContactId) : null,
          company_id: selectedCompanyId ? Number(selectedCompanyId) : null,
          owner_id: Number(ownerId) || 1,
        })
        setTaskTitle('')
        onCreated('Task scheduled')
      } else if (kind === 'campaign') {
        await api.createCampaign({
          name: campName,
          subject: campSubject,
          body: campBody,
          segment: campSegment as 'all',
          status: 'draft',
        })
        setCampName('')
        setCampSubject('')
        setCampBody('')
        onCreated('Email campaign draft created')
      } else if (kind === 'workflow') {
        await api.createWorkflow({
          name: wfName,
          description: wfDesc,
          trigger_type: wfTriggerType,
          trigger_value: wfTriggerVal,
          action_type: wfActionType,
          action_config: wfActionCfg,
          is_active: 1,
        })
        setWfName('')
        setWfDesc('')
        onCreated('Automation workflow created')
      }
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h3>Create New Record</h3>
            <div className="sub-text">Add to your unified PulseCRM database</div>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={onClose}
            aria-label="Close modal"
          >
            <X size={18} />
          </button>
        </div>

        <div
          style={{
            padding: '10px 22px',
            borderBottom: '1px solid var(--border-subtle)',
            background: 'var(--bg-surface-subtle)',
            display: 'flex',
            gap: 6,
            flexWrap: 'wrap',
          }}
        >
          {ENTITY_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              className={`segmented-btn ${kind === t.key ? 'active' : ''}`}
              onClick={() => {
                setKind(t.key)
                setError(null)
              }}
            >
              {t.label}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit}>
          <div className="modal-body">
            {error && (
              <div
                style={{
                  background: 'var(--crimson-soft)',
                  color: 'var(--crimson)',
                  padding: '9px 12px',
                  borderRadius: 7,
                  fontSize: 13,
                  fontWeight: 500,
                }}
              >
                {error}
              </div>
            )}

            {kind === 'contact' && (
              <>
                <div className="form-grid-2">
                  <div className="form-field">
                    <label>First Name *</label>
                    <input
                      className="input"
                      required
                      value={firstName}
                      onChange={(e) => setFirstName(e.target.value)}
                      placeholder="Jordan"
                    />
                  </div>
                  <div className="form-field">
                    <label>Last Name</label>
                    <input
                      className="input"
                      value={lastName}
                      onChange={(e) => setLastName(e.target.value)}
                      placeholder="Rivera (optional)"
                    />
                  </div>
                </div>
                <div className="form-grid-2">
                  <div className="form-field">
                    <label>Email *</label>
                    <input
                      className="input"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="jordan@company.com"
                    />
                  </div>
                  <div className="form-field">
                    <label>Phone *</label>
                    <input
                      className="input"
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+1 (415) 555-0199"
                    />
                  </div>
                </div>
                <div className="form-grid-2">
                  <div className="form-field">
                    <label>Business / Firm Name</label>
                    <select
                      className="select"
                      value={selectedCompanyId}
                      onChange={(e) => setSelectedCompanyId(e.target.value)}
                    >
                      <option value="">No Company</option>
                      {companies.map((co) => (
                        <option key={co.id} value={co.id}>
                          {co.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="form-field">
                    <label>I am a</label>
                    <select
                      className="select"
                      value={clientType}
                      onChange={(e) => setClientType(e.target.value as ClientType | '')}
                    >
                      <option value="">—</option>
                      {CLIENT_TYPE_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="form-grid-2">
                  <div className="form-field">
                    <label>Are your books currently behind?</label>
                    <select
                      className="select"
                      value={booksBehind}
                      onChange={(e) => setBooksBehind(e.target.value as BooksBehind | '')}
                    >
                      <option value="">—</option>
                      {BOOKS_BEHIND_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="form-field">
                    <label>Current software</label>
                    <select
                      className="select"
                      value={currentSoftware}
                      onChange={(e) => setCurrentSoftware(e.target.value as CurrentSoftware | '')}
                    >
                      <option value="">—</option>
                      {CURRENT_SOFTWARE_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="form-field">
                  <label>Primary service</label>
                  <select
                    className="select"
                    value={primaryService}
                    onChange={(e) => setPrimaryService(e.target.value as PrimaryService | '')}
                  >
                    <option value="">—</option>
                    {PRIMARY_SERVICE_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="form-field">
                  <label>What would you like help with?</label>
                  <textarea
                    className="textarea"
                    rows={2}
                    value={helpMessage}
                    onChange={(e) => setHelpMessage(e.target.value)}
                    placeholder="Optional notes from the lead..."
                  />
                </div>
                <div className="form-grid-2">
                  <div className="form-field">
                    <label>Lifecycle Stage</label>
                    <select
                      className="select"
                      value={lifecycle}
                      onChange={(e) => setLifecycle(e.target.value)}
                    >
                      {LIFECYCLE_STAGES.map((st) => (
                        <option key={st} value={st}>
                          {lifecycleLabel(st)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="form-field">
                    <label>Lead Status</label>
                    <select
                      className="select"
                      value={leadStatus}
                      onChange={(e) => setLeadStatus(e.target.value)}
                    >
                      {LEAD_STATUSES.map((st) => (
                        <option key={st} value={st}>
                          {st.replace('_', ' ')}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="form-grid-2">
                  <div className="form-field">
                    <label>Acquisition Source</label>
                    <input
                      className="input"
                      value={source}
                      onChange={(e) => setSource(e.target.value)}
                    />
                  </div>
                  <div className="form-field">
                    <label>Owner</label>
                    <select
                      className="select"
                      value={ownerId}
                      onChange={(e) => setOwnerId(e.target.value)}
                    >
                      {owners.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </>
            )}

            {kind === 'company' && (
              <>
                <div className="form-grid-2">
                  <div className="form-field">
                    <label>Company Name *</label>
                    <input
                      className="input"
                      required
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                      placeholder="Acme Cloud Corp"
                    />
                  </div>
                  <div className="form-field">
                    <label>Domain</label>
                    <input
                      className="input"
                      value={domain}
                      onChange={(e) => setDomain(e.target.value)}
                      placeholder="acmecloud.io"
                    />
                  </div>
                </div>
                <div className="form-grid-2">
                  <div className="form-field">
                    <label>Industry</label>
                    <input
                      className="input"
                      value={industry}
                      onChange={(e) => setIndustry(e.target.value)}
                    />
                  </div>
                  <div className="form-field">
                    <label>Lifecycle Stage</label>
                    <select
                      className="select"
                      value={lifecycle}
                      onChange={(e) => setLifecycle(e.target.value)}
                    >
                      {LIFECYCLE_STAGES.map((st) => (
                        <option key={st} value={st}>
                          {lifecycleLabel(st)}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="form-grid-2">
                  <div className="form-field">
                    <label>Employees</label>
                    <input
                      className="input"
                      type="number"
                      min="0"
                      value={employees}
                      onChange={(e) => setEmployees(e.target.value)}
                    />
                  </div>
                  <div className="form-field">
                    <label>Annual Revenue (USD)</label>
                    <input
                      className="input"
                      type="number"
                      min="0"
                      value={annualRevenue}
                      onChange={(e) => setAnnualRevenue(e.target.value)}
                    />
                  </div>
                </div>
                <div className="form-grid-2">
                  <div className="form-field">
                    <label>City</label>
                    <input
                      className="input"
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      placeholder="San Francisco"
                    />
                  </div>
                  <div className="form-field">
                    <label>Country</label>
                    <input
                      className="input"
                      value={country}
                      onChange={(e) => setCountry(e.target.value)}
                    />
                  </div>
                </div>
              </>
            )}

            {kind === 'deal' && (
              <>
                <div className="form-field">
                  <label>Deal Name *</label>
                  <input
                    className="input"
                    required
                    value={dealTitle}
                    onChange={(e) => setDealTitle(e.target.value)}
                    placeholder="Acme Annual Enterprise Platform"
                  />
                </div>
                <div className="form-grid-2">
                  <div className="form-field">
                    <label>Deal Amount (USD)</label>
                    <input
                      className="input"
                      type="number"
                      min="0"
                      value={dealAmount}
                      onChange={(e) => setDealAmount(e.target.value)}
                    />
                  </div>
                  <div className="form-field">
                    <label>Pipeline Stage</label>
                    <select
                      className="select"
                      value={dealStage}
                      onChange={(e) => setDealStage(e.target.value)}
                    >
                      {stages.map((s) => (
                        <option key={s.key} value={s.key}>
                          {s.label} ({s.probability}%)
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="form-grid-2">
                  <div className="form-field">
                    <label>Close Date</label>
                    <input
                      className="input"
                      type="date"
                      value={closeDate}
                      onChange={(e) => setCloseDate(e.target.value)}
                    />
                  </div>
                  <div className="form-field">
                    <label>Priority</label>
                    <select
                      className="select"
                      value={priority}
                      onChange={(e) => setPriority(e.target.value as 'medium')}
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                      <option value="urgent">Urgent</option>
                    </select>
                  </div>
                </div>
                <div className="form-grid-2">
                  <div className="form-field">
                    <label>Associated Company</label>
                    <select
                      className="select"
                      value={selectedCompanyId}
                      onChange={(e) => setSelectedCompanyId(e.target.value)}
                    >
                      <option value="">None</option>
                      {companies.map((co) => (
                        <option key={co.id} value={co.id}>
                          {co.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="form-field">
                    <label>Primary Contact</label>
                    <select
                      className="select"
                      value={selectedContactId}
                      onChange={(e) => setSelectedContactId(e.target.value)}
                    >
                      <option value="">None</option>
                      {contacts.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.first_name} {c.last_name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </>
            )}

            {kind === 'ticket' && (
              <>
                <div className="form-field">
                  <label>Ticket Subject *</label>
                  <input
                    className="input"
                    required
                    value={ticketSubject}
                    onChange={(e) => setTicketSubject(e.target.value)}
                    placeholder="API rate limit error during sync"
                  />
                </div>
                <div className="form-field">
                  <label>Description</label>
                  <textarea
                    className="textarea"
                    rows={3}
                    value={ticketDescription}
                    onChange={(e) => setTicketDescription(e.target.value)}
                    placeholder="Steps to reproduce or customer impact..."
                  />
                </div>
                <div className="form-grid-2">
                  <div className="form-field">
                    <label>Priority</label>
                    <select
                      className="select"
                      value={priority}
                      onChange={(e) => setPriority(e.target.value as 'medium')}
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                      <option value="urgent">Urgent</option>
                    </select>
                  </div>
                  <div className="form-field">
                    <label>Category</label>
                    <input
                      className="input"
                      value={ticketCategory}
                      onChange={(e) => setTicketCategory(e.target.value)}
                    />
                  </div>
                </div>
                <div className="form-grid-2">
                  <div className="form-field">
                    <label>Company</label>
                    <select
                      className="select"
                      value={selectedCompanyId}
                      onChange={(e) => setSelectedCompanyId(e.target.value)}
                    >
                      <option value="">None</option>
                      {companies.map((co) => (
                        <option key={co.id} value={co.id}>
                          {co.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="form-field">
                    <label>Requester Contact</label>
                    <select
                      className="select"
                      value={selectedContactId}
                      onChange={(e) => setSelectedContactId(e.target.value)}
                    >
                      <option value="">None</option>
                      {contacts.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.first_name} {c.last_name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </>
            )}

            {kind === 'task' && (
              <>
                <div className="form-field">
                  <label>Task Title *</label>
                  <input
                    className="input"
                    required
                    value={taskTitle}
                    onChange={(e) => setTaskTitle(e.target.value)}
                    placeholder="Follow up with procurement on redlines"
                  />
                </div>
                <div className="form-grid-2">
                  <div className="form-field">
                    <label>Task Type</label>
                    <select
                      className="select"
                      value={taskType}
                      onChange={(e) => setTaskType(e.target.value as 'call')}
                    >
                      <option value="call">Call</option>
                      <option value="email">Email</option>
                      <option value="meeting">Meeting</option>
                      <option value="todo">To-Do</option>
                    </select>
                  </div>
                  <div className="form-field">
                    <label>Due Date</label>
                    <input
                      className="input"
                      type="date"
                      value={taskDue}
                      onChange={(e) => setTaskDue(e.target.value)}
                    />
                  </div>
                </div>
                <div className="form-grid-2">
                  <div className="form-field">
                    <label>Priority</label>
                    <select
                      className="select"
                      value={priority}
                      onChange={(e) => setPriority(e.target.value as 'medium')}
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                      <option value="urgent">Urgent</option>
                    </select>
                  </div>
                  <div className="form-field">
                    <label>Linked Contact</label>
                    <select
                      className="select"
                      value={selectedContactId}
                      onChange={(e) => setSelectedContactId(e.target.value)}
                    >
                      <option value="">None</option>
                      {contacts.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.first_name} {c.last_name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </>
            )}

            {kind === 'campaign' && (
              <>
                <div className="form-field">
                  <label>Campaign Name *</label>
                  <input
                    className="input"
                    required
                    value={campName}
                    onChange={(e) => setCampName(e.target.value)}
                    placeholder="Q1 Customer Expansion Outreach"
                  />
                </div>
                <div className="form-field">
                  <label>Email Subject Line *</label>
                  <input
                    className="input"
                    required
                    value={campSubject}
                    onChange={(e) => setCampSubject(e.target.value)}
                    placeholder="Unlock 2x faster deal velocity with PulseCRM"
                  />
                </div>
                <div className="form-field">
                  <label>Target Audience Segment</label>
                  <select
                    className="select"
                    value={campSegment}
                    onChange={(e) => setCampSegment(e.target.value)}
                  >
                    <option value="all">All Contacts</option>
                    {LIFECYCLE_STAGES.map((st) => (
                      <option key={st} value={st}>
                        Lifecycle: {lifecycleLabel(st)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="form-field">
                  <label>Email Message Body</label>
                  <textarea
                    className="textarea"
                    rows={4}
                    value={campBody}
                    onChange={(e) => setCampBody(e.target.value)}
                    placeholder="Write your personalized email copy..."
                  />
                </div>
              </>
            )}

            {kind === 'workflow' && (
              <>
                <div className="form-field">
                  <label>Workflow Name *</label>
                  <input
                    className="input"
                    required
                    value={wfName}
                    onChange={(e) => setWfName(e.target.value)}
                    placeholder="Auto-Assign Onboarding Call for New Customers"
                  />
                </div>
                <div className="form-field">
                  <label>Description</label>
                  <input
                    className="input"
                    value={wfDesc}
                    onChange={(e) => setWfDesc(e.target.value)}
                    placeholder="Describe what this workflow automates"
                  />
                </div>
                <div className="form-grid-2">
                  <div className="form-field">
                    <label>Trigger Object</label>
                    <select
                      className="select"
                      value={wfTriggerType}
                      onChange={(e) => {
                        const next = e.target.value as
                          | 'contact_lifecycle'
                          | 'deal_stage'
                          | 'ticket_priority'
                        setWfTriggerType(next)
                        if (next === 'contact_lifecycle') setWfTriggerVal('mql')
                        if (next === 'deal_stage') setWfTriggerVal('contract_sent')
                        if (next === 'ticket_priority') setWfTriggerVal('urgent')
                      }}
                    >
                      <option value="contact_lifecycle">Contact Lifecycle Stage</option>
                      <option value="deal_stage">Deal Pipeline Stage</option>
                      <option value="ticket_priority">Ticket Priority</option>
                    </select>
                  </div>
                  <div className="form-field">
                    <label>Matches Value</label>
                    {wfTriggerType === 'contact_lifecycle' && (
                      <select
                        className="select"
                        value={wfTriggerVal}
                        onChange={(e) => setWfTriggerVal(e.target.value)}
                      >
                        {LIFECYCLE_STAGES.map((st) => (
                          <option key={st} value={st}>
                            {lifecycleLabel(st)}
                          </option>
                        ))}
                      </select>
                    )}
                    {wfTriggerType === 'deal_stage' && (
                      <select
                        className="select"
                        value={wfTriggerVal}
                        onChange={(e) => setWfTriggerVal(e.target.value)}
                      >
                        {stages.map((st) => (
                          <option key={st.key} value={st.key}>
                            {st.label}
                          </option>
                        ))}
                      </select>
                    )}
                    {wfTriggerType === 'ticket_priority' && (
                      <select
                        className="select"
                        value={wfTriggerVal}
                        onChange={(e) => setWfTriggerVal(e.target.value)}
                      >
                        <option value="urgent">Urgent</option>
                        <option value="high">High</option>
                        <option value="medium">Medium</option>
                        <option value="low">Low</option>
                      </select>
                    )}
                  </div>
                </div>
                <div className="form-grid-2">
                  <div className="form-field">
                    <label>Automated Action</label>
                    <select
                      className="select"
                      value={wfActionType}
                      onChange={(e) =>
                        setWfActionType(
                          e.target.value as
                            | 'create_task'
                            | 'log_activity'
                            | 'promote_lead_status'
                        )
                      }
                    >
                      <option value="create_task">Create Follow-Up Task</option>
                      <option value="log_activity">Log Timeline Note</option>
                      <option value="promote_lead_status">Update Contact Lead Status</option>
                    </select>
                  </div>
                  <div className="form-field">
                    <label>Action Detail / Value</label>
                    <input
                      className="input"
                      value={wfActionCfg}
                      onChange={(e) => setWfActionCfg(e.target.value)}
                      placeholder="Task title, note text, or lead status"
                    />
                  </div>
                </div>
              </>
            )}
          </div>

          <div className="modal-footer">
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button id="btn-submit-quick-create" type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving...' : `Create ${ENTITY_TABS.find((t) => t.key === kind)?.label}`}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

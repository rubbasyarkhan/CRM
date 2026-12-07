import type {
  BooksBehind,
  ClientType,
  CurrentSoftware,
  FormSource,
  LeadType,
  PrimaryService,
  TrafficSource,
} from './leadTrackingConstants.ts'

export type {
  BooksBehind,
  ClientType,
  CurrentSoftware,
  FormSource,
  LeadType,
  PrimaryService,
  TrafficSource,
}

export type LifecycleStage =
  | 'subscriber'
  | 'lead'
  | 'mql'
  | 'sql'
  | 'opportunity'
  | 'customer'
  | 'evangelist'

export type LeadStatus =
  | 'new'
  | 'open'
  | 'in_progress'
  | 'open_deal'
  | 'unqualified'
  | 'connected'

export type Priority = 'low' | 'medium' | 'high' | 'urgent'

export type TicketStatus =
  | 'new'
  | 'waiting_contact'
  | 'waiting_us'
  | 'closed'

export type TaskType = 'call' | 'email' | 'todo' | 'meeting'

export type ActivityType =
  | 'note'
  | 'email'
  | 'call'
  | 'meeting'
  | 'task'
  | 'deal_stage'
  | 'campaign'
  | 'workflow'

export type CampaignStatus = 'draft' | 'scheduled' | 'sent'

export type RbacRole = 'admin' | 'manager' | 'rep' | 'viewer'

export type IntegrationCategory =
  | 'email_calendar'
  | 'messaging'
  | 'commerce'
  | 'marketing'
  | 'developer'

export type IntegrationStatus = 'connected' | 'disconnected'

export interface Owner {
  id: number
  name: string
  email: string
  role: string
  rbac_role?: RbacRole
  avatar_color: string
}

export interface AuthState {
  authenticated: boolean
  user: Owner | null
  enforceAuth: boolean
  activeSessions: number
  activeApiKeys: number
  inboundWebhookToken: string
  metaVerifyToken?: string
}

export interface ApiKeyRecord {
  id: number
  name: string
  key_prefix: string
  scopes: string
  owner_id: number | null
  owner_name?: string | null
  last_used_at: string | null
  revoked_at: string | null
  created_at: string
}

export interface AuditLogEntry {
  id: number
  actor_id: number | null
  actor_name: string
  action: string
  resource_type: string
  resource_id: string
  details: string
  ip_address: string
  created_at: string
}

export interface IntegrationApp {
  id: number
  slug: string
  name: string
  category: IntegrationCategory
  description: string
  auth_type: 'oauth2' | 'api_key' | 'webhook'
  status: IntegrationStatus
  config: Record<string, string>
  sync_count: number
  last_synced_at: string | null
  connected_at: string | null
  updated_at: string
}

export interface WebhookDelivery {
  id: number
  webhook_id: number
  event_name: string
  payload_summary: string
  signature: string
  status_code: number
  success: number
  response_note: string
  delivered_at: string
}

export interface OutboundWebhook {
  id: number
  name: string
  target_url: string
  events: string
  signing_secret_preview: string
  is_active: number
  delivery_count: number
  last_status: number | null
  last_triggered_at: string | null
  created_at: string
  recent_deliveries?: WebhookDelivery[]
}

export type MeetingStatus = 'scheduled' | 'completed' | 'no_show' | 'canceled'
export type MeetingSource = 'calendly' | 'manual' | 'google_calendar'

export interface Meeting {
  id: number
  title: string
  event_type: string
  status: MeetingStatus
  start_time: string
  end_time: string
  timezone: string
  meeting_url: string
  source: MeetingSource
  external_id: string
  invitee_name: string
  invitee_email: string
  notes: string
  contact_id: number | null
  contact_name?: string | null
  contact_lifecycle?: LifecycleStage | null
  contact_lead_status?: LeadStatus | null
  company_id: number | null
  company_name?: string | null
  deal_id: number | null
  deal_title?: string | null
  owner_id: number | null
  owner_name?: string | null
  owner_color?: string | null
  created_at: string
  updated_at: string
}

export type EmailDirection = 'inbound' | 'outbound'
export type EmailFolder = 'inbox' | 'sent' | 'drafts'

export interface EmailMessage {
  id: number
  direction: EmailDirection
  folder: EmailFolder
  status: string
  from_email: string
  from_name: string
  to_email: string
  to_name: string
  subject: string
  body: string
  snippet: string
  thread_id: string
  provider: string
  external_id: string
  is_read: number
  contact_id: number | null
  contact_name?: string | null
  contact_lifecycle?: LifecycleStage | null
  contact_lead_status?: LeadStatus | null
  company_id: number | null
  company_name?: string | null
  deal_id: number | null
  deal_title?: string | null
  owner_id: number | null
  owner_name?: string | null
  sent_at: string
  created_at: string
}

export interface PipelineStage {
  id: number
  key: string
  label: string
  probability: number
  sort_order: number
  color: string
}

export interface Company {
  id: number
  name: string
  domain: string
  industry: string
  employees: number
  annual_revenue: number
  city: string
  country: string
  lifecycle_stage: LifecycleStage
  owner_id: number | null
  owner_name?: string | null
  owner_color?: string | null
  contact_count?: number
  deal_count?: number
  total_deal_value?: number
  created_at: string
  updated_at: string
}

export interface Contact {
  id: number
  first_name: string
  last_name: string
  email: string
  phone: string
  job_title: string
  lifecycle_stage: LifecycleStage
  lead_status: LeadStatus
  source: string
  company_id: number | null
  company_name?: string | null
  owner_id: number | null
  owner_name?: string | null
  owner_color?: string | null
  deal_count?: number
  lead_score?: number
  client_type?: ClientType | null
  books_behind?: BooksBehind | null
  current_software?: CurrentSoftware | null
  primary_service?: PrimaryService | null
  help_message?: string | null
  consent?: number
  consent_at?: string | null
  lead_type?: LeadType | null
  traffic_source?: TrafficSource | null
  form_source?: FormSource | null
  utm_source?: string | null
  utm_medium?: string | null
  utm_campaign?: string | null
  gclid?: string | null
  fbclid?: string | null
  landing_url?: string | null
  referrer?: string | null
  created_at: string
  updated_at: string
}

export interface Deal {
  id: number
  title: string
  amount: number
  stage: string
  stage_label?: string
  stage_probability?: number
  stage_color?: string
  priority: Priority
  close_date: string
  company_id: number | null
  company_name?: string | null
  contact_id: number | null
  contact_name?: string | null
  owner_id: number | null
  owner_name?: string | null
  owner_color?: string | null
  created_at: string
  updated_at: string
}

export interface Ticket {
  id: number
  subject: string
  description: string
  status: TicketStatus
  priority: Priority
  category: string
  company_id: number | null
  company_name?: string | null
  contact_id: number | null
  contact_name?: string | null
  owner_id: number | null
  owner_name?: string | null
  owner_color?: string | null
  created_at: string
  updated_at: string
}

export interface Task {
  id: number
  title: string
  type: TaskType
  priority: Priority
  due_date: string
  completed: number
  contact_id: number | null
  contact_name?: string | null
  company_id: number | null
  company_name?: string | null
  deal_id: number | null
  deal_title?: string | null
  owner_id: number | null
  owner_name?: string | null
  created_at: string
}

export interface Activity {
  id: number
  type: ActivityType
  subject: string
  body: string
  contact_id: number | null
  contact_name?: string | null
  company_id: number | null
  company_name?: string | null
  deal_id: number | null
  deal_title?: string | null
  ticket_id: number | null
  owner_id: number | null
  owner_name?: string | null
  owner_color?: string | null
  created_at: string
}

export interface Campaign {
  id: number
  name: string
  subject: string
  body: string
  segment: LifecycleStage | 'all'
  status: CampaignStatus
  sent_count: number
  open_count: number
  click_count: number
  reply_count: number
  sent_at: string | null
  created_at: string
}

export interface WorkflowRun {
  id: number
  workflow_id: number
  affected_count: number
  summary: string
  executed_at: string
}

export interface Workflow {
  id: number
  name: string
  description: string
  trigger_type: 'contact_lifecycle' | 'deal_stage' | 'ticket_priority'
  trigger_value: string
  action_type: 'create_task' | 'log_activity' | 'promote_lead_status'
  action_config: string
  is_active: number
  run_count: number
  last_run_at: string | null
  created_at: string
  recent_runs?: WorkflowRun[]
}

export interface DashboardData {
  kpis: {
    openPipelineValue: number
    weightedForecast: number
    closedWonRevenue: number
    winRate: number
    totalContacts: number
    totalCompanies: number
    openDealsCount: number
    openTicketsCount: number
    overdueTasksCount: number
    upcomingMeetingsCount?: number
    unreadEmailsCount?: number
  }
  funnel: Array<{
    key: string
    label: string
    color: string
    probability: number
    count: number
    amount: number
    weightedAmount: number
  }>
  monthlyRevenue: Array<{
    month: string
    won: number
    pipeline: number
  }>
  lifecycleBreakdown: Array<{
    stage: string
    count: number
  }>
  recentActivities: Activity[]
  upcomingTasks: Task[]
  upcomingMeetings?: Meeting[]
}

export interface SearchResults {
  contacts: Contact[]
  companies: Company[]
  deals: Deal[]
  tickets: Ticket[]
  tasks: Task[]
}

export interface ContactDetail {
  record: Contact
  attribution?: ContactAttribution | null
  company: Company | null
  deals: Deal[]
  tickets: Ticket[]
  tasks: Task[]
  activities: Activity[]
  meetings?: Meeting[]
  emails?: EmailMessage[]
}

export interface CompanyDetail {
  record: Company
  contacts: Contact[]
  deals: Deal[]
  tickets: Ticket[]
  tasks: Task[]
  activities: Activity[]
  meetings?: Meeting[]
  emails?: EmailMessage[]
}

export interface DealDetail {
  record: Deal
  company: Company | null
  contact: Contact | null
  tasks: Task[]
  activities: Activity[]
}

export interface TicketDetail {
  record: Ticket
  company: Company | null
  contact: Contact | null
  activities: Activity[]
}

export type CsvDuplicateMode = 'skip' | 'update'

export interface CsvImportMapping {
  email: string
  first_name?: string
  last_name?: string
  full_name?: string
  phone?: string
  job_title?: string
  company?: string
  domain?: string
  industry?: string
  lifecycle_stage?: string
  lead_status?: string
  source?: string
}

export interface CsvImportPreview {
  headers: string[]
  suggestedMapping: CsvImportMapping
  totalRows: number
  validRows: number
  duplicateEmails: number
  invalidRows: number
  sampleRows: Array<Record<string, string>>
}

export interface CsvImportResult {
  createdContacts: number
  updatedContacts: number
  skippedDuplicates: number
  createdCompanies: number
  invalidRows: number
  errors: Array<{ row: number; reason: string }>
}

export interface LeadFormField {
  key: 'first_name' | 'last_name' | 'email' | 'company' | 'phone' | 'job_title' | 'notes'
  label: string
  required: boolean
}

export interface LeadForm {
  id: number
  name: string
  slug: string
  headline: string
  description: string
  submit_label: string
  redirect_calendly_url: string
  target_lifecycle: LifecycleStage
  create_deal: number
  fields: LeadFormField[]
  submission_count: number
  is_active: number
  created_at: string
}

export interface SequenceStep {
  step_number: number
  delay_days: number
  channel: 'email' | 'call' | 'task'
  subject: string
  body: string
}

export interface SequenceEnrollment {
  id: number
  sequence_id: number
  sequence_name?: string
  contact_id: number
  contact_name?: string
  contact_email?: string
  company_name?: string | null
  current_step: number
  total_steps: number
  status: 'active' | 'completed' | 'replied_stopped' | 'paused'
  last_executed_at: string | null
  enrolled_at: string
}

export interface Sequence {
  id: number
  name: string
  description: string
  target_persona: string
  steps: SequenceStep[]
  is_active: number
  enrolled_count: number
  replied_count: number
  created_at: string
  enrollments?: SequenceEnrollment[]
}

export interface Product {
  id: number
  name: string
  sku: string
  category: string
  unit_price: number
  billing_cycle: 'monthly' | 'annual' | 'one_time'
  description: string
  is_active: number
  created_at: string
}

export interface QuoteLineItem {
  product_id: number | null
  name: string
  quantity: number
  unit_price: number
}

export type QuoteStatus = 'draft' | 'sent' | 'accepted' | 'declined'

export interface Quote {
  id: number
  quote_number: string
  title: string
  status: QuoteStatus
  contact_id: number | null
  contact_name?: string | null
  contact_email?: string | null
  company_id: number | null
  company_name?: string | null
  deal_id: number | null
  deal_title?: string | null
  items: QuoteLineItem[]
  discount_pct: number
  subtotal: number
  total: number
  valid_until: string
  notes: string
  owner_id: number | null
  owner_name?: string | null
  created_at: string
  updated_at: string
}

export interface ContactAttribution {
  id: number
  contact_id: number
  form_source: FormSource
  lead_type: LeadType
  traffic_source: TrafficSource
  utm_source: string | null
  utm_medium: string | null
  utm_campaign: string | null
  utm_content: string | null
  utm_term: string | null
  gclid: string | null
  fbclid: string | null
  landing_url: string | null
  referrer: string | null
  first_touched_at: string | null
  created_at: string
  updated_at: string
}

export interface WebsiteFormAttributionPayload {
  utm_source?: string | null
  utm_medium?: string | null
  utm_campaign?: string | null
  utm_content?: string | null
  utm_term?: string | null
  gclid?: string | null
  fbclid?: string | null
  landing_url?: string | null
  referrer?: string | null
  first_touched_at?: string | null
}

export interface WebsiteFormSubmissionPayload {
  form_source: FormSource
  first_name?: string
  full_name?: string
  email?: string
  work_email?: string
  phone: string
  business_name?: string
  books_behind?: BooksBehind
  client_type?: ClientType
  current_software?: CurrentSoftware | ''
  primary_service?: PrimaryService | ''
  help_message?: string
  consent: boolean
  attribution?: WebsiteFormAttributionPayload | null
  honeypot?: string
}

export interface WebsiteFormSubmissionResponse {
  submitted: boolean
  accepted?: boolean
  ignored?: boolean
  created?: boolean
  contactId?: number
  contact?: Contact
  attribution?: ContactAttribution | null
  attributionPreserved?: boolean
}




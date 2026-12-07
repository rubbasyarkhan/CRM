import type {
  Activity,
  ApiKeyRecord,
  AuditLogEntry,
  AuthState,
  Campaign,
  Company,
  CompanyDetail,
  Contact,
  ContactDetail,
  CsvDuplicateMode,
  CsvImportMapping,
  CsvImportPreview,
  CsvImportResult,
  DashboardData,
  Deal,
  DealDetail,
  EmailMessage,
  IntegrationApp,
  LeadForm,
  LeadFormField,
  Meeting,
  OutboundWebhook,
  Owner,
  PipelineStage,
  Product,
  Quote,
  QuoteLineItem,
  SearchResults,
  Sequence,
  SequenceEnrollment,
  SequenceStep,
  Task,
  Ticket,
  TicketDetail,
  WebhookDelivery,
  WebsiteFormSubmissionPayload,
  WebsiteFormSubmissionResponse,
  Workflow,
} from '../shared/types.ts'

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  }
  if (options?.body) {
    headers['Content-Type'] = 'application/json'
  }
  const res = await fetch(url, {
    cache: 'no-store',
    credentials: 'same-origin',
    ...options,
    headers: {
      ...headers,
      ...(options?.headers as Record<string, string> | undefined),
    },
  })
  if (!res.ok) {
    let message = `Request failed (${res.status})`
    try {
      const body = (await res.json()) as { error?: string }
      if (body.error) message = body.error
    } catch {
      // ignore parse failure
    }
    throw new Error(message)
  }
  return (await res.json()) as T
}

export const api = {
  getHealth: () =>
    request<{
      status: string
      database: string
      storage?: string
      ephemeral?: boolean
      counts: Record<string, number>
    }>('/api/health'),
  getOwners: () => request<Owner[]>('/api/owners'),
  getPipelineStages: () => request<PipelineStage[]>('/api/pipeline-stages'),
  updatePipelineStage: (id: number, data: Partial<PipelineStage>) =>
    request<PipelineStage>(`/api/pipeline-stages/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  getDashboard: () => request<DashboardData>('/api/dashboard'),
  search: (q: string) => request<SearchResults>(`/api/search?q=${encodeURIComponent(q)}`),

  // Auth & Security
  getAuthMe: () => request<AuthState>('/api/auth/me'),
  login: (email: string, password: string) =>
    request<{ user: Owner; authenticated: boolean }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  register: (data: {
    name: string
    email: string
    password: string
    role?: string
    rbac_role?: string
  }) =>
    request<{ user: Owner; authenticated: boolean }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  demoLogin: (ownerId = 1) =>
    request<{ user: Owner; authenticated: boolean }>('/api/auth/demo-login', {
      method: 'POST',
      body: JSON.stringify({ ownerId }),
    }),
  logout: () => request<{ authenticated: boolean }>('/api/auth/logout', { method: 'POST' }),

  updateSecuritySettings: (data: { enforceAuth?: boolean; rotateInboundToken?: boolean }) =>
    request<{ enforceAuth: boolean; inboundWebhookToken: string }>('/api/security/settings', {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  getApiKeys: () => request<ApiKeyRecord[]>('/api/security/api-keys'),
  createApiKey: (name: string, scopes: string) =>
    request<{ key: ApiKeyRecord; plaintext: string }>('/api/security/api-keys', {
      method: 'POST',
      body: JSON.stringify({ name, scopes }),
    }),
  revokeApiKey: (id: number) =>
    request<{ revoked: boolean; id: number }>(`/api/security/api-keys/${id}`, {
      method: 'DELETE',
    }),
  getAuditLogs: (limit = 40) => request<AuditLogEntry[]>(`/api/security/audit-logs?limit=${limit}`),

  // Integrations Marketplace
  getIntegrations: (params?: { category?: string; search?: string }) => {
    const qs = new URLSearchParams()
    if (params?.category && params.category !== 'all') qs.set('category', params.category)
    if (params?.search) qs.set('search', params.search)
    const suffix = qs.toString() ? `?${qs.toString()}` : ''
    return request<IntegrationApp[]>(`/api/integrations${suffix}`)
  },
  connectIntegration: (slug: string, config: Record<string, string>) =>
    request<IntegrationApp>(`/api/integrations/${slug}/connect`, {
      method: 'POST',
      body: JSON.stringify({ config }),
    }),
  syncIntegration: (slug: string) =>
    request<{ integration: IntegrationApp; message: string }>(`/api/integrations/${slug}/sync`, {
      method: 'POST',
    }),
  disconnectIntegration: (slug: string) =>
    request<IntegrationApp>(`/api/integrations/${slug}/disconnect`, {
      method: 'POST',
    }),

  // Webhooks & Inbound Lead Capture
  getWebhooks: () => request<OutboundWebhook[]>('/api/webhooks'),
  createWebhook: (data: { name: string; target_url: string; events: string }) =>
    request<{ webhook: OutboundWebhook; signing_secret: string }>('/api/webhooks', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  toggleWebhook: (id: number, is_active: number) =>
    request<{ id: number; is_active: number }>(`/api/webhooks/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ is_active }),
    }),
  testWebhook: (id: number) =>
    request<{ delivery: WebhookDelivery; signature: string }>(`/api/webhooks/${id}/test`, {
      method: 'POST',
    }),
  deleteWebhook: (id: number) =>
    request<{ deleted: boolean; id: number }>(`/api/webhooks/${id}`, { method: 'DELETE' }),
  sendInboundLead: (
    token: string,
    payload: {
      first_name: string
      last_name: string
      email: string
      company?: string
      source?: string
      notes?: string
    }
  ) =>
    request<{ created: boolean; contact: Contact }>('/api/webhooks/inbound/lead', {
      method: 'POST',
      headers: { 'X-Webhook-Token': token },
      body: JSON.stringify(payload),
    }),

  // Contacts & Website Intake
  getContacts: (params?: {
    search?: string
    lifecycle?: string
    minScore?: number
    leadType?: string
    trafficSource?: string
    formSource?: string
  }) => {
    const qs = new URLSearchParams()
    if (params?.search) qs.set('search', params.search)
    if (params?.lifecycle && params.lifecycle !== 'all') qs.set('lifecycle', params.lifecycle)
    if (params?.minScore) qs.set('minScore', String(params.minScore))
    if (params?.leadType && params.leadType !== 'all') qs.set('leadType', params.leadType)
    if (params?.trafficSource && params.trafficSource !== 'all')
      qs.set('trafficSource', params.trafficSource)
    if (params?.formSource && params.formSource !== 'all')
      qs.set('formSource', params.formSource)
    const suffix = qs.toString() ? `?${qs.toString()}` : ''
    return request<Contact[]>(`/api/contacts${suffix}`)
  },
  submitWebsiteForm: (payload: WebsiteFormSubmissionPayload) =>
    request<WebsiteFormSubmissionResponse>('/api/intake/website-form', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getContactDetail: (id: number) => request<ContactDetail>(`/api/contacts/${id}`),
  createContact: (data: Partial<Contact>) =>
    request<Contact>('/api/contacts', { method: 'POST', body: JSON.stringify(data) }),
  updateContact: (id: number, data: Partial<Contact>) =>
    request<Contact>(`/api/contacts/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteContact: (id: number) =>
    request<{ deleted: boolean }>(`/api/contacts/${id}`, { method: 'DELETE' }),
  previewCsvImport: (csvText: string, mapping?: CsvImportMapping) =>
    request<CsvImportPreview>('/api/contacts/import/preview', {
      method: 'POST',
      body: JSON.stringify({ csvText, mapping }),
    }),
  commitCsvImport: (data: {
    csvText: string
    mapping: CsvImportMapping
    duplicateMode: CsvDuplicateMode
    defaultLifecycle?: string
    defaultSource?: string
    ownerId?: number
  }) =>
    request<CsvImportResult>('/api/contacts/import/commit', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  // Companies
  getCompanies: (params?: { search?: string; industry?: string }) => {
    const qs = new URLSearchParams()
    if (params?.search) qs.set('search', params.search)
    if (params?.industry && params.industry !== 'all') qs.set('industry', params.industry)
    const suffix = qs.toString() ? `?${qs.toString()}` : ''
    return request<Company[]>(`/api/companies${suffix}`)
  },
  getCompanyDetail: (id: number) => request<CompanyDetail>(`/api/companies/${id}`),
  createCompany: (data: Partial<Company>) =>
    request<Company>('/api/companies', { method: 'POST', body: JSON.stringify(data) }),
  updateCompany: (id: number, data: Partial<Company>) =>
    request<Company>(`/api/companies/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteCompany: (id: number) =>
    request<{ deleted: boolean }>(`/api/companies/${id}`, { method: 'DELETE' }),

  // Deals
  getDeals: (params?: { search?: string; stage?: string }) => {
    const qs = new URLSearchParams()
    if (params?.search) qs.set('search', params.search)
    if (params?.stage && params.stage !== 'all') qs.set('stage', params.stage)
    const suffix = qs.toString() ? `?${qs.toString()}` : ''
    return request<Deal[]>(`/api/deals${suffix}`)
  },
  getDealDetail: (id: number) => request<DealDetail>(`/api/deals/${id}`),
  createDeal: (data: Partial<Deal>) =>
    request<Deal>('/api/deals', { method: 'POST', body: JSON.stringify(data) }),
  updateDeal: (id: number, data: Partial<Deal>) =>
    request<Deal>(`/api/deals/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteDeal: (id: number) =>
    request<{ deleted: boolean }>(`/api/deals/${id}`, { method: 'DELETE' }),

  // Tickets
  getTickets: (params?: { search?: string; status?: string; priority?: string }) => {
    const qs = new URLSearchParams()
    if (params?.search) qs.set('search', params.search)
    if (params?.status && params.status !== 'all') qs.set('status', params.status)
    if (params?.priority && params.priority !== 'all') qs.set('priority', params.priority)
    const suffix = qs.toString() ? `?${qs.toString()}` : ''
    return request<Ticket[]>(`/api/tickets${suffix}`)
  },
  getTicketDetail: (id: number) => request<TicketDetail>(`/api/tickets/${id}`),
  createTicket: (data: Partial<Ticket>) =>
    request<Ticket>('/api/tickets', { method: 'POST', body: JSON.stringify(data) }),
  updateTicket: (id: number, data: Partial<Ticket>) =>
    request<Ticket>(`/api/tickets/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteTicket: (id: number) =>
    request<{ deleted: boolean }>(`/api/tickets/${id}`, { method: 'DELETE' }),

  // Tasks
  getTasks: (filter = 'all') => request<Task[]>(`/api/tasks?filter=${encodeURIComponent(filter)}`),
  createTask: (data: Partial<Task>) =>
    request<Task>('/api/tasks', { method: 'POST', body: JSON.stringify(data) }),
  updateTask: (id: number, data: Partial<Task>) =>
    request<Task>(`/api/tasks/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteTask: (id: number) =>
    request<{ deleted: boolean }>(`/api/tasks/${id}`, { method: 'DELETE' }),

  // Activities
  createActivity: (data: Partial<Activity>) =>
    request<Activity>('/api/activities', { method: 'POST', body: JSON.stringify(data) }),
  deleteActivity: (id: number) =>
    request<{ deleted: boolean }>(`/api/activities/${id}`, { method: 'DELETE' }),

  // Campaigns
  getCampaigns: () => request<Campaign[]>('/api/campaigns'),
  createCampaign: (data: Partial<Campaign>) =>
    request<Campaign>('/api/campaigns', { method: 'POST', body: JSON.stringify(data) }),
  sendCampaign: (id: number) =>
    request<{ campaign: Campaign; targetedContacts: number }>(`/api/campaigns/${id}/send`, {
      method: 'POST',
    }),
  deleteCampaign: (id: number) =>
    request<{ deleted: boolean }>(`/api/campaigns/${id}`, { method: 'DELETE' }),

  // Workflows
  getWorkflows: () => request<Workflow[]>('/api/workflows'),
  createWorkflow: (data: Partial<Workflow>) =>
    request<Workflow>('/api/workflows', { method: 'POST', body: JSON.stringify(data) }),
  updateWorkflow: (id: number, data: Partial<Workflow>) =>
    request<Workflow>(`/api/workflows/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  runWorkflow: (id: number) =>
    request<{ affectedCount: number; summary: string; workflow: Workflow }>(
      `/api/workflows/${id}/run`,
      { method: 'POST' }
    ),
  deleteWorkflow: (id: number) =>
    request<{ deleted: boolean }>(`/api/workflows/${id}`, { method: 'DELETE' }),

  // Meetings & Calendly
  getMeetings: (params?: { status?: string; search?: string }) => {
    const qs = new URLSearchParams()
    if (params?.status && params.status !== 'all') qs.set('status', params.status)
    if (params?.search) qs.set('search', params.search)
    const suffix = qs.toString() ? `?${qs.toString()}` : ''
    return request<Meeting[]>(`/api/meetings${suffix}`)
  },
  createMeeting: (data: Partial<Meeting> & { company_name?: string }) =>
    request<Meeting>('/api/meetings', { method: 'POST', body: JSON.stringify(data) }),
  updateMeeting: (id: number, data: Partial<Meeting>) =>
    request<Meeting>(`/api/meetings/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteMeeting: (id: number) =>
    request<{ deleted: boolean; id: number }>(`/api/meetings/${id}`, { method: 'DELETE' }),
  syncCalendly: (apiKey?: string) =>
    request<{ synced: number; message: string }>('/api/calendly/sync', {
      method: 'POST',
      body: JSON.stringify(apiKey ? { api_key: apiKey } : {}),
    }),
  simulateCalendlyBooking: (data: {
    name: string
    email: string
    company?: string
    event_type?: string
    notes?: string
  }) =>
    request<{ meeting: Meeting; contactId: number; contactCreated: boolean; dealId: number | null }>(
      '/api/calendly/simulate-booking',
      { method: 'POST', body: JSON.stringify(data) }
    ),

  // Mail Inbox & Send
  getEmails: (params?: { folder?: string; search?: string; contactId?: number }) => {
    const qs = new URLSearchParams()
    if (params?.folder && params.folder !== 'all') qs.set('folder', params.folder)
    if (params?.search) qs.set('search', params.search)
    if (params?.contactId) qs.set('contactId', String(params.contactId))
    const suffix = qs.toString() ? `?${qs.toString()}` : ''
    return request<EmailMessage[]>(`/api/emails${suffix}`)
  },
  sendEmail: (data: {
    to_email: string
    to_name?: string
    subject: string
    body: string
    contact_id?: number | null
    company_id?: number | null
    deal_id?: number | null
    thread_id?: string
    owner_id?: number
  }) =>
    request<EmailMessage>('/api/emails/send', { method: 'POST', body: JSON.stringify(data) }),
  markEmailRead: (id: number, is_read: boolean) =>
    request<{ id: number; is_read: number }>(`/api/emails/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ is_read }),
    }),
  deleteEmail: (id: number) =>
    request<{ deleted: boolean; id: number }>(`/api/emails/${id}`, { method: 'DELETE' }),
  simulateInboundEmail: (data?: {
    from_name?: string
    from_email?: string
    company?: string
    subject?: string
    body?: string
  }) =>
    request<{ email: EmailMessage; contactCreated: boolean }>('/api/emails/simulate-inbound', {
      method: 'POST',
      body: JSON.stringify(data ?? {}),
    }),

  // Lead Capture Forms
  getForms: () => request<LeadForm[]>('/api/forms'),
  createForm: (data: {
    name: string
    headline: string
    description?: string
    submit_label?: string
    redirect_calendly_url?: string
    target_lifecycle?: string
    create_deal?: number
    fields?: LeadFormField[]
  }) => request<LeadForm>('/api/forms', { method: 'POST', body: JSON.stringify(data) }),
  deleteForm: (id: number) =>
    request<{ deleted: boolean; id: number }>(`/api/forms/${id}`, { method: 'DELETE' }),
  submitPublicForm: (slug: string, payload: Record<string, string>) =>
    request<{
      submitted: boolean
      contactId: number
      dealId: number | null
      redirectUrl: string | null
    }>(`/api/forms/public/${encodeURIComponent(slug)}/submit`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Outbound Sales Sequences
  getSequences: () => request<Sequence[]>('/api/sequences'),
  createSequence: (data: {
    name: string
    description?: string
    target_persona?: string
    steps?: SequenceStep[]
  }) => request<Sequence>('/api/sequences', { method: 'POST', body: JSON.stringify(data) }),
  enrollInSequence: (sequenceId: number, contactId: number) =>
    request<SequenceEnrollment>(`/api/sequences/${sequenceId}/enroll`, {
      method: 'POST',
      body: JSON.stringify({ contact_id: contactId }),
    }),
  advanceSequenceEnrollment: (enrollmentId: number) =>
    request<{ executedStep: number; channel: string; subject: string; status: string }>(
      `/api/sequences/enrollments/${enrollmentId}/advance`,
      { method: 'POST' }
    ),
  deleteSequence: (id: number) =>
    request<{ deleted: boolean; id: number }>(`/api/sequences/${id}`, { method: 'DELETE' }),

  // Products & Client Quotes (CPQ)
  getProducts: () => request<Product[]>('/api/products'),
  createProduct: (data: Partial<Product>) =>
    request<Product>('/api/products', { method: 'POST', body: JSON.stringify(data) }),
  deleteProduct: (id: number) =>
    request<{ deleted: boolean; id: number }>(`/api/products/${id}`, { method: 'DELETE' }),
  getQuotes: () => request<Quote[]>('/api/quotes'),
  createQuote: (data: {
    title: string
    contact_id?: number | null
    company_id?: number | null
    deal_id?: number | null
    items: QuoteLineItem[]
    discount_pct?: number
    valid_until?: string
    notes?: string
    status?: Quote['status']
  }) => request<Quote>('/api/quotes', { method: 'POST', body: JSON.stringify(data) }),
  updateQuoteStatus: (id: number, status: Quote['status']) =>
    request<Quote>(`/api/quotes/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),
  deleteQuote: (id: number) =>
    request<{ deleted: boolean; id: number }>(`/api/quotes/${id}`, { method: 'DELETE' }),

  // Admin
  clearAllData: () =>
    request<{ cleared: boolean; message: string }>('/api/admin/clear-all', { method: 'POST' }),
  resetDemoData: () =>
    request<{ reset: boolean; message: string }>('/api/admin/reset-demo', { method: 'POST' }),
}

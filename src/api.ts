import type {
  Activity,
  Campaign,
  Company,
  CompanyDetail,
  Contact,
  ContactDetail,
  DashboardData,
  Deal,
  DealDetail,
  Owner,
  PipelineStage,
  SearchResults,
  Task,
  Ticket,
  TicketDetail,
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
    request<{ status: string; database: string; counts: Record<string, number> }>('/api/health'),
  getOwners: () => request<Owner[]>('/api/owners'),
  getPipelineStages: () => request<PipelineStage[]>('/api/pipeline-stages'),
  updatePipelineStage: (id: number, data: Partial<PipelineStage>) =>
    request<PipelineStage>(`/api/pipeline-stages/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  getDashboard: () => request<DashboardData>('/api/dashboard'),
  search: (q: string) => request<SearchResults>(`/api/search?q=${encodeURIComponent(q)}`),

  // Contacts
  getContacts: (params?: { search?: string; lifecycle?: string }) => {
    const qs = new URLSearchParams()
    if (params?.search) qs.set('search', params.search)
    if (params?.lifecycle && params.lifecycle !== 'all') qs.set('lifecycle', params.lifecycle)
    const suffix = qs.toString() ? `?${qs.toString()}` : ''
    return request<Contact[]>(`/api/contacts${suffix}`)
  },
  getContactDetail: (id: number) => request<ContactDetail>(`/api/contacts/${id}`),
  createContact: (data: Partial<Contact>) =>
    request<Contact>('/api/contacts', { method: 'POST', body: JSON.stringify(data) }),
  updateContact: (id: number, data: Partial<Contact>) =>
    request<Contact>(`/api/contacts/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteContact: (id: number) =>
    request<{ deleted: boolean }>(`/api/contacts/${id}`, { method: 'DELETE' }),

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

  // Admin
  resetDemoData: () => request<{ reset: boolean; message: string }>('/api/admin/reset-demo', { method: 'POST' }),
}

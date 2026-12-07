export function formatCurrency(value: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(value || 0)
}

export function formatCompactCurrency(value: number): string {
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(1)}M`
  if (value >= 1_000) return `$${Math.round(value / 1_000)}k`
  return `$${Math.round(value)}`
}

export function formatRelativeTime(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime()
  const mins = Math.floor(diffMs / 60000)
  if (mins < 1) return 'Just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  const days = Math.floor(hrs / 24)
  if (days < 7) return `${days}d ago`
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

export function initials(name?: string | null): string {
  if (!name) return '?'
  const parts = name.trim().split(/\s+/)
  return parts
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('')
}

export function lifecycleLabel(stage: string): string {
  const map: Record<string, string> = {
    subscriber: 'Subscriber',
    lead: 'Lead',
    mql: 'MQL',
    sql: 'SQL',
    opportunity: 'Opportunity',
    customer: 'Customer',
    evangelist: 'Evangelist',
  }
  return map[stage] ?? stage
}

export function lifecycleBadgeClass(stage: string): string {
  const map: Record<string, string> = {
    subscriber: 'badge-neutral',
    lead: 'badge-indigo',
    mql: 'badge-amber',
    sql: 'badge-teal',
    opportunity: 'badge-coral',
    customer: 'badge-emerald',
    evangelist: 'badge-emerald',
  }
  return map[stage] ?? 'badge-neutral'
}

export function priorityBadgeClass(priority: string): string {
  const map: Record<string, string> = {
    low: 'badge-neutral',
    medium: 'badge-teal',
    high: 'badge-amber',
    urgent: 'badge-crimson',
  }
  return map[priority] ?? 'badge-neutral'
}

export function ticketStatusLabel(status: string): string {
  const map: Record<string, string> = {
    new: 'New',
    waiting_contact: 'Waiting on Contact',
    waiting_us: 'Waiting on Us',
    closed: 'Closed',
  }
  return map[status] ?? status
}

export const LIFECYCLE_STAGES = [
  'subscriber',
  'lead',
  'mql',
  'sql',
  'opportunity',
  'customer',
  'evangelist',
] as const

export const LEAD_STATUSES = [
  'new',
  'open',
  'in_progress',
  'open_deal',
  'connected',
  'unqualified',
] as const

export const TICKET_STATUSES = [
  { key: 'new', label: 'New', color: '#0091ae' },
  { key: 'waiting_us', label: 'Waiting on Us', color: '#ff5c35' },
  { key: 'waiting_contact', label: 'Waiting on Contact', color: '#d97706' },
  { key: 'closed', label: 'Closed', color: '#00a47c' },
] as const

export function leadTypeLabel(leadType?: string | null): string {
  if (leadType === 'paid') return 'Paid'
  if (leadType === 'organic') return 'Organic'
  return '—'
}

export function leadTypeBadgeClass(leadType?: string | null): string {
  if (leadType === 'paid') return 'badge-coral'
  if (leadType === 'organic') return 'badge-emerald'
  return 'badge-neutral'
}

export function trafficSourceLabel(trafficSource?: string | null): string {
  if (trafficSource === 'google') return 'Google'
  if (trafficSource === 'meta') return 'Meta'
  if (trafficSource === 'direct/other') return 'Direct / Other'
  return '—'
}

export function trafficSourceBadgeClass(trafficSource?: string | null): string {
  if (trafficSource === 'google') return 'badge-teal'
  if (trafficSource === 'meta') return 'badge-indigo'
  if (trafficSource === 'direct/other') return 'badge-neutral'
  return 'badge-neutral'
}

export function formSourceLabel(formSource?: string | null): string {
  if (formSource === 'landing_page') return 'Landing Page'
  if (formSource === 'contact_page') return 'Contact Page'
  return '—'
}

export function formSourceBadgeClass(formSource?: string | null): string {
  if (formSource === 'landing_page') return 'badge-amber'
  if (formSource === 'contact_page') return 'badge-teal'
  return 'badge-neutral'
}


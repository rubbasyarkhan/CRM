export const FORM_SOURCES = ['landing_page', 'contact_page'] as const
export type FormSource = (typeof FORM_SOURCES)[number]

export const LEAD_TYPES = ['paid', 'organic'] as const
export type LeadType = (typeof LEAD_TYPES)[number]

export const TRAFFIC_SOURCES = ['google', 'meta', 'direct/other'] as const
export type TrafficSource = (typeof TRAFFIC_SOURCES)[number]

export const CLIENT_TYPE_OPTIONS = ['Business Owner', 'Accounting Firm'] as const
export type ClientType = (typeof CLIENT_TYPE_OPTIONS)[number]

export const BOOKS_BEHIND_OPTIONS = ['Yes', 'No'] as const
export type BooksBehind = (typeof BOOKS_BEHIND_OPTIONS)[number]

export const CURRENT_SOFTWARE_OPTIONS = [
  'Wave',
  'Zoho Books',
  'FreshBooks',
  'Sage',
  'QuickBooks Online',
  'QuickBooks Desktop',
  'Xero',
  'Other/not sure',
] as const
export type CurrentSoftware = (typeof CURRENT_SOFTWARE_OPTIONS)[number]

export const PRIMARY_SERVICE_OPTIONS = [
  'Monthly bookkeeping',
  'Cleanup & catch-up',
  'Payroll support',
  'Tax support & year-end records',
  'White-label accounting',
  'Dedicated accounting staff',
  'Other',
] as const
export type PrimaryService = (typeof PRIMARY_SERVICE_OPTIONS)[number]

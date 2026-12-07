import type {
  FormSource,
  LeadType,
  TrafficSource,
  WebsiteFormAttributionPayload,
} from '../shared/types.ts'

const PAID_MEDIUMS = new Set([
  'cpc',
  'ppc',
  'paid',
  'paid_search',
  'paid-search',
  'paidsearch',
  'paid_social',
  'paid-social',
  'paidsocial',
  'cpm',
  'cpv',
  'cpa',
  'cpl',
  'display',
  'retargeting',
  'remarketing',
  'sponsored',
  'sem',
  'ads',
  'ad',
  'social_paid',
  'social-paid',
  'paid_ad',
  'paid-ad',
])

const META_UTM_SOURCES = new Set(['facebook', 'fb', 'instagram', 'ig', 'meta'])

const ALLOWED_ATTRIBUTION_KEYS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_content',
  'utm_term',
  'gclid',
  'fbclid',
  'landing_url',
  'referrer',
  'first_touched_at',
])

export interface SanitizedAttribution {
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
}

export interface ClassifiedAttribution extends SanitizedAttribution {
  form_source: FormSource
  lead_type: LeadType
  traffic_source: TrafficSource
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function cleanOptionalString(
  raw: unknown,
  fieldName: string,
  maxLength: number
): string | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string') {
    throw new Error(`Attribution field "${fieldName}" must be a string or null`)
  }
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (trimmed.length > maxLength) {
    throw new Error(`Attribution field "${fieldName}" exceeds maximum length of ${maxLength}`)
  }
  return trimmed
}

function cleanOptionalHttpUrl(raw: unknown, fieldName: string): string | null {
  const val = cleanOptionalString(raw, fieldName, 2000)
  if (!val) return null
  try {
    const parsed = new URL(val)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`Attribution field "${fieldName}" must use http:// or https://`)
    }
    return parsed.toString()
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Attribution field')) {
      throw err
    }
    throw new Error(`Attribution field "${fieldName}" must be a valid URL`)
  }
}

export function sanitizeAttributionInput(raw: unknown): SanitizedAttribution {
  if (raw === undefined || raw === null) {
    return {
      utm_source: null,
      utm_medium: null,
      utm_campaign: null,
      utm_content: null,
      utm_term: null,
      gclid: null,
      fbclid: null,
      landing_url: null,
      referrer: null,
      first_touched_at: null,
    }
  }

  if (!isPlainObject(raw)) {
    throw new Error('Attribution payload must be an object')
  }

  for (const key of Object.keys(raw)) {
    if (!ALLOWED_ATTRIBUTION_KEYS.has(key)) {
      throw new Error(`Unexpected attribution field: ${key}`)
    }
  }

  const firstTouchedRaw = cleanOptionalString(raw.first_touched_at, 'first_touched_at', 64)
  let firstTouchedAt: string | null = null
  if (firstTouchedRaw) {
    const ms = Date.parse(firstTouchedRaw)
    if (Number.isNaN(ms)) {
      throw new Error('Attribution field "first_touched_at" must be a valid ISO timestamp')
    }
    firstTouchedAt = new Date(ms).toISOString()
  }

  return {
    utm_source: cleanOptionalString(raw.utm_source, 'utm_source', 255),
    utm_medium: cleanOptionalString(raw.utm_medium, 'utm_medium', 255),
    utm_campaign: cleanOptionalString(raw.utm_campaign, 'utm_campaign', 255),
    utm_content: cleanOptionalString(raw.utm_content, 'utm_content', 255),
    utm_term: cleanOptionalString(raw.utm_term, 'utm_term', 255),
    gclid: cleanOptionalString(raw.gclid, 'gclid', 255),
    fbclid: cleanOptionalString(raw.fbclid, 'fbclid', 255),
    landing_url: cleanOptionalHttpUrl(raw.landing_url, 'landing_url'),
    referrer: cleanOptionalHttpUrl(raw.referrer, 'referrer'),
    first_touched_at: firstTouchedAt,
  }
}

export function isPaidMedium(medium: string | null | undefined): boolean {
  if (!medium) return false
  const normalized = medium.trim().toLowerCase()
  if (!normalized) return false
  if (PAID_MEDIUMS.has(normalized)) return true
  if (
    normalized === 'organic' ||
    normalized === 'referral' ||
    normalized === 'direct' ||
    normalized === 'none' ||
    normalized === 'email' ||
    normalized === 'social'
  ) {
    return false
  }
  return /\b(cpc|ppc|paid|cpm|cpv|cpa|cpl|sem|retargeting|remarketing|sponsored)\b/i.test(
    normalized
  )
}

export function classifyReferrerSource(
  referrer: string | null | undefined,
  landingUrl?: string | null
): { identifiable: boolean; trafficSource: TrafficSource } {
  if (!referrer) {
    return { identifiable: false, trafficSource: 'direct/other' }
  }
  try {
    const refUrl = new URL(referrer)
    const refHost = refUrl.hostname.toLowerCase()
    if (!refHost) {
      return { identifiable: false, trafficSource: 'direct/other' }
    }

    if (landingUrl) {
      try {
        const landHost = new URL(landingUrl).hostname.toLowerCase()
        if (landHost && landHost === refHost) {
          return { identifiable: false, trafficSource: 'direct/other' }
        }
      } catch {
        // ignore landing_url parse failure
      }
    }

    if (/(^|\.)google\.[a-z.]+$/i.test(refHost)) {
      return { identifiable: true, trafficSource: 'google' }
    }
    if (/(^|\.)(facebook\.com|fb\.com|instagram\.com|threads\.net)$/i.test(refHost)) {
      return { identifiable: true, trafficSource: 'meta' }
    }
    return { identifiable: true, trafficSource: 'direct/other' }
  } catch {
    return { identifiable: false, trafficSource: 'direct/other' }
  }
}

export function classifyLeadAttribution(
  formSource: FormSource,
  attribution: WebsiteFormAttributionPayload | SanitizedAttribution
): ClassifiedAttribution {
  const sanitized = sanitizeAttributionInput(attribution)
  const utmSourceLower = sanitized.utm_source?.toLowerCase() ?? ''
  const paidMedium = isPaidMedium(sanitized.utm_medium)

  // Priority 1: Google Paid
  if (sanitized.gclid || (utmSourceLower === 'google' && paidMedium)) {
    return {
      ...sanitized,
      form_source: formSource,
      lead_type: 'paid',
      traffic_source: 'google',
    }
  }

  // Priority 2: Meta Paid
  if (sanitized.fbclid || (META_UTM_SOURCES.has(utmSourceLower) && paidMedium)) {
    return {
      ...sanitized,
      form_source: formSource,
      lead_type: 'paid',
      traffic_source: 'meta',
    }
  }

  // Priority 3: Organic / Direct / Other (identifiable external attribution without paid match)
  const referrerClass = classifyReferrerSource(sanitized.referrer, sanitized.landing_url)
  const hasAnyUtm = Boolean(
    sanitized.utm_source ||
      sanitized.utm_medium ||
      sanitized.utm_campaign ||
      sanitized.utm_content ||
      sanitized.utm_term
  )

  if (hasAnyUtm || referrerClass.identifiable) {
    let trafficSource: TrafficSource = 'direct/other'
    if (utmSourceLower === 'google') {
      trafficSource = 'google'
    } else if (META_UTM_SOURCES.has(utmSourceLower)) {
      trafficSource = 'meta'
    } else if (referrerClass.identifiable) {
      trafficSource = referrerClass.trafficSource
    }

    return {
      ...sanitized,
      form_source: formSource,
      lead_type: 'organic',
      traffic_source: trafficSource,
    }
  }

  // Priority 4: Form Defaults (no click IDs, no UTMs, no external referrer)
  return {
    ...sanitized,
    form_source: formSource,
    lead_type: formSource === 'landing_page' ? 'paid' : 'organic',
    traffic_source: 'direct/other',
  }
}

import type { WebsiteFormAttributionPayload } from '../../shared/types.ts'

export const ATTRIBUTION_COOKIE_NAME = 'oa_first_touch_attribution'
export const ATTRIBUTION_COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60
export const ATTRIBUTION_COOKIE_TTL_MS = ATTRIBUTION_COOKIE_MAX_AGE_SECONDS * 1000

interface BrowserGlobals {
  document?: {
    cookie: string
    referrer: string
  }
  window?: {
    location: {
      href: string
      protocol: string
    }
  }
}

function getBrowser(): BrowserGlobals {
  return globalThis as unknown as BrowserGlobals
}

export interface FirstTouchCookieData {
  utm_source: string | null
  utm_medium: string | null
  utm_campaign: string | null
  utm_content: string | null
  utm_term: string | null
  gclid: string | null
  fbclid: string | null
  landing_url: string | null
  referrer: string | null
  first_touched_at: string
  expires_at: string
}

export interface TrackingEnvOptions {
  url?: string
  referrer?: string
  cookieString?: string
  writeCookie?: (cookieHeaderValue: string) => void
  nowMs?: number
  isHttps?: boolean
}

function cleanParam(val: string | null): string | null {
  if (!val) return null
  const trimmed = val.trim()
  return trimmed ? trimmed.slice(0, 255) : null
}

function resolveExternalReferrer(rawReferrer: string | undefined, landingUrl: string): string | null {
  if (!rawReferrer) return null
  const trimmed = rawReferrer.trim()
  if (!trimmed) return null
  try {
    const refUrl = new URL(trimmed)
    if (refUrl.protocol !== 'http:' && refUrl.protocol !== 'https:') return null
    try {
      const landUrl = new URL(landingUrl)
      if (landUrl.hostname.toLowerCase() === refUrl.hostname.toLowerCase()) {
        return null
      }
    } catch {
      // ignore invalid landingUrl host comparison
    }
    return refUrl.toString().slice(0, 2000)
  } catch {
    return null
  }
}

export function extractAttributionFromUrl(
  url: string,
  referrer?: string
): Omit<FirstTouchCookieData, 'first_touched_at' | 'expires_at'> {
  let parsedUrl: URL | null = null
  try {
    parsedUrl = new URL(url, 'https://outsourceaccountants.com')
  } catch {
    parsedUrl = null
  }

  const params = parsedUrl?.searchParams
  const landingUrl = parsedUrl ? parsedUrl.toString().slice(0, 2000) : null

  return {
    utm_source: cleanParam(params?.get('utm_source') ?? null),
    utm_medium: cleanParam(params?.get('utm_medium') ?? null),
    utm_campaign: cleanParam(params?.get('utm_campaign') ?? null),
    utm_content: cleanParam(params?.get('utm_content') ?? null),
    utm_term: cleanParam(params?.get('utm_term') ?? null),
    gclid: cleanParam(params?.get('gclid') ?? null),
    fbclid: cleanParam(params?.get('fbclid') ?? null),
    landing_url: landingUrl,
    referrer: resolveExternalReferrer(referrer, landingUrl ?? ''),
  }
}

export function readFirstTouchCookie(
  cookieString?: string,
  nowMs = Date.now()
): FirstTouchCookieData | null {
  const { document: doc } = getBrowser()
  const source = cookieString !== undefined ? cookieString : doc?.cookie ?? ''
  if (!source) return null

  const parts = source.split(';')
  let rawCookieValue: string | null = null
  for (const part of parts) {
    const idx = part.indexOf('=')
    if (idx === -1) continue
    const key = part.slice(0, idx).trim()
    if (key === ATTRIBUTION_COOKIE_NAME) {
      rawCookieValue = part.slice(idx + 1).trim()
      break
    }
  }
  if (!rawCookieValue) return null

  try {
    const parsed = JSON.parse(decodeURIComponent(rawCookieValue)) as Partial<FirstTouchCookieData>
    if (!parsed || typeof parsed !== 'object') return null
    if (!parsed.expires_at || !parsed.first_touched_at) return null
    const expiresMs = Date.parse(parsed.expires_at)
    if (Number.isNaN(expiresMs) || expiresMs <= nowMs) {
      return null
    }
    return {
      utm_source: parsed.utm_source ?? null,
      utm_medium: parsed.utm_medium ?? null,
      utm_campaign: parsed.utm_campaign ?? null,
      utm_content: parsed.utm_content ?? null,
      utm_term: parsed.utm_term ?? null,
      gclid: parsed.gclid ?? null,
      fbclid: parsed.fbclid ?? null,
      landing_url: parsed.landing_url ?? null,
      referrer: parsed.referrer ?? null,
      first_touched_at: parsed.first_touched_at,
      expires_at: parsed.expires_at,
    }
  } catch {
    return null
  }
}

export function serializeFirstTouchCookie(
  data: FirstTouchCookieData,
  isHttps?: boolean
): string {
  const resolvedHttps =
    isHttps !== undefined ? isHttps : getBrowser().window?.location.protocol === 'https:'
  const encoded = encodeURIComponent(JSON.stringify(data))
  const secureAttr = resolvedHttps ? '; Secure' : ''
  return `${ATTRIBUTION_COOKIE_NAME}=${encoded}; Path=/; Max-Age=${ATTRIBUTION_COOKIE_MAX_AGE_SECONDS}; SameSite=Lax${secureAttr}`
}

export function captureFirstTouchAttribution(options: TrackingEnvOptions = {}): FirstTouchCookieData {
  const nowMs = options.nowMs ?? Date.now()
  const existing = readFirstTouchCookie(options.cookieString, nowMs)
  if (existing) {
    return existing
  }

  const browser = getBrowser()
  const url =
    options.url ?? browser.window?.location.href ?? 'https://outsourceaccountants.com/'
  const referrer = options.referrer ?? browser.document?.referrer ?? ''

  const extracted = extractAttributionFromUrl(url, referrer)
  const fresh: FirstTouchCookieData = {
    ...extracted,
    first_touched_at: new Date(nowMs).toISOString(),
    expires_at: new Date(nowMs + ATTRIBUTION_COOKIE_TTL_MS).toISOString(),
  }

  const serialized = serializeFirstTouchCookie(fresh, options.isHttps)
  if (options.writeCookie) {
    options.writeCookie(serialized)
  } else if (browser.document) {
    browser.document.cookie = serialized
  }

  return fresh
}

export function getAttributionForSubmission(
  options: TrackingEnvOptions = {}
): WebsiteFormAttributionPayload {
  const data = captureFirstTouchAttribution(options)
  return {
    utm_source: data.utm_source,
    utm_medium: data.utm_medium,
    utm_campaign: data.utm_campaign,
    utm_content: data.utm_content,
    utm_term: data.utm_term,
    gclid: data.gclid,
    fbclid: data.fbclid,
    landing_url: data.landing_url,
    referrer: data.referrer,
    first_touched_at: data.first_touched_at,
  }
}

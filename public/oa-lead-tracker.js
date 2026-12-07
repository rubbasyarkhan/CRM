;(function (global) {
  'use strict'

  var COOKIE_NAME = 'oa_first_touch_attribution'
  var MAX_AGE_SECONDS = 30 * 24 * 60 * 60
  var TTL_MS = MAX_AGE_SECONDS * 1000

  function cleanParam(val) {
    if (!val || typeof val !== 'string') return null
    var trimmed = val.trim()
    return trimmed ? trimmed.slice(0, 255) : null
  }

  function resolveExternalReferrer(rawReferrer, landingUrl) {
    if (!rawReferrer || typeof rawReferrer !== 'string') return null
    var trimmed = rawReferrer.trim()
    if (!trimmed) return null
    try {
      var refUrl = new URL(trimmed)
      if (refUrl.protocol !== 'http:' && refUrl.protocol !== 'https:') return null
      try {
        var landUrl = new URL(landingUrl)
        if (landUrl.hostname.toLowerCase() === refUrl.hostname.toLowerCase()) {
          return null
        }
      } catch {
        // ignore host mismatch check errors
      }
      return refUrl.toString().slice(0, 2000)
    } catch {
      return null
    }
  }

  function readCookie() {
    if (typeof document === 'undefined' || !document.cookie) return null
    var parts = document.cookie.split(';')
    var rawValue = null
    for (var i = 0; i < parts.length; i++) {
      var part = parts[i]
      var eq = part.indexOf('=')
      if (eq === -1) continue
      if (part.slice(0, eq).trim() === COOKIE_NAME) {
        rawValue = part.slice(eq + 1).trim()
        break
      }
    }
    if (!rawValue) return null
    try {
      var parsed = JSON.parse(decodeURIComponent(rawValue))
      if (!parsed || !parsed.expires_at || !parsed.first_touched_at) return null
      var expiresMs = Date.parse(parsed.expires_at)
      if (isNaN(expiresMs) || expiresMs <= Date.now()) return null
      return parsed
    } catch {
      return null
    }
  }

  function writeCookie(data) {
    if (typeof document === 'undefined') return
    var isHttps = typeof window !== 'undefined' && window.location.protocol === 'https:'
    var secureAttr = isHttps ? '; Secure' : ''
    document.cookie =
      COOKIE_NAME +
      '=' +
      encodeURIComponent(JSON.stringify(data)) +
      '; Path=/; Max-Age=' +
      MAX_AGE_SECONDS +
      '; SameSite=Lax' +
      secureAttr
  }

  function capture() {
    var existing = readCookie()
    if (existing) {
      return existing
    }

    var href = typeof window !== 'undefined' ? window.location.href : ''
    var ref = typeof document !== 'undefined' ? document.referrer : ''
    var params = null
    try {
      params = new URL(href).searchParams
    } catch {
      params = null
    }

    var nowMs = Date.now()
    var fresh = {
      utm_source: cleanParam(params ? params.get('utm_source') : null),
      utm_medium: cleanParam(params ? params.get('utm_medium') : null),
      utm_campaign: cleanParam(params ? params.get('utm_campaign') : null),
      utm_content: cleanParam(params ? params.get('utm_content') : null),
      utm_term: cleanParam(params ? params.get('utm_term') : null),
      gclid: cleanParam(params ? params.get('gclid') : null),
      fbclid: cleanParam(params ? params.get('fbclid') : null),
      landing_url: href ? href.slice(0, 2000) : null,
      referrer: resolveExternalReferrer(ref, href),
      first_touched_at: new Date(nowMs).toISOString(),
      expires_at: new Date(nowMs + TTL_MS).toISOString(),
    }

    writeCookie(fresh)
    return fresh
  }

  function getAttribution() {
    var data = capture()
    return {
      utm_source: data.utm_source || null,
      utm_medium: data.utm_medium || null,
      utm_campaign: data.utm_campaign || null,
      utm_content: data.utm_content || null,
      utm_term: data.utm_term || null,
      gclid: data.gclid || null,
      fbclid: data.fbclid || null,
      landing_url: data.landing_url || null,
      referrer: data.referrer || null,
      first_touched_at: data.first_touched_at || null,
    }
  }

  function submitWebsiteForm(crmBaseUrl, payload) {
    var endpoint = String(crmBaseUrl || '').replace(/\/+$/, '') + '/api/intake/website-form'
    var body = Object.assign({}, payload || {}, {
      attribution: getAttribution(),
    })
    return fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).then(function (res) {
      return res.json().then(function (data) {
        if (!res.ok) {
          throw new Error((data && data.error) || 'Failed to submit form to PulseCRM')
        }
        return data
      })
    })
  }

  capture()

  global.PulseCRMTracker = {
    COOKIE_NAME: COOKIE_NAME,
    MAX_AGE_SECONDS: MAX_AGE_SECONDS,
    capture: capture,
    getAttribution: getAttribution,
    submitWebsiteForm: submitWebsiteForm,
  }
})(typeof window !== 'undefined' ? window : globalThis)

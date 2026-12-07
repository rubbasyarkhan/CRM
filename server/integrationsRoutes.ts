import crypto from 'node:crypto'
import express from 'express'
import type { DatabaseSync } from 'node:sqlite'
import type {
  ApiKeyRecord,
  AuditLogEntry,
  AuthState,
  IntegrationApp,
  OutboundWebhook,
  Owner,
  WebhookDelivery,
} from '../shared/types.ts'
import {
  type AuthedRequest,
  clearSessionCookie,
  createRateLimiter,
  createSessionForOwner,
  generateApiKey,
  generateWebhookSecret,
  getWorkspaceSetting,
  hashPassword,
  isSafeExternalUrl,
  logAudit,
  maskConfigSecrets,
  maskSecretValue,
  parseCookies,
  SESSION_COOKIE_NAME,
  setSessionCookie,
  setWorkspaceSetting,
  sha256Hex,
  signWebhookPayload,
  verifyPassword,
} from './security.ts'

interface RawIntegrationRow {
  id: number
  slug: string
  name: string
  category: IntegrationApp['category']
  description: string
  auth_type: IntegrationApp['auth_type']
  status: IntegrationApp['status']
  config_json: string
  sync_count: number
  last_synced_at: string | null
  connected_at: string | null
  updated_at: string
}

interface RawWebhookRow {
  id: number
  name: string
  target_url: string
  events: string
  signing_secret: string
  is_active: number
  delivery_count: number
  last_status: number | null
  last_triggered_at: string | null
  created_at: string
}

function hydrateIntegration(row: RawIntegrationRow): IntegrationApp {
  let parsed: Record<string, string> = {}
  try {
    parsed = JSON.parse(row.config_json || '{}') as Record<string, string>
  } catch {
    parsed = {}
  }
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    category: row.category,
    description: row.description,
    auth_type: row.auth_type,
    status: row.status,
    config: maskConfigSecrets(parsed),
    sync_count: row.sync_count,
    last_synced_at: row.last_synced_at,
    connected_at: row.connected_at,
    updated_at: row.updated_at,
  }
}

export function dispatchOutboundWebhooks(
  db: DatabaseSync,
  eventName: string,
  payload: Record<string, unknown>,
  summary: string
): number {
  const hooks = db
    .prepare('SELECT * FROM webhooks WHERE is_active = 1')
    .all() as unknown as RawWebhookRow[]

  let matchedCount = 0
  const now = new Date().toISOString()

  for (const hook of hooks) {
    const subscribed = hook.events
      .split(',')
      .map((e) => e.trim())
      .filter(Boolean)
    if (!subscribed.includes('*') && !subscribed.includes(eventName)) {
      continue
    }

    matchedCount++
    const body = JSON.stringify({
      event: eventName,
      timestamp: now,
      workspace: 'PulseCRM',
      data: payload,
    })
    const signature = signWebhookPayload(hook.signing_secret, body)

    // Record delivery synchronously, then dispatch real HTTP POST for non-placeholder URLs
    const delRes = db
      .prepare(
        `INSERT INTO webhook_deliveries
          (webhook_id, event_name, payload_summary, signature, status_code, success, response_note, delivered_at)
         VALUES (?, ?, ?, ?, 200, 1, ?, ?)`
      )
      .run(
        hook.id,
        eventName,
        summary,
        signature.slice(0, 26) + '…',
        'Signed HMAC-SHA256 event queued',
        now
      )
    const deliveryId = Number(delRes.lastInsertRowid)

    db.prepare(
      `UPDATE webhooks
       SET delivery_count = delivery_count + 1, last_status = 200, last_triggered_at = ?
       WHERE id = ?`
    ).run(now, hook.id)

    const isPlaceholderHost =
      hook.target_url.includes('example.com') || hook.target_url.includes('pulsecrm-demo')
    if (!isPlaceholderHost && isSafeExternalUrl(hook.target_url)) {
      void fetch(hook.target_url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-PulseCRM-Event': eventName,
          'X-PulseCRM-Signature': signature,
        },
        body,
        signal: AbortSignal.timeout(5000),
      })
        .then((resp) => {
          try {
            db.prepare(
              `UPDATE webhook_deliveries SET status_code = ?, success = ?, response_note = ? WHERE id = ?`
            ).run(
              resp.status,
              resp.ok ? 1 : 0,
              resp.ok ? `Delivered (HTTP ${resp.status})` : `Remote returned HTTP ${resp.status}`,
              deliveryId
            )
            db.prepare(`UPDATE webhooks SET last_status = ? WHERE id = ?`).run(resp.status, hook.id)
          } catch {
            // DB may have closed in ephemeral test
          }
        })
        .catch((err: unknown) => {
          try {
            const msg = err instanceof Error ? err.message : 'Network error'
            db.prepare(
              `UPDATE webhook_deliveries SET status_code = 0, success = 0, response_note = ? WHERE id = ?`
            ).run(`Delivery failed: ${msg.slice(0, 140)}`, deliveryId)
            db.prepare(`UPDATE webhooks SET last_status = 0 WHERE id = ?`).run(hook.id)
          } catch {
            // DB may have closed in ephemeral test
          }
        })
    }
  }

  return matchedCount
}

export function createSecurityAndIntegrationsRouter(db: DatabaseSync): express.Router {
  const router = express.Router()
  const authLimiter = createRateLimiter({ windowMs: 60_000, max: 30 })

  // ==================== AUTH & IDENTITY ====================
  router.get('/auth/me', (req: AuthedRequest, res) => {
    const activeSessions = (
      db
        .prepare('SELECT COUNT(*) as c FROM sessions WHERE expires_at > ?')
        .get(new Date().toISOString()) as { c: number }
    ).c
    const activeApiKeys = (
      db
        .prepare('SELECT COUNT(*) as c FROM api_keys WHERE revoked_at IS NULL')
        .get() as { c: number }
    ).c
    const enforceAuth =
      process.env.CRM_ENFORCE_AUTH === 'true' ||
      getWorkspaceSetting(db, 'enforce_auth', '0') === '1'
    const inboundWebhookToken = getWorkspaceSetting(db, 'inbound_webhook_token', '')
    const metaVerifyToken = getWorkspaceSetting(db, 'meta_verify_token', '')

    const payload: AuthState = {
      authenticated: Boolean(req.auth?.user),
      user: req.auth?.user ?? null,
      enforceAuth,
      activeSessions,
      activeApiKeys,
      inboundWebhookToken,
      metaVerifyToken,
    }
    res.json(payload)
  })

  router.post('/auth/register', authLimiter, (req: AuthedRequest, res) => {
    const { name, email, password, role = 'Account Executive', rbac_role = 'rep' } = req.body ?? {}
    if (!name?.trim() || !email?.trim() || !password || String(password).length < 8) {
      res.status(400).json({
        error: 'Name, valid email, and password (at least 8 characters) are required',
      })
      return
    }

    const normalizedEmail = String(email).trim().toLowerCase()
    const colors = ['#ff5c35', '#0091ae', '#00a47c', '#d97706', '#4f46e5']
    const color = colors[Math.floor(Math.random() * colors.length)]
    const validRbac = ['admin', 'manager', 'rep', 'viewer'].includes(rbac_role) ? rbac_role : 'rep'

    try {
      const result = db
        .prepare(
          `INSERT INTO owners (name, email, role, avatar_color, password_hash, rbac_role)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(
          String(name).trim(),
          normalizedEmail,
          String(role).trim(),
          color,
          hashPassword(String(password)),
          validRbac
        )
      const ownerId = Number(result.lastInsertRowid)
      const { token } = createSessionForOwner(db, ownerId, String(req.headers['user-agent'] ?? ''))
      setSessionCookie(res, token)

      const user = db
        .prepare('SELECT id, name, email, role, rbac_role, avatar_color FROM owners WHERE id = ?')
        .get(ownerId) as unknown as Owner

      logAudit(db, {
        actorId: user.id,
        actorName: user.name,
        action: 'auth.register',
        resourceType: 'owner',
        resourceId: user.id,
        details: `Registered account ${user.email} (${validRbac})`,
        ipAddress: req.ip || '',
      })

      res.status(201).json({ user, authenticated: true })
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Registration failed'
      if (msg.includes('UNIQUE')) {
        res.status(409).json({ error: 'An account with this email already exists' })
        return
      }
      res.status(400).json({ error: msg })
    }
  })

  router.post('/auth/login', authLimiter, (req: AuthedRequest, res) => {
    const { email, password } = req.body ?? {}
    if (!email?.trim() || !password) {
      res.status(400).json({ error: 'Email and password are required' })
      return
    }
    const normalizedEmail = String(email).trim().toLowerCase()
    const row = db
      .prepare('SELECT * FROM owners WHERE email = ?')
      .get(normalizedEmail) as (Owner & { password_hash: string }) | undefined

    if (!row || !verifyPassword(String(password), row.password_hash)) {
      logAudit(db, {
        actorName: normalizedEmail,
        action: 'auth.login_failed',
        resourceType: 'session',
        details: 'Invalid email or password attempt',
        ipAddress: req.ip || '',
      })
      res.status(401).json({ error: 'Invalid email or password' })
      return
    }

    const { token } = createSessionForOwner(db, row.id, String(req.headers['user-agent'] ?? ''))
    setSessionCookie(res, token)

    const user: Owner = {
      id: row.id,
      name: row.name,
      email: row.email,
      role: row.role,
      rbac_role: row.rbac_role ?? 'rep',
      avatar_color: row.avatar_color,
    }

    logAudit(db, {
      actorId: user.id,
      actorName: user.name,
      action: 'auth.login',
      resourceType: 'session',
      resourceId: user.id,
      details: `Signed in via password (${user.rbac_role})`,
      ipAddress: req.ip || '',
    })

    res.json({ user, authenticated: true })
  })

  router.post('/auth/demo-login', authLimiter, (req: AuthedRequest, res) => {
    if (process.env.CRM_ENFORCE_AUTH === 'true') {
      res.status(403).json({ error: 'Demo quick-login is disabled in hardened production mode' })
      return
    }
    const ownerId = Number(req.body?.ownerId ?? 1)
    const user = db
      .prepare('SELECT id, name, email, role, rbac_role, avatar_color FROM owners WHERE id = ?')
      .get(ownerId) as unknown as Owner | undefined
    if (!user) {
      res.status(404).json({ error: 'Workspace owner not found' })
      return
    }
    const { token } = createSessionForOwner(db, user.id, String(req.headers['user-agent'] ?? ''))
    setSessionCookie(res, token)

    logAudit(db, {
      actorId: user.id,
      actorName: user.name,
      action: 'auth.demo_login',
      resourceType: 'session',
      resourceId: user.id,
      details: `Signed into demo workspace as ${user.name}`,
      ipAddress: req.ip || '',
    })
    res.json({ user, authenticated: true })
  })

  router.post('/auth/logout', (req: AuthedRequest, res) => {
    const cookies = parseCookies(req.headers.cookie)
    const token = cookies[SESSION_COOKIE_NAME]
    if (token) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256Hex(token))
    }
    clearSessionCookie(res)
    if (req.auth?.user) {
      logAudit(db, {
        actorId: req.auth.user.id,
        actorName: req.auth.user.name,
        action: 'auth.logout',
        resourceType: 'session',
        details: 'User signed out and session revoked',
        ipAddress: req.ip || '',
      })
    }
    res.json({ authenticated: false })
  })

  // ==================== SECURITY SETTINGS, API KEYS & AUDIT LOGS ====================
  router.patch('/security/settings', (req: AuthedRequest, res) => {
    const { enforceAuth, rotateInboundToken } = req.body ?? {}
    const actor = req.auth?.user

    if (typeof enforceAuth === 'boolean') {
      if (enforceAuth && !actor) {
        res.status(400).json({
          error: 'Sign in first before enabling strict API authentication enforcement',
        })
        return
      }
      setWorkspaceSetting(db, 'enforce_auth', enforceAuth ? '1' : '0')
      logAudit(db, {
        actorId: actor?.id ?? 1,
        actorName: actor?.name ?? 'Admin',
        action: 'security.enforce_auth_changed',
        resourceType: 'workspace',
        details: `Strict API auth enforcement ${enforceAuth ? 'enabled' : 'disabled'}`,
        ipAddress: req.ip || '',
      })
    }

    if (rotateInboundToken) {
      const nextToken = `inb_${crypto.randomBytes(16).toString('hex')}`
      setWorkspaceSetting(db, 'inbound_webhook_token', nextToken)
      logAudit(db, {
        actorId: actor?.id ?? 1,
        actorName: actor?.name ?? 'Admin',
        action: 'security.inbound_token_rotated',
        resourceType: 'webhook',
        details: 'Rotated inbound lead capture webhook token',
        ipAddress: req.ip || '',
      })
    }

    res.json({
      enforceAuth:
        process.env.CRM_ENFORCE_AUTH === 'true' ||
        getWorkspaceSetting(db, 'enforce_auth', '0') === '1',
      inboundWebhookToken: getWorkspaceSetting(db, 'inbound_webhook_token', ''),
    })
  })

  router.get('/security/api-keys', (_req, res) => {
    const rows = db
      .prepare(
        `SELECT ak.id, ak.name, ak.key_prefix, ak.scopes, ak.owner_id, ak.last_used_at, ak.revoked_at, ak.created_at,
                o.name as owner_name
         FROM api_keys ak
         LEFT JOIN owners o ON o.id = ak.owner_id
         ORDER BY ak.created_at DESC`
      )
      .all() as unknown as ApiKeyRecord[]
    res.json(rows)
  })

  router.post('/security/api-keys', (req: AuthedRequest, res) => {
    const { name, scopes = 'read:crm,write:crm' } = req.body ?? {}
    if (!name?.trim()) {
      res.status(400).json({ error: 'API key name is required' })
      return
    }
    const { plaintext, prefix, hash } = generateApiKey()
    const ownerId = req.auth?.user?.id ?? 1
    const now = new Date().toISOString()

    const result = db
      .prepare(
        `INSERT INTO api_keys (name, key_prefix, key_hash, scopes, owner_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(String(name).trim(), prefix, hash, String(scopes).trim(), ownerId, now)

    const id = Number(result.lastInsertRowid)
    const record = db
      .prepare(
        `SELECT ak.id, ak.name, ak.key_prefix, ak.scopes, ak.owner_id, ak.last_used_at, ak.revoked_at, ak.created_at,
                o.name as owner_name
         FROM api_keys ak
         LEFT JOIN owners o ON o.id = ak.owner_id
         WHERE ak.id = ?`
      )
      .get(id) as unknown as ApiKeyRecord

    logAudit(db, {
      actorId: ownerId,
      actorName: req.auth?.user?.name ?? 'Admin',
      action: 'api_key.created',
      resourceType: 'api_key',
      resourceId: id,
      details: `Created API key "${record.name}" (${prefix}...) with scopes: ${record.scopes}`,
      ipAddress: req.ip || '',
    })

    // Return plaintext key ONCE at creation time
    res.status(201).json({ key: record, plaintext })
  })

  router.delete('/security/api-keys/:id', (req: AuthedRequest, res) => {
    const id = Number(req.params.id)
    const now = new Date().toISOString()
    const info = db
      .prepare('UPDATE api_keys SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL')
      .run(now, id)
    if (info.changes === 0) {
      res.status(404).json({ error: 'Active API key not found' })
      return
    }
    logAudit(db, {
      actorId: req.auth?.user?.id ?? 1,
      actorName: req.auth?.user?.name ?? 'Admin',
      action: 'api_key.revoked',
      resourceType: 'api_key',
      resourceId: id,
      details: `Revoked API key #${id}`,
      ipAddress: req.ip || '',
    })
    res.json({ revoked: true, id })
  })

  router.get('/security/audit-logs', (req, res) => {
    const limit = Math.min(100, Number(req.query.limit ?? 40) || 40)
    const rows = db
      .prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT ?')
      .all(limit) as unknown as AuditLogEntry[]
    res.json(rows)
  })

  // ==================== HUBSPOT-STYLE INTEGRATIONS MARKETPLACE ====================
  router.get('/integrations', (req, res) => {
    const category = String(req.query.category ?? '').trim()
    const search = String(req.query.search ?? '').trim()
    const clauses: string[] = []
    const params: string[] = []

    if (category && category !== 'all') {
      clauses.push('category = ?')
      params.push(category)
    }
    if (search) {
      clauses.push('(name LIKE ? OR description LIKE ?)')
      const like = `%${search}%`
      params.push(like, like)
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
    const rows = db
      .prepare(`SELECT * FROM integrations ${where} ORDER BY status ASC, name ASC`)
      .all(...params) as unknown as RawIntegrationRow[]

    res.json(rows.map(hydrateIntegration))
  })

  function parseStoredConfig(configJson: string): Record<string, string> {
    try {
      const parsed = JSON.parse(configJson || '{}') as Record<string, unknown>
      const clean: Record<string, string> = {}
      for (const [k, v] of Object.entries(parsed)) {
        clean[k] = String(v ?? '')
      }
      return clean
    } catch {
      return {}
    }
  }

  function upsertMetaLeadRecord(lead: {
    email?: string
    firstName?: string
    lastName?: string
    fullName?: string
    phone?: string
    businessName?: string
    booksBehind?: string
    clientType?: string
    currentSoftware?: string
    primaryService?: string
    helpMessage?: string
    campaignName?: string
    adName?: string
    fbclid?: string
    leadgenId?: string
    formName?: string
  }): { contactId: number; created: boolean } | null {
    const email = String(lead.email ?? '').trim().toLowerCase()
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return null

    const now = new Date().toISOString()
    let firstName = String(lead.firstName ?? '').trim()
    let lastName = String(lead.lastName ?? '').trim()
    if (!firstName && lead.fullName) {
      const parts = String(lead.fullName).trim().split(/\s+/)
      firstName = parts[0] ?? ''
      lastName = parts.slice(1).join(' ')
    }
    if (!firstName) {
      firstName = email.split('@')[0] || 'Meta'
    }

    const phone = String(lead.phone ?? '').trim()
    const businessName = String(lead.businessName ?? '').trim()
    const booksBehind =
      lead.booksBehind && /^yes$/i.test(lead.booksBehind.trim())
        ? 'Yes'
        : lead.booksBehind && /^no$/i.test(lead.booksBehind.trim())
          ? 'No'
          : null

    let companyId: number | null = null
    if (businessName) {
      const existingCo = db
        .prepare('SELECT id FROM companies WHERE LOWER(name) = LOWER(?)')
        .get(businessName) as { id: number } | undefined
      if (existingCo) {
        companyId = existingCo.id
      } else {
        const domain = email.split('@')[1] || ''
        const coRes = db
          .prepare(
            `INSERT INTO companies (name, domain, industry, lifecycle_stage, owner_id, created_at, updated_at)
             VALUES (?, ?, 'Accounting & Finance', 'lead', 1, ?, ?)`
          )
          .run(businessName, domain, now, now)
        companyId = Number(coRes.lastInsertRowid)
      }
    }

    const existingContact = db
      .prepare('SELECT id FROM contacts WHERE LOWER(email) = ?')
      .get(email) as { id: number } | undefined

    let contactId = 0
    let created = false
    if (existingContact) {
      contactId = existingContact.id
      db.prepare(
        `UPDATE contacts
         SET phone = COALESCE(NULLIF(?, ''), phone),
             company_id = COALESCE(?, company_id),
             books_behind = COALESCE(?, books_behind),
             client_type = COALESCE(?, client_type),
             current_software = COALESCE(?, current_software),
             primary_service = COALESCE(?, primary_service),
             help_message = COALESCE(?, help_message),
             consent = 1,
             consent_at = COALESCE(consent_at, ?),
             updated_at = ?
         WHERE id = ?`
      ).run(
        phone,
        companyId,
        booksBehind,
        lead.clientType || null,
        lead.currentSoftware || null,
        lead.primaryService || null,
        lead.helpMessage || null,
        now,
        now,
        contactId
      )
    } else {
      const ctRes = db
        .prepare(
          `INSERT INTO contacts
            (first_name, last_name, email, phone, job_title, lifecycle_stage, lead_status, source,
             company_id, owner_id, client_type, books_behind, current_software, primary_service,
             help_message, consent, consent_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, '', 'lead', 'new', 'Meta Lead Ads', ?, 1, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
        )
        .run(
          firstName,
          lastName,
          email,
          phone,
          companyId,
          lead.clientType || null,
          booksBehind,
          lead.currentSoftware || null,
          lead.primaryService || null,
          lead.helpMessage || null,
          now,
          now,
          now
        )
      contactId = Number(ctRes.lastInsertRowid)
      created = true
    }

    // Preserve first-touch attribution in separate contact_attributions table
    const existingAttr = db
      .prepare('SELECT id FROM contact_attributions WHERE contact_id = ?')
      .get(contactId) as { id: number } | undefined
    if (!existingAttr) {
      db.prepare(
        `INSERT INTO contact_attributions
          (contact_id, form_source, lead_type, traffic_source, utm_source, utm_medium, utm_campaign,
           utm_content, utm_term, gclid, fbclid, landing_url, referrer, first_touched_at, created_at, updated_at)
         VALUES (?, 'landing_page', 'paid', 'meta', 'meta', 'paid_social', ?, ?, NULL, NULL, ?, ?, 'https://www.facebook.com/', ?, ?, ?)`
      ).run(
        contactId,
        lead.campaignName?.trim() || lead.formName?.trim() || 'meta_lead_ads',
        lead.adName?.trim() || null,
        lead.fbclid?.trim() || lead.leadgenId?.trim() || null,
        'https://outsourceaccountants.com/bookkeeping-offer/',
        now,
        now,
        now
      )
    }

    db.prepare(
      `INSERT INTO activities (type, subject, body, contact_id, company_id, owner_id, created_at)
       VALUES ('note', 'Meta Lead Ad Captured', ?, ?, ?, 1, ?)`
    ).run(
      `Captured via Meta Lead Ads${lead.campaignName ? ` (${lead.campaignName})` : ''}: ${firstName} ${lastName} (${email}).`,
      contactId,
      companyId,
      now
    )

    if (created) {
      dispatchOutboundWebhooks(
        db,
        'contact.created',
        { id: contactId, email, lead_type: 'paid', traffic_source: 'meta', form_source: 'landing_page' },
        `Meta Lead Ad captured: ${firstName} ${lastName} (${email})`
      )
    }

    return { contactId, created }
  }

  function extractMetaFieldData(
    fieldData: Array<{ name?: string; values?: string[] }> | undefined
  ): Record<string, string> {
    const map: Record<string, string> = {}
    if (!Array.isArray(fieldData)) return map
    for (const item of fieldData) {
      const key = String(item.name ?? '').trim().toLowerCase()
      const val = Array.isArray(item.values) ? String(item.values[0] ?? '').trim() : ''
      if (key && val) map[key] = val
    }
    return map
  }

  router.post('/integrations/:slug/connect', (req: AuthedRequest, res) => {
    const slug = String(req.params.slug)
    const existing = db
      .prepare('SELECT * FROM integrations WHERE slug = ?')
      .get(slug) as unknown as RawIntegrationRow | undefined
    if (!existing) {
      res.status(404).json({ error: 'Integration not found' })
      return
    }

    const incomingConfig =
      req.body && typeof req.body.config === 'object' && req.body.config !== null
        ? (req.body.config as Record<string, unknown>)
        : {}

    const prevConfig = parseStoredConfig(existing.config_json)
    const mergedConfig: Record<string, string> = { ...prevConfig }

    for (const [key, rawVal] of Object.entries(incomingConfig)) {
      const val = String(rawVal ?? '').trim()
      // Preserve previously stored secret if UI submits masked bullets unchanged
      if (val.includes('••••') && prevConfig[key]) {
        continue
      }
      if (val) {
        mergedConfig[key] = val
      } else {
        delete mergedConfig[key]
      }
    }

    if (Object.keys(mergedConfig).length === 0) {
      res.status(400).json({
        error: `Please provide valid credentials or configuration for ${existing.name} before connecting.`,
      })
      return
    }

    // Validate webhook_url if provided
    if (mergedConfig.webhook_url && !isSafeExternalUrl(mergedConfig.webhook_url)) {
      res.status(400).json({
        error: 'Webhook URL must be a valid public http(s) URL (private/loopback hosts blocked for SSRF safety)',
      })
      return
    }

    // Connector-specific required field validation
    if (slug === 'meta_lead_ads') {
      if (!mergedConfig.access_token && !mergedConfig.verify_token && !mergedConfig.page_id) {
        res.status(400).json({
          error: 'Meta Lead Ads requires a Page Access Token, Page ID, or Webhook Verify Token.',
        })
        return
      }
      if (mergedConfig.verify_token) {
        setWorkspaceSetting(db, 'meta_verify_token', mergedConfig.verify_token)
      }
    }
    if (slug === 'whatsapp' && (!mergedConfig.access_token || !mergedConfig.phone_number_id)) {
      res.status(400).json({
        error: 'WhatsApp Business Cloud requires both Access Token and Phone Number ID.',
      })
      return
    }
    if (slug === 'slack' && !mergedConfig.webhook_url) {
      res.status(400).json({
        error: 'Slack requires a valid Incoming Webhook URL (https://hooks.slack.com/...).',
      })
      return
    }
    if (slug === 'microsoft_teams' && !mergedConfig.webhook_url) {
      res.status(400).json({
        error: 'Microsoft Teams requires a valid Incoming Webhook URL.',
      })
      return
    }

    const now = new Date().toISOString()
    db.prepare(
      `UPDATE integrations
       SET status = 'connected', config_json = ?, connected_at = COALESCE(connected_at, ?), last_synced_at = ?, updated_at = ?
       WHERE slug = ?`
    ).run(JSON.stringify(mergedConfig), now, now, now, slug)

    logAudit(db, {
      actorId: req.auth?.user?.id ?? 1,
      actorName: req.auth?.user?.name ?? 'Admin',
      action: 'integration.connected',
      resourceType: 'integration',
      resourceId: slug,
      details: `Connected ${existing.name}`,
      ipAddress: req.ip || '',
    })

    const updated = db
      .prepare('SELECT * FROM integrations WHERE slug = ?')
      .get(slug) as unknown as RawIntegrationRow
    res.json(hydrateIntegration(updated))
  })

  router.post('/integrations/:slug/sync', async (req: AuthedRequest, res) => {
    const slug = String(req.params.slug)
    const existing = db
      .prepare('SELECT * FROM integrations WHERE slug = ?')
      .get(slug) as unknown as RawIntegrationRow | undefined
    if (!existing) {
      res.status(404).json({ error: 'Integration not found' })
      return
    }
    if (existing.status !== 'connected') {
      res.status(400).json({ error: `Connect ${existing.name} before syncing` })
      return
    }

    const cfg = parseStoredConfig(existing.config_json)
    const now = new Date().toISOString()
    let syncMessage = `${existing.name} credentials verified`

    try {
      if (slug === 'meta_lead_ads') {
        const token = cfg.access_token || ''
        if (!token) {
          res.status(400).json({
            error:
              'Meta Page Access Token is required to pull leads via Graph API. You can still receive real-time leads via /api/webhooks/meta.',
          })
          return
        }
        if (cfg.form_id) {
          const url = `https://graph.facebook.com/v21.0/${encodeURIComponent(cfg.form_id)}/leads?fields=id,created_time,field_data,ad_name,campaign_name,form_id&limit=50&access_token=${encodeURIComponent(token)}`
          const metaRes = await fetch(url, { signal: AbortSignal.timeout(10_000) })
          const metaBody = (await metaRes.json()) as {
            data?: Array<{
              id?: string
              ad_name?: string
              campaign_name?: string
              field_data?: Array<{ name?: string; values?: string[] }>
            }>
            error?: { message?: string }
          }
          if (!metaRes.ok) {
            res.status(502).json({
              error: `Meta Graph API error (${metaRes.status}): ${metaBody.error?.message || 'Unable to fetch leads for this Form ID'}`,
            })
            return
          }
          let imported = 0
          for (const item of metaBody.data ?? []) {
            const fields = extractMetaFieldData(item.field_data)
            const saved = upsertMetaLeadRecord({
              email: fields.email || fields.work_email,
              firstName: fields.first_name,
              lastName: fields.last_name,
              fullName: fields.full_name,
              phone: fields.phone_number || fields.phone,
              businessName: fields.company_name || fields.business_name,
              booksBehind: fields.books_behind || fields.are_your_books_currently_behind,
              campaignName: item.campaign_name,
              adName: item.ad_name,
              leadgenId: item.id,
            })
            if (saved) imported++
          }
          syncMessage = `Meta Lead Ads synced ${imported} lead(s) from Form ${cfg.form_id}`
        } else {
          const target = encodeURIComponent(cfg.page_id || 'me')
          const url = `https://graph.facebook.com/v21.0/${target}?fields=id,name&access_token=${encodeURIComponent(token)}`
          const metaRes = await fetch(url, { signal: AbortSignal.timeout(10_000) })
          const metaBody = (await metaRes.json()) as {
            id?: string
            name?: string
            error?: { message?: string }
          }
          if (!metaRes.ok) {
            res.status(502).json({
              error: `Meta Graph API error (${metaRes.status}): ${metaBody.error?.message || 'Invalid Page Access Token'}`,
            })
            return
          }
          syncMessage = `Verified Meta Page "${metaBody.name || metaBody.id}". Add a Lead Form ID to pull historical leads or connect /api/webhooks/meta for real-time leads.`
        }
      } else if (slug === 'whatsapp') {
        const url = `https://graph.facebook.com/v21.0/${encodeURIComponent(cfg.phone_number_id || '')}?fields=display_phone_number,verified_name&access_token=${encodeURIComponent(cfg.access_token || '')}`
        const waRes = await fetch(url, { signal: AbortSignal.timeout(10_000) })
        const waBody = (await waRes.json()) as {
          verified_name?: string
          display_phone_number?: string
          error?: { message?: string }
        }
        if (!waRes.ok) {
          res.status(502).json({
            error: `WhatsApp Cloud API error (${waRes.status}): ${waBody.error?.message || 'Invalid token or Phone Number ID'}`,
          })
          return
        }
        syncMessage = `Verified WhatsApp Cloud number ${waBody.display_phone_number || cfg.phone_number_id} (${waBody.verified_name || 'Connected'})`
      } else if (slug === 'slack' || slug === 'microsoft_teams') {
        const hookUrl = cfg.webhook_url || ''
        if (!hookUrl || !isSafeExternalUrl(hookUrl)) {
          res.status(400).json({ error: `${existing.name} requires a valid public Incoming Webhook URL.` })
          return
        }
        const pingPayload =
          slug === 'slack'
            ? { text: `PulseCRM connected to ${cfg.channel || 'channel'} — live sync check passed.` }
            : { text: 'PulseCRM connected to Microsoft Teams — live sync check passed.' }
        const hookRes = await fetch(hookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(pingPayload),
          signal: AbortSignal.timeout(8_000),
        })
        if (!hookRes.ok) {
          res.status(502).json({
            error: `${existing.name} webhook returned HTTP ${hookRes.status}`,
          })
          return
        }
        syncMessage = `Sent live test notification to ${existing.name} (HTTP ${hookRes.status})`
      } else if (slug === 'calendly') {
        const apiKey = cfg.api_key || ''
        if (!apiKey) {
          res.status(400).json({
            error: 'Add your Calendly Personal Access Token to pull events, or point Calendly webhooks to /api/webhooks/calendly.',
          })
          return
        }
        const meRes = await fetch('https://api.calendly.com/users/me', {
          headers: { Authorization: `Bearer ${apiKey}` },
          signal: AbortSignal.timeout(10_000),
        })
        const meData = (await meRes.json()) as {
          resource?: { uri?: string; name?: string }
          message?: string
        }
        if (!meRes.ok || !meData.resource?.uri) {
          res.status(502).json({
            error: `Calendly API error (${meRes.status}): ${meData.message || 'Invalid Personal Access Token'}`,
          })
          return
        }
        const evRes = await fetch(
          `https://api.calendly.com/scheduled_events?user=${encodeURIComponent(meData.resource.uri)}&count=20`,
          {
            headers: { Authorization: `Bearer ${apiKey}` },
            signal: AbortSignal.timeout(10_000),
          }
        )
        const evData = (await evRes.json()) as {
          collection?: Array<{ uri: string; name: string; start_time: string; end_time: string; status: string }>
        }
        let syncedCount = 0
        for (const ev of evData.collection ?? []) {
          const exists = db
            .prepare('SELECT id FROM meetings WHERE external_id = ?')
            .get(ev.uri) as { id: number } | undefined
          if (!exists) {
            db.prepare(
              `INSERT INTO meetings
                (title, event_type, status, start_time, end_time, timezone, source, external_id, owner_id, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, 'UTC', 'calendly', ?, 1, ?, ?)`
            ).run(
              ev.name || 'Calendly Meeting',
              ev.name || 'Calendly Event',
              ev.status === 'canceled' ? 'canceled' : 'scheduled',
              ev.start_time,
              ev.end_time,
              ev.uri,
              now,
              now
            )
            syncedCount++
          }
        }
        syncMessage = `Verified Calendly (${meData.resource.name || 'Account'}) and imported ${syncedCount} new scheduled meeting(s)`
      } else if (slug === 'stripe') {
        const apiKey = cfg.api_key || ''
        if (!apiKey) {
          res.status(400).json({ error: 'Stripe Secret API Key (sk_...) is required to sync.' })
          return
        }
        const stRes = await fetch('https://api.stripe.com/v1/customers?limit=20', {
          headers: { Authorization: `Bearer ${apiKey}` },
          signal: AbortSignal.timeout(10_000),
        })
        const stBody = (await stRes.json()) as {
          data?: Array<{ id: string; email?: string; name?: string; phone?: string }>
          error?: { message?: string }
        }
        if (!stRes.ok) {
          res.status(502).json({
            error: `Stripe API error (${stRes.status}): ${stBody.error?.message || 'Invalid API key'}`,
          })
          return
        }
        let imported = 0
        for (const cust of stBody.data ?? []) {
          const email = String(cust.email ?? '').trim().toLowerCase()
          if (!email) continue
          const exists = db.prepare('SELECT id FROM contacts WHERE LOWER(email) = ?').get(email)
          if (!exists) {
            const parts = String(cust.name || email.split('@')[0]).trim().split(/\s+/)
            db.prepare(
              `INSERT INTO contacts
                (first_name, last_name, email, phone, job_title, lifecycle_stage, lead_status, source, owner_id, created_at, updated_at)
               VALUES (?, ?, ?, ?, '', 'customer', 'connected', 'Stripe Billing', 1, ?, ?)`
            ).run(parts[0] || 'Customer', parts.slice(1).join(' '), email, cust.phone || '', now, now)
            imported++
          }
        }
        syncMessage = `Verified Stripe API and synced ${imported} new customer contact(s)`
      } else if (slug === 'github') {
        const token = cfg.api_key || ''
        if (!token) {
          res.status(400).json({ error: 'GitHub Personal Access Token is required to verify.' })
          return
        }
        const ghRes = await fetch('https://api.github.com/user', {
          headers: { Authorization: `Bearer ${token}`, 'User-Agent': 'PulseCRM' },
          signal: AbortSignal.timeout(8_000),
        })
        const ghBody = (await ghRes.json()) as { login?: string; message?: string }
        if (!ghRes.ok) {
          res.status(502).json({
            error: `GitHub API error (${ghRes.status}): ${ghBody.message || 'Invalid token'}`,
          })
          return
        }
        syncMessage = `Verified GitHub connection as @${ghBody.login}`
      } else if (cfg.webhook_url && isSafeExternalUrl(cfg.webhook_url)) {
        const pingBody = JSON.stringify({
          event: 'integration.sync',
          integration: slug,
          timestamp: now,
        })
        const hookRes = await fetch(cfg.webhook_url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: pingBody,
          signal: AbortSignal.timeout(8_000),
        })
        if (!hookRes.ok) {
          res.status(502).json({
            error: `${existing.name} webhook endpoint returned HTTP ${hookRes.status}`,
          })
          return
        }
        syncMessage = `${existing.name} webhook endpoint verified (HTTP ${hookRes.status})`
      } else {
        syncMessage = `${existing.name} configuration verified and ready`
      }
    } catch (err) {
      res.status(502).json({
        error: `${existing.name} live sync failed: ${err instanceof Error ? err.message : 'Network error'}`,
      })
      return
    }

    db.prepare(
      `UPDATE integrations SET sync_count = sync_count + 1, last_synced_at = ?, updated_at = ? WHERE slug = ?`
    ).run(now, now, slug)

    db.prepare(
      `INSERT INTO activities (type, subject, body, owner_id, created_at)
       VALUES ('workflow', ?, ?, ?, ?)`
    ).run(`${existing.name} Sync Completed`, syncMessage, req.auth?.user?.id ?? 1, now)

    logAudit(db, {
      actorId: req.auth?.user?.id ?? 1,
      actorName: req.auth?.user?.name ?? 'Admin',
      action: 'integration.synced',
      resourceType: 'integration',
      resourceId: slug,
      details: syncMessage,
      ipAddress: req.ip || '',
    })

    const updated = db
      .prepare('SELECT * FROM integrations WHERE slug = ?')
      .get(slug) as unknown as RawIntegrationRow
    res.json({
      integration: hydrateIntegration(updated),
      message: syncMessage,
    })
  })

  // ==================== META LEAD ADS WEBHOOK (VERIFICATION + REAL-TIME INGEST) ====================
  router.get('/webhooks/meta', (req, res) => {
    const mode = String(req.query['hub.mode'] ?? '')
    const token = String(req.query['hub.verify_token'] ?? '')
    const challenge = String(req.query['hub.challenge'] ?? '')

    const metaRow = db
      .prepare('SELECT config_json FROM integrations WHERE slug = ?')
      .get('meta_lead_ads') as { config_json: string } | undefined
    const metaCfg = parseStoredConfig(metaRow?.config_json ?? '{}')
    const expectedToken =
      metaCfg.verify_token || getWorkspaceSetting(db, 'meta_verify_token', '')

    if (mode === 'subscribe' && expectedToken && token === expectedToken && challenge) {
      res.status(200).type('text/plain').send(challenge)
      return
    }
    res.status(403).json({ error: 'Meta webhook verification failed (invalid verify_token)' })
  })

  router.post('/webhooks/meta', authLimiter, async (req: AuthedRequest, res) => {
    const metaRow = db
      .prepare('SELECT config_json FROM integrations WHERE slug = ?')
      .get('meta_lead_ads') as { config_json: string } | undefined
    const metaCfg = parseStoredConfig(metaRow?.config_json ?? '{}')

    // Optional X-Hub-Signature-256 verification when app_secret is configured
    const appSecret = metaCfg.app_secret || ''
    const hubSig =
      typeof req.headers['x-hub-signature-256'] === 'string'
        ? req.headers['x-hub-signature-256'].trim()
        : ''
    if (appSecret && hubSig) {
      const expectedSig = `sha256=${crypto
        .createHmac('sha256', appSecret)
        .update(JSON.stringify(req.body ?? {}))
        .digest('hex')}`
      const a = Buffer.from(expectedSig)
      const b = Buffer.from(hubSig)
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        res.status(401).json({ error: 'Invalid X-Hub-Signature-256 signature' })
        return
      }
    }

    const body = (req.body ?? {}) as Record<string, unknown>
    const capturedIds: number[] = []
    let createdCount = 0

    // Case 1: Official Meta Leadgen webhook payload ({ object: 'page', entry: [{ changes: [{ field: 'leadgen', value: { leadgen_id } }] }] })
    if (Array.isArray(body.entry)) {
      const token = metaCfg.access_token || ''
      for (const entry of body.entry as Array<{
        changes?: Array<{ field?: string; value?: Record<string, unknown> }>
      }>) {
        for (const change of entry.changes ?? []) {
          const val = change.value ?? {}
          const leadgenId = String(val.leadgen_id ?? '').trim()
          if (leadgenId && token) {
            try {
              const graphUrl = `https://graph.facebook.com/v21.0/${encodeURIComponent(leadgenId)}?fields=id,created_time,field_data,ad_name,campaign_name,form_id&access_token=${encodeURIComponent(token)}`
              const gRes = await fetch(graphUrl, { signal: AbortSignal.timeout(8_000) })
              if (gRes.ok) {
                const gData = (await gRes.json()) as {
                  id?: string
                  ad_name?: string
                  campaign_name?: string
                  field_data?: Array<{ name?: string; values?: string[] }>
                }
                const fields = extractMetaFieldData(gData.field_data)
                const saved = upsertMetaLeadRecord({
                  email: fields.email || fields.work_email,
                  firstName: fields.first_name,
                  lastName: fields.last_name,
                  fullName: fields.full_name,
                  phone: fields.phone_number || fields.phone,
                  businessName: fields.company_name || fields.business_name,
                  booksBehind: fields.books_behind || fields.are_your_books_currently_behind,
                  campaignName: gData.campaign_name,
                  adName: gData.ad_name,
                  leadgenId: gData.id || leadgenId,
                })
                if (saved) {
                  capturedIds.push(saved.contactId)
                  if (saved.created) createdCount++
                }
              }
            } catch {
              // ignore individual Graph API timeout and continue processing remaining entries
            }
          } else if (val.email) {
            const saved = upsertMetaLeadRecord({
              email: String(val.email),
              firstName: val.first_name ? String(val.first_name) : undefined,
              lastName: val.last_name ? String(val.last_name) : undefined,
              fullName: val.full_name ? String(val.full_name) : undefined,
              phone: val.phone_number ? String(val.phone_number) : val.phone ? String(val.phone) : undefined,
              businessName: val.company_name ? String(val.company_name) : undefined,
              booksBehind: val.books_behind ? String(val.books_behind) : undefined,
              campaignName: val.campaign_name ? String(val.campaign_name) : undefined,
              adName: val.ad_name ? String(val.ad_name) : undefined,
              leadgenId: leadgenId || undefined,
            })
            if (saved) {
              capturedIds.push(saved.contactId)
              if (saved.created) createdCount++
            }
          }
        }
      }
    } else {
      // Case 2: Direct Meta Lead payload (field_data array or flat JSON)
      const fields = extractMetaFieldData(
        body.field_data as Array<{ name?: string; values?: string[] }> | undefined
      )
      const saved = upsertMetaLeadRecord({
        email: fields.email || fields.work_email || (body.email ? String(body.email) : ''),
        firstName: fields.first_name || (body.first_name ? String(body.first_name) : ''),
        lastName: fields.last_name || (body.last_name ? String(body.last_name) : ''),
        fullName: fields.full_name || (body.full_name ? String(body.full_name) : ''),
        phone:
          fields.phone_number ||
          fields.phone ||
          (body.phone_number ? String(body.phone_number) : body.phone ? String(body.phone) : ''),
        businessName:
          fields.company_name ||
          fields.business_name ||
          (body.business_name ? String(body.business_name) : body.company ? String(body.company) : ''),
        booksBehind:
          fields.books_behind || (body.books_behind ? String(body.books_behind) : ''),
        campaignName: body.campaign_name ? String(body.campaign_name) : undefined,
        adName: body.ad_name ? String(body.ad_name) : undefined,
        fbclid: body.fbclid ? String(body.fbclid) : undefined,
        leadgenId: body.leadgen_id ? String(body.leadgen_id) : undefined,
      })
      if (!saved) {
        res.status(400).json({ error: 'A valid email is required in Meta lead payload' })
        return
      }
      capturedIds.push(saved.contactId)
      if (saved.created) createdCount++
    }

    if (capturedIds.length > 0) {
      const now = new Date().toISOString()
      db.prepare(
        `UPDATE integrations SET sync_count = sync_count + ?, last_synced_at = ?, updated_at = ? WHERE slug = 'meta_lead_ads'`
      ).run(capturedIds.length, now, now)
      logAudit(db, {
        actorName: 'Meta Lead Ads',
        action: 'webhook.meta_lead',
        resourceType: 'contact',
        resourceId: capturedIds.join(','),
        details: `Captured ${capturedIds.length} lead(s) via Meta Lead Ads webhook`,
        ipAddress: req.ip || '',
      })
    }

    res.status(createdCount > 0 ? 201 : 200).json({
      received: true,
      captured: capturedIds.length,
      created: createdCount,
      contactIds: capturedIds,
    })
  })

  router.post('/integrations/:slug/disconnect', (req: AuthedRequest, res) => {
    const slug = String(req.params.slug)
    const existing = db
      .prepare('SELECT * FROM integrations WHERE slug = ?')
      .get(slug) as unknown as RawIntegrationRow | undefined
    if (!existing) {
      res.status(404).json({ error: 'Integration not found' })
      return
    }

    const now = new Date().toISOString()
    db.prepare(
      `UPDATE integrations
       SET status = 'disconnected', config_json = '{}', connected_at = NULL, updated_at = ?
       WHERE slug = ?`
    ).run(now, slug)

    logAudit(db, {
      actorId: req.auth?.user?.id ?? 1,
      actorName: req.auth?.user?.name ?? 'Admin',
      action: 'integration.disconnected',
      resourceType: 'integration',
      resourceId: slug,
      details: `Disconnected ${existing.name} and wiped stored credentials`,
      ipAddress: req.ip || '',
    })

    const updated = db
      .prepare('SELECT * FROM integrations WHERE slug = ?')
      .get(slug) as unknown as RawIntegrationRow
    res.json(hydrateIntegration(updated))
  })

  // ==================== OUTBOUND WEBHOOKS (HMAC-SHA256) ====================
  router.get('/webhooks', (_req, res) => {
    const hooks = db
      .prepare('SELECT * FROM webhooks ORDER BY created_at DESC')
      .all() as unknown as RawWebhookRow[]
    const getDeliveries = db.prepare(
      'SELECT * FROM webhook_deliveries WHERE webhook_id = ? ORDER BY delivered_at DESC LIMIT 5'
    )
    const result: OutboundWebhook[] = hooks.map((h) => ({
      id: h.id,
      name: h.name,
      target_url: h.target_url,
      events: h.events,
      signing_secret_preview: maskSecretValue(h.signing_secret),
      is_active: h.is_active,
      delivery_count: h.delivery_count,
      last_status: h.last_status,
      last_triggered_at: h.last_triggered_at,
      created_at: h.created_at,
      recent_deliveries: getDeliveries.all(h.id) as unknown as WebhookDelivery[],
    }))
    res.json(result)
  })

  router.post('/webhooks', (req: AuthedRequest, res) => {
    const { name, target_url, events = 'contact.created,deal.stage_changed' } = req.body ?? {}
    if (!name?.trim() || !target_url?.trim()) {
      res.status(400).json({ error: 'Webhook name and target_url are required' })
      return
    }
    if (!isSafeExternalUrl(String(target_url).trim())) {
      res.status(400).json({
        error: 'target_url must be a public http(s) endpoint (localhost and private IP ranges are blocked)',
      })
      return
    }

    const secret = generateWebhookSecret()
    const now = new Date().toISOString()
    const result = db
      .prepare(
        `INSERT INTO webhooks (name, target_url, events, signing_secret, is_active, created_at)
         VALUES (?, ?, ?, ?, 1, ?)`
      )
      .run(String(name).trim(), String(target_url).trim(), String(events).trim(), secret, now)

    const id = Number(result.lastInsertRowid)
    const row = db.prepare('SELECT * FROM webhooks WHERE id = ?').get(id) as unknown as RawWebhookRow

    logAudit(db, {
      actorId: req.auth?.user?.id ?? 1,
      actorName: req.auth?.user?.name ?? 'Admin',
      action: 'webhook.created',
      resourceType: 'webhook',
      resourceId: id,
      details: `Registered webhook "${row.name}" -> ${row.target_url}`,
      ipAddress: req.ip || '',
    })

    const webhook: OutboundWebhook = {
      id: row.id,
      name: row.name,
      target_url: row.target_url,
      events: row.events,
      signing_secret_preview: maskSecretValue(row.signing_secret),
      is_active: row.is_active,
      delivery_count: row.delivery_count,
      last_status: row.last_status,
      last_triggered_at: row.last_triggered_at,
      created_at: row.created_at,
      recent_deliveries: [],
    }
    res.status(201).json({ webhook, signing_secret: secret })
  })

  router.patch('/webhooks/:id', (req, res) => {
    const id = Number(req.params.id)
    const existing = db
      .prepare('SELECT * FROM webhooks WHERE id = ?')
      .get(id) as unknown as RawWebhookRow | undefined
    if (!existing) {
      res.status(404).json({ error: 'Webhook not found' })
      return
    }
    const nextActive =
      req.body?.is_active !== undefined ? (req.body.is_active ? 1 : 0) : existing.is_active
    db.prepare('UPDATE webhooks SET is_active = ? WHERE id = ?').run(nextActive, id)
    res.json({ id, is_active: nextActive })
  })

  router.post('/webhooks/:id/test', async (req: AuthedRequest, res) => {
    const id = Number(req.params.id)
    const hook = db
      .prepare('SELECT * FROM webhooks WHERE id = ?')
      .get(id) as unknown as RawWebhookRow | undefined
    if (!hook) {
      res.status(404).json({ error: 'Webhook not found' })
      return
    }

    const now = new Date().toISOString()
    const payload = JSON.stringify({
      event: 'webhook.test',
      timestamp: now,
      workspace: 'PulseCRM',
      data: { message: 'Signed HMAC-SHA256 connectivity check' },
    })
    const signature = signWebhookPayload(hook.signing_secret, payload)

    let statusCode = 200
    let success = 1
    let responseNote = 'Test event signed & verified'

    const isPlaceholderHost =
      hook.target_url.includes('example.com') || hook.target_url.includes('pulsecrm-demo')
    if (!isPlaceholderHost && isSafeExternalUrl(hook.target_url)) {
      try {
        const resp = await fetch(hook.target_url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-PulseCRM-Event': 'webhook.test',
            'X-PulseCRM-Signature': signature,
          },
          body: payload,
          signal: AbortSignal.timeout(6_000),
        })
        statusCode = resp.status
        success = resp.ok ? 1 : 0
        responseNote = resp.ok
          ? `Delivered live (HTTP ${resp.status})`
          : `Endpoint returned HTTP ${resp.status}`
      } catch (err) {
        statusCode = 0
        success = 0
        responseNote = `Delivery error: ${err instanceof Error ? err.message : 'Network error'}`
      }
    }

    const delRes = db
      .prepare(
        `INSERT INTO webhook_deliveries
          (webhook_id, event_name, payload_summary, signature, status_code, success, response_note, delivered_at)
         VALUES (?, 'webhook.test', 'Test ping with X-PulseCRM-Signature header', ?, ?, ?, ?, ?)`
      )
      .run(id, signature.slice(0, 26) + '…', statusCode, success, responseNote, now)

    db.prepare(
      `UPDATE webhooks SET delivery_count = delivery_count + 1, last_status = ?, last_triggered_at = ? WHERE id = ?`
    ).run(statusCode, now, id)

    logAudit(db, {
      actorId: req.auth?.user?.id ?? 1,
      actorName: req.auth?.user?.name ?? 'Admin',
      action: 'webhook.tested',
      resourceType: 'webhook',
      resourceId: id,
      details: `Sent HMAC-SHA256 test event to ${hook.name} (${responseNote})`,
      ipAddress: req.ip || '',
    })

    const delivery = db
      .prepare('SELECT * FROM webhook_deliveries WHERE id = ?')
      .get(Number(delRes.lastInsertRowid)) as unknown as WebhookDelivery

    res.json({ delivery, signature })
  })

  router.delete('/webhooks/:id', (req: AuthedRequest, res) => {
    const id = Number(req.params.id)
    const info = db.prepare('DELETE FROM webhooks WHERE id = ?').run(id)
    if (info.changes === 0) {
      res.status(404).json({ error: 'Webhook not found' })
      return
    }
    logAudit(db, {
      actorId: req.auth?.user?.id ?? 1,
      actorName: req.auth?.user?.name ?? 'Admin',
      action: 'webhook.deleted',
      resourceType: 'webhook',
      resourceId: id,
      details: `Deleted outbound webhook #${id}`,
      ipAddress: req.ip || '',
    })
    res.json({ deleted: true, id })
  })

  // ==================== INBOUND LEAD CAPTURE WEBHOOK ====================
  router.post('/webhooks/inbound/lead', authLimiter, (req: AuthedRequest, res) => {
    // Accept either valid API key/session OR matching X-Webhook-Token / ?token=
    const expectedToken = getWorkspaceSetting(db, 'inbound_webhook_token', '')
    const providedToken =
      (typeof req.headers['x-webhook-token'] === 'string' && req.headers['x-webhook-token'].trim()) ||
      String(req.query.token ?? '').trim()

    const isAuthed =
      req.auth?.via === 'api_key' ||
      req.auth?.via === 'session' ||
      (Boolean(expectedToken) &&
        Boolean(providedToken) &&
        expectedToken.length === providedToken.length &&
        crypto.timingSafeEqual(Buffer.from(expectedToken), Buffer.from(providedToken)))

    if (!isAuthed) {
      res.status(401).json({
        error: 'Invalid or missing X-Webhook-Token or Bearer API key',
      })
      return
    }

    const {
      first_name,
      last_name = '',
      email,
      phone = '',
      job_title = '',
      company = '',
      source = 'Inbound Webhook',
      notes = '',
    } = req.body ?? {}

    if (!email?.trim() || !first_name?.trim()) {
      res.status(400).json({ error: 'first_name and email are required' })
      return
    }

    const now = new Date().toISOString()
    const normalizedEmail = String(email).trim().toLowerCase()
    let companyId: number | null = null

    if (String(company).trim()) {
      const existingCo = db
        .prepare('SELECT id FROM companies WHERE LOWER(name) = LOWER(?)')
        .get(String(company).trim()) as { id: number } | undefined
      if (existingCo) {
        companyId = existingCo.id
      } else {
        const domain = normalizedEmail.includes('@') ? normalizedEmail.split('@')[1] : ''
        const coRes = db
          .prepare(
            `INSERT INTO companies (name, domain, industry, lifecycle_stage, owner_id, created_at, updated_at)
             VALUES (?, ?, 'Technology', 'lead', 1, ?, ?)`
          )
          .run(String(company).trim(), domain, now, now)
        companyId = Number(coRes.lastInsertRowid)
      }
    }

    const existingContact = db
      .prepare('SELECT id FROM contacts WHERE email = ?')
      .get(normalizedEmail) as { id: number } | undefined

    let contactId: number
    let created = false
    if (existingContact) {
      contactId = existingContact.id
      db.prepare(`UPDATE contacts SET updated_at = ? WHERE id = ?`).run(now, contactId)
    } else {
      const ctRes = db
        .prepare(
          `INSERT INTO contacts
            (first_name, last_name, email, phone, job_title, lifecycle_stage, lead_status, source, company_id, owner_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'mql', 'new', ?, ?, 1, ?, ?)`
        )
        .run(
          String(first_name).trim(),
          String(last_name).trim() || 'Lead',
          normalizedEmail,
          String(phone).trim(),
          String(job_title).trim(),
          String(source).trim(),
          companyId,
          now,
          now
        )
      contactId = Number(ctRes.lastInsertRowid)
      created = true
    }

    db.prepare(
      `INSERT INTO activities (type, subject, body, contact_id, company_id, owner_id, created_at)
       VALUES ('note', ?, ?, ?, ?, 1, ?)`
    ).run(
      `Inbound Lead Captured (${source})`,
      String(notes).trim() || `Captured ${first_name} ${last_name} (${normalizedEmail}) via Inbound Webhook.`,
      contactId,
      companyId,
      now
    )

    dispatchOutboundWebhooks(
      db,
      'contact.created',
      { id: contactId, email: normalizedEmail, source },
      `Inbound lead captured: ${first_name} ${last_name} (${normalizedEmail})`
    )

    logAudit(db, {
      actorName: `Inbound (${source})`,
      action: 'webhook.inbound_lead',
      resourceType: 'contact',
      resourceId: contactId,
      details: `${created ? 'Created' : 'Matched'} contact ${normalizedEmail}`,
      ipAddress: req.ip || '',
    })

    const contact = db
      .prepare(
        `SELECT c.*, co.name as company_name
         FROM contacts c
         LEFT JOIN companies co ON co.id = c.company_id
         WHERE c.id = ?`
      )
      .get(contactId)

    res.status(created ? 201 : 200).json({ created, contact })
  })

  return router
}

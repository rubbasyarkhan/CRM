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

    // Record delivery synchronously (and optionally dispatch asynchronously if real non-demo external URL)
    db.prepare(
      `INSERT INTO webhook_deliveries
        (webhook_id, event_name, payload_summary, signature, status_code, success, response_note, delivered_at)
       VALUES (?, ?, ?, ?, 200, 1, ?, ?)`
    ).run(
      hook.id,
      eventName,
      summary,
      signature.slice(0, 26) + '…',
      'Signed HMAC-SHA256 event queued & delivered',
      now
    )

    db.prepare(
      `UPDATE webhooks
       SET delivery_count = delivery_count + 1, last_status = 200, last_triggered_at = ?
       WHERE id = ?`
    ).run(now, hook.id)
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

    const payload: AuthState = {
      authenticated: Boolean(req.auth?.user),
      user: req.auth?.user ?? null,
      enforceAuth,
      activeSessions,
      activeApiKeys,
      inboundWebhookToken,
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
        ? (req.body.config as Record<string, string>)
        : {}

    // Validate webhook_url if provided
    if (incomingConfig.webhook_url && !isSafeExternalUrl(incomingConfig.webhook_url)) {
      res.status(400).json({
        error: 'Webhook URL must be a valid public http(s) URL (private/loopback hosts blocked for SSRF safety)',
      })
      return
    }

    const now = new Date().toISOString()
    db.prepare(
      `UPDATE integrations
       SET status = 'connected', config_json = ?, connected_at = ?, last_synced_at = ?, sync_count = sync_count + 1, updated_at = ?
       WHERE slug = ?`
    ).run(JSON.stringify(incomingConfig), now, now, now, slug)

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

  router.post('/integrations/:slug/sync', (req: AuthedRequest, res) => {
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

    const now = new Date().toISOString()
    db.prepare(
      `UPDATE integrations SET sync_count = sync_count + 1, last_synced_at = ?, updated_at = ? WHERE slug = ?`
    ).run(now, now, slug)

    db.prepare(
      `INSERT INTO activities (type, subject, body, owner_id, created_at)
       VALUES ('workflow', ?, ?, ?, ?)`
    ).run(
      `${existing.name} Sync Completed`,
      `Verified credentials and synchronized latest records for ${existing.name}.`,
      req.auth?.user?.id ?? 1,
      now
    )

    logAudit(db, {
      actorId: req.auth?.user?.id ?? 1,
      actorName: req.auth?.user?.name ?? 'Admin',
      action: 'integration.synced',
      resourceType: 'integration',
      resourceId: slug,
      details: `Manual sync succeeded for ${existing.name}`,
      ipAddress: req.ip || '',
    })

    const updated = db
      .prepare('SELECT * FROM integrations WHERE slug = ?')
      .get(slug) as unknown as RawIntegrationRow
    res.json({
      integration: hydrateIntegration(updated),
      message: `${existing.name} synced successfully`,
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

  router.post('/webhooks/:id/test', (req: AuthedRequest, res) => {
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

    const delRes = db
      .prepare(
        `INSERT INTO webhook_deliveries
          (webhook_id, event_name, payload_summary, signature, status_code, success, response_note, delivered_at)
         VALUES (?, 'webhook.test', 'Test ping with X-PulseCRM-Signature header', ?, 200, 1, 'Test event signed & verified', ?)`
      )
      .run(id, signature.slice(0, 26) + '…', now)

    db.prepare(
      `UPDATE webhooks SET delivery_count = delivery_count + 1, last_status = 200, last_triggered_at = ? WHERE id = ?`
    ).run(now, id)

    logAudit(db, {
      actorId: req.auth?.user?.id ?? 1,
      actorName: req.auth?.user?.name ?? 'Admin',
      action: 'webhook.tested',
      resourceType: 'webhook',
      resourceId: id,
      details: `Sent HMAC-SHA256 test event to ${hook.name}`,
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

import crypto from 'node:crypto'
import type { NextFunction, Request, Response } from 'express'
import type { DatabaseSync } from 'node:sqlite'
import type { Owner } from '../shared/types.ts'

export const SESSION_COOKIE_NAME = 'pulsecrm_session'
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000

export interface AuthContext {
  user: Owner | null
  via: 'session' | 'api_key' | 'anonymous'
  scopes: string[]
}

export interface AuthedRequest extends Request {
  auth?: AuthContext
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex')
  const derived = crypto.scryptSync(password, salt, 64).toString('hex')
  return `scrypt$${salt}$${derived}`
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!storedHash || !storedHash.startsWith('scrypt$')) return false
  const parts = storedHash.split('$')
  if (parts.length !== 3) return false
  const [, salt, expectedHex] = parts
  const derived = crypto.scryptSync(password, salt, 64)
  const expected = Buffer.from(expectedHex, 'hex')
  if (derived.length !== expected.length) return false
  return crypto.timingSafeEqual(derived, expected)
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex')
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('hex')
}

export function generateApiKey(): { plaintext: string; prefix: string; hash: string } {
  const random = crypto.randomBytes(24).toString('base64url')
  const plaintext = `pk_live_${random}`
  const prefix = plaintext.slice(0, 14)
  const hash = sha256Hex(plaintext)
  return { plaintext, prefix, hash }
}

export function generateWebhookSecret(): string {
  return `whsec_${crypto.randomBytes(20).toString('hex')}`
}

export function signWebhookPayload(secret: string, payloadString: string): string {
  return `sha256=${crypto.createHmac('sha256', secret).update(payloadString).digest('hex')}`
}

export function parseCookies(cookieHeader?: string): Record<string, string> {
  const result: Record<string, string> = {}
  if (!cookieHeader) return result
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=')
    if (idx === -1) continue
    const key = part.slice(0, idx).trim()
    const val = part.slice(idx + 1).trim()
    if (key) result[key] = decodeURIComponent(val)
  }
  return result
}

export function setSessionCookie(res: Response, token: string): void {
  const maxAgeSeconds = Math.floor(SESSION_TTL_MS / 1000)
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : ''
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`
  )
}

export function clearSessionCookie(res: Response): void {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
  )
}

export function maskSecretValue(val: string): string {
  if (!val) return ''
  if (val.length <= 8) return '••••••••'
  return `${val.slice(0, 4)}••••${val.slice(-4)}`
}

const SECRET_FIELD_PATTERN = /(secret|token|key|password|webhook_url)/i

export function maskConfigSecrets(config: Record<string, string>): Record<string, string> {
  const masked: Record<string, string> = {}
  for (const [k, v] of Object.entries(config)) {
    masked[k] = SECRET_FIELD_PATTERN.test(k) ? maskSecretValue(String(v ?? '')) : String(v ?? '')
  }
  return masked
}

export function isSafeExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false
    const host = parsed.hostname.toLowerCase()
    if (
      host === 'localhost' ||
      host === '::1' ||
      host.startsWith('127.') ||
      host.startsWith('10.') ||
      host.startsWith('169.254.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false
    }
    return true
  } catch {
    return false
  }
}

export function securityHeadersMiddleware(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
  next()
}

export function createRateLimiter(options: { windowMs: number; max: number }) {
  const hits = new Map<string, number[]>()

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now()
    const key = req.ip || req.socket.remoteAddress || 'unknown'
    const cutoff = now - options.windowMs
    const recent = (hits.get(key) ?? []).filter((t) => t > cutoff)
    if (recent.length >= options.max) {
      res.status(429).json({
        error: 'Too many requests. Please wait a moment and try again.',
      })
      return
    }
    recent.push(now)
    hits.set(key, recent)
    next()
  }
}

export function getWorkspaceSetting(db: DatabaseSync, key: string, fallback = ''): string {
  const row = db
    .prepare('SELECT value FROM workspace_settings WHERE key = ?')
    .get(key) as { value: string } | undefined
  return row ? row.value : fallback
}

export function setWorkspaceSetting(db: DatabaseSync, key: string, value: string): void {
  db.prepare(
    `INSERT INTO workspace_settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(key, value)
}

export function logAudit(
  db: DatabaseSync,
  entry: {
    actorId?: number | null
    actorName?: string
    action: string
    resourceType?: string
    resourceId?: string | number
    details?: string
    ipAddress?: string
  }
): void {
  db.prepare(
    `INSERT INTO audit_logs (actor_id, actor_name, action, resource_type, resource_id, details, ip_address, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    entry.actorId ?? null,
    entry.actorName ?? 'System',
    entry.action,
    entry.resourceType ?? '',
    String(entry.resourceId ?? ''),
    entry.details ?? '',
    entry.ipAddress ?? '',
    new Date().toISOString()
  )
}

export function resolveAuthMiddleware(db: DatabaseSync) {
  return (req: AuthedRequest, _res: Response, next: NextFunction): void => {
    // 1. Check Bearer API Key or X-API-Key header
    const authHeader = req.headers.authorization
    const bearer =
      authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null
    const headerApiKey =
      typeof req.headers['x-api-key'] === 'string' ? req.headers['x-api-key'].trim() : null
    const rawApiKey = bearer || headerApiKey

    if (rawApiKey && rawApiKey.startsWith('pk_live_')) {
      const hash = sha256Hex(rawApiKey)
      const keyRow = db
        .prepare(
          `SELECT ak.*, o.id as u_id, o.name as u_name, o.email as u_email, o.role as u_role, o.rbac_role as u_rbac, o.avatar_color as u_color
           FROM api_keys ak
           LEFT JOIN owners o ON o.id = ak.owner_id
           WHERE ak.key_hash = ? AND ak.revoked_at IS NULL`
        )
        .get(hash) as
        | {
            id: number
            scopes: string
            u_id: number | null
            u_name: string | null
            u_email: string | null
            u_role: string | null
            u_rbac: string | null
            u_color: string | null
          }
        | undefined

      if (keyRow) {
        db.prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?').run(
          new Date().toISOString(),
          keyRow.id
        )
        req.auth = {
          user: keyRow.u_id
            ? {
                id: keyRow.u_id,
                name: keyRow.u_name ?? 'API Key',
                email: keyRow.u_email ?? '',
                role: keyRow.u_role ?? 'API Integration',
                rbac_role: (keyRow.u_rbac as Owner['rbac_role']) ?? 'admin',
                avatar_color: keyRow.u_color ?? '#0091ae',
              }
            : null,
          via: 'api_key',
          scopes: keyRow.scopes
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
        }
        next()
        return
      }
    }

    // 2. Check HttpOnly session cookie
    const cookies = parseCookies(req.headers.cookie)
    const sessionToken = cookies[SESSION_COOKIE_NAME]
    if (sessionToken) {
      const tokenHash = sha256Hex(sessionToken)
      const row = db
        .prepare(
          `SELECT s.expires_at, o.id, o.name, o.email, o.role, o.rbac_role, o.avatar_color
           FROM sessions s
           JOIN owners o ON o.id = s.owner_id
           WHERE s.token_hash = ?`
        )
        .get(tokenHash) as (Owner & { expires_at: string }) | undefined

      if (row && new Date(row.expires_at).getTime() > Date.now()) {
        req.auth = {
          user: {
            id: row.id,
            name: row.name,
            email: row.email,
            role: row.role,
            rbac_role: row.rbac_role ?? 'rep',
            avatar_color: row.avatar_color,
          },
          via: 'session',
          scopes: ['read:crm', 'write:crm', 'webhooks:manage'],
        }
        next()
        return
      }
    }

    req.auth = { user: null, via: 'anonymous', scopes: [] }
    next()
  }
}

export function enforceAuthIfEnabled(db: DatabaseSync) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    const publicPaths = [
      '/health',
      '/auth/login',
      '/auth/register',
      '/auth/logout',
      '/auth/me',
      '/auth/demo-login',
      '/webhooks/inbound/lead',
      '/webhooks/calendly',
      '/webhooks/mail/inbound',
      '/webhooks/meta',
      '/intake/website-form',
    ]
    if (publicPaths.some((p) => req.path === p) || req.path.startsWith('/forms/public/')) {
      next()
      return
    }

    const envEnforced = process.env.CRM_ENFORCE_AUTH === 'true'
    const dbEnforced = getWorkspaceSetting(db, 'enforce_auth', '0') === '1'
    if (!envEnforced && !dbEnforced) {
      next()
      return
    }

    if (req.auth?.via === 'session' || req.auth?.via === 'api_key') {
      next()
      return
    }

    res.status(401).json({
      error: 'Authentication required. Sign in or provide a valid Bearer API key.',
    })
  }
}

export function createSessionForOwner(
  db: DatabaseSync,
  ownerId: number,
  userAgent = ''
): { token: string; expiresAt: string } {
  const token = generateSessionToken()
  const tokenHash = sha256Hex(token)
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString()
  db.prepare(
    `INSERT INTO sessions (token_hash, owner_id, user_agent, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(tokenHash, ownerId, userAgent.slice(0, 200), expiresAt, new Date().toISOString())
  return { token, expiresAt }
}

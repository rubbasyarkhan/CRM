import crypto from 'node:crypto'
import express from 'express'
import type { DatabaseSync } from 'node:sqlite'
import type { EmailMessage, LifecycleStage, Meeting, Owner } from '../shared/types.ts'
import { autoStopContactSequences } from './growthRoutes.ts'
import { dispatchOutboundWebhooks } from './integrationsRoutes.ts'
import {
  type AuthedRequest,
  createRateLimiter,
  getWorkspaceSetting,
  logAudit,
} from './security.ts'

const FREE_EMAIL_DOMAINS = new Set([
  'gmail.com',
  'yahoo.com',
  'outlook.com',
  'hotmail.com',
  'icloud.com',
  'protonmail.com',
  'aol.com',
  'live.com',
])

const LIFECYCLE_RANK: Record<LifecycleStage, number> = {
  subscriber: 1,
  lead: 2,
  mql: 3,
  sql: 4,
  opportunity: 5,
  customer: 6,
  evangelist: 7,
}

function splitName(fullName: string, fallbackEmail: string): { first: string; last: string } {
  const cleaned = fullName.trim()
  if (cleaned) {
    const parts = cleaned.split(/\s+/)
    return {
      first: parts[0],
      last: parts.slice(1).join(' ') || 'Contact',
    }
  }
  const local = fallbackEmail.split('@')[0] || 'Lead'
  const bits = local.split(/[._-]+/).filter(Boolean)
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
  return {
    first: cap(bits[0] || 'New'),
    last: cap(bits[1] || 'Lead'),
  }
}

function companyNameFromDomain(domain: string): string {
  const base = domain.split('.')[0] || domain
  return base
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
}

function upsertCompanyAndContact(
  db: DatabaseSync,
  input: {
    email: string
    fullName?: string
    companyName?: string
    source: string
    targetLifecycle: LifecycleStage
    targetLeadStatus: string
    ownerId?: number
  }
): { contactId: number; companyId: number | null; contactCreated: boolean; companyName: string | null } {
  const now = new Date().toISOString()
  const normalizedEmail = input.email.trim().toLowerCase()
  const domain = normalizedEmail.includes('@') ? normalizedEmail.split('@')[1] : ''
  const isBusinessDomain = Boolean(domain) && !FREE_EMAIL_DOMAINS.has(domain)

  let companyId: number | null = null
  let resolvedCompanyName: string | null = null
  const requestedCompany = (input.companyName || '').trim()

  if (requestedCompany) {
    const existingCo = db
      .prepare('SELECT id, name FROM companies WHERE LOWER(name) = LOWER(?)')
      .get(requestedCompany) as { id: number; name: string } | undefined
    if (existingCo) {
      companyId = existingCo.id
      resolvedCompanyName = existingCo.name
    } else {
      const res = db
        .prepare(
          `INSERT INTO companies (name, domain, industry, lifecycle_stage, owner_id, created_at, updated_at)
           VALUES (?, ?, 'Technology', ?, ?, ?, ?)`
        )
        .run(
          requestedCompany,
          isBusinessDomain ? domain : '',
          input.targetLifecycle,
          input.ownerId ?? 1,
          now,
          now
        )
      companyId = Number(res.lastInsertRowid)
      resolvedCompanyName = requestedCompany
    }
  } else if (isBusinessDomain) {
    const existingByDomain = db
      .prepare('SELECT id, name FROM companies WHERE LOWER(domain) = LOWER(?)')
      .get(domain) as { id: number; name: string } | undefined
    if (existingByDomain) {
      companyId = existingByDomain.id
      resolvedCompanyName = existingByDomain.name
    } else {
      const inferred = companyNameFromDomain(domain)
      const res = db
        .prepare(
          `INSERT INTO companies (name, domain, industry, lifecycle_stage, owner_id, created_at, updated_at)
           VALUES (?, ?, 'Technology', ?, ?, ?, ?)`
        )
        .run(inferred, domain, input.targetLifecycle, input.ownerId ?? 1, now, now)
      companyId = Number(res.lastInsertRowid)
      resolvedCompanyName = inferred
    }
  }

  const existingContact = db
    .prepare('SELECT id, lifecycle_stage, company_id FROM contacts WHERE email = ?')
    .get(normalizedEmail) as
    | { id: number; lifecycle_stage: LifecycleStage; company_id: number | null }
    | undefined

  if (existingContact) {
    const currentRank = LIFECYCLE_RANK[existingContact.lifecycle_stage] ?? 1
    const nextRank = LIFECYCLE_RANK[input.targetLifecycle] ?? 1
    const nextStage = nextRank > currentRank ? input.targetLifecycle : existingContact.lifecycle_stage
    const finalCompanyId = existingContact.company_id ?? companyId

    db.prepare(
      `UPDATE contacts
       SET lifecycle_stage = ?, lead_status = ?, company_id = ?, updated_at = ?
       WHERE id = ?`
    ).run(nextStage, input.targetLeadStatus, finalCompanyId, now, existingContact.id)

    return {
      contactId: existingContact.id,
      companyId: finalCompanyId,
      contactCreated: false,
      companyName: resolvedCompanyName,
    }
  }

  const { first, last } = splitName(input.fullName || '', normalizedEmail)
  const ctRes = db
    .prepare(
      `INSERT INTO contacts
        (first_name, last_name, email, lifecycle_stage, lead_status, source, company_id, owner_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      first,
      last,
      normalizedEmail,
      input.targetLifecycle,
      input.targetLeadStatus,
      input.source,
      companyId,
      input.ownerId ?? 1,
      now,
      now
    )

  return {
    contactId: Number(ctRes.lastInsertRowid),
    companyId,
    contactCreated: true,
    companyName: resolvedCompanyName,
  }
}

function isTokenAuthorized(req: AuthedRequest, db: DatabaseSync): boolean {
  if (req.auth?.via === 'api_key' || req.auth?.via === 'session') return true
  const expectedToken = getWorkspaceSetting(db, 'inbound_webhook_token', '')
  const providedToken =
    (typeof req.headers['x-webhook-token'] === 'string' && req.headers['x-webhook-token'].trim()) ||
    String(req.query.token ?? '').trim()

  if (
    expectedToken &&
    providedToken &&
    expectedToken.length === providedToken.length &&
    crypto.timingSafeEqual(Buffer.from(expectedToken), Buffer.from(providedToken))
  ) {
    return true
  }
  return false
}

function getIntegrationConfig(db: DatabaseSync, slug: string): Record<string, string> {
  const row = db
    .prepare('SELECT config_json FROM integrations WHERE slug = ?')
    .get(slug) as { config_json: string } | undefined
  if (!row) return {}
  try {
    return JSON.parse(row.config_json || '{}') as Record<string, string>
  } catch {
    return {}
  }
}

function ingestCalendlyEvent(
  db: DatabaseSync,
  input: {
    eventType: 'invitee.created' | 'invitee.canceled'
    inviteeName: string
    inviteeEmail: string
    companyName?: string
    eventTitle: string
    eventKind?: string
    startTime: string
    endTime: string
    timezone?: string
    meetingUrl?: string
    externalId?: string
    notes?: string
    ownerId?: number
    createDealIfNew?: boolean
  }
): { meeting: Meeting; contactId: number; contactCreated: boolean; dealId: number | null } {
  const now = new Date().toISOString()
  const ownerId = input.ownerId ?? 1

  if (input.eventType === 'invitee.canceled' && input.externalId) {
    const existing = db
      .prepare('SELECT * FROM meetings WHERE external_id = ?')
      .get(input.externalId) as unknown as Meeting | undefined
    if (existing) {
      db.prepare(`UPDATE meetings SET status = 'canceled', updated_at = ? WHERE id = ?`).run(
        now,
        existing.id
      )
      db.prepare(
        `INSERT INTO activities (type, subject, body, contact_id, company_id, deal_id, owner_id, created_at)
         VALUES ('meeting', ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        `Calendly Meeting Canceled: ${existing.title}`,
        `${existing.invitee_name} (${existing.invitee_email}) canceled their Calendly booking.`,
        existing.contact_id,
        existing.company_id,
        existing.deal_id,
        ownerId,
        now
      )
      const updated = db
        .prepare(
          `SELECT m.*, (c.first_name || ' ' || c.last_name) as contact_name,
                  c.lifecycle_stage as contact_lifecycle, c.lead_status as contact_lead_status,
                  co.name as company_name, d.title as deal_title, o.name as owner_name, o.avatar_color as owner_color
           FROM meetings m
           LEFT JOIN contacts c ON c.id = m.contact_id
           LEFT JOIN companies co ON co.id = m.company_id
           LEFT JOIN deals d ON d.id = m.deal_id
           LEFT JOIN owners o ON o.id = m.owner_id
           WHERE m.id = ?`
        )
        .get(existing.id) as unknown as Meeting
      return {
        meeting: updated,
        contactId: existing.contact_id ?? 0,
        contactCreated: false,
        dealId: existing.deal_id,
      }
    }
  }

  const { contactId, companyId, contactCreated, companyName } = upsertCompanyAndContact(db, {
    email: input.inviteeEmail,
    fullName: input.inviteeName,
    companyName: input.companyName,
    source: 'Calendly',
    targetLifecycle: 'sql',
    targetLeadStatus: 'connected',
    ownerId,
  })

  // Check if contact already has an open deal; if not and createDealIfNew is true, open one in Appointment Scheduled!
  let dealId: number | null = null
  const existingDeal = db
    .prepare(
      `SELECT id FROM deals WHERE contact_id = ? AND stage NOT IN ('closed_won', 'closed_lost') ORDER BY updated_at DESC LIMIT 1`
    )
    .get(contactId) as { id: number } | undefined

  if (existingDeal) {
    dealId = existingDeal.id
  } else if (input.createDealIfNew !== false) {
    const closeDate = new Date(Date.now() + 30 * 86400 * 1000).toISOString().slice(0, 10)
    const dealTitle = `${companyName || input.inviteeName} — ${input.eventKind || 'Inbound Lead Opportunity'}`
    const dealRes = db
      .prepare(
        `INSERT INTO deals (title, amount, stage, priority, close_date, company_id, contact_id, owner_id, created_at, updated_at)
         VALUES (?, 25000, 'appointment_scheduled', 'medium', ?, ?, ?, ?, ?, ?)`
      )
      .run(dealTitle, closeDate, companyId, contactId, ownerId, now, now)
    dealId = Number(dealRes.lastInsertRowid)
  }

  // Idempotency: update existing meeting if external_id already synced
  let meetingId: number
  if (input.externalId) {
    const dup = db
      .prepare('SELECT id FROM meetings WHERE external_id = ?')
      .get(input.externalId) as { id: number } | undefined
    if (dup) {
      db.prepare(
        `UPDATE meetings SET title = ?, start_time = ?, end_time = ?, meeting_url = ?, status = 'scheduled', updated_at = ? WHERE id = ?`
      ).run(input.eventTitle, input.startTime, input.endTime, input.meetingUrl || '', now, dup.id)
      meetingId = dup.id
    } else {
      const mRes = db
        .prepare(
          `INSERT INTO meetings
            (title, event_type, status, start_time, end_time, timezone, meeting_url, source, external_id, invitee_name, invitee_email, notes, contact_id, company_id, deal_id, owner_id, created_at, updated_at)
           VALUES (?, ?, 'scheduled', ?, ?, ?, ?, 'calendly', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          input.eventTitle,
          input.eventKind || 'Discovery Call (30m)',
          input.startTime,
          input.endTime,
          input.timezone || 'America/Los_Angeles',
          input.meetingUrl || '',
          input.externalId,
          input.inviteeName,
          input.inviteeEmail.trim().toLowerCase(),
          input.notes || 'Booked via Calendly',
          contactId,
          companyId,
          dealId,
          ownerId,
          now,
          now
        )
      meetingId = Number(mRes.lastInsertRowid)
    }
  } else {
    const mRes = db
      .prepare(
        `INSERT INTO meetings
          (title, event_type, status, start_time, end_time, timezone, meeting_url, source, external_id, invitee_name, invitee_email, notes, contact_id, company_id, deal_id, owner_id, created_at, updated_at)
         VALUES (?, ?, 'scheduled', ?, ?, ?, ?, 'calendly', '', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.eventTitle,
        input.eventKind || 'Discovery Call (30m)',
        input.startTime,
        input.endTime,
        input.timezone || 'America/Los_Angeles',
        input.meetingUrl || '',
        input.inviteeName,
        input.inviteeEmail.trim().toLowerCase(),
        input.notes || 'Booked via Calendly',
        contactId,
        companyId,
        dealId,
        ownerId,
        now,
        now
      )
    meetingId = Number(mRes.lastInsertRowid)
  }

  db.prepare(
    `INSERT INTO activities (type, subject, body, contact_id, company_id, deal_id, owner_id, created_at)
     VALUES ('meeting', ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    `Calendly Meeting Scheduled: ${input.eventTitle}`,
    `${input.inviteeName} (${input.inviteeEmail}) booked ${input.eventKind || 'a meeting'} for ${new Date(input.startTime).toLocaleString('en-US')}.`,
    contactId,
    companyId,
    dealId,
    ownerId,
    now
  )

  // Mark Calendly connector sync_count incremented
  db.prepare(
    `UPDATE integrations SET status = 'connected', sync_count = sync_count + 1, last_synced_at = ?, updated_at = ? WHERE slug = 'calendly'`
  ).run(now, now)

  // Smart Sequence Stop: automatically pause any active sequence since the lead booked a meeting
  autoStopContactSequences(db, contactId, 'they booked a Calendly meeting')

  dispatchOutboundWebhooks(
    db,
    'meeting.scheduled',
    {
      meetingId,
      title: input.eventTitle,
      inviteeEmail: input.inviteeEmail,
      startTime: input.startTime,
    },
    `Calendly meeting booked: ${input.inviteeName} — ${input.eventTitle}`
  )

  const meeting = db
    .prepare(
      `SELECT m.*, (c.first_name || ' ' || c.last_name) as contact_name,
              c.lifecycle_stage as contact_lifecycle, c.lead_status as contact_lead_status,
              co.name as company_name, d.title as deal_title, o.name as owner_name, o.avatar_color as owner_color
       FROM meetings m
       LEFT JOIN contacts c ON c.id = m.contact_id
       LEFT JOIN companies co ON co.id = m.company_id
       LEFT JOIN deals d ON d.id = m.deal_id
       LEFT JOIN owners o ON o.id = m.owner_id
       WHERE m.id = ?`
    )
    .get(meetingId) as unknown as Meeting

  return { meeting, contactId, contactCreated, dealId }
}

export function createLeadGenRouter(db: DatabaseSync): express.Router {
  const router = express.Router()
  const webhookLimiter = createRateLimiter({ windowMs: 60_000, max: 60 })

  // ==================== MEETINGS (CALENDLY & SCHEDULED CALLS) ====================
  router.get('/meetings', (req, res) => {
    const status = String(req.query.status ?? 'all').trim()
    const search = String(req.query.search ?? '').trim()
    const clauses: string[] = []
    const params: string[] = []

    if (status === 'upcoming') {
      clauses.push(`m.status = 'scheduled'`)
    } else if (status === 'missed') {
      clauses.push(`m.status IN ('no_show', 'canceled')`)
    } else if (status && status !== 'all') {
      clauses.push('m.status = ?')
      params.push(status)
    }

    if (search) {
      clauses.push(
        '(m.title LIKE ? OR m.invitee_name LIKE ? OR m.invitee_email LIKE ? OR co.name LIKE ?)'
      )
      const like = `%${search}%`
      params.push(like, like, like, like)
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
    const rows = db
      .prepare(
        `SELECT m.*,
                (c.first_name || ' ' || c.last_name) as contact_name,
                c.lifecycle_stage as contact_lifecycle,
                c.lead_status as contact_lead_status,
                co.name as company_name,
                d.title as deal_title,
                o.name as owner_name,
                o.avatar_color as owner_color
         FROM meetings m
         LEFT JOIN contacts c ON c.id = m.contact_id
         LEFT JOIN companies co ON co.id = m.company_id
         LEFT JOIN deals d ON d.id = m.deal_id
         LEFT JOIN owners o ON o.id = m.owner_id
         ${where}
         ORDER BY CASE WHEN m.status = 'scheduled' THEN 0 ELSE 1 END, m.start_time ASC`
      )
      .all(...params) as unknown as Meeting[]

    res.json(rows)
  })

  router.post('/meetings', (req: AuthedRequest, res) => {
    const {
      title,
      event_type = 'Discovery Call (30m)',
      start_time,
      end_time,
      timezone = 'America/Los_Angeles',
      meeting_url = '',
      invitee_name = '',
      invitee_email = '',
      company_name = '',
      notes = '',
      contact_id = null,
      company_id = null,
      deal_id = null,
      owner_id = 1,
    } = req.body ?? {}

    if (!title?.trim() || !start_time) {
      res.status(400).json({ error: 'Meeting title and start_time are required' })
      return
    }

    const now = new Date().toISOString()
    const computedEnd =
      end_time || new Date(new Date(start_time).getTime() + 30 * 60 * 1000).toISOString()

    let resolvedContactId = contact_id ? Number(contact_id) : null
    let resolvedCompanyId = company_id ? Number(company_id) : null

    if (!resolvedContactId && invitee_email?.trim()) {
      const upserted = upsertCompanyAndContact(db, {
        email: invitee_email,
        fullName: invitee_name,
        companyName: company_name,
        source: 'Manual Meeting',
        targetLifecycle: 'sql',
        targetLeadStatus: 'connected',
        ownerId: Number(owner_id) || 1,
      })
      resolvedContactId = upserted.contactId
      resolvedCompanyId = resolvedCompanyId ?? upserted.companyId
    }

    const result = db
      .prepare(
        `INSERT INTO meetings
          (title, event_type, status, start_time, end_time, timezone, meeting_url, source, invitee_name, invitee_email, notes, contact_id, company_id, deal_id, owner_id, created_at, updated_at)
         VALUES (?, ?, 'scheduled', ?, ?, ?, ?, 'manual', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        String(title).trim(),
        String(event_type).trim(),
        start_time,
        computedEnd,
        timezone,
        String(meeting_url).trim(),
        String(invitee_name).trim(),
        String(invitee_email).trim().toLowerCase(),
        String(notes).trim(),
        resolvedContactId,
        resolvedCompanyId,
        deal_id ? Number(deal_id) : null,
        Number(owner_id) || 1,
        now,
        now
      )

    const id = Number(result.lastInsertRowid)
    db.prepare(
      `INSERT INTO activities (type, subject, body, contact_id, company_id, deal_id, owner_id, created_at)
       VALUES ('meeting', ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `Meeting Scheduled: ${String(title).trim()}`,
      notes ? String(notes).trim() : `Scheduled for ${new Date(start_time).toLocaleString('en-US')}.`,
      resolvedContactId,
      resolvedCompanyId,
      deal_id ? Number(deal_id) : null,
      Number(owner_id) || 1,
      now
    )

    const created = db
      .prepare(
        `SELECT m.*, (c.first_name || ' ' || c.last_name) as contact_name,
                c.lifecycle_stage as contact_lifecycle, c.lead_status as contact_lead_status,
                co.name as company_name, d.title as deal_title, o.name as owner_name, o.avatar_color as owner_color
         FROM meetings m
         LEFT JOIN contacts c ON c.id = m.contact_id
         LEFT JOIN companies co ON co.id = m.company_id
         LEFT JOIN deals d ON d.id = m.deal_id
         LEFT JOIN owners o ON o.id = m.owner_id
         WHERE m.id = ?`
      )
      .get(id)
    res.status(201).json(created)
  })

  router.patch('/meetings/:id', (req: AuthedRequest, res) => {
    const id = Number(req.params.id)
    const existing = db.prepare('SELECT * FROM meetings WHERE id = ?').get(id) as unknown as
      | Meeting
      | undefined
    if (!existing) {
      res.status(404).json({ error: 'Meeting not found' })
      return
    }

    const b = req.body ?? {}
    const now = new Date().toISOString()
    const nextStatus = b.status ?? existing.status
    const nextNotes = b.notes !== undefined ? String(b.notes).trim() : existing.notes

    db.prepare(
      `UPDATE meetings
       SET title = ?, status = ?, start_time = ?, end_time = ?, meeting_url = ?, notes = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      b.title !== undefined ? String(b.title).trim() : existing.title,
      nextStatus,
      b.start_time ?? existing.start_time,
      b.end_time ?? existing.end_time,
      b.meeting_url !== undefined ? String(b.meeting_url).trim() : existing.meeting_url,
      nextNotes,
      now,
      id
    )

    if (nextStatus !== existing.status) {
      db.prepare(
        `INSERT INTO activities (type, subject, body, contact_id, company_id, deal_id, owner_id, created_at)
         VALUES ('meeting', ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        `Meeting marked ${String(nextStatus).replace('_', ' ')}: ${existing.title}`,
        nextNotes || `Status updated from ${existing.status} to ${nextStatus}.`,
        existing.contact_id,
        existing.company_id,
        existing.deal_id,
        req.auth?.user?.id ?? existing.owner_id ?? 1,
        now
      )

      // If meeting completed, ensure contact lifecycle is at least Opportunity/SQL
      if (nextStatus === 'completed' && existing.contact_id) {
        db.prepare(`UPDATE contacts SET lead_status = 'open_deal', updated_at = ? WHERE id = ?`).run(
          now,
          existing.contact_id
        )
      }
    }

    const updated = db
      .prepare(
        `SELECT m.*, (c.first_name || ' ' || c.last_name) as contact_name,
                c.lifecycle_stage as contact_lifecycle, c.lead_status as contact_lead_status,
                co.name as company_name, d.title as deal_title, o.name as owner_name, o.avatar_color as owner_color
         FROM meetings m
         LEFT JOIN contacts c ON c.id = m.contact_id
         LEFT JOIN companies co ON co.id = m.company_id
         LEFT JOIN deals d ON d.id = m.deal_id
         LEFT JOIN owners o ON o.id = m.owner_id
         WHERE m.id = ?`
      )
      .get(id)
    res.json(updated)
  })

  router.delete('/meetings/:id', (req, res) => {
    const id = Number(req.params.id)
    const info = db.prepare('DELETE FROM meetings WHERE id = ?').run(id)
    if (info.changes === 0) {
      res.status(404).json({ error: 'Meeting not found' })
      return
    }
    res.json({ deleted: true, id })
  })

  // ==================== REAL CALENDLY WEBHOOK + LIVE SYNC + SIMULATOR ====================
  router.post('/webhooks/calendly', webhookLimiter, (req: AuthedRequest, res) => {
    // Authorize via workspace X-Webhook-Token, Bearer API key, or Calendly signing key header
    const calConfig = getIntegrationConfig(db, 'calendly')
    const signingKey = calConfig.webhook_signing_key || calConfig.api_key || ''
    const calSigHeader = String(req.headers['calendly-webhook-signature'] ?? '')

    let authorized = isTokenAuthorized(req, db)
    if (!authorized && signingKey && calSigHeader) {
      // Calendly format: t=<timestamp>,v1=<hmac_sha256>
      const parts = Object.fromEntries(
        calSigHeader.split(',').map((p) => {
          const [k, v] = p.split('=')
          return [k?.trim(), v?.trim()]
        })
      )
      if (parts.t && parts.v1) {
        const expected = crypto
          .createHmac('sha256', signingKey)
          .update(`${parts.t}.${JSON.stringify(req.body ?? {})}`)
          .digest('hex')
        if (
          expected.length === parts.v1.length &&
          crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(parts.v1))
        ) {
          authorized = true
        }
      }
    }

    if (!authorized) {
      res.status(401).json({
        error: 'Unauthorized Calendly webhook. Pass X-Webhook-Token, Bearer API key, or valid Calendly-Webhook-Signature.',
      })
      return
    }

    const body = req.body ?? {}
    const eventName: 'invitee.created' | 'invitee.canceled' =
      body.event === 'invitee.canceled' ? 'invitee.canceled' : 'invitee.created'

    // Support both official Calendly v2 nested payload AND simplified flat JSON
    const payload = body.payload ?? body
    const scheduledEvent = payload.scheduled_event ?? {}
    const inviteeEmail = String(payload.email ?? body.email ?? '').trim()
    const inviteeName = String(payload.name ?? body.name ?? '').trim()

    if (!inviteeEmail) {
      res.status(400).json({ error: 'Invitee email is required in Calendly payload' })
      return
    }

    // Extract optional company name from Calendly questions_and_answers
    let companyName = String(payload.company ?? body.company ?? '').trim()
    let notes = String(payload.notes ?? body.notes ?? '').trim()
    if (Array.isArray(payload.questions_and_answers)) {
      const qaLines: string[] = []
      for (const qa of payload.questions_and_answers as Array<{
        question?: string
        answer?: string
      }>) {
        if (qa.question && qa.answer) {
          qaLines.push(`${qa.question}: ${qa.answer}`)
          if (!companyName && /company|organization|business/i.test(qa.question)) {
            companyName = String(qa.answer).trim()
          }
        }
      }
      if (!notes && qaLines.length > 0) notes = qaLines.join('\n')
    }

    const startTime =
      scheduledEvent.start_time ||
      payload.start_time ||
      new Date(Date.now() + 24 * 3600 * 1000).toISOString()
    const endTime =
      scheduledEvent.end_time ||
      payload.end_time ||
      new Date(new Date(startTime).getTime() + 30 * 60 * 1000).toISOString()

    const eventTitle =
      scheduledEvent.name ||
      payload.event_title ||
      `${companyName || inviteeName || inviteeEmail} — Calendly Discovery Call`
    const meetingUrl =
      scheduledEvent.location?.join_url ||
      payload.meeting_url ||
      ''
    const externalId = String(payload.uri ?? scheduledEvent.uri ?? body.external_id ?? '')

    const ingested = ingestCalendlyEvent(db, {
      eventType: eventName,
      inviteeName: inviteeName || inviteeEmail.split('@')[0],
      inviteeEmail,
      companyName,
      eventTitle,
      eventKind: scheduledEvent.name || 'Calendly Discovery (30m)',
      startTime,
      endTime,
      timezone: String(payload.timezone ?? 'America/Los_Angeles'),
      meetingUrl,
      externalId,
      notes,
    })

    logAudit(db, {
      actorName: 'Calendly Webhook',
      action: `calendly.${eventName}`,
      resourceType: 'meeting',
      resourceId: ingested.meeting.id,
      details: `${eventName} for ${inviteeEmail} -> Contact #${ingested.contactId}`,
      ipAddress: req.ip || '',
    })

    res.status(eventName === 'invitee.created' ? 201 : 200).json(ingested)
  })

  router.post('/calendly/simulate-booking', (req: AuthedRequest, res) => {
    const b = req.body ?? {}
    const inviteeName = String(b.name ?? 'Liam Mercer').trim() || 'Liam Mercer'
    const inviteeEmail =
      String(b.email ?? '').trim() ||
      `liam.mercer+${Math.floor(Date.now() / 1000) % 10000}@vanguardai.io`
    const companyName = String(b.company ?? 'Vanguard AI Systems').trim()
    const eventKind = String(b.event_type ?? 'Lead Generation Discovery (30m)').trim()
    const startTime =
      b.start_time || new Date(Date.now() + 26 * 3600 * 1000).toISOString()
    const endTime = new Date(new Date(startTime).getTime() + 30 * 60 * 1000).toISOString()

    const ingested = ingestCalendlyEvent(db, {
      eventType: 'invitee.created',
      inviteeName,
      inviteeEmail,
      companyName,
      eventTitle: `${companyName || inviteeName} — ${eventKind}`,
      eventKind,
      startTime,
      endTime,
      meetingUrl: 'https://meet.google.com/cal-sync-live',
      externalId: `cal_sim_${Date.now()}`,
      notes:
        String(b.notes ?? '').trim() ||
        'Booked via Calendly lead-gen page. Looking to automate outbound prospecting and meeting follow-ups.',
      ownerId: req.auth?.user?.id ?? 1,
    })

    logAudit(db, {
      actorId: req.auth?.user?.id ?? 1,
      actorName: req.auth?.user?.name ?? 'Admin',
      action: 'calendly.booking_ingested',
      resourceType: 'meeting',
      resourceId: ingested.meeting.id,
      details: `Populated meeting, contact (${inviteeEmail}), company, and deal from Calendly`,
      ipAddress: req.ip || '',
    })

    res.status(201).json(ingested)
  })

  router.post('/calendly/sync', async (req: AuthedRequest, res) => {
    const cfg = getIntegrationConfig(db, 'calendly')
    const token = cfg.api_key || cfg.personal_access_token || String(req.body?.api_key ?? '').trim()
    if (!token) {
      res.status(400).json({
        error:
          'No Calendly Personal Access Token saved yet. Add your Calendly API token in Calendly Setup (or use the Calendly Webhook URL).',
      })
      return
    }

    try {
      const meRes = await fetch('https://api.calendly.com/users/me', {
        headers: { Authorization: `Bearer ${token}` },
      })
      if (!meRes.ok) {
        res.status(400).json({ error: `Calendly API rejected token (HTTP ${meRes.status})` })
        return
      }
      const meJson = (await meRes.json()) as { resource?: { uri?: string } }
      const userUri = meJson.resource?.uri
      if (!userUri) {
        res.status(400).json({ error: 'Unable to read Calendly user URI' })
        return
      }

      const eventsRes = await fetch(
        `https://api.calendly.com/scheduled_events?user=${encodeURIComponent(userUri)}&status=active&count=20`,
        { headers: { Authorization: `Bearer ${token}` } }
      )
      const eventsJson = (await eventsRes.json()) as {
        collection?: Array<{
          uri: string
          name: string
          start_time: string
          end_time: string
          location?: { join_url?: string }
        }>
      }

      let synced = 0
      for (const ev of eventsJson.collection ?? []) {
        const invRes = await fetch(`${ev.uri}/invitees`, {
          headers: { Authorization: `Bearer ${token}` },
        })
        const invJson = (await invRes.json()) as {
          collection?: Array<{ uri: string; name: string; email: string; timezone?: string }>
        }
        for (const inv of invJson.collection ?? []) {
          ingestCalendlyEvent(db, {
            eventType: 'invitee.created',
            inviteeName: inv.name,
            inviteeEmail: inv.email,
            eventTitle: ev.name,
            eventKind: ev.name,
            startTime: ev.start_time,
            endTime: ev.end_time,
            timezone: inv.timezone,
            meetingUrl: ev.location?.join_url || '',
            externalId: inv.uri,
            ownerId: req.auth?.user?.id ?? 1,
          })
          synced++
        }
      }

      res.json({ synced, message: `Synced ${synced} live Calendly bookings into PulseCRM` })
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to reach Calendly API',
      })
    }
  })

  // ==================== MAIL INBOX, COMPOSE & INBOUND MAIL SYNC ====================
  router.get('/emails', (req, res) => {
    const folder = String(req.query.folder ?? 'all').trim()
    const search = String(req.query.search ?? '').trim()
    const contactId = req.query.contactId ? Number(req.query.contactId) : null

    const clauses: string[] = []
    const params: Array<string | number> = []

    if (folder === 'inbox' || folder === 'sent') {
      clauses.push('e.folder = ?')
      params.push(folder)
    } else if (folder === 'unread') {
      clauses.push(`e.folder = 'inbox' AND e.is_read = 0`)
    }
    if (contactId) {
      clauses.push('e.contact_id = ?')
      params.push(contactId)
    }
    if (search) {
      clauses.push(
        '(e.subject LIKE ? OR e.body LIKE ? OR e.from_email LIKE ? OR e.to_email LIKE ? OR e.from_name LIKE ? OR co.name LIKE ?)'
      )
      const like = `%${search}%`
      params.push(like, like, like, like, like, like)
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
    const rows = db
      .prepare(
        `SELECT e.*,
                (c.first_name || ' ' || c.last_name) as contact_name,
                c.lifecycle_stage as contact_lifecycle,
                c.lead_status as contact_lead_status,
                co.name as company_name,
                d.title as deal_title,
                o.name as owner_name
         FROM emails e
         LEFT JOIN contacts c ON c.id = e.contact_id
         LEFT JOIN companies co ON co.id = e.company_id
         LEFT JOIN deals d ON d.id = e.deal_id
         LEFT JOIN owners o ON o.id = e.owner_id
         ${where}
         ORDER BY e.sent_at DESC`
      )
      .all(...params) as unknown as EmailMessage[]

    res.json(rows)
  })

  router.post('/emails/send', async (req: AuthedRequest, res) => {
    const {
      to_email,
      to_name = '',
      subject,
      body = '',
      contact_id = null,
      company_id = null,
      deal_id = null,
      thread_id = '',
      owner_id = 1,
    } = req.body ?? {}

    if (!to_email?.trim() || !subject?.trim()) {
      res.status(400).json({ error: 'Recipient to_email and subject are required' })
      return
    }

    const now = new Date().toISOString()
    const senderOwnerId = req.auth?.user?.id ?? (Number(owner_id) || 1)
    const owner = db
      .prepare('SELECT id, name, email FROM owners WHERE id = ?')
      .get(senderOwnerId) as unknown as Owner | undefined

    const fromEmail = owner?.email ?? 'rubbas@pulsecrm.io'
    const fromName = owner?.name ?? 'PulseCRM Team'

    let resolvedContactId = contact_id ? Number(contact_id) : null
    let resolvedCompanyId = company_id ? Number(company_id) : null
    if (!resolvedContactId) {
      const upserted = upsertCompanyAndContact(db, {
        email: to_email,
        fullName: to_name,
        source: 'Outbound Email',
        targetLifecycle: 'lead',
        targetLeadStatus: 'in_progress',
        ownerId: senderOwnerId,
      })
      resolvedContactId = upserted.contactId
      resolvedCompanyId = resolvedCompanyId ?? upserted.companyId
    }

    // Optional live delivery if user saved a Resend API key in Gmail/Mail connector
    let deliveryNote = 'sent'
    const mailCfg = getIntegrationConfig(db, 'gmail')
    if (mailCfg.resend_api_key && mailCfg.resend_api_key.startsWith('re_')) {
      try {
        const resendRes = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${mailCfg.resend_api_key}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: `${fromName} <${fromEmail}>`,
            to: [String(to_email).trim().toLowerCase()],
            subject: String(subject).trim(),
            text: String(body),
          }),
        })
        if (resendRes.ok) deliveryNote = 'delivered'
      } catch {
        // Fall back to CRM logged send
      }
    }

    const snippet = String(body).replace(/\s+/g, ' ').trim().slice(0, 140)
    const resolvedThread = thread_id || `thr_${Date.now()}`

    const insertRes = db
      .prepare(
        `INSERT INTO emails
          (direction, folder, status, from_email, from_name, to_email, to_name, subject, body, snippet, thread_id, provider, is_read, contact_id, company_id, deal_id, owner_id, sent_at, created_at)
         VALUES ('outbound', 'sent', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'gmail', 1, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        deliveryNote,
        fromEmail,
        fromName,
        String(to_email).trim().toLowerCase(),
        String(to_name).trim() || String(to_email).split('@')[0],
        String(subject).trim(),
        String(body).trim(),
        snippet,
        resolvedThread,
        resolvedContactId,
        resolvedCompanyId,
        deal_id ? Number(deal_id) : null,
        senderOwnerId,
        now,
        now
      )

    const emailId = Number(insertRes.lastInsertRowid)
    db.prepare(
      `INSERT INTO activities (type, subject, body, contact_id, company_id, deal_id, owner_id, created_at)
       VALUES ('email', ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `Email Sent: ${String(subject).trim()}`,
      snippet || `Sent email to ${to_email}`,
      resolvedContactId,
      resolvedCompanyId,
      deal_id ? Number(deal_id) : null,
      senderOwnerId,
      now
    )

    const created = db
      .prepare(
        `SELECT e.*, (c.first_name || ' ' || c.last_name) as contact_name,
                c.lifecycle_stage as contact_lifecycle, c.lead_status as contact_lead_status,
                co.name as company_name, d.title as deal_title, o.name as owner_name
         FROM emails e
         LEFT JOIN contacts c ON c.id = e.contact_id
         LEFT JOIN companies co ON co.id = e.company_id
         LEFT JOIN deals d ON d.id = e.deal_id
         LEFT JOIN owners o ON o.id = e.owner_id
         WHERE e.id = ?`
      )
      .get(emailId)
    res.status(201).json(created)
  })

  router.patch('/emails/:id', (req, res) => {
    const id = Number(req.params.id)
    const existing = db.prepare('SELECT * FROM emails WHERE id = ?').get(id) as unknown as
      | EmailMessage
      | undefined
    if (!existing) {
      res.status(404).json({ error: 'Email not found' })
      return
    }
    const nextRead =
      req.body?.is_read !== undefined ? (req.body.is_read ? 1 : 0) : existing.is_read
    db.prepare('UPDATE emails SET is_read = ? WHERE id = ?').run(nextRead, id)
    res.json({ id, is_read: nextRead })
  })

  router.delete('/emails/:id', (req, res) => {
    const id = Number(req.params.id)
    const info = db.prepare('DELETE FROM emails WHERE id = ?').run(id)
    if (info.changes === 0) {
      res.status(404).json({ error: 'Email not found' })
      return
    }
    res.json({ deleted: true, id })
  })

  // Real Inbound Mail Webhook (Gmail/Outlook via Zapier, Postmark, SendGrid Inbound Parse, Mailgun)
  router.post('/webhooks/mail/inbound', webhookLimiter, (req: AuthedRequest, res) => {
    if (!isTokenAuthorized(req, db)) {
      res.status(401).json({
        error: 'Invalid or missing X-Webhook-Token or Bearer API key for inbound mail sync',
      })
      return
    }

    const b = req.body ?? {}
    const fromEmail = String(b.from_email ?? b.from ?? b.sender ?? '').trim()
    const fromName = String(b.from_name ?? '').trim()
    const toEmail = String(b.to_email ?? b.to ?? 'rubbas@pulsecrm.io').trim()
    const subject = String(b.subject ?? '(No Subject)').trim()
    const bodyText = String(b.body ?? b.text ?? b.TextBody ?? '').trim()
    const provider = String(b.provider ?? 'gmail').trim()

    if (!fromEmail) {
      res.status(400).json({ error: 'from_email is required' })
      return
    }

    const now = new Date().toISOString()
    const upserted = upsertCompanyAndContact(db, {
      email: fromEmail,
      fullName: fromName,
      companyName: b.company,
      source: 'Inbound Email',
      targetLifecycle: 'mql',
      targetLeadStatus: 'connected',
      ownerId: 1,
    })

    const snippet = bodyText.replace(/\s+/g, ' ').slice(0, 140)
    const emailRes = db
      .prepare(
        `INSERT INTO emails
          (direction, folder, status, from_email, from_name, to_email, to_name, subject, body, snippet, thread_id, provider, is_read, contact_id, company_id, owner_id, sent_at, created_at)
         VALUES ('inbound', 'inbox', 'received', ?, ?, ?, 'Rubbas Yar Khan', ?, ?, ?, ?, ?, 0, ?, ?, 1, ?, ?)`
      )
      .run(
        fromEmail.toLowerCase(),
        fromName || fromEmail.split('@')[0],
        toEmail.toLowerCase(),
        subject,
        bodyText,
        snippet,
        String(b.thread_id ?? `thr_${Date.now()}`),
        provider,
        upserted.contactId,
        upserted.companyId,
        now,
        now
      )

    const emailId = Number(emailRes.lastInsertRowid)
    db.prepare(
      `INSERT INTO activities (type, subject, body, contact_id, company_id, owner_id, created_at)
       VALUES ('email', ?, ?, ?, ?, 1, ?)`
    ).run(
      `Inbound Email: ${subject}`,
      snippet || `Received email from ${fromEmail}`,
      upserted.contactId,
      upserted.companyId,
      now
    )

    db.prepare(
      `UPDATE integrations SET sync_count = sync_count + 1, last_synced_at = ?, updated_at = ? WHERE slug = 'gmail'`
    ).run(now, now)

    autoStopContactSequences(db, upserted.contactId, 'they replied via email')

    logAudit(db, {
      actorName: `Mail Sync (${provider})`,
      action: 'mail.inbound_synced',
      resourceType: 'email',
      resourceId: emailId,
      details: `Synced inbound email from ${fromEmail} -> Contact #${upserted.contactId}`,
      ipAddress: req.ip || '',
    })

    const created = db
      .prepare(
        `SELECT e.*, (c.first_name || ' ' || c.last_name) as contact_name,
                c.lifecycle_stage as contact_lifecycle, c.lead_status as contact_lead_status,
                co.name as company_name, o.name as owner_name
         FROM emails e
         LEFT JOIN contacts c ON c.id = e.contact_id
         LEFT JOIN companies co ON co.id = e.company_id
         LEFT JOIN owners o ON o.id = e.owner_id
         WHERE e.id = ?`
      )
      .get(emailId)
    res.status(201).json({ email: created, contactCreated: upserted.contactCreated })
  })

  router.post('/emails/simulate-inbound', (req: AuthedRequest, res) => {
    const b = req.body ?? {}
    const fromEmail =
      String(b.from_email ?? '').trim() ||
      `maya.kessler+${Math.floor(Date.now() / 1000) % 10000}@orbitalcloud.io`
    const fromName = String(b.from_name ?? 'Maya Kessler').trim()
    const company = String(b.company ?? 'Orbital Cloud Labs').trim()
    const subject =
      String(b.subject ?? '').trim() || 'Interested in Enterprise Lead-Gen CRM Demo'
    const body =
      String(b.body ?? '').trim() ||
      'Hi team,\n\nWe saw PulseCRM and want to connect our Calendly links and Gmail inbox for our 12-person outbound sales team. Can we book a quick call this week?\n\nBest,\nMaya Kessler\nHead of Growth, Orbital Cloud Labs'

    const now = new Date().toISOString()
    const upserted = upsertCompanyAndContact(db, {
      email: fromEmail,
      fullName: fromName,
      companyName: company,
      source: 'Inbound Email',
      targetLifecycle: 'mql',
      targetLeadStatus: 'connected',
      ownerId: req.auth?.user?.id ?? 1,
    })

    const snippet = body.replace(/\s+/g, ' ').slice(0, 140)
    const emailRes = db
      .prepare(
        `INSERT INTO emails
          (direction, folder, status, from_email, from_name, to_email, to_name, subject, body, snippet, thread_id, provider, is_read, contact_id, company_id, owner_id, sent_at, created_at)
         VALUES ('inbound', 'inbox', 'received', ?, ?, 'rubbas@pulsecrm.io', 'Rubbas Yar Khan', ?, ?, ?, ?, 'gmail', 0, ?, ?, ?, ?, ?)`
      )
      .run(
        fromEmail.toLowerCase(),
        fromName,
        subject,
        body,
        snippet,
        `thr_sim_${Date.now()}`,
        upserted.contactId,
        upserted.companyId,
        req.auth?.user?.id ?? 1,
        now,
        now
      )

    const emailId = Number(emailRes.lastInsertRowid)
    db.prepare(
      `INSERT INTO activities (type, subject, body, contact_id, company_id, owner_id, created_at)
       VALUES ('email', ?, ?, ?, ?, ?, ?)`
    ).run(
      `Inbound Email: ${subject}`,
      snippet,
      upserted.contactId,
      upserted.companyId,
      req.auth?.user?.id ?? 1,
      now
    )

    const created = db
      .prepare(
        `SELECT e.*, (c.first_name || ' ' || c.last_name) as contact_name,
                c.lifecycle_stage as contact_lifecycle, c.lead_status as contact_lead_status,
                co.name as company_name, o.name as owner_name
         FROM emails e
         LEFT JOIN contacts c ON c.id = e.contact_id
         LEFT JOIN companies co ON co.id = e.company_id
         LEFT JOIN owners o ON o.id = e.owner_id
         WHERE e.id = ?`
      )
      .get(emailId)
    res.status(201).json({ email: created, contactCreated: upserted.contactCreated })
  })

  return router
}

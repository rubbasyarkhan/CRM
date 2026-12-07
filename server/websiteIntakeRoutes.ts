import express from 'express'
import type { DatabaseSync } from 'node:sqlite'
import {
  BOOKS_BEHIND_OPTIONS,
  CLIENT_TYPE_OPTIONS,
  CURRENT_SOFTWARE_OPTIONS,
  FORM_SOURCES,
  PRIMARY_SERVICE_OPTIONS,
} from '../shared/leadTrackingConstants.ts'
import type {
  Contact,
  ContactAttribution,
  FormSource,
  WebsiteFormSubmissionResponse,
} from '../shared/types.ts'
import { dispatchOutboundWebhooks } from './integrationsRoutes.ts'
import { classifyLeadAttribution } from './leadAttribution.ts'
import { type AuthedRequest, createRateLimiter, logAudit } from './security.ts'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
const PHONE_CHARS_RE = /^[0-9+().\-\s]{7,30}$/

const FREE_EMAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'icloud.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
])

const LANDING_PAGE_ALLOWED_KEYS = new Set([
  'form_source',
  'first_name',
  'email',
  'business_name',
  'books_behind',
  'phone',
  'consent',
  'attribution',
  'honeypot',
])

const CONTACT_PAGE_ALLOWED_KEYS = new Set([
  'form_source',
  'client_type',
  'full_name',
  'email',
  'work_email',
  'business_name',
  'phone',
  'current_software',
  'primary_service',
  'help_message',
  'consent',
  'attribution',
  'honeypot',
])

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val)
}

function asTrimmedString(val: unknown, field: string, maxLength: number): string {
  if (val === undefined || val === null) return ''
  if (typeof val !== 'string') {
    throw new Error(`Field "${field}" must be a string`)
  }
  const trimmed = val.trim()
  if (trimmed.length > maxLength) {
    throw new Error(`Field "${field}" exceeds maximum length of ${maxLength}`)
  }
  return trimmed
}

export function createWebsiteIntakeRouter(db: DatabaseSync): express.Router {
  const router = express.Router()
  const intakeLimiter = createRateLimiter({ windowMs: 60_000, max: 60 })

  router.post('/intake/website-form', intakeLimiter, (req: AuthedRequest, res) => {
    const body = req.body
    if (!isPlainObject(body)) {
      res.status(400).json({ error: 'Invalid request body; expected JSON object' })
      return
    }

    if ('title' in body) {
      res.status(400).json({ error: 'Unsupported field: title' })
      return
    }

    // Ignore honeypot bot submissions cleanly before creating any records
    if (body.honeypot !== undefined && body.honeypot !== null) {
      if (typeof body.honeypot !== 'string') {
        res.status(400).json({ error: 'Field "honeypot" must be a string' })
        return
      }
      if (body.honeypot.trim().length > 0) {
        const ignoredResp: WebsiteFormSubmissionResponse = {
          submitted: false,
          accepted: true,
          ignored: true,
        }
        res.status(200).json(ignoredResp)
        return
      }
    }

    const formSourceRaw = body.form_source
    if (
      typeof formSourceRaw !== 'string' ||
      !(FORM_SOURCES as readonly string[]).includes(formSourceRaw)
    ) {
      res.status(400).json({
        error: 'form_source must be either "landing_page" or "contact_page"',
      })
      return
    }
    const formSource = formSourceRaw as FormSource

    const allowedKeys =
      formSource === 'landing_page' ? LANDING_PAGE_ALLOWED_KEYS : CONTACT_PAGE_ALLOWED_KEYS
    for (const key of Object.keys(body)) {
      if (!allowedKeys.has(key)) {
        res.status(400).json({ error: `Unexpected field "${key}" for ${formSource}` })
        return
      }
    }

    if (body.consent !== true) {
      res.status(400).json({ error: 'Explicit consent (consent: true) is required' })
      return
    }

    let firstName = ''
    let lastName = ''
    let normalizedEmail = ''
    let phone = ''
    let businessName = ''
    let booksBehind: string | null = null
    let clientType: string | null = null
    let currentSoftware: string | null = null
    let primaryService: string | null = null
    let helpMessage: string | null = null

    try {
      const rawEmail =
        formSource === 'contact_page'
          ? body.work_email !== undefined
            ? asTrimmedString(body.work_email, 'work_email', 254)
            : asTrimmedString(body.email, 'email', 254)
          : asTrimmedString(body.email, 'email', 254)

      normalizedEmail = rawEmail.toLowerCase()
      if (!normalizedEmail || !EMAIL_RE.test(normalizedEmail)) {
        res.status(400).json({ error: 'A valid email address is required' })
        return
      }

      phone = asTrimmedString(body.phone, 'phone', 30)
      const digitsOnly = phone.replace(/\D/g, '')
      if (!phone || !PHONE_CHARS_RE.test(phone) || digitsOnly.length < 7) {
        res.status(400).json({ error: 'A valid phone number (at least 7 digits) is required' })
        return
      }

      businessName = asTrimmedString(body.business_name, 'business_name', 160)

      if (formSource === 'landing_page') {
        firstName = asTrimmedString(body.first_name, 'first_name', 100)
        if (!firstName) {
          res.status(400).json({ error: 'first_name is required' })
          return
        }

        const rawBooksBehind = asTrimmedString(body.books_behind, 'books_behind', 10)
        if (!(BOOKS_BEHIND_OPTIONS as readonly string[]).includes(rawBooksBehind)) {
          res.status(400).json({
            error: 'books_behind is required and must be "Yes" or "No"',
          })
          return
        }
        booksBehind = rawBooksBehind
      } else {
        const rawClientType = asTrimmedString(body.client_type, 'client_type', 40)
        if (!(CLIENT_TYPE_OPTIONS as readonly string[]).includes(rawClientType)) {
          res.status(400).json({
            error: 'client_type is required and must be "Business Owner" or "Accounting Firm"',
          })
          return
        }
        clientType = rawClientType

        const fullName = asTrimmedString(body.full_name, 'full_name', 160)
        if (!fullName) {
          res.status(400).json({ error: 'full_name is required' })
          return
        }
        const parts = fullName.split(/\s+/)
        firstName = parts[0] ?? ''
        lastName = parts.slice(1).join(' ')

        const rawSoftware = asTrimmedString(body.current_software, 'current_software', 60)
        if (rawSoftware) {
          if (!(CURRENT_SOFTWARE_OPTIONS as readonly string[]).includes(rawSoftware)) {
            res.status(400).json({
              error: `Invalid current_software option: "${rawSoftware}"`,
            })
            return
          }
          currentSoftware = rawSoftware
        }

        const rawService = asTrimmedString(body.primary_service, 'primary_service', 80)
        if (rawService) {
          if (!(PRIMARY_SERVICE_OPTIONS as readonly string[]).includes(rawService)) {
            res.status(400).json({
              error: `Invalid primary_service option: "${rawService}"`,
            })
            return
          }
          primaryService = rawService
        }

        const rawHelp = asTrimmedString(body.help_message, 'help_message', 2000)
        helpMessage = rawHelp || null
      }
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Invalid form field',
      })
      return
    }

    let classified
    try {
      classified = classifyLeadAttribution(formSource, (body.attribution as never) ?? {})
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Invalid attribution metadata',
      })
      return
    }

    const now = new Date().toISOString()
    const contactSourceLabel =
      formSource === 'landing_page' ? 'Website — Bookkeeping Offer' : 'Website — Contact Us'

    let contactId = 0
    let created = false
    let attributionPreserved = false
    let companyId: number | null = null

    db.exec('BEGIN IMMEDIATE;')
    try {
      if (businessName) {
        const existingCo = db
          .prepare('SELECT id FROM companies WHERE LOWER(name) = LOWER(?)')
          .get(businessName) as { id: number } | undefined
        if (existingCo) {
          companyId = existingCo.id
        } else {
          const emailDomain = normalizedEmail.split('@')[1] ?? ''
          const companyDomain = FREE_EMAIL_DOMAINS.has(emailDomain) ? '' : emailDomain
          const industry =
            clientType === 'Accounting Firm'
              ? 'Accounting & Tax Advisory'
              : 'Accounting & Finance'
          const coRes = db
            .prepare(
              `INSERT INTO companies (name, domain, industry, lifecycle_stage, owner_id, created_at, updated_at)
               VALUES (?, ?, ?, 'lead', 1, ?, ?)`
            )
            .run(businessName, companyDomain, industry, now, now)
          companyId = Number(coRes.lastInsertRowid)
        }
      }

      const existingContact = db
        .prepare('SELECT id FROM contacts WHERE LOWER(email) = ?')
        .get(normalizedEmail) as { id: number } | undefined

      if (existingContact) {
        contactId = existingContact.id
        db.prepare(
          `UPDATE contacts
           SET first_name = COALESCE(NULLIF(first_name, ''), ?),
               last_name = COALESCE(NULLIF(last_name, ''), ?),
               phone = COALESCE(NULLIF(?, ''), phone),
               company_id = COALESCE(?, company_id),
               client_type = COALESCE(?, client_type),
               books_behind = COALESCE(?, books_behind),
               current_software = COALESCE(?, current_software),
               primary_service = COALESCE(?, primary_service),
               help_message = COALESCE(?, help_message),
               consent = 1,
               consent_at = COALESCE(consent_at, ?),
               updated_at = ?
           WHERE id = ?`
        ).run(
          firstName,
          lastName,
          phone,
          companyId,
          clientType,
          booksBehind,
          currentSoftware,
          primaryService,
          helpMessage,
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
             VALUES (?, ?, ?, ?, '', 'lead', 'new', ?, ?, 1, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
          )
          .run(
            firstName,
            lastName,
            normalizedEmail,
            phone,
            contactSourceLabel,
            companyId,
            clientType,
            booksBehind,
            currentSoftware,
            primaryService,
            helpMessage,
            now,
            now,
            now
          )
        contactId = Number(ctRes.lastInsertRowid)
        created = true
      }

      // Preserve first-touch attribution: insert only if contact has no attribution yet
      const existingAttr = db
        .prepare('SELECT id FROM contact_attributions WHERE contact_id = ?')
        .get(contactId) as { id: number } | undefined

      if (existingAttr) {
        attributionPreserved = true
      } else {
        db.prepare(
          `INSERT INTO contact_attributions
            (contact_id, form_source, lead_type, traffic_source, utm_source, utm_medium, utm_campaign,
             utm_content, utm_term, gclid, fbclid, landing_url, referrer, first_touched_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          contactId,
          classified.form_source,
          classified.lead_type,
          classified.traffic_source,
          classified.utm_source,
          classified.utm_medium,
          classified.utm_campaign,
          classified.utm_content,
          classified.utm_term,
          classified.gclid,
          classified.fbclid,
          classified.landing_url,
          classified.referrer,
          classified.first_touched_at ?? now,
          now,
          now
        )
      }

      const detailParts: string[] = [
        `Form: ${formSource}`,
        `Classification: ${classified.lead_type} / ${classified.traffic_source}`,
      ]
      if (booksBehind) detailParts.push(`Books behind: ${booksBehind}`)
      if (clientType) detailParts.push(`I am a: ${clientType}`)
      if (currentSoftware) detailParts.push(`Current software: ${currentSoftware}`)
      if (primaryService) detailParts.push(`Primary service: ${primaryService}`)
      if (helpMessage) detailParts.push(`Notes: ${helpMessage}`)

      db.prepare(
        `INSERT INTO activities (type, subject, body, contact_id, company_id, owner_id, created_at)
         VALUES ('note', ?, ?, ?, ?, 1, ?)`
      ).run(
        `Website Form Submitted: ${formSource === 'landing_page' ? 'Bookkeeping Offer' : 'Contact Us'}`,
        detailParts.join(' · '),
        contactId,
        companyId,
        now
      )

      db.exec('COMMIT;')
    } catch (err) {
      try {
        db.exec('ROLLBACK;')
      } catch {
        // ignore rollback failure
      }
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to save website form submission',
      })
      return
    }

    const contact = db
      .prepare(
        `SELECT c.*,
                co.name as company_name,
                o.name as owner_name,
                o.avatar_color as owner_color,
                ca.lead_type as lead_type,
                ca.traffic_source as traffic_source,
                ca.form_source as form_source
         FROM contacts c
         LEFT JOIN companies co ON co.id = c.company_id
         LEFT JOIN owners o ON o.id = c.owner_id
         LEFT JOIN contact_attributions ca ON ca.contact_id = c.id
         WHERE c.id = ?`
      )
      .get(contactId) as unknown as Contact

    const attribution = db
      .prepare('SELECT * FROM contact_attributions WHERE contact_id = ?')
      .get(contactId) as unknown as ContactAttribution | undefined

    if (created) {
      dispatchOutboundWebhooks(
        db,
        'contact.created',
        {
          id: contactId,
          email: normalizedEmail,
          form_source: formSource,
          lead_type: attribution?.lead_type ?? classified.lead_type,
          traffic_source: attribution?.traffic_source ?? classified.traffic_source,
        },
        `Website lead (${formSource}): ${normalizedEmail}`
      )
    }

    logAudit(db, {
      actorName: `Website (${formSource})`,
      action: 'website_form.submitted',
      resourceType: 'contact',
      resourceId: contactId,
      details: `${created ? 'Created' : 'Matched'} ${normalizedEmail} (${attribution?.lead_type ?? classified.lead_type} / ${attribution?.traffic_source ?? classified.traffic_source})`,
      ipAddress: req.ip || '',
    })

    const response: WebsiteFormSubmissionResponse = {
      submitted: true,
      created,
      contactId,
      contact,
      attribution: attribution ?? null,
      attributionPreserved,
    }

    res.status(created ? 201 : 200).json(response)
  })

  return router
}

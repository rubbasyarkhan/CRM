import express from 'express'
import type { DatabaseSync } from 'node:sqlite'
import type {
  LeadForm,
  LeadFormField,
  LifecycleStage,
  Product,
  Quote,
  QuoteLineItem,
  Sequence,
  SequenceEnrollment,
  SequenceStep,
} from '../shared/types.ts'
import { dispatchOutboundWebhooks } from './integrationsRoutes.ts'
import { type AuthedRequest, createRateLimiter, logAudit } from './security.ts'

interface RawFormRow {
  id: number
  name: string
  slug: string
  headline: string
  description: string
  submit_label: string
  redirect_calendly_url: string
  target_lifecycle: LifecycleStage
  create_deal: number
  fields_json: string
  submission_count: number
  is_active: number
  created_at: string
}

interface RawSequenceRow {
  id: number
  name: string
  description: string
  target_persona: string
  steps_json: string
  is_active: number
  enrolled_count: number
  replied_count: number
  created_at: string
}

interface RawQuoteRow {
  id: number
  quote_number: string
  title: string
  status: Quote['status']
  contact_id: number | null
  contact_name: string | null
  contact_email: string | null
  company_id: number | null
  company_name: string | null
  deal_id: number | null
  deal_title: string | null
  items_json: string
  discount_pct: number
  subtotal: number
  total: number
  valid_until: string
  notes: string
  owner_id: number | null
  owner_name: string | null
  created_at: string
  updated_at: string
}

function hydrateForm(row: RawFormRow): LeadForm {
  let fields: LeadFormField[] = []
  try {
    fields = JSON.parse(row.fields_json || '[]') as LeadFormField[]
  } catch {
    fields = []
  }
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    headline: row.headline,
    description: row.description,
    submit_label: row.submit_label,
    redirect_calendly_url: row.redirect_calendly_url,
    target_lifecycle: row.target_lifecycle,
    create_deal: row.create_deal,
    fields,
    submission_count: row.submission_count,
    is_active: row.is_active,
    created_at: row.created_at,
  }
}

function hydrateQuote(row: RawQuoteRow): Quote {
  let items: QuoteLineItem[] = []
  try {
    items = JSON.parse(row.items_json || '[]') as QuoteLineItem[]
  } catch {
    items = []
  }
  return {
    id: row.id,
    quote_number: row.quote_number,
    title: row.title,
    status: row.status,
    contact_id: row.contact_id,
    contact_name: row.contact_name,
    contact_email: row.contact_email,
    company_id: row.company_id,
    company_name: row.company_name,
    deal_id: row.deal_id,
    deal_title: row.deal_title,
    items,
    discount_pct: row.discount_pct,
    subtotal: row.subtotal,
    total: row.total,
    valid_until: row.valid_until,
    notes: row.notes,
    owner_id: row.owner_id,
    owner_name: row.owner_name,
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

function slugify(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'lead-form'
  )
}

function renderTemplate(
  template: string,
  vars: { first_name: string; last_name: string; company: string }
): string {
  return template
    .replace(/\{\{\s*first_name\s*\}\}/gi, vars.first_name || 'there')
    .replace(/\{\{\s*last_name\s*\}\}/gi, vars.last_name || '')
    .replace(/\{\{\s*company\s*\}\}/gi, vars.company || 'your team')
}

export function autoStopContactSequences(
  db: DatabaseSync,
  contactId: number,
  reason: string
): number {
  const activeRows = db
    .prepare(
      `SELECT id, sequence_id FROM sequence_enrollments WHERE contact_id = ? AND status = 'active'`
    )
    .all(contactId) as Array<{ id: number; sequence_id: number }>

  if (activeRows.length === 0) return 0
  const now = new Date().toISOString()

  for (const row of activeRows) {
    db.prepare(
      `UPDATE sequence_enrollments SET status = 'replied_stopped', last_executed_at = ? WHERE id = ?`
    ).run(now, row.id)
    db.prepare(`UPDATE sequences SET replied_count = replied_count + 1 WHERE id = ?`).run(
      row.sequence_id
    )
    db.prepare(
      `INSERT INTO activities (type, subject, body, contact_id, owner_id, created_at)
       VALUES ('workflow', 'Sequence Auto-Stopped (Goal Reached)', ?, ?, 1, ?)`
    ).run(`Sequence paused automatically because ${reason}.`, contactId, now)
  }

  return activeRows.length
}

export function createGrowthRouter(db: DatabaseSync): express.Router {
  const router = express.Router()
  const formLimiter = createRateLimiter({ windowMs: 60_000, max: 50 })

  // ==================== EMBEDDABLE LEAD CAPTURE FORMS ====================
  router.get('/forms', (_req, res) => {
    const rows = db
      .prepare('SELECT * FROM lead_forms ORDER BY created_at DESC')
      .all() as unknown as RawFormRow[]
    res.json(rows.map(hydrateForm))
  })

  router.post('/forms', (req: AuthedRequest, res) => {
    const {
      name,
      headline,
      description = '',
      submit_label = 'Book My Demo',
      redirect_calendly_url = '',
      target_lifecycle = 'mql',
      create_deal = 1,
      fields,
    } = req.body ?? {}

    if (!name?.trim() || !headline?.trim()) {
      res.status(400).json({ error: 'Form name and headline are required' })
      return
    }

    const defaultFields: LeadFormField[] = [
      { key: 'first_name', label: 'First Name', required: true },
      { key: 'last_name', label: 'Last Name', required: false },
      { key: 'email', label: 'Work Email', required: true },
      { key: 'company', label: 'Company Name', required: true },
      { key: 'notes', label: 'How can we help?', required: false },
    ]
    const resolvedFields = Array.isArray(fields) && fields.length > 0 ? fields : defaultFields
    const uniqueSlug = `${slugify(String(name))}-${Math.floor(100 + Math.random() * 900)}`
    const now = new Date().toISOString()

    const result = db
      .prepare(
        `INSERT INTO lead_forms
          (name, slug, headline, description, submit_label, redirect_calendly_url, target_lifecycle, create_deal, fields_json, is_active, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
      )
      .run(
        String(name).trim(),
        uniqueSlug,
        String(headline).trim(),
        String(description).trim(),
        String(submit_label).trim() || 'Submit',
        String(redirect_calendly_url).trim(),
        target_lifecycle,
        create_deal ? 1 : 0,
        JSON.stringify(resolvedFields),
        now
      )

    const created = db
      .prepare('SELECT * FROM lead_forms WHERE id = ?')
      .get(Number(result.lastInsertRowid)) as unknown as RawFormRow

    logAudit(db, {
      actorId: req.auth?.user?.id ?? 1,
      actorName: req.auth?.user?.name ?? 'Admin',
      action: 'form.created',
      resourceType: 'lead_form',
      resourceId: created.id,
      details: `Created lead capture form "${created.name}" (${created.slug})`,
      ipAddress: req.ip || '',
    })

    res.status(201).json(hydrateForm(created))
  })

  router.delete('/forms/:id', (req, res) => {
    const id = Number(req.params.id)
    const info = db.prepare('DELETE FROM lead_forms WHERE id = ?').run(id)
    if (info.changes === 0) {
      res.status(404).json({ error: 'Lead form not found' })
      return
    }
    res.json({ deleted: true, id })
  })

  router.get('/forms/public/:slug', (req, res) => {
    const slug = String(req.params.slug)
    const row = db
      .prepare('SELECT * FROM lead_forms WHERE slug = ? AND is_active = 1')
      .get(slug) as unknown as RawFormRow | undefined
    if (!row) {
      res.status(404).json({ error: 'Active form not found' })
      return
    }
    res.json(hydrateForm(row))
  })

  router.post('/forms/public/:slug/submit', formLimiter, (req, res) => {
    const slug = String(req.params.slug)
    const formRow = db
      .prepare('SELECT * FROM lead_forms WHERE slug = ? AND is_active = 1')
      .get(slug) as unknown as RawFormRow | undefined
    if (!formRow) {
      res.status(404).json({ error: 'Active form not found' })
      return
    }

    const {
      first_name = '',
      last_name = '',
      email = '',
      company = '',
      phone = '',
      job_title = '',
      notes = '',
    } = req.body ?? {}

    const normalizedEmail = String(email).trim().toLowerCase()
    if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      res.status(400).json({ error: 'A valid work email is required' })
      return
    }

    const now = new Date().toISOString()
    const resolvedFirst = String(first_name).trim() || normalizedEmail.split('@')[0]
    const resolvedLast = String(last_name).trim() || 'Lead'
    const companyStr = String(company).trim()

    let companyId: number | null = null
    if (companyStr) {
      const existingCo = db
        .prepare('SELECT id FROM companies WHERE LOWER(name) = LOWER(?)')
        .get(companyStr) as { id: number } | undefined
      if (existingCo) {
        companyId = existingCo.id
      } else {
        const domain = normalizedEmail.split('@')[1] || ''
        const coRes = db
          .prepare(
            `INSERT INTO companies (name, domain, industry, lifecycle_stage, owner_id, created_at, updated_at)
             VALUES (?, ?, 'Technology', ?, 1, ?, ?)`
          )
          .run(companyStr, domain, formRow.target_lifecycle, now, now)
        companyId = Number(coRes.lastInsertRowid)
      }
    }

    const existingContact = db
      .prepare('SELECT id FROM contacts WHERE LOWER(email) = ?')
      .get(normalizedEmail) as { id: number } | undefined

    let contactId: number
    if (existingContact) {
      contactId = existingContact.id
      db.prepare(
        `UPDATE contacts
         SET lifecycle_stage = ?, company_id = COALESCE(?, company_id), phone = COALESCE(NULLIF(?, ''), phone),
             job_title = COALESCE(NULLIF(?, ''), job_title), updated_at = ?
         WHERE id = ?`
      ).run(
        formRow.target_lifecycle,
        companyId,
        String(phone).trim(),
        String(job_title).trim(),
        now,
        contactId
      )
    } else {
      const ctRes = db
        .prepare(
          `INSERT INTO contacts
            (first_name, last_name, email, phone, job_title, lifecycle_stage, lead_status, source, company_id, owner_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'new', ?, ?, 1, ?, ?)`
        )
        .run(
          resolvedFirst,
          resolvedLast,
          normalizedEmail,
          String(phone).trim(),
          String(job_title).trim(),
          formRow.target_lifecycle,
          `Form: ${formRow.name}`,
          companyId,
          now,
          now
        )
      contactId = Number(ctRes.lastInsertRowid)
    }

    let dealId: number | null = null
    if (formRow.create_deal) {
      const closeDate = new Date(Date.now() + 30 * 86400 * 1000).toISOString().slice(0, 10)
      const dealTitle = `${companyStr || `${resolvedFirst} ${resolvedLast}`} — ${formRow.name}`
      const dealRes = db
        .prepare(
          `INSERT INTO deals (title, amount, stage, priority, close_date, company_id, contact_id, owner_id, created_at, updated_at)
           VALUES (?, 24000, 'appointment_scheduled', 'high', ?, ?, ?, 1, ?, ?)`
        )
        .run(dealTitle, closeDate, companyId, contactId, now, now)
      dealId = Number(dealRes.lastInsertRowid)
    }

    db.prepare(`UPDATE lead_forms SET submission_count = submission_count + 1 WHERE id = ?`).run(
      formRow.id
    )

    db.prepare(
      `INSERT INTO activities (type, subject, body, contact_id, company_id, deal_id, owner_id, created_at)
       VALUES ('note', ?, ?, ?, ?, ?, 1, ?)`
    ).run(
      `Form Submitted: ${formRow.name}`,
      String(notes).trim() || `Captured ${resolvedFirst} ${resolvedLast} (${normalizedEmail}).`,
      contactId,
      companyId,
      dealId,
      now
    )

    dispatchOutboundWebhooks(
      db,
      'contact.created',
      { id: contactId, email: normalizedEmail, form: formRow.slug },
      `Form "${formRow.name}" submitted by ${normalizedEmail}`
    )

    res.status(201).json({
      submitted: true,
      contactId,
      dealId,
      redirectUrl: formRow.redirect_calendly_url || null,
    })
  })

  // ==================== OUTBOUND SALES SEQUENCES ====================
  router.get('/sequences', (_req, res) => {
    const seqRows = db
      .prepare('SELECT * FROM sequences ORDER BY created_at DESC')
      .all() as unknown as RawSequenceRow[]

    const getEnrollments = db.prepare(
      `SELECT se.*, (c.first_name || ' ' || c.last_name) as contact_name, c.email as contact_email, co.name as company_name
       FROM sequence_enrollments se
       JOIN contacts c ON c.id = se.contact_id
       LEFT JOIN companies co ON co.id = c.company_id
       WHERE se.sequence_id = ?
       ORDER BY se.enrolled_at DESC`
    )

    const hydrated: Sequence[] = seqRows.map((s) => {
      let steps: SequenceStep[] = []
      try {
        steps = JSON.parse(s.steps_json || '[]') as SequenceStep[]
      } catch {
        steps = []
      }
      return {
        id: s.id,
        name: s.name,
        description: s.description,
        target_persona: s.target_persona,
        steps,
        is_active: s.is_active,
        enrolled_count: s.enrolled_count,
        replied_count: s.replied_count,
        created_at: s.created_at,
        enrollments: getEnrollments.all(s.id) as unknown as SequenceEnrollment[],
      }
    })

    res.json(hydrated)
  })

  router.post('/sequences', (req: AuthedRequest, res) => {
    const {
      name,
      description = '',
      target_persona = 'B2B Leads',
      steps,
    } = req.body ?? {}

    if (!name?.trim()) {
      res.status(400).json({ error: 'Sequence name is required' })
      return
    }

    const defaultSteps: SequenceStep[] = [
      {
        step_number: 1,
        delay_days: 0,
        channel: 'email',
        subject: 'Quick intro for {{company}}',
        body: 'Hi {{first_name}},\n\nWanted to share how teams like {{company}} automate Calendly + inbox follow-ups in PulseCRM.\n\nOpen to a quick 15-min chat?',
      },
      {
        step_number: 2,
        delay_days: 3,
        channel: 'call',
        subject: 'Discovery follow-up call with {{first_name}}',
        body: 'Quick 5-minute call to check priorities.',
      },
    ]
    const resolvedSteps = Array.isArray(steps) && steps.length > 0 ? steps : defaultSteps
    const now = new Date().toISOString()

    const result = db
      .prepare(
        `INSERT INTO sequences (name, description, target_persona, steps_json, is_active, created_at)
         VALUES (?, ?, ?, ?, 1, ?)`
      )
      .run(
        String(name).trim(),
        String(description).trim(),
        String(target_persona).trim(),
        JSON.stringify(resolvedSteps),
        now
      )

    const id = Number(result.lastInsertRowid)
    const row = db.prepare('SELECT * FROM sequences WHERE id = ?').get(id) as unknown as RawSequenceRow
    res.status(201).json({
      id: row.id,
      name: row.name,
      description: row.description,
      target_persona: row.target_persona,
      steps: resolvedSteps,
      is_active: row.is_active,
      enrolled_count: 0,
      replied_count: 0,
      created_at: row.created_at,
      enrollments: [],
    })
  })

  router.post('/sequences/:id/enroll', (req: AuthedRequest, res) => {
    const sequenceId = Number(req.params.id)
    const contactId = Number(req.body?.contact_id)
    if (!contactId) {
      res.status(400).json({ error: 'contact_id is required' })
      return
    }

    const seq = db
      .prepare('SELECT * FROM sequences WHERE id = ?')
      .get(sequenceId) as unknown as RawSequenceRow | undefined
    if (!seq) {
      res.status(404).json({ error: 'Sequence not found' })
      return
    }

    let steps: SequenceStep[] = []
    try {
      steps = JSON.parse(seq.steps_json || '[]') as SequenceStep[]
    } catch {
      steps = []
    }

    const now = new Date().toISOString()
    try {
      const ins = db
        .prepare(
          `INSERT INTO sequence_enrollments
            (sequence_id, contact_id, current_step, total_steps, status, enrolled_at)
           VALUES (?, ?, 1, ?, 'active', ?)`
        )
        .run(sequenceId, contactId, Math.max(1, steps.length), now)

      db.prepare(`UPDATE sequences SET enrolled_count = enrolled_count + 1 WHERE id = ?`).run(
        sequenceId
      )
      db.prepare(
        `INSERT INTO activities (type, subject, body, contact_id, owner_id, created_at)
         VALUES ('workflow', ?, ?, ?, ?, ?)`
      ).run(
        `Enrolled in Sequence: ${seq.name}`,
        `Enrolled into ${steps.length}-step outbound cadence.`,
        contactId,
        req.auth?.user?.id ?? 1,
        now
      )

      const enrollment = db
        .prepare(
          `SELECT se.*, (c.first_name || ' ' || c.last_name) as contact_name, c.email as contact_email, co.name as company_name
           FROM sequence_enrollments se
           JOIN contacts c ON c.id = se.contact_id
           LEFT JOIN companies co ON co.id = c.company_id
           WHERE se.id = ?`
        )
        .get(Number(ins.lastInsertRowid))
      res.status(201).json(enrollment)
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Enrollment failed'
      if (msg.includes('UNIQUE')) {
        res.status(409).json({ error: 'This contact is already enrolled in this sequence' })
        return
      }
      res.status(400).json({ error: msg })
    }
  })

  router.post('/sequences/enrollments/:enrollmentId/advance', (req: AuthedRequest, res) => {
    const enrollmentId = Number(req.params.enrollmentId)
    const enrollment = db
      .prepare('SELECT * FROM sequence_enrollments WHERE id = ?')
      .get(enrollmentId) as unknown as SequenceEnrollment | undefined
    if (!enrollment) {
      res.status(404).json({ error: 'Sequence enrollment not found' })
      return
    }
    if (enrollment.status !== 'active') {
      res.status(400).json({ error: `Enrollment is already ${enrollment.status}` })
      return
    }

    const seq = db
      .prepare('SELECT * FROM sequences WHERE id = ?')
      .get(enrollment.sequence_id) as unknown as RawSequenceRow
    const steps = JSON.parse(seq.steps_json || '[]') as SequenceStep[]
    const step = steps[enrollment.current_step - 1] ?? steps[0]

    const contact = db
      .prepare(
        `SELECT c.*, co.name as company_name
         FROM contacts c
         LEFT JOIN companies co ON co.id = c.company_id
         WHERE c.id = ?`
      )
      .get(enrollment.contact_id) as {
      id: number
      first_name: string
      last_name: string
      email: string
      company_id: number | null
      company_name: string | null
    }

    const now = new Date().toISOString()
    const ownerId = req.auth?.user?.id ?? 1
    const vars = {
      first_name: contact.first_name,
      last_name: contact.last_name,
      company: contact.company_name || 'your company',
    }
    const renderedSubject = renderTemplate(step.subject, vars)
    const renderedBody = renderTemplate(step.body, vars)

    if (step.channel === 'email') {
      db.prepare(
        `INSERT INTO emails
          (direction, folder, status, from_email, from_name, to_email, to_name, subject, body, snippet, thread_id, provider, is_read, contact_id, company_id, owner_id, sent_at, created_at)
         VALUES ('outbound', 'sent', 'sent', 'rubbas@pulsecrm.io', 'Rubbas Yar Khan', ?, ?, ?, ?, ?, ?, 'sequence', 1, ?, ?, ?, ?, ?)`
      ).run(
        contact.email,
        `${contact.first_name} ${contact.last_name}`,
        renderedSubject,
        renderedBody,
        renderedBody.replace(/\s+/g, ' ').slice(0, 140),
        `seq_${seq.id}_${contact.id}`,
        contact.id,
        contact.company_id,
        ownerId,
        now,
        now
      )
      db.prepare(
        `INSERT INTO activities (type, subject, body, contact_id, company_id, owner_id, created_at)
         VALUES ('email', ?, ?, ?, ?, ?, ?)`
      ).run(
        `Sequence Step ${enrollment.current_step} Sent: ${renderedSubject}`,
        renderedBody,
        contact.id,
        contact.company_id,
        ownerId,
        now
      )
    } else {
      const due = new Date().toISOString().slice(0, 10)
      db.prepare(
        `INSERT INTO tasks (title, type, priority, due_date, completed, contact_id, company_id, owner_id, created_at)
         VALUES (?, ?, 'high', ?, 0, ?, ?, ?, ?)`
      ).run(
        renderedSubject,
        step.channel === 'call' ? 'call' : 'todo',
        due,
        contact.id,
        contact.company_id,
        ownerId,
        now
      )
      db.prepare(
        `INSERT INTO activities (type, subject, body, contact_id, company_id, owner_id, created_at)
         VALUES ('task', ?, ?, ?, ?, ?, ?)`
      ).run(
        `Sequence Step ${enrollment.current_step} Task Created: ${renderedSubject}`,
        renderedBody,
        contact.id,
        contact.company_id,
        ownerId,
        now
      )
    }

    const isLastStep = enrollment.current_step >= steps.length
    const nextStatus = isLastStep ? 'completed' : 'active'
    const nextStep = isLastStep ? enrollment.current_step : enrollment.current_step + 1

    db.prepare(
      `UPDATE sequence_enrollments
       SET current_step = ?, status = ?, last_executed_at = ?
       WHERE id = ?`
    ).run(nextStep, nextStatus, now, enrollmentId)

    res.json({
      executedStep: enrollment.current_step,
      channel: step.channel,
      subject: renderedSubject,
      status: nextStatus,
    })
  })

  router.delete('/sequences/:id', (req, res) => {
    const id = Number(req.params.id)
    const info = db.prepare('DELETE FROM sequences WHERE id = ?').run(id)
    if (info.changes === 0) {
      res.status(404).json({ error: 'Sequence not found' })
      return
    }
    res.json({ deleted: true, id })
  })

  // ==================== PRODUCTS CATALOG & CLIENT QUOTES (CPQ) ====================
  router.get('/products', (_req, res) => {
    const rows = db.prepare('SELECT * FROM products ORDER BY unit_price ASC').all() as unknown as Product[]
    res.json(rows)
  })

  router.post('/products', (req, res) => {
    const {
      name,
      sku,
      category = 'Software Subscription',
      unit_price = 0,
      billing_cycle = 'annual',
      description = '',
    } = req.body ?? {}

    if (!name?.trim()) {
      res.status(400).json({ error: 'Product name is required' })
      return
    }

    const resolvedSku =
      String(sku ?? '').trim().toUpperCase() ||
      `SKU-${Math.floor(1000 + Math.random() * 9000)}`
    const now = new Date().toISOString()

    try {
      const result = db
        .prepare(
          `INSERT INTO products (name, sku, category, unit_price, billing_cycle, description, is_active, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 1, ?)`
        )
        .run(
          String(name).trim(),
          resolvedSku,
          String(category).trim(),
          Number(unit_price) || 0,
          billing_cycle,
          String(description).trim(),
          now
        )
      const created = db
        .prepare('SELECT * FROM products WHERE id = ?')
        .get(Number(result.lastInsertRowid))
      res.status(201).json(created)
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create product' })
    }
  })

  router.delete('/products/:id', (req, res) => {
    const id = Number(req.params.id)
    const info = db.prepare('DELETE FROM products WHERE id = ?').run(id)
    if (info.changes === 0) {
      res.status(404).json({ error: 'Product not found' })
      return
    }
    res.json({ deleted: true, id })
  })

  router.get('/quotes', (_req, res) => {
    const rows = db
      .prepare(
        `SELECT q.*,
                (c.first_name || ' ' || c.last_name) as contact_name,
                c.email as contact_email,
                co.name as company_name,
                d.title as deal_title,
                o.name as owner_name
         FROM quotes q
         LEFT JOIN contacts c ON c.id = q.contact_id
         LEFT JOIN companies co ON co.id = q.company_id
         LEFT JOIN deals d ON d.id = q.deal_id
         LEFT JOIN owners o ON o.id = q.owner_id
         ORDER BY q.created_at DESC`
      )
      .all() as unknown as RawQuoteRow[]
    res.json(rows.map(hydrateQuote))
  })

  router.post('/quotes', (req: AuthedRequest, res) => {
    const {
      title,
      contact_id = null,
      company_id = null,
      deal_id = null,
      items = [],
      discount_pct = 0,
      valid_until,
      notes = '',
      status = 'sent',
    } = req.body ?? {}

    if (!title?.trim() || !Array.isArray(items) || items.length === 0) {
      res.status(400).json({ error: 'Quote title and at least one line item are required' })
      return
    }

    const normalizedItems: QuoteLineItem[] = items.map((it: Partial<QuoteLineItem>) => ({
      product_id: it.product_id ? Number(it.product_id) : null,
      name: String(it.name ?? 'Item').trim(),
      quantity: Math.max(1, Number(it.quantity) || 1),
      unit_price: Math.max(0, Number(it.unit_price) || 0),
    }))

    const subtotal = normalizedItems.reduce((sum, it) => sum + it.quantity * it.unit_price, 0)
    const clampedDiscount = Math.max(0, Math.min(100, Number(discount_pct) || 0))
    const total = Math.round(subtotal * (1 - clampedDiscount / 100))

    const count = (db.prepare('SELECT COUNT(*) as c FROM quotes').get() as { c: number }).c
    const quoteNumber = `Q-2026-${String(count + 1).padStart(3, '0')}-${Math.floor(10 + Math.random() * 89)}`
    const validDate =
      valid_until || new Date(Date.now() + 21 * 86400 * 1000).toISOString().slice(0, 10)
    const now = new Date().toISOString()
    const ownerId = req.auth?.user?.id ?? 1

    const result = db
      .prepare(
        `INSERT INTO quotes
          (quote_number, title, status, contact_id, company_id, deal_id, items_json, discount_pct, subtotal, total, valid_until, notes, owner_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        quoteNumber,
        String(title).trim(),
        status,
        contact_id ? Number(contact_id) : null,
        company_id ? Number(company_id) : null,
        deal_id ? Number(deal_id) : null,
        JSON.stringify(normalizedItems),
        clampedDiscount,
        subtotal,
        total,
        validDate,
        String(notes).trim(),
        ownerId,
        now,
        now
      )

    const quoteId = Number(result.lastInsertRowid)
    db.prepare(
      `INSERT INTO activities (type, subject, body, contact_id, company_id, deal_id, owner_id, created_at)
       VALUES ('deal_stage', ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `Quote ${quoteNumber} Created ($${total.toLocaleString()})`,
      `${String(title).trim()} — ${normalizedItems.length} line item(s), valid until ${validDate}.`,
      contact_id ? Number(contact_id) : null,
      company_id ? Number(company_id) : null,
      deal_id ? Number(deal_id) : null,
      ownerId,
      now
    )

    const row = db
      .prepare(
        `SELECT q.*,
                (c.first_name || ' ' || c.last_name) as contact_name,
                c.email as contact_email,
                co.name as company_name,
                d.title as deal_title,
                o.name as owner_name
         FROM quotes q
         LEFT JOIN contacts c ON c.id = q.contact_id
         LEFT JOIN companies co ON co.id = q.company_id
         LEFT JOIN deals d ON d.id = q.deal_id
         LEFT JOIN owners o ON o.id = q.owner_id
         WHERE q.id = ?`
      )
      .get(quoteId) as unknown as RawQuoteRow

    res.status(201).json(hydrateQuote(row))
  })

  router.patch('/quotes/:id', (req: AuthedRequest, res) => {
    const id = Number(req.params.id)
    const existing = db
      .prepare('SELECT * FROM quotes WHERE id = ?')
      .get(id) as unknown as RawQuoteRow | undefined
    if (!existing) {
      res.status(404).json({ error: 'Quote not found' })
      return
    }

    const nextStatus = (req.body?.status as Quote['status']) ?? existing.status
    const now = new Date().toISOString()
    db.prepare(`UPDATE quotes SET status = ?, updated_at = ? WHERE id = ?`).run(nextStatus, now, id)

    // When a client accepts a quote, automatically mark the linked deal Closed Won!
    if (nextStatus === 'accepted' && existing.status !== 'accepted') {
      if (existing.deal_id) {
        db.prepare(
          `UPDATE deals SET stage = 'closed_won', amount = ?, updated_at = ? WHERE id = ?`
        ).run(existing.total, now, existing.deal_id)
      }
      if (existing.contact_id) {
        db.prepare(
          `UPDATE contacts SET lifecycle_stage = 'customer', lead_status = 'connected', updated_at = ? WHERE id = ?`
        ).run(now, existing.contact_id)
      }
      db.prepare(
        `INSERT INTO activities (type, subject, body, contact_id, company_id, deal_id, owner_id, created_at)
         VALUES ('deal_stage', ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        `Quote ${existing.quote_number} Accepted ($${existing.total.toLocaleString()})`,
        `Proposal "${existing.title}" accepted! Linked deal automatically promoted to Closed Won.`,
        existing.contact_id,
        existing.company_id,
        existing.deal_id,
        req.auth?.user?.id ?? existing.owner_id ?? 1,
        now
      )
    }

    const updated = db
      .prepare(
        `SELECT q.*,
                (c.first_name || ' ' || c.last_name) as contact_name,
                c.email as contact_email,
                co.name as company_name,
                d.title as deal_title,
                o.name as owner_name
         FROM quotes q
         LEFT JOIN contacts c ON c.id = q.contact_id
         LEFT JOIN companies co ON co.id = q.company_id
         LEFT JOIN deals d ON d.id = q.deal_id
         LEFT JOIN owners o ON o.id = q.owner_id
         WHERE q.id = ?`
      )
      .get(id) as unknown as RawQuoteRow

    res.json(hydrateQuote(updated))
  })

  router.delete('/quotes/:id', (req, res) => {
    const id = Number(req.params.id)
    const info = db.prepare('DELETE FROM quotes WHERE id = ?').run(id)
    if (info.changes === 0) {
      res.status(404).json({ error: 'Quote not found' })
      return
    }
    res.json({ deleted: true, id })
  })

  return router
}

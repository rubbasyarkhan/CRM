import express from 'express'
import type { DatabaseSync } from 'node:sqlite'
import type {
  Activity,
  Campaign,
  Company,
  Contact,
  ContactAttribution,
  DashboardData,
  Deal,
  Owner,
  PipelineStage,
  Task,
  Ticket,
  Workflow,
  WorkflowRun,
} from '../shared/types.ts'
import {
  BOOKS_BEHIND_OPTIONS,
  CLIENT_TYPE_OPTIONS,
  CURRENT_SOFTWARE_OPTIONS,
  PRIMARY_SERVICE_OPTIONS,
} from '../shared/leadTrackingConstants.ts'
import { dispatchOutboundWebhooks } from './integrationsRoutes.ts'
import { logAudit } from './security.ts'
import { initializeCleanWorkspace, seedDatabase } from './seed.ts'

function csvEscape(value: unknown): string {
  const str = String(value ?? '')
  const safe = /^[=+\-@]/.test(str) ? `'${str}` : str
  if (safe.includes(',') || safe.includes('"') || safe.includes('\n')) {
    return `"${safe.replace(/"/g, '""')}"`
  }
  return safe
}

function toCsv(headers: string[], rows: Array<Record<string, unknown>>): string {
  const lines = [headers.join(',')]
  for (const row of rows) {
    lines.push(headers.map((h) => csvEscape(row[h])).join(','))
  }
  return lines.join('\n')
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10)
}

function addDaysIso(days: number): string {
  const d = new Date()
  d.setDate(d.getDate() + days)
  return d.toISOString().slice(0, 10)
}

export function createApiRouter(db: DatabaseSync): express.Router {
  const router = express.Router()

  function executeWorkflow(workflow: Workflow): {
    affectedCount: number
    summary: string
    run: WorkflowRun
  } {
    const now = new Date().toISOString()
    let affectedCount = 0
    const affectedNames: string[] = []

    if (workflow.trigger_type === 'contact_lifecycle') {
      const contacts = db
        .prepare('SELECT * FROM contacts WHERE lifecycle_stage = ?')
        .all(workflow.trigger_value) as unknown as Contact[]

      for (const c of contacts) {
        affectedCount++
        affectedNames.push(`${c.first_name} ${c.last_name}`)
        if (workflow.action_type === 'create_task') {
          db.prepare(
            `INSERT INTO tasks (title, type, priority, due_date, completed, contact_id, company_id, owner_id, created_at)
             VALUES (?, 'call', 'high', ?, 0, ?, ?, ?, ?)`
          ).run(
            `${workflow.action_config || 'Follow up'} — ${c.first_name} ${c.last_name}`,
            addDaysIso(1),
            c.id,
            c.company_id ?? null,
            c.owner_id ?? 1,
            now
          )
        } else if (workflow.action_type === 'log_activity') {
          db.prepare(
            `INSERT INTO activities (type, subject, body, contact_id, company_id, owner_id, created_at)
             VALUES ('workflow', ?, ?, ?, ?, ?, ?)`
          ).run(
            `Workflow: ${workflow.name}`,
            workflow.action_config || 'Automated workflow action executed.',
            c.id,
            c.company_id ?? null,
            c.owner_id ?? 1,
            now
          )
        } else if (workflow.action_type === 'promote_lead_status') {
          const nextStatus = workflow.action_config || 'in_progress'
          db.prepare(
            `UPDATE contacts SET lead_status = ?, updated_at = ? WHERE id = ?`
          ).run(nextStatus, now, c.id)
          db.prepare(
            `INSERT INTO activities (type, subject, body, contact_id, company_id, owner_id, created_at)
             VALUES ('workflow', ?, ?, ?, ?, ?, ?)`
          ).run(
            `Lead status updated to ${nextStatus}`,
            `Automated by workflow "${workflow.name}".`,
            c.id,
            c.company_id ?? null,
            c.owner_id ?? 1,
            now
          )
        }
      }
    } else if (workflow.trigger_type === 'deal_stage') {
      const deals = db
        .prepare('SELECT * FROM deals WHERE stage = ?')
        .all(workflow.trigger_value) as unknown as Deal[]

      for (const d of deals) {
        affectedCount++
        affectedNames.push(d.title)
        if (workflow.action_type === 'create_task') {
          db.prepare(
            `INSERT INTO tasks (title, type, priority, due_date, completed, contact_id, company_id, deal_id, owner_id, created_at)
             VALUES (?, 'todo', 'high', ?, 0, ?, ?, ?, ?, ?)`
          ).run(
            `${workflow.action_config || 'Deal action'} — ${d.title}`,
            addDaysIso(1),
            d.contact_id ?? null,
            d.company_id ?? null,
            d.id,
            d.owner_id ?? 1,
            now
          )
        } else {
          db.prepare(
            `INSERT INTO activities (type, subject, body, contact_id, company_id, deal_id, owner_id, created_at)
             VALUES ('workflow', ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            `Workflow: ${workflow.name}`,
            workflow.action_config || `Triggered on deal stage ${workflow.trigger_value}.`,
            d.contact_id ?? null,
            d.company_id ?? null,
            d.id,
            d.owner_id ?? 1,
            now
          )
        }
      }
    } else if (workflow.trigger_type === 'ticket_priority') {
      const tickets = db
        .prepare(`SELECT * FROM tickets WHERE priority = ? AND status != 'closed'`)
        .all(workflow.trigger_value) as unknown as Ticket[]

      for (const t of tickets) {
        affectedCount++
        affectedNames.push(t.subject)
        if (workflow.action_type === 'create_task') {
          db.prepare(
            `INSERT INTO tasks (title, type, priority, due_date, completed, contact_id, company_id, owner_id, created_at)
             VALUES (?, 'call', 'urgent', ?, 0, ?, ?, ?, ?)`
          ).run(
            `${workflow.action_config || 'Escalate ticket'} — ${t.subject}`,
            todayIso(),
            t.contact_id ?? null,
            t.company_id ?? null,
            t.owner_id ?? 4,
            now
          )
        } else {
          db.prepare(
            `INSERT INTO activities (type, subject, body, contact_id, company_id, ticket_id, owner_id, created_at)
             VALUES ('workflow', ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            `Workflow: ${workflow.name}`,
            workflow.action_config || `Escalated ${t.priority} priority ticket.`,
            t.contact_id ?? null,
            t.company_id ?? null,
            t.id,
            t.owner_id ?? 4,
            now
          )
        }
      }
    }

    const summary =
      affectedCount === 0
        ? 'No matching records found for this trigger condition.'
        : `Executed on ${affectedCount} record${affectedCount === 1 ? '' : 's'}: ${affectedNames.slice(0, 3).join(', ')}${affectedNames.length > 3 ? ` +${affectedNames.length - 3} more` : ''}.`

    const runResult = db
      .prepare(
        `INSERT INTO workflow_runs (workflow_id, affected_count, summary, executed_at)
         VALUES (?, ?, ?, ?)`
      )
      .run(workflow.id, affectedCount, summary, now)

    db.prepare(
      `UPDATE workflows SET run_count = run_count + 1, last_run_at = ? WHERE id = ?`
    ).run(now, workflow.id)

    const run = db
      .prepare('SELECT * FROM workflow_runs WHERE id = ?')
      .get(Number(runResult.lastInsertRowid)) as unknown as WorkflowRun

    return { affectedCount, summary, run }
  }

  // Health
  router.get('/health', (_req, res) => {
    const contacts = (db.prepare('SELECT COUNT(*) as c FROM contacts').get() as { c: number }).c
    const companies = (db.prepare('SELECT COUNT(*) as c FROM companies').get() as { c: number }).c
    const deals = (db.prepare('SELECT COUNT(*) as c FROM deals').get() as { c: number }).c
    const tickets = (db.prepare('SELECT COUNT(*) as c FROM tickets').get() as { c: number }).c
    const isVercelEphemeral = Boolean(process.env.VERCEL && !process.env.CRM_DB_PATH)
    res.json({
      status: 'ok',
      database: 'sqlite',
      storage: isVercelEphemeral
        ? 'SQLite (node:sqlite) — Ephemeral Vercel /tmp'
        : process.env.CRM_DB_PATH || 'SQLite (node:sqlite) — Local data/crm.sqlite',
      ephemeral: isVercelEphemeral,
      counts: { contacts, companies, deals, tickets },
    })
  })

  // Owners
  router.get('/owners', (_req, res) => {
    const owners = db
      .prepare('SELECT id, name, email, role, rbac_role, avatar_color FROM owners ORDER BY id ASC')
      .all() as unknown as Owner[]
    res.json(owners)
  })

  // Pipeline Stages
  router.get('/pipeline-stages', (_req, res) => {
    const stages = db
      .prepare('SELECT * FROM pipeline_stages ORDER BY sort_order ASC')
      .all() as unknown as PipelineStage[]
    res.json(stages)
  })

  router.patch('/pipeline-stages/:id', (req, res) => {
    const id = Number(req.params.id)
    const existing = db
      .prepare('SELECT * FROM pipeline_stages WHERE id = ?')
      .get(id) as unknown as PipelineStage | undefined
    if (!existing) {
      res.status(404).json({ error: 'Pipeline stage not found' })
      return
    }
    const label = typeof req.body.label === 'string' && req.body.label.trim() ? req.body.label.trim() : existing.label
    const probability =
      typeof req.body.probability === 'number'
        ? Math.max(0, Math.min(100, Math.round(req.body.probability)))
        : existing.probability
    const color = typeof req.body.color === 'string' && req.body.color.trim() ? req.body.color.trim() : existing.color

    db.prepare('UPDATE pipeline_stages SET label = ?, probability = ?, color = ? WHERE id = ?').run(
      label,
      probability,
      color,
      id
    )
    const updated = db.prepare('SELECT * FROM pipeline_stages WHERE id = ?').get(id)
    res.json(updated)
  })

  // Dashboard Analytics
  router.get('/dashboard', (_req, res) => {
    const stages = db
      .prepare('SELECT * FROM pipeline_stages ORDER BY sort_order ASC')
      .all() as unknown as PipelineStage[]
    const deals = db.prepare('SELECT * FROM deals').all() as unknown as Deal[]

    const stageMap = new Map<string, PipelineStage>()
    for (const s of stages) stageMap.set(s.key, s)

    let openPipelineValue = 0
    let weightedForecast = 0
    let closedWonRevenue = 0
    let closedWonCount = 0
    let closedLostCount = 0
    let openDealsCount = 0

    for (const deal of deals) {
      const st = stageMap.get(deal.stage)
      const prob = st ? st.probability : 50
      if (deal.stage === 'closed_won') {
        closedWonRevenue += deal.amount
        closedWonCount++
      } else if (deal.stage === 'closed_lost') {
        closedLostCount++
      } else {
        openDealsCount++
        openPipelineValue += deal.amount
        weightedForecast += deal.amount * (prob / 100)
      }
    }

    const totalClosed = closedWonCount + closedLostCount
    const winRate = totalClosed > 0 ? Math.round((closedWonCount / totalClosed) * 100) : 0

    const totalContacts = (db.prepare('SELECT COUNT(*) as c FROM contacts').get() as { c: number }).c
    const totalCompanies = (db.prepare('SELECT COUNT(*) as c FROM companies').get() as { c: number }).c
    const openTicketsCount = (
      db.prepare(`SELECT COUNT(*) as c FROM tickets WHERE status != 'closed'`).get() as { c: number }
    ).c
    const overdueTasksCount = (
      db
        .prepare(`SELECT COUNT(*) as c FROM tasks WHERE completed = 0 AND due_date < ?`)
        .get(todayIso()) as { c: number }
    ).c

    const funnel = stages
      .filter((s) => s.key !== 'closed_lost')
      .map((s) => {
        const matching = deals.filter((d) => d.stage === s.key)
        const amount = matching.reduce((acc, d) => acc + d.amount, 0)
        return {
          key: s.key,
          label: s.label,
          color: s.color,
          probability: s.probability,
          count: matching.length,
          amount,
          weightedAmount: Math.round(amount * (s.probability / 100)),
        }
      })

    // Build last 6 months revenue trend
    const monthBuckets: Array<{ key: string; month: string; won: number; pipeline: number }> = []
    const now = new Date()
    for (let i = 4; i >= -1; i--) {
      const dt = new Date(now.getFullYear(), now.getMonth() - i, 1)
      const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`
      const month = dt.toLocaleString('en-US', { month: 'short' })
      monthBuckets.push({ key, month, won: 0, pipeline: 0 })
    }
    for (const deal of deals) {
      const ym = deal.close_date.slice(0, 7)
      const bucket = monthBuckets.find((b) => b.key === ym)
      if (!bucket) continue
      if (deal.stage === 'closed_won') {
        bucket.won += deal.amount
      } else if (deal.stage !== 'closed_lost') {
        bucket.pipeline += deal.amount
      }
    }

    const lifecycleBreakdown = db
      .prepare(
        `SELECT lifecycle_stage as stage, COUNT(*) as count
         FROM contacts GROUP BY lifecycle_stage ORDER BY count DESC`
      )
      .all() as Array<{ stage: string; count: number }>

    const recentActivities = db
      .prepare(
        `SELECT a.*,
                (c.first_name || ' ' || c.last_name) as contact_name,
                co.name as company_name,
                d.title as deal_title,
                o.name as owner_name,
                o.avatar_color as owner_color
         FROM activities a
         LEFT JOIN contacts c ON c.id = a.contact_id
         LEFT JOIN companies co ON co.id = a.company_id
         LEFT JOIN deals d ON d.id = a.deal_id
         LEFT JOIN owners o ON o.id = a.owner_id
         ORDER BY a.created_at DESC
         LIMIT 10`
      )
      .all() as unknown as Activity[]

    const upcomingTasks = db
      .prepare(
        `SELECT t.*,
                (c.first_name || ' ' || c.last_name) as contact_name,
                co.name as company_name,
                d.title as deal_title,
                o.name as owner_name
         FROM tasks t
         LEFT JOIN contacts c ON c.id = t.contact_id
         LEFT JOIN companies co ON co.id = t.company_id
         LEFT JOIN deals d ON d.id = t.deal_id
         LEFT JOIN owners o ON o.id = t.owner_id
         WHERE t.completed = 0
         ORDER BY t.due_date ASC
         LIMIT 6`
      )
      .all() as unknown as Task[]

    const upcomingMeetingsCount = (
      db
        .prepare(`SELECT COUNT(*) as c FROM meetings WHERE status = 'scheduled'`)
        .get() as { c: number }
    ).c

    const unreadEmailsCount = (
      db
        .prepare(`SELECT COUNT(*) as c FROM emails WHERE folder = 'inbox' AND is_read = 0`)
        .get() as { c: number }
    ).c

    const upcomingMeetings = db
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
         WHERE m.status = 'scheduled'
         ORDER BY m.start_time ASC
         LIMIT 5`
      )
      .all() as unknown as DashboardData['upcomingMeetings']

    const payload: DashboardData = {
      kpis: {
        openPipelineValue: Math.round(openPipelineValue),
        weightedForecast: Math.round(weightedForecast),
        closedWonRevenue: Math.round(closedWonRevenue),
        winRate,
        totalContacts,
        totalCompanies,
        openDealsCount,
        openTicketsCount,
        overdueTasksCount,
        upcomingMeetingsCount,
        unreadEmailsCount,
      },
      funnel,
      monthlyRevenue: monthBuckets.map(({ month, won, pipeline }) => ({
        month,
        won: Math.round(won),
        pipeline: Math.round(pipeline),
      })),
      lifecycleBreakdown,
      recentActivities,
      upcomingTasks,
      upcomingMeetings,
    }

    res.json(payload)
  })

  // Global Search
  router.get('/search', (req, res) => {
    const q = String(req.query.q ?? '').trim()
    if (!q) {
      res.json({ contacts: [], companies: [], deals: [], tickets: [], tasks: [] })
      return
    }
    const like = `%${q}%`
    const contacts = db
      .prepare(
        `SELECT c.*, co.name as company_name, o.name as owner_name
         FROM contacts c
         LEFT JOIN companies co ON co.id = c.company_id
         LEFT JOIN owners o ON o.id = c.owner_id
         WHERE c.first_name LIKE ? OR c.last_name LIKE ? OR c.email LIKE ? OR c.job_title LIKE ?
         LIMIT 6`
      )
      .all(like, like, like, like)

    const companies = db
      .prepare(
        `SELECT co.*, o.name as owner_name
         FROM companies co
         LEFT JOIN owners o ON o.id = co.owner_id
         WHERE co.name LIKE ? OR co.domain LIKE ? OR co.industry LIKE ?
         LIMIT 6`
      )
      .all(like, like, like)

    const deals = db
      .prepare(
        `SELECT d.*, co.name as company_name, ps.label as stage_label, ps.color as stage_color
         FROM deals d
         LEFT JOIN companies co ON co.id = d.company_id
         LEFT JOIN pipeline_stages ps ON ps.key = d.stage
         WHERE d.title LIKE ? OR co.name LIKE ?
         LIMIT 6`
      )
      .all(like, like)

    const tickets = db
      .prepare(
        `SELECT t.*, co.name as company_name
         FROM tickets t
         LEFT JOIN companies co ON co.id = t.company_id
         WHERE t.subject LIKE ? OR t.description LIKE ? OR t.category LIKE ?
         LIMIT 6`
      )
      .all(like, like, like)

    const tasks = db
      .prepare(`SELECT * FROM tasks WHERE title LIKE ? LIMIT 6`)
      .all(like)

    res.json({ contacts, companies, deals, tickets, tasks })
  })

  // ==================== CONTACTS ====================
  router.get('/contacts/export.csv', (_req, res) => {
    const rows = db
      .prepare(
        `SELECT c.id, c.first_name, c.last_name, c.email, c.phone,
                COALESCE(co.name, '') as business_name,
                COALESCE(c.client_type, '') as client_type,
                COALESCE(c.books_behind, '') as books_behind,
                COALESCE(c.current_software, '') as current_software,
                COALESCE(c.primary_service, '') as primary_service,
                COALESCE(c.help_message, '') as help_message,
                c.consent,
                c.lifecycle_stage, c.lead_status, c.source,
                COALESCE(o.name, '') as owner,
                COALESCE(ca.lead_type, '') as lead_type,
                COALESCE(ca.traffic_source, '') as traffic_source,
                COALESCE(ca.form_source, '') as form_source,
                COALESCE(ca.utm_source, '') as utm_source,
                COALESCE(ca.utm_medium, '') as utm_medium,
                COALESCE(ca.utm_campaign, '') as utm_campaign,
                COALESCE(ca.gclid, '') as gclid,
                COALESCE(ca.fbclid, '') as fbclid,
                COALESCE(ca.landing_url, '') as landing_url,
                COALESCE(ca.referrer, '') as referrer,
                c.created_at
         FROM contacts c
         LEFT JOIN companies co ON co.id = c.company_id
         LEFT JOIN owners o ON o.id = c.owner_id
         LEFT JOIN contact_attributions ca ON ca.contact_id = c.id
         ORDER BY c.id ASC`
      )
      .all() as Array<Record<string, unknown>>
    const csv = toCsv(
      [
        'id',
        'first_name',
        'last_name',
        'email',
        'phone',
        'business_name',
        'client_type',
        'books_behind',
        'current_software',
        'primary_service',
        'help_message',
        'consent',
        'lifecycle_stage',
        'lead_status',
        'source',
        'owner',
        'lead_type',
        'traffic_source',
        'form_source',
        'utm_source',
        'utm_medium',
        'utm_campaign',
        'gclid',
        'fbclid',
        'landing_url',
        'referrer',
        'created_at',
      ],
      rows
    )
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', 'attachment; filename="pulsecrm-contacts.csv"')
    res.send(csv)
  })

  router.get('/contacts', (req, res) => {
    const search = String(req.query.search ?? '').trim()
    const lifecycle = String(req.query.lifecycle ?? '').trim()
    const ownerId = req.query.ownerId ? Number(req.query.ownerId) : null
    const minScore = req.query.minScore ? Number(req.query.minScore) : 0
    const leadType = String(req.query.leadType ?? '').trim()
    const trafficSource = String(req.query.trafficSource ?? '').trim()
    const formSource = String(req.query.formSource ?? '').trim()

    const clauses: string[] = []
    const params: Array<string | number> = []

    if (search) {
      clauses.push(
        '(c.first_name LIKE ? OR c.last_name LIKE ? OR c.email LIKE ? OR c.phone LIKE ? OR co.name LIKE ? OR COALESCE(c.current_software, \'\') LIKE ? OR COALESCE(c.primary_service, \'\') LIKE ?)'
      )
      const like = `%${search}%`
      params.push(like, like, like, like, like, like, like)
    }
    if (lifecycle && lifecycle !== 'all') {
      clauses.push('c.lifecycle_stage = ?')
      params.push(lifecycle)
    }
    if (ownerId) {
      clauses.push('c.owner_id = ?')
      params.push(ownerId)
    }
    if (leadType && leadType !== 'all') {
      clauses.push('ca.lead_type = ?')
      params.push(leadType)
    }
    if (trafficSource && trafficSource !== 'all') {
      clauses.push('ca.traffic_source = ?')
      params.push(trafficSource)
    }
    if (formSource && formSource !== 'all') {
      clauses.push('ca.form_source = ?')
      params.push(formSource)
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
    const rows = db
      .prepare(
        `SELECT c.*,
                co.name as company_name,
                o.name as owner_name,
                o.avatar_color as owner_color,
                ca.lead_type as lead_type,
                ca.traffic_source as traffic_source,
                ca.form_source as form_source,
                ca.utm_source as utm_source,
                ca.utm_medium as utm_medium,
                ca.utm_campaign as utm_campaign,
                ca.gclid as gclid,
                ca.fbclid as fbclid,
                ca.landing_url as landing_url,
                ca.referrer as referrer,
                (SELECT COUNT(*) FROM deals d WHERE d.contact_id = c.id) as deal_count,
                MIN(100,
                  (CASE c.lifecycle_stage
                    WHEN 'evangelist' THEN 85
                    WHEN 'customer' THEN 80
                    WHEN 'opportunity' THEN 68
                    WHEN 'sql' THEN 56
                    WHEN 'mql' THEN 42
                    WHEN 'lead' THEN 25
                    ELSE 12
                  END)
                  + (CASE WHEN EXISTS (SELECT 1 FROM meetings m WHERE m.contact_id = c.id AND m.status IN ('scheduled','completed')) THEN 16 ELSE 0 END)
                  + (CASE WHEN EXISTS (SELECT 1 FROM emails e WHERE e.contact_id = c.id AND e.direction = 'inbound') THEN 10 ELSE 0 END)
                  + (CASE WHEN EXISTS (SELECT 1 FROM deals d WHERE d.contact_id = c.id AND d.stage != 'closed_lost') THEN 12 ELSE 0 END)
                  + (CASE WHEN c.company_id IS NOT NULL THEN 5 ELSE 0 END)
                ) as lead_score
         FROM contacts c
         LEFT JOIN companies co ON co.id = c.company_id
         LEFT JOIN owners o ON o.id = c.owner_id
         LEFT JOIN contact_attributions ca ON ca.contact_id = c.id
         ${where}
         ORDER BY c.updated_at DESC`
      )
      .all(...params) as unknown as Contact[]

    const filtered = minScore > 0 ? rows.filter((r) => (r.lead_score ?? 0) >= minScore) : rows
    res.json(filtered)
  })

  router.get('/contacts/:id', (req, res) => {
    const id = Number(req.params.id)
    const record = db
      .prepare(
        `SELECT c.*,
                co.name as company_name,
                o.name as owner_name,
                o.avatar_color as owner_color,
                MIN(100,
                  (CASE c.lifecycle_stage
                    WHEN 'evangelist' THEN 85
                    WHEN 'customer' THEN 80
                    WHEN 'opportunity' THEN 68
                    WHEN 'sql' THEN 56
                    WHEN 'mql' THEN 42
                    WHEN 'lead' THEN 25
                    ELSE 12
                  END)
                  + (CASE WHEN EXISTS (SELECT 1 FROM meetings m WHERE m.contact_id = c.id AND m.status IN ('scheduled','completed')) THEN 16 ELSE 0 END)
                  + (CASE WHEN EXISTS (SELECT 1 FROM emails e WHERE e.contact_id = c.id AND e.direction = 'inbound') THEN 10 ELSE 0 END)
                  + (CASE WHEN EXISTS (SELECT 1 FROM deals d WHERE d.contact_id = c.id AND d.stage != 'closed_lost') THEN 12 ELSE 0 END)
                  + (CASE WHEN c.company_id IS NOT NULL THEN 5 ELSE 0 END)
                ) as lead_score
         FROM contacts c
         LEFT JOIN companies co ON co.id = c.company_id
         LEFT JOIN owners o ON o.id = c.owner_id
         WHERE c.id = ?`
      )
      .get(id) as unknown as Contact | undefined

    if (!record) {
      res.status(404).json({ error: 'Contact not found' })
      return
    }

    const attribution =
      (db
        .prepare('SELECT * FROM contact_attributions WHERE contact_id = ?')
        .get(id) as unknown as ContactAttribution | undefined) ?? null

    const company = record.company_id
      ? (db.prepare('SELECT * FROM companies WHERE id = ?').get(record.company_id) as unknown as Company)
      : null
    const deals = db
      .prepare(
        `SELECT d.*, ps.label as stage_label, ps.color as stage_color, ps.probability as stage_probability
         FROM deals d
         LEFT JOIN pipeline_stages ps ON ps.key = d.stage
         WHERE d.contact_id = ?
         ORDER BY d.updated_at DESC`
      )
      .all(id)
    const tickets = db
      .prepare('SELECT * FROM tickets WHERE contact_id = ? ORDER BY updated_at DESC')
      .all(id)
    const tasks = db
      .prepare('SELECT * FROM tasks WHERE contact_id = ? ORDER BY completed ASC, due_date ASC')
      .all(id)
    const activities = db
      .prepare(
        `SELECT a.*, o.name as owner_name, o.avatar_color as owner_color
         FROM activities a
         LEFT JOIN owners o ON o.id = a.owner_id
         WHERE a.contact_id = ?
         ORDER BY a.created_at DESC`
      )
      .all(id)

    const meetings = db
      .prepare('SELECT * FROM meetings WHERE contact_id = ? ORDER BY start_time DESC')
      .all(id)
    const emails = db
      .prepare('SELECT * FROM emails WHERE contact_id = ? ORDER BY sent_at DESC LIMIT 10')
      .all(id)

    res.json({ record, attribution, company, deals, tickets, tasks, activities, meetings, emails })
  })

  router.post('/contacts', (req, res) => {
    const {
      first_name,
      last_name = '',
      email,
      phone = '',
      job_title = '',
      lifecycle_stage = 'lead',
      lead_status = 'new',
      source = 'Direct Entry',
      company_id = null,
      owner_id = 1,
      client_type = null,
      books_behind = null,
      current_software = null,
      primary_service = null,
      help_message = null,
      consent = 0,
    } = req.body ?? {}

    if (!first_name?.trim() || !email?.trim()) {
      res.status(400).json({ error: 'first_name and email are required' })
      return
    }

    const now = new Date().toISOString()
    try {
      const normalizedClientType =
        client_type && (CLIENT_TYPE_OPTIONS as readonly string[]).includes(String(client_type))
          ? String(client_type)
          : null
      const normalizedBooksBehind =
        books_behind && (BOOKS_BEHIND_OPTIONS as readonly string[]).includes(String(books_behind))
          ? String(books_behind)
          : null
      const normalizedSoftware =
        current_software &&
        (CURRENT_SOFTWARE_OPTIONS as readonly string[]).includes(String(current_software))
          ? String(current_software)
          : null
      const normalizedService =
        primary_service &&
        (PRIMARY_SERVICE_OPTIONS as readonly string[]).includes(String(primary_service))
          ? String(primary_service)
          : null
      const normalizedHelp = help_message ? String(help_message).trim().slice(0, 2000) : null
      const consentFlag = consent ? 1 : 0

      const result = db
        .prepare(
          `INSERT INTO contacts
            (first_name, last_name, email, phone, job_title, lifecycle_stage, lead_status, source,
             company_id, owner_id, client_type, books_behind, current_software, primary_service,
             help_message, consent, consent_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          first_name.trim(),
          String(last_name ?? '').trim(),
          email.trim().toLowerCase(),
          String(phone).trim(),
          String(job_title).trim(),
          lifecycle_stage,
          lead_status,
          source,
          company_id ? Number(company_id) : null,
          owner_id ? Number(owner_id) : 1,
          normalizedClientType,
          normalizedBooksBehind,
          normalizedSoftware,
          normalizedService,
          normalizedHelp,
          consentFlag,
          consentFlag ? now : null,
          now,
          now
        )

      const contactId = Number(result.lastInsertRowid)
      db.prepare(
        `INSERT INTO activities (type, subject, body, contact_id, company_id, owner_id, created_at)
         VALUES ('note', 'Contact Created', ?, ?, ?, ?, ?)`
      ).run(
        `${first_name.trim()} ${last_name.trim()} added as ${lifecycle_stage.toUpperCase()} (${source}).`,
        contactId,
        company_id ? Number(company_id) : null,
        owner_id ? Number(owner_id) : 1,
        now
      )

      const created = db
        .prepare(
          `SELECT c.*, co.name as company_name, o.name as owner_name, o.avatar_color as owner_color
           FROM contacts c
           LEFT JOIN companies co ON co.id = c.company_id
           LEFT JOIN owners o ON o.id = c.owner_id
           WHERE c.id = ?`
        )
        .get(contactId)

      dispatchOutboundWebhooks(
        db,
        'contact.created',
        { id: contactId, email: email.trim().toLowerCase(), lifecycle_stage },
        `Contact created: ${first_name.trim()} ${last_name.trim()} (${email.trim().toLowerCase()})`
      )

      res.status(201).json(created)
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create contact'
      if (msg.includes('UNIQUE')) {
        res.status(409).json({ error: 'A contact with this email already exists' })
        return
      }
      res.status(400).json({ error: msg })
    }
  })

  router.patch('/contacts/:id', (req, res) => {
    const id = Number(req.params.id)
    const existing = db.prepare('SELECT * FROM contacts WHERE id = ?').get(id) as unknown as Contact | undefined
    if (!existing) {
      res.status(404).json({ error: 'Contact not found' })
      return
    }

    const b = req.body ?? {}

    function resolveOptionalEnum(
      raw: unknown,
      allowed: readonly string[],
      fallback: string | null | undefined,
      fieldName: string
    ): string | null {
      if (raw === undefined) return fallback ?? null
      if (raw === null) return null
      const trimmed = String(raw).trim()
      if (!trimmed) return null
      if (!allowed.includes(trimmed)) {
        throw new Error(`Invalid option for ${fieldName}: "${trimmed}"`)
      }
      return trimmed
    }

    const now = new Date().toISOString()
    try {
      const nextClientType = resolveOptionalEnum(
        b.client_type,
        CLIENT_TYPE_OPTIONS,
        existing.client_type,
        'client_type'
      )
      const nextBooksBehind = resolveOptionalEnum(
        b.books_behind,
        BOOKS_BEHIND_OPTIONS,
        existing.books_behind,
        'books_behind'
      )
      const nextSoftware = resolveOptionalEnum(
        b.current_software,
        CURRENT_SOFTWARE_OPTIONS,
        existing.current_software,
        'current_software'
      )
      const nextService = resolveOptionalEnum(
        b.primary_service,
        PRIMARY_SERVICE_OPTIONS,
        existing.primary_service,
        'primary_service'
      )
      const nextHelpMessage =
        b.help_message !== undefined
          ? b.help_message === null || !String(b.help_message).trim()
            ? null
            : String(b.help_message).trim().slice(0, 2000)
          : existing.help_message ?? null

      db.prepare(
        `UPDATE contacts SET
          first_name = ?, last_name = ?, email = ?, phone = ?, job_title = ?,
          lifecycle_stage = ?, lead_status = ?, source = ?, company_id = ?, owner_id = ?,
          client_type = ?, books_behind = ?, current_software = ?, primary_service = ?, help_message = ?,
          updated_at = ?
         WHERE id = ?`
      ).run(
        b.first_name !== undefined ? String(b.first_name).trim() : existing.first_name,
        b.last_name !== undefined ? String(b.last_name).trim() : existing.last_name,
        b.email !== undefined ? String(b.email).trim().toLowerCase() : existing.email,
        b.phone !== undefined ? String(b.phone).trim() : existing.phone,
        b.job_title !== undefined ? String(b.job_title).trim() : existing.job_title,
        b.lifecycle_stage ?? existing.lifecycle_stage,
        b.lead_status ?? existing.lead_status,
        b.source ?? existing.source,
        b.company_id !== undefined ? (b.company_id ? Number(b.company_id) : null) : existing.company_id,
        b.owner_id !== undefined ? (b.owner_id ? Number(b.owner_id) : null) : existing.owner_id,
        nextClientType,
        nextBooksBehind,
        nextSoftware,
        nextService,
        nextHelpMessage,
        now,
        id
      )

      const updated = db
        .prepare(
          `SELECT c.*, co.name as company_name, o.name as owner_name, o.avatar_color as owner_color,
                  ca.lead_type as lead_type, ca.traffic_source as traffic_source, ca.form_source as form_source
           FROM contacts c
           LEFT JOIN companies co ON co.id = c.company_id
           LEFT JOIN owners o ON o.id = c.owner_id
           LEFT JOIN contact_attributions ca ON ca.contact_id = c.id
           WHERE c.id = ?`
        )
        .get(id)
      res.json(updated)
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Update failed' })
    }
  })

  router.delete('/contacts/:id', (req, res) => {
    const id = Number(req.params.id)
    const info = db.prepare('DELETE FROM contacts WHERE id = ?').run(id)
    if (info.changes === 0) {
      res.status(404).json({ error: 'Contact not found' })
      return
    }
    res.json({ deleted: true, id })
  })

  // ==================== COMPANIES ====================
  router.get('/companies/export.csv', (_req, res) => {
    const rows = db
      .prepare(
        `SELECT co.id, co.name, co.domain, co.industry, co.employees, co.annual_revenue,
                co.city, co.country, co.lifecycle_stage, COALESCE(o.name, '') as owner, co.created_at
         FROM companies co
         LEFT JOIN owners o ON o.id = co.owner_id
         ORDER BY co.id ASC`
      )
      .all() as Array<Record<string, unknown>>
    const csv = toCsv(
      ['id', 'name', 'domain', 'industry', 'employees', 'annual_revenue', 'city', 'country', 'lifecycle_stage', 'owner', 'created_at'],
      rows
    )
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', 'attachment; filename="pulsecrm-companies.csv"')
    res.send(csv)
  })

  router.get('/companies', (req, res) => {
    const search = String(req.query.search ?? '').trim()
    const industry = String(req.query.industry ?? '').trim()

    const clauses: string[] = []
    const params: string[] = []
    if (search) {
      clauses.push('(co.name LIKE ? OR co.domain LIKE ? OR co.industry LIKE ? OR co.city LIKE ?)')
      const like = `%${search}%`
      params.push(like, like, like, like)
    }
    if (industry && industry !== 'all') {
      clauses.push('co.industry = ?')
      params.push(industry)
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
    const rows = db
      .prepare(
        `SELECT co.*,
                o.name as owner_name,
                o.avatar_color as owner_color,
                (SELECT COUNT(*) FROM contacts c WHERE c.company_id = co.id) as contact_count,
                (SELECT COUNT(*) FROM deals d WHERE d.company_id = co.id) as deal_count,
                (SELECT COALESCE(SUM(d.amount), 0) FROM deals d WHERE d.company_id = co.id AND d.stage != 'closed_lost') as total_deal_value
         FROM companies co
         LEFT JOIN owners o ON o.id = co.owner_id
         ${where}
         ORDER BY co.updated_at DESC`
      )
      .all(...params)

    res.json(rows)
  })

  router.get('/companies/:id', (req, res) => {
    const id = Number(req.params.id)
    const record = db
      .prepare(
        `SELECT co.*, o.name as owner_name, o.avatar_color as owner_color
         FROM companies co
         LEFT JOIN owners o ON o.id = co.owner_id
         WHERE co.id = ?`
      )
      .get(id) as unknown as Company | undefined

    if (!record) {
      res.status(404).json({ error: 'Company not found' })
      return
    }

    const contacts = db
      .prepare('SELECT * FROM contacts WHERE company_id = ? ORDER BY updated_at DESC')
      .all(id)
    const deals = db
      .prepare(
        `SELECT d.*, ps.label as stage_label, ps.color as stage_color, ps.probability as stage_probability
         FROM deals d
         LEFT JOIN pipeline_stages ps ON ps.key = d.stage
         WHERE d.company_id = ?
         ORDER BY d.updated_at DESC`
      )
      .all(id)
    const tickets = db
      .prepare('SELECT * FROM tickets WHERE company_id = ? ORDER BY updated_at DESC')
      .all(id)
    const tasks = db
      .prepare('SELECT * FROM tasks WHERE company_id = ? ORDER BY completed ASC, due_date ASC')
      .all(id)
    const activities = db
      .prepare(
        `SELECT a.*, o.name as owner_name, o.avatar_color as owner_color
         FROM activities a
         LEFT JOIN owners o ON o.id = a.owner_id
         WHERE a.company_id = ?
         ORDER BY a.created_at DESC`
      )
      .all(id)

    const meetings = db
      .prepare('SELECT * FROM meetings WHERE company_id = ? ORDER BY start_time DESC')
      .all(id)
    const emails = db
      .prepare('SELECT * FROM emails WHERE company_id = ? ORDER BY sent_at DESC LIMIT 10')
      .all(id)

    res.json({ record, contacts, deals, tickets, tasks, activities, meetings, emails })
  })

  router.post('/companies', (req, res) => {
    const {
      name,
      domain = '',
      industry = 'Technology',
      employees = 0,
      annual_revenue = 0,
      city = '',
      country = 'United States',
      lifecycle_stage = 'lead',
      owner_id = 1,
    } = req.body ?? {}

    if (!name?.trim()) {
      res.status(400).json({ error: 'Company name is required' })
      return
    }

    const now = new Date().toISOString()
    const result = db
      .prepare(
        `INSERT INTO companies
          (name, domain, industry, employees, annual_revenue, city, country, lifecycle_stage, owner_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        name.trim(),
        String(domain).trim().toLowerCase(),
        String(industry).trim(),
        Number(employees) || 0,
        Number(annual_revenue) || 0,
        String(city).trim(),
        String(country).trim(),
        lifecycle_stage,
        owner_id ? Number(owner_id) : 1,
        now,
        now
      )

    const companyId = Number(result.lastInsertRowid)
    const created = db
      .prepare(
        `SELECT co.*, o.name as owner_name, o.avatar_color as owner_color,
                0 as contact_count, 0 as deal_count, 0 as total_deal_value
         FROM companies co
         LEFT JOIN owners o ON o.id = co.owner_id
         WHERE co.id = ?`
      )
      .get(companyId)
    res.status(201).json(created)
  })

  router.patch('/companies/:id', (req, res) => {
    const id = Number(req.params.id)
    const existing = db.prepare('SELECT * FROM companies WHERE id = ?').get(id) as unknown as Company | undefined
    if (!existing) {
      res.status(404).json({ error: 'Company not found' })
      return
    }
    const b = req.body ?? {}
    const now = new Date().toISOString()
    db.prepare(
      `UPDATE companies SET
        name = ?, domain = ?, industry = ?, employees = ?, annual_revenue = ?,
        city = ?, country = ?, lifecycle_stage = ?, owner_id = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      b.name !== undefined ? String(b.name).trim() : existing.name,
      b.domain !== undefined ? String(b.domain).trim().toLowerCase() : existing.domain,
      b.industry ?? existing.industry,
      b.employees !== undefined ? Number(b.employees) : existing.employees,
      b.annual_revenue !== undefined ? Number(b.annual_revenue) : existing.annual_revenue,
      b.city !== undefined ? String(b.city).trim() : existing.city,
      b.country !== undefined ? String(b.country).trim() : existing.country,
      b.lifecycle_stage ?? existing.lifecycle_stage,
      b.owner_id !== undefined ? (b.owner_id ? Number(b.owner_id) : null) : existing.owner_id,
      now,
      id
    )
    const updated = db
      .prepare(
        `SELECT co.*, o.name as owner_name, o.avatar_color as owner_color
         FROM companies co
         LEFT JOIN owners o ON o.id = co.owner_id
         WHERE co.id = ?`
      )
      .get(id)
    res.json(updated)
  })

  router.delete('/companies/:id', (req, res) => {
    const id = Number(req.params.id)
    const info = db.prepare('DELETE FROM companies WHERE id = ?').run(id)
    if (info.changes === 0) {
      res.status(404).json({ error: 'Company not found' })
      return
    }
    res.json({ deleted: true, id })
  })

  // ==================== DEALS ====================
  router.get('/deals/export.csv', (_req, res) => {
    const rows = db
      .prepare(
        `SELECT d.id, d.title, d.amount, ps.label as stage, ps.probability, d.priority, d.close_date,
                COALESCE(co.name, '') as company,
                COALESCE(c.first_name || ' ' || c.last_name, '') as contact,
                COALESCE(o.name, '') as owner
         FROM deals d
         LEFT JOIN pipeline_stages ps ON ps.key = d.stage
         LEFT JOIN companies co ON co.id = d.company_id
         LEFT JOIN contacts c ON c.id = d.contact_id
         LEFT JOIN owners o ON o.id = d.owner_id
         ORDER BY d.id ASC`
      )
      .all() as Array<Record<string, unknown>>
    const csv = toCsv(
      ['id', 'title', 'amount', 'stage', 'probability', 'priority', 'close_date', 'company', 'contact', 'owner'],
      rows
    )
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', 'attachment; filename="pulsecrm-deals.csv"')
    res.send(csv)
  })

  router.get('/deals', (req, res) => {
    const search = String(req.query.search ?? '').trim()
    const stage = String(req.query.stage ?? '').trim()

    const clauses: string[] = []
    const params: string[] = []
    if (search) {
      clauses.push('(d.title LIKE ? OR co.name LIKE ? OR c.first_name LIKE ? OR c.last_name LIKE ?)')
      const like = `%${search}%`
      params.push(like, like, like, like)
    }
    if (stage && stage !== 'all') {
      clauses.push('d.stage = ?')
      params.push(stage)
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''

    const rows = db
      .prepare(
        `SELECT d.*,
                ps.label as stage_label,
                ps.probability as stage_probability,
                ps.color as stage_color,
                co.name as company_name,
                (c.first_name || ' ' || c.last_name) as contact_name,
                o.name as owner_name,
                o.avatar_color as owner_color
         FROM deals d
         LEFT JOIN pipeline_stages ps ON ps.key = d.stage
         LEFT JOIN companies co ON co.id = d.company_id
         LEFT JOIN contacts c ON c.id = d.contact_id
         LEFT JOIN owners o ON o.id = d.owner_id
         ${where}
         ORDER BY d.updated_at DESC`
      )
      .all(...params)

    res.json(rows)
  })

  router.get('/deals/:id', (req, res) => {
    const id = Number(req.params.id)
    const record = db
      .prepare(
        `SELECT d.*, ps.label as stage_label, ps.probability as stage_probability, ps.color as stage_color,
                co.name as company_name, (c.first_name || ' ' || c.last_name) as contact_name,
                o.name as owner_name, o.avatar_color as owner_color
         FROM deals d
         LEFT JOIN pipeline_stages ps ON ps.key = d.stage
         LEFT JOIN companies co ON co.id = d.company_id
         LEFT JOIN contacts c ON c.id = d.contact_id
         LEFT JOIN owners o ON o.id = d.owner_id
         WHERE d.id = ?`
      )
      .get(id) as unknown as Deal | undefined

    if (!record) {
      res.status(404).json({ error: 'Deal not found' })
      return
    }

    const company = record.company_id
      ? (db.prepare('SELECT * FROM companies WHERE id = ?').get(record.company_id) as unknown as Company)
      : null
    const contact = record.contact_id
      ? (db.prepare('SELECT * FROM contacts WHERE id = ?').get(record.contact_id) as unknown as Contact)
      : null
    const tasks = db
      .prepare('SELECT * FROM tasks WHERE deal_id = ? ORDER BY completed ASC, due_date ASC')
      .all(id)
    const activities = db
      .prepare(
        `SELECT a.*, o.name as owner_name, o.avatar_color as owner_color
         FROM activities a
         LEFT JOIN owners o ON o.id = a.owner_id
         WHERE a.deal_id = ?
         ORDER BY a.created_at DESC`
      )
      .all(id)

    res.json({ record, company, contact, tasks, activities })
  })

  router.post('/deals', (req, res) => {
    const {
      title,
      amount = 0,
      stage = 'appointment_scheduled',
      priority = 'medium',
      close_date = addDaysIso(30),
      company_id = null,
      contact_id = null,
      owner_id = 1,
    } = req.body ?? {}

    if (!title?.trim()) {
      res.status(400).json({ error: 'Deal title is required' })
      return
    }

    const now = new Date().toISOString()
    const result = db
      .prepare(
        `INSERT INTO deals
          (title, amount, stage, priority, close_date, company_id, contact_id, owner_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        title.trim(),
        Number(amount) || 0,
        stage,
        priority,
        close_date,
        company_id ? Number(company_id) : null,
        contact_id ? Number(contact_id) : null,
        owner_id ? Number(owner_id) : 1,
        now,
        now
      )

    const dealId = Number(result.lastInsertRowid)
    db.prepare(
      `INSERT INTO activities (type, subject, body, contact_id, company_id, deal_id, owner_id, created_at)
       VALUES ('deal_stage', 'Deal Created', ?, ?, ?, ?, ?, ?)`
    ).run(
      `Created deal "${title.trim()}" valued at $${(Number(amount) || 0).toLocaleString()}.`,
      contact_id ? Number(contact_id) : null,
      company_id ? Number(company_id) : null,
      dealId,
      owner_id ? Number(owner_id) : 1,
      now
    )

    const created = db
      .prepare(
        `SELECT d.*, ps.label as stage_label, ps.probability as stage_probability, ps.color as stage_color,
                co.name as company_name, (c.first_name || ' ' || c.last_name) as contact_name,
                o.name as owner_name, o.avatar_color as owner_color
         FROM deals d
         LEFT JOIN pipeline_stages ps ON ps.key = d.stage
         LEFT JOIN companies co ON co.id = d.company_id
         LEFT JOIN contacts c ON c.id = d.contact_id
         LEFT JOIN owners o ON o.id = d.owner_id
         WHERE d.id = ?`
      )
      .get(dealId)
    res.status(201).json(created)
  })

  router.patch('/deals/:id', (req, res) => {
    const id = Number(req.params.id)
    const existing = db.prepare('SELECT * FROM deals WHERE id = ?').get(id) as unknown as Deal | undefined
    if (!existing) {
      res.status(404).json({ error: 'Deal not found' })
      return
    }

    const b = req.body ?? {}
    const now = new Date().toISOString()
    const nextStage = b.stage ?? existing.stage
    const nextTitle = b.title !== undefined ? String(b.title).trim() : existing.title
    const nextAmount = b.amount !== undefined ? Number(b.amount) : existing.amount
    const nextCompanyId = b.company_id !== undefined ? (b.company_id ? Number(b.company_id) : null) : existing.company_id
    const nextContactId = b.contact_id !== undefined ? (b.contact_id ? Number(b.contact_id) : null) : existing.contact_id
    const nextOwnerId = b.owner_id !== undefined ? (b.owner_id ? Number(b.owner_id) : null) : existing.owner_id

    db.prepare(
      `UPDATE deals SET
        title = ?, amount = ?, stage = ?, priority = ?, close_date = ?,
        company_id = ?, contact_id = ?, owner_id = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      nextTitle,
      nextAmount,
      nextStage,
      b.priority ?? existing.priority,
      b.close_date ?? existing.close_date,
      nextCompanyId,
      nextContactId,
      nextOwnerId,
      now,
      id
    )

    if (nextStage !== existing.stage) {
      const stageRow = db
        .prepare('SELECT label FROM pipeline_stages WHERE key = ?')
        .get(nextStage) as { label: string } | undefined
      const stageLabel = stageRow?.label ?? nextStage
      db.prepare(
        `INSERT INTO activities (type, subject, body, contact_id, company_id, deal_id, owner_id, created_at)
         VALUES ('deal_stage', ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        `Deal moved to ${stageLabel}`,
        `${nextTitle} ($${nextAmount.toLocaleString()}) transitioned to ${stageLabel}.`,
        nextContactId,
        nextCompanyId,
        id,
        nextOwnerId ?? 1,
        now
      )

      // Auto-trigger any active deal_stage workflow matching this stage
      const matchingWorkflows = db
        .prepare(
          `SELECT * FROM workflows WHERE is_active = 1 AND trigger_type = 'deal_stage' AND trigger_value = ?`
        )
        .all(nextStage) as unknown as Workflow[]
      for (const wf of matchingWorkflows) {
        if (wf.action_type === 'create_task') {
          db.prepare(
            `INSERT INTO tasks (title, type, priority, due_date, completed, contact_id, company_id, deal_id, owner_id, created_at)
             VALUES (?, 'todo', 'high', ?, 0, ?, ?, ?, ?, ?)`
          ).run(
            `${wf.action_config || wf.name} — ${nextTitle}`,
            addDaysIso(1),
            nextContactId,
            nextCompanyId,
            id,
            nextOwnerId ?? 1,
            now
          )
        }
        db.prepare(
          `INSERT INTO workflow_runs (workflow_id, affected_count, summary, executed_at)
           VALUES (?, 1, ?, ?)`
        ).run(wf.id, `Auto-triggered on deal "${nextTitle}" moving to ${stageLabel}.`, now)
        db.prepare(`UPDATE workflows SET run_count = run_count + 1, last_run_at = ? WHERE id = ?`).run(
          now,
          wf.id
        )
      }

      dispatchOutboundWebhooks(
        db,
        'deal.stage_changed',
        { id, title: nextTitle, amount: nextAmount, stage: nextStage, stage_label: stageLabel },
        `${nextTitle} -> ${stageLabel} ($${nextAmount.toLocaleString()})`
      )
    }

    const updated = db
      .prepare(
        `SELECT d.*, ps.label as stage_label, ps.probability as stage_probability, ps.color as stage_color,
                co.name as company_name, (c.first_name || ' ' || c.last_name) as contact_name,
                o.name as owner_name, o.avatar_color as owner_color
         FROM deals d
         LEFT JOIN pipeline_stages ps ON ps.key = d.stage
         LEFT JOIN companies co ON co.id = d.company_id
         LEFT JOIN contacts c ON c.id = d.contact_id
         LEFT JOIN owners o ON o.id = d.owner_id
         WHERE d.id = ?`
      )
      .get(id)
    res.json(updated)
  })

  router.delete('/deals/:id', (req, res) => {
    const id = Number(req.params.id)
    const info = db.prepare('DELETE FROM deals WHERE id = ?').run(id)
    if (info.changes === 0) {
      res.status(404).json({ error: 'Deal not found' })
      return
    }
    res.json({ deleted: true, id })
  })

  // ==================== TICKETS ====================
  router.get('/tickets', (req, res) => {
    const search = String(req.query.search ?? '').trim()
    const status = String(req.query.status ?? '').trim()
    const priority = String(req.query.priority ?? '').trim()

    const clauses: string[] = []
    const params: string[] = []
    if (search) {
      clauses.push('(t.subject LIKE ? OR t.description LIKE ? OR co.name LIKE ?)')
      const like = `%${search}%`
      params.push(like, like, like)
    }
    if (status && status !== 'all') {
      clauses.push('t.status = ?')
      params.push(status)
    }
    if (priority && priority !== 'all') {
      clauses.push('t.priority = ?')
      params.push(priority)
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''

    const rows = db
      .prepare(
        `SELECT t.*,
                co.name as company_name,
                (c.first_name || ' ' || c.last_name) as contact_name,
                o.name as owner_name,
                o.avatar_color as owner_color
         FROM tickets t
         LEFT JOIN companies co ON co.id = t.company_id
         LEFT JOIN contacts c ON c.id = t.contact_id
         LEFT JOIN owners o ON o.id = t.owner_id
         ${where}
         ORDER BY t.updated_at DESC`
      )
      .all(...params)

    res.json(rows)
  })

  router.get('/tickets/:id', (req, res) => {
    const id = Number(req.params.id)
    const record = db
      .prepare(
        `SELECT t.*, co.name as company_name, (c.first_name || ' ' || c.last_name) as contact_name,
                o.name as owner_name, o.avatar_color as owner_color
         FROM tickets t
         LEFT JOIN companies co ON co.id = t.company_id
         LEFT JOIN contacts c ON c.id = t.contact_id
         LEFT JOIN owners o ON o.id = t.owner_id
         WHERE t.id = ?`
      )
      .get(id) as unknown as Ticket | undefined

    if (!record) {
      res.status(404).json({ error: 'Ticket not found' })
      return
    }
    const company = record.company_id
      ? (db.prepare('SELECT * FROM companies WHERE id = ?').get(record.company_id) as unknown as Company)
      : null
    const contact = record.contact_id
      ? (db.prepare('SELECT * FROM contacts WHERE id = ?').get(record.contact_id) as unknown as Contact)
      : null
    const activities = db
      .prepare(
        `SELECT a.*, o.name as owner_name, o.avatar_color as owner_color
         FROM activities a
         LEFT JOIN owners o ON o.id = a.owner_id
         WHERE a.ticket_id = ?
         ORDER BY a.created_at DESC`
      )
      .all(id)

    res.json({ record, company, contact, activities })
  })

  router.post('/tickets', (req, res) => {
    const {
      subject,
      description = '',
      status = 'new',
      priority = 'medium',
      category = 'General Inquiry',
      company_id = null,
      contact_id = null,
      owner_id = 4,
    } = req.body ?? {}

    if (!subject?.trim()) {
      res.status(400).json({ error: 'Ticket subject is required' })
      return
    }

    const now = new Date().toISOString()
    const result = db
      .prepare(
        `INSERT INTO tickets
          (subject, description, status, priority, category, company_id, contact_id, owner_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        subject.trim(),
        String(description).trim(),
        status,
        priority,
        category,
        company_id ? Number(company_id) : null,
        contact_id ? Number(contact_id) : null,
        owner_id ? Number(owner_id) : 4,
        now,
        now
      )
    const ticketId = Number(result.lastInsertRowid)
    const created = db
      .prepare(
        `SELECT t.*, co.name as company_name, (c.first_name || ' ' || c.last_name) as contact_name,
                o.name as owner_name, o.avatar_color as owner_color
         FROM tickets t
         LEFT JOIN companies co ON co.id = t.company_id
         LEFT JOIN contacts c ON c.id = t.contact_id
         LEFT JOIN owners o ON o.id = t.owner_id
         WHERE t.id = ?`
      )
      .get(ticketId)
    dispatchOutboundWebhooks(
      db,
      'ticket.created',
      { id: ticketId, subject: subject.trim(), priority, category },
      `Ticket #${ticketId} created: ${subject.trim()} (${priority})`
    )
    res.status(201).json(created)
  })

  router.patch('/tickets/:id', (req, res) => {
    const id = Number(req.params.id)
    const existing = db.prepare('SELECT * FROM tickets WHERE id = ?').get(id) as unknown as Ticket | undefined
    if (!existing) {
      res.status(404).json({ error: 'Ticket not found' })
      return
    }
    const b = req.body ?? {}
    const now = new Date().toISOString()
    db.prepare(
      `UPDATE tickets SET
        subject = ?, description = ?, status = ?, priority = ?, category = ?,
        company_id = ?, contact_id = ?, owner_id = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      b.subject !== undefined ? String(b.subject).trim() : existing.subject,
      b.description !== undefined ? String(b.description).trim() : existing.description,
      b.status ?? existing.status,
      b.priority ?? existing.priority,
      b.category ?? existing.category,
      b.company_id !== undefined ? (b.company_id ? Number(b.company_id) : null) : existing.company_id,
      b.contact_id !== undefined ? (b.contact_id ? Number(b.contact_id) : null) : existing.contact_id,
      b.owner_id !== undefined ? (b.owner_id ? Number(b.owner_id) : null) : existing.owner_id,
      now,
      id
    )
    const updated = db
      .prepare(
        `SELECT t.*, co.name as company_name, (c.first_name || ' ' || c.last_name) as contact_name,
                o.name as owner_name, o.avatar_color as owner_color
         FROM tickets t
         LEFT JOIN companies co ON co.id = t.company_id
         LEFT JOIN contacts c ON c.id = t.contact_id
         LEFT JOIN owners o ON o.id = t.owner_id
         WHERE t.id = ?`
      )
      .get(id)
    res.json(updated)
  })

  router.delete('/tickets/:id', (req, res) => {
    const id = Number(req.params.id)
    const info = db.prepare('DELETE FROM tickets WHERE id = ?').run(id)
    if (info.changes === 0) {
      res.status(404).json({ error: 'Ticket not found' })
      return
    }
    res.json({ deleted: true, id })
  })

  // ==================== TASKS ====================
  router.get('/tasks', (req, res) => {
    const filter = String(req.query.filter ?? 'all')
    const today = todayIso()
    let where = ''
    const params: string[] = []

    if (filter === 'today') {
      where = 'WHERE t.completed = 0 AND t.due_date = ?'
      params.push(today)
    } else if (filter === 'overdue') {
      where = 'WHERE t.completed = 0 AND t.due_date < ?'
      params.push(today)
    } else if (filter === 'completed') {
      where = 'WHERE t.completed = 1'
    } else if (filter === 'open') {
      where = 'WHERE t.completed = 0'
    }

    const rows = db
      .prepare(
        `SELECT t.*,
                (c.first_name || ' ' || c.last_name) as contact_name,
                co.name as company_name,
                d.title as deal_title,
                o.name as owner_name
         FROM tasks t
         LEFT JOIN contacts c ON c.id = t.contact_id
         LEFT JOIN companies co ON co.id = t.company_id
         LEFT JOIN deals d ON d.id = t.deal_id
         LEFT JOIN owners o ON o.id = t.owner_id
         ${where}
         ORDER BY t.completed ASC, t.due_date ASC`
      )
      .all(...params)

    res.json(rows)
  })

  router.post('/tasks', (req, res) => {
    const {
      title,
      type = 'todo',
      priority = 'medium',
      due_date = todayIso(),
      contact_id = null,
      company_id = null,
      deal_id = null,
      owner_id = 1,
    } = req.body ?? {}

    if (!title?.trim()) {
      res.status(400).json({ error: 'Task title is required' })
      return
    }

    const now = new Date().toISOString()
    const result = db
      .prepare(
        `INSERT INTO tasks
          (title, type, priority, due_date, completed, contact_id, company_id, deal_id, owner_id, created_at)
         VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`
      )
      .run(
        title.trim(),
        type,
        priority,
        due_date,
        contact_id ? Number(contact_id) : null,
        company_id ? Number(company_id) : null,
        deal_id ? Number(deal_id) : null,
        owner_id ? Number(owner_id) : 1,
        now
      )

    const taskId = Number(result.lastInsertRowid)
    const created = db
      .prepare(
        `SELECT t.*,
                (c.first_name || ' ' || c.last_name) as contact_name,
                co.name as company_name,
                d.title as deal_title,
                o.name as owner_name
         FROM tasks t
         LEFT JOIN contacts c ON c.id = t.contact_id
         LEFT JOIN companies co ON co.id = t.company_id
         LEFT JOIN deals d ON d.id = t.deal_id
         LEFT JOIN owners o ON o.id = t.owner_id
         WHERE t.id = ?`
      )
      .get(taskId)
    res.status(201).json(created)
  })

  router.patch('/tasks/:id', (req, res) => {
    const id = Number(req.params.id)
    const existing = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as unknown as Task | undefined
    if (!existing) {
      res.status(404).json({ error: 'Task not found' })
      return
    }
    const b = req.body ?? {}
    db.prepare(
      `UPDATE tasks SET
        title = ?, type = ?, priority = ?, due_date = ?, completed = ?, owner_id = ?
       WHERE id = ?`
    ).run(
      b.title !== undefined ? String(b.title).trim() : existing.title,
      b.type ?? existing.type,
      b.priority ?? existing.priority,
      b.due_date ?? existing.due_date,
      b.completed !== undefined ? (b.completed ? 1 : 0) : existing.completed,
      b.owner_id !== undefined ? (b.owner_id ? Number(b.owner_id) : null) : existing.owner_id,
      id
    )
    const updated = db
      .prepare(
        `SELECT t.*,
                (c.first_name || ' ' || c.last_name) as contact_name,
                co.name as company_name,
                d.title as deal_title,
                o.name as owner_name
         FROM tasks t
         LEFT JOIN contacts c ON c.id = t.contact_id
         LEFT JOIN companies co ON co.id = t.company_id
         LEFT JOIN deals d ON d.id = t.deal_id
         LEFT JOIN owners o ON o.id = t.owner_id
         WHERE t.id = ?`
      )
      .get(id)
    res.json(updated)
  })

  router.delete('/tasks/:id', (req, res) => {
    const id = Number(req.params.id)
    const info = db.prepare('DELETE FROM tasks WHERE id = ?').run(id)
    if (info.changes === 0) {
      res.status(404).json({ error: 'Task not found' })
      return
    }
    res.json({ deleted: true, id })
  })

  // ==================== ACTIVITIES ====================
  router.get('/activities', (req, res) => {
    const limit = Math.min(100, Number(req.query.limit ?? 30) || 30)
    const rows = db
      .prepare(
        `SELECT a.*,
                (c.first_name || ' ' || c.last_name) as contact_name,
                co.name as company_name,
                d.title as deal_title,
                o.name as owner_name,
                o.avatar_color as owner_color
         FROM activities a
         LEFT JOIN contacts c ON c.id = a.contact_id
         LEFT JOIN companies co ON co.id = a.company_id
         LEFT JOIN deals d ON d.id = a.deal_id
         LEFT JOIN owners o ON o.id = a.owner_id
         ORDER BY a.created_at DESC
         LIMIT ?`
      )
      .all(limit)
    res.json(rows)
  })

  router.post('/activities', (req, res) => {
    const {
      type = 'note',
      subject,
      body = '',
      contact_id = null,
      company_id = null,
      deal_id = null,
      ticket_id = null,
      owner_id = 1,
    } = req.body ?? {}

    if (!subject?.trim()) {
      res.status(400).json({ error: 'Activity subject is required' })
      return
    }

    const now = new Date().toISOString()
    const result = db
      .prepare(
        `INSERT INTO activities
          (type, subject, body, contact_id, company_id, deal_id, ticket_id, owner_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        type,
        subject.trim(),
        String(body).trim(),
        contact_id ? Number(contact_id) : null,
        company_id ? Number(company_id) : null,
        deal_id ? Number(deal_id) : null,
        ticket_id ? Number(ticket_id) : null,
        owner_id ? Number(owner_id) : 1,
        now
      )

    const created = db
      .prepare(
        `SELECT a.*, o.name as owner_name, o.avatar_color as owner_color
         FROM activities a
         LEFT JOIN owners o ON o.id = a.owner_id
         WHERE a.id = ?`
      )
      .get(Number(result.lastInsertRowid))
    res.status(201).json(created)
  })

  router.delete('/activities/:id', (req, res) => {
    const id = Number(req.params.id)
    const info = db.prepare('DELETE FROM activities WHERE id = ?').run(id)
    if (info.changes === 0) {
      res.status(404).json({ error: 'Activity not found' })
      return
    }
    res.json({ deleted: true, id })
  })

  // ==================== MARKETING CAMPAIGNS ====================
  router.get('/campaigns', (_req, res) => {
    const rows = db.prepare('SELECT * FROM campaigns ORDER BY created_at DESC').all()
    res.json(rows)
  })

  router.post('/campaigns', (req, res) => {
    const { name, subject, body = '', segment = 'all', status = 'draft' } = req.body ?? {}
    if (!name?.trim() || !subject?.trim()) {
      res.status(400).json({ error: 'Campaign name and email subject are required' })
      return
    }
    const now = new Date().toISOString()
    const result = db
      .prepare(
        `INSERT INTO campaigns (name, subject, body, segment, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(name.trim(), subject.trim(), String(body).trim(), segment, status, now)
    const created = db
      .prepare('SELECT * FROM campaigns WHERE id = ?')
      .get(Number(result.lastInsertRowid))
    res.status(201).json(created)
  })

  router.post('/campaigns/:id/send', (req, res) => {
    const id = Number(req.params.id)
    const campaign = db.prepare('SELECT * FROM campaigns WHERE id = ?').get(id) as unknown as Campaign | undefined
    if (!campaign) {
      res.status(404).json({ error: 'Campaign not found' })
      return
    }

    const targets =
      campaign.segment === 'all'
        ? (db.prepare('SELECT * FROM contacts').all() as unknown as Contact[])
        : (db
            .prepare('SELECT * FROM contacts WHERE lifecycle_stage = ?')
            .all(campaign.segment) as unknown as Contact[])

    const sentCount = targets.length
    const openCount = sentCount > 0 ? Math.max(1, Math.round(sentCount * 0.62)) : 0
    const clickCount = sentCount > 0 ? Math.max(1, Math.round(sentCount * 0.24)) : 0
    const replyCount = sentCount > 0 ? Math.max(0, Math.round(sentCount * 0.08)) : 0
    const now = new Date().toISOString()

    db.prepare(
      `UPDATE campaigns
       SET status = 'sent', sent_count = ?, open_count = ?, click_count = ?, reply_count = ?, sent_at = ?
       WHERE id = ?`
    ).run(sentCount, openCount, clickCount, replyCount, now, id)

    const insertAct = db.prepare(
      `INSERT INTO activities (type, subject, body, contact_id, company_id, owner_id, created_at)
       VALUES ('campaign', ?, ?, ?, ?, 3, ?)`
    )
    for (const c of targets) {
      insertAct.run(
        `Campaign Sent: ${campaign.name}`,
        `Email subject: "${campaign.subject}"`,
        c.id,
        c.company_id ?? null,
        now
      )
    }

    const updated = db.prepare('SELECT * FROM campaigns WHERE id = ?').get(id)
    res.json({ campaign: updated, targetedContacts: sentCount })
  })

  router.delete('/campaigns/:id', (req, res) => {
    const id = Number(req.params.id)
    const info = db.prepare('DELETE FROM campaigns WHERE id = ?').run(id)
    if (info.changes === 0) {
      res.status(404).json({ error: 'Campaign not found' })
      return
    }
    res.json({ deleted: true, id })
  })

  // ==================== AUTOMATION WORKFLOWS ====================
  router.get('/workflows', (_req, res) => {
    const workflows = db
      .prepare('SELECT * FROM workflows ORDER BY created_at DESC')
      .all() as unknown as Workflow[]
    const getRuns = db.prepare(
      'SELECT * FROM workflow_runs WHERE workflow_id = ? ORDER BY executed_at DESC LIMIT 5'
    )
    const hydrated = workflows.map((w) => ({
      ...w,
      recent_runs: getRuns.all(w.id) as unknown as WorkflowRun[],
    }))
    res.json(hydrated)
  })

  router.post('/workflows', (req, res) => {
    const {
      name,
      description = '',
      trigger_type = 'contact_lifecycle',
      trigger_value = 'mql',
      action_type = 'create_task',
      action_config = 'Follow up with lead',
      is_active = 1,
    } = req.body ?? {}

    if (!name?.trim()) {
      res.status(400).json({ error: 'Workflow name is required' })
      return
    }
    const now = new Date().toISOString()
    const result = db
      .prepare(
        `INSERT INTO workflows
          (name, description, trigger_type, trigger_value, action_type, action_config, is_active, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        name.trim(),
        String(description).trim(),
        trigger_type,
        trigger_value,
        action_type,
        String(action_config).trim(),
        is_active ? 1 : 0,
        now
      )
    const created = db
      .prepare('SELECT * FROM workflows WHERE id = ?')
      .get(Number(result.lastInsertRowid)) as unknown as Workflow
    res.status(201).json({ ...created, recent_runs: [] })
  })

  router.patch('/workflows/:id', (req, res) => {
    const id = Number(req.params.id)
    const existing = db.prepare('SELECT * FROM workflows WHERE id = ?').get(id) as unknown as Workflow | undefined
    if (!existing) {
      res.status(404).json({ error: 'Workflow not found' })
      return
    }
    const b = req.body ?? {}
    db.prepare(
      `UPDATE workflows SET
        name = ?, description = ?, trigger_type = ?, trigger_value = ?,
        action_type = ?, action_config = ?, is_active = ?
       WHERE id = ?`
    ).run(
      b.name !== undefined ? String(b.name).trim() : existing.name,
      b.description !== undefined ? String(b.description).trim() : existing.description,
      b.trigger_type ?? existing.trigger_type,
      b.trigger_value ?? existing.trigger_value,
      b.action_type ?? existing.action_type,
      b.action_config !== undefined ? String(b.action_config).trim() : existing.action_config,
      b.is_active !== undefined ? (b.is_active ? 1 : 0) : existing.is_active,
      id
    )
    const updated = db.prepare('SELECT * FROM workflows WHERE id = ?').get(id) as unknown as Workflow
    const runs = db
      .prepare('SELECT * FROM workflow_runs WHERE workflow_id = ? ORDER BY executed_at DESC LIMIT 5')
      .all(id)
    res.json({ ...updated, recent_runs: runs })
  })

  router.post('/workflows/:id/run', (req, res) => {
    const id = Number(req.params.id)
    const workflow = db.prepare('SELECT * FROM workflows WHERE id = ?').get(id) as unknown as Workflow | undefined
    if (!workflow) {
      res.status(404).json({ error: 'Workflow not found' })
      return
    }
    const result = executeWorkflow(workflow)
    const updated = db.prepare('SELECT * FROM workflows WHERE id = ?').get(id) as unknown as Workflow
    const recent_runs = db
      .prepare('SELECT * FROM workflow_runs WHERE workflow_id = ? ORDER BY executed_at DESC LIMIT 5')
      .all(id)
    res.json({
      ...result,
      workflow: { ...updated, recent_runs },
    })
  })

  router.delete('/workflows/:id', (req, res) => {
    const id = Number(req.params.id)
    const info = db.prepare('DELETE FROM workflows WHERE id = ?').run(id)
    if (info.changes === 0) {
      res.status(404).json({ error: 'Workflow not found' })
      return
    }
    res.json({ deleted: true, id })
  })

  // ==================== ADMIN ====================
  router.post('/admin/clear-all', (req, res) => {
    initializeCleanWorkspace(db, true)
    logAudit(db, {
      actorName: 'Admin',
      action: 'admin.clear_all',
      resourceType: 'workspace',
      details: 'Cleared all CRM records and reset integrations to disconnected clean state',
      ipAddress: req.ip || '',
    })
    res.json({ cleared: true, message: 'All dummy data cleared. Workspace is now clean.' })
  })

  router.post('/admin/reset-demo', (req, res) => {
    seedDatabase(db, true)
    logAudit(db, {
      actorName: 'Admin',
      action: 'admin.reset_demo',
      resourceType: 'workspace',
      details: 'Workspace re-seeded to default demo dataset',
      ipAddress: req.ip || '',
    })
    res.json({ reset: true, message: 'Demo workspace re-seeded successfully.' })
  })

  return router
}

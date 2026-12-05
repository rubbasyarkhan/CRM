import crypto from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { generateWebhookSecret, hashPassword, setWorkspaceSetting } from './security.ts'

function daysFromToday(offsetDays: number): string {
  const d = new Date()
  d.setDate(d.getDate() + offsetDays)
  return d.toISOString().slice(0, 10)
}

function isoHoursAgo(hoursAgo: number): string {
  const d = new Date(Date.now() - hoursAgo * 3600 * 1000)
  return d.toISOString()
}

function monthsAgoDate(monthsAgo: number, day = 15): string {
  const d = new Date()
  d.setMonth(d.getMonth() - monthsAgo)
  d.setDate(Math.min(day, 28))
  return d.toISOString().slice(0, 10)
}

const HUBSPOT_INTEGRATIONS = [
  [
    'gmail',
    'Gmail & Google Workspace',
    'email_calendar',
    'Two-way inbox sync, automatic contact email logging, and open/click tracking directly on CRM timelines.',
    'oauth2',
    'connected',
    JSON.stringify({ account_email: 'rubbas@pulsecrm.io', sync_direction: 'two_way' }),
    18,
  ],
  [
    'google_calendar',
    'Google Calendar',
    'email_calendar',
    'Sync customer meetings automatically to contact & deal timelines and share booking availability.',
    'oauth2',
    'disconnected',
    '{}',
    0,
  ],
  [
    'microsoft_365',
    'Microsoft 365 / Outlook',
    'email_calendar',
    'Connect Outlook email and Exchange calendars for enterprise sales rep activity capture.',
    'oauth2',
    'disconnected',
    '{}',
    0,
  ],
  [
    'calendly',
    'Calendly',
    'email_calendar',
    'Auto-create contacts, schedule meetings, and log discovery calls whenever a prospect books time.',
    'webhook',
    'disconnected',
    '{}',
    0,
  ],
  [
    'slack',
    'Slack',
    'messaging',
    'Send real-time channel alerts when deals move to Contract Sent, close won, or urgent tickets arrive.',
    'webhook',
    'connected',
    JSON.stringify({ channel: '#revenue-alerts', events: 'deal.stage_changed,ticket.urgent' }),
    24,
  ],
  [
    'zoom',
    'Zoom Meetings',
    'messaging',
    'Auto-attach Zoom video links to CRM meetings and log call attendance on contact records.',
    'oauth2',
    'disconnected',
    '{}',
    0,
  ],
  [
    'twilio',
    'Twilio SMS & Voice',
    'messaging',
    'Send SMS follow-ups, record outbound sales calls, and log transcripts directly to contact timelines.',
    'api_key',
    'disconnected',
    '{}',
    0,
  ],
  [
    'stripe',
    'Stripe Billing',
    'commerce',
    'Sync subscription MRR, customer invoices, and failed payment alerts directly to Company accounts.',
    'api_key',
    'connected',
    JSON.stringify({ mode: 'live', sync_invoices: 'true' }),
    12,
  ],
  [
    'shopify',
    'Shopify',
    'commerce',
    'Import e-commerce customers, orders, lifetime value (LTV), and abandoned cart triggers.',
    'oauth2',
    'disconnected',
    '{}',
    0,
  ],
  [
    'docusign',
    'DocuSign eSignature',
    'commerce',
    'Send MSA/order forms automatically when deals reach Contract Sent and track signature status.',
    'oauth2',
    'disconnected',
    '{}',
    0,
  ],
  [
    'typeform',
    'Typeform',
    'marketing',
    'Map interactive form submissions directly into CRM Contacts with source attribution and MQL routing.',
    'webhook',
    'disconnected',
    '{}',
    0,
  ],
  [
    'google_ads',
    'Google Ads',
    'marketing',
    'Sync lead form extensions, campaign UTM attribution, and closed-won offline conversion events.',
    'oauth2',
    'disconnected',
    '{}',
    0,
  ],
  [
    'linkedin_ads',
    'LinkedIn Ads',
    'marketing',
    'Capture B2B Lead Gen Forms automatically and sync CRM lifecycle stages back to matched audiences.',
    'oauth2',
    'disconnected',
    '{}',
    0,
  ],
  [
    'zapier',
    'Zapier & Make',
    'developer',
    'Connect PulseCRM to 6,000+ apps using scoped REST API keys and HMAC-signed outbound webhooks.',
    'api_key',
    'disconnected',
    '{}',
    0,
  ],
  [
    'jira',
    'Jira Software',
    'developer',
    'Escalate Service Hub support tickets into Jira engineering issues with synced status updates.',
    'oauth2',
    'disconnected',
    '{}',
    0,
  ],
  [
    'github',
    'GitHub',
    'developer',
    'Link engineering issues, pull requests, and customer release milestones to accounts and tickets.',
    'oauth2',
    'disconnected',
    '{}',
    0,
  ],
] as const

export function ensureSecurityAndIntegrationsSeeded(db: DatabaseSync): void {
  // Ensure default workspace settings exist
  const hasToken = db
    .prepare(`SELECT value FROM workspace_settings WHERE key = 'inbound_webhook_token'`)
    .get() as { value: string } | undefined
  if (!hasToken) {
    setWorkspaceSetting(
      db,
      'inbound_webhook_token',
      `inb_${crypto.randomBytes(16).toString('hex')}`
    )
  }
  const hasEnforce = db
    .prepare(`SELECT value FROM workspace_settings WHERE key = 'enforce_auth'`)
    .get() as { value: string } | undefined
  if (!hasEnforce) {
    setWorkspaceSetting(db, 'enforce_auth', '0')
  }

  // Ensure existing owners have a password hash & rbac_role
  const ownersWithoutPwd = db
    .prepare(`SELECT id, email FROM owners WHERE password_hash = '' OR password_hash IS NULL`)
    .all() as Array<{ id: number; email: string }>
  if (ownersWithoutPwd.length > 0) {
    const defaultHash = hashPassword('demo1234')
    const updateOwner = db.prepare(
      `UPDATE owners SET password_hash = ?, rbac_role = ? WHERE id = ?`
    )
    for (const o of ownersWithoutPwd) {
      const rbac = o.id === 1 ? 'admin' : o.id <= 3 ? 'manager' : 'rep'
      updateOwner.run(defaultHash, rbac, o.id)
    }
  }

  // Ensure all 16 HubSpot ecosystem connectors exist
  const existingIntegrations = (
    db.prepare('SELECT COUNT(*) as c FROM integrations').get() as { c: number }
  ).c
  if (existingIntegrations === 0) {
    const insertInt = db.prepare(`
      INSERT OR IGNORE INTO integrations
        (slug, name, category, description, auth_type, status, config_json, sync_count, last_synced_at, connected_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    for (const [slug, name, category, description, authType, status, configJson, syncCount] of HUBSPOT_INTEGRATIONS) {
      const syncedAt = status === 'connected' ? isoHoursAgo(1) : null
      const connectedAt = status === 'connected' ? isoHoursAgo(48) : null
      insertInt.run(
        slug,
        name,
        category,
        description,
        authType,
        status,
        configJson,
        syncCount,
        syncedAt,
        connectedAt,
        isoHoursAgo(1)
      )
    }
  }

  // Seed 1 sample outbound webhook if none exist
  const existingWebhooks = (
    db.prepare('SELECT COUNT(*) as c FROM webhooks').get() as { c: number }
  ).c
  if (existingWebhooks === 0) {
    const secret = generateWebhookSecret()
    const res = db
      .prepare(
        `INSERT INTO webhooks (name, target_url, events, signing_secret, is_active, delivery_count, last_status, last_triggered_at, created_at)
         VALUES (?, ?, ?, ?, 1, 2, 200, ?, ?)`
      )
      .run(
        'RevOps Event Stream (Zapier)',
        'https://hooks.zapier.com/hooks/catch/pulsecrm-demo/',
        'contact.created,deal.stage_changed,ticket.created',
        secret,
        isoHoursAgo(2),
        isoHoursAgo(72)
      )
    const whId = Number(res.lastInsertRowid)
    const insertDel = db.prepare(
      `INSERT INTO webhook_deliveries (webhook_id, event_name, payload_summary, signature, status_code, success, response_note, delivered_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    insertDel.run(
      whId,
      'deal.stage_changed',
      'Meridian Enterprise CRM Rollout -> Contract Sent ($185,000)',
      'sha256=demo_verified_signature',
      200,
      1,
      'Delivered (200 OK)',
      isoHoursAgo(2)
    )
    insertDel.run(
      whId,
      'contact.created',
      'Nadia Bennani (nadia@helioshealth.io)',
      'sha256=demo_verified_signature',
      200,
      1,
      'Delivered (200 OK)',
      isoHoursAgo(18)
    )
  }

  // Seed initial security audit log entry if empty
  const existingAudit = (
    db.prepare('SELECT COUNT(*) as c FROM audit_logs').get() as { c: number }
  ).c
  if (existingAudit === 0) {
    db.prepare(
      `INSERT INTO audit_logs (actor_id, actor_name, action, resource_type, resource_id, details, ip_address, created_at)
       VALUES (1, 'Rubbas Yar Khan', 'workspace.initialized', 'workspace', '1', 'Security hardening, RBAC roles, and 16 ecosystem connectors initialized.', '127.0.0.1', ?)`
    ).run(isoHoursAgo(2))
  }
}

export function seedDatabase(db: DatabaseSync, force = false): void {
  const existingOwners = db
    .prepare('SELECT COUNT(*) as count FROM owners')
    .get() as { count: number }

  if (existingOwners.count > 0 && !force) {
    ensureSecurityAndIntegrationsSeeded(db)
    return
  }

  db.exec('PRAGMA foreign_keys = OFF;')
  db.exec(`
    DELETE FROM webhook_deliveries;
    DELETE FROM webhooks;
    DELETE FROM integrations;
    DELETE FROM audit_logs;
    DELETE FROM api_keys;
    DELETE FROM sessions;
    DELETE FROM workspace_settings;
    DELETE FROM workflow_runs;
    DELETE FROM workflows;
    DELETE FROM campaigns;
    DELETE FROM activities;
    DELETE FROM tasks;
    DELETE FROM tickets;
    DELETE FROM deals;
    DELETE FROM contacts;
    DELETE FROM companies;
    DELETE FROM pipeline_stages;
    DELETE FROM owners;
    DELETE FROM sqlite_sequence;
  `)
  db.exec('PRAGMA foreign_keys = ON;')

  const defaultHash = hashPassword('demo1234')
  const insertOwner = db.prepare(
    'INSERT INTO owners (name, email, role, avatar_color, password_hash, rbac_role) VALUES (?, ?, ?, ?, ?, ?)'
  )
  const owners = [
    ['Rubbas Yar Khan', 'rubbas@pulsecrm.io', 'VP of Revenue', '#ff5c35', defaultHash, 'admin'],
    ['Elena Rostova', 'elena@pulsecrm.io', 'Enterprise AE', '#0091ae', defaultHash, 'manager'],
    ['Marcus Vance', 'marcus@pulsecrm.io', 'Growth Marketing Lead', '#2d9d78', defaultHash, 'manager'],
    ['Priya Nair', 'priya@pulsecrm.io', 'Customer Success Lead', '#d97706', defaultHash, 'rep'],
    ['Devon Brooks', 'devon@pulsecrm.io', 'Solutions Engineer', '#4f46e5', defaultHash, 'rep'],
  ]
  for (const o of owners) insertOwner.run(...o)

  const insertStage = db.prepare(
    'INSERT INTO pipeline_stages (key, label, probability, sort_order, color) VALUES (?, ?, ?, ?, ?)'
  )
  const stages = [
    ['appointment_scheduled', 'Appointment Scheduled', 20, 1, '#516f90'],
    ['qualified_to_buy', 'Qualified to Buy', 40, 2, '#0091ae'],
    ['presentation_scheduled', 'Presentation Scheduled', 60, 3, '#007a8c'],
    ['decision_maker_bought_in', 'Decision Maker Bought-In', 80, 4, '#d97706'],
    ['contract_sent', 'Contract Sent', 90, 5, '#ff5c35'],
    ['closed_won', 'Closed Won', 100, 6, '#00a47c'],
    ['closed_lost', 'Closed Lost', 0, 7, '#c9372c'],
  ]
  for (const s of stages) insertStage.run(...s)

  const insertCompany = db.prepare(`
    INSERT INTO companies
      (name, domain, industry, employees, annual_revenue, city, country, lifecycle_stage, owner_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const companies = [
    ['Northstar Cloud Systems', 'northstarcloud.io', 'Cloud Infrastructure', 480, 64000000, 'San Francisco', 'United States', 'customer', 1, isoHoursAgo(900), isoHoursAgo(12)],
    ['Kestrel FinTech Group', 'kestrelfintech.com', 'Financial Services', 220, 38500000, 'New York', 'United States', 'opportunity', 2, isoHoursAgo(720), isoHoursAgo(6)],
    ['Veridian BioLabs', 'veridianbio.com', 'Biotechnology', 610, 92000000, 'Boston', 'United States', 'opportunity', 1, isoHoursAgo(640), isoHoursAgo(24)],
    ['Atlas Logistics AI', 'atlaslogistics.ai', 'Supply Chain & Logistics', 340, 51000000, 'Chicago', 'United States', 'customer', 2, isoHoursAgo(540), isoHoursAgo(4)],
    ['Solstice Energy Grid', 'solsticegrid.com', 'Clean Energy', 150, 21000000, 'Austin', 'United States', 'sql', 3, isoHoursAgo(410), isoHoursAgo(18)],
    ['Meridian Retail Co.', 'meridianretail.co', 'E-Commerce & Retail', 890, 140000000, 'Seattle', 'United States', 'opportunity', 1, isoHoursAgo(360), isoHoursAgo(2)],
    ['Cinder Security Labs', 'cindersec.io', 'Cybersecurity', 95, 14500000, 'London', 'United Kingdom', 'mql', 5, isoHoursAgo(240), isoHoursAgo(9)],
    ['Helios HealthTech', 'helioshealth.io', 'Healthcare SaaS', 275, 44000000, 'Toronto', 'Canada', 'customer', 4, isoHoursAgo(180), isoHoursAgo(1)],
  ]
  for (const c of companies) insertCompany.run(...c)

  const insertContact = db.prepare(`
    INSERT INTO contacts
      (first_name, last_name, email, phone, job_title, lifecycle_stage, lead_status, source, company_id, owner_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const contacts = [
    ['Hannah', 'Chen', 'hannah.chen@northstarcloud.io', '+1 (415) 555-0142', 'VP of Engineering', 'customer', 'connected', 'Organic Search', 1, 1, isoHoursAgo(880), isoHoursAgo(8)],
    ['David', 'Kowalski', 'd.kowalski@northstarcloud.io', '+1 (415) 555-0188', 'Director of RevOps', 'evangelist', 'connected', 'Referral', 1, 1, isoHoursAgo(840), isoHoursAgo(14)],
    ['Sophia', 'Alvarez', 'sophia@kestrelfintech.com', '+1 (212) 555-0193', 'Chief Revenue Officer', 'opportunity', 'open_deal', 'Inbound Demo', 2, 2, isoHoursAgo(700), isoHoursAgo(3)],
    ['Liam', 'OConnor', 'liam.oconnor@kestrelfintech.com', '+1 (212) 555-0124', 'Head of IT', 'sql', 'in_progress', 'Inbound Demo', 2, 2, isoHoursAgo(650), isoHoursAgo(22)],
    ['Amara', 'Okafor', 'amara.okafor@veridianbio.com', '+1 (617) 555-0175', 'VP Commercial Operations', 'opportunity', 'open_deal', 'Paid Search', 3, 1, isoHoursAgo(600), isoHoursAgo(11)],
    ['Noah', 'Lindqvist', 'noah@atlaslogistics.ai', '+1 (312) 555-0161', 'COO', 'customer', 'connected', 'Partner Referral', 4, 2, isoHoursAgo(520), isoHoursAgo(5)],
    ['Maya', 'Patel', 'maya.patel@atlaslogistics.ai', '+1 (312) 555-0190', 'Operations Manager', 'customer', 'connected', 'Webinar', 4, 4, isoHoursAgo(480), isoHoursAgo(19)],
    ['Lucas', 'Gomez', 'lucas@solsticegrid.com', '+1 (512) 555-0137', 'Head of Sales', 'sql', 'in_progress', 'LinkedIn Ads', 5, 3, isoHoursAgo(390), isoHoursAgo(7)],
    ['Claire', 'Beaumont', 'claire@meridianretail.co', '+1 (206) 555-0119', 'SVP Digital Commerce', 'opportunity', 'open_deal', 'Outbound SDR', 6, 1, isoHoursAgo(340), isoHoursAgo(2)],
    ['Ethan', 'Wright', 'ewright@meridianretail.co', '+1 (206) 555-0155', 'Procurement Lead', 'opportunity', 'open', 'Outbound SDR', 6, 1, isoHoursAgo(300), isoHoursAgo(16)],
    ['Zara', 'Hussain', 'zara@cindersec.io', '+44 20 7946 0821', 'VP of Marketing', 'mql', 'new', 'Content Download', 7, 3, isoHoursAgo(210), isoHoursAgo(10)],
    ['Oliver', 'Grant', 'oliver.grant@cindersec.io', '+44 20 7946 0845', 'Security Architect', 'lead', 'new', 'Organic Search', 7, 5, isoHoursAgo(195), isoHoursAgo(26)],
    ['Nadia', 'Bennani', 'nadia@helioshealth.io', '+1 (416) 555-0183', 'Chief Customer Officer', 'customer', 'connected', 'Inbound Demo', 8, 4, isoHoursAgo(170), isoHoursAgo(1)],
    ['Toby', 'Kim', 'toby.kim@helioshealth.io', '+1 (416) 555-0102', 'CRM Administrator', 'customer', 'connected', 'Inbound Demo', 8, 4, isoHoursAgo(150), isoHoursAgo(12)],
    ['Rachel', 'Sterling', 'rachel@solsticegrid.com', '+1 (512) 555-0177', 'Demand Gen Manager', 'mql', 'open', 'Webinar', 5, 3, isoHoursAgo(90), isoHoursAgo(4)],
    ['Daniel', 'Park', 'daniel.park@veridianbio.com', '+1 (617) 555-0112', 'Data Engineering Lead', 'subscriber', 'new', 'Blog Newsletter', 3, 5, isoHoursAgo(40), isoHoursAgo(6)],
  ]
  for (const c of contacts) insertContact.run(...c)

  const insertDeal = db.prepare(`
    INSERT INTO deals
      (title, amount, stage, priority, close_date, company_id, contact_id, owner_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const deals = [
    ['Meridian Enterprise CRM Rollout', 185000, 'contract_sent', 'urgent', daysFromToday(6), 6, 9, 1, isoHoursAgo(320), isoHoursAgo(2)],
    ['Kestrel Multi-Hub Expansion', 124000, 'decision_maker_bought_in', 'high', daysFromToday(14), 2, 3, 2, isoHoursAgo(420), isoHoursAgo(4)],
    ['Veridian Global Sales Suite', 96000, 'presentation_scheduled', 'high', daysFromToday(22), 3, 5, 1, isoHoursAgo(380), isoHoursAgo(12)],
    ['Solstice RevOps Starter', 42000, 'qualified_to_buy', 'medium', daysFromToday(30), 5, 8, 3, isoHoursAgo(260), isoHoursAgo(8)],
    ['Cinder Inbound Marketing Hub', 34000, 'appointment_scheduled', 'medium', daysFromToday(42), 7, 11, 5, isoHoursAgo(140), isoHoursAgo(10)],
    ['Northstar Analytics Add-On', 68000, 'contract_sent', 'high', daysFromToday(9), 1, 1, 1, isoHoursAgo(200), isoHoursAgo(5)],
    ['Atlas Fleet Service Desk Upgrade', 54000, 'presentation_scheduled', 'medium', daysFromToday(19), 4, 6, 2, isoHoursAgo(210), isoHoursAgo(15)],
    ['Northstar Annual Enterprise License', 148000, 'closed_won', 'high', monthsAgoDate(0, 8), 1, 1, 1, isoHoursAgo(850), isoHoursAgo(30)],
    ['Atlas Logistics Core CRM', 92000, 'closed_won', 'high', monthsAgoDate(1, 18), 4, 6, 2, isoHoursAgo(1100), isoHoursAgo(400)],
    ['Helios Service Hub Enterprise', 115000, 'closed_won', 'high', monthsAgoDate(2, 20), 8, 13, 4, isoHoursAgo(1500), isoHoursAgo(900)],
    ['Veridian Pilot License', 46000, 'closed_won', 'medium', monthsAgoDate(3, 14), 3, 5, 1, isoHoursAgo(2100), isoHoursAgo(1600)],
    ['Kestrel Legacy Migration Trial', 28000, 'closed_lost', 'low', monthsAgoDate(1, 5), 2, 4, 2, isoHoursAgo(980), isoHoursAgo(650)],
  ]
  for (const d of deals) insertDeal.run(...d)

  const insertTicket = db.prepare(`
    INSERT INTO tickets
      (subject, description, status, priority, category, company_id, contact_id, owner_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const tickets = [
    ['SSO SAML metadata refresh failing on EU tenant', 'Admin receives signature mismatch after rotating Okta certificate.', 'new', 'urgent', 'Authentication & SSO', 1, 2, 4, isoHoursAgo(3), isoHoursAgo(1)],
    ['Bulk contact CSV import stops at row 4,500', 'UTF-8 BOM in uploaded spreadsheet causes parser stall.', 'waiting_us', 'high', 'Data Import', 4, 7, 5, isoHoursAgo(16), isoHoursAgo(4)],
    ['Custom deal stage webhook payload missing owner email', 'Webhook fires on stage move but owner_email field is omitted.', 'waiting_contact', 'medium', 'API & Webhooks', 8, 14, 5, isoHoursAgo(28), isoHoursAgo(8)],
    ['Need 15 additional Sales Enterprise seats provisioned', 'Procurement approved Q4 expansion; please activate seats.', 'new', 'high', 'Billing & Seats', 6, 10, 4, isoHoursAgo(6), isoHoursAgo(2)],
    ['Email domain DKIM verification pending', 'Added CNAME records 24h ago; requesting manual re-check.', 'waiting_us', 'medium', 'Email Deliverability', 2, 4, 3, isoHoursAgo(36), isoHoursAgo(10)],
    ['Onboarding workshop recording request', 'Could you share the link to Tuesday RevOps enablement call?', 'closed', 'low', 'Training & Enablement', 8, 13, 4, isoHoursAgo(96), isoHoursAgo(48)],
    ['Report export timezone alignment to PST', 'Scheduled weekly pipeline digest shows UTC timestamps.', 'waiting_contact', 'low', 'Reporting', 1, 1, 4, isoHoursAgo(54), isoHoursAgo(20)],
  ]
  for (const t of tickets) insertTicket.run(...t)

  const insertTask = db.prepare(`
    INSERT INTO tasks
      (title, type, priority, due_date, completed, contact_id, company_id, deal_id, owner_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const tasks = [
    ['Send redlined MSA & security addendum to Claire', 'email', 'urgent', daysFromToday(0), 0, 9, 6, 1, 1, isoHoursAgo(18)],
    ['Executive sponsor call with Sophia Alvarez', 'call', 'high', daysFromToday(0), 0, 3, 2, 2, 2, isoHoursAgo(24)],
    ['Prepare custom ROI calculator for Veridian demo', 'todo', 'high', daysFromToday(-1), 0, 5, 3, 3, 1, isoHoursAgo(48)],
    ['Follow up on Okta SAML certificate ticket #1', 'call', 'urgent', daysFromToday(0), 0, 2, 1, null, 4, isoHoursAgo(3)],
    ['Review Q4 pipeline forecast before leadership sync', 'todo', 'medium', daysFromToday(1), 0, null, null, null, 1, isoHoursAgo(12)],
    ['Technical discovery workshop with Solstice team', 'meeting', 'medium', daysFromToday(3), 0, 8, 5, 4, 3, isoHoursAgo(30)],
    ['Share Cinder Security benchmark whitepaper', 'email', 'low', daysFromToday(4), 0, 11, 7, 5, 5, isoHoursAgo(20)],
    ['Confirm Northstar Analytics Add-On signature date', 'call', 'high', daysFromToday(2), 0, 1, 1, 6, 1, isoHoursAgo(10)],
    ['Send welcome kit to Helios HealthTech team', 'todo', 'low', daysFromToday(-3), 1, 13, 8, 10, 4, isoHoursAgo(120)],
    ['Audit Q3 closed-won attribution sources', 'todo', 'medium', daysFromToday(-2), 1, null, null, null, 3, isoHoursAgo(90)],
  ]
  for (const t of tasks) insertTask.run(...t)

  const insertActivity = db.prepare(`
    INSERT INTO activities
      (type, subject, body, contact_id, company_id, deal_id, ticket_id, owner_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const activities = [
    ['deal_stage', 'Deal moved to Contract Sent', 'Meridian Enterprise CRM Rollout progressed from Decision Maker Bought-In to Contract Sent ($185,000).', 9, 6, 1, null, 1, isoHoursAgo(2)],
    ['call', 'Pricing & Procurement Alignment Call', 'Claire confirmed budget sign-off from CFO. Legal reviewing standard DPA; targeting signature by Friday.', 9, 6, 1, null, 1, isoHoursAgo(5)],
    ['email', 'Sent Enterprise Security Whitepaper & SOC2 Report', 'Shared SOC2 Type II summary and architecture overview with Sophia Alvarez and Liam OConnor.', 3, 2, 2, null, 2, isoHoursAgo(7)],
    ['meeting', 'Executive Product Walkthrough — Veridian BioLabs', 'Demonstrated 3-column contact timelines, automated MQL routing, and custom attribution dashboards.', 5, 3, 3, null, 1, isoHoursAgo(14)],
    ['note', 'SAML Certificate Investigation Notes', 'Replicated signature mismatch in staging; customer uploaded sha1 cert instead of sha256.', 2, 1, null, 1, 4, isoHoursAgo(1)],
    ['call', 'QBR Check-in with Helios HealthTech', 'NPS score came back at 9.4/10. Nadia interested in expanding into Marketing Hub next quarter.', 13, 8, 10, null, 4, isoHoursAgo(19)],
    ['email', 'Analytics Add-On Proposal Delivered', 'Sent 2-year bundle pricing with 12% loyalty discount for Northstar Cloud Systems.', 1, 1, 6, null, 1, isoHoursAgo(22)],
    ['note', 'Inbound MQL Qualification', 'Zara downloaded the 2026 RevOps Benchmark report and visited the pricing page 4 times.', 11, 7, 5, null, 3, isoHoursAgo(26)],
    ['meeting', 'Discovery Call — Solstice Energy Grid', 'Mapped current spreadsheet workflow (14 sales reps). Key pain: zero pipeline visibility.', 8, 5, 4, null, 3, isoHoursAgo(34)],
    ['deal_stage', 'Deal Closed Won — Northstar Annual License', 'Closed $148,000 annual enterprise agreement. Handed off onboarding kickoff to Priya Nair.', 1, 1, 8, null, 1, isoHoursAgo(48)],
  ]
  for (const a of activities) insertActivity.run(...a)

  const insertCampaign = db.prepare(`
    INSERT INTO campaigns
      (name, subject, body, segment, status, sent_count, open_count, click_count, reply_count, sent_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const campaigns = [
    [
      'Q4 Enterprise Product Launch',
      'Introducing Automated Pipeline Forecasting in PulseCRM',
      'Hi there — discover real-time weighted revenue forecasts, drag-and-drop deal pipelines, and AI-assisted playbooks built for modern revenue teams.',
      'customer',
      'sent',
      142,
      89,
      34,
      11,
      isoHoursAgo(96),
      isoHoursAgo(120),
    ],
    [
      'MQL Fast-Track Demo Nurture',
      'See how high-growth teams cut sales cycles by 28%',
      'Thanks for exploring our RevOps Benchmark Guide. Book a 15-minute tailored walkthrough with our solutions team.',
      'mql',
      'sent',
      84,
      51,
      19,
      7,
      isoHoursAgo(42),
      isoHoursAgo(72),
    ],
    [
      'Executive Opportunity Case Study Drop',
      'How Northstar Cloud scaled ARR 2.4x with unified CRM data',
      'Read the 3-minute breakdown of how Northstar unified Sales, Marketing, and Service operations into one workspace.',
      'opportunity',
      'draft',
      0,
      0,
      0,
      0,
      null,
      isoHoursAgo(18),
    ],
    [
      'Monthly Customer Newsletter — December',
      'December Release Notes: Workflows 2.0 & Service SLA Tracking',
      'Check out our latest workflow automation triggers, CSV bulk exports, and dark-rail productivity shortcuts.',
      'all',
      'scheduled',
      0,
      0,
      0,
      0,
      null,
      isoHoursAgo(6),
    ],
  ]
  for (const c of campaigns) insertCampaign.run(...c)

  const insertWorkflow = db.prepare(`
    INSERT INTO workflows
      (name, description, trigger_type, trigger_value, action_type, action_config, is_active, run_count, last_run_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const workflows = [
    [
      'MQL Instant SDR Follow-Up',
      'When a contact is in MQL stage, create a high-priority discovery call task for the assigned owner.',
      'contact_lifecycle',
      'mql',
      'create_task',
      'Call MQL within 2 hours to qualify budget & timeline',
      1,
      6,
      isoHoursAgo(14),
      isoHoursAgo(400),
    ],
    [
      'Contract Sent Legal Review',
      'When a deal reaches Contract Sent stage, automatically create a legal & MSA review task.',
      'deal_stage',
      'contract_sent',
      'create_task',
      'Verify MSA redlines and send DocuSign packet',
      1,
      4,
      isoHoursAgo(2),
      isoHoursAgo(360),
    ],
    [
      'Urgent Ticket Escalation Logger',
      'When a support ticket is marked Urgent, log an executive escalation note on the ticket timeline.',
      'ticket_priority',
      'urgent',
      'log_activity',
      'SLA Escalation: Urgent ticket flagged for < 1h response target',
      1,
      3,
      isoHoursAgo(3),
      isoHoursAgo(240),
    ],
    [
      'SQL Auto-Engage Status Sync',
      'Promote SQL contacts with New lead status directly to In Progress for rapid AE outreach.',
      'contact_lifecycle',
      'sql',
      'promote_lead_status',
      'in_progress',
      0,
      2,
      isoHoursAgo(72),
      isoHoursAgo(180),
    ],
  ]
  for (const w of workflows) insertWorkflow.run(...w)

  const insertRun = db.prepare(`
    INSERT INTO workflow_runs (workflow_id, affected_count, summary, executed_at)
    VALUES (?, ?, ?, ?)
  `)
  insertRun.run(1, 2, 'Created 2 follow-up tasks for MQL contacts (Zara Hussain, Rachel Sterling).', isoHoursAgo(14))
  insertRun.run(2, 2, 'Created legal verification tasks for Meridian Enterprise CRM Rollout & Northstar Analytics Add-On.', isoHoursAgo(2))
  insertRun.run(3, 1, 'Logged SLA escalation alert on ticket #1 (SSO SAML metadata refresh).', isoHoursAgo(3))

  ensureSecurityAndIntegrationsSeeded(db)
}

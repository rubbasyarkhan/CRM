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

function isoHoursFromNow(hoursFromNow: number): string {
  const d = new Date(Date.now() + hoursFromNow * 3600 * 1000)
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
  [
    'whatsapp',
    'WhatsApp Business Cloud',
    'messaging',
    'Capture inbound WhatsApp lead inquiries, send template follow-ups, and log chats on Contact timelines.',
    'api_key',
    'disconnected',
    '{}',
    0,
  ],
  [
    'microsoft_teams',
    'Microsoft Teams',
    'messaging',
    'Broadcast instant deal-won, Calendly booking, and hot-lead notifications to Microsoft Teams channels.',
    'webhook',
    'disconnected',
    '{}',
    0,
  ],
  [
    'apollo',
    'Apollo.io Lead Enrichment',
    'marketing',
    'Sync verified B2B emails, direct phone numbers, job titles, and outbound prospect lists.',
    'api_key',
    'disconnected',
    '{}',
    0,
  ],
  [
    'linkedin_sales_nav',
    'LinkedIn Sales Navigator',
    'marketing',
    'Import target decision-makers, InMail activity, and account buying signals straight into Contacts.',
    'oauth2',
    'disconnected',
    '{}',
    0,
  ],
  [
    'clearbit_clay',
    'Clay & Clearbit Enrichment',
    'marketing',
    'Auto-enrich inbound leads with company headcount, revenue, tech stack, and funding rounds.',
    'webhook',
    'disconnected',
    '{}',
    0,
  ],
  [
    'meta_lead_ads',
    'Meta (Facebook & Instagram) Lead Ads',
    'marketing',
    'Ingest Facebook & Instagram Lead Ad submissions in real time with automatic MQL lead scoring.',
    'webhook',
    'disconnected',
    '{}',
    0,
  ],
  [
    'quickbooks',
    'QuickBooks Online',
    'commerce',
    'Convert accepted CRM Quotes into QuickBooks invoices and sync customer payment status.',
    'oauth2',
    'disconnected',
    '{}',
    0,
  ],
  [
    'zendesk_intercom',
    'Intercom & Zendesk',
    'developer',
    'Sync live website chat conversations and support tickets onto unified 3-column Contact timelines.',
    'api_key',
    'disconnected',
    '{}',
    0,
  ],
] as const

export function ensureWorkspaceSettings(db: DatabaseSync): void {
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
  const hasMetaVerify = db
    .prepare(`SELECT value FROM workspace_settings WHERE key = 'meta_verify_token'`)
    .get() as { value: string } | undefined
  if (!hasMetaVerify) {
    setWorkspaceSetting(
      db,
      'meta_verify_token',
      `meta_verify_${crypto.randomBytes(12).toString('hex')}`
    )
  }
  const hasEnforce = db
    .prepare(`SELECT value FROM workspace_settings WHERE key = 'enforce_auth'`)
    .get() as { value: string } | undefined
  if (!hasEnforce) {
    setWorkspaceSetting(db, 'enforce_auth', '0')
  }
}

/**
 * Initializes a 100% clean production workspace with ZERO dummy data:
 * - 1 Admin owner account
 * - 7 standard deal pipeline stages
 * - 24 native integration connectors (ALL disconnected, sync_count = 0)
 * - Workspace webhook & Meta verify tokens
 */
export function initializeCleanWorkspace(db: DatabaseSync, force = false): void {
  if (force) {
    db.exec('PRAGMA foreign_keys = OFF;')
    db.exec(`
      DELETE FROM quotes;
      DELETE FROM products;
      DELETE FROM sequence_enrollments;
      DELETE FROM sequences;
      DELETE FROM lead_forms;
      DELETE FROM emails;
      DELETE FROM meetings;
      DELETE FROM webhook_deliveries;
      DELETE FROM webhooks;
      DELETE FROM integrations;
      DELETE FROM audit_logs;
      DELETE FROM api_keys;
      DELETE FROM sessions;
      DELETE FROM workflow_runs;
      DELETE FROM workflows;
      DELETE FROM campaigns;
      DELETE FROM activities;
      DELETE FROM tasks;
      DELETE FROM tickets;
      DELETE FROM deals;
      DELETE FROM contact_attributions;
      DELETE FROM contacts;
      DELETE FROM companies;
      DELETE FROM pipeline_stages;
      DELETE FROM owners;
      DELETE FROM sqlite_sequence;
    `)
    db.exec('PRAGMA foreign_keys = ON;')
  }

  ensureWorkspaceSettings(db)

  const existingOwners = (
    db.prepare('SELECT COUNT(*) as c FROM owners').get() as { c: number }
  ).c
  if (existingOwners === 0) {
    const defaultHash = hashPassword('demo1234')
    db.prepare(
      'INSERT INTO owners (name, email, role, avatar_color, password_hash, rbac_role) VALUES (?, ?, ?, ?, ?, ?)'
    ).run('Rubbas Yar Khan', 'rubbas@pulsecrm.io', 'Workspace Admin', '#ff5c35', defaultHash, 'admin')
  }

  const existingStages = (
    db.prepare('SELECT COUNT(*) as c FROM pipeline_stages').get() as { c: number }
  ).c
  if (existingStages === 0) {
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
  }

  // Register all 24 native integrations strictly as disconnected (no fake connected apps)
  const existingIntegrations = (
    db.prepare('SELECT COUNT(*) as c FROM integrations').get() as { c: number }
  ).c
  if (existingIntegrations < HUBSPOT_INTEGRATIONS.length) {
    const now = new Date().toISOString()
    const insertInt = db.prepare(`
      INSERT OR IGNORE INTO integrations
        (slug, name, category, description, auth_type, status, config_json, sync_count, last_synced_at, connected_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'disconnected', '{}', 0, NULL, NULL, ?)
    `)
    for (const [slug, name, category, description, authType] of HUBSPOT_INTEGRATIONS) {
      insertInt.run(slug, name, category, description, authType, now)
    }
  }
}

export function ensureSecurityAndIntegrationsSeeded(db: DatabaseSync): void {
  ensureWorkspaceSettings(db)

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

  // Ensure all 24 HubSpot-parity ecosystem connectors exist (idempotent upsert)
  const existingIntegrations = (
    db.prepare('SELECT COUNT(*) as c FROM integrations').get() as { c: number }
  ).c
  if (existingIntegrations < HUBSPOT_INTEGRATIONS.length) {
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

  // Seed realistic Calendly meetings if empty
  const existingMeetings = (
    db.prepare('SELECT COUNT(*) as c FROM meetings').get() as { c: number }
  ).c
  if (existingMeetings === 0) {
    const insertMeeting = db.prepare(`
      INSERT INTO meetings
        (title, event_type, status, start_time, end_time, timezone, meeting_url, source, external_id, invitee_name, invitee_email, notes, contact_id, company_id, deal_id, owner_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    const seedMeetings = [
      [
        'Meridian Enterprise Final Contract & Sign-Off',
        'Closing Review (30m)',
        'scheduled',
        isoHoursFromNow(4),
        isoHoursFromNow(4.5),
        'America/Los_Angeles',
        'https://meet.google.com/mer-idian-close',
        'calendly',
        'cal_inv_001',
        'Claire Beaumont',
        'claire@meridianretail.co',
        'Booked via Calendly. Review redlined DPA and finalize Q4 go-live dates.',
        9,
        6,
        1,
        1,
        isoHoursAgo(12),
        isoHoursAgo(4),
      ],
      [
        'Kestrel FinTech Executive Demo & Security Review',
        'Product Demo (45m)',
        'scheduled',
        isoHoursFromNow(22),
        isoHoursFromNow(22.75),
        'America/New_York',
        'https://zoom.us/j/9823412098',
        'calendly',
        'cal_inv_002',
        'Sophia Alvarez',
        'sophia@kestrelfintech.com',
        'Booked via Calendly. Bringing Head of IT (Liam OConnor) for SSO & API walkthrough.',
        3,
        2,
        2,
        2,
        isoHoursAgo(18),
        isoHoursAgo(6),
      ],
      [
        'Solstice Energy Grid Discovery Call',
        'Discovery Call (30m)',
        'scheduled',
        isoHoursFromNow(48),
        isoHoursFromNow(48.5),
        'America/Chicago',
        'https://meet.google.com/sol-stice-disc',
        'calendly',
        'cal_inv_003',
        'Lucas Gomez',
        'lucas@solsticegrid.com',
        'Booked via Calendly link from LinkedIn campaign. 14 sales reps moving off spreadsheets.',
        8,
        5,
        4,
        3,
        isoHoursAgo(20),
        isoHoursAgo(8),
      ],
      [
        'Cinder Security Labs Inbound Lead Qualification',
        'Discovery Call (30m)',
        'scheduled',
        isoHoursFromNow(72),
        isoHoursFromNow(72.5),
        'Europe/London',
        'https://zoom.us/j/7741209381',
        'calendly',
        'cal_inv_004',
        'Zara Hussain',
        'zara@cindersec.io',
        'Booked via Calendly after downloading RevOps Benchmark guide.',
        11,
        7,
        5,
        5,
        isoHoursAgo(9),
        isoHoursAgo(9),
      ],
      [
        'Veridian BioLabs Global Sales Walkthrough',
        'Product Demo (45m)',
        'completed',
        isoHoursAgo(18),
        isoHoursAgo(17.25),
        'America/New_York',
        'https://zoom.us/j/6621983400',
        'calendly',
        'cal_inv_005',
        'Amara Okafor',
        'amara.okafor@veridianbio.com',
        'Completed cleanly — Amara requested ROI deck and 60-seat enterprise quote.',
        5,
        3,
        3,
        1,
        isoHoursAgo(72),
        isoHoursAgo(17),
      ],
      [
        'Northstar Cloud Analytics Add-On Scoping',
        'Expansion Review (30m)',
        'completed',
        isoHoursAgo(40),
        isoHoursAgo(39.5),
        'America/Los_Angeles',
        'https://meet.google.com/nor-thst-exp',
        'calendly',
        'cal_inv_006',
        'Hannah Chen',
        'hannah.chen@northstarcloud.io',
        'Confirmed scope for 2-year analytics bundle ($68k).',
        1,
        1,
        6,
        1,
        isoHoursAgo(96),
        isoHoursAgo(39),
      ],
    ]
    for (const m of seedMeetings) insertMeeting.run(...m)
  }

  // Seed realistic synced client emails if empty
  const existingEmails = (
    db.prepare('SELECT COUNT(*) as c FROM emails').get() as { c: number }
  ).c
  if (existingEmails === 0) {
    const insertEmail = db.prepare(`
      INSERT INTO emails
        (direction, folder, status, from_email, from_name, to_email, to_name, subject, body, snippet, thread_id, provider, external_id, is_read, contact_id, company_id, deal_id, owner_id, sent_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    const seedEmails = [
      [
        'inbound',
        'inbox',
        'received',
        'claire@meridianretail.co',
        'Claire Beaumont',
        'rubbas@pulsecrm.io',
        'Rubbas Yar Khan',
        'Re: Meridian Enterprise CRM Rollout — DPA & Friday Sign-Off',
        'Hi Rubbas,\n\nOur CFO approved the $185,000 annual budget this morning. Legal had two minor redlines on the DPA which I attached, and I booked our 30-minute closing review on your Calendly for today.\n\nLooking forward to kicking off onboarding next week!\n\nBest,\nClaire Beaumont\nSVP Digital Commerce, Meridian Retail Co.',
        'Our CFO approved the $185,000 annual budget this morning. Legal had two minor redlines on the DPA...',
        'thr_meridian_01',
        'gmail',
        'msg_001',
        0,
        9,
        6,
        1,
        1,
        isoHoursAgo(1.5),
        isoHoursAgo(1.5),
      ],
      [
        'inbound',
        'inbox',
        'received',
        'sophia@kestrelfintech.com',
        'Sophia Alvarez',
        'elena@pulsecrm.io',
        'Elena Rostova',
        'Re: SOC2 Type II Report & Executive Demo Agenda',
        'Thanks for sending over the SOC2 Type II report so quickly, Elena.\n\nI booked tomorrow’s Calendly slot and added Liam OConnor (Head of IT) so we can review SAML SSO, scoped API keys, and Calendly lead routing live.\n\nBest,\nSophia',
        'Thanks for sending over the SOC2 Type II report so quickly. I booked tomorrow’s Calendly slot...',
        'thr_kestrel_01',
        'gmail',
        'msg_002',
        0,
        3,
        2,
        2,
        2,
        isoHoursAgo(4),
        isoHoursAgo(4),
      ],
      [
        'inbound',
        'inbox',
        'received',
        'zara@cindersec.io',
        'Zara Hussain',
        'rubbas@pulsecrm.io',
        'Rubbas Yar Khan',
        'Question about Calendly + Inbound Lead Sync',
        'Hi team,\n\nWe downloaded the 2026 RevOps guide and scheduled a discovery call via Calendly. Quick question ahead of our call: can PulseCRM automatically log our Gmail replies and Calendly bookings onto each lead profile?\n\nThanks,\nZara Hussain\nVP of Marketing, Cinder Security Labs',
        'Quick question ahead of our call: can PulseCRM automatically log our Gmail replies and Calendly bookings...',
        'thr_cinder_01',
        'gmail',
        'msg_003',
        0,
        11,
        7,
        5,
        3,
        isoHoursAgo(6),
        isoHoursAgo(6),
      ],
      [
        'outbound',
        'sent',
        'opened',
        'rubbas@pulsecrm.io',
        'Rubbas Yar Khan',
        'amara.okafor@veridianbio.com',
        'Amara Okafor',
        'Follow-Up: Veridian BioLabs ROI Calculator & 60-Seat Proposal',
        'Hi Amara,\n\nGreat speaking with you yesterday! As promised, here is the tailored ROI summary and 60-seat enterprise pricing for Veridian BioLabs ($96,000/yr).\n\nLet me know if you want to grab 15 minutes on my Calendly to walk your VP of Finance through the payback model.\n\nBest,\nRubbas',
        'Great speaking with you yesterday! Here is the tailored ROI summary and 60-seat enterprise pricing...',
        'thr_veridian_01',
        'gmail',
        'msg_004',
        1,
        5,
        3,
        3,
        1,
        isoHoursAgo(11),
        isoHoursAgo(11),
      ],
      [
        'outbound',
        'sent',
        'replied',
        'elena@pulsecrm.io',
        'Elena Rostova',
        'sophia@kestrelfintech.com',
        'Sophia Alvarez',
        'SOC2 Type II Report & Executive Demo Agenda',
        'Hi Sophia,\n\nAttached is our SOC2 Type II executive summary and security overview covering scrypt session encryption, HMAC-SHA256 signed webhooks, and scoped API keys.\n\nFeel free to pick a time on our Calendly whenever Liam is free!\n\nWarm regards,\nElena',
        'Attached is our SOC2 Type II executive summary and security overview covering session encryption...',
        'thr_kestrel_01',
        'gmail',
        'msg_005',
        1,
        3,
        2,
        2,
        2,
        isoHoursAgo(16),
        isoHoursAgo(16),
      ],
      [
        'inbound',
        'inbox',
        'received',
        'nadia@helioshealth.io',
        'Nadia Bennani',
        'priya@pulsecrm.io',
        'Priya Nair',
        'QBR Recap + Marketing Hub Expansion Interest',
        'Hi Priya,\n\nOur team loved the QBR recap. We are seeing 9.4/10 satisfaction internally and would like to explore adding Marketing Hub campaigns in Q1.\n\nBest,\nNadia',
        'Our team loved the QBR recap. We are seeing 9.4/10 satisfaction internally and would like to explore...',
        'thr_helios_01',
        'gmail',
        'msg_006',
        1,
        13,
        8,
        10,
        4,
        isoHoursAgo(24),
        isoHoursAgo(24),
      ],
    ]
    for (const em of seedEmails) insertEmail.run(...em)
  }

  // Seed Embeddable Lead Forms if empty
  const existingForms = (
    db.prepare('SELECT COUNT(*) as c FROM lead_forms').get() as { c: number }
  ).c
  if (existingForms === 0) {
    const insertForm = db.prepare(`
      INSERT INTO lead_forms
        (name, slug, headline, description, submit_label, redirect_calendly_url, target_lifecycle, create_deal, fields_json, submission_count, is_active, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
    `)
    const demoFields = JSON.stringify([
      { key: 'first_name', label: 'First Name', required: true },
      { key: 'last_name', label: 'Last Name', required: true },
      { key: 'email', label: 'Work Email', required: true },
      { key: 'company', label: 'Company Name', required: true },
      { key: 'job_title', label: 'Job Title', required: false },
      { key: 'notes', label: 'What are your lead generation goals?', required: false },
    ])
    insertForm.run(
      'Website — Book a Live Demo',
      'book-live-demo',
      'See PulseCRM in Action (15-Min Walkthrough)',
      'Fill out your details to unlock instant Calendly scheduling with a product specialist.',
      'Continue to Calendly →',
      'https://calendly.com/pulsecrm-team/30min',
      'sql',
      1,
      demoFields,
      18,
      isoHoursAgo(120)
    )
    insertForm.run(
      'Enterprise Custom Pricing Request',
      'enterprise-pricing',
      'Get a Tailored Quote for Your Revenue Team',
      'Tell us your team size and integrations — we will send a custom proposal within 2 hours.',
      'Request Custom Quote',
      '',
      'opportunity',
      1,
      demoFields,
      9,
      isoHoursAgo(80)
    )
    insertForm.run(
      '2026 B2B Lead-Gen Benchmark Guide',
      'leadgen-guide',
      'Download the 2026 B2B Lead Generation Playbook',
      'Learn how top revenue teams convert inbound MQLs into booked Calendly demos 2.4x faster.',
      'Send Me the Guide',
      '',
      'mql',
      0,
      JSON.stringify([
        { key: 'first_name', label: 'First Name', required: true },
        { key: 'email', label: 'Work Email', required: true },
        { key: 'company', label: 'Company Name', required: false },
      ]),
      31,
      isoHoursAgo(60)
    )
  }

  // Seed Outbound Sales Sequences if empty
  const existingSeq = (
    db.prepare('SELECT COUNT(*) as c FROM sequences').get() as { c: number }
  ).c
  if (existingSeq === 0) {
    const insertSeq = db.prepare(`
      INSERT INTO sequences
        (name, description, target_persona, steps_json, is_active, enrolled_count, replied_count, created_at)
      VALUES (?, ?, ?, ?, 1, ?, ?, ?)
    `)
    insertSeq.run(
      'Inbound MQL → Booked Calendly Demo (3 Steps)',
      'Automatically nurtures new MQLs with personalized emails + SDR call task; auto-stops the moment they reply or book on Calendly.',
      'VP Marketing / Growth Leads',
      JSON.stringify([
        {
          step_number: 1,
          delay_days: 0,
          channel: 'email',
          subject: 'Quick question about {{company}}’s lead pipeline',
          body: 'Hi {{first_name}},\n\nSaw you checked out our RevOps playbook! Most teams at {{company}}’s stage want Calendly bookings and Gmail threads automatically tied to deals.\n\nOpen to a 15-minute walkthrough this week?',
        },
        {
          step_number: 2,
          delay_days: 2,
          channel: 'email',
          subject: 'How Northstar Cloud 2.4x’d booked demos',
          body: 'Hi {{first_name}},\n\nSharing a quick 2-minute case study on how Northstar unified inbound forms, Calendly, and outbound follow-ups in one workspace.\n\nGrab any slot on my calendar if helpful!',
        },
        {
          step_number: 3,
          delay_days: 4,
          channel: 'call',
          subject: '5-minute qualification call with {{first_name}}',
          body: 'Call prospect to qualify Q1 lead generation priorities and offer tailored sandbox.',
        },
      ]),
      3,
      1,
      isoHoursAgo(96)
    )
    insertSeq.run(
      'Calendly No-Show Instant Reschedule',
      'Friendly 2-step sequence when a prospect misses a scheduled discovery call.',
      'Missed Discovery Prospects',
      JSON.stringify([
        {
          step_number: 1,
          delay_days: 0,
          channel: 'email',
          subject: 'Missed you today — want to reschedule our quick chat?',
          body: 'Hi {{first_name}},\n\nNo worries at all about missing our slot today — I know calendars get crazy! Here is my Calendly link whenever you want to pick a fresh time.',
        },
        {
          step_number: 2,
          delay_days: 3,
          channel: 'task',
          subject: 'Send personalized Loom video to {{first_name}}',
          body: 'Record a 60-second walkthrough tailored to {{company}}.',
        },
      ]),
      1,
      0,
      isoHoursAgo(48)
    )

    const insertEnroll = db.prepare(`
      INSERT OR IGNORE INTO sequence_enrollments
        (sequence_id, contact_id, current_step, total_steps, status, last_executed_at, enrolled_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `)
    insertEnroll.run(1, 11, 2, 3, 'active', isoHoursAgo(12), isoHoursAgo(36))
    insertEnroll.run(1, 15, 1, 3, 'active', null, isoHoursAgo(6))
    insertEnroll.run(1, 3, 2, 3, 'replied_stopped', isoHoursAgo(4), isoHoursAgo(48))
  }

  // Seed Products & Quotes if empty
  const existingProducts = (
    db.prepare('SELECT COUNT(*) as c FROM products').get() as { c: number }
  ).c
  if (existingProducts === 0) {
    const insertProd = db.prepare(`
      INSERT INTO products (name, sku, category, unit_price, billing_cycle, description, is_active, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?)
    `)
    insertProd.run(
      'PulseCRM Growth Suite (Base Platform)',
      'PCRM-GROWTH-YR',
      'Software Subscription',
      24000,
      'annual',
      'Includes Contacts, Companies, Deals Kanban, Calendly Sync, Mail Inbox, and Lead Forms.',
      isoHoursAgo(200)
    )
    insertProd.run(
      'PulseCRM Enterprise Multi-Hub Platform',
      'PCRM-ENT-YR',
      'Software Subscription',
      96000,
      'annual',
      'Full Sales, Marketing, Service, Operations Workflows, Scoped API Keys, and Audit Trail.',
      isoHoursAgo(200)
    )
    insertProd.run(
      'Revenue Seat Pack (10 Additional Users)',
      'PCRM-SEATS-10',
      'Add-On Seats',
      18000,
      'annual',
      '10 full-access sales & marketing seats with two-way inbox sync.',
      isoHoursAgo(200)
    )
    insertProd.run(
      'White-Glove RevOps Onboarding & Data Migration',
      'PCRM-ONBOARD-PRO',
      'Professional Services',
      8500,
      'one_time',
      'Dedicated solutions architect, CRM CSV migration, and custom Calendly/webhook setup.',
      isoHoursAgo(200)
    )
  }

  const existingQuotes = (
    db.prepare('SELECT COUNT(*) as c FROM quotes').get() as { c: number }
  ).c
  if (existingQuotes === 0) {
    const insertQuote = db.prepare(`
      INSERT INTO quotes
        (quote_number, title, status, contact_id, company_id, deal_id, items_json, discount_pct, subtotal, total, valid_until, notes, owner_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    insertQuote.run(
      'Q-2026-001',
      'Meridian Retail — Enterprise Multi-Hub Rollout',
      'sent',
      9,
      6,
      1,
      JSON.stringify([
        { product_id: 2, name: 'PulseCRM Enterprise Multi-Hub Platform', quantity: 1, unit_price: 96000 },
        { product_id: 3, name: 'Revenue Seat Pack (10 Additional Users)', quantity: 5, unit_price: 18000 },
        { product_id: 4, name: 'White-Glove RevOps Onboarding & Data Migration', quantity: 1, unit_price: 8500 },
      ]),
      5,
      194500,
      184775,
      daysFromToday(14),
      'Includes 5% multi-seat enterprise bundle discount and priority Q4 onboarding.',
      1,
      isoHoursAgo(24),
      isoHoursAgo(2)
    )
    insertQuote.run(
      'Q-2026-002',
      'Kestrel FinTech — Enterprise Expansion Proposal',
      'sent',
      3,
      2,
      2,
      JSON.stringify([
        { product_id: 2, name: 'PulseCRM Enterprise Multi-Hub Platform', quantity: 1, unit_price: 96000 },
        { product_id: 3, name: 'Revenue Seat Pack (10 Additional Users)', quantity: 2, unit_price: 18000 },
      ]),
      6,
      132000,
      124080,
      daysFromToday(21),
      'Includes SAML SSO & SOC2 compliance package.',
      2,
      isoHoursAgo(36),
      isoHoursAgo(6)
    )
    insertQuote.run(
      'Q-2026-003',
      'Northstar Cloud — Annual Enterprise License',
      'accepted',
      1,
      1,
      8,
      JSON.stringify([
        { product_id: 2, name: 'PulseCRM Enterprise Multi-Hub Platform', quantity: 1, unit_price: 96000 },
        { product_id: 3, name: 'Revenue Seat Pack (10 Additional Users)', quantity: 3, unit_price: 18000 },
      ]),
      1.33,
      150000,
      148000,
      daysFromToday(30),
      'Signed and countersigned by Hannah Chen.',
      1,
      isoHoursAgo(96),
      isoHoursAgo(30)
    )
  }

  ensureWebsiteFormSeedData(db)
}

interface SeedWebsiteLeadProfile {
  email: string
  source: string
  client_type: string | null
  books_behind: string | null
  current_software: string | null
  primary_service: string | null
  help_message: string | null
  form_source: 'landing_page' | 'contact_page'
  lead_type: 'paid' | 'organic'
  traffic_source: 'google' | 'meta' | 'direct/other'
  utm_source: string | null
  utm_medium: string | null
  utm_campaign: string | null
  utm_content: string | null
  utm_term: string | null
  gclid: string | null
  fbclid: string | null
  landing_url: string
  referrer: string | null
  hoursAgo: number
}

const SEED_WEBSITE_LEAD_PROFILES: SeedWebsiteLeadProfile[] = [
  {
    email: 'hannah.chen@northstarcloud.io',
    source: 'Website — Contact Us',
    client_type: 'Business Owner',
    books_behind: null,
    current_software: 'QuickBooks Online',
    primary_service: 'Monthly bookkeeping',
    help_message: 'Need monthly bookkeeping close by the 10th with dedicated controller review.',
    form_source: 'contact_page',
    lead_type: 'organic',
    traffic_source: 'google',
    utm_source: null,
    utm_medium: null,
    utm_campaign: null,
    utm_content: null,
    utm_term: null,
    gclid: null,
    fbclid: null,
    landing_url: 'https://outsourceaccountants.com/contact/',
    referrer: 'https://www.google.com/search?q=outsource+monthly+bookkeeping',
    hoursAgo: 880,
  },
  {
    email: 'd.kowalski@northstarcloud.io',
    source: 'Website — Contact Us',
    client_type: 'Accounting Firm',
    books_behind: null,
    current_software: 'Xero',
    primary_service: 'White-label accounting',
    help_message: 'Looking for white-label bookkeeping capacity for 18 recurring SMB clients.',
    form_source: 'contact_page',
    lead_type: 'organic',
    traffic_source: 'direct/other',
    utm_source: null,
    utm_medium: null,
    utm_campaign: null,
    utm_content: null,
    utm_term: null,
    gclid: null,
    fbclid: null,
    landing_url: 'https://outsourceaccountants.com/contact/',
    referrer: null,
    hoursAgo: 840,
  },
  {
    email: 'sophia@kestrelfintech.com',
    source: 'Website — Bookkeeping Offer',
    client_type: null,
    books_behind: 'Yes',
    current_software: null,
    primary_service: null,
    help_message: null,
    form_source: 'landing_page',
    lead_type: 'paid',
    traffic_source: 'google',
    utm_source: 'google',
    utm_medium: 'cpc',
    utm_campaign: 'bookkeeping_catchup_us',
    utm_content: 'rsa_behind_books',
    utm_term: 'catch up bookkeeping service',
    gclid: 'Cj0KCQiA_kestrel_g101',
    fbclid: null,
    landing_url:
      'https://outsourceaccountants.com/bookkeeping-offer/?gclid=Cj0KCQiA_kestrel_g101&utm_source=google&utm_medium=cpc&utm_campaign=bookkeeping_catchup_us',
    referrer: 'https://www.google.com/',
    hoursAgo: 700,
  },
  {
    email: 'liam.oconnor@kestrelfintech.com',
    source: 'Website — Contact Us',
    client_type: 'Accounting Firm',
    books_behind: null,
    current_software: 'QuickBooks Desktop',
    primary_service: 'Dedicated accounting staff',
    help_message: 'Need 2 full-time offshore bookkeepers experienced with QuickBooks Desktop.',
    form_source: 'contact_page',
    lead_type: 'paid',
    traffic_source: 'google',
    utm_source: 'google',
    utm_medium: 'cpc',
    utm_campaign: 'cpa_dedicated_staff',
    utm_content: 'ad_firm_scaling',
    utm_term: 'outsource accounting staff',
    gclid: 'Cj0KCQiA_liam_cross_g204',
    fbclid: null,
    landing_url:
      'https://outsourceaccountants.com/bookkeeping-offer/?gclid=Cj0KCQiA_liam_cross_g204&utm_source=google&utm_medium=cpc&utm_campaign=cpa_dedicated_staff',
    referrer: 'https://www.google.com/',
    hoursAgo: 650,
  },
  {
    email: 'amara.okafor@veridianbio.com',
    source: 'Website — Bookkeeping Offer',
    client_type: null,
    books_behind: 'Yes',
    current_software: null,
    primary_service: null,
    help_message: null,
    form_source: 'landing_page',
    lead_type: 'paid',
    traffic_source: 'google',
    utm_source: 'google',
    utm_medium: 'cpc',
    utm_campaign: 'bookkeeping_offer_search',
    utm_content: 'hero_offer_v2',
    utm_term: 'outsource bookkeeping pricing',
    gclid: 'Cj0KCQiA_amara_g309',
    fbclid: null,
    landing_url:
      'https://outsourceaccountants.com/bookkeeping-offer/?gclid=Cj0KCQiA_amara_g309&utm_source=google&utm_medium=cpc&utm_campaign=bookkeeping_offer_search',
    referrer: 'https://www.google.com/',
    hoursAgo: 600,
  },
  {
    email: 'noah@atlaslogistics.ai',
    source: 'Website — Contact Us',
    client_type: 'Business Owner',
    books_behind: null,
    current_software: 'Sage',
    primary_service: 'Payroll support',
    help_message: 'Multi-state payroll reconciliation and monthly P&L reporting.',
    form_source: 'contact_page',
    lead_type: 'organic',
    traffic_source: 'direct/other',
    utm_source: null,
    utm_medium: null,
    utm_campaign: null,
    utm_content: null,
    utm_term: null,
    gclid: null,
    fbclid: null,
    landing_url: 'https://outsourceaccountants.com/contact/',
    referrer: null,
    hoursAgo: 520,
  },
  {
    email: 'maya.patel@atlaslogistics.ai',
    source: 'Website — Bookkeeping Offer',
    client_type: null,
    books_behind: 'No',
    current_software: null,
    primary_service: null,
    help_message: null,
    form_source: 'landing_page',
    lead_type: 'paid',
    traffic_source: 'meta',
    utm_source: 'facebook',
    utm_medium: 'paid_social',
    utm_campaign: 'fb_bookkeeping_offer_q4',
    utm_content: 'carousel_owner_savings',
    utm_term: null,
    gclid: null,
    fbclid: 'IwAR2_maya_fb_412',
    landing_url:
      'https://outsourceaccountants.com/bookkeeping-offer/?fbclid=IwAR2_maya_fb_412&utm_source=facebook&utm_medium=paid_social&utm_campaign=fb_bookkeeping_offer_q4',
    referrer: 'https://l.facebook.com/',
    hoursAgo: 480,
  },
  {
    email: 'lucas@solsticegrid.com',
    source: 'Website — Contact Us',
    client_type: 'Business Owner',
    books_behind: null,
    current_software: 'Zoho Books',
    primary_service: 'Cleanup & catch-up',
    help_message: '8 months of uncategorized expenses in Zoho Books need cleanup before tax filing.',
    form_source: 'contact_page',
    lead_type: 'paid',
    traffic_source: 'meta',
    utm_source: 'instagram',
    utm_medium: 'paid_social',
    utm_campaign: 'ig_catchup_retargeting',
    utm_content: 'reel_cleanup_offer',
    utm_term: null,
    gclid: null,
    fbclid: 'IwAR2_lucas_ig_518',
    landing_url:
      'https://outsourceaccountants.com/bookkeeping-offer/?fbclid=IwAR2_lucas_ig_518&utm_source=instagram&utm_medium=paid_social&utm_campaign=ig_catchup_retargeting',
    referrer: 'https://l.instagram.com/',
    hoursAgo: 390,
  },
  {
    email: 'claire@meridianretail.co',
    source: 'Website — Bookkeeping Offer',
    client_type: null,
    books_behind: 'Yes',
    current_software: null,
    primary_service: null,
    help_message: null,
    form_source: 'landing_page',
    lead_type: 'paid',
    traffic_source: 'google',
    utm_source: 'google',
    utm_medium: 'cpc',
    utm_campaign: 'retail_bookkeeping_cpc',
    utm_content: 'ad_monthly_close',
    utm_term: 'ecommerce bookkeeping firm',
    gclid: 'Cj0KCQiA_claire_g602',
    fbclid: null,
    landing_url:
      'https://outsourceaccountants.com/bookkeeping-offer/?gclid=Cj0KCQiA_claire_g602&utm_source=google&utm_medium=cpc&utm_campaign=retail_bookkeeping_cpc',
    referrer: 'https://www.google.com/',
    hoursAgo: 340,
  },
  {
    email: 'ewright@meridianretail.co',
    source: 'Website — Contact Us',
    client_type: 'Business Owner',
    books_behind: null,
    current_software: 'FreshBooks',
    primary_service: 'Tax support & year-end records',
    help_message: 'Preparing year-end financials and CPA workpapers for 3 retail stores.',
    form_source: 'contact_page',
    lead_type: 'organic',
    traffic_source: 'google',
    utm_source: null,
    utm_medium: null,
    utm_campaign: null,
    utm_content: null,
    utm_term: null,
    gclid: null,
    fbclid: null,
    landing_url: 'https://outsourceaccountants.com/contact/',
    referrer: 'https://www.google.com/search?q=year+end+bookkeeping+support',
    hoursAgo: 300,
  },
  {
    email: 'zara@cindersec.io',
    source: 'Website — Bookkeeping Offer',
    client_type: null,
    books_behind: 'No',
    current_software: null,
    primary_service: null,
    help_message: null,
    form_source: 'landing_page',
    lead_type: 'paid',
    traffic_source: 'meta',
    utm_source: 'facebook',
    utm_medium: 'paid_social',
    utm_campaign: 'meta_bookkeeping_offer',
    utm_content: 'video_cfo_review',
    utm_term: null,
    gclid: null,
    fbclid: 'IwAR2_zara_fb_709',
    landing_url:
      'https://outsourceaccountants.com/bookkeeping-offer/?fbclid=IwAR2_zara_fb_709&utm_source=facebook&utm_medium=paid_social',
    referrer: 'https://www.facebook.com/',
    hoursAgo: 210,
  },
  {
    email: 'oliver.grant@cindersec.io',
    source: 'Website — Contact Us',
    client_type: 'Business Owner',
    books_behind: null,
    current_software: 'Wave',
    primary_service: 'Monthly bookkeeping',
    help_message: 'Outgrowing Wave and want clean monthly reconciliations plus migration advice.',
    form_source: 'contact_page',
    lead_type: 'organic',
    traffic_source: 'meta',
    utm_source: null,
    utm_medium: null,
    utm_campaign: null,
    utm_content: null,
    utm_term: null,
    gclid: null,
    fbclid: null,
    landing_url: 'https://outsourceaccountants.com/contact/',
    referrer: 'https://www.facebook.com/',
    hoursAgo: 195,
  },
  {
    email: 'nadia@helioshealth.io',
    source: 'Website — Bookkeeping Offer',
    client_type: null,
    books_behind: 'Yes',
    current_software: null,
    primary_service: null,
    help_message: null,
    form_source: 'landing_page',
    lead_type: 'paid',
    traffic_source: 'google',
    utm_source: 'google',
    utm_medium: 'cpc',
    utm_campaign: 'bookkeeping_catchup_us',
    utm_content: 'rsa_clean_books',
    utm_term: 'bookkeeping cleanup service',
    gclid: 'Cj0KCQiA_nadia_g815',
    fbclid: null,
    landing_url:
      'https://outsourceaccountants.com/bookkeeping-offer/?gclid=Cj0KCQiA_nadia_g815&utm_source=google&utm_medium=cpc&utm_campaign=bookkeeping_catchup_us',
    referrer: 'https://www.google.com/',
    hoursAgo: 170,
  },
  {
    email: 'toby.kim@helioshealth.io',
    source: 'Website — Contact Us',
    client_type: 'Accounting Firm',
    books_behind: null,
    current_software: 'QuickBooks Online',
    primary_service: 'White-label accounting',
    help_message: 'Evaluating offshore accounting pods for busy season overflow.',
    form_source: 'contact_page',
    lead_type: 'organic',
    traffic_source: 'direct/other',
    utm_source: null,
    utm_medium: null,
    utm_campaign: null,
    utm_content: null,
    utm_term: null,
    gclid: null,
    fbclid: null,
    landing_url: 'https://outsourceaccountants.com/contact/',
    referrer: null,
    hoursAgo: 150,
  },
  {
    email: 'rachel@solsticegrid.com',
    source: 'Website — Bookkeeping Offer',
    client_type: null,
    books_behind: 'No',
    current_software: null,
    primary_service: null,
    help_message: null,
    form_source: 'landing_page',
    lead_type: 'paid',
    traffic_source: 'meta',
    utm_source: 'meta',
    utm_medium: 'paid_social',
    utm_campaign: 'meta_offer_lookalike',
    utm_content: 'static_offer_card',
    utm_term: null,
    gclid: null,
    fbclid: 'IwAR2_rachel_meta_901',
    landing_url:
      'https://outsourceaccountants.com/bookkeeping-offer/?fbclid=IwAR2_rachel_meta_901&utm_source=meta&utm_medium=paid_social',
    referrer: 'https://l.facebook.com/',
    hoursAgo: 90,
  },
  {
    email: 'daniel.park@veridianbio.com',
    source: 'Website — Contact Us',
    client_type: 'Business Owner',
    books_behind: null,
    current_software: 'Other/not sure',
    primary_service: 'Other',
    help_message: 'Setting up accounting stack from scratch for a new US entity.',
    form_source: 'contact_page',
    lead_type: 'organic',
    traffic_source: 'direct/other',
    utm_source: null,
    utm_medium: null,
    utm_campaign: null,
    utm_content: null,
    utm_term: null,
    gclid: null,
    fbclid: null,
    landing_url: 'https://outsourceaccountants.com/contact/',
    referrer: null,
    hoursAgo: 40,
  },
]

function ensureWebsiteFormSeedData(db: DatabaseSync): void {
  const sampleSeeded = db
    .prepare(
      `SELECT ca.id FROM contact_attributions ca
       JOIN contacts c ON c.id = ca.contact_id
       WHERE LOWER(c.email) = 'hannah.chen@northstarcloud.io'`
    )
    .get() as { id: number } | undefined
  if (sampleSeeded) return

  const findContact = db.prepare('SELECT id FROM contacts WHERE LOWER(email) = LOWER(?)')
  const updateContact = db.prepare(`
    UPDATE contacts
    SET job_title = '',
        last_name = CASE WHEN ? = 'landing_page' THEN '' ELSE last_name END,
        source = ?,
        client_type = ?,
        books_behind = ?,
        current_software = ?,
        primary_service = ?,
        help_message = ?,
        consent = 1,
        consent_at = COALESCE(consent_at, ?)
    WHERE id = ?
  `)
  const insertAttr = db.prepare(`
    INSERT OR IGNORE INTO contact_attributions
      (contact_id, form_source, lead_type, traffic_source, utm_source, utm_medium, utm_campaign,
       utm_content, utm_term, gclid, fbclid, landing_url, referrer, first_touched_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)

  for (const p of SEED_WEBSITE_LEAD_PROFILES) {
    const row = findContact.get(p.email) as { id: number } | undefined
    if (!row) continue
    const ts = isoHoursAgo(p.hoursAgo)
    updateContact.run(
      p.form_source,
      p.source,
      p.client_type,
      p.books_behind,
      p.current_software,
      p.primary_service,
      p.help_message,
      ts,
      row.id
    )
    insertAttr.run(
      row.id,
      p.form_source,
      p.lead_type,
      p.traffic_source,
      p.utm_source,
      p.utm_medium,
      p.utm_campaign,
      p.utm_content,
      p.utm_term,
      p.gclid,
      p.fbclid,
      p.landing_url,
      p.referrer,
      ts,
      ts,
      ts
    )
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
    DELETE FROM quotes;
    DELETE FROM products;
    DELETE FROM sequence_enrollments;
    DELETE FROM sequences;
    DELETE FROM lead_forms;
    DELETE FROM emails;
    DELETE FROM meetings;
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
    DELETE FROM contact_attributions;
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
    ['Hannah', 'Chen', 'hannah.chen@northstarcloud.io', '+1 (415) 555-0142', '', 'customer', 'connected', 'Website — Contact Us', 1, 1, isoHoursAgo(880), isoHoursAgo(8)],
    ['David', 'Kowalski', 'd.kowalski@northstarcloud.io', '+1 (415) 555-0188', '', 'evangelist', 'connected', 'Website — Contact Us', 1, 1, isoHoursAgo(840), isoHoursAgo(14)],
    ['Sophia', '', 'sophia@kestrelfintech.com', '+1 (212) 555-0193', '', 'opportunity', 'open_deal', 'Website — Bookkeeping Offer', 2, 2, isoHoursAgo(700), isoHoursAgo(3)],
    ['Liam', 'OConnor', 'liam.oconnor@kestrelfintech.com', '+1 (212) 555-0124', '', 'sql', 'in_progress', 'Website — Contact Us', 2, 2, isoHoursAgo(650), isoHoursAgo(22)],
    ['Amara', '', 'amara.okafor@veridianbio.com', '+1 (617) 555-0175', '', 'opportunity', 'open_deal', 'Website — Bookkeeping Offer', 3, 1, isoHoursAgo(600), isoHoursAgo(11)],
    ['Noah', 'Lindqvist', 'noah@atlaslogistics.ai', '+1 (312) 555-0161', '', 'customer', 'connected', 'Website — Contact Us', 4, 2, isoHoursAgo(520), isoHoursAgo(5)],
    ['Maya', '', 'maya.patel@atlaslogistics.ai', '+1 (312) 555-0190', '', 'customer', 'connected', 'Website — Bookkeeping Offer', 4, 4, isoHoursAgo(480), isoHoursAgo(19)],
    ['Lucas', 'Gomez', 'lucas@solsticegrid.com', '+1 (512) 555-0137', '', 'sql', 'in_progress', 'Website — Contact Us', 5, 3, isoHoursAgo(390), isoHoursAgo(7)],
    ['Claire', '', 'claire@meridianretail.co', '+1 (206) 555-0119', '', 'opportunity', 'open_deal', 'Website — Bookkeeping Offer', 6, 1, isoHoursAgo(340), isoHoursAgo(2)],
    ['Ethan', 'Wright', 'ewright@meridianretail.co', '+1 (206) 555-0155', '', 'opportunity', 'open', 'Website — Contact Us', 6, 1, isoHoursAgo(300), isoHoursAgo(16)],
    ['Zara', '', 'zara@cindersec.io', '+44 20 7946 0821', '', 'mql', 'new', 'Website — Bookkeeping Offer', 7, 3, isoHoursAgo(210), isoHoursAgo(10)],
    ['Oliver', 'Grant', 'oliver.grant@cindersec.io', '+44 20 7946 0845', '', 'lead', 'new', 'Website — Contact Us', 7, 5, isoHoursAgo(195), isoHoursAgo(26)],
    ['Nadia', '', 'nadia@helioshealth.io', '+1 (416) 555-0183', '', 'customer', 'connected', 'Website — Bookkeeping Offer', 8, 4, isoHoursAgo(170), isoHoursAgo(1)],
    ['Toby', 'Kim', 'toby.kim@helioshealth.io', '+1 (416) 555-0102', '', 'customer', 'connected', 'Website — Contact Us', 8, 4, isoHoursAgo(150), isoHoursAgo(12)],
    ['Rachel', '', 'rachel@solsticegrid.com', '+1 (512) 555-0177', '', 'mql', 'open', 'Website — Bookkeeping Offer', 5, 3, isoHoursAgo(90), isoHoursAgo(4)],
    ['Daniel', 'Park', 'daniel.park@veridianbio.com', '+1 (617) 555-0112', '', 'subscriber', 'new', 'Website — Contact Us', 3, 5, isoHoursAgo(40), isoHoursAgo(6)],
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

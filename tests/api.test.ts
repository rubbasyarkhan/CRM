import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { after, before, describe, it } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { createApp } from '../server/index.ts'
import { classifyLeadAttribution } from '../server/leadAttribution.ts'
import { getAppliedMigrations, rollbackMigration, runMigrations } from '../server/migrations.ts'
import {
  CURRENT_SOFTWARE_OPTIONS,
  PRIMARY_SERVICE_OPTIONS,
} from '../shared/leadTrackingConstants.ts'
import {
  ATTRIBUTION_COOKIE_MAX_AGE_SECONDS,
  ATTRIBUTION_COOKIE_TTL_MS,
  captureFirstTouchAttribution,
  getAttributionForSubmission,
  readFirstTouchCookie,
} from '../src/utils/leadTracking.ts'

describe('PulseCRM API End-to-End Integration Tests', () => {
  let baseUrl = ''
  let closeServer: () => Promise<void>

  before(async () => {
    const { app, db } = createApp(':memory:', { seedDemo: true })
    await new Promise<void>((resolve) => {
      const server = app.listen(0, () => {
        const addr = server.address() as AddressInfo
        baseUrl = `http://127.0.0.1:${addr.port}`
        closeServer = () =>
          new Promise<void>((res, rej) => {
            server.close((err) => {
              db.close()
              if (err) rej(err)
              else res()
            })
          })
        resolve()
      })
    })
  })

  after(async () => {
    if (closeServer) await closeServer()
  })

  async function apiJson<T>(path: string, init?: RequestInit): Promise<{ status: number; data: T }> {
    const res = await fetch(`${baseUrl}${path}`, {
      headers: { 'Content-Type': 'application/json' },
      ...init,
    })
    const data = (await res.json()) as T
    return { status: res.status, data }
  }

  it('serves health check and seeded database counts', async () => {
    const { status, data } = await apiJson<{
      status: string
      counts: { contacts: number; companies: number; deals: number; tickets: number }
    }>('/api/health')
    assert.equal(status, 200)
    assert.equal(data.status, 'ok')
    assert.ok(data.counts.contacts >= 10)
    assert.ok(data.counts.companies >= 5)
    assert.ok(data.counts.deals >= 8)
    assert.ok(data.counts.tickets >= 5)
  })

  it('computes live dashboard KPIs, funnel, and monthly revenue', async () => {
    const { status, data } = await apiJson<{
      kpis: { openPipelineValue: number; weightedForecast: number; closedWonRevenue: number; winRate: number }
      funnel: Array<{ key: string; count: number }>
      monthlyRevenue: Array<{ month: string; won: number; pipeline: number }>
    }>('/api/dashboard')
    assert.equal(status, 200)
    assert.ok(data.kpis.openPipelineValue > 0)
    assert.ok(data.kpis.weightedForecast > 0)
    assert.ok(data.kpis.closedWonRevenue > 0)
    assert.ok(data.kpis.winRate > 0)
    assert.equal(data.monthlyRevenue.length, 6)
    assert.ok(data.funnel.length >= 6)
  })

  it('supports full Contact CRUD, detail hydration, activity logging, and CSV export', async () => {
    const created = await apiJson<{ id: number; email: string }>('/api/contacts', {
      method: 'POST',
      body: JSON.stringify({
        first_name: 'Elena',
        last_name: 'Tester',
        email: 'elena.tester@example.com',
        job_title: 'Head of Ops',
        lifecycle_stage: 'mql',
        company_id: 1,
      }),
    })
    assert.equal(created.status, 201)
    const id = created.data.id

    // Log timeline call activity
    const act = await apiJson<{ id: number }>('/api/activities', {
      method: 'POST',
      body: JSON.stringify({
        type: 'call',
        subject: 'Intro qualification call',
        body: 'Budget approved for Q1.',
        contact_id: id,
      }),
    })
    assert.equal(act.status, 201)

    const detail = await apiJson<{
      record: { first_name: string }
      company: { name: string } | null
      activities: Array<{ subject: string }>
    }>(`/api/contacts/${id}`)
    assert.equal(detail.status, 200)
    assert.equal(detail.data.record.first_name, 'Elena')
    assert.ok(detail.data.company?.name)
    assert.ok(detail.data.activities.some((a) => a.subject === 'Intro qualification call'))

    const csvRes = await fetch(`${baseUrl}/api/contacts/export.csv`)
    assert.equal(csvRes.status, 200)
    const csvText = await csvRes.text()
    assert.ok(csvText.includes('elena.tester@example.com'))

    const del = await apiJson<{ deleted: boolean }>(`/api/contacts/${id}`, { method: 'DELETE' })
    assert.equal(del.status, 200)
    assert.equal(del.data.deleted, true)
  })

  it('moves Deal across Kanban stages, logs stage history, and auto-triggers active workflow', async () => {
    const created = await apiJson<{ id: number; stage: string }>('/api/deals', {
      method: 'POST',
      body: JSON.stringify({
        title: 'Quantum Analytics Suite',
        amount: 75000,
        stage: 'qualified_to_buy',
        company_id: 1,
        contact_id: 1,
      }),
    })
    assert.equal(created.status, 201)

    const moved = await apiJson<{ id: number; stage: string; stage_label: string }>(
      `/api/deals/${created.data.id}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ stage: 'contract_sent' }),
      }
    )
    assert.equal(moved.status, 200)
    assert.equal(moved.data.stage, 'contract_sent')

    const detail = await apiJson<{
      activities: Array<{ subject: string }>
      tasks: Array<{ title: string }>
    }>(`/api/deals/${created.data.id}`)
    assert.ok(detail.data.activities.some((a) => a.subject.includes('Contract Sent')))
    // Active workflow #2 ("Contract Sent Legal Review") should auto-create a task on this deal
    assert.ok(detail.data.tasks.some((t) => t.title.includes('Quantum Analytics Suite')))
  })

  it('executes Marketing Campaign send and logs timeline activities on matching contacts', async () => {
    const created = await apiJson<{ id: number }>('/api/campaigns', {
      method: 'POST',
      body: JSON.stringify({
        name: 'MQL Test Blast',
        subject: 'Quick demo invite',
        body: 'Let us walk you through PulseCRM.',
        segment: 'mql',
      }),
    })
    assert.equal(created.status, 201)

    const sent = await apiJson<{
      campaign: { status: string; sent_count: number; open_count: number }
      targetedContacts: number
    }>(`/api/campaigns/${created.data.id}/send`, { method: 'POST' })
    assert.equal(sent.status, 200)
    assert.equal(sent.data.campaign.status, 'sent')
    assert.ok(sent.data.targetedContacts >= 1)
    assert.equal(sent.data.campaign.sent_count, sent.data.targetedContacts)
  })

  it('runs Operations Workflow on demand and records workflow_runs history', async () => {
    const res = await apiJson<{
      affectedCount: number
      summary: string
      workflow: { run_count: number; recent_runs: Array<{ summary: string }> }
    }>('/api/workflows/1/run', { method: 'POST' })
    assert.equal(res.status, 200)
    assert.ok(res.data.affectedCount >= 1)
    assert.ok(res.data.workflow.recent_runs.length >= 1)
  })

  it('returns cross-object matches from Global Search', async () => {
    const res = await apiJson<{
      contacts: Array<{ email: string }>
      companies: Array<{ name: string }>
      deals: Array<{ title: string }>
    }>('/api/search?q=Northstar')
    assert.equal(res.status, 200)
    assert.ok(res.data.companies.length >= 1)
    assert.ok(res.data.deals.length >= 1)
  })

  it('sets HTTP security headers and never leaks password hashes from /api/owners', async () => {
    const res = await fetch(`${baseUrl}/api/owners`)
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(res.headers.get('x-frame-options'), 'DENY')
    assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin')
    const owners = (await res.json()) as Array<Record<string, unknown>>
    assert.ok(owners.length >= 5)
    assert.equal('password_hash' in owners[0], false)
  })

  it('supports scrypt account registration, login, session cookie auth, and logout revocation', async () => {
    const reg = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Security Tester',
        email: 'sec.tester@pulsecrm.io',
        password: 'StrongPassword!123',
        role: 'Security Admin',
        rbac_role: 'admin',
      }),
    })
    assert.equal(reg.status, 201)
    const setCookie = reg.headers.get('set-cookie') ?? ''
    assert.ok(setCookie.includes('pulsecrm_session='))
    assert.ok(setCookie.includes('HttpOnly'))

    // Reject wrong password
    const badLogin = await apiJson<{ error: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'sec.tester@pulsecrm.io', password: 'WrongPassword!' }),
    })
    assert.equal(badLogin.status, 401)

    // Verify session via cookie
    const cookieHeader = setCookie.split(';')[0]
    const me = await apiJson<{ authenticated: boolean; user: { email: string } | null }>(
      '/api/auth/me',
      { headers: { Cookie: cookieHeader } }
    )
    assert.equal(me.status, 200)
    assert.equal(me.data.authenticated, true)
    assert.equal(me.data.user?.email, 'sec.tester@pulsecrm.io')

    // Logout revokes session
    await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: cookieHeader },
    })
    const meAfter = await apiJson<{ authenticated: boolean }>('/api/auth/me', {
      headers: { Cookie: cookieHeader },
    })
    assert.equal(meAfter.data.authenticated, false)
  })

  it('issues scoped API keys, enforces auth when enabled, and blocks revoked keys', async () => {
    // Sign in first via demo-login to get admin session
    const demo = await fetch(`${baseUrl}/api/auth/demo-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ownerId: 1 }),
    })
    assert.equal(demo.status, 200)
    const cookieHeader = (demo.headers.get('set-cookie') ?? '').split(';')[0]

    // Create API key
    const createdKey = await apiJson<{ key: { id: number }; plaintext: string }>(
      '/api/security/api-keys',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
        body: JSON.stringify({ name: 'Zapier Integration Key', scopes: 'read:crm,write:crm' }),
      }
    )
    assert.equal(createdKey.status, 201)
    assert.ok(createdKey.data.plaintext.startsWith('pk_live_'))

    // Enable strict auth enforcement
    const enforceOn = await apiJson<{ enforceAuth: boolean }>('/api/security/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify({ enforceAuth: true }),
    })
    assert.equal(enforceOn.status, 200)
    assert.equal(enforceOn.data.enforceAuth, true)

    // Unauthenticated call now fails with 401
    const unauthed = await apiJson<{ error: string }>('/api/contacts')
    assert.equal(unauthed.status, 401)

    // Bearer API key succeeds
    const authedWithKey = await apiJson<Array<{ id: number }>>('/api/contacts', {
      headers: { Authorization: `Bearer ${createdKey.data.plaintext}` },
    })
    assert.equal(authedWithKey.status, 200)
    assert.ok(authedWithKey.data.length >= 10)

    // Revoke key -> now rejected with 401
    await apiJson('/api/security/api-keys/' + createdKey.data.key.id, {
      method: 'DELETE',
      headers: { Cookie: cookieHeader },
    })
    const revokedAttempt = await apiJson<{ error: string }>('/api/contacts', {
      headers: { Authorization: `Bearer ${createdKey.data.plaintext}` },
    })
    assert.equal(revokedAttempt.status, 401)

    // Turn enforcement back off for remaining tests
    await apiJson('/api/security/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify({ enforceAuth: false }),
    })
  })

  it('connects HubSpot ecosystem apps with masked secrets, blocks SSRF URLs, and runs webhooks + inbound lead capture', async () => {
    const apps = await apiJson<Array<{ slug: string; status: string }>>('/api/integrations')
    assert.equal(apps.status, 200)
    assert.equal(apps.data.length, 24)

    // SSRF guard blocks loopback webhook URL
    const ssrf = await apiJson<{ error: string }>('/api/integrations/slack/connect', {
      method: 'POST',
      body: JSON.stringify({ config: { webhook_url: 'http://127.0.0.1:8080/internal' } }),
    })
    assert.equal(ssrf.status, 400)

    // Valid connect masks api_key in response
    const connected = await apiJson<{ status: string; config: Record<string, string> }>(
      '/api/integrations/twilio/connect',
      {
        method: 'POST',
        body: JSON.stringify({
          config: { account_label: 'US Sales', api_key: 'sk_live_supersecretvalue9999' },
        }),
      }
    )
    assert.equal(connected.status, 200)
    assert.equal(connected.data.status, 'connected')
    assert.ok(!connected.data.config.api_key.includes('supersecretvalue'))

    // Outbound webhook creation & HMAC-SHA256 signed test event
    const wh = await apiJson<{ webhook: { id: number }; signing_secret: string }>('/api/webhooks', {
      method: 'POST',
      body: JSON.stringify({
        name: 'CRM Events Test',
        target_url: 'https://hooks.example.com/pulsecrm',
        events: 'contact.created,deal.stage_changed',
      }),
    })
    assert.equal(wh.status, 201)
    assert.ok(wh.data.signing_secret.startsWith('whsec_'))

    const testEvent = await apiJson<{ signature: string; delivery: { status_code: number } }>(
      `/api/webhooks/${wh.data.webhook.id}/test`,
      { method: 'POST' }
    )
    assert.equal(testEvent.status, 200)
    assert.ok(testEvent.data.signature.startsWith('sha256='))

    // Inbound Lead Capture rejects unauthorized token, succeeds with workspace token
    const badLead = await apiJson<{ error: string }>('/api/webhooks/inbound/lead', {
      method: 'POST',
      body: JSON.stringify({ first_name: 'Unauth', email: 'unauth@example.com' }),
    })
    assert.equal(badLead.status, 401)

    const authMe = await apiJson<{ inboundWebhookToken: string }>('/api/auth/me')
    const captured = await apiJson<{ created: boolean; contact: { email: string; company_name: string } }>(
      '/api/webhooks/inbound/lead',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Webhook-Token': authMe.data.inboundWebhookToken,
        },
        body: JSON.stringify({
          first_name: 'Ava',
          last_name: 'Webhook',
          email: 'ava.webhook@acmerobotics.io',
          company: 'Acme Robotics Inc',
          source: 'Typeform',
        }),
      }
    )
    assert.equal(captured.status, 201)
    assert.equal(captured.data.created, true)
    assert.equal(captured.data.contact.company_name, 'Acme Robotics Inc')

    // Audit log recorded events
    const logs = await apiJson<Array<{ action: string }>>('/api/security/audit-logs')
    assert.equal(logs.status, 200)
    assert.ok(logs.data.some((l) => l.action === 'webhook.inbound_lead'))
  })

  it('ingests Calendly bookings (create + cancel) and auto-populates Contact, Company, Deal, Meeting, and Timeline', async () => {
    // Reject unauthorized Calendly webhook
    const unauth = await apiJson<{ error: string }>('/api/webhooks/calendly', {
      method: 'POST',
      body: JSON.stringify({ event: 'invitee.created', payload: { email: 'noauth@example.com' } }),
    })
    assert.equal(unauth.status, 401)

    const authMe = await apiJson<{ inboundWebhookToken: string }>('/api/auth/me')
    const externalUri = 'https://api.calendly.com/scheduled_events/evt_test_999/invitees/inv_999'

    const booked = await apiJson<{
      meeting: { id: number; status: string; source: string; company_name: string }
      contactId: number
      contactCreated: boolean
      dealId: number | null
    }>('/api/webhooks/calendly', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Webhook-Token': authMe.data.inboundWebhookToken,
      },
      body: JSON.stringify({
        event: 'invitee.created',
        payload: {
          uri: externalUri,
          name: 'Priya Sharma',
          email: 'priya.sharma@novafintech.io',
          questions_and_answers: [
            { question: 'Company Name', answer: 'Nova FinTech' },
            { question: 'Goal', answer: 'Automate B2B lead generation' },
          ],
          scheduled_event: {
            name: 'Lead Gen Discovery (30m)',
            start_time: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
            location: { join_url: 'https://zoom.us/j/555123456' },
          },
        },
      }),
    })
    assert.equal(booked.status, 201)
    assert.equal(booked.data.contactCreated, true)
    assert.equal(booked.data.meeting.source, 'calendly')
    assert.equal(booked.data.meeting.company_name, 'Nova FinTech')
    assert.ok(booked.data.dealId !== null)

    // Verify contact detail now includes the meeting
    const detail = await apiJson<{
      record: { lifecycle_stage: string }
      meetings: Array<{ id: number; status: string }>
    }>(`/api/contacts/${booked.data.contactId}`)
    assert.equal(detail.status, 200)
    assert.equal(detail.data.record.lifecycle_stage, 'sql')
    assert.ok(detail.data.meetings.some((m) => m.id === booked.data.meeting.id))

    // Cancel via Calendly webhook -> status transitions to canceled
    const canceled = await apiJson<{ meeting: { status: string } }>('/api/webhooks/calendly', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Webhook-Token': authMe.data.inboundWebhookToken,
      },
      body: JSON.stringify({
        event: 'invitee.canceled',
        payload: { uri: externalUri, email: 'priya.sharma@novafintech.io' },
      }),
    })
    assert.equal(canceled.status, 200)
    assert.equal(canceled.data.meeting.status, 'canceled')
  })

  it('syncs inbound client emails and sends outbound replies linked to client profiles', async () => {
    const authMe = await apiJson<{ inboundWebhookToken: string }>('/api/auth/me')

    const inbound = await apiJson<{
      email: { id: number; folder: string; contact_id: number; company_name: string }
      contactCreated: boolean
    }>('/api/webhooks/mail/inbound', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Webhook-Token': authMe.data.inboundWebhookToken,
      },
      body: JSON.stringify({
        from_name: 'Carlos Vega',
        from_email: 'carlos@summitdata.ai',
        subject: 'Enterprise Lead Gen Pricing Inquiry',
        body: 'Hi, we want to connect Calendly and Gmail for 20 reps.',
        provider: 'gmail',
      }),
    })
    assert.equal(inbound.status, 201)
    assert.equal(inbound.data.contactCreated, true)
    assert.equal(inbound.data.email.folder, 'inbox')
    assert.equal(inbound.data.email.company_name, 'Summitdata')

    // Send outbound reply
    const sent = await apiJson<{ id: number; folder: string; contact_id: number }>(
      '/api/emails/send',
      {
        method: 'POST',
        body: JSON.stringify({
          to_email: 'carlos@summitdata.ai',
          to_name: 'Carlos Vega',
          subject: 'Re: Enterprise Lead Gen Pricing Inquiry',
          body: 'Thanks Carlos! Here is my Calendly link to book a quick demo.',
          contact_id: inbound.data.email.contact_id,
        }),
      }
    )
    assert.equal(sent.status, 201)
    assert.equal(sent.data.folder, 'sent')

    // Verify both emails appear on contact detail
    const detail = await apiJson<{ emails: Array<{ id: number; direction: string }> }>(
      `/api/contacts/${inbound.data.email.contact_id}`
    )
    assert.equal(detail.status, 200)
    assert.ok(detail.data.emails.some((e) => e.direction === 'inbound'))
    assert.ok(detail.data.emails.some((e) => e.direction === 'outbound'))
  })

  it('parses UTF-8 BOM CSV, auto-maps columns, previews duplicates, and commits bulk leads in skip and update modes', async () => {
    const csvWithBom =
      '\uFEFFFirst Name,Last Name,Work Email,Job Title,Company Name,Website,Phone\n' +
      'Elena,Marquez,elena.marquez@stratosdata.io,"VP, Growth & Ops",Stratos Data Inc,https://www.stratosdata.io,+1-415-555-0191\n' +
      'Hannah,Chen,hannah.chen@northstarcloud.io,Chief Engineering Officer,Northstar Cloud Systems,northstarcloud.io,+1-415-555-9999\n' +
      'Bad,Row,not-an-email,Analyst,Bad Corp,bad.io,\n'

    const preview = await apiJson<{
      headers: string[]
      suggestedMapping: { email: string; first_name?: string; company?: string; job_title?: string }
      totalRows: number
      validRows: number
      duplicateEmails: number
      invalidRows: number
    }>('/api/contacts/import/preview', {
      method: 'POST',
      body: JSON.stringify({ csvText: csvWithBom }),
    })
    assert.equal(preview.status, 200)
    assert.equal(preview.data.suggestedMapping.email, 'Work Email')
    assert.equal(preview.data.suggestedMapping.company, 'Company Name')
    assert.equal(preview.data.totalRows, 3)
    assert.equal(preview.data.validRows, 1)
    assert.equal(preview.data.duplicateEmails, 1)
    assert.equal(preview.data.invalidRows, 1)

    // 1. Commit in skip mode: creates Elena + Stratos Data Inc, skips Hannah, flags invalid row
    const skipRes = await apiJson<{
      createdContacts: number
      updatedContacts: number
      skippedDuplicates: number
      createdCompanies: number
      invalidRows: number
    }>('/api/contacts/import/commit', {
      method: 'POST',
      body: JSON.stringify({
        csvText: csvWithBom,
        mapping: preview.data.suggestedMapping,
        duplicateMode: 'skip',
        defaultLifecycle: 'mql',
        defaultSource: 'Apollo Outbound',
      }),
    })
    assert.equal(skipRes.status, 201)
    assert.equal(skipRes.data.createdContacts, 1)
    assert.equal(skipRes.data.skippedDuplicates, 1)
    assert.equal(skipRes.data.createdCompanies, 1)
    assert.equal(skipRes.data.invalidRows, 1)

    // 2. Commit in update mode: updates existing Hannah's job_title and Elena without duplicating companies
    const updateRes = await apiJson<{
      createdContacts: number
      updatedContacts: number
      createdCompanies: number
    }>('/api/contacts/import/commit', {
      method: 'POST',
      body: JSON.stringify({
        csvText: csvWithBom,
        mapping: preview.data.suggestedMapping,
        duplicateMode: 'update',
      }),
    })
    assert.equal(updateRes.status, 201)
    assert.equal(updateRes.data.createdContacts, 0)
    assert.equal(updateRes.data.updatedContacts, 2)
    assert.equal(updateRes.data.createdCompanies, 0)

    // Verify quoted comma job title preserved cleanly on Elena
    const contacts = await apiJson<Array<{ email: string; job_title: string; company_name: string }>>(
      '/api/contacts?search=stratosdata'
    )
    assert.equal(contacts.data.length, 1)
    assert.equal(contacts.data[0].job_title, 'VP, Growth & Ops')
    assert.equal(contacts.data[0].company_name, 'Stratos Data Inc')
  })

  it('computes live 0-100 Lead Scores and captures leads via Public Embeddable Forms with Deal & Calendly redirect', async () => {
    const hotContacts = await apiJson<Array<{ id: number; lead_score: number }>>(
      '/api/contacts?minScore=70'
    )
    assert.equal(hotContacts.status, 200)
    assert.ok(hotContacts.data.length >= 4)
    assert.ok(hotContacts.data.every((c) => c.lead_score >= 70))

    const forms = await apiJson<Array<{ slug: string; submission_count: number }>>('/api/forms')
    assert.equal(forms.status, 200)
    assert.ok(forms.data.length >= 3)

    const demoForm = forms.data.find((f) => f.slug === 'book-live-demo') ?? forms.data[0]
    const submitted = await apiJson<{
      submitted: boolean
      contactId: number
      dealId: number | null
      redirectUrl: string | null
    }>(`/api/forms/public/${demoForm.slug}/submit`, {
      method: 'POST',
      body: JSON.stringify({
        first_name: 'Nora',
        last_name: 'Vance',
        email: 'nora.vance@zenithcloud.io',
        company: 'Zenith Cloud Corp',
        notes: 'Need demo for 25 reps',
      }),
    })
    assert.equal(submitted.status, 201)
    assert.equal(submitted.data.submitted, true)
    assert.ok(submitted.data.contactId > 0)
    assert.ok(submitted.data.dealId !== null)
    assert.ok(submitted.data.redirectUrl?.includes('calendly.com'))
  })

  it('enrolls leads in Outbound Sequences, personalizes merge tags, and auto-stops on inbound email reply', async () => {
    const contactRes = await apiJson<{ id: number; email: string }>('/api/contacts', {
      method: 'POST',
      body: JSON.stringify({
        first_name: 'Tariq',
        last_name: 'Mansoor',
        email: 'tariq@hyperionlabs.ai',
        company_id: 1,
        lifecycle_stage: 'mql',
      }),
    })
    assert.equal(contactRes.status, 201)

    const enrolled = await apiJson<{ id: number; current_step: number; status: string }>(
      '/api/sequences/1/enroll',
      {
        method: 'POST',
        body: JSON.stringify({ contact_id: contactRes.data.id }),
      }
    )
    assert.equal(enrolled.status, 201)
    assert.equal(enrolled.data.status, 'active')

    // Execute Step 1 -> sends personalized email using {{first_name}} and {{company}}
    const step1 = await apiJson<{ executedStep: number; channel: string; subject: string }>(
      `/api/sequences/enrollments/${enrolled.data.id}/advance`,
      { method: 'POST' }
    )
    assert.equal(step1.status, 200)
    assert.equal(step1.data.executedStep, 1)
    assert.ok(step1.data.subject.includes('Northstar'))

    // Lead replies via inbound mail webhook -> sequence auto-stops!
    const authMe = await apiJson<{ inboundWebhookToken: string }>('/api/auth/me')
    await apiJson('/api/webhooks/mail/inbound', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Webhook-Token': authMe.data.inboundWebhookToken,
      },
      body: JSON.stringify({
        from_name: 'Tariq Mansoor',
        from_email: 'tariq@hyperionlabs.ai',
        subject: 'Re: Quick question',
        body: 'Sounds great, let us talk Tuesday!',
      }),
    })

    const seqs = await apiJson<
      Array<{ id: number; enrollments: Array<{ id: number; status: string }> }>
    >('/api/sequences')
    const seq1 = seqs.data.find((s) => s.id === 1)!
    const updatedEnroll = seq1.enrollments.find((e) => e.id === enrolled.data.id)!
    assert.equal(updatedEnroll.status, 'replied_stopped')
  })

  it('creates Client Quotes from Products and auto-closes linked Deal Won when Quote is accepted', async () => {
    const deal = await apiJson<{ id: number; stage: string }>('/api/deals', {
      method: 'POST',
      body: JSON.stringify({
        title: 'Solstice Annual Growth Deal',
        amount: 24000,
        stage: 'contract_sent',
        company_id: 5,
        contact_id: 8,
      }),
    })
    assert.equal(deal.status, 201)

    const quote = await apiJson<{ id: number; quote_number: string; total: number; status: string }>(
      '/api/quotes',
      {
        method: 'POST',
        body: JSON.stringify({
          title: 'Solstice Growth Suite Proposal',
          deal_id: deal.data.id,
          contact_id: 8,
          company_id: 5,
          discount_pct: 10,
          items: [
            { product_id: 1, name: 'PulseCRM Growth Suite', quantity: 2, unit_price: 24000 },
          ],
        }),
      }
    )
    assert.equal(quote.status, 201)
    assert.equal(quote.data.total, 43200)

    const accepted = await apiJson<{ status: string }>(`/api/quotes/${quote.data.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'accepted' }),
    })
    assert.equal(accepted.status, 200)
    assert.equal(accepted.data.status, 'accepted')

    // Linked deal should now automatically be closed_won at $43,200!
    const updatedDeal = await apiJson<{ record: { stage: string; amount: number } }>(
      `/api/deals/${deal.data.id}`
    )
    assert.equal(updatedDeal.data.record.stage, 'closed_won')
    assert.equal(updatedDeal.data.record.amount, 43200)
  })

  it('normalizes Vercel serverless API rewrite paths cleanly and exposes all 24 native connectors', async () => {
    const { normalizeVercelApiUrl } = await import('../server/vercelHandler.ts')
    assert.equal(
      normalizeVercelApiUrl('/api?__path=contacts&minScore=70'),
      '/api/contacts?minScore=70'
    )
    assert.equal(
      normalizeVercelApiUrl('/api/deals?stage=closed_won&__path=deals'),
      '/api/deals?stage=closed_won'
    )
    assert.equal(normalizeVercelApiUrl('/health'), '/api/health')

    const integrations = await apiJson<Array<{ slug: string; category: string }>>(
      '/api/integrations'
    )
    assert.equal(integrations.status, 200)
    assert.equal(integrations.data.length, 24)
    for (const expectedSlug of [
      'calendly',
      'gmail',
      'whatsapp',
      'microsoft_teams',
      'apollo',
      'linkedin_sales_nav',
      'clearbit_clay',
      'meta_lead_ads',
      'quickbooks',
      'zendesk_intercom',
    ]) {
      assert.ok(
        integrations.data.some((item) => item.slug === expectedSlug),
        `Expected native integration ${expectedSlug} to be registered`
      )
    }
  })

  it('persists first-touch cookie for 30 days without overwriting across navigation or new campaigns', () => {
    const startMs = Date.UTC(2026, 11, 1, 10, 0, 0)
    let savedCookieHeader = ''

    const firstVisit = captureFirstTouchAttribution({
      url: 'https://outsourceaccountants.com/bookkeeping-offer/?gclid=clk_123&utm_source=google&utm_medium=cpc&utm_campaign=q4_bookkeeping&utm_content=hero_a&utm_term=catchup',
      referrer: 'https://www.google.com/',
      cookieString: '',
      nowMs: startMs,
      isHttps: true,
      writeCookie: (hdr) => {
        savedCookieHeader = hdr
      },
    })

    assert.ok(savedCookieHeader.includes(`Max-Age=${ATTRIBUTION_COOKIE_MAX_AGE_SECONDS}`))
    assert.ok(savedCookieHeader.includes('SameSite=Lax'))
    assert.ok(savedCookieHeader.includes('Secure'))
    assert.equal(firstVisit.gclid, 'clk_123')
    assert.equal(firstVisit.utm_source, 'google')
    assert.equal(firstVisit.utm_medium, 'cpc')
    assert.equal(firstVisit.referrer, 'https://www.google.com/')

    const cookiePair = savedCookieHeader.split(';')[0]

    // Visitor navigates from landing page to /contact/ and later returns via Meta ad within 30 days
    const onContactNav = getAttributionForSubmission({
      url: 'https://outsourceaccountants.com/contact/',
      referrer: 'https://outsourceaccountants.com/bookkeeping-offer/',
      cookieString: cookiePair,
      nowMs: startMs + 60 * 60 * 1000,
    })
    assert.equal(onContactNav.gclid, 'clk_123')
    assert.equal(onContactNav.utm_source, 'google')
    assert.equal(
      onContactNav.landing_url,
      'https://outsourceaccountants.com/bookkeeping-offer/?gclid=clk_123&utm_source=google&utm_medium=cpc&utm_campaign=q4_bookkeeping&utm_content=hero_a&utm_term=catchup'
    )

    const onReturnPaidMeta = captureFirstTouchAttribution({
      url: 'https://outsourceaccountants.com/contact/?fbclid=fb_999&utm_source=facebook&utm_medium=paid_social',
      referrer: 'https://www.facebook.com/',
      cookieString: cookiePair,
      nowMs: startMs + 5 * 24 * 60 * 60 * 1000,
    })
    assert.equal(onReturnPaidMeta.gclid, 'clk_123')
    assert.equal(onReturnPaidMeta.fbclid, null)
    assert.equal(onReturnPaidMeta.utm_source, 'google')

    // Cookie expires after 30 days so fresh touch can be captured
    const afterExpiry = readFirstTouchCookie(cookiePair, startMs + ATTRIBUTION_COOKIE_TTL_MS + 1000)
    assert.equal(afterExpiry, null)
  })

  it('applies attribution classification priority accurately across Google Paid, Meta Paid, Organic Referrers, and Defaults', () => {
    const g1 = classifyLeadAttribution('landing_page', { gclid: 'x' })
    assert.equal(g1.lead_type, 'paid')
    assert.equal(g1.traffic_source, 'google')

    const g2 = classifyLeadAttribution('contact_page', {
      utm_source: 'google',
      utm_medium: 'CPC',
    })
    assert.equal(g2.lead_type, 'paid')
    assert.equal(g2.traffic_source, 'google')

    const m1 = classifyLeadAttribution('landing_page', { fbclid: 'fb_1' })
    assert.equal(m1.lead_type, 'paid')
    assert.equal(m1.traffic_source, 'meta')

    for (const src of ['facebook', 'fb', 'instagram', 'ig', 'meta']) {
      const m = classifyLeadAttribution('contact_page', {
        utm_source: src,
        utm_medium: 'paid_social',
      })
      assert.equal(m.lead_type, 'paid')
      assert.equal(m.traffic_source, 'meta')
    }

    const orgGoogleRef = classifyLeadAttribution('landing_page', {
      referrer: 'https://www.google.com/search?q=outsource+bookkeeping',
      landing_url: 'https://outsourceaccountants.com/bookkeeping-offer/',
    })
    assert.equal(orgGoogleRef.lead_type, 'organic')
    assert.equal(orgGoogleRef.traffic_source, 'google')

    const orgMetaRef = classifyLeadAttribution('contact_page', {
      referrer: 'https://l.instagram.com/',
      landing_url: 'https://outsourceaccountants.com/contact/',
    })
    assert.equal(orgMetaRef.lead_type, 'organic')
    assert.equal(orgMetaRef.traffic_source, 'meta')

    const orgOtherRef = classifyLeadAttribution('contact_page', {
      referrer: 'https://www.bing.com/search?q=accounting',
      landing_url: 'https://outsourceaccountants.com/contact/',
    })
    assert.equal(orgOtherRef.lead_type, 'organic')
    assert.equal(orgOtherRef.traffic_source, 'direct/other')

    const defLanding = classifyLeadAttribution('landing_page', {})
    assert.equal(defLanding.lead_type, 'paid')
    assert.equal(defLanding.traffic_source, 'direct/other')

    const defContact = classifyLeadAttribution('contact_page', {})
    assert.equal(defContact.lead_type, 'organic')
    assert.equal(defContact.traffic_source, 'direct/other')
  })

  it('passes Required Attribution Scenarios Test 1-4, Contacts Filters, Detail Separation, and Cascade Delete', async () => {
    // Test 1: Google Paid Landing Page (/bookkeeping-offer/?gclid=x&utm_source=google&utm_medium=cpc)
    let lpCookie = ''
    const t1Attr = getAttributionForSubmission({
      url: 'https://outsourceaccountants.com/bookkeeping-offer/?gclid=x&utm_source=google&utm_medium=cpc',
      referrer: '',
      cookieString: '',
      writeCookie: (hdr) => {
        lpCookie = hdr.split(';')[0]
      },
    })
    assert.ok(lpCookie.includes('oa_first_touch_attribution='))

    const t1 = await apiJson<{
      submitted: boolean
      created: boolean
      contactId: number
      contact: { first_name: string; last_name: string; books_behind: string; consent: number }
      attribution: {
        form_source: string
        lead_type: string
        traffic_source: string
        gclid: string | null
        utm_source: string | null
        utm_medium: string | null
      }
    }>('/api/intake/website-form', {
      method: 'POST',
      body: JSON.stringify({
        form_source: 'landing_page',
        first_name: 'Oliver',
        email: 'oliver.googlepaid@example.com',
        books_behind: 'Yes',
        phone: '+1 555-201-1001',
        consent: true,
        attribution: t1Attr,
      }),
    })
    assert.equal(t1.status, 201)
    assert.equal(t1.data.contact.last_name, '')
    assert.equal(t1.data.contact.books_behind, 'Yes')
    assert.equal(t1.data.contact.consent, 1)
    assert.equal(t1.data.attribution.form_source, 'landing_page')
    assert.equal(t1.data.attribution.lead_type, 'paid')
    assert.equal(t1.data.attribution.traffic_source, 'google')
    assert.equal(t1.data.attribution.gclid, 'x')
    assert.equal(t1.data.attribution.utm_source, 'google')
    assert.equal(t1.data.attribution.utm_medium, 'cpc')

    // Test 2: Meta Paid Landing Page (/bookkeeping-offer/?fbclid=x&utm_source=facebook)
    const t2Attr = getAttributionForSubmission({
      url: 'https://outsourceaccountants.com/bookkeeping-offer/?fbclid=x&utm_source=facebook',
      referrer: '',
      cookieString: '',
    })
    const t2 = await apiJson<{
      contactId: number
      attribution: {
        form_source: string
        lead_type: string
        traffic_source: string
        fbclid: string | null
        utm_source: string | null
      }
    }>('/api/intake/website-form', {
      method: 'POST',
      body: JSON.stringify({
        form_source: 'landing_page',
        first_name: 'Sonia',
        email: 'sonia.metapaid@example.com',
        business_name: 'Sonia Bakery LLC',
        books_behind: 'No',
        phone: '+1 555-202-2002',
        consent: true,
        attribution: t2Attr,
      }),
    })
    assert.equal(t2.status, 201)
    assert.equal(t2.data.attribution.form_source, 'landing_page')
    assert.equal(t2.data.attribution.lead_type, 'paid')
    assert.equal(t2.data.attribution.traffic_source, 'meta')
    assert.equal(t2.data.attribution.fbclid, 'x')
    assert.equal(t2.data.attribution.utm_source, 'facebook')

    // Test 3: Direct Contact Form (/contact/ without ad params or external referrer)
    const t3Attr = getAttributionForSubmission({
      url: 'https://outsourceaccountants.com/contact/',
      referrer: '',
      cookieString: '',
    })
    const t3 = await apiJson<{
      contactId: number
      contact: {
        first_name: string
        last_name: string
        client_type: string
        current_software: string
        primary_service: string
        help_message: string
      }
      attribution: { form_source: string; lead_type: string; traffic_source: string }
    }>('/api/intake/website-form', {
      method: 'POST',
      body: JSON.stringify({
        form_source: 'contact_page',
        client_type: 'Business Owner',
        full_name: 'Maya Patel Green',
        work_email: 'maya.direct@example.com',
        business_name: 'Green Horizon Dental',
        phone: '+1 555-203-3003',
        current_software: 'QuickBooks Online',
        primary_service: 'Monthly bookkeeping',
        help_message: 'Need ongoing monthly close by the 10th.',
        consent: true,
        attribution: t3Attr,
      }),
    })
    assert.equal(t3.status, 201)
    assert.equal(t3.data.contact.first_name, 'Maya')
    assert.equal(t3.data.contact.last_name, 'Patel Green')
    assert.equal(t3.data.contact.client_type, 'Business Owner')
    assert.equal(t3.data.contact.current_software, 'QuickBooks Online')
    assert.equal(t3.data.contact.primary_service, 'Monthly bookkeeping')
    assert.equal(t3.data.attribution.form_source, 'contact_page')
    assert.equal(t3.data.attribution.lead_type, 'organic')
    assert.equal(t3.data.attribution.traffic_source, 'direct/other')

    // Test 4: Paid Ad Click Followed by Navigation to /contact/ & Submit Contact Form
    let t4Cookie = ''
    captureFirstTouchAttribution({
      url: 'https://outsourceaccountants.com/bookkeeping-offer/?gclid=g_cross_4&utm_source=google&utm_medium=cpc&utm_campaign=cpa_brand&utm_content=rsa_1&utm_term=bookkeeping_services',
      referrer: 'https://www.google.com/',
      cookieString: '',
      writeCookie: (hdr) => {
        t4Cookie = hdr.split(';')[0]
      },
    })
    const t4Attr = getAttributionForSubmission({
      url: 'https://outsourceaccountants.com/contact/',
      referrer: 'https://outsourceaccountants.com/bookkeeping-offer/',
      cookieString: t4Cookie,
    })
    const t4 = await apiJson<{
      contactId: number
      attribution: {
        form_source: string
        lead_type: string
        traffic_source: string
        gclid: string | null
        utm_source: string | null
        utm_medium: string | null
        utm_campaign: string | null
        utm_content: string | null
        utm_term: string | null
        landing_url: string | null
      }
    }>('/api/intake/website-form', {
      method: 'POST',
      body: JSON.stringify({
        form_source: 'contact_page',
        client_type: 'Accounting Firm',
        full_name: 'Devon CPA',
        work_email: 'devon.crossnav@example.com',
        phone: '+1 555-204-4004',
        current_software: 'Xero',
        primary_service: 'White-label accounting',
        consent: true,
        attribution: t4Attr,
      }),
    })
    assert.equal(t4.status, 201)
    assert.equal(t4.data.attribution.form_source, 'contact_page')
    assert.equal(t4.data.attribution.lead_type, 'paid')
    assert.equal(t4.data.attribution.traffic_source, 'google')
    assert.equal(t4.data.attribution.gclid, 'g_cross_4')
    assert.equal(t4.data.attribution.utm_source, 'google')
    assert.equal(t4.data.attribution.utm_medium, 'cpc')
    assert.equal(t4.data.attribution.utm_campaign, 'cpa_brand')
    assert.equal(t4.data.attribution.utm_content, 'rsa_1')
    assert.equal(t4.data.attribution.utm_term, 'bookkeeping_services')
    assert.ok(t4.data.attribution.landing_url?.includes('/bookkeeping-offer/'))

    // Contacts list filters (leadType, trafficSource, formSource) & Detail separation
    const paidGoogleContactPage = await apiJson<
      Array<{ id: number; email: string; lead_type: string; traffic_source: string; form_source: string }>
    >('/api/contacts?leadType=paid&trafficSource=google&formSource=contact_page')
    assert.equal(paidGoogleContactPage.status, 200)
    assert.ok(paidGoogleContactPage.data.some((c) => c.id === t4.data.contactId))

    const detail4 = await apiJson<{
      record: { id: number; client_type: string; title?: unknown }
      attribution: { form_source: string; lead_type: string; traffic_source: string; gclid: string }
    }>(`/api/contacts/${t4.data.contactId}`)
    assert.equal(detail4.status, 200)
    assert.equal(detail4.data.record.client_type, 'Accounting Firm')
    assert.equal('title' in detail4.data.record, false)
    assert.equal(detail4.data.attribution.gclid, 'g_cross_4')

    const csvRes = await fetch(`${baseUrl}/api/contacts/export.csv`)
    const csvText = await csvRes.text()
    assert.ok(csvText.includes('lead_type,traffic_source,form_source'))
    assert.ok(csvText.includes('devon.crossnav@example.com'))

    // Duplicate email re-submission must preserve first-touch attribution
    const dupRes = await apiJson<{
      created: boolean
      attributionPreserved: boolean
      attribution: { lead_type: string; traffic_source: string; gclid: string }
    }>('/api/intake/website-form', {
      method: 'POST',
      body: JSON.stringify({
        form_source: 'contact_page',
        client_type: 'Business Owner',
        full_name: 'Oliver Repeat',
        work_email: 'oliver.googlepaid@example.com',
        phone: '+1 555-201-1001',
        consent: true,
        attribution: { fbclid: 'later_meta_click', utm_source: 'facebook', utm_medium: 'paid_social' },
      }),
    })
    assert.equal(dupRes.status, 200)
    assert.equal(dupRes.data.created, false)
    assert.equal(dupRes.data.attributionPreserved, true)
    assert.equal(dupRes.data.attribution.traffic_source, 'google')
    assert.equal(dupRes.data.attribution.gclid, 'x')

    // Clean up test contacts and verify FK cascade delete works cleanly
    for (const id of [t1.data.contactId, t2.data.contactId, t3.data.contactId, t4.data.contactId]) {
      const del = await apiJson<{ deleted: boolean }>(`/api/contacts/${id}`, { method: 'DELETE' })
      assert.equal(del.status, 200)
      assert.equal(del.data.deleted, true)
    }
  })

  it('enforces validation, consent, honeypot rejection, exact dropdowns, and forbids any title field on website intake', async () => {
    // Reject title field explicitly
    const withTitle = await apiJson<{ error: string }>('/api/intake/website-form', {
      method: 'POST',
      body: JSON.stringify({
        form_source: 'landing_page',
        first_name: 'Bad',
        title: 'CEO',
        email: 'bad.title@example.com',
        books_behind: 'Yes',
        phone: '+1 555-300-0001',
        consent: true,
      }),
    })
    assert.equal(withTitle.status, 400)

    // Reject unexpected field
    const unexpected = await apiJson<{ error: string }>('/api/intake/website-form', {
      method: 'POST',
      body: JSON.stringify({
        form_source: 'landing_page',
        first_name: 'Unexpected',
        email: 'bad.extra@example.com',
        books_behind: 'Yes',
        phone: '+1 555-300-0002',
        consent: true,
        random_injected: 'hack',
      }),
    })
    assert.equal(unexpected.status, 400)

    // Reject missing consent
    const noConsent = await apiJson<{ error: string }>('/api/intake/website-form', {
      method: 'POST',
      body: JSON.stringify({
        form_source: 'landing_page',
        first_name: 'NoConsent',
        email: 'noconsent@example.com',
        books_behind: 'Yes',
        phone: '+1 555-300-0003',
        consent: false,
      }),
    })
    assert.equal(noConsent.status, 400)

    // Reject invalid dropdown values
    const badSoftware = await apiJson<{ error: string }>('/api/intake/website-form', {
      method: 'POST',
      body: JSON.stringify({
        form_source: 'contact_page',
        client_type: 'Business Owner',
        full_name: 'Bad Software',
        work_email: 'bad.soft@example.com',
        phone: '+1 555-300-0004',
        current_software: 'InvalidLedger99',
        consent: true,
      }),
    })
    assert.equal(badSoftware.status, 400)

    // Ignore honeypot submission without creating a contact
    const honeypotRes = await apiJson<{ submitted: boolean; accepted: boolean; ignored: boolean }>(
      '/api/intake/website-form',
      {
        method: 'POST',
        body: JSON.stringify({
          form_source: 'landing_page',
          first_name: 'Bot',
          email: 'spambot.trap@example.com',
          books_behind: 'Yes',
          phone: '+1 555-300-0005',
          consent: true,
          honeypot: 'http://spam.example',
        }),
      }
    )
    assert.equal(honeypotRes.status, 200)
    assert.equal(honeypotRes.data.ignored, true)
    assert.equal(honeypotRes.data.submitted, false)
    const botCheck = await apiJson<Array<{ email: string }>>(
      '/api/contacts?search=spambot.trap@example.com'
    )
    assert.equal(botCheck.data.length, 0)

    // Verify every single valid Current Software & Primary Service dropdown option works
    const createdIds: number[] = []
    for (let idx = 0; idx < CURRENT_SOFTWARE_OPTIONS.length; idx++) {
      const sw = CURRENT_SOFTWARE_OPTIONS[idx]
      const svc = PRIMARY_SERVICE_OPTIONS[idx % PRIMARY_SERVICE_OPTIONS.length]
      const okRes = await apiJson<{ contactId: number }>('/api/intake/website-form', {
        method: 'POST',
        body: JSON.stringify({
          form_source: 'contact_page',
          client_type: idx % 2 === 0 ? 'Business Owner' : 'Accounting Firm',
          full_name: `Dropdown Tester ${idx}`,
          work_email: `dropdown.${idx}@example.com`,
          phone: `+1 555-310-000${idx}`,
          current_software: sw,
          primary_service: svc,
          consent: true,
        }),
      })
      assert.equal(okRes.status, 201)
      createdIds.push(okRes.data.contactId)
    }

    // Ensure /api/intake/website-form works publicly even when strict auth enforcement is enabled
    const adminLogin = await fetch(`${baseUrl}/api/auth/demo-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ownerId: 1 }),
    })
    const adminCookie = adminLogin.headers.get('set-cookie')?.split(';')[0] ?? ''
    await fetch(`${baseUrl}/api/security/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ enforceAuth: true }),
    })

    const publicWhileAuthEnabled = await apiJson<{ submitted: boolean; contactId: number }>(
      '/api/intake/website-form',
      {
        method: 'POST',
        body: JSON.stringify({
          form_source: 'landing_page',
          first_name: 'PublicAccess',
          email: 'public.enforced@example.com',
          books_behind: 'No',
          phone: '+1 555-399-9999',
          consent: true,
        }),
      }
    )
    assert.equal(publicWhileAuthEnabled.status, 201)
    createdIds.push(publicWhileAuthEnabled.data.contactId)

    // Restore enforceAuth = false and remove test contacts
    await fetch(`${baseUrl}/api/security/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ enforceAuth: false }),
    })
    for (const id of createdIds) {
      await apiJson(`/api/contacts/${id}`, { method: 'DELETE' })
    }
  })

  it('runs and reverses migration 001_lead_source_tracking safely without losing pre-existing contacts', () => {
    const migDb = new DatabaseSync(':memory:')
    migDb.exec(`
      CREATE TABLE contacts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        first_name TEXT NOT NULL,
        last_name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        phone TEXT NOT NULL DEFAULT '',
        job_title TEXT NOT NULL DEFAULT '',
        lifecycle_stage TEXT NOT NULL DEFAULT 'lead',
        lead_status TEXT NOT NULL DEFAULT 'new',
        source TEXT NOT NULL DEFAULT 'Organic Search',
        company_id INTEGER,
        owner_id INTEGER,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO contacts (first_name, last_name, email) VALUES ('Legacy', 'Client', 'legacy@example.com');
    `)

    const firstRun = runMigrations(migDb)
    assert.deepEqual(firstRun, ['001_lead_source_tracking'])
    assert.deepEqual(getAppliedMigrations(migDb), ['001_lead_source_tracking'])

    // Verify existing contact preserved and attribution table exists
    const legacyAfterUp = migDb
      .prepare('SELECT first_name, email, consent FROM contacts WHERE email = ?')
      .get('legacy@example.com') as { first_name: string; email: string; consent: number }
    assert.equal(legacyAfterUp.first_name, 'Legacy')
    assert.equal(legacyAfterUp.consent, 0)

    const rolledBack = rollbackMigration(migDb, '001_lead_source_tracking')
    assert.equal(rolledBack, true)
    assert.deepEqual(getAppliedMigrations(migDb), [])

    const tableExistsAfterDown = migDb
      .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='contact_attributions'`)
      .get()
    assert.equal(tableExistsAfterDown, undefined)

    const legacyAfterDown = migDb
      .prepare('SELECT first_name, email FROM contacts WHERE email = ?')
      .get('legacy@example.com') as { first_name: string; email: string }
    assert.equal(legacyAfterDown.first_name, 'Legacy')

    // Re-applying migration succeeds cleanly
    const reapplied = runMigrations(migDb)
    assert.deepEqual(reapplied, ['001_lead_source_tracking'])
    migDb.close()
  })
})

describe('Clean Workspace, Real Integrations & Meta Lead Ads Webhook Suite', () => {
  let baseUrl = ''
  let closeServer: () => Promise<void>
  let rawDb: DatabaseSync

  before(async () => {
    // Default createApp(':memory:') must start 100% clean with ZERO dummy records
    const created = createApp(':memory:')
    rawDb = created.db
    await new Promise<void>((resolve) => {
      const server = created.app.listen(0, () => {
        const addr = server.address() as AddressInfo
        baseUrl = `http://127.0.0.1:${addr.port}`
        closeServer = () =>
          new Promise<void>((res, rej) => {
            server.close((err) => {
              created.db.close()
              if (err) rej(err)
              else res()
            })
          })
        resolve()
      })
    })
  })

  after(async () => {
    if (closeServer) await closeServer()
  })

  async function reqJson<T>(path: string, init?: RequestInit): Promise<{ status: number; data: T }> {
    const res = await fetch(`${baseUrl}${path}`, {
      headers: { 'Content-Type': 'application/json' },
      ...init,
    })
    const data = (await res.json()) as T
    return { status: res.status, data }
  }

  it('starts clean by default with zero dummy records and zero pre-connected integrations', async () => {
    const health = await reqJson<{
      status: string
      database: string
      counts: { contacts: number; companies: number; deals: number; tickets: number }
    }>('/api/health')
    assert.equal(health.status, 200)
    assert.equal(health.data.database, 'sqlite')
    assert.equal(health.data.counts.contacts, 0)
    assert.equal(health.data.counts.companies, 0)
    assert.equal(health.data.counts.deals, 0)
    assert.equal(health.data.counts.tickets, 0)

    const integrations = await reqJson<Array<{ slug: string; status: string; sync_count: number }>>(
      '/api/integrations'
    )
    assert.equal(integrations.status, 200)
    assert.equal(integrations.data.length, 24)
    assert.equal(
      integrations.data.filter((a) => a.status === 'connected').length,
      0,
      'No integrations should be fake pre-connected on clean startup'
    )

    const webhooks = await reqJson<Array<{ id: number }>>('/api/webhooks')
    assert.equal(webhooks.status, 200)
    assert.equal(webhooks.data.length, 0)
  })

  it('validates integration credentials and preserves masked secrets across re-configuration', async () => {
    // Reject empty config
    const emptyConnect = await reqJson<{ error: string }>('/api/integrations/stripe/connect', {
      method: 'POST',
      body: JSON.stringify({ config: {} }),
    })
    assert.equal(emptyConnect.status, 400)

    // Reject Slack without webhook_url
    const badSlack = await reqJson<{ error: string }>('/api/integrations/slack/connect', {
      method: 'POST',
      body: JSON.stringify({ config: { channel: '#sales' } }),
    })
    assert.equal(badSlack.status, 400)

    // Reject WhatsApp without phone_number_id
    const badWa = await reqJson<{ error: string }>('/api/integrations/whatsapp/connect', {
      method: 'POST',
      body: JSON.stringify({ config: { access_token: 'EAAG_test_token_123456' } }),
    })
    assert.equal(badWa.status, 400)

    // Connect Stripe with real secret, then re-save with masked bullets unchanged
    const firstConnect = await reqJson<{ status: string; config: Record<string, string> }>(
      '/api/integrations/stripe/connect',
      {
        method: 'POST',
        body: JSON.stringify({
          config: { account_label: 'Live', api_key: 'sk_live_real_secret_key_7788' },
        }),
      }
    )
    assert.equal(firstConnect.status, 200)
    assert.ok(firstConnect.data.config.api_key.includes('••••'))

    const secondConnect = await reqJson<{ status: string; config: Record<string, string> }>(
      '/api/integrations/stripe/connect',
      {
        method: 'POST',
        body: JSON.stringify({
          config: { account_label: 'Live Updated', api_key: firstConnect.data.config.api_key },
        }),
      }
    )
    assert.equal(secondConnect.status, 200)

    // Confirm underlying DB secret was preserved and NOT overwritten with ••••
    const row = rawDb
      .prepare('SELECT config_json FROM integrations WHERE slug = ?')
      .get('stripe') as { config_json: string }
    const stored = JSON.parse(row.config_json) as Record<string, string>
    assert.equal(stored.api_key, 'sk_live_real_secret_key_7788')
    assert.equal(stored.account_label, 'Live Updated')
  })

  it('verifies Meta webhook handshake, validates X-Hub-Signature-256, and ingests Meta leads into separated Contact + Attribution tables', async () => {
    const appSecret = 'meta_test_app_secret_987654321'
    const verifyToken = 'meta_verify_outsource_2026'

    // Connect Meta Lead Ads connector
    const connectMeta = await reqJson<{ status: string; config: Record<string, string> }>(
      '/api/integrations/meta_lead_ads/connect',
      {
        method: 'POST',
        body: JSON.stringify({
          config: {
            page_id: '100200300400',
            app_secret: appSecret,
            verify_token: verifyToken,
            pixel_id: '555666777',
          },
        }),
      }
    )
    assert.equal(connectMeta.status, 200)
    assert.equal(connectMeta.data.status, 'connected')

    // GET /api/webhooks/meta rejects wrong token
    const badVerify = await fetch(
      `${baseUrl}/api/webhooks/meta?hub.mode=subscribe&hub.verify_token=wrong_token&hub.challenge=chal_999`
    )
    assert.equal(badVerify.status, 403)

    // GET /api/webhooks/meta succeeds with matching token and returns raw challenge text
    const okVerify = await fetch(
      `${baseUrl}/api/webhooks/meta?hub.mode=subscribe&hub.verify_token=${verifyToken}&hub.challenge=chal_999`
    )
    assert.equal(okVerify.status, 200)
    assert.equal(await okVerify.text(), 'chal_999')

    // POST /api/webhooks/meta with invalid X-Hub-Signature-256 is rejected with 401
    const leadPayload = JSON.stringify({
      email: 'sarah.meta@bookkeepclient.com',
      first_name: 'Sarah',
      last_name: 'Malik',
      phone: '+1 555-800-1122',
      business_name: 'Malik Retail LLC',
      books_behind: 'Yes',
      campaign_name: 'Meta_Bookkeeping_Q4',
      ad_name: 'Catchup_Carousel_01',
      fbclid: 'IwAR_meta_lead_click_1',
    })

    const badSigRes = await fetch(`${baseUrl}/api/webhooks/meta`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Hub-Signature-256': 'sha256=deadbeef',
      },
      body: leadPayload,
    })
    assert.equal(badSigRes.status, 401)

    // POST /api/webhooks/meta with valid HMAC-SHA256 signature ingests lead
    const validSig =
      'sha256=' + createHmac('sha256', appSecret).update(leadPayload).digest('hex')
    const okMetaPost = await fetch(`${baseUrl}/api/webhooks/meta`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Hub-Signature-256': validSig,
      },
      body: leadPayload,
    })
    assert.equal(okMetaPost.status, 201)
    const metaResult = (await okMetaPost.json()) as {
      received: boolean
      captured: number
      created: number
      contactIds: number[]
    }
    assert.equal(metaResult.received, true)
    assert.equal(metaResult.captured, 1)
    assert.equal(metaResult.created, 1)
    assert.equal(metaResult.contactIds.length, 1)

    // Verify Contact Information and Attribution are stored separately with paid + meta
    const detail = await reqJson<{
      record: {
        first_name: string
        email: string
        phone: string
        company_name: string
        books_behind: string
        job_title: string
        consent: number
      }
      attribution: {
        form_source: string
        lead_type: string
        traffic_source: string
        utm_source: string
        utm_campaign: string
        fbclid: string
      }
    }>(`/api/contacts/${metaResult.contactIds[0]}`)
    assert.equal(detail.status, 200)
    assert.equal(detail.data.record.first_name, 'Sarah')
    assert.equal(detail.data.record.company_name, 'Malik Retail LLC')
    assert.equal(detail.data.record.books_behind, 'Yes')
    assert.equal(detail.data.record.job_title, '')
    assert.equal(detail.data.record.consent, 1)
    assert.equal(detail.data.attribution.lead_type, 'paid')
    assert.equal(detail.data.attribution.traffic_source, 'meta')
    assert.equal(detail.data.attribution.form_source, 'landing_page')
    assert.equal(detail.data.attribution.utm_campaign, 'Meta_Bookkeeping_Q4')
    assert.equal(detail.data.attribution.fbclid, 'IwAR_meta_lead_click_1')

    // POST /api/admin/clear-all wipes all records and disconnects all integrations cleanly
    const cleared = await reqJson<{ cleared: boolean }>('/api/admin/clear-all', { method: 'POST' })
    assert.equal(cleared.status, 200)
    assert.equal(cleared.data.cleared, true)

    const healthAfter = await reqJson<{
      counts: { contacts: number; companies: number; deals: number; tickets: number }
    }>('/api/health')
    assert.equal(healthAfter.data.counts.contacts, 0)
    assert.equal(healthAfter.data.counts.companies, 0)

    const appsAfter = await reqJson<Array<{ status: string }>>('/api/integrations')
    assert.equal(appsAfter.data.filter((a) => a.status === 'connected').length, 0)
  })
})

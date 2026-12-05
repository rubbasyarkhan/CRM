import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { after, before, describe, it } from 'node:test'
import { createApp } from '../server/index.ts'

describe('PulseCRM API End-to-End Integration Tests', () => {
  let baseUrl = ''
  let closeServer: () => Promise<void>

  before(async () => {
    const { app, db } = createApp(':memory:')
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
})

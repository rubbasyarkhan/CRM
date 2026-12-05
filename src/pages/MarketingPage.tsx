import { BarChart3, Mail, MousePointerClick, Plus, Send, Trash2, Users } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Campaign } from '../../shared/types.ts'
import { api } from '../api.ts'
import { formatRelativeTime, lifecycleLabel } from '../utils.ts'

interface MarketingPageProps {
  refreshKey: number
  onCreateCampaign: () => void
  onChanged: (msg: string) => void
}

export function MarketingPage({
  refreshKey,
  onCreateCampaign,
  onChanged,
}: MarketingPageProps) {
  const [campaigns, setCampaigns] = useState<Campaign[]>([])
  const [sendingId, setSendingId] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const rows = await api.getCampaigns()
        if (active) setCampaigns(rows)
      } catch (err) {
        console.error('Failed to load campaigns:', err)
      } finally {
        if (active) setLoading(false)
      }
    })()
    return () => {
      active = false
    }
  }, [refreshKey])

  async function handleSend(c: Campaign) {
    setSendingId(c.id)
    try {
      const res = await api.sendCampaign(c.id)
      setCampaigns((prev) => prev.map((x) => (x.id === c.id ? res.campaign : x)))
      onChanged(
        `Campaign "${c.name}" sent to ${res.targetedContacts} contact${res.targetedContacts === 1 ? '' : 's'} & logged to timelines`
      )
    } finally {
      setSendingId(null)
    }
  }

  async function handleDelete(id: number) {
    await api.deleteCampaign(id)
    setCampaigns((prev) => prev.filter((x) => x.id !== id))
    onChanged('Campaign deleted')
  }

  const totalSent = campaigns.reduce((a, c) => a + c.sent_count, 0)
  const totalOpens = campaigns.reduce((a, c) => a + c.open_count, 0)
  const totalClicks = campaigns.reduce((a, c) => a + c.click_count, 0)
  const avgOpenRate = totalSent > 0 ? Math.round((totalOpens / totalSent) * 100) : 0
  const avgClickRate = totalSent > 0 ? Math.round((totalClicks / totalSent) * 100) : 0

  return (
    <div>
      <div className="page-header">
        <div className="page-title-group">
          <h1>Marketing Hub — Email Campaigns</h1>
          <p className="page-subtitle">
            Segment CRM contacts by lifecycle stage, launch campaigns, and track engagement metrics
          </p>
        </div>
        <div className="page-actions">
          <button
            id="btn-new-campaign"
            type="button"
            className="btn btn-primary"
            onClick={onCreateCampaign}
          >
            <Plus size={16} />
            <span>Create Campaign</span>
          </button>
        </div>
      </div>

      <section className="kpi-grid cols-3">
        <div className="kpi-card">
          <div className="kpi-top">
            <span>Emails Delivered</span>
            <div className="kpi-icon" style={{ background: 'var(--teal-soft)', color: 'var(--teal)' }}>
              <Mail size={17} />
            </div>
          </div>
          <div className="kpi-value tabular">{totalSent.toLocaleString()}</div>
          <div className="kpi-meta">{campaigns.filter((c) => c.status === 'sent').length} campaigns sent</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-top">
            <span>Average Open Rate</span>
            <div className="kpi-icon" style={{ background: 'var(--emerald-soft)', color: 'var(--emerald)' }}>
              <BarChart3 size={17} />
            </div>
          </div>
          <div className="kpi-value tabular">{avgOpenRate}%</div>
          <div className="kpi-meta">{totalOpens.toLocaleString()} total opens</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-top">
            <span>Average Click Rate</span>
            <div className="kpi-icon" style={{ background: 'var(--brand-soft)', color: 'var(--brand)' }}>
              <MousePointerClick size={17} />
            </div>
          </div>
          <div className="kpi-value tabular">{avgClickRate}%</div>
          <div className="kpi-meta">{totalClicks.toLocaleString()} tracked link clicks</div>
        </div>
      </section>

      {loading ? (
        <div className="card empty-state">Loading marketing campaigns...</div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(360px, 1fr))', gap: 16 }}>
          {campaigns.map((c) => {
            const openRate = c.sent_count > 0 ? Math.round((c.open_count / c.sent_count) * 100) : 0
            const clickRate = c.sent_count > 0 ? Math.round((c.click_count / c.sent_count) * 100) : 0
            return (
              <div key={c.id} className="card" style={{ display: 'flex', flexDirection: 'column' }}>
                <div className="card-header">
                  <div style={{ minWidth: 0 }}>
                    <h3 style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {c.name}
                    </h3>
                    <div className="sub-text" style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 3 }}>
                      <Users size={12} />
                      <span>
                        Segment: {c.segment === 'all' ? 'All Contacts' : lifecycleLabel(c.segment)}
                      </span>
                    </div>
                  </div>
                  <span
                    className={`badge ${
                      c.status === 'sent'
                        ? 'badge-emerald'
                        : c.status === 'scheduled'
                          ? 'badge-teal'
                          : 'badge-neutral'
                    }`}
                  >
                    {c.status}
                  </span>
                </div>

                <div className="card-body" style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-muted)' }}>
                      SUBJECT
                    </div>
                    <div style={{ fontWeight: 600, marginTop: 2 }}>{c.subject}</div>
                    {c.body && (
                      <p style={{ margin: '6px 0 0', fontSize: 13, color: 'var(--text-secondary)' }}>
                        {c.body}
                      </p>
                    )}
                  </div>

                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(4, 1fr)',
                      gap: 8,
                      padding: 12,
                      background: 'var(--bg-surface-subtle)',
                      borderRadius: 8,
                      textAlign: 'center',
                    }}
                  >
                    <div>
                      <div className="tabular" style={{ fontWeight: 800, fontSize: 16 }}>
                        {c.sent_count}
                      </div>
                      <div className="sub-text">Sent</div>
                    </div>
                    <div>
                      <div className="tabular" style={{ fontWeight: 800, fontSize: 16, color: 'var(--emerald)' }}>
                        {openRate}%
                      </div>
                      <div className="sub-text">Opens</div>
                    </div>
                    <div>
                      <div className="tabular" style={{ fontWeight: 800, fontSize: 16, color: 'var(--teal)' }}>
                        {clickRate}%
                      </div>
                      <div className="sub-text">Clicks</div>
                    </div>
                    <div>
                      <div className="tabular" style={{ fontWeight: 800, fontSize: 16, color: 'var(--brand)' }}>
                        {c.reply_count}
                      </div>
                      <div className="sub-text">Replies</div>
                    </div>
                  </div>

                  <div
                    style={{
                      marginTop: 'auto',
                      paddingTop: 10,
                      borderTop: '1px solid var(--border-subtle)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                    }}
                  >
                    <span className="sub-text">
                      {c.sent_at ? `Sent ${formatRelativeTime(c.sent_at)}` : 'Ready to launch'}
                    </span>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={sendingId === c.id}
                        onClick={() => handleSend(c)}
                      >
                        <Send size={13} />
                        <span>
                          {sendingId === c.id
                            ? 'Sending...'
                            : c.status === 'sent'
                              ? 'Resend to Segment'
                              : 'Send Campaign'}
                        </span>
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon"
                        onClick={() => handleDelete(c.id)}
                        title="Delete campaign"
                      >
                        <Trash2 size={14} color="var(--text-muted)" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

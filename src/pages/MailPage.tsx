import {
  Check,
  Copy,
  Inbox,
  Mail,
  PenSquare,
  Reply,
  Search,
  Send,
  Settings2,
  Sparkles,
  Trash2,
  User,
  X,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import type { AuthState, Contact, EmailMessage } from '../../shared/types.ts'
import { api } from '../api.ts'
import type { DrawerTarget } from '../components/RecordDrawer.tsx'
import { formatRelativeTime, lifecycleBadgeClass, lifecycleLabel } from '../utils.ts'

interface MailPageProps {
  authState: AuthState | null
  activeOwnerId: number
  refreshKey: number
  onOpenRecord: (target: DrawerTarget) => void
  onChanged: (msg: string) => void
}

export function MailPage({
  authState,
  activeOwnerId,
  refreshKey,
  onOpenRecord,
  onChanged,
}: MailPageProps) {
  const [folder, setFolder] = useState<'all' | 'inbox' | 'sent'>('all')
  const [search, setSearch] = useState('')
  const [emails, setEmails] = useState<EmailMessage[]>([])
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)

  // Quick reply state
  const [replyBody, setReplyBody] = useState('')
  const [sendingReply, setSendingReply] = useState(false)

  // Compose modal state
  const [composeOpen, setComposeOpen] = useState(false)
  const [contacts, setContacts] = useState<Contact[]>([])
  const [toEmail, setToEmail] = useState('')
  const [toName, setToName] = useState('')
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [sendingCompose, setSendingCompose] = useState(false)

  // Mail Sync Setup modal state
  const [setupOpen, setSetupOpen] = useState(false)
  const [resendKey, setResendKey] = useState('')
  const [simulatingInbound, setSimulatingInbound] = useState(false)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const rows = await api.getEmails({ folder, search })
        if (active) {
          setEmails(rows)
          setSelectedId((prev) => {
            if (prev && rows.some((r) => r.id === prev)) return prev
            return rows[0]?.id ?? null
          })
        }
      } catch (err) {
        console.error('Failed to load emails:', err)
      } finally {
        if (active) setLoading(false)
      }
    })()
    return () => {
      active = false
    }
  }, [folder, search, refreshKey])

  useEffect(() => {
    if (!composeOpen) return
    api
      .getContacts()
      .then((rows) => setContacts(rows))
      .catch(() => undefined)
  }, [composeOpen])

  const selected = emails.find((e) => e.id === selectedId) ?? null

  async function selectEmail(em: EmailMessage) {
    setSelectedId(em.id)
    setReplyBody('')
    if (!em.is_read) {
      setEmails((prev) => prev.map((x) => (x.id === em.id ? { ...x, is_read: 1 } : x)))
      await api.markEmailRead(em.id, true)
      onChanged('')
    }
  }

  async function handleQuickReply(e: React.FormEvent) {
    e.preventDefault()
    if (!selected || !replyBody.trim()) return
    setSendingReply(true)
    try {
      const recipientEmail =
        selected.direction === 'inbound' ? selected.from_email : selected.to_email
      const recipientName =
        selected.direction === 'inbound' ? selected.from_name : selected.to_name
      const nextSubject = selected.subject.startsWith('Re:')
        ? selected.subject
        : `Re: ${selected.subject}`

      await api.sendEmail({
        to_email: recipientEmail,
        to_name: recipientName,
        subject: nextSubject,
        body: replyBody.trim(),
        contact_id: selected.contact_id,
        company_id: selected.company_id,
        deal_id: selected.deal_id,
        thread_id: selected.thread_id,
        owner_id: activeOwnerId || 1,
      })
      setReplyBody('')
      onChanged(`Reply sent to ${recipientName || recipientEmail} & logged to timeline`)
    } finally {
      setSendingReply(false)
    }
  }

  async function handleComposeSend(e: React.FormEvent) {
    e.preventDefault()
    if (!toEmail.trim() || !subject.trim()) return
    setSendingCompose(true)
    try {
      const matched = contacts.find((c) => c.email.toLowerCase() === toEmail.trim().toLowerCase())
      await api.sendEmail({
        to_email: toEmail.trim(),
        to_name: toName.trim() || (matched ? `${matched.first_name} ${matched.last_name}` : ''),
        subject: subject.trim(),
        body: body.trim(),
        contact_id: matched?.id ?? null,
        company_id: matched?.company_id ?? null,
        owner_id: activeOwnerId || 1,
      })
      setToEmail('')
      setToName('')
      setSubject('')
      setBody('')
      setComposeOpen(false)
      onChanged('Email sent and logged on client profile')
    } finally {
      setSendingCompose(false)
    }
  }

  async function handleSimulateInbound() {
    setSimulatingInbound(true)
    try {
      const res = await api.simulateInboundEmail()
      setFolder('inbox')
      setSelectedId(res.email.id)
      onChanged(
        `Inbound client email synced from ${res.email.from_name} (${res.contactCreated ? 'New MQL Contact & Company created' : 'Matched to existing contact'})`
      )
    } finally {
      setSimulatingInbound(false)
    }
  }

  async function handleDeleteEmail(id: number) {
    await api.deleteEmail(id)
    setEmails((prev) => prev.filter((x) => x.id !== id))
    onChanged('Email deleted')
  }

  const unreadCount = emails.filter((e) => e.folder === 'inbox' && !e.is_read).length
  const token = authState?.inboundWebhookToken || 'inb_demo_token'
  const mailWebhookCurl = `curl -X POST http://localhost:4000/api/webhooks/mail/inbound \\
  -H "Content-Type: application/json" \\
  -H "X-Webhook-Token: ${token}" \\
  -d '{"from_name":"Maya Kessler","from_email":"maya@orbitalcloud.io","company":"Orbital Cloud","subject":"Interested in demo","body":"Can we schedule a call this week?","provider":"gmail"}'`

  return (
    <div>
      <div className="page-header">
        <div className="page-title-group">
          <h1>Mail Inbox & Client Threads</h1>
          <p className="page-subtitle">
            All inbound lead replies & outbound emails automatically linked to Contacts, Companies, and Deals
          </p>
        </div>
        <div className="page-actions">
          <button
            id="btn-simulate-inbound-email"
            type="button"
            className="btn btn-secondary"
            disabled={simulatingInbound}
            onClick={handleSimulateInbound}
          >
            <Sparkles size={14} />
            <span>{simulatingInbound ? 'Syncing...' : 'Simulate Lead Reply'}</span>
          </button>
          <button
            id="btn-mail-sync-setup"
            type="button"
            className="btn btn-secondary"
            onClick={() => setSetupOpen(true)}
          >
            <Settings2 size={14} />
            <span>Mail Sync Setup</span>
          </button>
          <button
            id="btn-compose-email"
            type="button"
            className="btn btn-primary"
            onClick={() => setComposeOpen(true)}
          >
            <PenSquare size={15} />
            <span>Compose Email</span>
          </button>
        </div>
      </div>

      <div className="card">
        <div className="toolbar">
          <div className="toolbar-left">
            <div className="segmented-control">
              <button
                type="button"
                className={`segmented-btn ${folder === 'all' ? 'active' : ''}`}
                onClick={() => setFolder('all')}
              >
                <Mail size={13} />
                <span>All Mail</span>
              </button>
              <button
                id="tab-mail-inbox"
                type="button"
                className={`segmented-btn ${folder === 'inbox' ? 'active' : ''}`}
                onClick={() => setFolder('inbox')}
              >
                <Inbox size={13} />
                <span>Inbox {unreadCount > 0 ? `(${unreadCount})` : ''}</span>
              </button>
              <button
                id="tab-mail-sent"
                type="button"
                className={`segmented-btn ${folder === 'sent' ? 'active' : ''}`}
                onClick={() => setFolder('sent')}
              >
                <Send size={13} />
                <span>Sent</span>
              </button>
            </div>

            <div className="search-input-wrap" style={{ maxWidth: 320 }}>
              <Search size={15} />
              <input
                className="input"
                placeholder="Search sender, subject, company..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </div>
          <span className="sub-text">{emails.length} messages</span>
        </div>

        <div className="mail-split">
          {/* LEFT LIST */}
          <div className="mail-list">
            {loading ? (
              <div className="empty-state">Loading emails...</div>
            ) : emails.length === 0 ? (
              <div className="empty-state">No emails in this folder.</div>
            ) : (
              emails.map((em) => {
                const isSelected = em.id === selected?.id
                const isUnread = em.folder === 'inbox' && !em.is_read
                const counterpart =
                  em.direction === 'inbound'
                    ? em.from_name || em.from_email
                    : `To: ${em.to_name || em.to_email}`
                return (
                  <button
                    key={em.id}
                    type="button"
                    className={`mail-row ${isSelected ? 'selected' : ''} ${isUnread ? 'unread' : ''}`}
                    onClick={() => selectEmail(em)}
                  >
                    <div className="mail-row-top">
                      <span className="mail-sender">
                        {isUnread && <span className="unread-dot" />}
                        {counterpart}
                      </span>
                      <span className="sub-text">{formatRelativeTime(em.sent_at)}</span>
                    </div>
                    <div className="mail-subject">{em.subject}</div>
                    <div className="mail-snippet">{em.snippet || em.body}</div>
                    <div style={{ display: 'flex', gap: 5, marginTop: 6, flexWrap: 'wrap' }}>
                      <span
                        className={`badge ${
                          em.direction === 'inbound' ? 'badge-teal' : 'badge-neutral'
                        }`}
                      >
                        {em.direction === 'inbound' ? 'Inbound' : 'Sent'}
                      </span>
                      {em.contact_lifecycle && (
                        <span className={`badge ${lifecycleBadgeClass(em.contact_lifecycle)}`}>
                          {lifecycleLabel(em.contact_lifecycle)}
                        </span>
                      )}
                      {em.company_name && (
                        <span className="sub-text" style={{ marginTop: 1 }}>
                          {em.company_name}
                        </span>
                      )}
                    </div>
                  </button>
                )
              })
            )}
          </div>

          {/* RIGHT READER + QUICK REPLY */}
          <div className="mail-reader">
            {!selected ? (
              <div className="empty-state">Select an email to read and reply.</div>
            ) : (
              <>
                <div className="mail-reader-header">
                  <div>
                    <h2 style={{ fontSize: 17, marginBottom: 6 }}>{selected.subject}</h2>
                    <div className="sub-text" style={{ margin: 0 }}>
                      From <strong>{selected.from_name || selected.from_email}</strong> (
                      {selected.from_email}) → <strong>{selected.to_name || selected.to_email}</strong>
                    </div>
                    <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
                      <span className="badge badge-neutral">via {selected.provider}</span>
                      {selected.contact_lifecycle && (
                        <span className={`badge ${lifecycleBadgeClass(selected.contact_lifecycle)}`}>
                          Client: {lifecycleLabel(selected.contact_lifecycle)}
                        </span>
                      )}
                      {selected.deal_id && selected.deal_title && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ padding: '2px 8px', color: 'var(--teal)', fontSize: 12 }}
                          onClick={() => onOpenRecord({ type: 'deal', id: selected.deal_id! })}
                        >
                          Deal: {selected.deal_title}
                        </button>
                      )}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    {selected.contact_id && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => onOpenRecord({ type: 'contact', id: selected.contact_id! })}
                      >
                        <User size={13} />
                        <span>Client Profile</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon"
                      onClick={() => handleDeleteEmail(selected.id)}
                      title="Delete email"
                    >
                      <Trash2 size={14} color="var(--text-muted)" />
                    </button>
                  </div>
                </div>

                <div className="mail-reader-body">{selected.body}</div>

                <form onSubmit={handleQuickReply} className="mail-reply-box">
                  <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Reply size={13} />
                    <span>
                      Quick Reply to{' '}
                      {selected.direction === 'inbound' ? selected.from_email : selected.to_email}
                    </span>
                  </div>
                  <textarea
                    className="textarea"
                    rows={3}
                    required
                    value={replyBody}
                    onChange={(e) => setReplyBody(e.target.value)}
                    placeholder="Write a fast reply (automatically logged to the client's CRM timeline)..."
                  />
                  <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    <button
                      type="submit"
                      className="btn btn-primary btn-sm"
                      disabled={sendingReply}
                    >
                      <Send size={13} />
                      <span>{sendingReply ? 'Sending...' : 'Send Reply'}</span>
                    </button>
                  </div>
                </form>
              </>
            )}
          </div>
        </div>
      </div>

      {/* COMPOSE MODAL */}
      {composeOpen && (
        <div className="modal-backdrop" onClick={() => setComposeOpen(false)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <h3>Compose CRM Email</h3>
                <div className="sub-text">Sent email is logged automatically to the client timeline</div>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                onClick={() => setComposeOpen(false)}
                aria-label="Close modal"
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleComposeSend}>
              <div className="modal-body">
                <div className="form-field">
                  <label>Quick-Pick Existing Contact (optional)</label>
                  <select
                    className="select"
                    defaultValue=""
                    onChange={(e) => {
                      const ct = contacts.find((c) => c.id === Number(e.target.value))
                      if (ct) {
                        setToEmail(ct.email)
                        setToName(`${ct.first_name} ${ct.last_name}`)
                      }
                    }}
                  >
                    <option value="">Choose a contact or type an email below...</option>
                    {contacts.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.first_name} {c.last_name} ({c.email})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="form-grid-2">
                  <div className="form-field">
                    <label>To Email *</label>
                    <input
                      className="input"
                      type="email"
                      required
                      value={toEmail}
                      onChange={(e) => setToEmail(e.target.value)}
                      placeholder="prospect@company.com"
                    />
                  </div>
                  <div className="form-field">
                    <label>Recipient Name</label>
                    <input
                      className="input"
                      value={toName}
                      onChange={(e) => setToName(e.target.value)}
                      placeholder="Alex Rivera"
                    />
                  </div>
                </div>
                <div className="form-field">
                  <label>Subject *</label>
                  <input
                    className="input"
                    required
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder="Quick intro + link to book 15 mins"
                  />
                </div>
                <div className="form-field">
                  <label>Message *</label>
                  <textarea
                    className="textarea"
                    rows={5}
                    required
                    value={body}
                    onChange={(e) => setBody(e.target.value)}
                    placeholder="Hi there, ..."
                  />
                </div>
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setComposeOpen(false)}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={sendingCompose}>
                  <Send size={14} />
                  <span>{sendingCompose ? 'Sending...' : 'Send Email'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MAIL SYNC SETUP MODAL */}
      {setupOpen && (
        <div className="modal-backdrop" onClick={() => setSetupOpen(false)}>
          <div className="modal-panel" style={{ width: 'min(580px, 100%)' }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <h3>Connect Live Mail (Gmail / Outlook / Resend)</h3>
                <div className="sub-text">Auto-populate inbound client emails & send live outbound emails</div>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                onClick={() => setSetupOpen(false)}
                aria-label="Close modal"
              >
                <X size={18} />
              </button>
            </div>
            <div className="modal-body">
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5 }}>
                  <span style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--text-muted)' }}>
                    INBOUND MAIL WEBHOOK (Gmail/Outlook Zapier, Postmark, SendGrid)
                  </span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      navigator.clipboard?.writeText(mailWebhookCurl).catch(() => undefined)
                      setCopied(true)
                      setTimeout(() => setCopied(false), 1800)
                    }}
                  >
                    {copied ? <Check size={12} /> : <Copy size={12} />}
                    <span>{copied ? 'Copied' : 'Copy cURL'}</span>
                  </button>
                </div>
                <pre className="code-block">{mailWebhookCurl}</pre>
              </div>

              <div className="form-field">
                <label>Optional Resend API Key (for live outbound SMTP/HTTPS delivery)</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    className="input"
                    type="password"
                    placeholder="re_..."
                    value={resendKey}
                    onChange={(e) => setResendKey(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={async () => {
                      if (!resendKey.trim()) return
                      await api.connectIntegration('gmail', {
                        account_email: authState?.user?.email || 'rubbas@pulsecrm.io',
                        resend_api_key: resendKey.trim(),
                      })
                      setResendKey('')
                      setSetupOpen(false)
                      onChanged('Live outbound Resend mail key saved (masked at rest)')
                    }}
                  >
                    Save Key
                  </button>
                </div>
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-secondary" onClick={() => setSetupOpen(false)}>
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

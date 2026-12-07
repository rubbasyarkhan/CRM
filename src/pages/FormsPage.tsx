import { Check, Code2, Copy, ExternalLink, FileInput, Plus, Send, Trash2, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { LeadForm } from '../../shared/types.ts'
import { api } from '../api.ts'
import { LIFECYCLE_STAGES, lifecycleBadgeClass, lifecycleLabel } from '../utils.ts'

interface FormsPageProps {
  refreshKey: number
  onChanged: (msg: string) => void
}

export function FormsPage({ refreshKey, onChanged }: FormsPageProps) {
  const [forms, setForms] = useState<LeadForm[]>([])
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  // Live preview submission state
  const [previewValues, setPreviewValues] = useState<Record<string, string>>({
    first_name: 'lena',
    last_name: 'Hoffman',
    email: 'lena.hoffman@aurora-cloud.io',
    company: 'Aurora Cloud Systems',
    job_title: 'Head of Revenue',
    notes: 'Looking to unify Calendly bookings, lead forms, and sales pipeline.',
  })
  const [submitting, setSubmitting] = useState(false)
  const [lastRedirect, setLastRedirect] = useState<string | null>(null)

  // Create form modal
  const [createOpen, setCreateOpen] = useState(false)
  const [name, setName] = useState('')
  const [headline, setHeadline] = useState('')
  const [description, setDescription] = useState('')
  const [submitLabel, setSubmitLabel] = useState('Book My Demo →')
  const [calendlyUrl, setCalendlyUrl] = useState('https://calendly.com/pulsecrm-team/30min')
  const [targetLifecycle, setTargetLifecycle] = useState('sql')
  const [createDeal, setCreateDeal] = useState(true)

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const rows = await api.getForms()
        if (active) {
          setForms(rows)
          setSelectedId((prev) => (prev && rows.some((f) => f.id === prev) ? prev : rows[0]?.id ?? null))
        }
      } catch (err) {
        console.error('Failed to load forms:', err)
      } finally {
        if (active) setLoading(false)
      }
    })()
    return () => {
      active = false
    }
  }, [refreshKey])

  const selected = forms.find((f) => f.id === selectedId) ?? forms[0] ?? null

  async function handleTestSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!selected) return
    setSubmitting(true)
    setLastRedirect(null)
    try {
      const res = await api.submitPublicForm(selected.slug, previewValues)
      if (res.redirectUrl) setLastRedirect(res.redirectUrl)
      onChanged(
        `Form "${selected.name}" captured lead! Created/updated Contact #${res.contactId}${res.dealId ? ` + Deal #${res.dealId}` : ''}`
      )
    } finally {
      setSubmitting(false)
    }
  }

  async function handleCreateForm(e: React.FormEvent) {
    e.preventDefault()
    const created = await api.createForm({
      name,
      headline,
      description,
      submit_label: submitLabel,
      redirect_calendly_url: calendlyUrl,
      target_lifecycle: targetLifecycle,
      create_deal: createDeal ? 1 : 0,
    })
    setForms((prev) => [created, ...prev])
    setSelectedId(created.id)
    setName('')
    setHeadline('')
    setDescription('')
    setCreateOpen(false)
    onChanged(`Lead form "${created.name}" published and ready to embed`)
  }

  async function handleDelete(id: number) {
    await api.deleteForm(id)
    setForms((prev) => prev.filter((f) => f.id !== id))
    onChanged('Lead form deleted')
  }

  function copySnippet(form: LeadForm) {
    const origin =
      typeof window !== 'undefined' ? window.location.origin : 'https://pulsecrm-one.vercel.app'
    const html = `<!-- PulseCRM Embeddable Lead Form: ${form.name} -->
<form onsubmit="event.preventDefault();fetch('${origin}/api/forms/public/${form.slug}/submit',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(Object.fromEntries(new FormData(event.target)))}).then(r=>r.json()).then(d=>{alert('Thank you!');if(d.redirectUrl)location.href=d.redirectUrl;});">
  <h3>${form.headline}</h3>
  <input name="first_name" placeholder="First Name" required />
  <input name="email" type="email" placeholder="Work Email" required />
  <input name="company" placeholder="Company Name" />
  <button type="submit">${form.submit_label}</button>
</form>`
    navigator.clipboard?.writeText(html).catch(() => undefined)
    setCopiedId(form.slug)
    setTimeout(() => setCopiedId(null), 1800)
  }

  function copyCrossDomainTracker() {
    const origin =
      typeof window !== 'undefined' ? window.location.origin : 'https://pulsecrm-one.vercel.app'
    const snippet = `<script src="${origin}/oa-lead-tracker.js"></script>\n<!-- Call window.PulseCRMTracker.submitWebsiteForm('${origin}', payload) on submit -->`
    navigator.clipboard?.writeText(snippet).catch(() => undefined)
    setCopiedId('oa-tracker')
    setTimeout(() => setCopiedId(null), 1800)
  }

  const totalSubmissions = forms.reduce((sum, f) => sum + f.submission_count, 0)

  return (
    <div>
      <div className="page-header">
        <div className="page-title-group">
          <h1>Lead Capture Forms</h1>
          <p className="page-subtitle">
            No-code website forms that automatically create Contacts, Companies, Deals, and redirect to Calendly ({totalSubmissions} leads captured)
          </p>
        </div>
        <div className="page-actions">
          <button
            id="btn-new-form"
            type="button"
            className="btn btn-primary"
            onClick={() => setCreateOpen(true)}
          >
            <Plus size={16} />
            <span>Create Lead Form</span>
          </button>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 18 }}>
        <div className="card-header">
          <div>
            <h2>outsourceaccountants.com Tracked Website Forms</h2>
            <div className="sub-text">
              First-touch 30-day attribution (`gclid`, `fbclid`, UTMs, Referrer) separated into Contact + Attribution records
            </div>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={copyCrossDomainTracker}
          >
            {copiedId === 'oa-tracker' ? <Check size={13} /> : <Code2 size={13} />}
            <span>{copiedId === 'oa-tracker' ? 'Copied Tracker Snippet' : 'Copy Cross-Domain Script'}</span>
          </button>
        </div>
        <div className="card-body" style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
          <a
            href="/bookkeeping-offer/"
            className="btn btn-secondary btn-sm"
            style={{ textDecoration: 'none' }}
          >
            <ExternalLink size={13} />
            <span>Open Bookkeeping Landing Page (/bookkeeping-offer/)</span>
          </a>
          <a
            href="/contact/"
            className="btn btn-secondary btn-sm"
            style={{ textDecoration: 'none' }}
          >
            <ExternalLink size={13} />
            <span>Open Contact Us Form (/contact/)</span>
          </a>
          <code className="sub-text">POST /api/intake/website-form</code>
        </div>
      </div>

      {loading ? (
        <div className="card empty-state">Loading lead forms...</div>
      ) : (
        <div className="dashboard-grid">
          {/* LEFT: PUBLISHED FORMS LIST */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {forms.map((form) => {
              const isSelected = selected?.id === form.id
              return (
                <div
                  key={form.id}
                  className="card"
                  style={{
                    borderColor: isSelected ? 'var(--teal)' : undefined,
                    boxShadow: isSelected ? '0 0 0 2px rgba(0, 145, 174, 0.14)' : undefined,
                    cursor: 'pointer',
                  }}
                  onClick={() => {
                    setSelectedId(form.id)
                    setLastRedirect(null)
                  }}
                >
                  <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <FileInput size={16} color="var(--teal)" />
                          <h3 style={{ fontSize: 15 }}>{form.name}</h3>
                        </div>
                        <div className="sub-text">{form.headline}</div>
                      </div>
                      <span className="badge badge-emerald tabular">
                        {form.submission_count} submissions
                      </span>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span className={`badge ${lifecycleBadgeClass(form.target_lifecycle)}`}>
                        Stage: {lifecycleLabel(form.target_lifecycle)}
                      </span>
                      {Boolean(form.create_deal) && (
                        <span className="badge badge-coral">Auto-Creates Deal</span>
                      )}
                      {form.redirect_calendly_url && (
                        <span className="badge badge-teal">Redirects to Calendly</span>
                      )}
                    </div>

                    <div
                      style={{
                        paddingTop: 10,
                        borderTop: '1px solid var(--border-subtle)',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                      }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <code className="sub-text">/api/forms/public/{form.slug}/submit</code>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => copySnippet(form)}
                        >
                          {copiedId === form.slug ? <Check size={13} /> : <Code2 size={13} />}
                          <span>{copiedId === form.slug ? 'Copied Embed HTML' : 'Copy Embed HTML'}</span>
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon"
                          onClick={() => handleDelete(form.id)}
                          title="Delete form"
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

          {/* RIGHT: LIVE INTERACTIVE FORM PREVIEW */}
          {selected && (
            <div className="card">
              <div className="card-header">
                <div>
                  <h2>Live Form Preview & Instant Test</h2>
                  <div className="sub-text">
                    Submit this form right here to test real Contact + Company + Deal creation
                  </div>
                </div>
                <span className="badge badge-teal">Interactive</span>
              </div>
              <div className="card-body">
                <div
                  style={{
                    padding: 20,
                    borderRadius: 10,
                    background: 'var(--bg-surface-subtle)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  <h3 style={{ fontSize: 18, marginBottom: 4 }}>{selected.headline}</h3>
                  {selected.description && (
                    <p className="sub-text" style={{ marginTop: 0, marginBottom: 16 }}>
                      {selected.description}
                    </p>
                  )}

                  <form onSubmit={handleTestSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
                    {selected.fields.map((field) => (
                      <div key={field.key} className="form-field">
                        <label>
                          {field.label} {field.required ? '*' : ''}
                        </label>
                        {field.key === 'notes' ? (
                          <textarea
                            className="textarea"
                            rows={2}
                            required={field.required}
                            value={previewValues[field.key] ?? ''}
                            onChange={(e) =>
                              setPreviewValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                            }
                          />
                        ) : (
                          <input
                            className="input"
                            type={field.key === 'email' ? 'email' : 'text'}
                            required={field.required}
                            value={previewValues[field.key] ?? ''}
                            onChange={(e) =>
                              setPreviewValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                            }
                          />
                        )}
                      </div>
                    ))}

                    <button
                      id="btn-submit-live-form"
                      type="submit"
                      className="btn btn-primary"
                      style={{ marginTop: 4 }}
                      disabled={submitting}
                    >
                      <Send size={14} />
                      <span>{submitting ? 'Submitting...' : selected.submit_label}</span>
                    </button>
                  </form>

                  {lastRedirect && (
                    <div
                      style={{
                        marginTop: 14,
                        padding: '10px 12px',
                        borderRadius: 8,
                        background: 'var(--emerald-soft)',
                        color: '#00664d',
                        fontSize: 13,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                      }}
                    >
                      <span>Lead saved! Ready for Calendly redirect:</span>
                      <a
                        href={lastRedirect}
                        target="_blank"
                        rel="noreferrer"
                        className="btn btn-secondary btn-sm"
                        style={{ textDecoration: 'none' }}
                      >
                        <span>Open Calendly</span>
                        <ExternalLink size={12} />
                      </a>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* CREATE FORM MODAL */}
      {createOpen && (
        <div className="modal-backdrop" onClick={() => setCreateOpen(false)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <h3>Create Embeddable Lead Form</h3>
                <div className="sub-text">Publish in seconds — zero coding required</div>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                onClick={() => setCreateOpen(false)}
                aria-label="Close modal"
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleCreateForm}>
              <div className="modal-body">
                <div className="form-field">
                  <label>Internal Form Name *</label>
                  <input
                    className="input"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Homepage — Request a Demo"
                  />
                </div>
                <div className="form-field">
                  <label>Public Headline *</label>
                  <input
                    className="input"
                    required
                    value={headline}
                    onChange={(e) => setHeadline(e.target.value)}
                    placeholder="Book Your Personalized 15-Minute Demo"
                  />
                </div>
                <div className="form-field">
                  <label>Subtitle / Description</label>
                  <input
                    className="input"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="See how PulseCRM automates Calendly + Mail follow-ups."
                  />
                </div>
                <div className="form-grid-2">
                  <div className="form-field">
                    <label>Button Text</label>
                    <input
                      className="input"
                      value={submitLabel}
                      onChange={(e) => setSubmitLabel(e.target.value)}
                    />
                  </div>
                  <div className="form-field">
                    <label>Assign Lifecycle Stage</label>
                    <select
                      className="select"
                      value={targetLifecycle}
                      onChange={(e) => setTargetLifecycle(e.target.value)}
                    >
                      {LIFECYCLE_STAGES.map((st) => (
                        <option key={st} value={st}>
                          {lifecycleLabel(st)}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="form-field">
                  <label>Calendly Redirect URL after Submit (optional)</label>
                  <input
                    className="input"
                    value={calendlyUrl}
                    onChange={(e) => setCalendlyUrl(e.target.value)}
                    placeholder="https://calendly.com/your-team/30min"
                  />
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 600 }}>
                  <input
                    type="checkbox"
                    checked={createDeal}
                    onChange={(e) => setCreateDeal(e.target.checked)}
                    style={{ width: 16, height: 16, accentColor: 'var(--brand)' }}
                  />
                  <span>Automatically open a Deal in Appointment Scheduled on submission</span>
                </label>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setCreateOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary">
                  <Copy size={14} />
                  <span>Publish Form</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}

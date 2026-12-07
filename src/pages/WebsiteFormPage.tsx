import { CheckCircle2, Globe, ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import {
  BOOKS_BEHIND_OPTIONS,
  CLIENT_TYPE_OPTIONS,
  CURRENT_SOFTWARE_OPTIONS,
  PRIMARY_SERVICE_OPTIONS,
} from '../../shared/leadTrackingConstants.ts'
import type {
  BooksBehind,
  ClientType,
  CurrentSoftware,
  FormSource,
  PrimaryService,
  WebsiteFormAttributionPayload,
  WebsiteFormSubmissionPayload,
  WebsiteFormSubmissionResponse,
} from '../../shared/types.ts'
import { api } from '../api.ts'
import { getAttributionForSubmission } from '../utils/leadTracking.ts'

interface WebsiteFormPageProps {
  formType: FormSource
}

export function WebsiteFormPage({ formType }: WebsiteFormPageProps) {
  // Capture first-touch attribution immediately on mount without overwriting existing valid cookie
  const [capturedAttribution] = useState<WebsiteFormAttributionPayload>(() =>
    getAttributionForSubmission()
  )

  // Shared fields
  const [email, setEmail] = useState('')
  const [businessName, setBusinessName] = useState('')
  const [phone, setPhone] = useState('')
  const [consent, setConsent] = useState(false)
  const [honeypot, setHoneypot] = useState('')

  // Form 1 (/bookkeeping-offer/) fields
  const [firstName, setFirstName] = useState('')
  const [booksBehind, setBooksBehind] = useState<BooksBehind | ''>('')

  // Form 2 (/contact/) fields
  const [clientType, setClientType] = useState<ClientType | ''>('')
  const [fullName, setFullName] = useState('')
  const [currentSoftware, setCurrentSoftware] = useState<CurrentSoftware | ''>('')
  const [primaryService, setPrimaryService] = useState<PrimaryService | ''>('')
  const [helpMessage, setHelpMessage] = useState('')

  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<WebsiteFormSubmissionResponse | null>(null)

  const isLanding = formType === 'landing_page'

  function validateClientFields(): string | null {
    const trimmedEmail = email.trim()
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmedEmail)) {
      return isLanding ? 'Please enter a valid email address.' : 'Please enter a valid work email address.'
    }
    const trimmedPhone = phone.trim()
    const digitCount = trimmedPhone.replace(/\D/g, '').length
    if (!trimmedPhone || !/^[0-9+().\-\s]{7,30}$/.test(trimmedPhone) || digitCount < 7) {
      return 'Please enter a valid phone number.'
    }

    if (isLanding) {
      if (!firstName.trim()) return 'First name is required.'
      if (!booksBehind) return 'Please select whether your books are currently behind (Yes / No).'
    } else {
      if (!clientType) return 'Please select whether you are a Business Owner or Accounting Firm.'
      if (!fullName.trim()) return 'Full name is required.'
    }

    if (!consent) {
      return 'Explicit consent is required before submitting.'
    }

    return null
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setResult(null)

    const validationError = validateClientFields()
    if (validationError) {
      setError(validationError)
      return
    }

    setSubmitting(true)
    try {
      const latestAttribution = getAttributionForSubmission()
      const payload: WebsiteFormSubmissionPayload = isLanding
        ? {
            form_source: 'landing_page',
            first_name: firstName.trim(),
            email: email.trim(),
            business_name: businessName.trim() || undefined,
            books_behind: booksBehind as BooksBehind,
            phone: phone.trim(),
            consent: true,
            attribution: latestAttribution,
            honeypot,
          }
        : {
            form_source: 'contact_page',
            client_type: clientType as ClientType,
            full_name: fullName.trim(),
            work_email: email.trim(),
            business_name: businessName.trim() || undefined,
            phone: phone.trim(),
            current_software: currentSoftware || undefined,
            primary_service: primaryService || undefined,
            help_message: helpMessage.trim() || undefined,
            consent: true,
            attribution: latestAttribution,
            honeypot,
          }

      const response = await api.submitWebsiteForm(payload)
      setResult(response)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit form right now.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="website-form-shell">
      <header className="website-form-topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div className="brand-icon" style={{ width: 28, height: 28 }}>
            <Globe size={15} />
          </div>
          <div>
            <strong style={{ fontSize: 14, color: 'var(--text-primary)' }}>
              outsourceaccountants.com
            </strong>
            <div className="sub-text">Connected to PulseCRM Lead Intake</div>
          </div>
        </div>

        <nav className="website-form-nav" aria-label="Website form navigation">
          <a
            id="link-nav-landing"
            href="/bookkeeping-offer/"
            className={`btn btn-sm ${isLanding ? 'btn-primary' : 'btn-secondary'}`}
            style={{ textDecoration: 'none' }}
          >
            Bookkeeping Offer
          </a>
          <a
            id="link-nav-contact"
            href="/contact/"
            className={`btn btn-sm ${!isLanding ? 'btn-primary' : 'btn-secondary'}`}
            style={{ textDecoration: 'none' }}
          >
            Contact Us
          </a>
          <a
            id="link-nav-crm"
            href="/"
            className="btn btn-sm btn-secondary"
            style={{ textDecoration: 'none' }}
          >
            Open PulseCRM
          </a>
        </nav>
      </header>

      <main className="website-form-card">
        <div className="website-form-header">
          <div style={{ fontSize: 11.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.07em', color: '#ff8a6d' }}>
            {isLanding
              ? 'outsourceaccountants.com/bookkeeping-offer/'
              : 'outsourceaccountants.com/contact/'}
          </div>
          <h1>
            {isLanding
              ? 'Dedicated Bookkeeping Offer — Free Assessment'
              : 'Contact Outsource Accountants'}
          </h1>
          <p>
            {isLanding
              ? 'Tell us a little about your business and bookkeeping status. Our accounting team will reach out right away.'
              : 'Get matched with experienced bookkeeping, catch-up, payroll, and white-label accounting specialists.'}
          </p>
        </div>

        <form className="website-form-body" onSubmit={handleSubmit} noValidate>
          {/* Offscreen honeypot field to silently catch automated spam bots */}
          <div className="hp-field" aria-hidden="true">
            <label htmlFor="oa-honeypot">Leave this field empty</label>
            <input
              id="oa-honeypot"
              name="website_hp"
              type="text"
              tabIndex={-1}
              autoComplete="off"
              value={honeypot}
              onChange={(e) => setHoneypot(e.target.value)}
            />
          </div>

          {error && (
            <div
              id="website-form-error"
              role="alert"
              style={{
                padding: '10px 12px',
                borderRadius: 8,
                background: 'var(--crimson-soft)',
                color: 'var(--crimson)',
                fontSize: 13,
                fontWeight: 600,
              }}
            >
              {error}
            </div>
          )}

          {result && (
            <div
              id="website-form-success"
              role="status"
              style={{
                padding: '12px 14px',
                borderRadius: 8,
                background: 'var(--emerald-soft)',
                color: '#00664d',
                fontSize: 13,
              }}
            >
              {result.ignored ? (
                <div>Submission acknowledged.</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700 }}>
                    <CheckCircle2 size={16} />
                    <span>
                      Thank you! Your request has been synced to PulseCRM (Contact #{result.contactId}
                      ).
                    </span>
                  </div>
                  {result.attribution && (
                    <div style={{ fontSize: 12 }}>
                      Tracked Attribution: <strong>{result.attribution.lead_type}</strong> ·{' '}
                      <strong>{result.attribution.traffic_source}</strong> ·{' '}
                      <strong>{result.attribution.form_source}</strong>
                      {result.attribution.utm_campaign
                        ? ` · Campaign: ${result.attribution.utm_campaign}`
                        : ''}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {isLanding ? (
            <>
              <div className="form-grid-2">
                <div className="form-field">
                  <label htmlFor="oa-first-name">First name *</label>
                  <input
                    id="oa-first-name"
                    className="input"
                    required
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    placeholder="Alex"
                  />
                </div>
                <div className="form-field">
                  <label htmlFor="oa-email">Email *</label>
                  <input
                    id="oa-email"
                    className="input"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="alex@company.com"
                  />
                </div>
              </div>

              <div className="form-grid-2">
                <div className="form-field">
                  <label htmlFor="oa-business-name">Business name</label>
                  <input
                    id="oa-business-name"
                    className="input"
                    value={businessName}
                    onChange={(e) => setBusinessName(e.target.value)}
                    placeholder="Oakridge Consulting LLC"
                  />
                </div>
                <div className="form-field">
                  <label htmlFor="oa-phone">Phone *</label>
                  <input
                    id="oa-phone"
                    className="input"
                    type="tel"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+1 (555) 234-5678"
                  />
                </div>
              </div>

              <div className="form-field">
                <label htmlFor="oa-books-behind">Are your books currently behind? *</label>
                <select
                  id="oa-books-behind"
                  className="select"
                  required
                  value={booksBehind}
                  onChange={(e) => setBooksBehind(e.target.value as BooksBehind | '')}
                >
                  <option value="">Select Yes or No...</option>
                  {BOOKS_BEHIND_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>
            </>
          ) : (
            <>
              <div className="form-grid-2">
                <div className="form-field">
                  <label htmlFor="oa-client-type">I am a *</label>
                  <select
                    id="oa-client-type"
                    className="select"
                    required
                    value={clientType}
                    onChange={(e) => setClientType(e.target.value as ClientType | '')}
                  >
                    <option value="">Select Business Owner or Accounting Firm...</option>
                    {CLIENT_TYPE_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="form-field">
                  <label htmlFor="oa-full-name">Full name *</label>
                  <input
                    id="oa-full-name"
                    className="input"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Jordan Patel"
                  />
                </div>
              </div>

              <div className="form-grid-2">
                <div className="form-field">
                  <label htmlFor="oa-work-email">Work email *</label>
                  <input
                    id="oa-work-email"
                    className="input"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="jordan@firm.com"
                  />
                </div>

                <div className="form-field">
                  <label htmlFor="oa-business-name">Business/firm name</label>
                  <input
                    id="oa-business-name"
                    className="input"
                    value={businessName}
                    onChange={(e) => setBusinessName(e.target.value)}
                    placeholder="Patel & Co CPA"
                  />
                </div>
              </div>

              <div className="form-field">
                <label htmlFor="oa-phone">Phone *</label>
                <input
                  id="oa-phone"
                  className="input"
                  type="tel"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+1 (555) 890-1234"
                />
              </div>

              <div className="form-grid-2">
                <div className="form-field">
                  <label htmlFor="oa-current-software">Current software</label>
                  <select
                    id="oa-current-software"
                    className="select"
                    value={currentSoftware}
                    onChange={(e) => setCurrentSoftware(e.target.value as CurrentSoftware | '')}
                  >
                    <option value="">Select current software (optional)...</option>
                    {CURRENT_SOFTWARE_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="form-field">
                  <label htmlFor="oa-primary-service">Primary service</label>
                  <select
                    id="oa-primary-service"
                    className="select"
                    value={primaryService}
                    onChange={(e) => setPrimaryService(e.target.value as PrimaryService | '')}
                  >
                    <option value="">Select primary service (optional)...</option>
                    {PRIMARY_SERVICE_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="form-field">
                <label htmlFor="oa-help-message">What would you like help with?</label>
                <textarea
                  id="oa-help-message"
                  className="textarea"
                  rows={3}
                  value={helpMessage}
                  onChange={(e) => setHelpMessage(e.target.value)}
                  placeholder="Share transaction volume, catch-up months, or team goals..."
                />
              </div>
            </>
          )}

          <label
            htmlFor="oa-consent"
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: 10,
              fontSize: 12.5,
              color: 'var(--text-secondary)',
              cursor: 'pointer',
            }}
          >
            <input
              id="oa-consent"
              type="checkbox"
              required
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
              style={{ width: 16, height: 16, marginTop: 2, accentColor: 'var(--brand)' }}
            />
            <span>
              I agree to be contacted by Outsource Accountants regarding this inquiry and consent to
              storing my submission in PulseCRM. *
            </span>
          </label>

          <button
            id="btn-submit-website-form"
            type="submit"
            className="btn btn-primary"
            disabled={submitting}
            style={{ justifyContent: 'center', padding: '11px 16px' }}
          >
            <ShieldCheck size={16} />
            <span>
              {submitting
                ? 'Submitting...'
                : isLanding
                  ? 'Request Free Bookkeeping Review'
                  : 'Send Inquiry'}
            </span>
          </button>

          <div
            className="sub-text"
            style={{
              paddingTop: 10,
              borderTop: '1px solid var(--border-subtle)',
              display: 'flex',
              flexWrap: 'wrap',
              gap: 10,
              justifyContent: 'space-between',
            }}
          >
            <span>
              First-Touch Cookie: {capturedAttribution.gclid ? `gclid=${capturedAttribution.gclid}` : ''}
              {capturedAttribution.fbclid ? `fbclid=${capturedAttribution.fbclid}` : ''}
              {!capturedAttribution.gclid && !capturedAttribution.fbclid
                ? capturedAttribution.utm_source
                  ? `utm_source=${capturedAttribution.utm_source}`
                  : 'direct / organic'
                : ''}
            </span>
            <span>30-day first-touch persistence enabled</span>
          </div>
        </form>
      </main>
    </div>
  )
}

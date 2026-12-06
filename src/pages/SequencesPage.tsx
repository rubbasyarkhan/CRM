import {
  ArrowRight,
  CheckCircle2,
  Mail,
  Phone,
  Play,
  Plus,
  ShieldAlert,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Contact, Sequence } from '../../shared/types.ts'
import { api } from '../api.ts'
import type { DrawerTarget } from '../components/RecordDrawer.tsx'

interface SequencesPageProps {
  refreshKey: number
  onOpenRecord: (target: DrawerTarget) => void
  onChanged: (msg: string) => void
}

export function SequencesPage({
  refreshKey,
  onOpenRecord,
  onChanged,
}: SequencesPageProps) {
  const [sequences, setSequences] = useState<Sequence[]>([])
  const [contacts, setContacts] = useState<Contact[]>([])
  const [selectedContactBySeq, setSelectedContactBySeq] = useState<Record<number, string>>({})
  const [loading, setLoading] = useState(true)

  // Create Sequence modal
  const [createOpen, setCreateOpen] = useState(false)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [persona, setPersona] = useState('VP Sales / Growth Leaders')
  const [step1Subject, setStep1Subject] = useState('Quick idea for {{company}}’s outbound pipeline')
  const [step1Body, setStep1Body] = useState(
    'Hi {{first_name}},\n\nWanted to share how {{company}} can connect Calendly bookings and inbox replies into one timeline.\n\nOpen to a 15-minute chat this week?'
  )
  const [step2Subject, setStep2Subject] = useState('Following up — 2-minute case study for {{company}}')
  const [step3Task, setStep3Task] = useState('Call {{first_name}} to qualify timeline')

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const [seqRows, contactRows] = await Promise.all([
          api.getSequences(),
          api.getContacts(),
        ])
        if (active) {
          setSequences(seqRows)
          setContacts(contactRows)
        }
      } catch (err) {
        console.error('Failed to load sequences:', err)
      } finally {
        if (active) setLoading(false)
      }
    })()
    return () => {
      active = false
    }
  }, [refreshKey])

  async function handleEnroll(seqId: number) {
    const contactId = Number(selectedContactBySeq[seqId])
    if (!contactId) return
    try {
      await api.enrollInSequence(seqId, contactId)
      setSelectedContactBySeq((prev) => ({ ...prev, [seqId]: '' }))
      onChanged('Contact enrolled in sequence')
    } catch (err) {
      onChanged(err instanceof Error ? err.message : 'Already enrolled')
    }
  }

  async function handleAdvance(enrollmentId: number) {
    const res = await api.advanceSequenceEnrollment(enrollmentId)
    onChanged(
      `Executed Step ${res.executedStep} (${res.channel}): "${res.subject}"`
    )
  }

  async function handleCreateSequence(e: React.FormEvent) {
    e.preventDefault()
    await api.createSequence({
      name,
      description,
      target_persona: persona,
      steps: [
        {
          step_number: 1,
          delay_days: 0,
          channel: 'email',
          subject: step1Subject,
          body: step1Body,
        },
        {
          step_number: 2,
          delay_days: 2,
          channel: 'email',
          subject: step2Subject,
          body: 'Hi {{first_name}}, floating this back to the top of your inbox in case helpful!',
        },
        {
          step_number: 3,
          delay_days: 4,
          channel: 'call',
          subject: step3Task,
          body: 'Quick discovery call touchpoint.',
        },
      ],
    })
    setName('')
    setDescription('')
    setCreateOpen(false)
    onChanged('New 3-step sales sequence created')
  }

  async function handleDelete(id: number) {
    await api.deleteSequence(id)
    setSequences((prev) => prev.filter((s) => s.id !== id))
    onChanged('Sequence deleted')
  }

  return (
    <div>
      <div className="page-header">
        <div className="page-title-group">
          <h1>Outbound Sales Sequences</h1>
          <p className="page-subtitle">
            Enroll leads into personalized multi-step email & call cadences — automatically stops when they reply or book on Calendly
          </p>
        </div>
        <div className="page-actions">
          <button
            id="btn-new-sequence"
            type="button"
            className="btn btn-primary"
            onClick={() => setCreateOpen(true)}
          >
            <Plus size={16} />
            <span>Create Sequence</span>
          </button>
        </div>
      </div>

      {loading ? (
        <div className="card empty-state">Loading sales sequences...</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {sequences.map((seq) => (
            <div key={seq.id} className="card">
              <div className="card-header">
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <h3>{seq.name}</h3>
                    <span className="badge badge-emerald">Smart Auto-Stop On Reply / Calendly</span>
                    <span className="badge badge-neutral">{seq.target_persona}</span>
                  </div>
                  <div className="sub-text">{seq.description}</div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span className="sub-text tabular">
                    <strong>{seq.enrolled_count}</strong> enrolled ·{' '}
                    <strong>{seq.replied_count}</strong> replied/booked
                  </span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon"
                    onClick={() => handleDelete(seq.id)}
                    title="Delete sequence"
                  >
                    <Trash2 size={14} color="var(--text-muted)" />
                  </button>
                </div>
              </div>

              <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                {/* VISUAL STEP FLOW */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  {seq.steps.map((st, idx) => (
                    <div key={st.step_number} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <div
                        style={{
                          padding: '8px 12px',
                          borderRadius: 8,
                          background: 'var(--bg-surface-subtle)',
                          border: '1px solid var(--border-subtle)',
                          fontSize: 12.5,
                        }}
                      >
                        <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 5 }}>
                          {st.channel === 'email' ? (
                            <Mail size={13} color="var(--teal)" />
                          ) : (
                            <Phone size={13} color="var(--emerald)" />
                          )}
                          <span>
                            Step {st.step_number} · Day {st.delay_days}
                          </span>
                        </div>
                        <div className="sub-text" style={{ maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {st.subject}
                        </div>
                      </div>
                      {idx < seq.steps.length - 1 && (
                        <ArrowRight size={15} color="var(--text-muted)" />
                      )}
                    </div>
                  ))}
                </div>

                {/* 1-CLICK ENROLL BAR */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    padding: '10px 12px',
                    borderRadius: 8,
                    background: '#f8fbfd',
                    border: '1px solid var(--border-subtle)',
                    flexWrap: 'wrap',
                  }}
                >
                  <UserPlus size={15} color="var(--teal)" />
                  <span style={{ fontSize: 13, fontWeight: 600 }}>Quick Enroll Lead:</span>
                  <select
                    className="select compact"
                    style={{ minWidth: 250 }}
                    value={selectedContactBySeq[seq.id] ?? ''}
                    onChange={(e) =>
                      setSelectedContactBySeq((prev) => ({ ...prev, [seq.id]: e.target.value }))
                    }
                  >
                    <option value="">Select a contact to enroll...</option>
                    {contacts.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.first_name} {c.last_name} ({c.company_name || c.email})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={!selectedContactBySeq[seq.id]}
                    onClick={() => handleEnroll(seq.id)}
                  >
                    Enroll Now
                  </button>
                </div>

                {/* ENROLLED CONTACTS TABLE */}
                {seq.enrollments && seq.enrollments.length > 0 && (
                  <div className="table-wrap" style={{ border: '1px solid var(--border-subtle)', borderRadius: 8 }}>
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Lead</th>
                          <th>Company</th>
                          <th>Current Progress</th>
                          <th>Status</th>
                          <th style={{ textAlign: 'right' }}>Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {seq.enrollments.map((en) => (
                          <tr key={en.id} style={{ cursor: 'default' }}>
                            <td>
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                style={{ padding: 0, color: 'var(--teal)', fontWeight: 600 }}
                                onClick={() => onOpenRecord({ type: 'contact', id: en.contact_id })}
                              >
                                {en.contact_name}
                              </button>
                              <div className="sub-text">{en.contact_email}</div>
                            </td>
                            <td>{en.company_name || '—'}</td>
                            <td className="tabular">
                              Step {en.current_step} of {en.total_steps}
                            </td>
                            <td>
                              {en.status === 'active' && (
                                <span className="badge badge-teal">Active</span>
                              )}
                              {en.status === 'completed' && (
                                <span className="badge badge-neutral">
                                  <CheckCircle2 size={11} /> Completed
                                </span>
                              )}
                              {en.status === 'replied_stopped' && (
                                <span className="badge badge-emerald">
                                  <ShieldAlert size={11} /> Goal Reached (Auto-Stopped)
                                </span>
                              )}
                            </td>
                            <td style={{ textAlign: 'right' }}>
                              {en.status === 'active' && (
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-sm"
                                  onClick={() => handleAdvance(en.id)}
                                >
                                  <Play size={12} />
                                  <span>Send Step {en.current_step}</span>
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* CREATE SEQUENCE MODAL */}
      {createOpen && (
        <div className="modal-backdrop" onClick={() => setCreateOpen(false)}>
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <h3>Create 3-Step Outbound Sequence</h3>
                <div className="sub-text">
                  Supports <code>{'{{first_name}}'}</code> and <code>{'{{company}}'}</code> personalization tags
                </div>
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
            <form onSubmit={handleCreateSequence}>
              <div className="modal-body">
                <div className="form-grid-2">
                  <div className="form-field">
                    <label>Sequence Name *</label>
                    <input
                      className="input"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Outbound FinTech CRO Cadence"
                    />
                  </div>
                  <div className="form-field">
                    <label>Target Persona</label>
                    <input
                      className="input"
                      value={persona}
                      onChange={(e) => setPersona(e.target.value)}
                    />
                  </div>
                </div>
                <div className="form-field">
                  <label>Description</label>
                  <input
                    className="input"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="3-touch personalized outreach to book Calendly discovery demos"
                  />
                </div>
                <div className="form-field">
                  <label>Step 1 (Day 0 Email) Subject *</label>
                  <input
                    className="input"
                    required
                    value={step1Subject}
                    onChange={(e) => setStep1Subject(e.target.value)}
                  />
                </div>
                <div className="form-field">
                  <label>Step 1 Email Body *</label>
                  <textarea
                    className="textarea"
                    rows={3}
                    required
                    value={step1Body}
                    onChange={(e) => setStep1Body(e.target.value)}
                  />
                </div>
                <div className="form-grid-2">
                  <div className="form-field">
                    <label>Step 2 (Day 2 Follow-Up Email)</label>
                    <input
                      className="input"
                      value={step2Subject}
                      onChange={(e) => setStep2Subject(e.target.value)}
                    />
                  </div>
                  <div className="form-field">
                    <label>Step 3 (Day 4 Call Task)</label>
                    <input
                      className="input"
                      value={step3Task}
                      onChange={(e) => setStep3Task(e.target.value)}
                    />
                  </div>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setCreateOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary">
                  Save Sequence
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}

import { Lock, ShieldCheck, X } from 'lucide-react'
import { useState } from 'react'
import { api } from '../api.ts'

interface AuthModalProps {
  open: boolean
  locked?: boolean
  onClose: () => void
  onSuccess: (message: string) => void
}

export function AuthModal({ open, locked = false, onClose, onSuccess }: AuthModalProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('rubbas@pulsecrm.io')
  const [password, setPassword] = useState('')
  const [role, setRole] = useState('Account Executive')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (!open) return null

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setLoading(true)
    setError(null)
    try {
      if (mode === 'login') {
        const res = await api.login(email, password)
        onSuccess(`Signed in as ${res.user.name}`)
      } else {
        const res = await api.register({ name, email, password, role })
        onSuccess(`Account created for ${res.user.name}`)
      }
      setPassword('')
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed')
    } finally {
      setLoading(false)
    }
  }

  async function handleDemoSignIn() {
    setLoading(true)
    setError(null)
    try {
      const res = await api.demoLogin(1)
      onSuccess(`Signed in to demo workspace as ${res.user.name}`)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Demo login unavailable')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="modal-backdrop" onClick={() => (!locked ? onClose() : undefined)}>
      <div
        className="modal-panel"
        style={{ width: 'min(440px, 100%)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div className="kpi-icon" style={{ background: 'var(--brand-soft)', color: 'var(--brand)' }}>
              <ShieldCheck size={18} />
            </div>
            <div>
              <h3>{mode === 'login' ? 'Sign In to PulseCRM' : 'Create Workspace Account'}</h3>
              <div className="sub-text">Encrypted scrypt auth & HttpOnly session cookies</div>
            </div>
          </div>
          {!locked && (
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              onClick={onClose}
              aria-label="Close sign in"
            >
              <X size={18} />
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit}>
          <div className="modal-body">
            <div className="segmented-control" style={{ alignSelf: 'flex-start' }}>
              <button
                type="button"
                className={`segmented-btn ${mode === 'login' ? 'active' : ''}`}
                onClick={() => {
                  setMode('login')
                  setError(null)
                }}
              >
                Sign In
              </button>
              <button
                type="button"
                className={`segmented-btn ${mode === 'register' ? 'active' : ''}`}
                onClick={() => {
                  setMode('register')
                  setError(null)
                }}
              >
                Create Account
              </button>
            </div>

            {error && (
              <div
                style={{
                  background: 'var(--crimson-soft)',
                  color: 'var(--crimson)',
                  padding: '9px 12px',
                  borderRadius: 7,
                  fontSize: 13,
                  fontWeight: 500,
                }}
              >
                {error}
              </div>
            )}

            {mode === 'register' && (
              <div className="form-grid-2">
                <div className="form-field">
                  <label>Full Name *</label>
                  <input
                    className="input"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Alex Morgan"
                  />
                </div>
                <div className="form-field">
                  <label>Job Role</label>
                  <input
                    className="input"
                    value={role}
                    onChange={(e) => setRole(e.target.value)}
                    placeholder="Account Executive"
                  />
                </div>
              </div>
            )}

            <div className="form-field">
              <label>Work Email *</label>
              <input
                id="input-auth-email"
                className="input"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@company.com"
              />
            </div>

            <div className="form-field">
              <label>Password * {mode === 'register' ? '(min 8 chars)' : ''}</label>
              <input
                id="input-auth-password"
                className="input"
                type="password"
                required
                minLength={mode === 'register' ? 8 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
              />
            </div>

            {mode === 'login' && (
              <div
                style={{
                  padding: '10px 12px',
                  borderRadius: 8,
                  background: 'var(--bg-surface-subtle)',
                  border: '1px solid var(--border-subtle)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                }}
              >
                <div className="sub-text" style={{ marginTop: 0 }}>
                  Demo credentials: <strong>rubbas@pulsecrm.io</strong> / <strong>demo1234</strong>
                </div>
                <button
                  id="btn-demo-signin"
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={loading}
                  onClick={handleDemoSignIn}
                >
                  Quick Demo Login
                </button>
              </div>
            )}
          </div>

          <div className="modal-footer">
            {!locked && (
              <button type="button" className="btn btn-secondary" onClick={onClose}>
                Cancel
              </button>
            )}
            <button
              id="btn-auth-submit"
              type="submit"
              className="btn btn-primary"
              disabled={loading}
            >
              <Lock size={14} />
              <span>
                {loading
                  ? 'Authenticating...'
                  : mode === 'login'
                    ? 'Sign In'
                    : 'Create Account'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

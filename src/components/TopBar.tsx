import { Lock, Plus, Search, ShieldCheck } from 'lucide-react'
import type { AuthState, Owner } from '../../shared/types.ts'
import { initials } from '../utils.ts'
import type { CreateEntityKind } from './QuickCreateModal.tsx'

interface TopBarProps {
  owners: Owner[]
  activeOwnerId: number
  authState: AuthState | null
  onSelectOwner: (id: number) => void
  onOpenSearch: () => void
  onQuickCreate: (kind: CreateEntityKind) => void
  onOpenAuth: () => void
}

export function TopBar({
  owners,
  activeOwnerId,
  authState,
  onSelectOwner,
  onOpenSearch,
  onQuickCreate,
  onOpenAuth,
}: TopBarProps) {
  const activeOwner = owners.find((o) => o.id === activeOwnerId) ?? owners[0]

  return (
    <header className="topbar">
      <button
        id="btn-global-search"
        type="button"
        className="topbar-search"
        onClick={onOpenSearch}
      >
        <Search size={15} />
        <span>Search contacts, companies, deals, tickets...</span>
        <kbd>⌘K</kbd>
      </button>

      <div className="topbar-actions">
        <button
          id="btn-quick-create"
          type="button"
          className="btn btn-primary btn-sm"
          onClick={() => onQuickCreate('contact')}
        >
          <Plus size={15} />
          <span>Quick Create</span>
        </button>

        <button
          id="btn-open-auth"
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={onOpenAuth}
          title={
            authState?.authenticated && authState.user
              ? `Signed in as ${authState.user.name}`
              : 'Sign in or create account'
          }
        >
          {authState?.authenticated ? (
            <>
              <ShieldCheck size={14} color="var(--emerald)" />
              <span>{authState.user?.name.split(' ')[0]}</span>
            </>
          ) : (
            <>
              <Lock size={14} />
              <span>Sign In</span>
            </>
          )}
        </button>

        {activeOwner && (
          <div className="owner-pill" title="Active Workspace Owner">
            <div
              className="avatar-circle sm"
              style={{ background: activeOwner.avatar_color }}
            >
              {initials(activeOwner.name)}
            </div>
            <select
              id="select-active-owner"
              aria-label="Active workspace owner"
              value={activeOwner.id}
              onChange={(e) => onSelectOwner(Number(e.target.value))}
              style={{
                border: 'none',
                background: 'transparent',
                fontWeight: 600,
                fontSize: 12.5,
                color: 'var(--text-primary)',
                outline: 'none',
                cursor: 'pointer',
              }}
            >
              {owners.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
    </header>
  )
}

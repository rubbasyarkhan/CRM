import { Plus, Search } from 'lucide-react'
import type { Owner } from '../../shared/types.ts'
import { initials } from '../utils.ts'
import type { CreateEntityKind } from './QuickCreateModal.tsx'

interface TopBarProps {
  owners: Owner[]
  activeOwnerId: number
  onSelectOwner: (id: number) => void
  onOpenSearch: () => void
  onQuickCreate: (kind: CreateEntityKind) => void
}

export function TopBar({
  owners,
  activeOwnerId,
  onSelectOwner,
  onOpenSearch,
  onQuickCreate,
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

import { Download, Globe, Plus, Search } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { Company } from '../../shared/types.ts'
import { api } from '../api.ts'
import type { DrawerTarget } from '../components/RecordDrawer.tsx'
import {
  formatCompactCurrency,
  formatCurrency,
  initials,
  lifecycleBadgeClass,
  lifecycleLabel,
} from '../utils.ts'

interface CompaniesPageProps {
  refreshKey: number
  onOpenRecord: (target: DrawerTarget) => void
  onCreateCompany: () => void
}

export function CompaniesPage({
  refreshKey,
  onOpenRecord,
  onCreateCompany,
}: CompaniesPageProps) {
  const [companies, setCompanies] = useState<Company[]>([])
  const [search, setSearch] = useState('')
  const [industry, setIndustry] = useState('all')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const rows = await api.getCompanies({ search, industry })
        if (active) setCompanies(rows)
      } catch (err) {
        console.error('Failed to load companies:', err)
      } finally {
        if (active) setLoading(false)
      }
    })()
    return () => {
      active = false
    }
  }, [search, industry, refreshKey])

  const industries = useMemo(() => {
    const set = new Set<string>()
    companies.forEach((c) => {
      if (c.industry) set.add(c.industry)
    })
    return Array.from(set).sort()
  }, [companies])

  return (
    <div>
      <div className="page-header">
        <div className="page-title-group">
          <h1>Companies</h1>
          <p className="page-subtitle">
            {companies.length} B2B accounts tracked with rolled-up contact and deal pipeline values
          </p>
        </div>
        <div className="page-actions">
          <a
            href="/api/companies/export.csv"
            className="btn btn-secondary"
            style={{ textDecoration: 'none' }}
          >
            <Download size={15} />
            <span>Export CSV</span>
          </a>
          <button
            id="btn-new-company"
            type="button"
            className="btn btn-primary"
            onClick={onCreateCompany}
          >
            <Plus size={16} />
            <span>Create Company</span>
          </button>
        </div>
      </div>

      <div className="card">
        <div className="toolbar">
          <div className="toolbar-left">
            <div className="search-input-wrap">
              <Search size={15} />
              <input
                id="input-search-companies"
                className="input"
                placeholder="Search company name, domain, industry, or city..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            <select
              className="select compact"
              value={industry}
              onChange={(e) => setIndustry(e.target.value)}
            >
              <option value="all">All Industries</option>
              {industries.map((ind) => (
                <option key={ind} value={ind}>
                  {ind}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Company</th>
                <th>Industry</th>
                <th>Lifecycle</th>
                <th>Employees</th>
                <th>Annual Revenue</th>
                <th>Contacts</th>
                <th>Pipeline Value</th>
                <th>Owner</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={8} className="empty-state">
                    Loading companies...
                  </td>
                </tr>
              ) : companies.length === 0 ? (
                <tr>
                  <td colSpan={8} className="empty-state">
                    No companies found.
                  </td>
                </tr>
              ) : (
                companies.map((co) => (
                  <tr
                    key={co.id}
                    onClick={() => onOpenRecord({ type: 'company', id: co.id })}
                  >
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <div
                          className="avatar-circle"
                          style={{ background: '#334e68', borderRadius: 8 }}
                        >
                          {initials(co.name)}
                        </div>
                        <div>
                          <div className="record-link">{co.name}</div>
                          <div className="sub-text" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                            <Globe size={11} />
                            <span>{co.domain || co.city || 'No domain'}</span>
                          </div>
                        </div>
                      </div>
                    </td>
                    <td>{co.industry}</td>
                    <td>
                      <span className={`badge ${lifecycleBadgeClass(co.lifecycle_stage)}`}>
                        {lifecycleLabel(co.lifecycle_stage)}
                      </span>
                    </td>
                    <td className="tabular">{co.employees.toLocaleString()}</td>
                    <td className="tabular">{formatCompactCurrency(co.annual_revenue)}</td>
                    <td className="tabular">{co.contact_count ?? 0}</td>
                    <td className="tabular" style={{ fontWeight: 700 }}>
                      {formatCurrency(co.total_deal_value ?? 0)}
                    </td>
                    <td>{co.owner_name || 'Unassigned'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

import { CheckCircle2, FileSpreadsheet, Sparkles, Upload, X } from 'lucide-react'
import { useRef, useState } from 'react'
import type {
  CsvDuplicateMode,
  CsvImportMapping,
  CsvImportPreview,
  CsvImportResult,
} from '../../shared/types.ts'
import { api } from '../api.ts'
import { LIFECYCLE_STAGES, lifecycleLabel } from '../utils.ts'

interface CsvImportModalProps {
  open: boolean
  activeOwnerId: number
  onClose: () => void
  onImported: (message: string) => void
}

const SAMPLE_PROSPECT_CSV = `First Name,Last Name,Work Email,Job Title,Company Name,Website,Industry,Phone,Source
Elena,Marquez,elena.marquez@stratosdata.io,VP of Growth,Stratos Data Inc,stratosdata.io,Data Analytics,+1 (415) 555-0191,Apollo Outbound
Marcus,Sterling,m.sterling@kineticrobotics.ai,Head of Sales,Kinetic Robotics,kineticrobotics.ai,Robotics & AI,+1 (617) 555-0148,LinkedIn Sales Nav
Hannah,Chen,hannah.chen@northstarcloud.io,VP of Engineering,Northstar Cloud Systems,northstarcloud.io,Cloud Infrastructure,+1 (415) 555-0142,Apollo Outbound
Priya,Desai,priya@luminahealth.co,Chief Revenue Officer,Lumina HealthTech,luminahealth.co,Healthcare SaaS,+1 (212) 555-0182,Clay Enrichment
Owen,Callahan,owen@harborpay.com,Director of Demand Gen,HarborPay Financial,harborpay.com,FinTech,+1 (312) 555-0133,LinkedIn Sales Nav`

const MAPPING_FIELDS: Array<{ key: keyof CsvImportMapping; label: string; required?: boolean }> = [
  { key: 'email', label: 'Email *', required: true },
  { key: 'first_name', label: 'First Name' },
  { key: 'last_name', label: 'Last Name' },
  { key: 'full_name', label: 'Full Name (if single column)' },
  { key: 'company', label: 'Company Name' },
  { key: 'domain', label: 'Website / Domain' },
  { key: 'job_title', label: 'Job Title' },
  { key: 'phone', label: 'Phone' },
  { key: 'industry', label: 'Industry' },
  { key: 'source', label: 'Lead Source' },
  { key: 'lifecycle_stage', label: 'Lifecycle Stage' },
]

export function CsvImportModal({
  open,
  activeOwnerId,
  onClose,
  onImported,
}: CsvImportModalProps) {
  const [step, setStep] = useState<'upload' | 'map' | 'done'>('upload')
  const [csvText, setCsvText] = useState('')
  const [fileName, setFileName] = useState('')
  const [preview, setPreview] = useState<CsvImportPreview | null>(null)
  const [mapping, setMapping] = useState<CsvImportMapping>({ email: '' })
  const [duplicateMode, setDuplicateMode] = useState<CsvDuplicateMode>('skip')
  const [defaultLifecycle, setDefaultLifecycle] = useState('lead')
  const [defaultSource, setDefaultSource] = useState('CSV Import')
  const [result, setResult] = useState<CsvImportResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  if (!open) return null

  function resetAndClose() {
    setStep('upload')
    setCsvText('')
    setFileName('')
    setPreview(null)
    setMapping({ email: '' })
    setResult(null)
    setError(null)
    onClose()
  }

  async function runPreview(text: string, customMapping?: CsvImportMapping) {
    setLoading(true)
    setError(null)
    try {
      const data = await api.previewCsvImport(text, customMapping)
      setPreview(data)
      setMapping(data.suggestedMapping)
      setStep('map')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse CSV')
    } finally {
      setLoading(false)
    }
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setFileName(file.name)
    const reader = new FileReader()
    reader.onload = () => {
      const text = String(reader.result ?? '')
      setCsvText(text)
      runPreview(text)
    }
    reader.readAsText(file)
  }

  async function handleMappingChange(field: keyof CsvImportMapping, column: string) {
    const next: CsvImportMapping = { ...mapping, [field]: column || undefined }
    if (field === 'email') next.email = column
    setMapping(next)
    if (field === 'email' && csvText) {
      try {
        const data = await api.previewCsvImport(csvText, next)
        setPreview(data)
      } catch {
        // ignore transient preview error
      }
    }
  }

  async function handleCommit() {
    if (!mapping.email) {
      setError('Please map the Email column before importing.')
      return
    }
    setLoading(true)
    setError(null)
    try {
      const res = await api.commitCsvImport({
        csvText,
        mapping,
        duplicateMode,
        defaultLifecycle,
        defaultSource,
        ownerId: activeOwnerId || 1,
      })
      setResult(res)
      setStep('done')
      onImported(
        `CSV import complete: ${res.createdContacts} created, ${res.updatedContacts} updated, ${res.skippedDuplicates} duplicates skipped`
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="modal-backdrop" onClick={resetAndClose}>
      <div
        className="modal-panel"
        style={{ width: 'min(760px, 100%)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div className="kpi-icon" style={{ background: 'var(--teal-soft)', color: 'var(--teal)' }}>
              <FileSpreadsheet size={18} />
            </div>
            <div>
              <h3>Bulk CSV Lead Importer & Deduplication</h3>
              <div className="sub-text">
                Import Apollo, LinkedIn Sales Navigator, Clay, or HubSpot CSVs with automatic company & email deduplication
              </div>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={resetAndClose}
            aria-label="Close importer"
          >
            <X size={18} />
          </button>
        </div>

        <div className="modal-body">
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

          {/* STEP 1: UPLOAD OR PASTE */}
          {step === 'upload' && (
            <>
              <div
                style={{
                  border: '1.5px dashed var(--border-strong)',
                  borderRadius: 10,
                  padding: '24px 18px',
                  textAlign: 'center',
                  background: 'var(--bg-surface-subtle)',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 10,
                }}
              >
                <Upload size={26} color="var(--teal)" />
                <div style={{ fontWeight: 600 }}>
                  {fileName ? `Selected: ${fileName}` : 'Upload a .CSV lead list (UTF-8 / Excel / Apollo / HubSpot)'}
                </div>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".csv,text/csv"
                    style={{ display: 'none' }}
                    onChange={handleFileChange}
                  />
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Upload size={14} />
                    <span>Choose CSV File</span>
                  </button>
                  <button
                    id="btn-load-sample-csv"
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      setFileName('sample-apollo-prospects.csv')
                      setCsvText(SAMPLE_PROSPECT_CSV)
                      runPreview(SAMPLE_PROSPECT_CSV)
                    }}
                  >
                    <Sparkles size={14} />
                    <span>Load Sample Prospect List (5 rows, 1 duplicate)</span>
                  </button>
                </div>
              </div>

              <div className="form-field">
                <label>Or paste CSV text directly (header row + comma-separated rows)</label>
                <textarea
                  id="textarea-csv-paste"
                  className="textarea"
                  rows={5}
                  value={csvText}
                  onChange={(e) => setCsvText(e.target.value)}
                  placeholder="First Name,Last Name,Email,Company,Job Title&#10;Alex,Rivera,alex@acme.io,Acme Corp,VP Sales"
                />
              </div>
            </>
          )}

          {/* STEP 2: MAP COLUMNS & DEDUPE */}
          {step === 'map' && preview && (
            <>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(4, 1fr)',
                  gap: 10,
                }}
              >
                <div className="card" style={{ padding: '10px 12px', textAlign: 'center' }}>
                  <div className="tabular" style={{ fontSize: 18, fontWeight: 800 }}>
                    {preview.totalRows}
                  </div>
                  <div className="sub-text">Total Rows</div>
                </div>
                <div className="card" style={{ padding: '10px 12px', textAlign: 'center' }}>
                  <div className="tabular" style={{ fontSize: 18, fontWeight: 800, color: 'var(--emerald)' }}>
                    {preview.validRows}
                  </div>
                  <div className="sub-text">New Leads</div>
                </div>
                <div className="card" style={{ padding: '10px 12px', textAlign: 'center' }}>
                  <div className="tabular" style={{ fontSize: 18, fontWeight: 800, color: 'var(--amber)' }}>
                    {preview.duplicateEmails}
                  </div>
                  <div className="sub-text">Duplicates Found</div>
                </div>
                <div className="card" style={{ padding: '10px 12px', textAlign: 'center' }}>
                  <div className="tabular" style={{ fontSize: 18, fontWeight: 800, color: 'var(--crimson)' }}>
                    {preview.invalidRows}
                  </div>
                  <div className="sub-text">Invalid Rows</div>
                </div>
              </div>

              <div className="form-grid-2">
                <div className="form-field">
                  <label>When Duplicate Email Exists</label>
                  <select
                    id="select-csv-duplicate-mode"
                    className="select"
                    value={duplicateMode}
                    onChange={(e) => setDuplicateMode(e.target.value as CsvDuplicateMode)}
                  >
                    <option value="skip">Skip duplicates (keep existing record untouched)</option>
                    <option value="update">Update & enrich existing contacts</option>
                  </select>
                </div>
                <div className="form-grid-2">
                  <div className="form-field">
                    <label>Default Lifecycle</label>
                    <select
                      className="select"
                      value={defaultLifecycle}
                      onChange={(e) => setDefaultLifecycle(e.target.value)}
                    >
                      {LIFECYCLE_STAGES.map((st) => (
                        <option key={st} value={st}>
                          {lifecycleLabel(st)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="form-field">
                    <label>Default Source</label>
                    <input
                      className="input"
                      value={defaultSource}
                      onChange={(e) => setDefaultSource(e.target.value)}
                    />
                  </div>
                </div>
              </div>

              <div>
                <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-muted)', marginBottom: 8 }}>
                  COLUMN MAPPING (AUTO-DETECTED)
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
                  {MAPPING_FIELDS.map((f) => (
                    <div key={f.key} className="form-field">
                      <label>{f.label}</label>
                      <select
                        className="select"
                        value={mapping[f.key] ?? ''}
                        onChange={(e) => handleMappingChange(f.key, e.target.value)}
                      >
                        <option value="">— Ignore —</option>
                        {preview.headers.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
              </div>

              {preview.sampleRows.length > 0 && (
                <div>
                  <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-muted)', marginBottom: 6 }}>
                    PREVIEW (FIRST {preview.sampleRows.length} ROWS)
                  </div>
                  <div className="table-wrap" style={{ border: '1px solid var(--border-subtle)', borderRadius: 8 }}>
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Email</th>
                          <th>Name</th>
                          <th>Company</th>
                          <th>Title</th>
                        </tr>
                      </thead>
                      <tbody>
                        {preview.sampleRows.slice(0, 5).map((r, i) => (
                          <tr key={i} style={{ cursor: 'default' }}>
                            <td>{mapping.email ? r[mapping.email] : '—'}</td>
                            <td>
                              {mapping.first_name || mapping.last_name
                                ? `${mapping.first_name ? r[mapping.first_name] : ''} ${mapping.last_name ? r[mapping.last_name] : ''}`.trim()
                                : mapping.full_name
                                  ? r[mapping.full_name]
                                  : '—'}
                            </td>
                            <td>{mapping.company ? r[mapping.company] : '—'}</td>
                            <td>{mapping.job_title ? r[mapping.job_title] : '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}

          {/* STEP 3: SUMMARY */}
          {step === 'done' && result && (
            <div style={{ textAlign: 'center', padding: '12px 6px' }}>
              <CheckCircle2 size={42} color="var(--emerald)" style={{ marginBottom: 10 }} />
              <h3 style={{ fontSize: 19, marginBottom: 6 }}>Lead Import Completed</h3>
              <p className="sub-text" style={{ marginTop: 0, marginBottom: 18 }}>
                All valid leads, auto-deduplicated companies, and timeline entries have been saved.
              </p>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10 }}>
                <div className="card" style={{ padding: 12 }}>
                  <div className="tabular" style={{ fontSize: 22, fontWeight: 800, color: 'var(--emerald)' }}>
                    {result.createdContacts}
                  </div>
                  <div className="sub-text">New Contacts</div>
                </div>
                <div className="card" style={{ padding: 12 }}>
                  <div className="tabular" style={{ fontSize: 22, fontWeight: 800, color: 'var(--teal)' }}>
                    {result.updatedContacts}
                  </div>
                  <div className="sub-text">Updated</div>
                </div>
                <div className="card" style={{ padding: 12 }}>
                  <div className="tabular" style={{ fontSize: 22, fontWeight: 800, color: 'var(--amber)' }}>
                    {result.skippedDuplicates}
                  </div>
                  <div className="sub-text">Duplicates Skipped</div>
                </div>
                <div className="card" style={{ padding: 12 }}>
                  <div className="tabular" style={{ fontSize: 22, fontWeight: 800, color: 'var(--indigo)' }}>
                    {result.createdCompanies}
                  </div>
                  <div className="sub-text">Companies Created</div>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="modal-footer">
          {step === 'upload' && (
            <>
              <button type="button" className="btn btn-secondary" onClick={resetAndClose}>
                Cancel
              </button>
              <button
                id="btn-csv-preview"
                type="button"
                className="btn btn-primary"
                disabled={loading || !csvText.trim()}
                onClick={() => runPreview(csvText)}
              >
                {loading ? 'Analyzing CSV...' : 'Next: Map Columns & Check Duplicates'}
              </button>
            </>
          )}

          {step === 'map' && (
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setStep('upload')}>
                Back
              </button>
              <button
                id="btn-csv-commit"
                type="button"
                className="btn btn-primary"
                disabled={loading || !mapping.email}
                onClick={handleCommit}
              >
                {loading ? 'Importing...' : `Import ${preview?.totalRows ?? 0} Rows`}
              </button>
            </>
          )}

          {step === 'done' && (
            <button
              id="btn-csv-done"
              type="button"
              className="btn btn-primary"
              onClick={resetAndClose}
            >
              Done
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

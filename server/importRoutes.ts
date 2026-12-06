import express from 'express'
import type { DatabaseSync } from 'node:sqlite'
import type {
  CsvDuplicateMode,
  CsvImportMapping,
  CsvImportPreview,
  CsvImportResult,
  LifecycleStage,
} from '../shared/types.ts'
import { type AuthedRequest, logAudit } from './security.ts'

const MAX_IMPORT_ROWS = 5000

const VALID_LIFECYCLES = new Set<LifecycleStage>([
  'subscriber',
  'lead',
  'mql',
  'sql',
  'opportunity',
  'customer',
  'evangelist',
])

const FREE_DOMAINS = new Set([
  'gmail.com',
  'yahoo.com',
  'outlook.com',
  'hotmail.com',
  'icloud.com',
  'protonmail.com',
  'aol.com',
  'live.com',
])

/**
 * RFC-4180 compliant CSV parser with UTF-8 BOM stripping, quoted fields,
 * escaped double quotes, and CRLF/LF support.
 */
export function parseCsvText(rawText: string): {
  headers: string[]
  rows: Array<Record<string, string>>
} {
  const cleaned = rawText.replace(/^\uFEFF/, '')
  const matrix: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i]
    const next = cleaned[i + 1]

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"'
        i++
      } else if (ch === '"') {
        inQuotes = false
      } else {
        field += ch
      }
      continue
    }

    if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      row.push(field.trim())
      field = ''
    } else if (ch === '\r' && next === '\n') {
      row.push(field.trim())
      if (row.some((cell) => cell !== '')) matrix.push(row)
      row = []
      field = ''
      i++
    } else if (ch === '\n' || ch === '\r') {
      row.push(field.trim())
      if (row.some((cell) => cell !== '')) matrix.push(row)
      row = []
      field = ''
    } else {
      field += ch
    }
  }

  row.push(field.trim())
  if (row.some((cell) => cell !== '')) matrix.push(row)

  if (matrix.length === 0) {
    return { headers: [], rows: [] }
  }

  const headers = matrix[0].map((h, idx) => h || `Column ${idx + 1}`)
  const rows: Array<Record<string, string>> = []
  for (let r = 1; r < matrix.length && rows.length < MAX_IMPORT_ROWS; r++) {
    const record: Record<string, string> = {}
    for (let c = 0; c < headers.length; c++) {
      record[headers[c]] = matrix[r][c] ?? ''
    }
    rows.push(record)
  }

  return { headers, rows }
}

function suggestMapping(headers: string[]): CsvImportMapping {
  const pick = (patterns: RegExp[]): string | undefined => {
    for (const pattern of patterns) {
      const found = headers.find((h) => pattern.test(h.trim().toLowerCase()))
      if (found) return found
    }
    return undefined
  }

  return {
    email:
      pick([/^e-?mail$/, /work\s*e-?mail/, /email\s*address/, /e-?mail/]) ?? '',
    first_name: pick([/^first\s*name$/, /^first_name$/, /^fname$/, /^given\s*name$/]),
    last_name: pick([/^last\s*name$/, /^last_name$/, /^lname$/, /^surname$/, /^family\s*name$/]),
    full_name: pick([/^full\s*name$/, /^name$/, /^contact\s*name$/, /^lead\s*name$/]),
    phone: pick([/^phone$/, /mobile/, /telephone/, /phone\s*number/]),
    job_title: pick([/^job\s*title$/, /^title$/, /^role$/, /^position$/]),
    company: pick([/^company$/, /^company\s*name$/, /^organization$/, /^account$/]),
    domain: pick([/^domain$/, /^website$/, /^company\s*domain$/, /^url$/]),
    industry: pick([/^industry$/, /^sector$/]),
    lifecycle_stage: pick([/^lifecycle/, /^stage$/]),
    lead_status: pick([/^lead\s*status$/, /^status$/]),
    source: pick([/^source$/, /lead\s*source/, /channel/]),
  }
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
}

function cleanDomain(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .split('/')[0]
}

function splitFullName(full: string, fallbackEmail: string): { first: string; last: string } {
  const trimmed = full.trim()
  if (trimmed) {
    const parts = trimmed.split(/\s+/)
    return { first: parts[0], last: parts.slice(1).join(' ') || 'Contact' }
  }
  const local = fallbackEmail.split('@')[0] || 'Lead'
  const parts = local.split(/[._-]+/).filter(Boolean)
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
  return { first: cap(parts[0] || 'New'), last: cap(parts[1] || 'Lead') }
}

function normalizeLifecycle(raw: string, fallback: LifecycleStage): LifecycleStage {
  const lower = raw.trim().toLowerCase()
  if (VALID_LIFECYCLES.has(lower as LifecycleStage)) {
    return lower as LifecycleStage
  }
  if (lower.includes('marketing')) return 'mql'
  if (lower.includes('sales')) return 'sql'
  if (lower.includes('opp')) return 'opportunity'
  if (lower.includes('cust') || lower.includes('client')) return 'customer'
  return fallback
}

export function createImportRouter(db: DatabaseSync): express.Router {
  const router = express.Router()

  router.post('/contacts/import/preview', (req, res) => {
    const csvText = String(req.body?.csvText ?? '')
    if (!csvText.trim()) {
      res.status(400).json({ error: 'CSV content is empty' })
      return
    }

    const { headers, rows } = parseCsvText(csvText)
    if (headers.length === 0) {
      res.status(400).json({ error: 'Could not detect any CSV header columns' })
      return
    }

    const suggestedMapping: CsvImportMapping =
      req.body?.mapping && typeof req.body.mapping === 'object'
        ? (req.body.mapping as CsvImportMapping)
        : suggestMapping(headers)

    const existingEmails = new Set<string>()
    const existingRows = db.prepare('SELECT LOWER(email) as email FROM contacts').all() as Array<{
      email: string
    }>
    for (const r of existingRows) existingEmails.add(r.email)

    const seenInFile = new Set<string>()
    let validRows = 0
    let duplicateEmails = 0
    let invalidRows = 0

    for (const row of rows) {
      const emailCol = suggestedMapping.email
      const email = emailCol ? (row[emailCol] ?? '').trim().toLowerCase() : ''
      if (!email || !isValidEmail(email)) {
        invalidRows++
        continue
      }
      if (existingEmails.has(email) || seenInFile.has(email)) {
        duplicateEmails++
      } else {
        validRows++
      }
      seenInFile.add(email)
    }

    const preview: CsvImportPreview = {
      headers,
      suggestedMapping,
      totalRows: rows.length,
      validRows,
      duplicateEmails,
      invalidRows,
      sampleRows: rows.slice(0, 6),
    }

    res.json(preview)
  })

  router.post('/contacts/import/commit', (req: AuthedRequest, res) => {
    const csvText = String(req.body?.csvText ?? '')
    const mapping = req.body?.mapping as CsvImportMapping | undefined
    const duplicateMode: CsvDuplicateMode =
      req.body?.duplicateMode === 'update' ? 'update' : 'skip'
    const defaultLifecycle = normalizeLifecycle(
      String(req.body?.defaultLifecycle ?? 'lead'),
      'lead'
    )
    const defaultSource = String(req.body?.defaultSource ?? 'CSV Import').trim() || 'CSV Import'
    const ownerId = Number(req.body?.ownerId ?? req.auth?.user?.id ?? 1) || 1

    if (!csvText.trim() || !mapping?.email) {
      res.status(400).json({ error: 'CSV text and Email column mapping are required' })
      return
    }

    const { rows } = parseCsvText(csvText)
    const now = new Date().toISOString()

    // Prepare statements for fast transactional bulk import
    const findContactByEmail = db.prepare('SELECT * FROM contacts WHERE LOWER(email) = ?')
    const findCompanyByName = db.prepare('SELECT id FROM companies WHERE LOWER(name) = LOWER(?)')
    const findCompanyByDomain = db.prepare('SELECT id FROM companies WHERE LOWER(domain) = LOWER(?)')
    const insertCompany = db.prepare(`
      INSERT INTO companies (name, domain, industry, lifecycle_stage, owner_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `)
    const insertContact = db.prepare(`
      INSERT INTO contacts
        (first_name, last_name, email, phone, job_title, lifecycle_stage, lead_status, source, company_id, owner_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    const updateContact = db.prepare(`
      UPDATE contacts SET
        first_name = COALESCE(NULLIF(?, ''), first_name),
        last_name = COALESCE(NULLIF(?, ''), last_name),
        phone = COALESCE(NULLIF(?, ''), phone),
        job_title = COALESCE(NULLIF(?, ''), job_title),
        company_id = COALESCE(?, company_id),
        updated_at = ?
      WHERE id = ?
    `)
    const insertActivity = db.prepare(`
      INSERT INTO activities (type, subject, body, contact_id, company_id, owner_id, created_at)
      VALUES ('note', 'Imported via CSV', ?, ?, ?, ?, ?)
    `)

    let createdContacts = 0
    let updatedContacts = 0
    let skippedDuplicates = 0
    let createdCompanies = 0
    let invalidRows = 0
    const errors: Array<{ row: number; reason: string }> = []

    db.exec('BEGIN')
    try {
      for (let idx = 0; idx < rows.length; idx++) {
        const row = rows[idx]
        const rowNum = idx + 2
        const email = (row[mapping.email] ?? '').trim().toLowerCase()
        if (!email || !isValidEmail(email)) {
          invalidRows++
          if (errors.length < 15) {
            errors.push({ row: rowNum, reason: email ? `Invalid email "${email}"` : 'Missing email' })
          }
          continue
        }

        const rawFirst = mapping.first_name ? (row[mapping.first_name] ?? '').trim() : ''
        const rawLast = mapping.last_name ? (row[mapping.last_name] ?? '').trim() : ''
        const rawFull = mapping.full_name ? (row[mapping.full_name] ?? '').trim() : ''
        const fallbackNames = splitFullName(rawFull, email)
        const firstName = rawFirst || fallbackNames.first
        const lastName = rawLast || fallbackNames.last

        const phone = mapping.phone ? (row[mapping.phone] ?? '').trim() : ''
        const jobTitle = mapping.job_title ? (row[mapping.job_title] ?? '').trim() : ''
        const companyName = mapping.company ? (row[mapping.company] ?? '').trim() : ''
        const rawDomain = mapping.domain ? cleanDomain(row[mapping.domain] ?? '') : ''
        const emailDomain = email.split('@')[1] || ''
        const businessDomain = rawDomain || (!FREE_DOMAINS.has(emailDomain) ? emailDomain : '')
        const industry = (mapping.industry ? (row[mapping.industry] ?? '').trim() : '') || 'Technology'
        const lifecycle = normalizeLifecycle(
          mapping.lifecycle_stage ? row[mapping.lifecycle_stage] ?? '' : '',
          defaultLifecycle
        )
        const leadStatus =
          (mapping.lead_status ? (row[mapping.lead_status] ?? '').trim().toLowerCase().replace(/\s+/g, '_') : '') ||
          'new'
        const source = (mapping.source ? (row[mapping.source] ?? '').trim() : '') || defaultSource

        // Deduplicate or create Company
        let companyId: number | null = null
        if (companyName) {
          const byName = findCompanyByName.get(companyName) as { id: number } | undefined
          if (byName) {
            companyId = byName.id
          } else if (businessDomain) {
            const byDom = findCompanyByDomain.get(businessDomain) as { id: number } | undefined
            if (byDom) {
              companyId = byDom.id
            }
          }
          if (!companyId) {
            const coRes = insertCompany.run(
              companyName,
              businessDomain,
              industry,
              lifecycle,
              ownerId,
              now,
              now
            )
            companyId = Number(coRes.lastInsertRowid)
            createdCompanies++
          }
        } else if (businessDomain) {
          const byDom = findCompanyByDomain.get(businessDomain) as { id: number } | undefined
          if (byDom) companyId = byDom.id
        }

        const existing = findContactByEmail.get(email) as { id: number } | undefined
        if (existing) {
          if (duplicateMode === 'update') {
            updateContact.run(
              rawFirst,
              rawLast,
              phone,
              jobTitle,
              companyId,
              now,
              existing.id
            )
            updatedContacts++
          } else {
            skippedDuplicates++
          }
          continue
        }

        const ctRes = insertContact.run(
          firstName,
          lastName,
          email,
          phone,
          jobTitle,
          lifecycle,
          leadStatus,
          source,
          companyId,
          ownerId,
          now,
          now
        )
        const contactId = Number(ctRes.lastInsertRowid)
        insertActivity.run(
          `Imported from CSV (${source})${companyName ? ` · ${companyName}` : ''}.`,
          contactId,
          companyId,
          ownerId,
          now
        )
        createdContacts++
      }

      db.exec('COMMIT')
    } catch (err) {
      db.exec('ROLLBACK')
      res.status(500).json({ error: err instanceof Error ? err.message : 'CSV import failed' })
      return
    }

    logAudit(db, {
      actorId: req.auth?.user?.id ?? ownerId,
      actorName: req.auth?.user?.name ?? 'Admin',
      action: 'contacts.csv_imported',
      resourceType: 'contact',
      details: `Imported ${createdContacts} new, ${updatedContacts} updated, ${skippedDuplicates} skipped duplicates, ${createdCompanies} new companies`,
      ipAddress: req.ip || '',
    })

    const result: CsvImportResult = {
      createdContacts,
      updatedContacts,
      skippedDuplicates,
      createdCompanies,
      invalidRows,
      errors,
    }
    res.status(201).json(result)
  })

  return router
}

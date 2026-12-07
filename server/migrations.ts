import type { DatabaseSync } from 'node:sqlite'

export interface Migration {
  version: string
  name: string
  up: (db: DatabaseSync) => void
  down: (db: DatabaseSync) => void
}

function getColumnNames(db: DatabaseSync, table: string): Set<string> {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>
  return new Set(rows.map((r) => r.name))
}

const CONTACTS_INTAKE_COLUMNS: Array<{ name: string; definition: string }> = [
  { name: 'client_type', definition: 'TEXT DEFAULT NULL' },
  { name: 'books_behind', definition: 'TEXT DEFAULT NULL' },
  { name: 'current_software', definition: 'TEXT DEFAULT NULL' },
  { name: 'primary_service', definition: 'TEXT DEFAULT NULL' },
  { name: 'help_message', definition: 'TEXT DEFAULT NULL' },
  { name: 'consent', definition: 'INTEGER NOT NULL DEFAULT 0' },
  { name: 'consent_at', definition: 'TEXT DEFAULT NULL' },
]

export const MIGRATIONS: Migration[] = [
  {
    version: '001_lead_source_tracking',
    name: 'Add website form intake fields on contacts and separate contact_attributions table',
    up: (db) => {
      const existingCols = getColumnNames(db, 'contacts')
      for (const col of CONTACTS_INTAKE_COLUMNS) {
        if (!existingCols.has(col.name)) {
          db.exec(`ALTER TABLE contacts ADD COLUMN ${col.name} ${col.definition};`)
        }
      }

      db.exec(`
        CREATE TABLE IF NOT EXISTS contact_attributions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          contact_id INTEGER NOT NULL UNIQUE REFERENCES contacts(id) ON DELETE CASCADE,
          form_source TEXT NOT NULL CHECK (form_source IN ('landing_page', 'contact_page')),
          lead_type TEXT NOT NULL CHECK (lead_type IN ('paid', 'organic')),
          traffic_source TEXT NOT NULL CHECK (traffic_source IN ('google', 'meta', 'direct/other')),
          utm_source TEXT DEFAULT NULL,
          utm_medium TEXT DEFAULT NULL,
          utm_campaign TEXT DEFAULT NULL,
          utm_content TEXT DEFAULT NULL,
          utm_term TEXT DEFAULT NULL,
          gclid TEXT DEFAULT NULL,
          fbclid TEXT DEFAULT NULL,
          landing_url TEXT DEFAULT NULL,
          referrer TEXT DEFAULT NULL,
          first_touched_at TEXT DEFAULT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE INDEX IF NOT EXISTS idx_contact_attributions_contact ON contact_attributions(contact_id);
        CREATE INDEX IF NOT EXISTS idx_contact_attributions_lead_type ON contact_attributions(lead_type);
        CREATE INDEX IF NOT EXISTS idx_contact_attributions_traffic_source ON contact_attributions(traffic_source);
        CREATE INDEX IF NOT EXISTS idx_contact_attributions_form_source ON contact_attributions(form_source);
      `)
    },
    down: (db) => {
      db.exec(`
        DROP INDEX IF EXISTS idx_contact_attributions_form_source;
        DROP INDEX IF EXISTS idx_contact_attributions_traffic_source;
        DROP INDEX IF EXISTS idx_contact_attributions_lead_type;
        DROP INDEX IF EXISTS idx_contact_attributions_contact;
        DROP TABLE IF EXISTS contact_attributions;
      `)

      const existingCols = getColumnNames(db, 'contacts')
      for (const col of CONTACTS_INTAKE_COLUMNS) {
        if (existingCols.has(col.name)) {
          db.exec(`ALTER TABLE contacts DROP COLUMN ${col.name};`)
        }
      }
    },
  },
]

function ensureMigrationsTable(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `)
}

export function getAppliedMigrations(db: DatabaseSync): string[] {
  ensureMigrationsTable(db)
  const rows = db
    .prepare('SELECT version FROM schema_migrations ORDER BY version ASC')
    .all() as Array<{ version: string }>
  return rows.map((r) => r.version)
}

export function runMigrations(db: DatabaseSync): string[] {
  ensureMigrationsTable(db)
  const applied = new Set(getAppliedMigrations(db))
  const newlyApplied: string[] = []

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) {
      continue
    }
    db.exec('BEGIN IMMEDIATE;')
    try {
      migration.up(db)
      db.prepare(
        `INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)`
      ).run(migration.version, migration.name, new Date().toISOString())
      db.exec('COMMIT;')
      newlyApplied.push(migration.version)
    } catch (err) {
      try {
        db.exec('ROLLBACK;')
      } catch {
        // ignore rollback failure
      }
      throw err
    }
  }

  return newlyApplied
}

export function rollbackMigration(db: DatabaseSync, version: string): boolean {
  ensureMigrationsTable(db)
  const applied = new Set(getAppliedMigrations(db))
  if (!applied.has(version)) return false

  const migration = MIGRATIONS.find((m) => m.version === version)
  if (!migration) {
    throw new Error(`Unknown migration version: ${version}`)
  }

  db.exec('BEGIN IMMEDIATE;')
  try {
    migration.down(db)
    db.prepare('DELETE FROM schema_migrations WHERE version = ?').run(version)
    db.exec('COMMIT;')
    return true
  } catch (err) {
    try {
      db.exec('ROLLBACK;')
    } catch {
      // ignore rollback failure
    }
    throw err
  }
}

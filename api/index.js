// server/index.ts
import cors from "cors";
import express7 from "express";
import fs2 from "node:fs";
import path2 from "node:path";
import { fileURLToPath } from "node:url";

// server/db.ts
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

// server/migrations.ts
function getColumnNames(db, table) {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all();
  return new Set(rows.map((r) => r.name));
}
var CONTACTS_INTAKE_COLUMNS = [
  { name: "client_type", definition: "TEXT DEFAULT NULL" },
  { name: "books_behind", definition: "TEXT DEFAULT NULL" },
  { name: "current_software", definition: "TEXT DEFAULT NULL" },
  { name: "primary_service", definition: "TEXT DEFAULT NULL" },
  { name: "help_message", definition: "TEXT DEFAULT NULL" },
  { name: "consent", definition: "INTEGER NOT NULL DEFAULT 0" },
  { name: "consent_at", definition: "TEXT DEFAULT NULL" }
];
var MIGRATIONS = [
  {
    version: "001_lead_source_tracking",
    name: "Add website form intake fields on contacts and separate contact_attributions table",
    up: (db) => {
      const existingCols = getColumnNames(db, "contacts");
      for (const col of CONTACTS_INTAKE_COLUMNS) {
        if (!existingCols.has(col.name)) {
          db.exec(`ALTER TABLE contacts ADD COLUMN ${col.name} ${col.definition};`);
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
      `);
    },
    down: (db) => {
      db.exec(`
        DROP INDEX IF EXISTS idx_contact_attributions_form_source;
        DROP INDEX IF EXISTS idx_contact_attributions_traffic_source;
        DROP INDEX IF EXISTS idx_contact_attributions_lead_type;
        DROP INDEX IF EXISTS idx_contact_attributions_contact;
        DROP TABLE IF EXISTS contact_attributions;
      `);
      const existingCols = getColumnNames(db, "contacts");
      for (const col of CONTACTS_INTAKE_COLUMNS) {
        if (existingCols.has(col.name)) {
          db.exec(`ALTER TABLE contacts DROP COLUMN ${col.name};`);
        }
      }
    }
  }
];
function ensureMigrationsTable(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
}
function getAppliedMigrations(db) {
  ensureMigrationsTable(db);
  const rows = db.prepare("SELECT version FROM schema_migrations ORDER BY version ASC").all();
  return rows.map((r) => r.version);
}
function runMigrations(db) {
  ensureMigrationsTable(db);
  const applied = new Set(getAppliedMigrations(db));
  const newlyApplied = [];
  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) {
      continue;
    }
    db.exec("BEGIN IMMEDIATE;");
    try {
      migration.up(db);
      db.prepare(
        `INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)`
      ).run(migration.version, migration.name, (/* @__PURE__ */ new Date()).toISOString());
      db.exec("COMMIT;");
      newlyApplied.push(migration.version);
    } catch (err) {
      try {
        db.exec("ROLLBACK;");
      } catch {
      }
      throw err;
    }
  }
  return newlyApplied;
}

// server/db.ts
function createDatabase(dbPath) {
  const defaultPath = process.env.VERCEL ? path.join("/tmp", "pulsecrm.sqlite") : path.resolve(process.cwd(), "data", "crm.sqlite");
  const resolvedPath = dbPath ?? process.env.CRM_DB_PATH ?? defaultPath;
  if (resolvedPath !== ":memory:") {
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
  }
  const db = new DatabaseSync(resolvedPath);
  db.exec("PRAGMA foreign_keys = ON;");
  if (resolvedPath !== ":memory:") {
    try {
      db.exec("PRAGMA journal_mode = WAL;");
    } catch {
    }
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS owners (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      role TEXT NOT NULL,
      avatar_color TEXT NOT NULL DEFAULT '#ff5c35',
      password_hash TEXT NOT NULL DEFAULT '',
      rbac_role TEXT NOT NULL DEFAULT 'rep'
    );

    CREATE TABLE IF NOT EXISTS workspace_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      token_hash TEXT NOT NULL UNIQUE,
      owner_id INTEGER NOT NULL REFERENCES owners(id) ON DELETE CASCADE,
      user_agent TEXT NOT NULL DEFAULT '',
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS api_keys (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      key_prefix TEXT NOT NULL,
      key_hash TEXT NOT NULL UNIQUE,
      scopes TEXT NOT NULL DEFAULT 'read:crm,write:crm',
      owner_id INTEGER REFERENCES owners(id) ON DELETE SET NULL,
      last_used_at TEXT,
      revoked_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_id INTEGER REFERENCES owners(id) ON DELETE SET NULL,
      actor_name TEXT NOT NULL DEFAULT 'System',
      action TEXT NOT NULL,
      resource_type TEXT NOT NULL DEFAULT '',
      resource_id TEXT NOT NULL DEFAULT '',
      details TEXT NOT NULL DEFAULT '',
      ip_address TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS integrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      description TEXT NOT NULL,
      auth_type TEXT NOT NULL DEFAULT 'oauth2',
      status TEXT NOT NULL DEFAULT 'disconnected',
      config_json TEXT NOT NULL DEFAULT '{}',
      sync_count INTEGER NOT NULL DEFAULT 0,
      last_synced_at TEXT,
      connected_at TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS webhooks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      target_url TEXT NOT NULL,
      events TEXT NOT NULL DEFAULT '*',
      signing_secret TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      delivery_count INTEGER NOT NULL DEFAULT 0,
      last_status INTEGER,
      last_triggered_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS webhook_deliveries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      webhook_id INTEGER NOT NULL REFERENCES webhooks(id) ON DELETE CASCADE,
      event_name TEXT NOT NULL,
      payload_summary TEXT NOT NULL DEFAULT '',
      signature TEXT NOT NULL DEFAULT '',
      status_code INTEGER NOT NULL DEFAULT 200,
      success INTEGER NOT NULL DEFAULT 1,
      response_note TEXT NOT NULL DEFAULT '',
      delivered_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS pipeline_stages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      key TEXT NOT NULL UNIQUE,
      label TEXT NOT NULL,
      probability INTEGER NOT NULL DEFAULT 50,
      sort_order INTEGER NOT NULL DEFAULT 0,
      color TEXT NOT NULL DEFAULT '#0091ae'
    );

    CREATE TABLE IF NOT EXISTS companies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      domain TEXT NOT NULL DEFAULT '',
      industry TEXT NOT NULL DEFAULT 'Technology',
      employees INTEGER NOT NULL DEFAULT 0,
      annual_revenue REAL NOT NULL DEFAULT 0,
      city TEXT NOT NULL DEFAULT '',
      country TEXT NOT NULL DEFAULT 'United States',
      lifecycle_stage TEXT NOT NULL DEFAULT 'lead',
      owner_id INTEGER REFERENCES owners(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS contacts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      first_name TEXT NOT NULL,
      last_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      phone TEXT NOT NULL DEFAULT '',
      job_title TEXT NOT NULL DEFAULT '',
      lifecycle_stage TEXT NOT NULL DEFAULT 'lead',
      lead_status TEXT NOT NULL DEFAULT 'new',
      source TEXT NOT NULL DEFAULT 'Organic Search',
      company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
      owner_id INTEGER REFERENCES owners(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS deals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      amount REAL NOT NULL DEFAULT 0,
      stage TEXT NOT NULL DEFAULT 'appointment_scheduled',
      priority TEXT NOT NULL DEFAULT 'medium',
      close_date TEXT NOT NULL,
      company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
      contact_id INTEGER REFERENCES contacts(id) ON DELETE SET NULL,
      owner_id INTEGER REFERENCES owners(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tickets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      subject TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'new',
      priority TEXT NOT NULL DEFAULT 'medium',
      category TEXT NOT NULL DEFAULT 'General Inquiry',
      company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
      contact_id INTEGER REFERENCES contacts(id) ON DELETE SET NULL,
      owner_id INTEGER REFERENCES owners(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'todo',
      priority TEXT NOT NULL DEFAULT 'medium',
      due_date TEXT NOT NULL,
      completed INTEGER NOT NULL DEFAULT 0,
      contact_id INTEGER REFERENCES contacts(id) ON DELETE SET NULL,
      company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
      deal_id INTEGER REFERENCES deals(id) ON DELETE SET NULL,
      owner_id INTEGER REFERENCES owners(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS activities (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL DEFAULT 'note',
      subject TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      contact_id INTEGER REFERENCES contacts(id) ON DELETE CASCADE,
      company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
      deal_id INTEGER REFERENCES deals(id) ON DELETE CASCADE,
      ticket_id INTEGER REFERENCES tickets(id) ON DELETE CASCADE,
      owner_id INTEGER REFERENCES owners(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS campaigns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      subject TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      segment TEXT NOT NULL DEFAULT 'all',
      status TEXT NOT NULL DEFAULT 'draft',
      sent_count INTEGER NOT NULL DEFAULT 0,
      open_count INTEGER NOT NULL DEFAULT 0,
      click_count INTEGER NOT NULL DEFAULT 0,
      reply_count INTEGER NOT NULL DEFAULT 0,
      sent_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS workflows (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      trigger_type TEXT NOT NULL,
      trigger_value TEXT NOT NULL,
      action_type TEXT NOT NULL,
      action_config TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      run_count INTEGER NOT NULL DEFAULT 0,
      last_run_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS workflow_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      workflow_id INTEGER NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
      affected_count INTEGER NOT NULL DEFAULT 0,
      summary TEXT NOT NULL DEFAULT '',
      executed_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS meetings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      event_type TEXT NOT NULL DEFAULT 'Discovery Call (30m)',
      status TEXT NOT NULL DEFAULT 'scheduled',
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      timezone TEXT NOT NULL DEFAULT 'America/Los_Angeles',
      meeting_url TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'calendly',
      external_id TEXT NOT NULL DEFAULT '',
      invitee_name TEXT NOT NULL DEFAULT '',
      invitee_email TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      contact_id INTEGER REFERENCES contacts(id) ON DELETE SET NULL,
      company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
      deal_id INTEGER REFERENCES deals(id) ON DELETE SET NULL,
      owner_id INTEGER REFERENCES owners(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS emails (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      direction TEXT NOT NULL DEFAULT 'inbound',
      folder TEXT NOT NULL DEFAULT 'inbox',
      status TEXT NOT NULL DEFAULT 'received',
      from_email TEXT NOT NULL,
      from_name TEXT NOT NULL DEFAULT '',
      to_email TEXT NOT NULL,
      to_name TEXT NOT NULL DEFAULT '',
      subject TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      snippet TEXT NOT NULL DEFAULT '',
      thread_id TEXT NOT NULL DEFAULT '',
      provider TEXT NOT NULL DEFAULT 'gmail',
      external_id TEXT NOT NULL DEFAULT '',
      is_read INTEGER NOT NULL DEFAULT 0,
      contact_id INTEGER REFERENCES contacts(id) ON DELETE SET NULL,
      company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
      deal_id INTEGER REFERENCES deals(id) ON DELETE SET NULL,
      owner_id INTEGER REFERENCES owners(id) ON DELETE SET NULL,
      sent_at TEXT NOT NULL DEFAULT (datetime('now')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS lead_forms (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      headline TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      submit_label TEXT NOT NULL DEFAULT 'Book My Demo',
      redirect_calendly_url TEXT NOT NULL DEFAULT '',
      target_lifecycle TEXT NOT NULL DEFAULT 'mql',
      create_deal INTEGER NOT NULL DEFAULT 1,
      fields_json TEXT NOT NULL DEFAULT '[]',
      submission_count INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sequences (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      target_persona TEXT NOT NULL DEFAULT 'B2B Decision Makers',
      steps_json TEXT NOT NULL DEFAULT '[]',
      is_active INTEGER NOT NULL DEFAULT 1,
      enrolled_count INTEGER NOT NULL DEFAULT 0,
      replied_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sequence_enrollments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sequence_id INTEGER NOT NULL REFERENCES sequences(id) ON DELETE CASCADE,
      contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
      current_step INTEGER NOT NULL DEFAULT 1,
      total_steps INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'active',
      last_executed_at TEXT,
      enrolled_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(sequence_id, contact_id)
    );

    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      sku TEXT NOT NULL UNIQUE,
      category TEXT NOT NULL DEFAULT 'Software Subscription',
      unit_price REAL NOT NULL DEFAULT 0,
      billing_cycle TEXT NOT NULL DEFAULT 'annual',
      description TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS quotes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      quote_number TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft',
      contact_id INTEGER REFERENCES contacts(id) ON DELETE SET NULL,
      company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
      deal_id INTEGER REFERENCES deals(id) ON DELETE SET NULL,
      items_json TEXT NOT NULL DEFAULT '[]',
      discount_pct REAL NOT NULL DEFAULT 0,
      subtotal REAL NOT NULL DEFAULT 0,
      total REAL NOT NULL DEFAULT 0,
      valid_until TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      owner_id INTEGER REFERENCES owners(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_contacts_company ON contacts(company_id);
    CREATE INDEX IF NOT EXISTS idx_contacts_lifecycle ON contacts(lifecycle_stage);
    CREATE INDEX IF NOT EXISTS idx_deals_stage ON deals(stage);
    CREATE INDEX IF NOT EXISTS idx_deals_company ON deals(company_id);
    CREATE INDEX IF NOT EXISTS idx_tickets_status ON tickets(status);
    CREATE INDEX IF NOT EXISTS idx_tasks_due ON tasks(due_date);
    CREATE INDEX IF NOT EXISTS idx_activities_created ON activities(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_sessions_token ON sessions(token_hash);
    CREATE INDEX IF NOT EXISTS idx_api_keys_hash ON api_keys(key_hash);
    CREATE INDEX IF NOT EXISTS idx_meetings_start ON meetings(start_time ASC);
    CREATE INDEX IF NOT EXISTS idx_meetings_contact ON meetings(contact_id);
    CREATE INDEX IF NOT EXISTS idx_emails_sent ON emails(sent_at DESC);
    CREATE INDEX IF NOT EXISTS idx_emails_contact ON emails(contact_id);
    CREATE INDEX IF NOT EXISTS idx_quotes_deal ON quotes(deal_id);
    CREATE INDEX IF NOT EXISTS idx_seq_enroll_contact ON sequence_enrollments(contact_id);
  `);
  const ownerCols = db.prepare("PRAGMA table_info(owners)").all();
  const colNames = new Set(ownerCols.map((c) => c.name));
  if (!colNames.has("password_hash")) {
    db.exec(`ALTER TABLE owners ADD COLUMN password_hash TEXT NOT NULL DEFAULT ''`);
  }
  if (!colNames.has("rbac_role")) {
    db.exec(`ALTER TABLE owners ADD COLUMN rbac_role TEXT NOT NULL DEFAULT 'rep'`);
  }
  runMigrations(db);
  return db;
}

// server/growthRoutes.ts
import express2 from "express";

// server/integrationsRoutes.ts
import crypto2 from "node:crypto";
import express from "express";

// server/security.ts
import crypto from "node:crypto";
var SESSION_COOKIE_NAME = "pulsecrm_session";
var SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1e3;
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${derived}`;
}
function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.startsWith("scrypt$")) return false;
  const parts = storedHash.split("$");
  if (parts.length !== 3) return false;
  const [, salt, expectedHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, "hex");
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}
function sha256Hex(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}
function generateSessionToken() {
  return crypto.randomBytes(32).toString("hex");
}
function generateApiKey() {
  const random = crypto.randomBytes(24).toString("base64url");
  const plaintext = `pk_live_${random}`;
  const prefix = plaintext.slice(0, 14);
  const hash = sha256Hex(plaintext);
  return { plaintext, prefix, hash };
}
function generateWebhookSecret() {
  return `whsec_${crypto.randomBytes(20).toString("hex")}`;
}
function signWebhookPayload(secret, payloadString) {
  return `sha256=${crypto.createHmac("sha256", secret).update(payloadString).digest("hex")}`;
}
function parseCookies(cookieHeader) {
  const result = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) result[key] = decodeURIComponent(val);
  }
  return result;
}
function setSessionCookie(res, token) {
  const maxAgeSeconds = Math.floor(SESSION_TTL_MS / 1e3);
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader(
    "Set-Cookie",
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`
  );
}
function clearSessionCookie(res) {
  res.setHeader(
    "Set-Cookie",
    `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
  );
}
function maskSecretValue(val) {
  if (!val) return "";
  if (val.length <= 8) return "\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022";
  return `${val.slice(0, 4)}\u2022\u2022\u2022\u2022${val.slice(-4)}`;
}
var SECRET_FIELD_PATTERN = /(secret|token|key|password|webhook_url)/i;
function maskConfigSecrets(config) {
  const masked = {};
  for (const [k, v] of Object.entries(config)) {
    masked[k] = SECRET_FIELD_PATTERN.test(k) ? maskSecretValue(String(v ?? "")) : String(v ?? "");
  }
  return masked;
}
function isSafeExternalUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
    const host = parsed.hostname.toLowerCase();
    if (host === "localhost" || host === "::1" || host.startsWith("127.") || host.startsWith("10.") || host.startsWith("169.254.") || host.startsWith("192.168.") || /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}
function securityHeadersMiddleware(_req, res, next) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  next();
}
function createRateLimiter(options) {
  const hits = /* @__PURE__ */ new Map();
  return (req, res, next) => {
    const now = Date.now();
    const key = req.ip || req.socket.remoteAddress || "unknown";
    const cutoff = now - options.windowMs;
    const recent = (hits.get(key) ?? []).filter((t) => t > cutoff);
    if (recent.length >= options.max) {
      res.status(429).json({
        error: "Too many requests. Please wait a moment and try again."
      });
      return;
    }
    recent.push(now);
    hits.set(key, recent);
    next();
  };
}
function getWorkspaceSetting(db, key, fallback = "") {
  const row = db.prepare("SELECT value FROM workspace_settings WHERE key = ?").get(key);
  return row ? row.value : fallback;
}
function setWorkspaceSetting(db, key, value) {
  db.prepare(
    `INSERT INTO workspace_settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(key, value);
}
function logAudit(db, entry) {
  db.prepare(
    `INSERT INTO audit_logs (actor_id, actor_name, action, resource_type, resource_id, details, ip_address, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    entry.actorId ?? null,
    entry.actorName ?? "System",
    entry.action,
    entry.resourceType ?? "",
    String(entry.resourceId ?? ""),
    entry.details ?? "",
    entry.ipAddress ?? "",
    (/* @__PURE__ */ new Date()).toISOString()
  );
}
function resolveAuthMiddleware(db) {
  return (req, _res, next) => {
    const authHeader = req.headers.authorization;
    const bearer = authHeader && authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;
    const headerApiKey = typeof req.headers["x-api-key"] === "string" ? req.headers["x-api-key"].trim() : null;
    const rawApiKey = bearer || headerApiKey;
    if (rawApiKey && rawApiKey.startsWith("pk_live_")) {
      const hash = sha256Hex(rawApiKey);
      const keyRow = db.prepare(
        `SELECT ak.*, o.id as u_id, o.name as u_name, o.email as u_email, o.role as u_role, o.rbac_role as u_rbac, o.avatar_color as u_color
           FROM api_keys ak
           LEFT JOIN owners o ON o.id = ak.owner_id
           WHERE ak.key_hash = ? AND ak.revoked_at IS NULL`
      ).get(hash);
      if (keyRow) {
        db.prepare("UPDATE api_keys SET last_used_at = ? WHERE id = ?").run(
          (/* @__PURE__ */ new Date()).toISOString(),
          keyRow.id
        );
        req.auth = {
          user: keyRow.u_id ? {
            id: keyRow.u_id,
            name: keyRow.u_name ?? "API Key",
            email: keyRow.u_email ?? "",
            role: keyRow.u_role ?? "API Integration",
            rbac_role: keyRow.u_rbac ?? "admin",
            avatar_color: keyRow.u_color ?? "#0091ae"
          } : null,
          via: "api_key",
          scopes: keyRow.scopes.split(",").map((s) => s.trim()).filter(Boolean)
        };
        next();
        return;
      }
    }
    const cookies = parseCookies(req.headers.cookie);
    const sessionToken = cookies[SESSION_COOKIE_NAME];
    if (sessionToken) {
      const tokenHash = sha256Hex(sessionToken);
      const row = db.prepare(
        `SELECT s.expires_at, o.id, o.name, o.email, o.role, o.rbac_role, o.avatar_color
           FROM sessions s
           JOIN owners o ON o.id = s.owner_id
           WHERE s.token_hash = ?`
      ).get(tokenHash);
      if (row && new Date(row.expires_at).getTime() > Date.now()) {
        req.auth = {
          user: {
            id: row.id,
            name: row.name,
            email: row.email,
            role: row.role,
            rbac_role: row.rbac_role ?? "rep",
            avatar_color: row.avatar_color
          },
          via: "session",
          scopes: ["read:crm", "write:crm", "webhooks:manage"]
        };
        next();
        return;
      }
    }
    req.auth = { user: null, via: "anonymous", scopes: [] };
    next();
  };
}
function enforceAuthIfEnabled(db) {
  return (req, res, next) => {
    const publicPaths = [
      "/health",
      "/auth/login",
      "/auth/register",
      "/auth/logout",
      "/auth/me",
      "/auth/demo-login",
      "/webhooks/inbound/lead",
      "/webhooks/calendly",
      "/webhooks/mail/inbound",
      "/webhooks/meta",
      "/intake/website-form"
    ];
    if (publicPaths.some((p) => req.path === p) || req.path.startsWith("/forms/public/")) {
      next();
      return;
    }
    const envEnforced = process.env.CRM_ENFORCE_AUTH === "true";
    const dbEnforced = getWorkspaceSetting(db, "enforce_auth", "0") === "1";
    if (!envEnforced && !dbEnforced) {
      next();
      return;
    }
    if (req.auth?.via === "session" || req.auth?.via === "api_key") {
      next();
      return;
    }
    res.status(401).json({
      error: "Authentication required. Sign in or provide a valid Bearer API key."
    });
  };
}
function createSessionForOwner(db, ownerId, userAgent = "") {
  const token = generateSessionToken();
  const tokenHash = sha256Hex(token);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  db.prepare(
    `INSERT INTO sessions (token_hash, owner_id, user_agent, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(tokenHash, ownerId, userAgent.slice(0, 200), expiresAt, (/* @__PURE__ */ new Date()).toISOString());
  return { token, expiresAt };
}

// server/integrationsRoutes.ts
function hydrateIntegration(row) {
  let parsed = {};
  try {
    parsed = JSON.parse(row.config_json || "{}");
  } catch {
    parsed = {};
  }
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    category: row.category,
    description: row.description,
    auth_type: row.auth_type,
    status: row.status,
    config: maskConfigSecrets(parsed),
    sync_count: row.sync_count,
    last_synced_at: row.last_synced_at,
    connected_at: row.connected_at,
    updated_at: row.updated_at
  };
}
function dispatchOutboundWebhooks(db, eventName, payload, summary) {
  const hooks = db.prepare("SELECT * FROM webhooks WHERE is_active = 1").all();
  let matchedCount = 0;
  const now = (/* @__PURE__ */ new Date()).toISOString();
  for (const hook of hooks) {
    const subscribed = hook.events.split(",").map((e) => e.trim()).filter(Boolean);
    if (!subscribed.includes("*") && !subscribed.includes(eventName)) {
      continue;
    }
    matchedCount++;
    const body = JSON.stringify({
      event: eventName,
      timestamp: now,
      workspace: "PulseCRM",
      data: payload
    });
    const signature = signWebhookPayload(hook.signing_secret, body);
    const delRes = db.prepare(
      `INSERT INTO webhook_deliveries
          (webhook_id, event_name, payload_summary, signature, status_code, success, response_note, delivered_at)
         VALUES (?, ?, ?, ?, 200, 1, ?, ?)`
    ).run(
      hook.id,
      eventName,
      summary,
      signature.slice(0, 26) + "\u2026",
      "Signed HMAC-SHA256 event queued",
      now
    );
    const deliveryId = Number(delRes.lastInsertRowid);
    db.prepare(
      `UPDATE webhooks
       SET delivery_count = delivery_count + 1, last_status = 200, last_triggered_at = ?
       WHERE id = ?`
    ).run(now, hook.id);
    const isPlaceholderHost = hook.target_url.includes("example.com") || hook.target_url.includes("pulsecrm-demo");
    if (!isPlaceholderHost && isSafeExternalUrl(hook.target_url)) {
      void fetch(hook.target_url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-PulseCRM-Event": eventName,
          "X-PulseCRM-Signature": signature
        },
        body,
        signal: AbortSignal.timeout(5e3)
      }).then((resp) => {
        try {
          db.prepare(
            `UPDATE webhook_deliveries SET status_code = ?, success = ?, response_note = ? WHERE id = ?`
          ).run(
            resp.status,
            resp.ok ? 1 : 0,
            resp.ok ? `Delivered (HTTP ${resp.status})` : `Remote returned HTTP ${resp.status}`,
            deliveryId
          );
          db.prepare(`UPDATE webhooks SET last_status = ? WHERE id = ?`).run(resp.status, hook.id);
        } catch {
        }
      }).catch((err) => {
        try {
          const msg = err instanceof Error ? err.message : "Network error";
          db.prepare(
            `UPDATE webhook_deliveries SET status_code = 0, success = 0, response_note = ? WHERE id = ?`
          ).run(`Delivery failed: ${msg.slice(0, 140)}`, deliveryId);
          db.prepare(`UPDATE webhooks SET last_status = 0 WHERE id = ?`).run(hook.id);
        } catch {
        }
      });
    }
  }
  return matchedCount;
}
function createSecurityAndIntegrationsRouter(db) {
  const router = express.Router();
  const authLimiter = createRateLimiter({ windowMs: 6e4, max: 30 });
  router.get("/auth/me", (req, res) => {
    const activeSessions = db.prepare("SELECT COUNT(*) as c FROM sessions WHERE expires_at > ?").get((/* @__PURE__ */ new Date()).toISOString()).c;
    const activeApiKeys = db.prepare("SELECT COUNT(*) as c FROM api_keys WHERE revoked_at IS NULL").get().c;
    const enforceAuth = process.env.CRM_ENFORCE_AUTH === "true" || getWorkspaceSetting(db, "enforce_auth", "0") === "1";
    const inboundWebhookToken = getWorkspaceSetting(db, "inbound_webhook_token", "");
    const metaVerifyToken = getWorkspaceSetting(db, "meta_verify_token", "");
    const payload = {
      authenticated: Boolean(req.auth?.user),
      user: req.auth?.user ?? null,
      enforceAuth,
      activeSessions,
      activeApiKeys,
      inboundWebhookToken,
      metaVerifyToken
    };
    res.json(payload);
  });
  router.post("/auth/register", authLimiter, (req, res) => {
    const { name, email, password, role = "Account Executive", rbac_role = "rep" } = req.body ?? {};
    if (!name?.trim() || !email?.trim() || !password || String(password).length < 8) {
      res.status(400).json({
        error: "Name, valid email, and password (at least 8 characters) are required"
      });
      return;
    }
    const normalizedEmail = String(email).trim().toLowerCase();
    const colors = ["#ff5c35", "#0091ae", "#00a47c", "#d97706", "#4f46e5"];
    const color = colors[Math.floor(Math.random() * colors.length)];
    const validRbac = ["admin", "manager", "rep", "viewer"].includes(rbac_role) ? rbac_role : "rep";
    try {
      const result = db.prepare(
        `INSERT INTO owners (name, email, role, avatar_color, password_hash, rbac_role)
           VALUES (?, ?, ?, ?, ?, ?)`
      ).run(
        String(name).trim(),
        normalizedEmail,
        String(role).trim(),
        color,
        hashPassword(String(password)),
        validRbac
      );
      const ownerId = Number(result.lastInsertRowid);
      const { token } = createSessionForOwner(db, ownerId, String(req.headers["user-agent"] ?? ""));
      setSessionCookie(res, token);
      const user = db.prepare("SELECT id, name, email, role, rbac_role, avatar_color FROM owners WHERE id = ?").get(ownerId);
      logAudit(db, {
        actorId: user.id,
        actorName: user.name,
        action: "auth.register",
        resourceType: "owner",
        resourceId: user.id,
        details: `Registered account ${user.email} (${validRbac})`,
        ipAddress: req.ip || ""
      });
      res.status(201).json({ user, authenticated: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Registration failed";
      if (msg.includes("UNIQUE")) {
        res.status(409).json({ error: "An account with this email already exists" });
        return;
      }
      res.status(400).json({ error: msg });
    }
  });
  router.post("/auth/login", authLimiter, (req, res) => {
    const { email, password } = req.body ?? {};
    if (!email?.trim() || !password) {
      res.status(400).json({ error: "Email and password are required" });
      return;
    }
    const normalizedEmail = String(email).trim().toLowerCase();
    const row = db.prepare("SELECT * FROM owners WHERE email = ?").get(normalizedEmail);
    if (!row || !verifyPassword(String(password), row.password_hash)) {
      logAudit(db, {
        actorName: normalizedEmail,
        action: "auth.login_failed",
        resourceType: "session",
        details: "Invalid email or password attempt",
        ipAddress: req.ip || ""
      });
      res.status(401).json({ error: "Invalid email or password" });
      return;
    }
    const { token } = createSessionForOwner(db, row.id, String(req.headers["user-agent"] ?? ""));
    setSessionCookie(res, token);
    const user = {
      id: row.id,
      name: row.name,
      email: row.email,
      role: row.role,
      rbac_role: row.rbac_role ?? "rep",
      avatar_color: row.avatar_color
    };
    logAudit(db, {
      actorId: user.id,
      actorName: user.name,
      action: "auth.login",
      resourceType: "session",
      resourceId: user.id,
      details: `Signed in via password (${user.rbac_role})`,
      ipAddress: req.ip || ""
    });
    res.json({ user, authenticated: true });
  });
  router.post("/auth/demo-login", authLimiter, (req, res) => {
    if (process.env.CRM_ENFORCE_AUTH === "true") {
      res.status(403).json({ error: "Demo quick-login is disabled in hardened production mode" });
      return;
    }
    const ownerId = Number(req.body?.ownerId ?? 1);
    const user = db.prepare("SELECT id, name, email, role, rbac_role, avatar_color FROM owners WHERE id = ?").get(ownerId);
    if (!user) {
      res.status(404).json({ error: "Workspace owner not found" });
      return;
    }
    const { token } = createSessionForOwner(db, user.id, String(req.headers["user-agent"] ?? ""));
    setSessionCookie(res, token);
    logAudit(db, {
      actorId: user.id,
      actorName: user.name,
      action: "auth.demo_login",
      resourceType: "session",
      resourceId: user.id,
      details: `Signed into demo workspace as ${user.name}`,
      ipAddress: req.ip || ""
    });
    res.json({ user, authenticated: true });
  });
  router.post("/auth/logout", (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[SESSION_COOKIE_NAME];
    if (token) {
      db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(sha256Hex(token));
    }
    clearSessionCookie(res);
    if (req.auth?.user) {
      logAudit(db, {
        actorId: req.auth.user.id,
        actorName: req.auth.user.name,
        action: "auth.logout",
        resourceType: "session",
        details: "User signed out and session revoked",
        ipAddress: req.ip || ""
      });
    }
    res.json({ authenticated: false });
  });
  router.patch("/security/settings", (req, res) => {
    const { enforceAuth, rotateInboundToken } = req.body ?? {};
    const actor = req.auth?.user;
    if (typeof enforceAuth === "boolean") {
      if (enforceAuth && !actor) {
        res.status(400).json({
          error: "Sign in first before enabling strict API authentication enforcement"
        });
        return;
      }
      setWorkspaceSetting(db, "enforce_auth", enforceAuth ? "1" : "0");
      logAudit(db, {
        actorId: actor?.id ?? 1,
        actorName: actor?.name ?? "Admin",
        action: "security.enforce_auth_changed",
        resourceType: "workspace",
        details: `Strict API auth enforcement ${enforceAuth ? "enabled" : "disabled"}`,
        ipAddress: req.ip || ""
      });
    }
    if (rotateInboundToken) {
      const nextToken = `inb_${crypto2.randomBytes(16).toString("hex")}`;
      setWorkspaceSetting(db, "inbound_webhook_token", nextToken);
      logAudit(db, {
        actorId: actor?.id ?? 1,
        actorName: actor?.name ?? "Admin",
        action: "security.inbound_token_rotated",
        resourceType: "webhook",
        details: "Rotated inbound lead capture webhook token",
        ipAddress: req.ip || ""
      });
    }
    res.json({
      enforceAuth: process.env.CRM_ENFORCE_AUTH === "true" || getWorkspaceSetting(db, "enforce_auth", "0") === "1",
      inboundWebhookToken: getWorkspaceSetting(db, "inbound_webhook_token", "")
    });
  });
  router.get("/security/api-keys", (_req, res) => {
    const rows = db.prepare(
      `SELECT ak.id, ak.name, ak.key_prefix, ak.scopes, ak.owner_id, ak.last_used_at, ak.revoked_at, ak.created_at,
                o.name as owner_name
         FROM api_keys ak
         LEFT JOIN owners o ON o.id = ak.owner_id
         ORDER BY ak.created_at DESC`
    ).all();
    res.json(rows);
  });
  router.post("/security/api-keys", (req, res) => {
    const { name, scopes = "read:crm,write:crm" } = req.body ?? {};
    if (!name?.trim()) {
      res.status(400).json({ error: "API key name is required" });
      return;
    }
    const { plaintext, prefix, hash } = generateApiKey();
    const ownerId = req.auth?.user?.id ?? 1;
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const result = db.prepare(
      `INSERT INTO api_keys (name, key_prefix, key_hash, scopes, owner_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
    ).run(String(name).trim(), prefix, hash, String(scopes).trim(), ownerId, now);
    const id = Number(result.lastInsertRowid);
    const record = db.prepare(
      `SELECT ak.id, ak.name, ak.key_prefix, ak.scopes, ak.owner_id, ak.last_used_at, ak.revoked_at, ak.created_at,
                o.name as owner_name
         FROM api_keys ak
         LEFT JOIN owners o ON o.id = ak.owner_id
         WHERE ak.id = ?`
    ).get(id);
    logAudit(db, {
      actorId: ownerId,
      actorName: req.auth?.user?.name ?? "Admin",
      action: "api_key.created",
      resourceType: "api_key",
      resourceId: id,
      details: `Created API key "${record.name}" (${prefix}...) with scopes: ${record.scopes}`,
      ipAddress: req.ip || ""
    });
    res.status(201).json({ key: record, plaintext });
  });
  router.delete("/security/api-keys/:id", (req, res) => {
    const id = Number(req.params.id);
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const info = db.prepare("UPDATE api_keys SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL").run(now, id);
    if (info.changes === 0) {
      res.status(404).json({ error: "Active API key not found" });
      return;
    }
    logAudit(db, {
      actorId: req.auth?.user?.id ?? 1,
      actorName: req.auth?.user?.name ?? "Admin",
      action: "api_key.revoked",
      resourceType: "api_key",
      resourceId: id,
      details: `Revoked API key #${id}`,
      ipAddress: req.ip || ""
    });
    res.json({ revoked: true, id });
  });
  router.get("/security/audit-logs", (req, res) => {
    const limit = Math.min(100, Number(req.query.limit ?? 40) || 40);
    const rows = db.prepare("SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT ?").all(limit);
    res.json(rows);
  });
  router.get("/integrations", (req, res) => {
    const category = String(req.query.category ?? "").trim();
    const search = String(req.query.search ?? "").trim();
    const clauses = [];
    const params = [];
    if (category && category !== "all") {
      clauses.push("category = ?");
      params.push(category);
    }
    if (search) {
      clauses.push("(name LIKE ? OR description LIKE ?)");
      const like = `%${search}%`;
      params.push(like, like);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = db.prepare(`SELECT * FROM integrations ${where} ORDER BY status ASC, name ASC`).all(...params);
    res.json(rows.map(hydrateIntegration));
  });
  function parseStoredConfig(configJson) {
    try {
      const parsed = JSON.parse(configJson || "{}");
      const clean = {};
      for (const [k, v] of Object.entries(parsed)) {
        clean[k] = String(v ?? "");
      }
      return clean;
    } catch {
      return {};
    }
  }
  function upsertMetaLeadRecord(lead) {
    const email = String(lead.email ?? "").trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return null;
    const now = (/* @__PURE__ */ new Date()).toISOString();
    let firstName = String(lead.firstName ?? "").trim();
    let lastName = String(lead.lastName ?? "").trim();
    if (!firstName && lead.fullName) {
      const parts = String(lead.fullName).trim().split(/\s+/);
      firstName = parts[0] ?? "";
      lastName = parts.slice(1).join(" ");
    }
    if (!firstName) {
      firstName = email.split("@")[0] || "Meta";
    }
    const phone = String(lead.phone ?? "").trim();
    const businessName = String(lead.businessName ?? "").trim();
    const booksBehind = lead.booksBehind && /^yes$/i.test(lead.booksBehind.trim()) ? "Yes" : lead.booksBehind && /^no$/i.test(lead.booksBehind.trim()) ? "No" : null;
    let companyId = null;
    if (businessName) {
      const existingCo = db.prepare("SELECT id FROM companies WHERE LOWER(name) = LOWER(?)").get(businessName);
      if (existingCo) {
        companyId = existingCo.id;
      } else {
        const domain = email.split("@")[1] || "";
        const coRes = db.prepare(
          `INSERT INTO companies (name, domain, industry, lifecycle_stage, owner_id, created_at, updated_at)
             VALUES (?, ?, 'Accounting & Finance', 'lead', 1, ?, ?)`
        ).run(businessName, domain, now, now);
        companyId = Number(coRes.lastInsertRowid);
      }
    }
    const existingContact = db.prepare("SELECT id FROM contacts WHERE LOWER(email) = ?").get(email);
    let contactId = 0;
    let created = false;
    if (existingContact) {
      contactId = existingContact.id;
      db.prepare(
        `UPDATE contacts
         SET phone = COALESCE(NULLIF(?, ''), phone),
             company_id = COALESCE(?, company_id),
             books_behind = COALESCE(?, books_behind),
             client_type = COALESCE(?, client_type),
             current_software = COALESCE(?, current_software),
             primary_service = COALESCE(?, primary_service),
             help_message = COALESCE(?, help_message),
             consent = 1,
             consent_at = COALESCE(consent_at, ?),
             updated_at = ?
         WHERE id = ?`
      ).run(
        phone,
        companyId,
        booksBehind,
        lead.clientType || null,
        lead.currentSoftware || null,
        lead.primaryService || null,
        lead.helpMessage || null,
        now,
        now,
        contactId
      );
    } else {
      const ctRes = db.prepare(
        `INSERT INTO contacts
            (first_name, last_name, email, phone, job_title, lifecycle_stage, lead_status, source,
             company_id, owner_id, client_type, books_behind, current_software, primary_service,
             help_message, consent, consent_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, '', 'lead', 'new', 'Meta Lead Ads', ?, 1, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
      ).run(
        firstName,
        lastName,
        email,
        phone,
        companyId,
        lead.clientType || null,
        booksBehind,
        lead.currentSoftware || null,
        lead.primaryService || null,
        lead.helpMessage || null,
        now,
        now,
        now
      );
      contactId = Number(ctRes.lastInsertRowid);
      created = true;
    }
    const existingAttr = db.prepare("SELECT id FROM contact_attributions WHERE contact_id = ?").get(contactId);
    if (!existingAttr) {
      db.prepare(
        `INSERT INTO contact_attributions
          (contact_id, form_source, lead_type, traffic_source, utm_source, utm_medium, utm_campaign,
           utm_content, utm_term, gclid, fbclid, landing_url, referrer, first_touched_at, created_at, updated_at)
         VALUES (?, 'landing_page', 'paid', 'meta', 'meta', 'paid_social', ?, ?, NULL, NULL, ?, ?, 'https://www.facebook.com/', ?, ?, ?)`
      ).run(
        contactId,
        lead.campaignName?.trim() || lead.formName?.trim() || "meta_lead_ads",
        lead.adName?.trim() || null,
        lead.fbclid?.trim() || lead.leadgenId?.trim() || null,
        "https://outsourceaccountants.com/bookkeeping-offer/",
        now,
        now,
        now
      );
    }
    db.prepare(
      `INSERT INTO activities (type, subject, body, contact_id, company_id, owner_id, created_at)
       VALUES ('note', 'Meta Lead Ad Captured', ?, ?, ?, 1, ?)`
    ).run(
      `Captured via Meta Lead Ads${lead.campaignName ? ` (${lead.campaignName})` : ""}: ${firstName} ${lastName} (${email}).`,
      contactId,
      companyId,
      now
    );
    if (created) {
      dispatchOutboundWebhooks(
        db,
        "contact.created",
        { id: contactId, email, lead_type: "paid", traffic_source: "meta", form_source: "landing_page" },
        `Meta Lead Ad captured: ${firstName} ${lastName} (${email})`
      );
    }
    return { contactId, created };
  }
  function extractMetaFieldData(fieldData) {
    const map = {};
    if (!Array.isArray(fieldData)) return map;
    for (const item of fieldData) {
      const key = String(item.name ?? "").trim().toLowerCase();
      const val = Array.isArray(item.values) ? String(item.values[0] ?? "").trim() : "";
      if (key && val) map[key] = val;
    }
    return map;
  }
  router.post("/integrations/:slug/connect", (req, res) => {
    const slug = String(req.params.slug);
    const existing = db.prepare("SELECT * FROM integrations WHERE slug = ?").get(slug);
    if (!existing) {
      res.status(404).json({ error: "Integration not found" });
      return;
    }
    const incomingConfig = req.body && typeof req.body.config === "object" && req.body.config !== null ? req.body.config : {};
    const prevConfig = parseStoredConfig(existing.config_json);
    const mergedConfig = { ...prevConfig };
    for (const [key, rawVal] of Object.entries(incomingConfig)) {
      const val = String(rawVal ?? "").trim();
      if (val.includes("\u2022\u2022\u2022\u2022") && prevConfig[key]) {
        continue;
      }
      if (val) {
        mergedConfig[key] = val;
      } else {
        delete mergedConfig[key];
      }
    }
    if (Object.keys(mergedConfig).length === 0) {
      res.status(400).json({
        error: `Please provide valid credentials or configuration for ${existing.name} before connecting.`
      });
      return;
    }
    if (mergedConfig.webhook_url && !isSafeExternalUrl(mergedConfig.webhook_url)) {
      res.status(400).json({
        error: "Webhook URL must be a valid public http(s) URL (private/loopback hosts blocked for SSRF safety)"
      });
      return;
    }
    if (slug === "meta_lead_ads") {
      if (!mergedConfig.access_token && !mergedConfig.verify_token && !mergedConfig.page_id) {
        res.status(400).json({
          error: "Meta Lead Ads requires a Page Access Token, Page ID, or Webhook Verify Token."
        });
        return;
      }
      if (mergedConfig.verify_token) {
        setWorkspaceSetting(db, "meta_verify_token", mergedConfig.verify_token);
      }
    }
    if (slug === "whatsapp" && (!mergedConfig.access_token || !mergedConfig.phone_number_id)) {
      res.status(400).json({
        error: "WhatsApp Business Cloud requires both Access Token and Phone Number ID."
      });
      return;
    }
    if (slug === "slack" && !mergedConfig.webhook_url) {
      res.status(400).json({
        error: "Slack requires a valid Incoming Webhook URL (https://hooks.slack.com/...)."
      });
      return;
    }
    if (slug === "microsoft_teams" && !mergedConfig.webhook_url) {
      res.status(400).json({
        error: "Microsoft Teams requires a valid Incoming Webhook URL."
      });
      return;
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    db.prepare(
      `UPDATE integrations
       SET status = 'connected', config_json = ?, connected_at = COALESCE(connected_at, ?), last_synced_at = ?, updated_at = ?
       WHERE slug = ?`
    ).run(JSON.stringify(mergedConfig), now, now, now, slug);
    logAudit(db, {
      actorId: req.auth?.user?.id ?? 1,
      actorName: req.auth?.user?.name ?? "Admin",
      action: "integration.connected",
      resourceType: "integration",
      resourceId: slug,
      details: `Connected ${existing.name}`,
      ipAddress: req.ip || ""
    });
    const updated = db.prepare("SELECT * FROM integrations WHERE slug = ?").get(slug);
    res.json(hydrateIntegration(updated));
  });
  router.post("/integrations/:slug/sync", async (req, res) => {
    const slug = String(req.params.slug);
    const existing = db.prepare("SELECT * FROM integrations WHERE slug = ?").get(slug);
    if (!existing) {
      res.status(404).json({ error: "Integration not found" });
      return;
    }
    if (existing.status !== "connected") {
      res.status(400).json({ error: `Connect ${existing.name} before syncing` });
      return;
    }
    const cfg = parseStoredConfig(existing.config_json);
    const now = (/* @__PURE__ */ new Date()).toISOString();
    let syncMessage = `${existing.name} credentials verified`;
    try {
      if (slug === "meta_lead_ads") {
        const token = cfg.access_token || "";
        if (!token) {
          res.status(400).json({
            error: "Meta Page Access Token is required to pull leads via Graph API. You can still receive real-time leads via /api/webhooks/meta."
          });
          return;
        }
        if (cfg.form_id) {
          const url = `https://graph.facebook.com/v21.0/${encodeURIComponent(cfg.form_id)}/leads?fields=id,created_time,field_data,ad_name,campaign_name,form_id&limit=50&access_token=${encodeURIComponent(token)}`;
          const metaRes = await fetch(url, { signal: AbortSignal.timeout(1e4) });
          const metaBody = await metaRes.json();
          if (!metaRes.ok) {
            res.status(502).json({
              error: `Meta Graph API error (${metaRes.status}): ${metaBody.error?.message || "Unable to fetch leads for this Form ID"}`
            });
            return;
          }
          let imported = 0;
          for (const item of metaBody.data ?? []) {
            const fields = extractMetaFieldData(item.field_data);
            const saved = upsertMetaLeadRecord({
              email: fields.email || fields.work_email,
              firstName: fields.first_name,
              lastName: fields.last_name,
              fullName: fields.full_name,
              phone: fields.phone_number || fields.phone,
              businessName: fields.company_name || fields.business_name,
              booksBehind: fields.books_behind || fields.are_your_books_currently_behind,
              campaignName: item.campaign_name,
              adName: item.ad_name,
              leadgenId: item.id
            });
            if (saved) imported++;
          }
          syncMessage = `Meta Lead Ads synced ${imported} lead(s) from Form ${cfg.form_id}`;
        } else {
          const target = encodeURIComponent(cfg.page_id || "me");
          const url = `https://graph.facebook.com/v21.0/${target}?fields=id,name&access_token=${encodeURIComponent(token)}`;
          const metaRes = await fetch(url, { signal: AbortSignal.timeout(1e4) });
          const metaBody = await metaRes.json();
          if (!metaRes.ok) {
            res.status(502).json({
              error: `Meta Graph API error (${metaRes.status}): ${metaBody.error?.message || "Invalid Page Access Token"}`
            });
            return;
          }
          syncMessage = `Verified Meta Page "${metaBody.name || metaBody.id}". Add a Lead Form ID to pull historical leads or connect /api/webhooks/meta for real-time leads.`;
        }
      } else if (slug === "whatsapp") {
        const url = `https://graph.facebook.com/v21.0/${encodeURIComponent(cfg.phone_number_id || "")}?fields=display_phone_number,verified_name&access_token=${encodeURIComponent(cfg.access_token || "")}`;
        const waRes = await fetch(url, { signal: AbortSignal.timeout(1e4) });
        const waBody = await waRes.json();
        if (!waRes.ok) {
          res.status(502).json({
            error: `WhatsApp Cloud API error (${waRes.status}): ${waBody.error?.message || "Invalid token or Phone Number ID"}`
          });
          return;
        }
        syncMessage = `Verified WhatsApp Cloud number ${waBody.display_phone_number || cfg.phone_number_id} (${waBody.verified_name || "Connected"})`;
      } else if (slug === "slack" || slug === "microsoft_teams") {
        const hookUrl = cfg.webhook_url || "";
        if (!hookUrl || !isSafeExternalUrl(hookUrl)) {
          res.status(400).json({ error: `${existing.name} requires a valid public Incoming Webhook URL.` });
          return;
        }
        const pingPayload = slug === "slack" ? { text: `PulseCRM connected to ${cfg.channel || "channel"} \u2014 live sync check passed.` } : { text: "PulseCRM connected to Microsoft Teams \u2014 live sync check passed." };
        const hookRes = await fetch(hookUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(pingPayload),
          signal: AbortSignal.timeout(8e3)
        });
        if (!hookRes.ok) {
          res.status(502).json({
            error: `${existing.name} webhook returned HTTP ${hookRes.status}`
          });
          return;
        }
        syncMessage = `Sent live test notification to ${existing.name} (HTTP ${hookRes.status})`;
      } else if (slug === "calendly") {
        const apiKey = cfg.api_key || "";
        if (!apiKey) {
          res.status(400).json({
            error: "Add your Calendly Personal Access Token to pull events, or point Calendly webhooks to /api/webhooks/calendly."
          });
          return;
        }
        const meRes = await fetch("https://api.calendly.com/users/me", {
          headers: { Authorization: `Bearer ${apiKey}` },
          signal: AbortSignal.timeout(1e4)
        });
        const meData = await meRes.json();
        if (!meRes.ok || !meData.resource?.uri) {
          res.status(502).json({
            error: `Calendly API error (${meRes.status}): ${meData.message || "Invalid Personal Access Token"}`
          });
          return;
        }
        const evRes = await fetch(
          `https://api.calendly.com/scheduled_events?user=${encodeURIComponent(meData.resource.uri)}&count=20`,
          {
            headers: { Authorization: `Bearer ${apiKey}` },
            signal: AbortSignal.timeout(1e4)
          }
        );
        const evData = await evRes.json();
        let syncedCount = 0;
        for (const ev of evData.collection ?? []) {
          const exists = db.prepare("SELECT id FROM meetings WHERE external_id = ?").get(ev.uri);
          if (!exists) {
            db.prepare(
              `INSERT INTO meetings
                (title, event_type, status, start_time, end_time, timezone, source, external_id, owner_id, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, 'UTC', 'calendly', ?, 1, ?, ?)`
            ).run(
              ev.name || "Calendly Meeting",
              ev.name || "Calendly Event",
              ev.status === "canceled" ? "canceled" : "scheduled",
              ev.start_time,
              ev.end_time,
              ev.uri,
              now,
              now
            );
            syncedCount++;
          }
        }
        syncMessage = `Verified Calendly (${meData.resource.name || "Account"}) and imported ${syncedCount} new scheduled meeting(s)`;
      } else if (slug === "stripe") {
        const apiKey = cfg.api_key || "";
        if (!apiKey) {
          res.status(400).json({ error: "Stripe Secret API Key (sk_...) is required to sync." });
          return;
        }
        const stRes = await fetch("https://api.stripe.com/v1/customers?limit=20", {
          headers: { Authorization: `Bearer ${apiKey}` },
          signal: AbortSignal.timeout(1e4)
        });
        const stBody = await stRes.json();
        if (!stRes.ok) {
          res.status(502).json({
            error: `Stripe API error (${stRes.status}): ${stBody.error?.message || "Invalid API key"}`
          });
          return;
        }
        let imported = 0;
        for (const cust of stBody.data ?? []) {
          const email = String(cust.email ?? "").trim().toLowerCase();
          if (!email) continue;
          const exists = db.prepare("SELECT id FROM contacts WHERE LOWER(email) = ?").get(email);
          if (!exists) {
            const parts = String(cust.name || email.split("@")[0]).trim().split(/\s+/);
            db.prepare(
              `INSERT INTO contacts
                (first_name, last_name, email, phone, job_title, lifecycle_stage, lead_status, source, owner_id, created_at, updated_at)
               VALUES (?, ?, ?, ?, '', 'customer', 'connected', 'Stripe Billing', 1, ?, ?)`
            ).run(parts[0] || "Customer", parts.slice(1).join(" "), email, cust.phone || "", now, now);
            imported++;
          }
        }
        syncMessage = `Verified Stripe API and synced ${imported} new customer contact(s)`;
      } else if (slug === "github") {
        const token = cfg.api_key || "";
        if (!token) {
          res.status(400).json({ error: "GitHub Personal Access Token is required to verify." });
          return;
        }
        const ghRes = await fetch("https://api.github.com/user", {
          headers: { Authorization: `Bearer ${token}`, "User-Agent": "PulseCRM" },
          signal: AbortSignal.timeout(8e3)
        });
        const ghBody = await ghRes.json();
        if (!ghRes.ok) {
          res.status(502).json({
            error: `GitHub API error (${ghRes.status}): ${ghBody.message || "Invalid token"}`
          });
          return;
        }
        syncMessage = `Verified GitHub connection as @${ghBody.login}`;
      } else if (cfg.webhook_url && isSafeExternalUrl(cfg.webhook_url)) {
        const pingBody = JSON.stringify({
          event: "integration.sync",
          integration: slug,
          timestamp: now
        });
        const hookRes = await fetch(cfg.webhook_url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: pingBody,
          signal: AbortSignal.timeout(8e3)
        });
        if (!hookRes.ok) {
          res.status(502).json({
            error: `${existing.name} webhook endpoint returned HTTP ${hookRes.status}`
          });
          return;
        }
        syncMessage = `${existing.name} webhook endpoint verified (HTTP ${hookRes.status})`;
      } else {
        syncMessage = `${existing.name} configuration verified and ready`;
      }
    } catch (err) {
      res.status(502).json({
        error: `${existing.name} live sync failed: ${err instanceof Error ? err.message : "Network error"}`
      });
      return;
    }
    db.prepare(
      `UPDATE integrations SET sync_count = sync_count + 1, last_synced_at = ?, updated_at = ? WHERE slug = ?`
    ).run(now, now, slug);
    db.prepare(
      `INSERT INTO activities (type, subject, body, owner_id, created_at)
       VALUES ('workflow', ?, ?, ?, ?)`
    ).run(`${existing.name} Sync Completed`, syncMessage, req.auth?.user?.id ?? 1, now);
    logAudit(db, {
      actorId: req.auth?.user?.id ?? 1,
      actorName: req.auth?.user?.name ?? "Admin",
      action: "integration.synced",
      resourceType: "integration",
      resourceId: slug,
      details: syncMessage,
      ipAddress: req.ip || ""
    });
    const updated = db.prepare("SELECT * FROM integrations WHERE slug = ?").get(slug);
    res.json({
      integration: hydrateIntegration(updated),
      message: syncMessage
    });
  });
  router.get("/webhooks/meta", (req, res) => {
    const mode = String(req.query["hub.mode"] ?? "");
    const token = String(req.query["hub.verify_token"] ?? "");
    const challenge = String(req.query["hub.challenge"] ?? "");
    const metaRow = db.prepare("SELECT config_json FROM integrations WHERE slug = ?").get("meta_lead_ads");
    const metaCfg = parseStoredConfig(metaRow?.config_json ?? "{}");
    const expectedToken = metaCfg.verify_token || getWorkspaceSetting(db, "meta_verify_token", "");
    if (mode === "subscribe" && expectedToken && token === expectedToken && challenge) {
      res.status(200).type("text/plain").send(challenge);
      return;
    }
    res.status(403).json({ error: "Meta webhook verification failed (invalid verify_token)" });
  });
  router.post("/webhooks/meta", authLimiter, async (req, res) => {
    const metaRow = db.prepare("SELECT config_json FROM integrations WHERE slug = ?").get("meta_lead_ads");
    const metaCfg = parseStoredConfig(metaRow?.config_json ?? "{}");
    const appSecret = metaCfg.app_secret || "";
    const hubSig = typeof req.headers["x-hub-signature-256"] === "string" ? req.headers["x-hub-signature-256"].trim() : "";
    if (appSecret && hubSig) {
      const expectedSig = `sha256=${crypto2.createHmac("sha256", appSecret).update(JSON.stringify(req.body ?? {})).digest("hex")}`;
      const a = Buffer.from(expectedSig);
      const b = Buffer.from(hubSig);
      if (a.length !== b.length || !crypto2.timingSafeEqual(a, b)) {
        res.status(401).json({ error: "Invalid X-Hub-Signature-256 signature" });
        return;
      }
    }
    const body = req.body ?? {};
    const capturedIds = [];
    let createdCount = 0;
    if (Array.isArray(body.entry)) {
      const token = metaCfg.access_token || "";
      for (const entry of body.entry) {
        for (const change of entry.changes ?? []) {
          const val = change.value ?? {};
          const leadgenId = String(val.leadgen_id ?? "").trim();
          if (leadgenId && token) {
            try {
              const graphUrl = `https://graph.facebook.com/v21.0/${encodeURIComponent(leadgenId)}?fields=id,created_time,field_data,ad_name,campaign_name,form_id&access_token=${encodeURIComponent(token)}`;
              const gRes = await fetch(graphUrl, { signal: AbortSignal.timeout(8e3) });
              if (gRes.ok) {
                const gData = await gRes.json();
                const fields = extractMetaFieldData(gData.field_data);
                const saved = upsertMetaLeadRecord({
                  email: fields.email || fields.work_email,
                  firstName: fields.first_name,
                  lastName: fields.last_name,
                  fullName: fields.full_name,
                  phone: fields.phone_number || fields.phone,
                  businessName: fields.company_name || fields.business_name,
                  booksBehind: fields.books_behind || fields.are_your_books_currently_behind,
                  campaignName: gData.campaign_name,
                  adName: gData.ad_name,
                  leadgenId: gData.id || leadgenId
                });
                if (saved) {
                  capturedIds.push(saved.contactId);
                  if (saved.created) createdCount++;
                }
              }
            } catch {
            }
          } else if (val.email) {
            const saved = upsertMetaLeadRecord({
              email: String(val.email),
              firstName: val.first_name ? String(val.first_name) : void 0,
              lastName: val.last_name ? String(val.last_name) : void 0,
              fullName: val.full_name ? String(val.full_name) : void 0,
              phone: val.phone_number ? String(val.phone_number) : val.phone ? String(val.phone) : void 0,
              businessName: val.company_name ? String(val.company_name) : void 0,
              booksBehind: val.books_behind ? String(val.books_behind) : void 0,
              campaignName: val.campaign_name ? String(val.campaign_name) : void 0,
              adName: val.ad_name ? String(val.ad_name) : void 0,
              leadgenId: leadgenId || void 0
            });
            if (saved) {
              capturedIds.push(saved.contactId);
              if (saved.created) createdCount++;
            }
          }
        }
      }
    } else {
      const fields = extractMetaFieldData(
        body.field_data
      );
      const saved = upsertMetaLeadRecord({
        email: fields.email || fields.work_email || (body.email ? String(body.email) : ""),
        firstName: fields.first_name || (body.first_name ? String(body.first_name) : ""),
        lastName: fields.last_name || (body.last_name ? String(body.last_name) : ""),
        fullName: fields.full_name || (body.full_name ? String(body.full_name) : ""),
        phone: fields.phone_number || fields.phone || (body.phone_number ? String(body.phone_number) : body.phone ? String(body.phone) : ""),
        businessName: fields.company_name || fields.business_name || (body.business_name ? String(body.business_name) : body.company ? String(body.company) : ""),
        booksBehind: fields.books_behind || (body.books_behind ? String(body.books_behind) : ""),
        campaignName: body.campaign_name ? String(body.campaign_name) : void 0,
        adName: body.ad_name ? String(body.ad_name) : void 0,
        fbclid: body.fbclid ? String(body.fbclid) : void 0,
        leadgenId: body.leadgen_id ? String(body.leadgen_id) : void 0
      });
      if (!saved) {
        res.status(400).json({ error: "A valid email is required in Meta lead payload" });
        return;
      }
      capturedIds.push(saved.contactId);
      if (saved.created) createdCount++;
    }
    if (capturedIds.length > 0) {
      const now = (/* @__PURE__ */ new Date()).toISOString();
      db.prepare(
        `UPDATE integrations SET sync_count = sync_count + ?, last_synced_at = ?, updated_at = ? WHERE slug = 'meta_lead_ads'`
      ).run(capturedIds.length, now, now);
      logAudit(db, {
        actorName: "Meta Lead Ads",
        action: "webhook.meta_lead",
        resourceType: "contact",
        resourceId: capturedIds.join(","),
        details: `Captured ${capturedIds.length} lead(s) via Meta Lead Ads webhook`,
        ipAddress: req.ip || ""
      });
    }
    res.status(createdCount > 0 ? 201 : 200).json({
      received: true,
      captured: capturedIds.length,
      created: createdCount,
      contactIds: capturedIds
    });
  });
  router.post("/integrations/:slug/disconnect", (req, res) => {
    const slug = String(req.params.slug);
    const existing = db.prepare("SELECT * FROM integrations WHERE slug = ?").get(slug);
    if (!existing) {
      res.status(404).json({ error: "Integration not found" });
      return;
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    db.prepare(
      `UPDATE integrations
       SET status = 'disconnected', config_json = '{}', connected_at = NULL, updated_at = ?
       WHERE slug = ?`
    ).run(now, slug);
    logAudit(db, {
      actorId: req.auth?.user?.id ?? 1,
      actorName: req.auth?.user?.name ?? "Admin",
      action: "integration.disconnected",
      resourceType: "integration",
      resourceId: slug,
      details: `Disconnected ${existing.name} and wiped stored credentials`,
      ipAddress: req.ip || ""
    });
    const updated = db.prepare("SELECT * FROM integrations WHERE slug = ?").get(slug);
    res.json(hydrateIntegration(updated));
  });
  router.get("/webhooks", (_req, res) => {
    const hooks = db.prepare("SELECT * FROM webhooks ORDER BY created_at DESC").all();
    const getDeliveries = db.prepare(
      "SELECT * FROM webhook_deliveries WHERE webhook_id = ? ORDER BY delivered_at DESC LIMIT 5"
    );
    const result = hooks.map((h) => ({
      id: h.id,
      name: h.name,
      target_url: h.target_url,
      events: h.events,
      signing_secret_preview: maskSecretValue(h.signing_secret),
      is_active: h.is_active,
      delivery_count: h.delivery_count,
      last_status: h.last_status,
      last_triggered_at: h.last_triggered_at,
      created_at: h.created_at,
      recent_deliveries: getDeliveries.all(h.id)
    }));
    res.json(result);
  });
  router.post("/webhooks", (req, res) => {
    const { name, target_url, events = "contact.created,deal.stage_changed" } = req.body ?? {};
    if (!name?.trim() || !target_url?.trim()) {
      res.status(400).json({ error: "Webhook name and target_url are required" });
      return;
    }
    if (!isSafeExternalUrl(String(target_url).trim())) {
      res.status(400).json({
        error: "target_url must be a public http(s) endpoint (localhost and private IP ranges are blocked)"
      });
      return;
    }
    const secret = generateWebhookSecret();
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const result = db.prepare(
      `INSERT INTO webhooks (name, target_url, events, signing_secret, is_active, created_at)
         VALUES (?, ?, ?, ?, 1, ?)`
    ).run(String(name).trim(), String(target_url).trim(), String(events).trim(), secret, now);
    const id = Number(result.lastInsertRowid);
    const row = db.prepare("SELECT * FROM webhooks WHERE id = ?").get(id);
    logAudit(db, {
      actorId: req.auth?.user?.id ?? 1,
      actorName: req.auth?.user?.name ?? "Admin",
      action: "webhook.created",
      resourceType: "webhook",
      resourceId: id,
      details: `Registered webhook "${row.name}" -> ${row.target_url}`,
      ipAddress: req.ip || ""
    });
    const webhook = {
      id: row.id,
      name: row.name,
      target_url: row.target_url,
      events: row.events,
      signing_secret_preview: maskSecretValue(row.signing_secret),
      is_active: row.is_active,
      delivery_count: row.delivery_count,
      last_status: row.last_status,
      last_triggered_at: row.last_triggered_at,
      created_at: row.created_at,
      recent_deliveries: []
    };
    res.status(201).json({ webhook, signing_secret: secret });
  });
  router.patch("/webhooks/:id", (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare("SELECT * FROM webhooks WHERE id = ?").get(id);
    if (!existing) {
      res.status(404).json({ error: "Webhook not found" });
      return;
    }
    const nextActive = req.body?.is_active !== void 0 ? req.body.is_active ? 1 : 0 : existing.is_active;
    db.prepare("UPDATE webhooks SET is_active = ? WHERE id = ?").run(nextActive, id);
    res.json({ id, is_active: nextActive });
  });
  router.post("/webhooks/:id/test", async (req, res) => {
    const id = Number(req.params.id);
    const hook = db.prepare("SELECT * FROM webhooks WHERE id = ?").get(id);
    if (!hook) {
      res.status(404).json({ error: "Webhook not found" });
      return;
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const payload = JSON.stringify({
      event: "webhook.test",
      timestamp: now,
      workspace: "PulseCRM",
      data: { message: "Signed HMAC-SHA256 connectivity check" }
    });
    const signature = signWebhookPayload(hook.signing_secret, payload);
    let statusCode = 200;
    let success = 1;
    let responseNote = "Test event signed & verified";
    const isPlaceholderHost = hook.target_url.includes("example.com") || hook.target_url.includes("pulsecrm-demo");
    if (!isPlaceholderHost && isSafeExternalUrl(hook.target_url)) {
      try {
        const resp = await fetch(hook.target_url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-PulseCRM-Event": "webhook.test",
            "X-PulseCRM-Signature": signature
          },
          body: payload,
          signal: AbortSignal.timeout(6e3)
        });
        statusCode = resp.status;
        success = resp.ok ? 1 : 0;
        responseNote = resp.ok ? `Delivered live (HTTP ${resp.status})` : `Endpoint returned HTTP ${resp.status}`;
      } catch (err) {
        statusCode = 0;
        success = 0;
        responseNote = `Delivery error: ${err instanceof Error ? err.message : "Network error"}`;
      }
    }
    const delRes = db.prepare(
      `INSERT INTO webhook_deliveries
          (webhook_id, event_name, payload_summary, signature, status_code, success, response_note, delivered_at)
         VALUES (?, 'webhook.test', 'Test ping with X-PulseCRM-Signature header', ?, ?, ?, ?, ?)`
    ).run(id, signature.slice(0, 26) + "\u2026", statusCode, success, responseNote, now);
    db.prepare(
      `UPDATE webhooks SET delivery_count = delivery_count + 1, last_status = ?, last_triggered_at = ? WHERE id = ?`
    ).run(statusCode, now, id);
    logAudit(db, {
      actorId: req.auth?.user?.id ?? 1,
      actorName: req.auth?.user?.name ?? "Admin",
      action: "webhook.tested",
      resourceType: "webhook",
      resourceId: id,
      details: `Sent HMAC-SHA256 test event to ${hook.name} (${responseNote})`,
      ipAddress: req.ip || ""
    });
    const delivery = db.prepare("SELECT * FROM webhook_deliveries WHERE id = ?").get(Number(delRes.lastInsertRowid));
    res.json({ delivery, signature });
  });
  router.delete("/webhooks/:id", (req, res) => {
    const id = Number(req.params.id);
    const info = db.prepare("DELETE FROM webhooks WHERE id = ?").run(id);
    if (info.changes === 0) {
      res.status(404).json({ error: "Webhook not found" });
      return;
    }
    logAudit(db, {
      actorId: req.auth?.user?.id ?? 1,
      actorName: req.auth?.user?.name ?? "Admin",
      action: "webhook.deleted",
      resourceType: "webhook",
      resourceId: id,
      details: `Deleted outbound webhook #${id}`,
      ipAddress: req.ip || ""
    });
    res.json({ deleted: true, id });
  });
  router.post("/webhooks/inbound/lead", authLimiter, (req, res) => {
    const expectedToken = getWorkspaceSetting(db, "inbound_webhook_token", "");
    const providedToken = typeof req.headers["x-webhook-token"] === "string" && req.headers["x-webhook-token"].trim() || String(req.query.token ?? "").trim();
    const isAuthed = req.auth?.via === "api_key" || req.auth?.via === "session" || Boolean(expectedToken) && Boolean(providedToken) && expectedToken.length === providedToken.length && crypto2.timingSafeEqual(Buffer.from(expectedToken), Buffer.from(providedToken));
    if (!isAuthed) {
      res.status(401).json({
        error: "Invalid or missing X-Webhook-Token or Bearer API key"
      });
      return;
    }
    const {
      first_name,
      last_name = "",
      email,
      phone = "",
      job_title = "",
      company = "",
      source = "Inbound Webhook",
      notes = ""
    } = req.body ?? {};
    if (!email?.trim() || !first_name?.trim()) {
      res.status(400).json({ error: "first_name and email are required" });
      return;
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const normalizedEmail = String(email).trim().toLowerCase();
    let companyId = null;
    if (String(company).trim()) {
      const existingCo = db.prepare("SELECT id FROM companies WHERE LOWER(name) = LOWER(?)").get(String(company).trim());
      if (existingCo) {
        companyId = existingCo.id;
      } else {
        const domain = normalizedEmail.includes("@") ? normalizedEmail.split("@")[1] : "";
        const coRes = db.prepare(
          `INSERT INTO companies (name, domain, industry, lifecycle_stage, owner_id, created_at, updated_at)
             VALUES (?, ?, 'Technology', 'lead', 1, ?, ?)`
        ).run(String(company).trim(), domain, now, now);
        companyId = Number(coRes.lastInsertRowid);
      }
    }
    const existingContact = db.prepare("SELECT id FROM contacts WHERE email = ?").get(normalizedEmail);
    let contactId;
    let created = false;
    if (existingContact) {
      contactId = existingContact.id;
      db.prepare(`UPDATE contacts SET updated_at = ? WHERE id = ?`).run(now, contactId);
    } else {
      const ctRes = db.prepare(
        `INSERT INTO contacts
            (first_name, last_name, email, phone, job_title, lifecycle_stage, lead_status, source, company_id, owner_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'mql', 'new', ?, ?, 1, ?, ?)`
      ).run(
        String(first_name).trim(),
        String(last_name).trim() || "Lead",
        normalizedEmail,
        String(phone).trim(),
        String(job_title).trim(),
        String(source).trim(),
        companyId,
        now,
        now
      );
      contactId = Number(ctRes.lastInsertRowid);
      created = true;
    }
    db.prepare(
      `INSERT INTO activities (type, subject, body, contact_id, company_id, owner_id, created_at)
       VALUES ('note', ?, ?, ?, ?, 1, ?)`
    ).run(
      `Inbound Lead Captured (${source})`,
      String(notes).trim() || `Captured ${first_name} ${last_name} (${normalizedEmail}) via Inbound Webhook.`,
      contactId,
      companyId,
      now
    );
    dispatchOutboundWebhooks(
      db,
      "contact.created",
      { id: contactId, email: normalizedEmail, source },
      `Inbound lead captured: ${first_name} ${last_name} (${normalizedEmail})`
    );
    logAudit(db, {
      actorName: `Inbound (${source})`,
      action: "webhook.inbound_lead",
      resourceType: "contact",
      resourceId: contactId,
      details: `${created ? "Created" : "Matched"} contact ${normalizedEmail}`,
      ipAddress: req.ip || ""
    });
    const contact = db.prepare(
      `SELECT c.*, co.name as company_name
         FROM contacts c
         LEFT JOIN companies co ON co.id = c.company_id
         WHERE c.id = ?`
    ).get(contactId);
    res.status(created ? 201 : 200).json({ created, contact });
  });
  return router;
}

// server/growthRoutes.ts
function hydrateForm(row) {
  let fields = [];
  try {
    fields = JSON.parse(row.fields_json || "[]");
  } catch {
    fields = [];
  }
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    headline: row.headline,
    description: row.description,
    submit_label: row.submit_label,
    redirect_calendly_url: row.redirect_calendly_url,
    target_lifecycle: row.target_lifecycle,
    create_deal: row.create_deal,
    fields,
    submission_count: row.submission_count,
    is_active: row.is_active,
    created_at: row.created_at
  };
}
function hydrateQuote(row) {
  let items = [];
  try {
    items = JSON.parse(row.items_json || "[]");
  } catch {
    items = [];
  }
  return {
    id: row.id,
    quote_number: row.quote_number,
    title: row.title,
    status: row.status,
    contact_id: row.contact_id,
    contact_name: row.contact_name,
    contact_email: row.contact_email,
    company_id: row.company_id,
    company_name: row.company_name,
    deal_id: row.deal_id,
    deal_title: row.deal_title,
    items,
    discount_pct: row.discount_pct,
    subtotal: row.subtotal,
    total: row.total,
    valid_until: row.valid_until,
    notes: row.notes,
    owner_id: row.owner_id,
    owner_name: row.owner_name,
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}
function slugify(input) {
  return input.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "lead-form";
}
function renderTemplate(template, vars) {
  return template.replace(/\{\{\s*first_name\s*\}\}/gi, vars.first_name || "there").replace(/\{\{\s*last_name\s*\}\}/gi, vars.last_name || "").replace(/\{\{\s*company\s*\}\}/gi, vars.company || "your team");
}
function autoStopContactSequences(db, contactId, reason) {
  const activeRows = db.prepare(
    `SELECT id, sequence_id FROM sequence_enrollments WHERE contact_id = ? AND status = 'active'`
  ).all(contactId);
  if (activeRows.length === 0) return 0;
  const now = (/* @__PURE__ */ new Date()).toISOString();
  for (const row of activeRows) {
    db.prepare(
      `UPDATE sequence_enrollments SET status = 'replied_stopped', last_executed_at = ? WHERE id = ?`
    ).run(now, row.id);
    db.prepare(`UPDATE sequences SET replied_count = replied_count + 1 WHERE id = ?`).run(
      row.sequence_id
    );
    db.prepare(
      `INSERT INTO activities (type, subject, body, contact_id, owner_id, created_at)
       VALUES ('workflow', 'Sequence Auto-Stopped (Goal Reached)', ?, ?, 1, ?)`
    ).run(`Sequence paused automatically because ${reason}.`, contactId, now);
  }
  return activeRows.length;
}
function createGrowthRouter(db) {
  const router = express2.Router();
  const formLimiter = createRateLimiter({ windowMs: 6e4, max: 50 });
  router.get("/forms", (_req, res) => {
    const rows = db.prepare("SELECT * FROM lead_forms ORDER BY created_at DESC").all();
    res.json(rows.map(hydrateForm));
  });
  router.post("/forms", (req, res) => {
    const {
      name,
      headline,
      description = "",
      submit_label = "Book My Demo",
      redirect_calendly_url = "",
      target_lifecycle = "mql",
      create_deal = 1,
      fields
    } = req.body ?? {};
    if (!name?.trim() || !headline?.trim()) {
      res.status(400).json({ error: "Form name and headline are required" });
      return;
    }
    const defaultFields = [
      { key: "first_name", label: "First Name", required: true },
      { key: "last_name", label: "Last Name", required: false },
      { key: "email", label: "Work Email", required: true },
      { key: "company", label: "Company Name", required: true },
      { key: "notes", label: "How can we help?", required: false }
    ];
    const resolvedFields = Array.isArray(fields) && fields.length > 0 ? fields : defaultFields;
    const uniqueSlug = `${slugify(String(name))}-${Math.floor(100 + Math.random() * 900)}`;
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const result = db.prepare(
      `INSERT INTO lead_forms
          (name, slug, headline, description, submit_label, redirect_calendly_url, target_lifecycle, create_deal, fields_json, is_active, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
    ).run(
      String(name).trim(),
      uniqueSlug,
      String(headline).trim(),
      String(description).trim(),
      String(submit_label).trim() || "Submit",
      String(redirect_calendly_url).trim(),
      target_lifecycle,
      create_deal ? 1 : 0,
      JSON.stringify(resolvedFields),
      now
    );
    const created = db.prepare("SELECT * FROM lead_forms WHERE id = ?").get(Number(result.lastInsertRowid));
    logAudit(db, {
      actorId: req.auth?.user?.id ?? 1,
      actorName: req.auth?.user?.name ?? "Admin",
      action: "form.created",
      resourceType: "lead_form",
      resourceId: created.id,
      details: `Created lead capture form "${created.name}" (${created.slug})`,
      ipAddress: req.ip || ""
    });
    res.status(201).json(hydrateForm(created));
  });
  router.delete("/forms/:id", (req, res) => {
    const id = Number(req.params.id);
    const info = db.prepare("DELETE FROM lead_forms WHERE id = ?").run(id);
    if (info.changes === 0) {
      res.status(404).json({ error: "Lead form not found" });
      return;
    }
    res.json({ deleted: true, id });
  });
  router.get("/forms/public/:slug", (req, res) => {
    const slug = String(req.params.slug);
    const row = db.prepare("SELECT * FROM lead_forms WHERE slug = ? AND is_active = 1").get(slug);
    if (!row) {
      res.status(404).json({ error: "Active form not found" });
      return;
    }
    res.json(hydrateForm(row));
  });
  router.post("/forms/public/:slug/submit", formLimiter, (req, res) => {
    const slug = String(req.params.slug);
    const formRow = db.prepare("SELECT * FROM lead_forms WHERE slug = ? AND is_active = 1").get(slug);
    if (!formRow) {
      res.status(404).json({ error: "Active form not found" });
      return;
    }
    const {
      first_name = "",
      last_name = "",
      email = "",
      company = "",
      phone = "",
      job_title = "",
      notes = ""
    } = req.body ?? {};
    const normalizedEmail = String(email).trim().toLowerCase();
    if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      res.status(400).json({ error: "A valid work email is required" });
      return;
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const resolvedFirst = String(first_name).trim() || normalizedEmail.split("@")[0];
    const resolvedLast = String(last_name).trim() || "Lead";
    const companyStr = String(company).trim();
    let companyId = null;
    if (companyStr) {
      const existingCo = db.prepare("SELECT id FROM companies WHERE LOWER(name) = LOWER(?)").get(companyStr);
      if (existingCo) {
        companyId = existingCo.id;
      } else {
        const domain = normalizedEmail.split("@")[1] || "";
        const coRes = db.prepare(
          `INSERT INTO companies (name, domain, industry, lifecycle_stage, owner_id, created_at, updated_at)
             VALUES (?, ?, 'Technology', ?, 1, ?, ?)`
        ).run(companyStr, domain, formRow.target_lifecycle, now, now);
        companyId = Number(coRes.lastInsertRowid);
      }
    }
    const existingContact = db.prepare("SELECT id FROM contacts WHERE LOWER(email) = ?").get(normalizedEmail);
    let contactId;
    if (existingContact) {
      contactId = existingContact.id;
      db.prepare(
        `UPDATE contacts
         SET lifecycle_stage = ?, company_id = COALESCE(?, company_id), phone = COALESCE(NULLIF(?, ''), phone),
             job_title = COALESCE(NULLIF(?, ''), job_title), updated_at = ?
         WHERE id = ?`
      ).run(
        formRow.target_lifecycle,
        companyId,
        String(phone).trim(),
        String(job_title).trim(),
        now,
        contactId
      );
    } else {
      const ctRes = db.prepare(
        `INSERT INTO contacts
            (first_name, last_name, email, phone, job_title, lifecycle_stage, lead_status, source, company_id, owner_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'new', ?, ?, 1, ?, ?)`
      ).run(
        resolvedFirst,
        resolvedLast,
        normalizedEmail,
        String(phone).trim(),
        String(job_title).trim(),
        formRow.target_lifecycle,
        `Form: ${formRow.name}`,
        companyId,
        now,
        now
      );
      contactId = Number(ctRes.lastInsertRowid);
    }
    let dealId = null;
    if (formRow.create_deal) {
      const closeDate = new Date(Date.now() + 30 * 86400 * 1e3).toISOString().slice(0, 10);
      const dealTitle = `${companyStr || `${resolvedFirst} ${resolvedLast}`} \u2014 ${formRow.name}`;
      const dealRes = db.prepare(
        `INSERT INTO deals (title, amount, stage, priority, close_date, company_id, contact_id, owner_id, created_at, updated_at)
           VALUES (?, 24000, 'appointment_scheduled', 'high', ?, ?, ?, 1, ?, ?)`
      ).run(dealTitle, closeDate, companyId, contactId, now, now);
      dealId = Number(dealRes.lastInsertRowid);
    }
    db.prepare(`UPDATE lead_forms SET submission_count = submission_count + 1 WHERE id = ?`).run(
      formRow.id
    );
    db.prepare(
      `INSERT INTO activities (type, subject, body, contact_id, company_id, deal_id, owner_id, created_at)
       VALUES ('note', ?, ?, ?, ?, ?, 1, ?)`
    ).run(
      `Form Submitted: ${formRow.name}`,
      String(notes).trim() || `Captured ${resolvedFirst} ${resolvedLast} (${normalizedEmail}).`,
      contactId,
      companyId,
      dealId,
      now
    );
    dispatchOutboundWebhooks(
      db,
      "contact.created",
      { id: contactId, email: normalizedEmail, form: formRow.slug },
      `Form "${formRow.name}" submitted by ${normalizedEmail}`
    );
    res.status(201).json({
      submitted: true,
      contactId,
      dealId,
      redirectUrl: formRow.redirect_calendly_url || null
    });
  });
  router.get("/sequences", (_req, res) => {
    const seqRows = db.prepare("SELECT * FROM sequences ORDER BY created_at DESC").all();
    const getEnrollments = db.prepare(
      `SELECT se.*, (c.first_name || ' ' || c.last_name) as contact_name, c.email as contact_email, co.name as company_name
       FROM sequence_enrollments se
       JOIN contacts c ON c.id = se.contact_id
       LEFT JOIN companies co ON co.id = c.company_id
       WHERE se.sequence_id = ?
       ORDER BY se.enrolled_at DESC`
    );
    const hydrated = seqRows.map((s) => {
      let steps = [];
      try {
        steps = JSON.parse(s.steps_json || "[]");
      } catch {
        steps = [];
      }
      return {
        id: s.id,
        name: s.name,
        description: s.description,
        target_persona: s.target_persona,
        steps,
        is_active: s.is_active,
        enrolled_count: s.enrolled_count,
        replied_count: s.replied_count,
        created_at: s.created_at,
        enrollments: getEnrollments.all(s.id)
      };
    });
    res.json(hydrated);
  });
  router.post("/sequences", (req, res) => {
    const {
      name,
      description = "",
      target_persona = "B2B Leads",
      steps
    } = req.body ?? {};
    if (!name?.trim()) {
      res.status(400).json({ error: "Sequence name is required" });
      return;
    }
    const defaultSteps = [
      {
        step_number: 1,
        delay_days: 0,
        channel: "email",
        subject: "Quick intro for {{company}}",
        body: "Hi {{first_name}},\n\nWanted to share how teams like {{company}} automate Calendly + inbox follow-ups in PulseCRM.\n\nOpen to a quick 15-min chat?"
      },
      {
        step_number: 2,
        delay_days: 3,
        channel: "call",
        subject: "Discovery follow-up call with {{first_name}}",
        body: "Quick 5-minute call to check priorities."
      }
    ];
    const resolvedSteps = Array.isArray(steps) && steps.length > 0 ? steps : defaultSteps;
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const result = db.prepare(
      `INSERT INTO sequences (name, description, target_persona, steps_json, is_active, created_at)
         VALUES (?, ?, ?, ?, 1, ?)`
    ).run(
      String(name).trim(),
      String(description).trim(),
      String(target_persona).trim(),
      JSON.stringify(resolvedSteps),
      now
    );
    const id = Number(result.lastInsertRowid);
    const row = db.prepare("SELECT * FROM sequences WHERE id = ?").get(id);
    res.status(201).json({
      id: row.id,
      name: row.name,
      description: row.description,
      target_persona: row.target_persona,
      steps: resolvedSteps,
      is_active: row.is_active,
      enrolled_count: 0,
      replied_count: 0,
      created_at: row.created_at,
      enrollments: []
    });
  });
  router.post("/sequences/:id/enroll", (req, res) => {
    const sequenceId = Number(req.params.id);
    const contactId = Number(req.body?.contact_id);
    if (!contactId) {
      res.status(400).json({ error: "contact_id is required" });
      return;
    }
    const seq = db.prepare("SELECT * FROM sequences WHERE id = ?").get(sequenceId);
    if (!seq) {
      res.status(404).json({ error: "Sequence not found" });
      return;
    }
    let steps = [];
    try {
      steps = JSON.parse(seq.steps_json || "[]");
    } catch {
      steps = [];
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    try {
      const ins = db.prepare(
        `INSERT INTO sequence_enrollments
            (sequence_id, contact_id, current_step, total_steps, status, enrolled_at)
           VALUES (?, ?, 1, ?, 'active', ?)`
      ).run(sequenceId, contactId, Math.max(1, steps.length), now);
      db.prepare(`UPDATE sequences SET enrolled_count = enrolled_count + 1 WHERE id = ?`).run(
        sequenceId
      );
      db.prepare(
        `INSERT INTO activities (type, subject, body, contact_id, owner_id, created_at)
         VALUES ('workflow', ?, ?, ?, ?, ?)`
      ).run(
        `Enrolled in Sequence: ${seq.name}`,
        `Enrolled into ${steps.length}-step outbound cadence.`,
        contactId,
        req.auth?.user?.id ?? 1,
        now
      );
      const enrollment = db.prepare(
        `SELECT se.*, (c.first_name || ' ' || c.last_name) as contact_name, c.email as contact_email, co.name as company_name
           FROM sequence_enrollments se
           JOIN contacts c ON c.id = se.contact_id
           LEFT JOIN companies co ON co.id = c.company_id
           WHERE se.id = ?`
      ).get(Number(ins.lastInsertRowid));
      res.status(201).json(enrollment);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Enrollment failed";
      if (msg.includes("UNIQUE")) {
        res.status(409).json({ error: "This contact is already enrolled in this sequence" });
        return;
      }
      res.status(400).json({ error: msg });
    }
  });
  router.post("/sequences/enrollments/:enrollmentId/advance", (req, res) => {
    const enrollmentId = Number(req.params.enrollmentId);
    const enrollment = db.prepare("SELECT * FROM sequence_enrollments WHERE id = ?").get(enrollmentId);
    if (!enrollment) {
      res.status(404).json({ error: "Sequence enrollment not found" });
      return;
    }
    if (enrollment.status !== "active") {
      res.status(400).json({ error: `Enrollment is already ${enrollment.status}` });
      return;
    }
    const seq = db.prepare("SELECT * FROM sequences WHERE id = ?").get(enrollment.sequence_id);
    const steps = JSON.parse(seq.steps_json || "[]");
    const step = steps[enrollment.current_step - 1] ?? steps[0];
    const contact = db.prepare(
      `SELECT c.*, co.name as company_name
         FROM contacts c
         LEFT JOIN companies co ON co.id = c.company_id
         WHERE c.id = ?`
    ).get(enrollment.contact_id);
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const ownerId = req.auth?.user?.id ?? 1;
    const vars = {
      first_name: contact.first_name,
      last_name: contact.last_name,
      company: contact.company_name || "your company"
    };
    const renderedSubject = renderTemplate(step.subject, vars);
    const renderedBody = renderTemplate(step.body, vars);
    if (step.channel === "email") {
      db.prepare(
        `INSERT INTO emails
          (direction, folder, status, from_email, from_name, to_email, to_name, subject, body, snippet, thread_id, provider, is_read, contact_id, company_id, owner_id, sent_at, created_at)
         VALUES ('outbound', 'sent', 'sent', 'rubbas@pulsecrm.io', 'Rubbas Yar Khan', ?, ?, ?, ?, ?, ?, 'sequence', 1, ?, ?, ?, ?, ?)`
      ).run(
        contact.email,
        `${contact.first_name} ${contact.last_name}`,
        renderedSubject,
        renderedBody,
        renderedBody.replace(/\s+/g, " ").slice(0, 140),
        `seq_${seq.id}_${contact.id}`,
        contact.id,
        contact.company_id,
        ownerId,
        now,
        now
      );
      db.prepare(
        `INSERT INTO activities (type, subject, body, contact_id, company_id, owner_id, created_at)
         VALUES ('email', ?, ?, ?, ?, ?, ?)`
      ).run(
        `Sequence Step ${enrollment.current_step} Sent: ${renderedSubject}`,
        renderedBody,
        contact.id,
        contact.company_id,
        ownerId,
        now
      );
    } else {
      const due = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
      db.prepare(
        `INSERT INTO tasks (title, type, priority, due_date, completed, contact_id, company_id, owner_id, created_at)
         VALUES (?, ?, 'high', ?, 0, ?, ?, ?, ?)`
      ).run(
        renderedSubject,
        step.channel === "call" ? "call" : "todo",
        due,
        contact.id,
        contact.company_id,
        ownerId,
        now
      );
      db.prepare(
        `INSERT INTO activities (type, subject, body, contact_id, company_id, owner_id, created_at)
         VALUES ('task', ?, ?, ?, ?, ?, ?)`
      ).run(
        `Sequence Step ${enrollment.current_step} Task Created: ${renderedSubject}`,
        renderedBody,
        contact.id,
        contact.company_id,
        ownerId,
        now
      );
    }
    const isLastStep = enrollment.current_step >= steps.length;
    const nextStatus = isLastStep ? "completed" : "active";
    const nextStep = isLastStep ? enrollment.current_step : enrollment.current_step + 1;
    db.prepare(
      `UPDATE sequence_enrollments
       SET current_step = ?, status = ?, last_executed_at = ?
       WHERE id = ?`
    ).run(nextStep, nextStatus, now, enrollmentId);
    res.json({
      executedStep: enrollment.current_step,
      channel: step.channel,
      subject: renderedSubject,
      status: nextStatus
    });
  });
  router.delete("/sequences/:id", (req, res) => {
    const id = Number(req.params.id);
    const info = db.prepare("DELETE FROM sequences WHERE id = ?").run(id);
    if (info.changes === 0) {
      res.status(404).json({ error: "Sequence not found" });
      return;
    }
    res.json({ deleted: true, id });
  });
  router.get("/products", (_req, res) => {
    const rows = db.prepare("SELECT * FROM products ORDER BY unit_price ASC").all();
    res.json(rows);
  });
  router.post("/products", (req, res) => {
    const {
      name,
      sku,
      category = "Software Subscription",
      unit_price = 0,
      billing_cycle = "annual",
      description = ""
    } = req.body ?? {};
    if (!name?.trim()) {
      res.status(400).json({ error: "Product name is required" });
      return;
    }
    const resolvedSku = String(sku ?? "").trim().toUpperCase() || `SKU-${Math.floor(1e3 + Math.random() * 9e3)}`;
    const now = (/* @__PURE__ */ new Date()).toISOString();
    try {
      const result = db.prepare(
        `INSERT INTO products (name, sku, category, unit_price, billing_cycle, description, is_active, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 1, ?)`
      ).run(
        String(name).trim(),
        resolvedSku,
        String(category).trim(),
        Number(unit_price) || 0,
        billing_cycle,
        String(description).trim(),
        now
      );
      const created = db.prepare("SELECT * FROM products WHERE id = ?").get(Number(result.lastInsertRowid));
      res.status(201).json(created);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Failed to create product" });
    }
  });
  router.delete("/products/:id", (req, res) => {
    const id = Number(req.params.id);
    const info = db.prepare("DELETE FROM products WHERE id = ?").run(id);
    if (info.changes === 0) {
      res.status(404).json({ error: "Product not found" });
      return;
    }
    res.json({ deleted: true, id });
  });
  router.get("/quotes", (_req, res) => {
    const rows = db.prepare(
      `SELECT q.*,
                (c.first_name || ' ' || c.last_name) as contact_name,
                c.email as contact_email,
                co.name as company_name,
                d.title as deal_title,
                o.name as owner_name
         FROM quotes q
         LEFT JOIN contacts c ON c.id = q.contact_id
         LEFT JOIN companies co ON co.id = q.company_id
         LEFT JOIN deals d ON d.id = q.deal_id
         LEFT JOIN owners o ON o.id = q.owner_id
         ORDER BY q.created_at DESC`
    ).all();
    res.json(rows.map(hydrateQuote));
  });
  router.post("/quotes", (req, res) => {
    const {
      title,
      contact_id = null,
      company_id = null,
      deal_id = null,
      items = [],
      discount_pct = 0,
      valid_until,
      notes = "",
      status = "sent"
    } = req.body ?? {};
    if (!title?.trim() || !Array.isArray(items) || items.length === 0) {
      res.status(400).json({ error: "Quote title and at least one line item are required" });
      return;
    }
    const normalizedItems = items.map((it) => ({
      product_id: it.product_id ? Number(it.product_id) : null,
      name: String(it.name ?? "Item").trim(),
      quantity: Math.max(1, Number(it.quantity) || 1),
      unit_price: Math.max(0, Number(it.unit_price) || 0)
    }));
    const subtotal = normalizedItems.reduce((sum, it) => sum + it.quantity * it.unit_price, 0);
    const clampedDiscount = Math.max(0, Math.min(100, Number(discount_pct) || 0));
    const total = Math.round(subtotal * (1 - clampedDiscount / 100));
    const count = db.prepare("SELECT COUNT(*) as c FROM quotes").get().c;
    const quoteNumber = `Q-2026-${String(count + 1).padStart(3, "0")}-${Math.floor(10 + Math.random() * 89)}`;
    const validDate = valid_until || new Date(Date.now() + 21 * 86400 * 1e3).toISOString().slice(0, 10);
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const ownerId = req.auth?.user?.id ?? 1;
    const result = db.prepare(
      `INSERT INTO quotes
          (quote_number, title, status, contact_id, company_id, deal_id, items_json, discount_pct, subtotal, total, valid_until, notes, owner_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      quoteNumber,
      String(title).trim(),
      status,
      contact_id ? Number(contact_id) : null,
      company_id ? Number(company_id) : null,
      deal_id ? Number(deal_id) : null,
      JSON.stringify(normalizedItems),
      clampedDiscount,
      subtotal,
      total,
      validDate,
      String(notes).trim(),
      ownerId,
      now,
      now
    );
    const quoteId = Number(result.lastInsertRowid);
    db.prepare(
      `INSERT INTO activities (type, subject, body, contact_id, company_id, deal_id, owner_id, created_at)
       VALUES ('deal_stage', ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `Quote ${quoteNumber} Created ($${total.toLocaleString()})`,
      `${String(title).trim()} \u2014 ${normalizedItems.length} line item(s), valid until ${validDate}.`,
      contact_id ? Number(contact_id) : null,
      company_id ? Number(company_id) : null,
      deal_id ? Number(deal_id) : null,
      ownerId,
      now
    );
    const row = db.prepare(
      `SELECT q.*,
                (c.first_name || ' ' || c.last_name) as contact_name,
                c.email as contact_email,
                co.name as company_name,
                d.title as deal_title,
                o.name as owner_name
         FROM quotes q
         LEFT JOIN contacts c ON c.id = q.contact_id
         LEFT JOIN companies co ON co.id = q.company_id
         LEFT JOIN deals d ON d.id = q.deal_id
         LEFT JOIN owners o ON o.id = q.owner_id
         WHERE q.id = ?`
    ).get(quoteId);
    res.status(201).json(hydrateQuote(row));
  });
  router.patch("/quotes/:id", (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare("SELECT * FROM quotes WHERE id = ?").get(id);
    if (!existing) {
      res.status(404).json({ error: "Quote not found" });
      return;
    }
    const nextStatus = req.body?.status ?? existing.status;
    const now = (/* @__PURE__ */ new Date()).toISOString();
    db.prepare(`UPDATE quotes SET status = ?, updated_at = ? WHERE id = ?`).run(nextStatus, now, id);
    if (nextStatus === "accepted" && existing.status !== "accepted") {
      if (existing.deal_id) {
        db.prepare(
          `UPDATE deals SET stage = 'closed_won', amount = ?, updated_at = ? WHERE id = ?`
        ).run(existing.total, now, existing.deal_id);
      }
      if (existing.contact_id) {
        db.prepare(
          `UPDATE contacts SET lifecycle_stage = 'customer', lead_status = 'connected', updated_at = ? WHERE id = ?`
        ).run(now, existing.contact_id);
      }
      db.prepare(
        `INSERT INTO activities (type, subject, body, contact_id, company_id, deal_id, owner_id, created_at)
         VALUES ('deal_stage', ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        `Quote ${existing.quote_number} Accepted ($${existing.total.toLocaleString()})`,
        `Proposal "${existing.title}" accepted! Linked deal automatically promoted to Closed Won.`,
        existing.contact_id,
        existing.company_id,
        existing.deal_id,
        req.auth?.user?.id ?? existing.owner_id ?? 1,
        now
      );
    }
    const updated = db.prepare(
      `SELECT q.*,
                (c.first_name || ' ' || c.last_name) as contact_name,
                c.email as contact_email,
                co.name as company_name,
                d.title as deal_title,
                o.name as owner_name
         FROM quotes q
         LEFT JOIN contacts c ON c.id = q.contact_id
         LEFT JOIN companies co ON co.id = q.company_id
         LEFT JOIN deals d ON d.id = q.deal_id
         LEFT JOIN owners o ON o.id = q.owner_id
         WHERE q.id = ?`
    ).get(id);
    res.json(hydrateQuote(updated));
  });
  router.delete("/quotes/:id", (req, res) => {
    const id = Number(req.params.id);
    const info = db.prepare("DELETE FROM quotes WHERE id = ?").run(id);
    if (info.changes === 0) {
      res.status(404).json({ error: "Quote not found" });
      return;
    }
    res.json({ deleted: true, id });
  });
  return router;
}

// server/importRoutes.ts
import express3 from "express";
var MAX_IMPORT_ROWS = 5e3;
var VALID_LIFECYCLES = /* @__PURE__ */ new Set([
  "subscriber",
  "lead",
  "mql",
  "sql",
  "opportunity",
  "customer",
  "evangelist"
]);
var FREE_DOMAINS = /* @__PURE__ */ new Set([
  "gmail.com",
  "yahoo.com",
  "outlook.com",
  "hotmail.com",
  "icloud.com",
  "protonmail.com",
  "aol.com",
  "live.com"
]);
function parseCsvText(rawText) {
  const cleaned = rawText.replace(/^\uFEFF/, "");
  const matrix = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    const next = cleaned[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field.trim());
      field = "";
    } else if (ch === "\r" && next === "\n") {
      row.push(field.trim());
      if (row.some((cell) => cell !== "")) matrix.push(row);
      row = [];
      field = "";
      i++;
    } else if (ch === "\n" || ch === "\r") {
      row.push(field.trim());
      if (row.some((cell) => cell !== "")) matrix.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((cell) => cell !== "")) matrix.push(row);
  if (matrix.length === 0) {
    return { headers: [], rows: [] };
  }
  const headers = matrix[0].map((h, idx) => h || `Column ${idx + 1}`);
  const rows = [];
  for (let r = 1; r < matrix.length && rows.length < MAX_IMPORT_ROWS; r++) {
    const record = {};
    for (let c = 0; c < headers.length; c++) {
      record[headers[c]] = matrix[r][c] ?? "";
    }
    rows.push(record);
  }
  return { headers, rows };
}
function suggestMapping(headers) {
  const pick = (patterns) => {
    for (const pattern of patterns) {
      const found = headers.find((h) => pattern.test(h.trim().toLowerCase()));
      if (found) return found;
    }
    return void 0;
  };
  return {
    email: pick([/^e-?mail$/, /work\s*e-?mail/, /email\s*address/, /e-?mail/]) ?? "",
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
    source: pick([/^source$/, /lead\s*source/, /channel/])
  };
}
function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}
function cleanDomain(raw) {
  return raw.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0];
}
function splitFullName(full, fallbackEmail) {
  const trimmed = full.trim();
  if (trimmed) {
    const parts2 = trimmed.split(/\s+/);
    return { first: parts2[0], last: parts2.slice(1).join(" ") || "Contact" };
  }
  const local = fallbackEmail.split("@")[0] || "Lead";
  const parts = local.split(/[._-]+/).filter(Boolean);
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  return { first: cap(parts[0] || "New"), last: cap(parts[1] || "Lead") };
}
function normalizeLifecycle(raw, fallback) {
  const lower = raw.trim().toLowerCase();
  if (VALID_LIFECYCLES.has(lower)) {
    return lower;
  }
  if (lower.includes("marketing")) return "mql";
  if (lower.includes("sales")) return "sql";
  if (lower.includes("opp")) return "opportunity";
  if (lower.includes("cust") || lower.includes("client")) return "customer";
  return fallback;
}
function createImportRouter(db) {
  const router = express3.Router();
  router.post("/contacts/import/preview", (req, res) => {
    const csvText = String(req.body?.csvText ?? "");
    if (!csvText.trim()) {
      res.status(400).json({ error: "CSV content is empty" });
      return;
    }
    const { headers, rows } = parseCsvText(csvText);
    if (headers.length === 0) {
      res.status(400).json({ error: "Could not detect any CSV header columns" });
      return;
    }
    const suggestedMapping = req.body?.mapping && typeof req.body.mapping === "object" ? req.body.mapping : suggestMapping(headers);
    const existingEmails = /* @__PURE__ */ new Set();
    const existingRows = db.prepare("SELECT LOWER(email) as email FROM contacts").all();
    for (const r of existingRows) existingEmails.add(r.email);
    const seenInFile = /* @__PURE__ */ new Set();
    let validRows = 0;
    let duplicateEmails = 0;
    let invalidRows = 0;
    for (const row of rows) {
      const emailCol = suggestedMapping.email;
      const email = emailCol ? (row[emailCol] ?? "").trim().toLowerCase() : "";
      if (!email || !isValidEmail(email)) {
        invalidRows++;
        continue;
      }
      if (existingEmails.has(email) || seenInFile.has(email)) {
        duplicateEmails++;
      } else {
        validRows++;
      }
      seenInFile.add(email);
    }
    const preview = {
      headers,
      suggestedMapping,
      totalRows: rows.length,
      validRows,
      duplicateEmails,
      invalidRows,
      sampleRows: rows.slice(0, 6)
    };
    res.json(preview);
  });
  router.post("/contacts/import/commit", (req, res) => {
    const csvText = String(req.body?.csvText ?? "");
    const mapping = req.body?.mapping;
    const duplicateMode = req.body?.duplicateMode === "update" ? "update" : "skip";
    const defaultLifecycle = normalizeLifecycle(
      String(req.body?.defaultLifecycle ?? "lead"),
      "lead"
    );
    const defaultSource = String(req.body?.defaultSource ?? "CSV Import").trim() || "CSV Import";
    const ownerId = Number(req.body?.ownerId ?? req.auth?.user?.id ?? 1) || 1;
    if (!csvText.trim() || !mapping?.email) {
      res.status(400).json({ error: "CSV text and Email column mapping are required" });
      return;
    }
    const { rows } = parseCsvText(csvText);
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const findContactByEmail = db.prepare("SELECT * FROM contacts WHERE LOWER(email) = ?");
    const findCompanyByName = db.prepare("SELECT id FROM companies WHERE LOWER(name) = LOWER(?)");
    const findCompanyByDomain = db.prepare("SELECT id FROM companies WHERE LOWER(domain) = LOWER(?)");
    const insertCompany = db.prepare(`
      INSERT INTO companies (name, domain, industry, lifecycle_stage, owner_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    const insertContact = db.prepare(`
      INSERT INTO contacts
        (first_name, last_name, email, phone, job_title, lifecycle_stage, lead_status, source, company_id, owner_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const updateContact = db.prepare(`
      UPDATE contacts SET
        first_name = COALESCE(NULLIF(?, ''), first_name),
        last_name = COALESCE(NULLIF(?, ''), last_name),
        phone = COALESCE(NULLIF(?, ''), phone),
        job_title = COALESCE(NULLIF(?, ''), job_title),
        company_id = COALESCE(?, company_id),
        updated_at = ?
      WHERE id = ?
    `);
    const insertActivity = db.prepare(`
      INSERT INTO activities (type, subject, body, contact_id, company_id, owner_id, created_at)
      VALUES ('note', 'Imported via CSV', ?, ?, ?, ?, ?)
    `);
    let createdContacts = 0;
    let updatedContacts = 0;
    let skippedDuplicates = 0;
    let createdCompanies = 0;
    let invalidRows = 0;
    const errors = [];
    db.exec("BEGIN");
    try {
      for (let idx = 0; idx < rows.length; idx++) {
        const row = rows[idx];
        const rowNum = idx + 2;
        const email = (row[mapping.email] ?? "").trim().toLowerCase();
        if (!email || !isValidEmail(email)) {
          invalidRows++;
          if (errors.length < 15) {
            errors.push({ row: rowNum, reason: email ? `Invalid email "${email}"` : "Missing email" });
          }
          continue;
        }
        const rawFirst = mapping.first_name ? (row[mapping.first_name] ?? "").trim() : "";
        const rawLast = mapping.last_name ? (row[mapping.last_name] ?? "").trim() : "";
        const rawFull = mapping.full_name ? (row[mapping.full_name] ?? "").trim() : "";
        const fallbackNames = splitFullName(rawFull, email);
        const firstName = rawFirst || fallbackNames.first;
        const lastName = rawLast || fallbackNames.last;
        const phone = mapping.phone ? (row[mapping.phone] ?? "").trim() : "";
        const jobTitle = mapping.job_title ? (row[mapping.job_title] ?? "").trim() : "";
        const companyName = mapping.company ? (row[mapping.company] ?? "").trim() : "";
        const rawDomain = mapping.domain ? cleanDomain(row[mapping.domain] ?? "") : "";
        const emailDomain = email.split("@")[1] || "";
        const businessDomain = rawDomain || (!FREE_DOMAINS.has(emailDomain) ? emailDomain : "");
        const industry = (mapping.industry ? (row[mapping.industry] ?? "").trim() : "") || "Technology";
        const lifecycle = normalizeLifecycle(
          mapping.lifecycle_stage ? row[mapping.lifecycle_stage] ?? "" : "",
          defaultLifecycle
        );
        const leadStatus = (mapping.lead_status ? (row[mapping.lead_status] ?? "").trim().toLowerCase().replace(/\s+/g, "_") : "") || "new";
        const source = (mapping.source ? (row[mapping.source] ?? "").trim() : "") || defaultSource;
        let companyId = null;
        if (companyName) {
          const byName = findCompanyByName.get(companyName);
          if (byName) {
            companyId = byName.id;
          } else if (businessDomain) {
            const byDom = findCompanyByDomain.get(businessDomain);
            if (byDom) {
              companyId = byDom.id;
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
            );
            companyId = Number(coRes.lastInsertRowid);
            createdCompanies++;
          }
        } else if (businessDomain) {
          const byDom = findCompanyByDomain.get(businessDomain);
          if (byDom) companyId = byDom.id;
        }
        const existing = findContactByEmail.get(email);
        if (existing) {
          if (duplicateMode === "update") {
            updateContact.run(
              rawFirst,
              rawLast,
              phone,
              jobTitle,
              companyId,
              now,
              existing.id
            );
            updatedContacts++;
          } else {
            skippedDuplicates++;
          }
          continue;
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
        );
        const contactId = Number(ctRes.lastInsertRowid);
        insertActivity.run(
          `Imported from CSV (${source})${companyName ? ` \xB7 ${companyName}` : ""}.`,
          contactId,
          companyId,
          ownerId,
          now
        );
        createdContacts++;
      }
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      res.status(500).json({ error: err instanceof Error ? err.message : "CSV import failed" });
      return;
    }
    logAudit(db, {
      actorId: req.auth?.user?.id ?? ownerId,
      actorName: req.auth?.user?.name ?? "Admin",
      action: "contacts.csv_imported",
      resourceType: "contact",
      details: `Imported ${createdContacts} new, ${updatedContacts} updated, ${skippedDuplicates} skipped duplicates, ${createdCompanies} new companies`,
      ipAddress: req.ip || ""
    });
    const result = {
      createdContacts,
      updatedContacts,
      skippedDuplicates,
      createdCompanies,
      invalidRows,
      errors
    };
    res.status(201).json(result);
  });
  return router;
}

// server/leadGenRoutes.ts
import crypto3 from "node:crypto";
import express4 from "express";
var FREE_EMAIL_DOMAINS = /* @__PURE__ */ new Set([
  "gmail.com",
  "yahoo.com",
  "outlook.com",
  "hotmail.com",
  "icloud.com",
  "protonmail.com",
  "aol.com",
  "live.com"
]);
var LIFECYCLE_RANK = {
  subscriber: 1,
  lead: 2,
  mql: 3,
  sql: 4,
  opportunity: 5,
  customer: 6,
  evangelist: 7
};
function splitName(fullName, fallbackEmail) {
  const cleaned = fullName.trim();
  if (cleaned) {
    const parts = cleaned.split(/\s+/);
    return {
      first: parts[0],
      last: parts.slice(1).join(" ") || "Contact"
    };
  }
  const local = fallbackEmail.split("@")[0] || "Lead";
  const bits = local.split(/[._-]+/).filter(Boolean);
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  return {
    first: cap(bits[0] || "New"),
    last: cap(bits[1] || "Lead")
  };
}
function companyNameFromDomain(domain) {
  const base = domain.split(".")[0] || domain;
  return base.split(/[-_]+/).filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}
function upsertCompanyAndContact(db, input) {
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const normalizedEmail = input.email.trim().toLowerCase();
  const domain = normalizedEmail.includes("@") ? normalizedEmail.split("@")[1] : "";
  const isBusinessDomain = Boolean(domain) && !FREE_EMAIL_DOMAINS.has(domain);
  let companyId = null;
  let resolvedCompanyName = null;
  const requestedCompany = (input.companyName || "").trim();
  if (requestedCompany) {
    const existingCo = db.prepare("SELECT id, name FROM companies WHERE LOWER(name) = LOWER(?)").get(requestedCompany);
    if (existingCo) {
      companyId = existingCo.id;
      resolvedCompanyName = existingCo.name;
    } else {
      const res = db.prepare(
        `INSERT INTO companies (name, domain, industry, lifecycle_stage, owner_id, created_at, updated_at)
           VALUES (?, ?, 'Technology', ?, ?, ?, ?)`
      ).run(
        requestedCompany,
        isBusinessDomain ? domain : "",
        input.targetLifecycle,
        input.ownerId ?? 1,
        now,
        now
      );
      companyId = Number(res.lastInsertRowid);
      resolvedCompanyName = requestedCompany;
    }
  } else if (isBusinessDomain) {
    const existingByDomain = db.prepare("SELECT id, name FROM companies WHERE LOWER(domain) = LOWER(?)").get(domain);
    if (existingByDomain) {
      companyId = existingByDomain.id;
      resolvedCompanyName = existingByDomain.name;
    } else {
      const inferred = companyNameFromDomain(domain);
      const res = db.prepare(
        `INSERT INTO companies (name, domain, industry, lifecycle_stage, owner_id, created_at, updated_at)
           VALUES (?, ?, 'Technology', ?, ?, ?, ?)`
      ).run(inferred, domain, input.targetLifecycle, input.ownerId ?? 1, now, now);
      companyId = Number(res.lastInsertRowid);
      resolvedCompanyName = inferred;
    }
  }
  const existingContact = db.prepare("SELECT id, lifecycle_stage, company_id FROM contacts WHERE email = ?").get(normalizedEmail);
  if (existingContact) {
    const currentRank = LIFECYCLE_RANK[existingContact.lifecycle_stage] ?? 1;
    const nextRank = LIFECYCLE_RANK[input.targetLifecycle] ?? 1;
    const nextStage = nextRank > currentRank ? input.targetLifecycle : existingContact.lifecycle_stage;
    const finalCompanyId = existingContact.company_id ?? companyId;
    db.prepare(
      `UPDATE contacts
       SET lifecycle_stage = ?, lead_status = ?, company_id = ?, updated_at = ?
       WHERE id = ?`
    ).run(nextStage, input.targetLeadStatus, finalCompanyId, now, existingContact.id);
    return {
      contactId: existingContact.id,
      companyId: finalCompanyId,
      contactCreated: false,
      companyName: resolvedCompanyName
    };
  }
  const { first, last } = splitName(input.fullName || "", normalizedEmail);
  const ctRes = db.prepare(
    `INSERT INTO contacts
        (first_name, last_name, email, lifecycle_stage, lead_status, source, company_id, owner_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    first,
    last,
    normalizedEmail,
    input.targetLifecycle,
    input.targetLeadStatus,
    input.source,
    companyId,
    input.ownerId ?? 1,
    now,
    now
  );
  return {
    contactId: Number(ctRes.lastInsertRowid),
    companyId,
    contactCreated: true,
    companyName: resolvedCompanyName
  };
}
function isTokenAuthorized(req, db) {
  if (req.auth?.via === "api_key" || req.auth?.via === "session") return true;
  const expectedToken = getWorkspaceSetting(db, "inbound_webhook_token", "");
  const providedToken = typeof req.headers["x-webhook-token"] === "string" && req.headers["x-webhook-token"].trim() || String(req.query.token ?? "").trim();
  if (expectedToken && providedToken && expectedToken.length === providedToken.length && crypto3.timingSafeEqual(Buffer.from(expectedToken), Buffer.from(providedToken))) {
    return true;
  }
  return false;
}
function getIntegrationConfig(db, slug) {
  const row = db.prepare("SELECT config_json FROM integrations WHERE slug = ?").get(slug);
  if (!row) return {};
  try {
    return JSON.parse(row.config_json || "{}");
  } catch {
    return {};
  }
}
function ingestCalendlyEvent(db, input) {
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const ownerId = input.ownerId ?? 1;
  if (input.eventType === "invitee.canceled" && input.externalId) {
    const existing = db.prepare("SELECT * FROM meetings WHERE external_id = ?").get(input.externalId);
    if (existing) {
      db.prepare(`UPDATE meetings SET status = 'canceled', updated_at = ? WHERE id = ?`).run(
        now,
        existing.id
      );
      db.prepare(
        `INSERT INTO activities (type, subject, body, contact_id, company_id, deal_id, owner_id, created_at)
         VALUES ('meeting', ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        `Calendly Meeting Canceled: ${existing.title}`,
        `${existing.invitee_name} (${existing.invitee_email}) canceled their Calendly booking.`,
        existing.contact_id,
        existing.company_id,
        existing.deal_id,
        ownerId,
        now
      );
      const updated = db.prepare(
        `SELECT m.*, (c.first_name || ' ' || c.last_name) as contact_name,
                  c.lifecycle_stage as contact_lifecycle, c.lead_status as contact_lead_status,
                  co.name as company_name, d.title as deal_title, o.name as owner_name, o.avatar_color as owner_color
           FROM meetings m
           LEFT JOIN contacts c ON c.id = m.contact_id
           LEFT JOIN companies co ON co.id = m.company_id
           LEFT JOIN deals d ON d.id = m.deal_id
           LEFT JOIN owners o ON o.id = m.owner_id
           WHERE m.id = ?`
      ).get(existing.id);
      return {
        meeting: updated,
        contactId: existing.contact_id ?? 0,
        contactCreated: false,
        dealId: existing.deal_id
      };
    }
  }
  const { contactId, companyId, contactCreated, companyName } = upsertCompanyAndContact(db, {
    email: input.inviteeEmail,
    fullName: input.inviteeName,
    companyName: input.companyName,
    source: "Calendly",
    targetLifecycle: "sql",
    targetLeadStatus: "connected",
    ownerId
  });
  let dealId = null;
  const existingDeal = db.prepare(
    `SELECT id FROM deals WHERE contact_id = ? AND stage NOT IN ('closed_won', 'closed_lost') ORDER BY updated_at DESC LIMIT 1`
  ).get(contactId);
  if (existingDeal) {
    dealId = existingDeal.id;
  } else if (input.createDealIfNew !== false) {
    const closeDate = new Date(Date.now() + 30 * 86400 * 1e3).toISOString().slice(0, 10);
    const dealTitle = `${companyName || input.inviteeName} \u2014 ${input.eventKind || "Inbound Lead Opportunity"}`;
    const dealRes = db.prepare(
      `INSERT INTO deals (title, amount, stage, priority, close_date, company_id, contact_id, owner_id, created_at, updated_at)
         VALUES (?, 25000, 'appointment_scheduled', 'medium', ?, ?, ?, ?, ?, ?)`
    ).run(dealTitle, closeDate, companyId, contactId, ownerId, now, now);
    dealId = Number(dealRes.lastInsertRowid);
  }
  let meetingId;
  if (input.externalId) {
    const dup = db.prepare("SELECT id FROM meetings WHERE external_id = ?").get(input.externalId);
    if (dup) {
      db.prepare(
        `UPDATE meetings SET title = ?, start_time = ?, end_time = ?, meeting_url = ?, status = 'scheduled', updated_at = ? WHERE id = ?`
      ).run(input.eventTitle, input.startTime, input.endTime, input.meetingUrl || "", now, dup.id);
      meetingId = dup.id;
    } else {
      const mRes = db.prepare(
        `INSERT INTO meetings
            (title, event_type, status, start_time, end_time, timezone, meeting_url, source, external_id, invitee_name, invitee_email, notes, contact_id, company_id, deal_id, owner_id, created_at, updated_at)
           VALUES (?, ?, 'scheduled', ?, ?, ?, ?, 'calendly', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        input.eventTitle,
        input.eventKind || "Discovery Call (30m)",
        input.startTime,
        input.endTime,
        input.timezone || "America/Los_Angeles",
        input.meetingUrl || "",
        input.externalId,
        input.inviteeName,
        input.inviteeEmail.trim().toLowerCase(),
        input.notes || "Booked via Calendly",
        contactId,
        companyId,
        dealId,
        ownerId,
        now,
        now
      );
      meetingId = Number(mRes.lastInsertRowid);
    }
  } else {
    const mRes = db.prepare(
      `INSERT INTO meetings
          (title, event_type, status, start_time, end_time, timezone, meeting_url, source, external_id, invitee_name, invitee_email, notes, contact_id, company_id, deal_id, owner_id, created_at, updated_at)
         VALUES (?, ?, 'scheduled', ?, ?, ?, ?, 'calendly', '', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      input.eventTitle,
      input.eventKind || "Discovery Call (30m)",
      input.startTime,
      input.endTime,
      input.timezone || "America/Los_Angeles",
      input.meetingUrl || "",
      input.inviteeName,
      input.inviteeEmail.trim().toLowerCase(),
      input.notes || "Booked via Calendly",
      contactId,
      companyId,
      dealId,
      ownerId,
      now,
      now
    );
    meetingId = Number(mRes.lastInsertRowid);
  }
  db.prepare(
    `INSERT INTO activities (type, subject, body, contact_id, company_id, deal_id, owner_id, created_at)
     VALUES ('meeting', ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    `Calendly Meeting Scheduled: ${input.eventTitle}`,
    `${input.inviteeName} (${input.inviteeEmail}) booked ${input.eventKind || "a meeting"} for ${new Date(input.startTime).toLocaleString("en-US")}.`,
    contactId,
    companyId,
    dealId,
    ownerId,
    now
  );
  db.prepare(
    `UPDATE integrations SET status = 'connected', sync_count = sync_count + 1, last_synced_at = ?, updated_at = ? WHERE slug = 'calendly'`
  ).run(now, now);
  autoStopContactSequences(db, contactId, "they booked a Calendly meeting");
  dispatchOutboundWebhooks(
    db,
    "meeting.scheduled",
    {
      meetingId,
      title: input.eventTitle,
      inviteeEmail: input.inviteeEmail,
      startTime: input.startTime
    },
    `Calendly meeting booked: ${input.inviteeName} \u2014 ${input.eventTitle}`
  );
  const meeting = db.prepare(
    `SELECT m.*, (c.first_name || ' ' || c.last_name) as contact_name,
              c.lifecycle_stage as contact_lifecycle, c.lead_status as contact_lead_status,
              co.name as company_name, d.title as deal_title, o.name as owner_name, o.avatar_color as owner_color
       FROM meetings m
       LEFT JOIN contacts c ON c.id = m.contact_id
       LEFT JOIN companies co ON co.id = m.company_id
       LEFT JOIN deals d ON d.id = m.deal_id
       LEFT JOIN owners o ON o.id = m.owner_id
       WHERE m.id = ?`
  ).get(meetingId);
  return { meeting, contactId, contactCreated, dealId };
}
function createLeadGenRouter(db) {
  const router = express4.Router();
  const webhookLimiter = createRateLimiter({ windowMs: 6e4, max: 60 });
  router.get("/meetings", (req, res) => {
    const status = String(req.query.status ?? "all").trim();
    const search = String(req.query.search ?? "").trim();
    const clauses = [];
    const params = [];
    if (status === "upcoming") {
      clauses.push(`m.status = 'scheduled'`);
    } else if (status === "missed") {
      clauses.push(`m.status IN ('no_show', 'canceled')`);
    } else if (status && status !== "all") {
      clauses.push("m.status = ?");
      params.push(status);
    }
    if (search) {
      clauses.push(
        "(m.title LIKE ? OR m.invitee_name LIKE ? OR m.invitee_email LIKE ? OR co.name LIKE ?)"
      );
      const like = `%${search}%`;
      params.push(like, like, like, like);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = db.prepare(
      `SELECT m.*,
                (c.first_name || ' ' || c.last_name) as contact_name,
                c.lifecycle_stage as contact_lifecycle,
                c.lead_status as contact_lead_status,
                co.name as company_name,
                d.title as deal_title,
                o.name as owner_name,
                o.avatar_color as owner_color
         FROM meetings m
         LEFT JOIN contacts c ON c.id = m.contact_id
         LEFT JOIN companies co ON co.id = m.company_id
         LEFT JOIN deals d ON d.id = m.deal_id
         LEFT JOIN owners o ON o.id = m.owner_id
         ${where}
         ORDER BY CASE WHEN m.status = 'scheduled' THEN 0 ELSE 1 END, m.start_time ASC`
    ).all(...params);
    res.json(rows);
  });
  router.post("/meetings", (req, res) => {
    const {
      title,
      event_type = "Discovery Call (30m)",
      start_time,
      end_time,
      timezone = "America/Los_Angeles",
      meeting_url = "",
      invitee_name = "",
      invitee_email = "",
      company_name = "",
      notes = "",
      contact_id = null,
      company_id = null,
      deal_id = null,
      owner_id = 1
    } = req.body ?? {};
    if (!title?.trim() || !start_time) {
      res.status(400).json({ error: "Meeting title and start_time are required" });
      return;
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const computedEnd = end_time || new Date(new Date(start_time).getTime() + 30 * 60 * 1e3).toISOString();
    let resolvedContactId = contact_id ? Number(contact_id) : null;
    let resolvedCompanyId = company_id ? Number(company_id) : null;
    if (!resolvedContactId && invitee_email?.trim()) {
      const upserted = upsertCompanyAndContact(db, {
        email: invitee_email,
        fullName: invitee_name,
        companyName: company_name,
        source: "Manual Meeting",
        targetLifecycle: "sql",
        targetLeadStatus: "connected",
        ownerId: Number(owner_id) || 1
      });
      resolvedContactId = upserted.contactId;
      resolvedCompanyId = resolvedCompanyId ?? upserted.companyId;
    }
    const result = db.prepare(
      `INSERT INTO meetings
          (title, event_type, status, start_time, end_time, timezone, meeting_url, source, invitee_name, invitee_email, notes, contact_id, company_id, deal_id, owner_id, created_at, updated_at)
         VALUES (?, ?, 'scheduled', ?, ?, ?, ?, 'manual', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      String(title).trim(),
      String(event_type).trim(),
      start_time,
      computedEnd,
      timezone,
      String(meeting_url).trim(),
      String(invitee_name).trim(),
      String(invitee_email).trim().toLowerCase(),
      String(notes).trim(),
      resolvedContactId,
      resolvedCompanyId,
      deal_id ? Number(deal_id) : null,
      Number(owner_id) || 1,
      now,
      now
    );
    const id = Number(result.lastInsertRowid);
    db.prepare(
      `INSERT INTO activities (type, subject, body, contact_id, company_id, deal_id, owner_id, created_at)
       VALUES ('meeting', ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `Meeting Scheduled: ${String(title).trim()}`,
      notes ? String(notes).trim() : `Scheduled for ${new Date(start_time).toLocaleString("en-US")}.`,
      resolvedContactId,
      resolvedCompanyId,
      deal_id ? Number(deal_id) : null,
      Number(owner_id) || 1,
      now
    );
    const created = db.prepare(
      `SELECT m.*, (c.first_name || ' ' || c.last_name) as contact_name,
                c.lifecycle_stage as contact_lifecycle, c.lead_status as contact_lead_status,
                co.name as company_name, d.title as deal_title, o.name as owner_name, o.avatar_color as owner_color
         FROM meetings m
         LEFT JOIN contacts c ON c.id = m.contact_id
         LEFT JOIN companies co ON co.id = m.company_id
         LEFT JOIN deals d ON d.id = m.deal_id
         LEFT JOIN owners o ON o.id = m.owner_id
         WHERE m.id = ?`
    ).get(id);
    res.status(201).json(created);
  });
  router.patch("/meetings/:id", (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare("SELECT * FROM meetings WHERE id = ?").get(id);
    if (!existing) {
      res.status(404).json({ error: "Meeting not found" });
      return;
    }
    const b = req.body ?? {};
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const nextStatus = b.status ?? existing.status;
    const nextNotes = b.notes !== void 0 ? String(b.notes).trim() : existing.notes;
    db.prepare(
      `UPDATE meetings
       SET title = ?, status = ?, start_time = ?, end_time = ?, meeting_url = ?, notes = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      b.title !== void 0 ? String(b.title).trim() : existing.title,
      nextStatus,
      b.start_time ?? existing.start_time,
      b.end_time ?? existing.end_time,
      b.meeting_url !== void 0 ? String(b.meeting_url).trim() : existing.meeting_url,
      nextNotes,
      now,
      id
    );
    if (nextStatus !== existing.status) {
      db.prepare(
        `INSERT INTO activities (type, subject, body, contact_id, company_id, deal_id, owner_id, created_at)
         VALUES ('meeting', ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        `Meeting marked ${String(nextStatus).replace("_", " ")}: ${existing.title}`,
        nextNotes || `Status updated from ${existing.status} to ${nextStatus}.`,
        existing.contact_id,
        existing.company_id,
        existing.deal_id,
        req.auth?.user?.id ?? existing.owner_id ?? 1,
        now
      );
      if (nextStatus === "completed" && existing.contact_id) {
        db.prepare(`UPDATE contacts SET lead_status = 'open_deal', updated_at = ? WHERE id = ?`).run(
          now,
          existing.contact_id
        );
      }
    }
    const updated = db.prepare(
      `SELECT m.*, (c.first_name || ' ' || c.last_name) as contact_name,
                c.lifecycle_stage as contact_lifecycle, c.lead_status as contact_lead_status,
                co.name as company_name, d.title as deal_title, o.name as owner_name, o.avatar_color as owner_color
         FROM meetings m
         LEFT JOIN contacts c ON c.id = m.contact_id
         LEFT JOIN companies co ON co.id = m.company_id
         LEFT JOIN deals d ON d.id = m.deal_id
         LEFT JOIN owners o ON o.id = m.owner_id
         WHERE m.id = ?`
    ).get(id);
    res.json(updated);
  });
  router.delete("/meetings/:id", (req, res) => {
    const id = Number(req.params.id);
    const info = db.prepare("DELETE FROM meetings WHERE id = ?").run(id);
    if (info.changes === 0) {
      res.status(404).json({ error: "Meeting not found" });
      return;
    }
    res.json({ deleted: true, id });
  });
  router.post("/webhooks/calendly", webhookLimiter, (req, res) => {
    const calConfig = getIntegrationConfig(db, "calendly");
    const signingKey = calConfig.webhook_signing_key || calConfig.api_key || "";
    const calSigHeader = String(req.headers["calendly-webhook-signature"] ?? "");
    let authorized = isTokenAuthorized(req, db);
    if (!authorized && signingKey && calSigHeader) {
      const parts = Object.fromEntries(
        calSigHeader.split(",").map((p) => {
          const [k, v] = p.split("=");
          return [k?.trim(), v?.trim()];
        })
      );
      if (parts.t && parts.v1) {
        const expected = crypto3.createHmac("sha256", signingKey).update(`${parts.t}.${JSON.stringify(req.body ?? {})}`).digest("hex");
        if (expected.length === parts.v1.length && crypto3.timingSafeEqual(Buffer.from(expected), Buffer.from(parts.v1))) {
          authorized = true;
        }
      }
    }
    if (!authorized) {
      res.status(401).json({
        error: "Unauthorized Calendly webhook. Pass X-Webhook-Token, Bearer API key, or valid Calendly-Webhook-Signature."
      });
      return;
    }
    const body = req.body ?? {};
    const eventName = body.event === "invitee.canceled" ? "invitee.canceled" : "invitee.created";
    const payload = body.payload ?? body;
    const scheduledEvent = payload.scheduled_event ?? {};
    const inviteeEmail = String(payload.email ?? body.email ?? "").trim();
    const inviteeName = String(payload.name ?? body.name ?? "").trim();
    if (!inviteeEmail) {
      res.status(400).json({ error: "Invitee email is required in Calendly payload" });
      return;
    }
    let companyName = String(payload.company ?? body.company ?? "").trim();
    let notes = String(payload.notes ?? body.notes ?? "").trim();
    if (Array.isArray(payload.questions_and_answers)) {
      const qaLines = [];
      for (const qa of payload.questions_and_answers) {
        if (qa.question && qa.answer) {
          qaLines.push(`${qa.question}: ${qa.answer}`);
          if (!companyName && /company|organization|business/i.test(qa.question)) {
            companyName = String(qa.answer).trim();
          }
        }
      }
      if (!notes && qaLines.length > 0) notes = qaLines.join("\n");
    }
    const startTime = scheduledEvent.start_time || payload.start_time || new Date(Date.now() + 24 * 3600 * 1e3).toISOString();
    const endTime = scheduledEvent.end_time || payload.end_time || new Date(new Date(startTime).getTime() + 30 * 60 * 1e3).toISOString();
    const eventTitle = scheduledEvent.name || payload.event_title || `${companyName || inviteeName || inviteeEmail} \u2014 Calendly Discovery Call`;
    const meetingUrl = scheduledEvent.location?.join_url || payload.meeting_url || "";
    const externalId = String(payload.uri ?? scheduledEvent.uri ?? body.external_id ?? "");
    const ingested = ingestCalendlyEvent(db, {
      eventType: eventName,
      inviteeName: inviteeName || inviteeEmail.split("@")[0],
      inviteeEmail,
      companyName,
      eventTitle,
      eventKind: scheduledEvent.name || "Calendly Discovery (30m)",
      startTime,
      endTime,
      timezone: String(payload.timezone ?? "America/Los_Angeles"),
      meetingUrl,
      externalId,
      notes
    });
    logAudit(db, {
      actorName: "Calendly Webhook",
      action: `calendly.${eventName}`,
      resourceType: "meeting",
      resourceId: ingested.meeting.id,
      details: `${eventName} for ${inviteeEmail} -> Contact #${ingested.contactId}`,
      ipAddress: req.ip || ""
    });
    res.status(eventName === "invitee.created" ? 201 : 200).json(ingested);
  });
  router.post("/calendly/simulate-booking", (req, res) => {
    const b = req.body ?? {};
    const inviteeName = String(b.name ?? "Liam Mercer").trim() || "Liam Mercer";
    const inviteeEmail = String(b.email ?? "").trim() || `liam.mercer+${Math.floor(Date.now() / 1e3) % 1e4}@vanguardai.io`;
    const companyName = String(b.company ?? "Vanguard AI Systems").trim();
    const eventKind = String(b.event_type ?? "Lead Generation Discovery (30m)").trim();
    const startTime = b.start_time || new Date(Date.now() + 26 * 3600 * 1e3).toISOString();
    const endTime = new Date(new Date(startTime).getTime() + 30 * 60 * 1e3).toISOString();
    const ingested = ingestCalendlyEvent(db, {
      eventType: "invitee.created",
      inviteeName,
      inviteeEmail,
      companyName,
      eventTitle: `${companyName || inviteeName} \u2014 ${eventKind}`,
      eventKind,
      startTime,
      endTime,
      meetingUrl: "https://meet.google.com/cal-sync-live",
      externalId: `cal_sim_${Date.now()}`,
      notes: String(b.notes ?? "").trim() || "Booked via Calendly lead-gen page. Looking to automate outbound prospecting and meeting follow-ups.",
      ownerId: req.auth?.user?.id ?? 1
    });
    logAudit(db, {
      actorId: req.auth?.user?.id ?? 1,
      actorName: req.auth?.user?.name ?? "Admin",
      action: "calendly.booking_ingested",
      resourceType: "meeting",
      resourceId: ingested.meeting.id,
      details: `Populated meeting, contact (${inviteeEmail}), company, and deal from Calendly`,
      ipAddress: req.ip || ""
    });
    res.status(201).json(ingested);
  });
  router.post("/calendly/sync", async (req, res) => {
    const cfg = getIntegrationConfig(db, "calendly");
    const token = cfg.api_key || cfg.personal_access_token || String(req.body?.api_key ?? "").trim();
    if (!token) {
      res.status(400).json({
        error: "No Calendly Personal Access Token saved yet. Add your Calendly API token in Calendly Setup (or use the Calendly Webhook URL)."
      });
      return;
    }
    try {
      const meRes = await fetch("https://api.calendly.com/users/me", {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!meRes.ok) {
        res.status(400).json({ error: `Calendly API rejected token (HTTP ${meRes.status})` });
        return;
      }
      const meJson = await meRes.json();
      const userUri = meJson.resource?.uri;
      if (!userUri) {
        res.status(400).json({ error: "Unable to read Calendly user URI" });
        return;
      }
      const eventsRes = await fetch(
        `https://api.calendly.com/scheduled_events?user=${encodeURIComponent(userUri)}&status=active&count=20`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      const eventsJson = await eventsRes.json();
      let synced = 0;
      for (const ev of eventsJson.collection ?? []) {
        const invRes = await fetch(`${ev.uri}/invitees`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        const invJson = await invRes.json();
        for (const inv of invJson.collection ?? []) {
          ingestCalendlyEvent(db, {
            eventType: "invitee.created",
            inviteeName: inv.name,
            inviteeEmail: inv.email,
            eventTitle: ev.name,
            eventKind: ev.name,
            startTime: ev.start_time,
            endTime: ev.end_time,
            timezone: inv.timezone,
            meetingUrl: ev.location?.join_url || "",
            externalId: inv.uri,
            ownerId: req.auth?.user?.id ?? 1
          });
          synced++;
        }
      }
      res.json({ synced, message: `Synced ${synced} live Calendly bookings into PulseCRM` });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : "Failed to reach Calendly API"
      });
    }
  });
  router.get("/emails", (req, res) => {
    const folder = String(req.query.folder ?? "all").trim();
    const search = String(req.query.search ?? "").trim();
    const contactId = req.query.contactId ? Number(req.query.contactId) : null;
    const clauses = [];
    const params = [];
    if (folder === "inbox" || folder === "sent") {
      clauses.push("e.folder = ?");
      params.push(folder);
    } else if (folder === "unread") {
      clauses.push(`e.folder = 'inbox' AND e.is_read = 0`);
    }
    if (contactId) {
      clauses.push("e.contact_id = ?");
      params.push(contactId);
    }
    if (search) {
      clauses.push(
        "(e.subject LIKE ? OR e.body LIKE ? OR e.from_email LIKE ? OR e.to_email LIKE ? OR e.from_name LIKE ? OR co.name LIKE ?)"
      );
      const like = `%${search}%`;
      params.push(like, like, like, like, like, like);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = db.prepare(
      `SELECT e.*,
                (c.first_name || ' ' || c.last_name) as contact_name,
                c.lifecycle_stage as contact_lifecycle,
                c.lead_status as contact_lead_status,
                co.name as company_name,
                d.title as deal_title,
                o.name as owner_name
         FROM emails e
         LEFT JOIN contacts c ON c.id = e.contact_id
         LEFT JOIN companies co ON co.id = e.company_id
         LEFT JOIN deals d ON d.id = e.deal_id
         LEFT JOIN owners o ON o.id = e.owner_id
         ${where}
         ORDER BY e.sent_at DESC`
    ).all(...params);
    res.json(rows);
  });
  router.post("/emails/send", async (req, res) => {
    const {
      to_email,
      to_name = "",
      subject,
      body = "",
      contact_id = null,
      company_id = null,
      deal_id = null,
      thread_id = "",
      owner_id = 1
    } = req.body ?? {};
    if (!to_email?.trim() || !subject?.trim()) {
      res.status(400).json({ error: "Recipient to_email and subject are required" });
      return;
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const senderOwnerId = req.auth?.user?.id ?? (Number(owner_id) || 1);
    const owner = db.prepare("SELECT id, name, email FROM owners WHERE id = ?").get(senderOwnerId);
    const fromEmail = owner?.email ?? "rubbas@pulsecrm.io";
    const fromName = owner?.name ?? "PulseCRM Team";
    let resolvedContactId = contact_id ? Number(contact_id) : null;
    let resolvedCompanyId = company_id ? Number(company_id) : null;
    if (!resolvedContactId) {
      const upserted = upsertCompanyAndContact(db, {
        email: to_email,
        fullName: to_name,
        source: "Outbound Email",
        targetLifecycle: "lead",
        targetLeadStatus: "in_progress",
        ownerId: senderOwnerId
      });
      resolvedContactId = upserted.contactId;
      resolvedCompanyId = resolvedCompanyId ?? upserted.companyId;
    }
    let deliveryNote = "sent";
    const mailCfg = getIntegrationConfig(db, "gmail");
    if (mailCfg.resend_api_key && mailCfg.resend_api_key.startsWith("re_")) {
      try {
        const resendRes = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${mailCfg.resend_api_key}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            from: `${fromName} <${fromEmail}>`,
            to: [String(to_email).trim().toLowerCase()],
            subject: String(subject).trim(),
            text: String(body)
          })
        });
        if (resendRes.ok) deliveryNote = "delivered";
      } catch {
      }
    }
    const snippet = String(body).replace(/\s+/g, " ").trim().slice(0, 140);
    const resolvedThread = thread_id || `thr_${Date.now()}`;
    const insertRes = db.prepare(
      `INSERT INTO emails
          (direction, folder, status, from_email, from_name, to_email, to_name, subject, body, snippet, thread_id, provider, is_read, contact_id, company_id, deal_id, owner_id, sent_at, created_at)
         VALUES ('outbound', 'sent', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'gmail', 1, ?, ?, ?, ?, ?, ?)`
    ).run(
      deliveryNote,
      fromEmail,
      fromName,
      String(to_email).trim().toLowerCase(),
      String(to_name).trim() || String(to_email).split("@")[0],
      String(subject).trim(),
      String(body).trim(),
      snippet,
      resolvedThread,
      resolvedContactId,
      resolvedCompanyId,
      deal_id ? Number(deal_id) : null,
      senderOwnerId,
      now,
      now
    );
    const emailId = Number(insertRes.lastInsertRowid);
    db.prepare(
      `INSERT INTO activities (type, subject, body, contact_id, company_id, deal_id, owner_id, created_at)
       VALUES ('email', ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `Email Sent: ${String(subject).trim()}`,
      snippet || `Sent email to ${to_email}`,
      resolvedContactId,
      resolvedCompanyId,
      deal_id ? Number(deal_id) : null,
      senderOwnerId,
      now
    );
    const created = db.prepare(
      `SELECT e.*, (c.first_name || ' ' || c.last_name) as contact_name,
                c.lifecycle_stage as contact_lifecycle, c.lead_status as contact_lead_status,
                co.name as company_name, d.title as deal_title, o.name as owner_name
         FROM emails e
         LEFT JOIN contacts c ON c.id = e.contact_id
         LEFT JOIN companies co ON co.id = e.company_id
         LEFT JOIN deals d ON d.id = e.deal_id
         LEFT JOIN owners o ON o.id = e.owner_id
         WHERE e.id = ?`
    ).get(emailId);
    res.status(201).json(created);
  });
  router.patch("/emails/:id", (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare("SELECT * FROM emails WHERE id = ?").get(id);
    if (!existing) {
      res.status(404).json({ error: "Email not found" });
      return;
    }
    const nextRead = req.body?.is_read !== void 0 ? req.body.is_read ? 1 : 0 : existing.is_read;
    db.prepare("UPDATE emails SET is_read = ? WHERE id = ?").run(nextRead, id);
    res.json({ id, is_read: nextRead });
  });
  router.delete("/emails/:id", (req, res) => {
    const id = Number(req.params.id);
    const info = db.prepare("DELETE FROM emails WHERE id = ?").run(id);
    if (info.changes === 0) {
      res.status(404).json({ error: "Email not found" });
      return;
    }
    res.json({ deleted: true, id });
  });
  router.post("/webhooks/mail/inbound", webhookLimiter, (req, res) => {
    if (!isTokenAuthorized(req, db)) {
      res.status(401).json({
        error: "Invalid or missing X-Webhook-Token or Bearer API key for inbound mail sync"
      });
      return;
    }
    const b = req.body ?? {};
    const fromEmail = String(b.from_email ?? b.from ?? b.sender ?? "").trim();
    const fromName = String(b.from_name ?? "").trim();
    const toEmail = String(b.to_email ?? b.to ?? "rubbas@pulsecrm.io").trim();
    const subject = String(b.subject ?? "(No Subject)").trim();
    const bodyText = String(b.body ?? b.text ?? b.TextBody ?? "").trim();
    const provider = String(b.provider ?? "gmail").trim();
    if (!fromEmail) {
      res.status(400).json({ error: "from_email is required" });
      return;
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const upserted = upsertCompanyAndContact(db, {
      email: fromEmail,
      fullName: fromName,
      companyName: b.company,
      source: "Inbound Email",
      targetLifecycle: "mql",
      targetLeadStatus: "connected",
      ownerId: 1
    });
    const snippet = bodyText.replace(/\s+/g, " ").slice(0, 140);
    const emailRes = db.prepare(
      `INSERT INTO emails
          (direction, folder, status, from_email, from_name, to_email, to_name, subject, body, snippet, thread_id, provider, is_read, contact_id, company_id, owner_id, sent_at, created_at)
         VALUES ('inbound', 'inbox', 'received', ?, ?, ?, 'Rubbas Yar Khan', ?, ?, ?, ?, ?, 0, ?, ?, 1, ?, ?)`
    ).run(
      fromEmail.toLowerCase(),
      fromName || fromEmail.split("@")[0],
      toEmail.toLowerCase(),
      subject,
      bodyText,
      snippet,
      String(b.thread_id ?? `thr_${Date.now()}`),
      provider,
      upserted.contactId,
      upserted.companyId,
      now,
      now
    );
    const emailId = Number(emailRes.lastInsertRowid);
    db.prepare(
      `INSERT INTO activities (type, subject, body, contact_id, company_id, owner_id, created_at)
       VALUES ('email', ?, ?, ?, ?, 1, ?)`
    ).run(
      `Inbound Email: ${subject}`,
      snippet || `Received email from ${fromEmail}`,
      upserted.contactId,
      upserted.companyId,
      now
    );
    db.prepare(
      `UPDATE integrations SET sync_count = sync_count + 1, last_synced_at = ?, updated_at = ? WHERE slug = 'gmail'`
    ).run(now, now);
    autoStopContactSequences(db, upserted.contactId, "they replied via email");
    logAudit(db, {
      actorName: `Mail Sync (${provider})`,
      action: "mail.inbound_synced",
      resourceType: "email",
      resourceId: emailId,
      details: `Synced inbound email from ${fromEmail} -> Contact #${upserted.contactId}`,
      ipAddress: req.ip || ""
    });
    const created = db.prepare(
      `SELECT e.*, (c.first_name || ' ' || c.last_name) as contact_name,
                c.lifecycle_stage as contact_lifecycle, c.lead_status as contact_lead_status,
                co.name as company_name, o.name as owner_name
         FROM emails e
         LEFT JOIN contacts c ON c.id = e.contact_id
         LEFT JOIN companies co ON co.id = e.company_id
         LEFT JOIN owners o ON o.id = e.owner_id
         WHERE e.id = ?`
    ).get(emailId);
    res.status(201).json({ email: created, contactCreated: upserted.contactCreated });
  });
  router.post("/emails/simulate-inbound", (req, res) => {
    const b = req.body ?? {};
    const fromEmail = String(b.from_email ?? "").trim() || `maya.kessler+${Math.floor(Date.now() / 1e3) % 1e4}@orbitalcloud.io`;
    const fromName = String(b.from_name ?? "Maya Kessler").trim();
    const company = String(b.company ?? "Orbital Cloud Labs").trim();
    const subject = String(b.subject ?? "").trim() || "Interested in Enterprise Lead-Gen CRM Demo";
    const body = String(b.body ?? "").trim() || "Hi team,\n\nWe saw PulseCRM and want to connect our Calendly links and Gmail inbox for our 12-person outbound sales team. Can we book a quick call this week?\n\nBest,\nMaya Kessler\nHead of Growth, Orbital Cloud Labs";
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const upserted = upsertCompanyAndContact(db, {
      email: fromEmail,
      fullName: fromName,
      companyName: company,
      source: "Inbound Email",
      targetLifecycle: "mql",
      targetLeadStatus: "connected",
      ownerId: req.auth?.user?.id ?? 1
    });
    const snippet = body.replace(/\s+/g, " ").slice(0, 140);
    const emailRes = db.prepare(
      `INSERT INTO emails
          (direction, folder, status, from_email, from_name, to_email, to_name, subject, body, snippet, thread_id, provider, is_read, contact_id, company_id, owner_id, sent_at, created_at)
         VALUES ('inbound', 'inbox', 'received', ?, ?, 'rubbas@pulsecrm.io', 'Rubbas Yar Khan', ?, ?, ?, ?, 'gmail', 0, ?, ?, ?, ?, ?)`
    ).run(
      fromEmail.toLowerCase(),
      fromName,
      subject,
      body,
      snippet,
      `thr_sim_${Date.now()}`,
      upserted.contactId,
      upserted.companyId,
      req.auth?.user?.id ?? 1,
      now,
      now
    );
    const emailId = Number(emailRes.lastInsertRowid);
    db.prepare(
      `INSERT INTO activities (type, subject, body, contact_id, company_id, owner_id, created_at)
       VALUES ('email', ?, ?, ?, ?, ?, ?)`
    ).run(
      `Inbound Email: ${subject}`,
      snippet,
      upserted.contactId,
      upserted.companyId,
      req.auth?.user?.id ?? 1,
      now
    );
    const created = db.prepare(
      `SELECT e.*, (c.first_name || ' ' || c.last_name) as contact_name,
                c.lifecycle_stage as contact_lifecycle, c.lead_status as contact_lead_status,
                co.name as company_name, o.name as owner_name
         FROM emails e
         LEFT JOIN contacts c ON c.id = e.contact_id
         LEFT JOIN companies co ON co.id = e.company_id
         LEFT JOIN owners o ON o.id = e.owner_id
         WHERE e.id = ?`
    ).get(emailId);
    res.status(201).json({ email: created, contactCreated: upserted.contactCreated });
  });
  return router;
}

// server/routes.ts
import express5 from "express";

// shared/leadTrackingConstants.ts
var FORM_SOURCES = ["landing_page", "contact_page"];
var CLIENT_TYPE_OPTIONS = ["Business Owner", "Accounting Firm"];
var BOOKS_BEHIND_OPTIONS = ["Yes", "No"];
var CURRENT_SOFTWARE_OPTIONS = [
  "Wave",
  "Zoho Books",
  "FreshBooks",
  "Sage",
  "QuickBooks Online",
  "QuickBooks Desktop",
  "Xero",
  "Other/not sure"
];
var PRIMARY_SERVICE_OPTIONS = [
  "Monthly bookkeeping",
  "Cleanup & catch-up",
  "Payroll support",
  "Tax support & year-end records",
  "White-label accounting",
  "Dedicated accounting staff",
  "Other"
];

// server/seed.ts
import crypto4 from "node:crypto";
function daysFromToday(offsetDays) {
  const d = /* @__PURE__ */ new Date();
  d.setDate(d.getDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}
function isoHoursAgo(hoursAgo) {
  const d = new Date(Date.now() - hoursAgo * 3600 * 1e3);
  return d.toISOString();
}
function isoHoursFromNow(hoursFromNow) {
  const d = new Date(Date.now() + hoursFromNow * 3600 * 1e3);
  return d.toISOString();
}
function monthsAgoDate(monthsAgo, day = 15) {
  const d = /* @__PURE__ */ new Date();
  d.setMonth(d.getMonth() - monthsAgo);
  d.setDate(Math.min(day, 28));
  return d.toISOString().slice(0, 10);
}
var HUBSPOT_INTEGRATIONS = [
  [
    "gmail",
    "Gmail & Google Workspace",
    "email_calendar",
    "Two-way inbox sync, automatic contact email logging, and open/click tracking directly on CRM timelines.",
    "oauth2",
    "connected",
    JSON.stringify({ account_email: "rubbas@pulsecrm.io", sync_direction: "two_way" }),
    18
  ],
  [
    "google_calendar",
    "Google Calendar",
    "email_calendar",
    "Sync customer meetings automatically to contact & deal timelines and share booking availability.",
    "oauth2",
    "disconnected",
    "{}",
    0
  ],
  [
    "microsoft_365",
    "Microsoft 365 / Outlook",
    "email_calendar",
    "Connect Outlook email and Exchange calendars for enterprise sales rep activity capture.",
    "oauth2",
    "disconnected",
    "{}",
    0
  ],
  [
    "calendly",
    "Calendly",
    "email_calendar",
    "Auto-create contacts, schedule meetings, and log discovery calls whenever a prospect books time.",
    "webhook",
    "disconnected",
    "{}",
    0
  ],
  [
    "slack",
    "Slack",
    "messaging",
    "Send real-time channel alerts when deals move to Contract Sent, close won, or urgent tickets arrive.",
    "webhook",
    "connected",
    JSON.stringify({ channel: "#revenue-alerts", events: "deal.stage_changed,ticket.urgent" }),
    24
  ],
  [
    "zoom",
    "Zoom Meetings",
    "messaging",
    "Auto-attach Zoom video links to CRM meetings and log call attendance on contact records.",
    "oauth2",
    "disconnected",
    "{}",
    0
  ],
  [
    "twilio",
    "Twilio SMS & Voice",
    "messaging",
    "Send SMS follow-ups, record outbound sales calls, and log transcripts directly to contact timelines.",
    "api_key",
    "disconnected",
    "{}",
    0
  ],
  [
    "stripe",
    "Stripe Billing",
    "commerce",
    "Sync subscription MRR, customer invoices, and failed payment alerts directly to Company accounts.",
    "api_key",
    "connected",
    JSON.stringify({ mode: "live", sync_invoices: "true" }),
    12
  ],
  [
    "shopify",
    "Shopify",
    "commerce",
    "Import e-commerce customers, orders, lifetime value (LTV), and abandoned cart triggers.",
    "oauth2",
    "disconnected",
    "{}",
    0
  ],
  [
    "docusign",
    "DocuSign eSignature",
    "commerce",
    "Send MSA/order forms automatically when deals reach Contract Sent and track signature status.",
    "oauth2",
    "disconnected",
    "{}",
    0
  ],
  [
    "typeform",
    "Typeform",
    "marketing",
    "Map interactive form submissions directly into CRM Contacts with source attribution and MQL routing.",
    "webhook",
    "disconnected",
    "{}",
    0
  ],
  [
    "google_ads",
    "Google Ads",
    "marketing",
    "Sync lead form extensions, campaign UTM attribution, and closed-won offline conversion events.",
    "oauth2",
    "disconnected",
    "{}",
    0
  ],
  [
    "linkedin_ads",
    "LinkedIn Ads",
    "marketing",
    "Capture B2B Lead Gen Forms automatically and sync CRM lifecycle stages back to matched audiences.",
    "oauth2",
    "disconnected",
    "{}",
    0
  ],
  [
    "zapier",
    "Zapier & Make",
    "developer",
    "Connect PulseCRM to 6,000+ apps using scoped REST API keys and HMAC-signed outbound webhooks.",
    "api_key",
    "disconnected",
    "{}",
    0
  ],
  [
    "jira",
    "Jira Software",
    "developer",
    "Escalate Service Hub support tickets into Jira engineering issues with synced status updates.",
    "oauth2",
    "disconnected",
    "{}",
    0
  ],
  [
    "github",
    "GitHub",
    "developer",
    "Link engineering issues, pull requests, and customer release milestones to accounts and tickets.",
    "oauth2",
    "disconnected",
    "{}",
    0
  ],
  [
    "whatsapp",
    "WhatsApp Business Cloud",
    "messaging",
    "Capture inbound WhatsApp lead inquiries, send template follow-ups, and log chats on Contact timelines.",
    "api_key",
    "disconnected",
    "{}",
    0
  ],
  [
    "microsoft_teams",
    "Microsoft Teams",
    "messaging",
    "Broadcast instant deal-won, Calendly booking, and hot-lead notifications to Microsoft Teams channels.",
    "webhook",
    "disconnected",
    "{}",
    0
  ],
  [
    "apollo",
    "Apollo.io Lead Enrichment",
    "marketing",
    "Sync verified B2B emails, direct phone numbers, job titles, and outbound prospect lists.",
    "api_key",
    "disconnected",
    "{}",
    0
  ],
  [
    "linkedin_sales_nav",
    "LinkedIn Sales Navigator",
    "marketing",
    "Import target decision-makers, InMail activity, and account buying signals straight into Contacts.",
    "oauth2",
    "disconnected",
    "{}",
    0
  ],
  [
    "clearbit_clay",
    "Clay & Clearbit Enrichment",
    "marketing",
    "Auto-enrich inbound leads with company headcount, revenue, tech stack, and funding rounds.",
    "webhook",
    "disconnected",
    "{}",
    0
  ],
  [
    "meta_lead_ads",
    "Meta (Facebook & Instagram) Lead Ads",
    "marketing",
    "Ingest Facebook & Instagram Lead Ad submissions in real time with automatic MQL lead scoring.",
    "webhook",
    "disconnected",
    "{}",
    0
  ],
  [
    "quickbooks",
    "QuickBooks Online",
    "commerce",
    "Convert accepted CRM Quotes into QuickBooks invoices and sync customer payment status.",
    "oauth2",
    "disconnected",
    "{}",
    0
  ],
  [
    "zendesk_intercom",
    "Intercom & Zendesk",
    "developer",
    "Sync live website chat conversations and support tickets onto unified 3-column Contact timelines.",
    "api_key",
    "disconnected",
    "{}",
    0
  ]
];
function ensureWorkspaceSettings(db) {
  const hasToken = db.prepare(`SELECT value FROM workspace_settings WHERE key = 'inbound_webhook_token'`).get();
  if (!hasToken) {
    setWorkspaceSetting(
      db,
      "inbound_webhook_token",
      `inb_${crypto4.randomBytes(16).toString("hex")}`
    );
  }
  const hasMetaVerify = db.prepare(`SELECT value FROM workspace_settings WHERE key = 'meta_verify_token'`).get();
  if (!hasMetaVerify) {
    setWorkspaceSetting(
      db,
      "meta_verify_token",
      `meta_verify_${crypto4.randomBytes(12).toString("hex")}`
    );
  }
  const hasEnforce = db.prepare(`SELECT value FROM workspace_settings WHERE key = 'enforce_auth'`).get();
  if (!hasEnforce) {
    setWorkspaceSetting(db, "enforce_auth", "0");
  }
}
function initializeCleanWorkspace(db, force = false) {
  if (force) {
    db.exec("PRAGMA foreign_keys = OFF;");
    db.exec(`
      DELETE FROM quotes;
      DELETE FROM products;
      DELETE FROM sequence_enrollments;
      DELETE FROM sequences;
      DELETE FROM lead_forms;
      DELETE FROM emails;
      DELETE FROM meetings;
      DELETE FROM webhook_deliveries;
      DELETE FROM webhooks;
      DELETE FROM integrations;
      DELETE FROM audit_logs;
      DELETE FROM api_keys;
      DELETE FROM sessions;
      DELETE FROM workflow_runs;
      DELETE FROM workflows;
      DELETE FROM campaigns;
      DELETE FROM activities;
      DELETE FROM tasks;
      DELETE FROM tickets;
      DELETE FROM deals;
      DELETE FROM contact_attributions;
      DELETE FROM contacts;
      DELETE FROM companies;
      DELETE FROM pipeline_stages;
      DELETE FROM owners;
      DELETE FROM sqlite_sequence;
    `);
    db.exec("PRAGMA foreign_keys = ON;");
  }
  ensureWorkspaceSettings(db);
  const existingOwners = db.prepare("SELECT COUNT(*) as c FROM owners").get().c;
  if (existingOwners === 0) {
    const defaultHash = hashPassword("demo1234");
    db.prepare(
      "INSERT INTO owners (name, email, role, avatar_color, password_hash, rbac_role) VALUES (?, ?, ?, ?, ?, ?)"
    ).run("Rubbas Yar Khan", "rubbas@pulsecrm.io", "Workspace Admin", "#ff5c35", defaultHash, "admin");
  }
  const existingStages = db.prepare("SELECT COUNT(*) as c FROM pipeline_stages").get().c;
  if (existingStages === 0) {
    const insertStage = db.prepare(
      "INSERT INTO pipeline_stages (key, label, probability, sort_order, color) VALUES (?, ?, ?, ?, ?)"
    );
    const stages = [
      ["appointment_scheduled", "Appointment Scheduled", 20, 1, "#516f90"],
      ["qualified_to_buy", "Qualified to Buy", 40, 2, "#0091ae"],
      ["presentation_scheduled", "Presentation Scheduled", 60, 3, "#007a8c"],
      ["decision_maker_bought_in", "Decision Maker Bought-In", 80, 4, "#d97706"],
      ["contract_sent", "Contract Sent", 90, 5, "#ff5c35"],
      ["closed_won", "Closed Won", 100, 6, "#00a47c"],
      ["closed_lost", "Closed Lost", 0, 7, "#c9372c"]
    ];
    for (const s of stages) insertStage.run(...s);
  }
  const existingIntegrations = db.prepare("SELECT COUNT(*) as c FROM integrations").get().c;
  if (existingIntegrations < HUBSPOT_INTEGRATIONS.length) {
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const insertInt = db.prepare(`
      INSERT OR IGNORE INTO integrations
        (slug, name, category, description, auth_type, status, config_json, sync_count, last_synced_at, connected_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'disconnected', '{}', 0, NULL, NULL, ?)
    `);
    for (const [slug, name, category, description, authType] of HUBSPOT_INTEGRATIONS) {
      insertInt.run(slug, name, category, description, authType, now);
    }
  }
}
function ensureSecurityAndIntegrationsSeeded(db) {
  ensureWorkspaceSettings(db);
  const ownersWithoutPwd = db.prepare(`SELECT id, email FROM owners WHERE password_hash = '' OR password_hash IS NULL`).all();
  if (ownersWithoutPwd.length > 0) {
    const defaultHash = hashPassword("demo1234");
    const updateOwner = db.prepare(
      `UPDATE owners SET password_hash = ?, rbac_role = ? WHERE id = ?`
    );
    for (const o of ownersWithoutPwd) {
      const rbac = o.id === 1 ? "admin" : o.id <= 3 ? "manager" : "rep";
      updateOwner.run(defaultHash, rbac, o.id);
    }
  }
  const existingIntegrations = db.prepare("SELECT COUNT(*) as c FROM integrations").get().c;
  if (existingIntegrations < HUBSPOT_INTEGRATIONS.length) {
    const insertInt = db.prepare(`
      INSERT OR IGNORE INTO integrations
        (slug, name, category, description, auth_type, status, config_json, sync_count, last_synced_at, connected_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const [slug, name, category, description, authType, status, configJson, syncCount] of HUBSPOT_INTEGRATIONS) {
      const syncedAt = status === "connected" ? isoHoursAgo(1) : null;
      const connectedAt = status === "connected" ? isoHoursAgo(48) : null;
      insertInt.run(
        slug,
        name,
        category,
        description,
        authType,
        status,
        configJson,
        syncCount,
        syncedAt,
        connectedAt,
        isoHoursAgo(1)
      );
    }
  }
  const existingWebhooks = db.prepare("SELECT COUNT(*) as c FROM webhooks").get().c;
  if (existingWebhooks === 0) {
    const secret = generateWebhookSecret();
    const res = db.prepare(
      `INSERT INTO webhooks (name, target_url, events, signing_secret, is_active, delivery_count, last_status, last_triggered_at, created_at)
         VALUES (?, ?, ?, ?, 1, 2, 200, ?, ?)`
    ).run(
      "RevOps Event Stream (Zapier)",
      "https://hooks.zapier.com/hooks/catch/pulsecrm-demo/",
      "contact.created,deal.stage_changed,ticket.created",
      secret,
      isoHoursAgo(2),
      isoHoursAgo(72)
    );
    const whId = Number(res.lastInsertRowid);
    const insertDel = db.prepare(
      `INSERT INTO webhook_deliveries (webhook_id, event_name, payload_summary, signature, status_code, success, response_note, delivered_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    insertDel.run(
      whId,
      "deal.stage_changed",
      "Meridian Enterprise CRM Rollout -> Contract Sent ($185,000)",
      "sha256=demo_verified_signature",
      200,
      1,
      "Delivered (200 OK)",
      isoHoursAgo(2)
    );
    insertDel.run(
      whId,
      "contact.created",
      "Nadia Bennani (nadia@helioshealth.io)",
      "sha256=demo_verified_signature",
      200,
      1,
      "Delivered (200 OK)",
      isoHoursAgo(18)
    );
  }
  const existingAudit = db.prepare("SELECT COUNT(*) as c FROM audit_logs").get().c;
  if (existingAudit === 0) {
    db.prepare(
      `INSERT INTO audit_logs (actor_id, actor_name, action, resource_type, resource_id, details, ip_address, created_at)
       VALUES (1, 'Rubbas Yar Khan', 'workspace.initialized', 'workspace', '1', 'Security hardening, RBAC roles, and 16 ecosystem connectors initialized.', '127.0.0.1', ?)`
    ).run(isoHoursAgo(2));
  }
  const existingMeetings = db.prepare("SELECT COUNT(*) as c FROM meetings").get().c;
  if (existingMeetings === 0) {
    const insertMeeting = db.prepare(`
      INSERT INTO meetings
        (title, event_type, status, start_time, end_time, timezone, meeting_url, source, external_id, invitee_name, invitee_email, notes, contact_id, company_id, deal_id, owner_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const seedMeetings = [
      [
        "Meridian Enterprise Final Contract & Sign-Off",
        "Closing Review (30m)",
        "scheduled",
        isoHoursFromNow(4),
        isoHoursFromNow(4.5),
        "America/Los_Angeles",
        "https://meet.google.com/mer-idian-close",
        "calendly",
        "cal_inv_001",
        "Claire Beaumont",
        "claire@meridianretail.co",
        "Booked via Calendly. Review redlined DPA and finalize Q4 go-live dates.",
        9,
        6,
        1,
        1,
        isoHoursAgo(12),
        isoHoursAgo(4)
      ],
      [
        "Kestrel FinTech Executive Demo & Security Review",
        "Product Demo (45m)",
        "scheduled",
        isoHoursFromNow(22),
        isoHoursFromNow(22.75),
        "America/New_York",
        "https://zoom.us/j/9823412098",
        "calendly",
        "cal_inv_002",
        "Sophia Alvarez",
        "sophia@kestrelfintech.com",
        "Booked via Calendly. Bringing Head of IT (Liam OConnor) for SSO & API walkthrough.",
        3,
        2,
        2,
        2,
        isoHoursAgo(18),
        isoHoursAgo(6)
      ],
      [
        "Solstice Energy Grid Discovery Call",
        "Discovery Call (30m)",
        "scheduled",
        isoHoursFromNow(48),
        isoHoursFromNow(48.5),
        "America/Chicago",
        "https://meet.google.com/sol-stice-disc",
        "calendly",
        "cal_inv_003",
        "Lucas Gomez",
        "lucas@solsticegrid.com",
        "Booked via Calendly link from LinkedIn campaign. 14 sales reps moving off spreadsheets.",
        8,
        5,
        4,
        3,
        isoHoursAgo(20),
        isoHoursAgo(8)
      ],
      [
        "Cinder Security Labs Inbound Lead Qualification",
        "Discovery Call (30m)",
        "scheduled",
        isoHoursFromNow(72),
        isoHoursFromNow(72.5),
        "Europe/London",
        "https://zoom.us/j/7741209381",
        "calendly",
        "cal_inv_004",
        "Zara Hussain",
        "zara@cindersec.io",
        "Booked via Calendly after downloading RevOps Benchmark guide.",
        11,
        7,
        5,
        5,
        isoHoursAgo(9),
        isoHoursAgo(9)
      ],
      [
        "Veridian BioLabs Global Sales Walkthrough",
        "Product Demo (45m)",
        "completed",
        isoHoursAgo(18),
        isoHoursAgo(17.25),
        "America/New_York",
        "https://zoom.us/j/6621983400",
        "calendly",
        "cal_inv_005",
        "Amara Okafor",
        "amara.okafor@veridianbio.com",
        "Completed cleanly \u2014 Amara requested ROI deck and 60-seat enterprise quote.",
        5,
        3,
        3,
        1,
        isoHoursAgo(72),
        isoHoursAgo(17)
      ],
      [
        "Northstar Cloud Analytics Add-On Scoping",
        "Expansion Review (30m)",
        "completed",
        isoHoursAgo(40),
        isoHoursAgo(39.5),
        "America/Los_Angeles",
        "https://meet.google.com/nor-thst-exp",
        "calendly",
        "cal_inv_006",
        "Hannah Chen",
        "hannah.chen@northstarcloud.io",
        "Confirmed scope for 2-year analytics bundle ($68k).",
        1,
        1,
        6,
        1,
        isoHoursAgo(96),
        isoHoursAgo(39)
      ]
    ];
    for (const m of seedMeetings) insertMeeting.run(...m);
  }
  const existingEmails = db.prepare("SELECT COUNT(*) as c FROM emails").get().c;
  if (existingEmails === 0) {
    const insertEmail = db.prepare(`
      INSERT INTO emails
        (direction, folder, status, from_email, from_name, to_email, to_name, subject, body, snippet, thread_id, provider, external_id, is_read, contact_id, company_id, deal_id, owner_id, sent_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const seedEmails = [
      [
        "inbound",
        "inbox",
        "received",
        "claire@meridianretail.co",
        "Claire Beaumont",
        "rubbas@pulsecrm.io",
        "Rubbas Yar Khan",
        "Re: Meridian Enterprise CRM Rollout \u2014 DPA & Friday Sign-Off",
        "Hi Rubbas,\n\nOur CFO approved the $185,000 annual budget this morning. Legal had two minor redlines on the DPA which I attached, and I booked our 30-minute closing review on your Calendly for today.\n\nLooking forward to kicking off onboarding next week!\n\nBest,\nClaire Beaumont\nSVP Digital Commerce, Meridian Retail Co.",
        "Our CFO approved the $185,000 annual budget this morning. Legal had two minor redlines on the DPA...",
        "thr_meridian_01",
        "gmail",
        "msg_001",
        0,
        9,
        6,
        1,
        1,
        isoHoursAgo(1.5),
        isoHoursAgo(1.5)
      ],
      [
        "inbound",
        "inbox",
        "received",
        "sophia@kestrelfintech.com",
        "Sophia Alvarez",
        "elena@pulsecrm.io",
        "Elena Rostova",
        "Re: SOC2 Type II Report & Executive Demo Agenda",
        "Thanks for sending over the SOC2 Type II report so quickly, Elena.\n\nI booked tomorrow\u2019s Calendly slot and added Liam OConnor (Head of IT) so we can review SAML SSO, scoped API keys, and Calendly lead routing live.\n\nBest,\nSophia",
        "Thanks for sending over the SOC2 Type II report so quickly. I booked tomorrow\u2019s Calendly slot...",
        "thr_kestrel_01",
        "gmail",
        "msg_002",
        0,
        3,
        2,
        2,
        2,
        isoHoursAgo(4),
        isoHoursAgo(4)
      ],
      [
        "inbound",
        "inbox",
        "received",
        "zara@cindersec.io",
        "Zara Hussain",
        "rubbas@pulsecrm.io",
        "Rubbas Yar Khan",
        "Question about Calendly + Inbound Lead Sync",
        "Hi team,\n\nWe downloaded the 2026 RevOps guide and scheduled a discovery call via Calendly. Quick question ahead of our call: can PulseCRM automatically log our Gmail replies and Calendly bookings onto each lead profile?\n\nThanks,\nZara Hussain\nVP of Marketing, Cinder Security Labs",
        "Quick question ahead of our call: can PulseCRM automatically log our Gmail replies and Calendly bookings...",
        "thr_cinder_01",
        "gmail",
        "msg_003",
        0,
        11,
        7,
        5,
        3,
        isoHoursAgo(6),
        isoHoursAgo(6)
      ],
      [
        "outbound",
        "sent",
        "opened",
        "rubbas@pulsecrm.io",
        "Rubbas Yar Khan",
        "amara.okafor@veridianbio.com",
        "Amara Okafor",
        "Follow-Up: Veridian BioLabs ROI Calculator & 60-Seat Proposal",
        "Hi Amara,\n\nGreat speaking with you yesterday! As promised, here is the tailored ROI summary and 60-seat enterprise pricing for Veridian BioLabs ($96,000/yr).\n\nLet me know if you want to grab 15 minutes on my Calendly to walk your VP of Finance through the payback model.\n\nBest,\nRubbas",
        "Great speaking with you yesterday! Here is the tailored ROI summary and 60-seat enterprise pricing...",
        "thr_veridian_01",
        "gmail",
        "msg_004",
        1,
        5,
        3,
        3,
        1,
        isoHoursAgo(11),
        isoHoursAgo(11)
      ],
      [
        "outbound",
        "sent",
        "replied",
        "elena@pulsecrm.io",
        "Elena Rostova",
        "sophia@kestrelfintech.com",
        "Sophia Alvarez",
        "SOC2 Type II Report & Executive Demo Agenda",
        "Hi Sophia,\n\nAttached is our SOC2 Type II executive summary and security overview covering scrypt session encryption, HMAC-SHA256 signed webhooks, and scoped API keys.\n\nFeel free to pick a time on our Calendly whenever Liam is free!\n\nWarm regards,\nElena",
        "Attached is our SOC2 Type II executive summary and security overview covering session encryption...",
        "thr_kestrel_01",
        "gmail",
        "msg_005",
        1,
        3,
        2,
        2,
        2,
        isoHoursAgo(16),
        isoHoursAgo(16)
      ],
      [
        "inbound",
        "inbox",
        "received",
        "nadia@helioshealth.io",
        "Nadia Bennani",
        "priya@pulsecrm.io",
        "Priya Nair",
        "QBR Recap + Marketing Hub Expansion Interest",
        "Hi Priya,\n\nOur team loved the QBR recap. We are seeing 9.4/10 satisfaction internally and would like to explore adding Marketing Hub campaigns in Q1.\n\nBest,\nNadia",
        "Our team loved the QBR recap. We are seeing 9.4/10 satisfaction internally and would like to explore...",
        "thr_helios_01",
        "gmail",
        "msg_006",
        1,
        13,
        8,
        10,
        4,
        isoHoursAgo(24),
        isoHoursAgo(24)
      ]
    ];
    for (const em of seedEmails) insertEmail.run(...em);
  }
  const existingForms = db.prepare("SELECT COUNT(*) as c FROM lead_forms").get().c;
  if (existingForms === 0) {
    const insertForm = db.prepare(`
      INSERT INTO lead_forms
        (name, slug, headline, description, submit_label, redirect_calendly_url, target_lifecycle, create_deal, fields_json, submission_count, is_active, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
    `);
    const demoFields = JSON.stringify([
      { key: "first_name", label: "First Name", required: true },
      { key: "last_name", label: "Last Name", required: true },
      { key: "email", label: "Work Email", required: true },
      { key: "company", label: "Company Name", required: true },
      { key: "job_title", label: "Job Title", required: false },
      { key: "notes", label: "What are your lead generation goals?", required: false }
    ]);
    insertForm.run(
      "Website \u2014 Book a Live Demo",
      "book-live-demo",
      "See PulseCRM in Action (15-Min Walkthrough)",
      "Fill out your details to unlock instant Calendly scheduling with a product specialist.",
      "Continue to Calendly \u2192",
      "https://calendly.com/pulsecrm-team/30min",
      "sql",
      1,
      demoFields,
      18,
      isoHoursAgo(120)
    );
    insertForm.run(
      "Enterprise Custom Pricing Request",
      "enterprise-pricing",
      "Get a Tailored Quote for Your Revenue Team",
      "Tell us your team size and integrations \u2014 we will send a custom proposal within 2 hours.",
      "Request Custom Quote",
      "",
      "opportunity",
      1,
      demoFields,
      9,
      isoHoursAgo(80)
    );
    insertForm.run(
      "2026 B2B Lead-Gen Benchmark Guide",
      "leadgen-guide",
      "Download the 2026 B2B Lead Generation Playbook",
      "Learn how top revenue teams convert inbound MQLs into booked Calendly demos 2.4x faster.",
      "Send Me the Guide",
      "",
      "mql",
      0,
      JSON.stringify([
        { key: "first_name", label: "First Name", required: true },
        { key: "email", label: "Work Email", required: true },
        { key: "company", label: "Company Name", required: false }
      ]),
      31,
      isoHoursAgo(60)
    );
  }
  const existingSeq = db.prepare("SELECT COUNT(*) as c FROM sequences").get().c;
  if (existingSeq === 0) {
    const insertSeq = db.prepare(`
      INSERT INTO sequences
        (name, description, target_persona, steps_json, is_active, enrolled_count, replied_count, created_at)
      VALUES (?, ?, ?, ?, 1, ?, ?, ?)
    `);
    insertSeq.run(
      "Inbound MQL \u2192 Booked Calendly Demo (3 Steps)",
      "Automatically nurtures new MQLs with personalized emails + SDR call task; auto-stops the moment they reply or book on Calendly.",
      "VP Marketing / Growth Leads",
      JSON.stringify([
        {
          step_number: 1,
          delay_days: 0,
          channel: "email",
          subject: "Quick question about {{company}}\u2019s lead pipeline",
          body: "Hi {{first_name}},\n\nSaw you checked out our RevOps playbook! Most teams at {{company}}\u2019s stage want Calendly bookings and Gmail threads automatically tied to deals.\n\nOpen to a 15-minute walkthrough this week?"
        },
        {
          step_number: 2,
          delay_days: 2,
          channel: "email",
          subject: "How Northstar Cloud 2.4x\u2019d booked demos",
          body: "Hi {{first_name}},\n\nSharing a quick 2-minute case study on how Northstar unified inbound forms, Calendly, and outbound follow-ups in one workspace.\n\nGrab any slot on my calendar if helpful!"
        },
        {
          step_number: 3,
          delay_days: 4,
          channel: "call",
          subject: "5-minute qualification call with {{first_name}}",
          body: "Call prospect to qualify Q1 lead generation priorities and offer tailored sandbox."
        }
      ]),
      3,
      1,
      isoHoursAgo(96)
    );
    insertSeq.run(
      "Calendly No-Show Instant Reschedule",
      "Friendly 2-step sequence when a prospect misses a scheduled discovery call.",
      "Missed Discovery Prospects",
      JSON.stringify([
        {
          step_number: 1,
          delay_days: 0,
          channel: "email",
          subject: "Missed you today \u2014 want to reschedule our quick chat?",
          body: "Hi {{first_name}},\n\nNo worries at all about missing our slot today \u2014 I know calendars get crazy! Here is my Calendly link whenever you want to pick a fresh time."
        },
        {
          step_number: 2,
          delay_days: 3,
          channel: "task",
          subject: "Send personalized Loom video to {{first_name}}",
          body: "Record a 60-second walkthrough tailored to {{company}}."
        }
      ]),
      1,
      0,
      isoHoursAgo(48)
    );
    const insertEnroll = db.prepare(`
      INSERT OR IGNORE INTO sequence_enrollments
        (sequence_id, contact_id, current_step, total_steps, status, last_executed_at, enrolled_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    insertEnroll.run(1, 11, 2, 3, "active", isoHoursAgo(12), isoHoursAgo(36));
    insertEnroll.run(1, 15, 1, 3, "active", null, isoHoursAgo(6));
    insertEnroll.run(1, 3, 2, 3, "replied_stopped", isoHoursAgo(4), isoHoursAgo(48));
  }
  const existingProducts = db.prepare("SELECT COUNT(*) as c FROM products").get().c;
  if (existingProducts === 0) {
    const insertProd = db.prepare(`
      INSERT INTO products (name, sku, category, unit_price, billing_cycle, description, is_active, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?)
    `);
    insertProd.run(
      "PulseCRM Growth Suite (Base Platform)",
      "PCRM-GROWTH-YR",
      "Software Subscription",
      24e3,
      "annual",
      "Includes Contacts, Companies, Deals Kanban, Calendly Sync, Mail Inbox, and Lead Forms.",
      isoHoursAgo(200)
    );
    insertProd.run(
      "PulseCRM Enterprise Multi-Hub Platform",
      "PCRM-ENT-YR",
      "Software Subscription",
      96e3,
      "annual",
      "Full Sales, Marketing, Service, Operations Workflows, Scoped API Keys, and Audit Trail.",
      isoHoursAgo(200)
    );
    insertProd.run(
      "Revenue Seat Pack (10 Additional Users)",
      "PCRM-SEATS-10",
      "Add-On Seats",
      18e3,
      "annual",
      "10 full-access sales & marketing seats with two-way inbox sync.",
      isoHoursAgo(200)
    );
    insertProd.run(
      "White-Glove RevOps Onboarding & Data Migration",
      "PCRM-ONBOARD-PRO",
      "Professional Services",
      8500,
      "one_time",
      "Dedicated solutions architect, CRM CSV migration, and custom Calendly/webhook setup.",
      isoHoursAgo(200)
    );
  }
  const existingQuotes = db.prepare("SELECT COUNT(*) as c FROM quotes").get().c;
  if (existingQuotes === 0) {
    const insertQuote = db.prepare(`
      INSERT INTO quotes
        (quote_number, title, status, contact_id, company_id, deal_id, items_json, discount_pct, subtotal, total, valid_until, notes, owner_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertQuote.run(
      "Q-2026-001",
      "Meridian Retail \u2014 Enterprise Multi-Hub Rollout",
      "sent",
      9,
      6,
      1,
      JSON.stringify([
        { product_id: 2, name: "PulseCRM Enterprise Multi-Hub Platform", quantity: 1, unit_price: 96e3 },
        { product_id: 3, name: "Revenue Seat Pack (10 Additional Users)", quantity: 5, unit_price: 18e3 },
        { product_id: 4, name: "White-Glove RevOps Onboarding & Data Migration", quantity: 1, unit_price: 8500 }
      ]),
      5,
      194500,
      184775,
      daysFromToday(14),
      "Includes 5% multi-seat enterprise bundle discount and priority Q4 onboarding.",
      1,
      isoHoursAgo(24),
      isoHoursAgo(2)
    );
    insertQuote.run(
      "Q-2026-002",
      "Kestrel FinTech \u2014 Enterprise Expansion Proposal",
      "sent",
      3,
      2,
      2,
      JSON.stringify([
        { product_id: 2, name: "PulseCRM Enterprise Multi-Hub Platform", quantity: 1, unit_price: 96e3 },
        { product_id: 3, name: "Revenue Seat Pack (10 Additional Users)", quantity: 2, unit_price: 18e3 }
      ]),
      6,
      132e3,
      124080,
      daysFromToday(21),
      "Includes SAML SSO & SOC2 compliance package.",
      2,
      isoHoursAgo(36),
      isoHoursAgo(6)
    );
    insertQuote.run(
      "Q-2026-003",
      "Northstar Cloud \u2014 Annual Enterprise License",
      "accepted",
      1,
      1,
      8,
      JSON.stringify([
        { product_id: 2, name: "PulseCRM Enterprise Multi-Hub Platform", quantity: 1, unit_price: 96e3 },
        { product_id: 3, name: "Revenue Seat Pack (10 Additional Users)", quantity: 3, unit_price: 18e3 }
      ]),
      1.33,
      15e4,
      148e3,
      daysFromToday(30),
      "Signed and countersigned by Hannah Chen.",
      1,
      isoHoursAgo(96),
      isoHoursAgo(30)
    );
  }
  ensureWebsiteFormSeedData(db);
}
var SEED_WEBSITE_LEAD_PROFILES = [
  {
    email: "hannah.chen@northstarcloud.io",
    source: "Website \u2014 Contact Us",
    client_type: "Business Owner",
    books_behind: null,
    current_software: "QuickBooks Online",
    primary_service: "Monthly bookkeeping",
    help_message: "Need monthly bookkeeping close by the 10th with dedicated controller review.",
    form_source: "contact_page",
    lead_type: "organic",
    traffic_source: "google",
    utm_source: null,
    utm_medium: null,
    utm_campaign: null,
    utm_content: null,
    utm_term: null,
    gclid: null,
    fbclid: null,
    landing_url: "https://outsourceaccountants.com/contact/",
    referrer: "https://www.google.com/search?q=outsource+monthly+bookkeeping",
    hoursAgo: 880
  },
  {
    email: "d.kowalski@northstarcloud.io",
    source: "Website \u2014 Contact Us",
    client_type: "Accounting Firm",
    books_behind: null,
    current_software: "Xero",
    primary_service: "White-label accounting",
    help_message: "Looking for white-label bookkeeping capacity for 18 recurring SMB clients.",
    form_source: "contact_page",
    lead_type: "organic",
    traffic_source: "direct/other",
    utm_source: null,
    utm_medium: null,
    utm_campaign: null,
    utm_content: null,
    utm_term: null,
    gclid: null,
    fbclid: null,
    landing_url: "https://outsourceaccountants.com/contact/",
    referrer: null,
    hoursAgo: 840
  },
  {
    email: "sophia@kestrelfintech.com",
    source: "Website \u2014 Bookkeeping Offer",
    client_type: null,
    books_behind: "Yes",
    current_software: null,
    primary_service: null,
    help_message: null,
    form_source: "landing_page",
    lead_type: "paid",
    traffic_source: "google",
    utm_source: "google",
    utm_medium: "cpc",
    utm_campaign: "bookkeeping_catchup_us",
    utm_content: "rsa_behind_books",
    utm_term: "catch up bookkeeping service",
    gclid: "Cj0KCQiA_kestrel_g101",
    fbclid: null,
    landing_url: "https://outsourceaccountants.com/bookkeeping-offer/?gclid=Cj0KCQiA_kestrel_g101&utm_source=google&utm_medium=cpc&utm_campaign=bookkeeping_catchup_us",
    referrer: "https://www.google.com/",
    hoursAgo: 700
  },
  {
    email: "liam.oconnor@kestrelfintech.com",
    source: "Website \u2014 Contact Us",
    client_type: "Accounting Firm",
    books_behind: null,
    current_software: "QuickBooks Desktop",
    primary_service: "Dedicated accounting staff",
    help_message: "Need 2 full-time offshore bookkeepers experienced with QuickBooks Desktop.",
    form_source: "contact_page",
    lead_type: "paid",
    traffic_source: "google",
    utm_source: "google",
    utm_medium: "cpc",
    utm_campaign: "cpa_dedicated_staff",
    utm_content: "ad_firm_scaling",
    utm_term: "outsource accounting staff",
    gclid: "Cj0KCQiA_liam_cross_g204",
    fbclid: null,
    landing_url: "https://outsourceaccountants.com/bookkeeping-offer/?gclid=Cj0KCQiA_liam_cross_g204&utm_source=google&utm_medium=cpc&utm_campaign=cpa_dedicated_staff",
    referrer: "https://www.google.com/",
    hoursAgo: 650
  },
  {
    email: "amara.okafor@veridianbio.com",
    source: "Website \u2014 Bookkeeping Offer",
    client_type: null,
    books_behind: "Yes",
    current_software: null,
    primary_service: null,
    help_message: null,
    form_source: "landing_page",
    lead_type: "paid",
    traffic_source: "google",
    utm_source: "google",
    utm_medium: "cpc",
    utm_campaign: "bookkeeping_offer_search",
    utm_content: "hero_offer_v2",
    utm_term: "outsource bookkeeping pricing",
    gclid: "Cj0KCQiA_amara_g309",
    fbclid: null,
    landing_url: "https://outsourceaccountants.com/bookkeeping-offer/?gclid=Cj0KCQiA_amara_g309&utm_source=google&utm_medium=cpc&utm_campaign=bookkeeping_offer_search",
    referrer: "https://www.google.com/",
    hoursAgo: 600
  },
  {
    email: "noah@atlaslogistics.ai",
    source: "Website \u2014 Contact Us",
    client_type: "Business Owner",
    books_behind: null,
    current_software: "Sage",
    primary_service: "Payroll support",
    help_message: "Multi-state payroll reconciliation and monthly P&L reporting.",
    form_source: "contact_page",
    lead_type: "organic",
    traffic_source: "direct/other",
    utm_source: null,
    utm_medium: null,
    utm_campaign: null,
    utm_content: null,
    utm_term: null,
    gclid: null,
    fbclid: null,
    landing_url: "https://outsourceaccountants.com/contact/",
    referrer: null,
    hoursAgo: 520
  },
  {
    email: "maya.patel@atlaslogistics.ai",
    source: "Website \u2014 Bookkeeping Offer",
    client_type: null,
    books_behind: "No",
    current_software: null,
    primary_service: null,
    help_message: null,
    form_source: "landing_page",
    lead_type: "paid",
    traffic_source: "meta",
    utm_source: "facebook",
    utm_medium: "paid_social",
    utm_campaign: "fb_bookkeeping_offer_q4",
    utm_content: "carousel_owner_savings",
    utm_term: null,
    gclid: null,
    fbclid: "IwAR2_maya_fb_412",
    landing_url: "https://outsourceaccountants.com/bookkeeping-offer/?fbclid=IwAR2_maya_fb_412&utm_source=facebook&utm_medium=paid_social&utm_campaign=fb_bookkeeping_offer_q4",
    referrer: "https://l.facebook.com/",
    hoursAgo: 480
  },
  {
    email: "lucas@solsticegrid.com",
    source: "Website \u2014 Contact Us",
    client_type: "Business Owner",
    books_behind: null,
    current_software: "Zoho Books",
    primary_service: "Cleanup & catch-up",
    help_message: "8 months of uncategorized expenses in Zoho Books need cleanup before tax filing.",
    form_source: "contact_page",
    lead_type: "paid",
    traffic_source: "meta",
    utm_source: "instagram",
    utm_medium: "paid_social",
    utm_campaign: "ig_catchup_retargeting",
    utm_content: "reel_cleanup_offer",
    utm_term: null,
    gclid: null,
    fbclid: "IwAR2_lucas_ig_518",
    landing_url: "https://outsourceaccountants.com/bookkeeping-offer/?fbclid=IwAR2_lucas_ig_518&utm_source=instagram&utm_medium=paid_social&utm_campaign=ig_catchup_retargeting",
    referrer: "https://l.instagram.com/",
    hoursAgo: 390
  },
  {
    email: "claire@meridianretail.co",
    source: "Website \u2014 Bookkeeping Offer",
    client_type: null,
    books_behind: "Yes",
    current_software: null,
    primary_service: null,
    help_message: null,
    form_source: "landing_page",
    lead_type: "paid",
    traffic_source: "google",
    utm_source: "google",
    utm_medium: "cpc",
    utm_campaign: "retail_bookkeeping_cpc",
    utm_content: "ad_monthly_close",
    utm_term: "ecommerce bookkeeping firm",
    gclid: "Cj0KCQiA_claire_g602",
    fbclid: null,
    landing_url: "https://outsourceaccountants.com/bookkeeping-offer/?gclid=Cj0KCQiA_claire_g602&utm_source=google&utm_medium=cpc&utm_campaign=retail_bookkeeping_cpc",
    referrer: "https://www.google.com/",
    hoursAgo: 340
  },
  {
    email: "ewright@meridianretail.co",
    source: "Website \u2014 Contact Us",
    client_type: "Business Owner",
    books_behind: null,
    current_software: "FreshBooks",
    primary_service: "Tax support & year-end records",
    help_message: "Preparing year-end financials and CPA workpapers for 3 retail stores.",
    form_source: "contact_page",
    lead_type: "organic",
    traffic_source: "google",
    utm_source: null,
    utm_medium: null,
    utm_campaign: null,
    utm_content: null,
    utm_term: null,
    gclid: null,
    fbclid: null,
    landing_url: "https://outsourceaccountants.com/contact/",
    referrer: "https://www.google.com/search?q=year+end+bookkeeping+support",
    hoursAgo: 300
  },
  {
    email: "zara@cindersec.io",
    source: "Website \u2014 Bookkeeping Offer",
    client_type: null,
    books_behind: "No",
    current_software: null,
    primary_service: null,
    help_message: null,
    form_source: "landing_page",
    lead_type: "paid",
    traffic_source: "meta",
    utm_source: "facebook",
    utm_medium: "paid_social",
    utm_campaign: "meta_bookkeeping_offer",
    utm_content: "video_cfo_review",
    utm_term: null,
    gclid: null,
    fbclid: "IwAR2_zara_fb_709",
    landing_url: "https://outsourceaccountants.com/bookkeeping-offer/?fbclid=IwAR2_zara_fb_709&utm_source=facebook&utm_medium=paid_social",
    referrer: "https://www.facebook.com/",
    hoursAgo: 210
  },
  {
    email: "oliver.grant@cindersec.io",
    source: "Website \u2014 Contact Us",
    client_type: "Business Owner",
    books_behind: null,
    current_software: "Wave",
    primary_service: "Monthly bookkeeping",
    help_message: "Outgrowing Wave and want clean monthly reconciliations plus migration advice.",
    form_source: "contact_page",
    lead_type: "organic",
    traffic_source: "meta",
    utm_source: null,
    utm_medium: null,
    utm_campaign: null,
    utm_content: null,
    utm_term: null,
    gclid: null,
    fbclid: null,
    landing_url: "https://outsourceaccountants.com/contact/",
    referrer: "https://www.facebook.com/",
    hoursAgo: 195
  },
  {
    email: "nadia@helioshealth.io",
    source: "Website \u2014 Bookkeeping Offer",
    client_type: null,
    books_behind: "Yes",
    current_software: null,
    primary_service: null,
    help_message: null,
    form_source: "landing_page",
    lead_type: "paid",
    traffic_source: "google",
    utm_source: "google",
    utm_medium: "cpc",
    utm_campaign: "bookkeeping_catchup_us",
    utm_content: "rsa_clean_books",
    utm_term: "bookkeeping cleanup service",
    gclid: "Cj0KCQiA_nadia_g815",
    fbclid: null,
    landing_url: "https://outsourceaccountants.com/bookkeeping-offer/?gclid=Cj0KCQiA_nadia_g815&utm_source=google&utm_medium=cpc&utm_campaign=bookkeeping_catchup_us",
    referrer: "https://www.google.com/",
    hoursAgo: 170
  },
  {
    email: "toby.kim@helioshealth.io",
    source: "Website \u2014 Contact Us",
    client_type: "Accounting Firm",
    books_behind: null,
    current_software: "QuickBooks Online",
    primary_service: "White-label accounting",
    help_message: "Evaluating offshore accounting pods for busy season overflow.",
    form_source: "contact_page",
    lead_type: "organic",
    traffic_source: "direct/other",
    utm_source: null,
    utm_medium: null,
    utm_campaign: null,
    utm_content: null,
    utm_term: null,
    gclid: null,
    fbclid: null,
    landing_url: "https://outsourceaccountants.com/contact/",
    referrer: null,
    hoursAgo: 150
  },
  {
    email: "rachel@solsticegrid.com",
    source: "Website \u2014 Bookkeeping Offer",
    client_type: null,
    books_behind: "No",
    current_software: null,
    primary_service: null,
    help_message: null,
    form_source: "landing_page",
    lead_type: "paid",
    traffic_source: "meta",
    utm_source: "meta",
    utm_medium: "paid_social",
    utm_campaign: "meta_offer_lookalike",
    utm_content: "static_offer_card",
    utm_term: null,
    gclid: null,
    fbclid: "IwAR2_rachel_meta_901",
    landing_url: "https://outsourceaccountants.com/bookkeeping-offer/?fbclid=IwAR2_rachel_meta_901&utm_source=meta&utm_medium=paid_social",
    referrer: "https://l.facebook.com/",
    hoursAgo: 90
  },
  {
    email: "daniel.park@veridianbio.com",
    source: "Website \u2014 Contact Us",
    client_type: "Business Owner",
    books_behind: null,
    current_software: "Other/not sure",
    primary_service: "Other",
    help_message: "Setting up accounting stack from scratch for a new US entity.",
    form_source: "contact_page",
    lead_type: "organic",
    traffic_source: "direct/other",
    utm_source: null,
    utm_medium: null,
    utm_campaign: null,
    utm_content: null,
    utm_term: null,
    gclid: null,
    fbclid: null,
    landing_url: "https://outsourceaccountants.com/contact/",
    referrer: null,
    hoursAgo: 40
  }
];
function ensureWebsiteFormSeedData(db) {
  const sampleSeeded = db.prepare(
    `SELECT ca.id FROM contact_attributions ca
       JOIN contacts c ON c.id = ca.contact_id
       WHERE LOWER(c.email) = 'hannah.chen@northstarcloud.io'`
  ).get();
  if (sampleSeeded) return;
  const findContact = db.prepare("SELECT id FROM contacts WHERE LOWER(email) = LOWER(?)");
  const updateContact = db.prepare(`
    UPDATE contacts
    SET job_title = '',
        last_name = CASE WHEN ? = 'landing_page' THEN '' ELSE last_name END,
        source = ?,
        client_type = ?,
        books_behind = ?,
        current_software = ?,
        primary_service = ?,
        help_message = ?,
        consent = 1,
        consent_at = COALESCE(consent_at, ?)
    WHERE id = ?
  `);
  const insertAttr = db.prepare(`
    INSERT OR IGNORE INTO contact_attributions
      (contact_id, form_source, lead_type, traffic_source, utm_source, utm_medium, utm_campaign,
       utm_content, utm_term, gclid, fbclid, landing_url, referrer, first_touched_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const p of SEED_WEBSITE_LEAD_PROFILES) {
    const row = findContact.get(p.email);
    if (!row) continue;
    const ts = isoHoursAgo(p.hoursAgo);
    updateContact.run(
      p.form_source,
      p.source,
      p.client_type,
      p.books_behind,
      p.current_software,
      p.primary_service,
      p.help_message,
      ts,
      row.id
    );
    insertAttr.run(
      row.id,
      p.form_source,
      p.lead_type,
      p.traffic_source,
      p.utm_source,
      p.utm_medium,
      p.utm_campaign,
      p.utm_content,
      p.utm_term,
      p.gclid,
      p.fbclid,
      p.landing_url,
      p.referrer,
      ts,
      ts,
      ts
    );
  }
}
function seedDatabase(db, force = false) {
  const existingOwners = db.prepare("SELECT COUNT(*) as count FROM owners").get();
  if (existingOwners.count > 0 && !force) {
    ensureSecurityAndIntegrationsSeeded(db);
    return;
  }
  db.exec("PRAGMA foreign_keys = OFF;");
  db.exec(`
    DELETE FROM quotes;
    DELETE FROM products;
    DELETE FROM sequence_enrollments;
    DELETE FROM sequences;
    DELETE FROM lead_forms;
    DELETE FROM emails;
    DELETE FROM meetings;
    DELETE FROM webhook_deliveries;
    DELETE FROM webhooks;
    DELETE FROM integrations;
    DELETE FROM audit_logs;
    DELETE FROM api_keys;
    DELETE FROM sessions;
    DELETE FROM workspace_settings;
    DELETE FROM workflow_runs;
    DELETE FROM workflows;
    DELETE FROM campaigns;
    DELETE FROM activities;
    DELETE FROM tasks;
    DELETE FROM tickets;
    DELETE FROM deals;
    DELETE FROM contact_attributions;
    DELETE FROM contacts;
    DELETE FROM companies;
    DELETE FROM pipeline_stages;
    DELETE FROM owners;
    DELETE FROM sqlite_sequence;
  `);
  db.exec("PRAGMA foreign_keys = ON;");
  const defaultHash = hashPassword("demo1234");
  const insertOwner = db.prepare(
    "INSERT INTO owners (name, email, role, avatar_color, password_hash, rbac_role) VALUES (?, ?, ?, ?, ?, ?)"
  );
  const owners = [
    ["Rubbas Yar Khan", "rubbas@pulsecrm.io", "VP of Revenue", "#ff5c35", defaultHash, "admin"],
    ["Elena Rostova", "elena@pulsecrm.io", "Enterprise AE", "#0091ae", defaultHash, "manager"],
    ["Marcus Vance", "marcus@pulsecrm.io", "Growth Marketing Lead", "#2d9d78", defaultHash, "manager"],
    ["Priya Nair", "priya@pulsecrm.io", "Customer Success Lead", "#d97706", defaultHash, "rep"],
    ["Devon Brooks", "devon@pulsecrm.io", "Solutions Engineer", "#4f46e5", defaultHash, "rep"]
  ];
  for (const o of owners) insertOwner.run(...o);
  const insertStage = db.prepare(
    "INSERT INTO pipeline_stages (key, label, probability, sort_order, color) VALUES (?, ?, ?, ?, ?)"
  );
  const stages = [
    ["appointment_scheduled", "Appointment Scheduled", 20, 1, "#516f90"],
    ["qualified_to_buy", "Qualified to Buy", 40, 2, "#0091ae"],
    ["presentation_scheduled", "Presentation Scheduled", 60, 3, "#007a8c"],
    ["decision_maker_bought_in", "Decision Maker Bought-In", 80, 4, "#d97706"],
    ["contract_sent", "Contract Sent", 90, 5, "#ff5c35"],
    ["closed_won", "Closed Won", 100, 6, "#00a47c"],
    ["closed_lost", "Closed Lost", 0, 7, "#c9372c"]
  ];
  for (const s of stages) insertStage.run(...s);
  const insertCompany = db.prepare(`
    INSERT INTO companies
      (name, domain, industry, employees, annual_revenue, city, country, lifecycle_stage, owner_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const companies = [
    ["Northstar Cloud Systems", "northstarcloud.io", "Cloud Infrastructure", 480, 64e6, "San Francisco", "United States", "customer", 1, isoHoursAgo(900), isoHoursAgo(12)],
    ["Kestrel FinTech Group", "kestrelfintech.com", "Financial Services", 220, 385e5, "New York", "United States", "opportunity", 2, isoHoursAgo(720), isoHoursAgo(6)],
    ["Veridian BioLabs", "veridianbio.com", "Biotechnology", 610, 92e6, "Boston", "United States", "opportunity", 1, isoHoursAgo(640), isoHoursAgo(24)],
    ["Atlas Logistics AI", "atlaslogistics.ai", "Supply Chain & Logistics", 340, 51e6, "Chicago", "United States", "customer", 2, isoHoursAgo(540), isoHoursAgo(4)],
    ["Solstice Energy Grid", "solsticegrid.com", "Clean Energy", 150, 21e6, "Austin", "United States", "sql", 3, isoHoursAgo(410), isoHoursAgo(18)],
    ["Meridian Retail Co.", "meridianretail.co", "E-Commerce & Retail", 890, 14e7, "Seattle", "United States", "opportunity", 1, isoHoursAgo(360), isoHoursAgo(2)],
    ["Cinder Security Labs", "cindersec.io", "Cybersecurity", 95, 145e5, "London", "United Kingdom", "mql", 5, isoHoursAgo(240), isoHoursAgo(9)],
    ["Helios HealthTech", "helioshealth.io", "Healthcare SaaS", 275, 44e6, "Toronto", "Canada", "customer", 4, isoHoursAgo(180), isoHoursAgo(1)]
  ];
  for (const c of companies) insertCompany.run(...c);
  const insertContact = db.prepare(`
    INSERT INTO contacts
      (first_name, last_name, email, phone, job_title, lifecycle_stage, lead_status, source, company_id, owner_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const contacts = [
    ["Hannah", "Chen", "hannah.chen@northstarcloud.io", "+1 (415) 555-0142", "", "customer", "connected", "Website \u2014 Contact Us", 1, 1, isoHoursAgo(880), isoHoursAgo(8)],
    ["David", "Kowalski", "d.kowalski@northstarcloud.io", "+1 (415) 555-0188", "", "evangelist", "connected", "Website \u2014 Contact Us", 1, 1, isoHoursAgo(840), isoHoursAgo(14)],
    ["Sophia", "", "sophia@kestrelfintech.com", "+1 (212) 555-0193", "", "opportunity", "open_deal", "Website \u2014 Bookkeeping Offer", 2, 2, isoHoursAgo(700), isoHoursAgo(3)],
    ["Liam", "OConnor", "liam.oconnor@kestrelfintech.com", "+1 (212) 555-0124", "", "sql", "in_progress", "Website \u2014 Contact Us", 2, 2, isoHoursAgo(650), isoHoursAgo(22)],
    ["Amara", "", "amara.okafor@veridianbio.com", "+1 (617) 555-0175", "", "opportunity", "open_deal", "Website \u2014 Bookkeeping Offer", 3, 1, isoHoursAgo(600), isoHoursAgo(11)],
    ["Noah", "Lindqvist", "noah@atlaslogistics.ai", "+1 (312) 555-0161", "", "customer", "connected", "Website \u2014 Contact Us", 4, 2, isoHoursAgo(520), isoHoursAgo(5)],
    ["Maya", "", "maya.patel@atlaslogistics.ai", "+1 (312) 555-0190", "", "customer", "connected", "Website \u2014 Bookkeeping Offer", 4, 4, isoHoursAgo(480), isoHoursAgo(19)],
    ["Lucas", "Gomez", "lucas@solsticegrid.com", "+1 (512) 555-0137", "", "sql", "in_progress", "Website \u2014 Contact Us", 5, 3, isoHoursAgo(390), isoHoursAgo(7)],
    ["Claire", "", "claire@meridianretail.co", "+1 (206) 555-0119", "", "opportunity", "open_deal", "Website \u2014 Bookkeeping Offer", 6, 1, isoHoursAgo(340), isoHoursAgo(2)],
    ["Ethan", "Wright", "ewright@meridianretail.co", "+1 (206) 555-0155", "", "opportunity", "open", "Website \u2014 Contact Us", 6, 1, isoHoursAgo(300), isoHoursAgo(16)],
    ["Zara", "", "zara@cindersec.io", "+44 20 7946 0821", "", "mql", "new", "Website \u2014 Bookkeeping Offer", 7, 3, isoHoursAgo(210), isoHoursAgo(10)],
    ["Oliver", "Grant", "oliver.grant@cindersec.io", "+44 20 7946 0845", "", "lead", "new", "Website \u2014 Contact Us", 7, 5, isoHoursAgo(195), isoHoursAgo(26)],
    ["Nadia", "", "nadia@helioshealth.io", "+1 (416) 555-0183", "", "customer", "connected", "Website \u2014 Bookkeeping Offer", 8, 4, isoHoursAgo(170), isoHoursAgo(1)],
    ["Toby", "Kim", "toby.kim@helioshealth.io", "+1 (416) 555-0102", "", "customer", "connected", "Website \u2014 Contact Us", 8, 4, isoHoursAgo(150), isoHoursAgo(12)],
    ["Rachel", "", "rachel@solsticegrid.com", "+1 (512) 555-0177", "", "mql", "open", "Website \u2014 Bookkeeping Offer", 5, 3, isoHoursAgo(90), isoHoursAgo(4)],
    ["Daniel", "Park", "daniel.park@veridianbio.com", "+1 (617) 555-0112", "", "subscriber", "new", "Website \u2014 Contact Us", 3, 5, isoHoursAgo(40), isoHoursAgo(6)]
  ];
  for (const c of contacts) insertContact.run(...c);
  const insertDeal = db.prepare(`
    INSERT INTO deals
      (title, amount, stage, priority, close_date, company_id, contact_id, owner_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const deals = [
    ["Meridian Enterprise CRM Rollout", 185e3, "contract_sent", "urgent", daysFromToday(6), 6, 9, 1, isoHoursAgo(320), isoHoursAgo(2)],
    ["Kestrel Multi-Hub Expansion", 124e3, "decision_maker_bought_in", "high", daysFromToday(14), 2, 3, 2, isoHoursAgo(420), isoHoursAgo(4)],
    ["Veridian Global Sales Suite", 96e3, "presentation_scheduled", "high", daysFromToday(22), 3, 5, 1, isoHoursAgo(380), isoHoursAgo(12)],
    ["Solstice RevOps Starter", 42e3, "qualified_to_buy", "medium", daysFromToday(30), 5, 8, 3, isoHoursAgo(260), isoHoursAgo(8)],
    ["Cinder Inbound Marketing Hub", 34e3, "appointment_scheduled", "medium", daysFromToday(42), 7, 11, 5, isoHoursAgo(140), isoHoursAgo(10)],
    ["Northstar Analytics Add-On", 68e3, "contract_sent", "high", daysFromToday(9), 1, 1, 1, isoHoursAgo(200), isoHoursAgo(5)],
    ["Atlas Fleet Service Desk Upgrade", 54e3, "presentation_scheduled", "medium", daysFromToday(19), 4, 6, 2, isoHoursAgo(210), isoHoursAgo(15)],
    ["Northstar Annual Enterprise License", 148e3, "closed_won", "high", monthsAgoDate(0, 8), 1, 1, 1, isoHoursAgo(850), isoHoursAgo(30)],
    ["Atlas Logistics Core CRM", 92e3, "closed_won", "high", monthsAgoDate(1, 18), 4, 6, 2, isoHoursAgo(1100), isoHoursAgo(400)],
    ["Helios Service Hub Enterprise", 115e3, "closed_won", "high", monthsAgoDate(2, 20), 8, 13, 4, isoHoursAgo(1500), isoHoursAgo(900)],
    ["Veridian Pilot License", 46e3, "closed_won", "medium", monthsAgoDate(3, 14), 3, 5, 1, isoHoursAgo(2100), isoHoursAgo(1600)],
    ["Kestrel Legacy Migration Trial", 28e3, "closed_lost", "low", monthsAgoDate(1, 5), 2, 4, 2, isoHoursAgo(980), isoHoursAgo(650)]
  ];
  for (const d of deals) insertDeal.run(...d);
  const insertTicket = db.prepare(`
    INSERT INTO tickets
      (subject, description, status, priority, category, company_id, contact_id, owner_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const tickets = [
    ["SSO SAML metadata refresh failing on EU tenant", "Admin receives signature mismatch after rotating Okta certificate.", "new", "urgent", "Authentication & SSO", 1, 2, 4, isoHoursAgo(3), isoHoursAgo(1)],
    ["Bulk contact CSV import stops at row 4,500", "UTF-8 BOM in uploaded spreadsheet causes parser stall.", "waiting_us", "high", "Data Import", 4, 7, 5, isoHoursAgo(16), isoHoursAgo(4)],
    ["Custom deal stage webhook payload missing owner email", "Webhook fires on stage move but owner_email field is omitted.", "waiting_contact", "medium", "API & Webhooks", 8, 14, 5, isoHoursAgo(28), isoHoursAgo(8)],
    ["Need 15 additional Sales Enterprise seats provisioned", "Procurement approved Q4 expansion; please activate seats.", "new", "high", "Billing & Seats", 6, 10, 4, isoHoursAgo(6), isoHoursAgo(2)],
    ["Email domain DKIM verification pending", "Added CNAME records 24h ago; requesting manual re-check.", "waiting_us", "medium", "Email Deliverability", 2, 4, 3, isoHoursAgo(36), isoHoursAgo(10)],
    ["Onboarding workshop recording request", "Could you share the link to Tuesday RevOps enablement call?", "closed", "low", "Training & Enablement", 8, 13, 4, isoHoursAgo(96), isoHoursAgo(48)],
    ["Report export timezone alignment to PST", "Scheduled weekly pipeline digest shows UTC timestamps.", "waiting_contact", "low", "Reporting", 1, 1, 4, isoHoursAgo(54), isoHoursAgo(20)]
  ];
  for (const t of tickets) insertTicket.run(...t);
  const insertTask = db.prepare(`
    INSERT INTO tasks
      (title, type, priority, due_date, completed, contact_id, company_id, deal_id, owner_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const tasks = [
    ["Send redlined MSA & security addendum to Claire", "email", "urgent", daysFromToday(0), 0, 9, 6, 1, 1, isoHoursAgo(18)],
    ["Executive sponsor call with Sophia Alvarez", "call", "high", daysFromToday(0), 0, 3, 2, 2, 2, isoHoursAgo(24)],
    ["Prepare custom ROI calculator for Veridian demo", "todo", "high", daysFromToday(-1), 0, 5, 3, 3, 1, isoHoursAgo(48)],
    ["Follow up on Okta SAML certificate ticket #1", "call", "urgent", daysFromToday(0), 0, 2, 1, null, 4, isoHoursAgo(3)],
    ["Review Q4 pipeline forecast before leadership sync", "todo", "medium", daysFromToday(1), 0, null, null, null, 1, isoHoursAgo(12)],
    ["Technical discovery workshop with Solstice team", "meeting", "medium", daysFromToday(3), 0, 8, 5, 4, 3, isoHoursAgo(30)],
    ["Share Cinder Security benchmark whitepaper", "email", "low", daysFromToday(4), 0, 11, 7, 5, 5, isoHoursAgo(20)],
    ["Confirm Northstar Analytics Add-On signature date", "call", "high", daysFromToday(2), 0, 1, 1, 6, 1, isoHoursAgo(10)],
    ["Send welcome kit to Helios HealthTech team", "todo", "low", daysFromToday(-3), 1, 13, 8, 10, 4, isoHoursAgo(120)],
    ["Audit Q3 closed-won attribution sources", "todo", "medium", daysFromToday(-2), 1, null, null, null, 3, isoHoursAgo(90)]
  ];
  for (const t of tasks) insertTask.run(...t);
  const insertActivity = db.prepare(`
    INSERT INTO activities
      (type, subject, body, contact_id, company_id, deal_id, ticket_id, owner_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const activities = [
    ["deal_stage", "Deal moved to Contract Sent", "Meridian Enterprise CRM Rollout progressed from Decision Maker Bought-In to Contract Sent ($185,000).", 9, 6, 1, null, 1, isoHoursAgo(2)],
    ["call", "Pricing & Procurement Alignment Call", "Claire confirmed budget sign-off from CFO. Legal reviewing standard DPA; targeting signature by Friday.", 9, 6, 1, null, 1, isoHoursAgo(5)],
    ["email", "Sent Enterprise Security Whitepaper & SOC2 Report", "Shared SOC2 Type II summary and architecture overview with Sophia Alvarez and Liam OConnor.", 3, 2, 2, null, 2, isoHoursAgo(7)],
    ["meeting", "Executive Product Walkthrough \u2014 Veridian BioLabs", "Demonstrated 3-column contact timelines, automated MQL routing, and custom attribution dashboards.", 5, 3, 3, null, 1, isoHoursAgo(14)],
    ["note", "SAML Certificate Investigation Notes", "Replicated signature mismatch in staging; customer uploaded sha1 cert instead of sha256.", 2, 1, null, 1, 4, isoHoursAgo(1)],
    ["call", "QBR Check-in with Helios HealthTech", "NPS score came back at 9.4/10. Nadia interested in expanding into Marketing Hub next quarter.", 13, 8, 10, null, 4, isoHoursAgo(19)],
    ["email", "Analytics Add-On Proposal Delivered", "Sent 2-year bundle pricing with 12% loyalty discount for Northstar Cloud Systems.", 1, 1, 6, null, 1, isoHoursAgo(22)],
    ["note", "Inbound MQL Qualification", "Zara downloaded the 2026 RevOps Benchmark report and visited the pricing page 4 times.", 11, 7, 5, null, 3, isoHoursAgo(26)],
    ["meeting", "Discovery Call \u2014 Solstice Energy Grid", "Mapped current spreadsheet workflow (14 sales reps). Key pain: zero pipeline visibility.", 8, 5, 4, null, 3, isoHoursAgo(34)],
    ["deal_stage", "Deal Closed Won \u2014 Northstar Annual License", "Closed $148,000 annual enterprise agreement. Handed off onboarding kickoff to Priya Nair.", 1, 1, 8, null, 1, isoHoursAgo(48)]
  ];
  for (const a of activities) insertActivity.run(...a);
  const insertCampaign = db.prepare(`
    INSERT INTO campaigns
      (name, subject, body, segment, status, sent_count, open_count, click_count, reply_count, sent_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const campaigns = [
    [
      "Q4 Enterprise Product Launch",
      "Introducing Automated Pipeline Forecasting in PulseCRM",
      "Hi there \u2014 discover real-time weighted revenue forecasts, drag-and-drop deal pipelines, and AI-assisted playbooks built for modern revenue teams.",
      "customer",
      "sent",
      142,
      89,
      34,
      11,
      isoHoursAgo(96),
      isoHoursAgo(120)
    ],
    [
      "MQL Fast-Track Demo Nurture",
      "See how high-growth teams cut sales cycles by 28%",
      "Thanks for exploring our RevOps Benchmark Guide. Book a 15-minute tailored walkthrough with our solutions team.",
      "mql",
      "sent",
      84,
      51,
      19,
      7,
      isoHoursAgo(42),
      isoHoursAgo(72)
    ],
    [
      "Executive Opportunity Case Study Drop",
      "How Northstar Cloud scaled ARR 2.4x with unified CRM data",
      "Read the 3-minute breakdown of how Northstar unified Sales, Marketing, and Service operations into one workspace.",
      "opportunity",
      "draft",
      0,
      0,
      0,
      0,
      null,
      isoHoursAgo(18)
    ],
    [
      "Monthly Customer Newsletter \u2014 December",
      "December Release Notes: Workflows 2.0 & Service SLA Tracking",
      "Check out our latest workflow automation triggers, CSV bulk exports, and dark-rail productivity shortcuts.",
      "all",
      "scheduled",
      0,
      0,
      0,
      0,
      null,
      isoHoursAgo(6)
    ]
  ];
  for (const c of campaigns) insertCampaign.run(...c);
  const insertWorkflow = db.prepare(`
    INSERT INTO workflows
      (name, description, trigger_type, trigger_value, action_type, action_config, is_active, run_count, last_run_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const workflows = [
    [
      "MQL Instant SDR Follow-Up",
      "When a contact is in MQL stage, create a high-priority discovery call task for the assigned owner.",
      "contact_lifecycle",
      "mql",
      "create_task",
      "Call MQL within 2 hours to qualify budget & timeline",
      1,
      6,
      isoHoursAgo(14),
      isoHoursAgo(400)
    ],
    [
      "Contract Sent Legal Review",
      "When a deal reaches Contract Sent stage, automatically create a legal & MSA review task.",
      "deal_stage",
      "contract_sent",
      "create_task",
      "Verify MSA redlines and send DocuSign packet",
      1,
      4,
      isoHoursAgo(2),
      isoHoursAgo(360)
    ],
    [
      "Urgent Ticket Escalation Logger",
      "When a support ticket is marked Urgent, log an executive escalation note on the ticket timeline.",
      "ticket_priority",
      "urgent",
      "log_activity",
      "SLA Escalation: Urgent ticket flagged for < 1h response target",
      1,
      3,
      isoHoursAgo(3),
      isoHoursAgo(240)
    ],
    [
      "SQL Auto-Engage Status Sync",
      "Promote SQL contacts with New lead status directly to In Progress for rapid AE outreach.",
      "contact_lifecycle",
      "sql",
      "promote_lead_status",
      "in_progress",
      0,
      2,
      isoHoursAgo(72),
      isoHoursAgo(180)
    ]
  ];
  for (const w of workflows) insertWorkflow.run(...w);
  const insertRun = db.prepare(`
    INSERT INTO workflow_runs (workflow_id, affected_count, summary, executed_at)
    VALUES (?, ?, ?, ?)
  `);
  insertRun.run(1, 2, "Created 2 follow-up tasks for MQL contacts (Zara Hussain, Rachel Sterling).", isoHoursAgo(14));
  insertRun.run(2, 2, "Created legal verification tasks for Meridian Enterprise CRM Rollout & Northstar Analytics Add-On.", isoHoursAgo(2));
  insertRun.run(3, 1, "Logged SLA escalation alert on ticket #1 (SSO SAML metadata refresh).", isoHoursAgo(3));
  ensureSecurityAndIntegrationsSeeded(db);
}

// server/routes.ts
function csvEscape(value) {
  const str = String(value ?? "");
  const safe = /^[=+\-@]/.test(str) ? `'${str}` : str;
  if (safe.includes(",") || safe.includes('"') || safe.includes("\n")) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}
function toCsv(headers, rows) {
  const lines = [headers.join(",")];
  for (const row of rows) {
    lines.push(headers.map((h) => csvEscape(row[h])).join(","));
  }
  return lines.join("\n");
}
function todayIso() {
  return (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
}
function addDaysIso(days) {
  const d = /* @__PURE__ */ new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}
function createApiRouter(db) {
  const router = express5.Router();
  function executeWorkflow(workflow) {
    const now = (/* @__PURE__ */ new Date()).toISOString();
    let affectedCount = 0;
    const affectedNames = [];
    if (workflow.trigger_type === "contact_lifecycle") {
      const contacts = db.prepare("SELECT * FROM contacts WHERE lifecycle_stage = ?").all(workflow.trigger_value);
      for (const c of contacts) {
        affectedCount++;
        affectedNames.push(`${c.first_name} ${c.last_name}`);
        if (workflow.action_type === "create_task") {
          db.prepare(
            `INSERT INTO tasks (title, type, priority, due_date, completed, contact_id, company_id, owner_id, created_at)
             VALUES (?, 'call', 'high', ?, 0, ?, ?, ?, ?)`
          ).run(
            `${workflow.action_config || "Follow up"} \u2014 ${c.first_name} ${c.last_name}`,
            addDaysIso(1),
            c.id,
            c.company_id ?? null,
            c.owner_id ?? 1,
            now
          );
        } else if (workflow.action_type === "log_activity") {
          db.prepare(
            `INSERT INTO activities (type, subject, body, contact_id, company_id, owner_id, created_at)
             VALUES ('workflow', ?, ?, ?, ?, ?, ?)`
          ).run(
            `Workflow: ${workflow.name}`,
            workflow.action_config || "Automated workflow action executed.",
            c.id,
            c.company_id ?? null,
            c.owner_id ?? 1,
            now
          );
        } else if (workflow.action_type === "promote_lead_status") {
          const nextStatus = workflow.action_config || "in_progress";
          db.prepare(
            `UPDATE contacts SET lead_status = ?, updated_at = ? WHERE id = ?`
          ).run(nextStatus, now, c.id);
          db.prepare(
            `INSERT INTO activities (type, subject, body, contact_id, company_id, owner_id, created_at)
             VALUES ('workflow', ?, ?, ?, ?, ?, ?)`
          ).run(
            `Lead status updated to ${nextStatus}`,
            `Automated by workflow "${workflow.name}".`,
            c.id,
            c.company_id ?? null,
            c.owner_id ?? 1,
            now
          );
        }
      }
    } else if (workflow.trigger_type === "deal_stage") {
      const deals = db.prepare("SELECT * FROM deals WHERE stage = ?").all(workflow.trigger_value);
      for (const d of deals) {
        affectedCount++;
        affectedNames.push(d.title);
        if (workflow.action_type === "create_task") {
          db.prepare(
            `INSERT INTO tasks (title, type, priority, due_date, completed, contact_id, company_id, deal_id, owner_id, created_at)
             VALUES (?, 'todo', 'high', ?, 0, ?, ?, ?, ?, ?)`
          ).run(
            `${workflow.action_config || "Deal action"} \u2014 ${d.title}`,
            addDaysIso(1),
            d.contact_id ?? null,
            d.company_id ?? null,
            d.id,
            d.owner_id ?? 1,
            now
          );
        } else {
          db.prepare(
            `INSERT INTO activities (type, subject, body, contact_id, company_id, deal_id, owner_id, created_at)
             VALUES ('workflow', ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            `Workflow: ${workflow.name}`,
            workflow.action_config || `Triggered on deal stage ${workflow.trigger_value}.`,
            d.contact_id ?? null,
            d.company_id ?? null,
            d.id,
            d.owner_id ?? 1,
            now
          );
        }
      }
    } else if (workflow.trigger_type === "ticket_priority") {
      const tickets = db.prepare(`SELECT * FROM tickets WHERE priority = ? AND status != 'closed'`).all(workflow.trigger_value);
      for (const t of tickets) {
        affectedCount++;
        affectedNames.push(t.subject);
        if (workflow.action_type === "create_task") {
          db.prepare(
            `INSERT INTO tasks (title, type, priority, due_date, completed, contact_id, company_id, owner_id, created_at)
             VALUES (?, 'call', 'urgent', ?, 0, ?, ?, ?, ?)`
          ).run(
            `${workflow.action_config || "Escalate ticket"} \u2014 ${t.subject}`,
            todayIso(),
            t.contact_id ?? null,
            t.company_id ?? null,
            t.owner_id ?? 4,
            now
          );
        } else {
          db.prepare(
            `INSERT INTO activities (type, subject, body, contact_id, company_id, ticket_id, owner_id, created_at)
             VALUES ('workflow', ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            `Workflow: ${workflow.name}`,
            workflow.action_config || `Escalated ${t.priority} priority ticket.`,
            t.contact_id ?? null,
            t.company_id ?? null,
            t.id,
            t.owner_id ?? 4,
            now
          );
        }
      }
    }
    const summary = affectedCount === 0 ? "No matching records found for this trigger condition." : `Executed on ${affectedCount} record${affectedCount === 1 ? "" : "s"}: ${affectedNames.slice(0, 3).join(", ")}${affectedNames.length > 3 ? ` +${affectedNames.length - 3} more` : ""}.`;
    const runResult = db.prepare(
      `INSERT INTO workflow_runs (workflow_id, affected_count, summary, executed_at)
         VALUES (?, ?, ?, ?)`
    ).run(workflow.id, affectedCount, summary, now);
    db.prepare(
      `UPDATE workflows SET run_count = run_count + 1, last_run_at = ? WHERE id = ?`
    ).run(now, workflow.id);
    const run = db.prepare("SELECT * FROM workflow_runs WHERE id = ?").get(Number(runResult.lastInsertRowid));
    return { affectedCount, summary, run };
  }
  router.get("/health", (_req, res) => {
    const contacts = db.prepare("SELECT COUNT(*) as c FROM contacts").get().c;
    const companies = db.prepare("SELECT COUNT(*) as c FROM companies").get().c;
    const deals = db.prepare("SELECT COUNT(*) as c FROM deals").get().c;
    const tickets = db.prepare("SELECT COUNT(*) as c FROM tickets").get().c;
    const isVercelEphemeral = Boolean(process.env.VERCEL && !process.env.CRM_DB_PATH);
    res.json({
      status: "ok",
      database: "sqlite",
      storage: isVercelEphemeral ? "SQLite (node:sqlite) \u2014 Ephemeral Vercel /tmp" : process.env.CRM_DB_PATH || "SQLite (node:sqlite) \u2014 Local data/crm.sqlite",
      ephemeral: isVercelEphemeral,
      counts: { contacts, companies, deals, tickets }
    });
  });
  router.get("/owners", (_req, res) => {
    const owners = db.prepare("SELECT id, name, email, role, rbac_role, avatar_color FROM owners ORDER BY id ASC").all();
    res.json(owners);
  });
  router.get("/pipeline-stages", (_req, res) => {
    const stages = db.prepare("SELECT * FROM pipeline_stages ORDER BY sort_order ASC").all();
    res.json(stages);
  });
  router.patch("/pipeline-stages/:id", (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare("SELECT * FROM pipeline_stages WHERE id = ?").get(id);
    if (!existing) {
      res.status(404).json({ error: "Pipeline stage not found" });
      return;
    }
    const label = typeof req.body.label === "string" && req.body.label.trim() ? req.body.label.trim() : existing.label;
    const probability = typeof req.body.probability === "number" ? Math.max(0, Math.min(100, Math.round(req.body.probability))) : existing.probability;
    const color = typeof req.body.color === "string" && req.body.color.trim() ? req.body.color.trim() : existing.color;
    db.prepare("UPDATE pipeline_stages SET label = ?, probability = ?, color = ? WHERE id = ?").run(
      label,
      probability,
      color,
      id
    );
    const updated = db.prepare("SELECT * FROM pipeline_stages WHERE id = ?").get(id);
    res.json(updated);
  });
  router.get("/dashboard", (_req, res) => {
    const stages = db.prepare("SELECT * FROM pipeline_stages ORDER BY sort_order ASC").all();
    const deals = db.prepare("SELECT * FROM deals").all();
    const stageMap = /* @__PURE__ */ new Map();
    for (const s of stages) stageMap.set(s.key, s);
    let openPipelineValue = 0;
    let weightedForecast = 0;
    let closedWonRevenue = 0;
    let closedWonCount = 0;
    let closedLostCount = 0;
    let openDealsCount = 0;
    for (const deal of deals) {
      const st = stageMap.get(deal.stage);
      const prob = st ? st.probability : 50;
      if (deal.stage === "closed_won") {
        closedWonRevenue += deal.amount;
        closedWonCount++;
      } else if (deal.stage === "closed_lost") {
        closedLostCount++;
      } else {
        openDealsCount++;
        openPipelineValue += deal.amount;
        weightedForecast += deal.amount * (prob / 100);
      }
    }
    const totalClosed = closedWonCount + closedLostCount;
    const winRate = totalClosed > 0 ? Math.round(closedWonCount / totalClosed * 100) : 0;
    const totalContacts = db.prepare("SELECT COUNT(*) as c FROM contacts").get().c;
    const totalCompanies = db.prepare("SELECT COUNT(*) as c FROM companies").get().c;
    const openTicketsCount = db.prepare(`SELECT COUNT(*) as c FROM tickets WHERE status != 'closed'`).get().c;
    const overdueTasksCount = db.prepare(`SELECT COUNT(*) as c FROM tasks WHERE completed = 0 AND due_date < ?`).get(todayIso()).c;
    const funnel = stages.filter((s) => s.key !== "closed_lost").map((s) => {
      const matching = deals.filter((d) => d.stage === s.key);
      const amount = matching.reduce((acc, d) => acc + d.amount, 0);
      return {
        key: s.key,
        label: s.label,
        color: s.color,
        probability: s.probability,
        count: matching.length,
        amount,
        weightedAmount: Math.round(amount * (s.probability / 100))
      };
    });
    const monthBuckets = [];
    const now = /* @__PURE__ */ new Date();
    for (let i = 4; i >= -1; i--) {
      const dt = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}`;
      const month = dt.toLocaleString("en-US", { month: "short" });
      monthBuckets.push({ key, month, won: 0, pipeline: 0 });
    }
    for (const deal of deals) {
      const ym = deal.close_date.slice(0, 7);
      const bucket = monthBuckets.find((b) => b.key === ym);
      if (!bucket) continue;
      if (deal.stage === "closed_won") {
        bucket.won += deal.amount;
      } else if (deal.stage !== "closed_lost") {
        bucket.pipeline += deal.amount;
      }
    }
    const lifecycleBreakdown = db.prepare(
      `SELECT lifecycle_stage as stage, COUNT(*) as count
         FROM contacts GROUP BY lifecycle_stage ORDER BY count DESC`
    ).all();
    const recentActivities = db.prepare(
      `SELECT a.*,
                (c.first_name || ' ' || c.last_name) as contact_name,
                co.name as company_name,
                d.title as deal_title,
                o.name as owner_name,
                o.avatar_color as owner_color
         FROM activities a
         LEFT JOIN contacts c ON c.id = a.contact_id
         LEFT JOIN companies co ON co.id = a.company_id
         LEFT JOIN deals d ON d.id = a.deal_id
         LEFT JOIN owners o ON o.id = a.owner_id
         ORDER BY a.created_at DESC
         LIMIT 10`
    ).all();
    const upcomingTasks = db.prepare(
      `SELECT t.*,
                (c.first_name || ' ' || c.last_name) as contact_name,
                co.name as company_name,
                d.title as deal_title,
                o.name as owner_name
         FROM tasks t
         LEFT JOIN contacts c ON c.id = t.contact_id
         LEFT JOIN companies co ON co.id = t.company_id
         LEFT JOIN deals d ON d.id = t.deal_id
         LEFT JOIN owners o ON o.id = t.owner_id
         WHERE t.completed = 0
         ORDER BY t.due_date ASC
         LIMIT 6`
    ).all();
    const upcomingMeetingsCount = db.prepare(`SELECT COUNT(*) as c FROM meetings WHERE status = 'scheduled'`).get().c;
    const unreadEmailsCount = db.prepare(`SELECT COUNT(*) as c FROM emails WHERE folder = 'inbox' AND is_read = 0`).get().c;
    const upcomingMeetings = db.prepare(
      `SELECT m.*,
                (c.first_name || ' ' || c.last_name) as contact_name,
                c.lifecycle_stage as contact_lifecycle,
                c.lead_status as contact_lead_status,
                co.name as company_name,
                d.title as deal_title,
                o.name as owner_name,
                o.avatar_color as owner_color
         FROM meetings m
         LEFT JOIN contacts c ON c.id = m.contact_id
         LEFT JOIN companies co ON co.id = m.company_id
         LEFT JOIN deals d ON d.id = m.deal_id
         LEFT JOIN owners o ON o.id = m.owner_id
         WHERE m.status = 'scheduled'
         ORDER BY m.start_time ASC
         LIMIT 5`
    ).all();
    const payload = {
      kpis: {
        openPipelineValue: Math.round(openPipelineValue),
        weightedForecast: Math.round(weightedForecast),
        closedWonRevenue: Math.round(closedWonRevenue),
        winRate,
        totalContacts,
        totalCompanies,
        openDealsCount,
        openTicketsCount,
        overdueTasksCount,
        upcomingMeetingsCount,
        unreadEmailsCount
      },
      funnel,
      monthlyRevenue: monthBuckets.map(({ month, won, pipeline }) => ({
        month,
        won: Math.round(won),
        pipeline: Math.round(pipeline)
      })),
      lifecycleBreakdown,
      recentActivities,
      upcomingTasks,
      upcomingMeetings
    };
    res.json(payload);
  });
  router.get("/search", (req, res) => {
    const q = String(req.query.q ?? "").trim();
    if (!q) {
      res.json({ contacts: [], companies: [], deals: [], tickets: [], tasks: [] });
      return;
    }
    const like = `%${q}%`;
    const contacts = db.prepare(
      `SELECT c.*, co.name as company_name, o.name as owner_name
         FROM contacts c
         LEFT JOIN companies co ON co.id = c.company_id
         LEFT JOIN owners o ON o.id = c.owner_id
         WHERE c.first_name LIKE ? OR c.last_name LIKE ? OR c.email LIKE ? OR c.job_title LIKE ?
         LIMIT 6`
    ).all(like, like, like, like);
    const companies = db.prepare(
      `SELECT co.*, o.name as owner_name
         FROM companies co
         LEFT JOIN owners o ON o.id = co.owner_id
         WHERE co.name LIKE ? OR co.domain LIKE ? OR co.industry LIKE ?
         LIMIT 6`
    ).all(like, like, like);
    const deals = db.prepare(
      `SELECT d.*, co.name as company_name, ps.label as stage_label, ps.color as stage_color
         FROM deals d
         LEFT JOIN companies co ON co.id = d.company_id
         LEFT JOIN pipeline_stages ps ON ps.key = d.stage
         WHERE d.title LIKE ? OR co.name LIKE ?
         LIMIT 6`
    ).all(like, like);
    const tickets = db.prepare(
      `SELECT t.*, co.name as company_name
         FROM tickets t
         LEFT JOIN companies co ON co.id = t.company_id
         WHERE t.subject LIKE ? OR t.description LIKE ? OR t.category LIKE ?
         LIMIT 6`
    ).all(like, like, like);
    const tasks = db.prepare(`SELECT * FROM tasks WHERE title LIKE ? LIMIT 6`).all(like);
    res.json({ contacts, companies, deals, tickets, tasks });
  });
  router.get("/contacts/export.csv", (_req, res) => {
    const rows = db.prepare(
      `SELECT c.id, c.first_name, c.last_name, c.email, c.phone,
                COALESCE(co.name, '') as business_name,
                COALESCE(c.client_type, '') as client_type,
                COALESCE(c.books_behind, '') as books_behind,
                COALESCE(c.current_software, '') as current_software,
                COALESCE(c.primary_service, '') as primary_service,
                COALESCE(c.help_message, '') as help_message,
                c.consent,
                c.lifecycle_stage, c.lead_status, c.source,
                COALESCE(o.name, '') as owner,
                COALESCE(ca.lead_type, '') as lead_type,
                COALESCE(ca.traffic_source, '') as traffic_source,
                COALESCE(ca.form_source, '') as form_source,
                COALESCE(ca.utm_source, '') as utm_source,
                COALESCE(ca.utm_medium, '') as utm_medium,
                COALESCE(ca.utm_campaign, '') as utm_campaign,
                COALESCE(ca.gclid, '') as gclid,
                COALESCE(ca.fbclid, '') as fbclid,
                COALESCE(ca.landing_url, '') as landing_url,
                COALESCE(ca.referrer, '') as referrer,
                c.created_at
         FROM contacts c
         LEFT JOIN companies co ON co.id = c.company_id
         LEFT JOIN owners o ON o.id = c.owner_id
         LEFT JOIN contact_attributions ca ON ca.contact_id = c.id
         ORDER BY c.id ASC`
    ).all();
    const csv = toCsv(
      [
        "id",
        "first_name",
        "last_name",
        "email",
        "phone",
        "business_name",
        "client_type",
        "books_behind",
        "current_software",
        "primary_service",
        "help_message",
        "consent",
        "lifecycle_stage",
        "lead_status",
        "source",
        "owner",
        "lead_type",
        "traffic_source",
        "form_source",
        "utm_source",
        "utm_medium",
        "utm_campaign",
        "gclid",
        "fbclid",
        "landing_url",
        "referrer",
        "created_at"
      ],
      rows
    );
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="pulsecrm-contacts.csv"');
    res.send(csv);
  });
  router.get("/contacts", (req, res) => {
    const search = String(req.query.search ?? "").trim();
    const lifecycle = String(req.query.lifecycle ?? "").trim();
    const ownerId = req.query.ownerId ? Number(req.query.ownerId) : null;
    const minScore = req.query.minScore ? Number(req.query.minScore) : 0;
    const leadType = String(req.query.leadType ?? "").trim();
    const trafficSource = String(req.query.trafficSource ?? "").trim();
    const formSource = String(req.query.formSource ?? "").trim();
    const clauses = [];
    const params = [];
    if (search) {
      clauses.push(
        "(c.first_name LIKE ? OR c.last_name LIKE ? OR c.email LIKE ? OR c.phone LIKE ? OR co.name LIKE ? OR COALESCE(c.current_software, '') LIKE ? OR COALESCE(c.primary_service, '') LIKE ?)"
      );
      const like = `%${search}%`;
      params.push(like, like, like, like, like, like, like);
    }
    if (lifecycle && lifecycle !== "all") {
      clauses.push("c.lifecycle_stage = ?");
      params.push(lifecycle);
    }
    if (ownerId) {
      clauses.push("c.owner_id = ?");
      params.push(ownerId);
    }
    if (leadType && leadType !== "all") {
      clauses.push("ca.lead_type = ?");
      params.push(leadType);
    }
    if (trafficSource && trafficSource !== "all") {
      clauses.push("ca.traffic_source = ?");
      params.push(trafficSource);
    }
    if (formSource && formSource !== "all") {
      clauses.push("ca.form_source = ?");
      params.push(formSource);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = db.prepare(
      `SELECT c.*,
                co.name as company_name,
                o.name as owner_name,
                o.avatar_color as owner_color,
                ca.lead_type as lead_type,
                ca.traffic_source as traffic_source,
                ca.form_source as form_source,
                ca.utm_source as utm_source,
                ca.utm_medium as utm_medium,
                ca.utm_campaign as utm_campaign,
                ca.gclid as gclid,
                ca.fbclid as fbclid,
                ca.landing_url as landing_url,
                ca.referrer as referrer,
                (SELECT COUNT(*) FROM deals d WHERE d.contact_id = c.id) as deal_count,
                MIN(100,
                  (CASE c.lifecycle_stage
                    WHEN 'evangelist' THEN 85
                    WHEN 'customer' THEN 80
                    WHEN 'opportunity' THEN 68
                    WHEN 'sql' THEN 56
                    WHEN 'mql' THEN 42
                    WHEN 'lead' THEN 25
                    ELSE 12
                  END)
                  + (CASE WHEN EXISTS (SELECT 1 FROM meetings m WHERE m.contact_id = c.id AND m.status IN ('scheduled','completed')) THEN 16 ELSE 0 END)
                  + (CASE WHEN EXISTS (SELECT 1 FROM emails e WHERE e.contact_id = c.id AND e.direction = 'inbound') THEN 10 ELSE 0 END)
                  + (CASE WHEN EXISTS (SELECT 1 FROM deals d WHERE d.contact_id = c.id AND d.stage != 'closed_lost') THEN 12 ELSE 0 END)
                  + (CASE WHEN c.company_id IS NOT NULL THEN 5 ELSE 0 END)
                ) as lead_score
         FROM contacts c
         LEFT JOIN companies co ON co.id = c.company_id
         LEFT JOIN owners o ON o.id = c.owner_id
         LEFT JOIN contact_attributions ca ON ca.contact_id = c.id
         ${where}
         ORDER BY c.updated_at DESC`
    ).all(...params);
    const filtered = minScore > 0 ? rows.filter((r) => (r.lead_score ?? 0) >= minScore) : rows;
    res.json(filtered);
  });
  router.get("/contacts/:id", (req, res) => {
    const id = Number(req.params.id);
    const record = db.prepare(
      `SELECT c.*,
                co.name as company_name,
                o.name as owner_name,
                o.avatar_color as owner_color,
                MIN(100,
                  (CASE c.lifecycle_stage
                    WHEN 'evangelist' THEN 85
                    WHEN 'customer' THEN 80
                    WHEN 'opportunity' THEN 68
                    WHEN 'sql' THEN 56
                    WHEN 'mql' THEN 42
                    WHEN 'lead' THEN 25
                    ELSE 12
                  END)
                  + (CASE WHEN EXISTS (SELECT 1 FROM meetings m WHERE m.contact_id = c.id AND m.status IN ('scheduled','completed')) THEN 16 ELSE 0 END)
                  + (CASE WHEN EXISTS (SELECT 1 FROM emails e WHERE e.contact_id = c.id AND e.direction = 'inbound') THEN 10 ELSE 0 END)
                  + (CASE WHEN EXISTS (SELECT 1 FROM deals d WHERE d.contact_id = c.id AND d.stage != 'closed_lost') THEN 12 ELSE 0 END)
                  + (CASE WHEN c.company_id IS NOT NULL THEN 5 ELSE 0 END)
                ) as lead_score
         FROM contacts c
         LEFT JOIN companies co ON co.id = c.company_id
         LEFT JOIN owners o ON o.id = c.owner_id
         WHERE c.id = ?`
    ).get(id);
    if (!record) {
      res.status(404).json({ error: "Contact not found" });
      return;
    }
    const attribution = db.prepare("SELECT * FROM contact_attributions WHERE contact_id = ?").get(id) ?? null;
    const company = record.company_id ? db.prepare("SELECT * FROM companies WHERE id = ?").get(record.company_id) : null;
    const deals = db.prepare(
      `SELECT d.*, ps.label as stage_label, ps.color as stage_color, ps.probability as stage_probability
         FROM deals d
         LEFT JOIN pipeline_stages ps ON ps.key = d.stage
         WHERE d.contact_id = ?
         ORDER BY d.updated_at DESC`
    ).all(id);
    const tickets = db.prepare("SELECT * FROM tickets WHERE contact_id = ? ORDER BY updated_at DESC").all(id);
    const tasks = db.prepare("SELECT * FROM tasks WHERE contact_id = ? ORDER BY completed ASC, due_date ASC").all(id);
    const activities = db.prepare(
      `SELECT a.*, o.name as owner_name, o.avatar_color as owner_color
         FROM activities a
         LEFT JOIN owners o ON o.id = a.owner_id
         WHERE a.contact_id = ?
         ORDER BY a.created_at DESC`
    ).all(id);
    const meetings = db.prepare("SELECT * FROM meetings WHERE contact_id = ? ORDER BY start_time DESC").all(id);
    const emails = db.prepare("SELECT * FROM emails WHERE contact_id = ? ORDER BY sent_at DESC LIMIT 10").all(id);
    res.json({ record, attribution, company, deals, tickets, tasks, activities, meetings, emails });
  });
  router.post("/contacts", (req, res) => {
    const {
      first_name,
      last_name = "",
      email,
      phone = "",
      job_title = "",
      lifecycle_stage = "lead",
      lead_status = "new",
      source = "Direct Entry",
      company_id = null,
      owner_id = 1,
      client_type = null,
      books_behind = null,
      current_software = null,
      primary_service = null,
      help_message = null,
      consent = 0
    } = req.body ?? {};
    if (!first_name?.trim() || !email?.trim()) {
      res.status(400).json({ error: "first_name and email are required" });
      return;
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    try {
      const normalizedClientType = client_type && CLIENT_TYPE_OPTIONS.includes(String(client_type)) ? String(client_type) : null;
      const normalizedBooksBehind = books_behind && BOOKS_BEHIND_OPTIONS.includes(String(books_behind)) ? String(books_behind) : null;
      const normalizedSoftware = current_software && CURRENT_SOFTWARE_OPTIONS.includes(String(current_software)) ? String(current_software) : null;
      const normalizedService = primary_service && PRIMARY_SERVICE_OPTIONS.includes(String(primary_service)) ? String(primary_service) : null;
      const normalizedHelp = help_message ? String(help_message).trim().slice(0, 2e3) : null;
      const consentFlag = consent ? 1 : 0;
      const result = db.prepare(
        `INSERT INTO contacts
            (first_name, last_name, email, phone, job_title, lifecycle_stage, lead_status, source,
             company_id, owner_id, client_type, books_behind, current_software, primary_service,
             help_message, consent, consent_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        first_name.trim(),
        String(last_name ?? "").trim(),
        email.trim().toLowerCase(),
        String(phone).trim(),
        String(job_title).trim(),
        lifecycle_stage,
        lead_status,
        source,
        company_id ? Number(company_id) : null,
        owner_id ? Number(owner_id) : 1,
        normalizedClientType,
        normalizedBooksBehind,
        normalizedSoftware,
        normalizedService,
        normalizedHelp,
        consentFlag,
        consentFlag ? now : null,
        now,
        now
      );
      const contactId = Number(result.lastInsertRowid);
      db.prepare(
        `INSERT INTO activities (type, subject, body, contact_id, company_id, owner_id, created_at)
         VALUES ('note', 'Contact Created', ?, ?, ?, ?, ?)`
      ).run(
        `${first_name.trim()} ${last_name.trim()} added as ${lifecycle_stage.toUpperCase()} (${source}).`,
        contactId,
        company_id ? Number(company_id) : null,
        owner_id ? Number(owner_id) : 1,
        now
      );
      const created = db.prepare(
        `SELECT c.*, co.name as company_name, o.name as owner_name, o.avatar_color as owner_color
           FROM contacts c
           LEFT JOIN companies co ON co.id = c.company_id
           LEFT JOIN owners o ON o.id = c.owner_id
           WHERE c.id = ?`
      ).get(contactId);
      dispatchOutboundWebhooks(
        db,
        "contact.created",
        { id: contactId, email: email.trim().toLowerCase(), lifecycle_stage },
        `Contact created: ${first_name.trim()} ${last_name.trim()} (${email.trim().toLowerCase()})`
      );
      res.status(201).json(created);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to create contact";
      if (msg.includes("UNIQUE")) {
        res.status(409).json({ error: "A contact with this email already exists" });
        return;
      }
      res.status(400).json({ error: msg });
    }
  });
  router.patch("/contacts/:id", (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare("SELECT * FROM contacts WHERE id = ?").get(id);
    if (!existing) {
      res.status(404).json({ error: "Contact not found" });
      return;
    }
    const b = req.body ?? {};
    function resolveOptionalEnum(raw, allowed, fallback, fieldName) {
      if (raw === void 0) return fallback ?? null;
      if (raw === null) return null;
      const trimmed = String(raw).trim();
      if (!trimmed) return null;
      if (!allowed.includes(trimmed)) {
        throw new Error(`Invalid option for ${fieldName}: "${trimmed}"`);
      }
      return trimmed;
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    try {
      const nextClientType = resolveOptionalEnum(
        b.client_type,
        CLIENT_TYPE_OPTIONS,
        existing.client_type,
        "client_type"
      );
      const nextBooksBehind = resolveOptionalEnum(
        b.books_behind,
        BOOKS_BEHIND_OPTIONS,
        existing.books_behind,
        "books_behind"
      );
      const nextSoftware = resolveOptionalEnum(
        b.current_software,
        CURRENT_SOFTWARE_OPTIONS,
        existing.current_software,
        "current_software"
      );
      const nextService = resolveOptionalEnum(
        b.primary_service,
        PRIMARY_SERVICE_OPTIONS,
        existing.primary_service,
        "primary_service"
      );
      const nextHelpMessage = b.help_message !== void 0 ? b.help_message === null || !String(b.help_message).trim() ? null : String(b.help_message).trim().slice(0, 2e3) : existing.help_message ?? null;
      db.prepare(
        `UPDATE contacts SET
          first_name = ?, last_name = ?, email = ?, phone = ?, job_title = ?,
          lifecycle_stage = ?, lead_status = ?, source = ?, company_id = ?, owner_id = ?,
          client_type = ?, books_behind = ?, current_software = ?, primary_service = ?, help_message = ?,
          updated_at = ?
         WHERE id = ?`
      ).run(
        b.first_name !== void 0 ? String(b.first_name).trim() : existing.first_name,
        b.last_name !== void 0 ? String(b.last_name).trim() : existing.last_name,
        b.email !== void 0 ? String(b.email).trim().toLowerCase() : existing.email,
        b.phone !== void 0 ? String(b.phone).trim() : existing.phone,
        b.job_title !== void 0 ? String(b.job_title).trim() : existing.job_title,
        b.lifecycle_stage ?? existing.lifecycle_stage,
        b.lead_status ?? existing.lead_status,
        b.source ?? existing.source,
        b.company_id !== void 0 ? b.company_id ? Number(b.company_id) : null : existing.company_id,
        b.owner_id !== void 0 ? b.owner_id ? Number(b.owner_id) : null : existing.owner_id,
        nextClientType,
        nextBooksBehind,
        nextSoftware,
        nextService,
        nextHelpMessage,
        now,
        id
      );
      const updated = db.prepare(
        `SELECT c.*, co.name as company_name, o.name as owner_name, o.avatar_color as owner_color,
                  ca.lead_type as lead_type, ca.traffic_source as traffic_source, ca.form_source as form_source
           FROM contacts c
           LEFT JOIN companies co ON co.id = c.company_id
           LEFT JOIN owners o ON o.id = c.owner_id
           LEFT JOIN contact_attributions ca ON ca.contact_id = c.id
           WHERE c.id = ?`
      ).get(id);
      res.json(updated);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Update failed" });
    }
  });
  router.delete("/contacts/:id", (req, res) => {
    const id = Number(req.params.id);
    const info = db.prepare("DELETE FROM contacts WHERE id = ?").run(id);
    if (info.changes === 0) {
      res.status(404).json({ error: "Contact not found" });
      return;
    }
    res.json({ deleted: true, id });
  });
  router.get("/companies/export.csv", (_req, res) => {
    const rows = db.prepare(
      `SELECT co.id, co.name, co.domain, co.industry, co.employees, co.annual_revenue,
                co.city, co.country, co.lifecycle_stage, COALESCE(o.name, '') as owner, co.created_at
         FROM companies co
         LEFT JOIN owners o ON o.id = co.owner_id
         ORDER BY co.id ASC`
    ).all();
    const csv = toCsv(
      ["id", "name", "domain", "industry", "employees", "annual_revenue", "city", "country", "lifecycle_stage", "owner", "created_at"],
      rows
    );
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="pulsecrm-companies.csv"');
    res.send(csv);
  });
  router.get("/companies", (req, res) => {
    const search = String(req.query.search ?? "").trim();
    const industry = String(req.query.industry ?? "").trim();
    const clauses = [];
    const params = [];
    if (search) {
      clauses.push("(co.name LIKE ? OR co.domain LIKE ? OR co.industry LIKE ? OR co.city LIKE ?)");
      const like = `%${search}%`;
      params.push(like, like, like, like);
    }
    if (industry && industry !== "all") {
      clauses.push("co.industry = ?");
      params.push(industry);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = db.prepare(
      `SELECT co.*,
                o.name as owner_name,
                o.avatar_color as owner_color,
                (SELECT COUNT(*) FROM contacts c WHERE c.company_id = co.id) as contact_count,
                (SELECT COUNT(*) FROM deals d WHERE d.company_id = co.id) as deal_count,
                (SELECT COALESCE(SUM(d.amount), 0) FROM deals d WHERE d.company_id = co.id AND d.stage != 'closed_lost') as total_deal_value
         FROM companies co
         LEFT JOIN owners o ON o.id = co.owner_id
         ${where}
         ORDER BY co.updated_at DESC`
    ).all(...params);
    res.json(rows);
  });
  router.get("/companies/:id", (req, res) => {
    const id = Number(req.params.id);
    const record = db.prepare(
      `SELECT co.*, o.name as owner_name, o.avatar_color as owner_color
         FROM companies co
         LEFT JOIN owners o ON o.id = co.owner_id
         WHERE co.id = ?`
    ).get(id);
    if (!record) {
      res.status(404).json({ error: "Company not found" });
      return;
    }
    const contacts = db.prepare("SELECT * FROM contacts WHERE company_id = ? ORDER BY updated_at DESC").all(id);
    const deals = db.prepare(
      `SELECT d.*, ps.label as stage_label, ps.color as stage_color, ps.probability as stage_probability
         FROM deals d
         LEFT JOIN pipeline_stages ps ON ps.key = d.stage
         WHERE d.company_id = ?
         ORDER BY d.updated_at DESC`
    ).all(id);
    const tickets = db.prepare("SELECT * FROM tickets WHERE company_id = ? ORDER BY updated_at DESC").all(id);
    const tasks = db.prepare("SELECT * FROM tasks WHERE company_id = ? ORDER BY completed ASC, due_date ASC").all(id);
    const activities = db.prepare(
      `SELECT a.*, o.name as owner_name, o.avatar_color as owner_color
         FROM activities a
         LEFT JOIN owners o ON o.id = a.owner_id
         WHERE a.company_id = ?
         ORDER BY a.created_at DESC`
    ).all(id);
    const meetings = db.prepare("SELECT * FROM meetings WHERE company_id = ? ORDER BY start_time DESC").all(id);
    const emails = db.prepare("SELECT * FROM emails WHERE company_id = ? ORDER BY sent_at DESC LIMIT 10").all(id);
    res.json({ record, contacts, deals, tickets, tasks, activities, meetings, emails });
  });
  router.post("/companies", (req, res) => {
    const {
      name,
      domain = "",
      industry = "Technology",
      employees = 0,
      annual_revenue = 0,
      city = "",
      country = "United States",
      lifecycle_stage = "lead",
      owner_id = 1
    } = req.body ?? {};
    if (!name?.trim()) {
      res.status(400).json({ error: "Company name is required" });
      return;
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const result = db.prepare(
      `INSERT INTO companies
          (name, domain, industry, employees, annual_revenue, city, country, lifecycle_stage, owner_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      name.trim(),
      String(domain).trim().toLowerCase(),
      String(industry).trim(),
      Number(employees) || 0,
      Number(annual_revenue) || 0,
      String(city).trim(),
      String(country).trim(),
      lifecycle_stage,
      owner_id ? Number(owner_id) : 1,
      now,
      now
    );
    const companyId = Number(result.lastInsertRowid);
    const created = db.prepare(
      `SELECT co.*, o.name as owner_name, o.avatar_color as owner_color,
                0 as contact_count, 0 as deal_count, 0 as total_deal_value
         FROM companies co
         LEFT JOIN owners o ON o.id = co.owner_id
         WHERE co.id = ?`
    ).get(companyId);
    res.status(201).json(created);
  });
  router.patch("/companies/:id", (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare("SELECT * FROM companies WHERE id = ?").get(id);
    if (!existing) {
      res.status(404).json({ error: "Company not found" });
      return;
    }
    const b = req.body ?? {};
    const now = (/* @__PURE__ */ new Date()).toISOString();
    db.prepare(
      `UPDATE companies SET
        name = ?, domain = ?, industry = ?, employees = ?, annual_revenue = ?,
        city = ?, country = ?, lifecycle_stage = ?, owner_id = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      b.name !== void 0 ? String(b.name).trim() : existing.name,
      b.domain !== void 0 ? String(b.domain).trim().toLowerCase() : existing.domain,
      b.industry ?? existing.industry,
      b.employees !== void 0 ? Number(b.employees) : existing.employees,
      b.annual_revenue !== void 0 ? Number(b.annual_revenue) : existing.annual_revenue,
      b.city !== void 0 ? String(b.city).trim() : existing.city,
      b.country !== void 0 ? String(b.country).trim() : existing.country,
      b.lifecycle_stage ?? existing.lifecycle_stage,
      b.owner_id !== void 0 ? b.owner_id ? Number(b.owner_id) : null : existing.owner_id,
      now,
      id
    );
    const updated = db.prepare(
      `SELECT co.*, o.name as owner_name, o.avatar_color as owner_color
         FROM companies co
         LEFT JOIN owners o ON o.id = co.owner_id
         WHERE co.id = ?`
    ).get(id);
    res.json(updated);
  });
  router.delete("/companies/:id", (req, res) => {
    const id = Number(req.params.id);
    const info = db.prepare("DELETE FROM companies WHERE id = ?").run(id);
    if (info.changes === 0) {
      res.status(404).json({ error: "Company not found" });
      return;
    }
    res.json({ deleted: true, id });
  });
  router.get("/deals/export.csv", (_req, res) => {
    const rows = db.prepare(
      `SELECT d.id, d.title, d.amount, ps.label as stage, ps.probability, d.priority, d.close_date,
                COALESCE(co.name, '') as company,
                COALESCE(c.first_name || ' ' || c.last_name, '') as contact,
                COALESCE(o.name, '') as owner
         FROM deals d
         LEFT JOIN pipeline_stages ps ON ps.key = d.stage
         LEFT JOIN companies co ON co.id = d.company_id
         LEFT JOIN contacts c ON c.id = d.contact_id
         LEFT JOIN owners o ON o.id = d.owner_id
         ORDER BY d.id ASC`
    ).all();
    const csv = toCsv(
      ["id", "title", "amount", "stage", "probability", "priority", "close_date", "company", "contact", "owner"],
      rows
    );
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="pulsecrm-deals.csv"');
    res.send(csv);
  });
  router.get("/deals", (req, res) => {
    const search = String(req.query.search ?? "").trim();
    const stage = String(req.query.stage ?? "").trim();
    const clauses = [];
    const params = [];
    if (search) {
      clauses.push("(d.title LIKE ? OR co.name LIKE ? OR c.first_name LIKE ? OR c.last_name LIKE ?)");
      const like = `%${search}%`;
      params.push(like, like, like, like);
    }
    if (stage && stage !== "all") {
      clauses.push("d.stage = ?");
      params.push(stage);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = db.prepare(
      `SELECT d.*,
                ps.label as stage_label,
                ps.probability as stage_probability,
                ps.color as stage_color,
                co.name as company_name,
                (c.first_name || ' ' || c.last_name) as contact_name,
                o.name as owner_name,
                o.avatar_color as owner_color
         FROM deals d
         LEFT JOIN pipeline_stages ps ON ps.key = d.stage
         LEFT JOIN companies co ON co.id = d.company_id
         LEFT JOIN contacts c ON c.id = d.contact_id
         LEFT JOIN owners o ON o.id = d.owner_id
         ${where}
         ORDER BY d.updated_at DESC`
    ).all(...params);
    res.json(rows);
  });
  router.get("/deals/:id", (req, res) => {
    const id = Number(req.params.id);
    const record = db.prepare(
      `SELECT d.*, ps.label as stage_label, ps.probability as stage_probability, ps.color as stage_color,
                co.name as company_name, (c.first_name || ' ' || c.last_name) as contact_name,
                o.name as owner_name, o.avatar_color as owner_color
         FROM deals d
         LEFT JOIN pipeline_stages ps ON ps.key = d.stage
         LEFT JOIN companies co ON co.id = d.company_id
         LEFT JOIN contacts c ON c.id = d.contact_id
         LEFT JOIN owners o ON o.id = d.owner_id
         WHERE d.id = ?`
    ).get(id);
    if (!record) {
      res.status(404).json({ error: "Deal not found" });
      return;
    }
    const company = record.company_id ? db.prepare("SELECT * FROM companies WHERE id = ?").get(record.company_id) : null;
    const contact = record.contact_id ? db.prepare("SELECT * FROM contacts WHERE id = ?").get(record.contact_id) : null;
    const tasks = db.prepare("SELECT * FROM tasks WHERE deal_id = ? ORDER BY completed ASC, due_date ASC").all(id);
    const activities = db.prepare(
      `SELECT a.*, o.name as owner_name, o.avatar_color as owner_color
         FROM activities a
         LEFT JOIN owners o ON o.id = a.owner_id
         WHERE a.deal_id = ?
         ORDER BY a.created_at DESC`
    ).all(id);
    res.json({ record, company, contact, tasks, activities });
  });
  router.post("/deals", (req, res) => {
    const {
      title,
      amount = 0,
      stage = "appointment_scheduled",
      priority = "medium",
      close_date = addDaysIso(30),
      company_id = null,
      contact_id = null,
      owner_id = 1
    } = req.body ?? {};
    if (!title?.trim()) {
      res.status(400).json({ error: "Deal title is required" });
      return;
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const result = db.prepare(
      `INSERT INTO deals
          (title, amount, stage, priority, close_date, company_id, contact_id, owner_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      title.trim(),
      Number(amount) || 0,
      stage,
      priority,
      close_date,
      company_id ? Number(company_id) : null,
      contact_id ? Number(contact_id) : null,
      owner_id ? Number(owner_id) : 1,
      now,
      now
    );
    const dealId = Number(result.lastInsertRowid);
    db.prepare(
      `INSERT INTO activities (type, subject, body, contact_id, company_id, deal_id, owner_id, created_at)
       VALUES ('deal_stage', 'Deal Created', ?, ?, ?, ?, ?, ?)`
    ).run(
      `Created deal "${title.trim()}" valued at $${(Number(amount) || 0).toLocaleString()}.`,
      contact_id ? Number(contact_id) : null,
      company_id ? Number(company_id) : null,
      dealId,
      owner_id ? Number(owner_id) : 1,
      now
    );
    const created = db.prepare(
      `SELECT d.*, ps.label as stage_label, ps.probability as stage_probability, ps.color as stage_color,
                co.name as company_name, (c.first_name || ' ' || c.last_name) as contact_name,
                o.name as owner_name, o.avatar_color as owner_color
         FROM deals d
         LEFT JOIN pipeline_stages ps ON ps.key = d.stage
         LEFT JOIN companies co ON co.id = d.company_id
         LEFT JOIN contacts c ON c.id = d.contact_id
         LEFT JOIN owners o ON o.id = d.owner_id
         WHERE d.id = ?`
    ).get(dealId);
    res.status(201).json(created);
  });
  router.patch("/deals/:id", (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare("SELECT * FROM deals WHERE id = ?").get(id);
    if (!existing) {
      res.status(404).json({ error: "Deal not found" });
      return;
    }
    const b = req.body ?? {};
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const nextStage = b.stage ?? existing.stage;
    const nextTitle = b.title !== void 0 ? String(b.title).trim() : existing.title;
    const nextAmount = b.amount !== void 0 ? Number(b.amount) : existing.amount;
    const nextCompanyId = b.company_id !== void 0 ? b.company_id ? Number(b.company_id) : null : existing.company_id;
    const nextContactId = b.contact_id !== void 0 ? b.contact_id ? Number(b.contact_id) : null : existing.contact_id;
    const nextOwnerId = b.owner_id !== void 0 ? b.owner_id ? Number(b.owner_id) : null : existing.owner_id;
    db.prepare(
      `UPDATE deals SET
        title = ?, amount = ?, stage = ?, priority = ?, close_date = ?,
        company_id = ?, contact_id = ?, owner_id = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      nextTitle,
      nextAmount,
      nextStage,
      b.priority ?? existing.priority,
      b.close_date ?? existing.close_date,
      nextCompanyId,
      nextContactId,
      nextOwnerId,
      now,
      id
    );
    if (nextStage !== existing.stage) {
      const stageRow = db.prepare("SELECT label FROM pipeline_stages WHERE key = ?").get(nextStage);
      const stageLabel = stageRow?.label ?? nextStage;
      db.prepare(
        `INSERT INTO activities (type, subject, body, contact_id, company_id, deal_id, owner_id, created_at)
         VALUES ('deal_stage', ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        `Deal moved to ${stageLabel}`,
        `${nextTitle} ($${nextAmount.toLocaleString()}) transitioned to ${stageLabel}.`,
        nextContactId,
        nextCompanyId,
        id,
        nextOwnerId ?? 1,
        now
      );
      const matchingWorkflows = db.prepare(
        `SELECT * FROM workflows WHERE is_active = 1 AND trigger_type = 'deal_stage' AND trigger_value = ?`
      ).all(nextStage);
      for (const wf of matchingWorkflows) {
        if (wf.action_type === "create_task") {
          db.prepare(
            `INSERT INTO tasks (title, type, priority, due_date, completed, contact_id, company_id, deal_id, owner_id, created_at)
             VALUES (?, 'todo', 'high', ?, 0, ?, ?, ?, ?, ?)`
          ).run(
            `${wf.action_config || wf.name} \u2014 ${nextTitle}`,
            addDaysIso(1),
            nextContactId,
            nextCompanyId,
            id,
            nextOwnerId ?? 1,
            now
          );
        }
        db.prepare(
          `INSERT INTO workflow_runs (workflow_id, affected_count, summary, executed_at)
           VALUES (?, 1, ?, ?)`
        ).run(wf.id, `Auto-triggered on deal "${nextTitle}" moving to ${stageLabel}.`, now);
        db.prepare(`UPDATE workflows SET run_count = run_count + 1, last_run_at = ? WHERE id = ?`).run(
          now,
          wf.id
        );
      }
      dispatchOutboundWebhooks(
        db,
        "deal.stage_changed",
        { id, title: nextTitle, amount: nextAmount, stage: nextStage, stage_label: stageLabel },
        `${nextTitle} -> ${stageLabel} ($${nextAmount.toLocaleString()})`
      );
    }
    const updated = db.prepare(
      `SELECT d.*, ps.label as stage_label, ps.probability as stage_probability, ps.color as stage_color,
                co.name as company_name, (c.first_name || ' ' || c.last_name) as contact_name,
                o.name as owner_name, o.avatar_color as owner_color
         FROM deals d
         LEFT JOIN pipeline_stages ps ON ps.key = d.stage
         LEFT JOIN companies co ON co.id = d.company_id
         LEFT JOIN contacts c ON c.id = d.contact_id
         LEFT JOIN owners o ON o.id = d.owner_id
         WHERE d.id = ?`
    ).get(id);
    res.json(updated);
  });
  router.delete("/deals/:id", (req, res) => {
    const id = Number(req.params.id);
    const info = db.prepare("DELETE FROM deals WHERE id = ?").run(id);
    if (info.changes === 0) {
      res.status(404).json({ error: "Deal not found" });
      return;
    }
    res.json({ deleted: true, id });
  });
  router.get("/tickets", (req, res) => {
    const search = String(req.query.search ?? "").trim();
    const status = String(req.query.status ?? "").trim();
    const priority = String(req.query.priority ?? "").trim();
    const clauses = [];
    const params = [];
    if (search) {
      clauses.push("(t.subject LIKE ? OR t.description LIKE ? OR co.name LIKE ?)");
      const like = `%${search}%`;
      params.push(like, like, like);
    }
    if (status && status !== "all") {
      clauses.push("t.status = ?");
      params.push(status);
    }
    if (priority && priority !== "all") {
      clauses.push("t.priority = ?");
      params.push(priority);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = db.prepare(
      `SELECT t.*,
                co.name as company_name,
                (c.first_name || ' ' || c.last_name) as contact_name,
                o.name as owner_name,
                o.avatar_color as owner_color
         FROM tickets t
         LEFT JOIN companies co ON co.id = t.company_id
         LEFT JOIN contacts c ON c.id = t.contact_id
         LEFT JOIN owners o ON o.id = t.owner_id
         ${where}
         ORDER BY t.updated_at DESC`
    ).all(...params);
    res.json(rows);
  });
  router.get("/tickets/:id", (req, res) => {
    const id = Number(req.params.id);
    const record = db.prepare(
      `SELECT t.*, co.name as company_name, (c.first_name || ' ' || c.last_name) as contact_name,
                o.name as owner_name, o.avatar_color as owner_color
         FROM tickets t
         LEFT JOIN companies co ON co.id = t.company_id
         LEFT JOIN contacts c ON c.id = t.contact_id
         LEFT JOIN owners o ON o.id = t.owner_id
         WHERE t.id = ?`
    ).get(id);
    if (!record) {
      res.status(404).json({ error: "Ticket not found" });
      return;
    }
    const company = record.company_id ? db.prepare("SELECT * FROM companies WHERE id = ?").get(record.company_id) : null;
    const contact = record.contact_id ? db.prepare("SELECT * FROM contacts WHERE id = ?").get(record.contact_id) : null;
    const activities = db.prepare(
      `SELECT a.*, o.name as owner_name, o.avatar_color as owner_color
         FROM activities a
         LEFT JOIN owners o ON o.id = a.owner_id
         WHERE a.ticket_id = ?
         ORDER BY a.created_at DESC`
    ).all(id);
    res.json({ record, company, contact, activities });
  });
  router.post("/tickets", (req, res) => {
    const {
      subject,
      description = "",
      status = "new",
      priority = "medium",
      category = "General Inquiry",
      company_id = null,
      contact_id = null,
      owner_id = 4
    } = req.body ?? {};
    if (!subject?.trim()) {
      res.status(400).json({ error: "Ticket subject is required" });
      return;
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const result = db.prepare(
      `INSERT INTO tickets
          (subject, description, status, priority, category, company_id, contact_id, owner_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      subject.trim(),
      String(description).trim(),
      status,
      priority,
      category,
      company_id ? Number(company_id) : null,
      contact_id ? Number(contact_id) : null,
      owner_id ? Number(owner_id) : 4,
      now,
      now
    );
    const ticketId = Number(result.lastInsertRowid);
    const created = db.prepare(
      `SELECT t.*, co.name as company_name, (c.first_name || ' ' || c.last_name) as contact_name,
                o.name as owner_name, o.avatar_color as owner_color
         FROM tickets t
         LEFT JOIN companies co ON co.id = t.company_id
         LEFT JOIN contacts c ON c.id = t.contact_id
         LEFT JOIN owners o ON o.id = t.owner_id
         WHERE t.id = ?`
    ).get(ticketId);
    dispatchOutboundWebhooks(
      db,
      "ticket.created",
      { id: ticketId, subject: subject.trim(), priority, category },
      `Ticket #${ticketId} created: ${subject.trim()} (${priority})`
    );
    res.status(201).json(created);
  });
  router.patch("/tickets/:id", (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare("SELECT * FROM tickets WHERE id = ?").get(id);
    if (!existing) {
      res.status(404).json({ error: "Ticket not found" });
      return;
    }
    const b = req.body ?? {};
    const now = (/* @__PURE__ */ new Date()).toISOString();
    db.prepare(
      `UPDATE tickets SET
        subject = ?, description = ?, status = ?, priority = ?, category = ?,
        company_id = ?, contact_id = ?, owner_id = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      b.subject !== void 0 ? String(b.subject).trim() : existing.subject,
      b.description !== void 0 ? String(b.description).trim() : existing.description,
      b.status ?? existing.status,
      b.priority ?? existing.priority,
      b.category ?? existing.category,
      b.company_id !== void 0 ? b.company_id ? Number(b.company_id) : null : existing.company_id,
      b.contact_id !== void 0 ? b.contact_id ? Number(b.contact_id) : null : existing.contact_id,
      b.owner_id !== void 0 ? b.owner_id ? Number(b.owner_id) : null : existing.owner_id,
      now,
      id
    );
    const updated = db.prepare(
      `SELECT t.*, co.name as company_name, (c.first_name || ' ' || c.last_name) as contact_name,
                o.name as owner_name, o.avatar_color as owner_color
         FROM tickets t
         LEFT JOIN companies co ON co.id = t.company_id
         LEFT JOIN contacts c ON c.id = t.contact_id
         LEFT JOIN owners o ON o.id = t.owner_id
         WHERE t.id = ?`
    ).get(id);
    res.json(updated);
  });
  router.delete("/tickets/:id", (req, res) => {
    const id = Number(req.params.id);
    const info = db.prepare("DELETE FROM tickets WHERE id = ?").run(id);
    if (info.changes === 0) {
      res.status(404).json({ error: "Ticket not found" });
      return;
    }
    res.json({ deleted: true, id });
  });
  router.get("/tasks", (req, res) => {
    const filter = String(req.query.filter ?? "all");
    const today = todayIso();
    let where = "";
    const params = [];
    if (filter === "today") {
      where = "WHERE t.completed = 0 AND t.due_date = ?";
      params.push(today);
    } else if (filter === "overdue") {
      where = "WHERE t.completed = 0 AND t.due_date < ?";
      params.push(today);
    } else if (filter === "completed") {
      where = "WHERE t.completed = 1";
    } else if (filter === "open") {
      where = "WHERE t.completed = 0";
    }
    const rows = db.prepare(
      `SELECT t.*,
                (c.first_name || ' ' || c.last_name) as contact_name,
                co.name as company_name,
                d.title as deal_title,
                o.name as owner_name
         FROM tasks t
         LEFT JOIN contacts c ON c.id = t.contact_id
         LEFT JOIN companies co ON co.id = t.company_id
         LEFT JOIN deals d ON d.id = t.deal_id
         LEFT JOIN owners o ON o.id = t.owner_id
         ${where}
         ORDER BY t.completed ASC, t.due_date ASC`
    ).all(...params);
    res.json(rows);
  });
  router.post("/tasks", (req, res) => {
    const {
      title,
      type = "todo",
      priority = "medium",
      due_date = todayIso(),
      contact_id = null,
      company_id = null,
      deal_id = null,
      owner_id = 1
    } = req.body ?? {};
    if (!title?.trim()) {
      res.status(400).json({ error: "Task title is required" });
      return;
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const result = db.prepare(
      `INSERT INTO tasks
          (title, type, priority, due_date, completed, contact_id, company_id, deal_id, owner_id, created_at)
         VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`
    ).run(
      title.trim(),
      type,
      priority,
      due_date,
      contact_id ? Number(contact_id) : null,
      company_id ? Number(company_id) : null,
      deal_id ? Number(deal_id) : null,
      owner_id ? Number(owner_id) : 1,
      now
    );
    const taskId = Number(result.lastInsertRowid);
    const created = db.prepare(
      `SELECT t.*,
                (c.first_name || ' ' || c.last_name) as contact_name,
                co.name as company_name,
                d.title as deal_title,
                o.name as owner_name
         FROM tasks t
         LEFT JOIN contacts c ON c.id = t.contact_id
         LEFT JOIN companies co ON co.id = t.company_id
         LEFT JOIN deals d ON d.id = t.deal_id
         LEFT JOIN owners o ON o.id = t.owner_id
         WHERE t.id = ?`
    ).get(taskId);
    res.status(201).json(created);
  });
  router.patch("/tasks/:id", (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare("SELECT * FROM tasks WHERE id = ?").get(id);
    if (!existing) {
      res.status(404).json({ error: "Task not found" });
      return;
    }
    const b = req.body ?? {};
    db.prepare(
      `UPDATE tasks SET
        title = ?, type = ?, priority = ?, due_date = ?, completed = ?, owner_id = ?
       WHERE id = ?`
    ).run(
      b.title !== void 0 ? String(b.title).trim() : existing.title,
      b.type ?? existing.type,
      b.priority ?? existing.priority,
      b.due_date ?? existing.due_date,
      b.completed !== void 0 ? b.completed ? 1 : 0 : existing.completed,
      b.owner_id !== void 0 ? b.owner_id ? Number(b.owner_id) : null : existing.owner_id,
      id
    );
    const updated = db.prepare(
      `SELECT t.*,
                (c.first_name || ' ' || c.last_name) as contact_name,
                co.name as company_name,
                d.title as deal_title,
                o.name as owner_name
         FROM tasks t
         LEFT JOIN contacts c ON c.id = t.contact_id
         LEFT JOIN companies co ON co.id = t.company_id
         LEFT JOIN deals d ON d.id = t.deal_id
         LEFT JOIN owners o ON o.id = t.owner_id
         WHERE t.id = ?`
    ).get(id);
    res.json(updated);
  });
  router.delete("/tasks/:id", (req, res) => {
    const id = Number(req.params.id);
    const info = db.prepare("DELETE FROM tasks WHERE id = ?").run(id);
    if (info.changes === 0) {
      res.status(404).json({ error: "Task not found" });
      return;
    }
    res.json({ deleted: true, id });
  });
  router.get("/activities", (req, res) => {
    const limit = Math.min(100, Number(req.query.limit ?? 30) || 30);
    const rows = db.prepare(
      `SELECT a.*,
                (c.first_name || ' ' || c.last_name) as contact_name,
                co.name as company_name,
                d.title as deal_title,
                o.name as owner_name,
                o.avatar_color as owner_color
         FROM activities a
         LEFT JOIN contacts c ON c.id = a.contact_id
         LEFT JOIN companies co ON co.id = a.company_id
         LEFT JOIN deals d ON d.id = a.deal_id
         LEFT JOIN owners o ON o.id = a.owner_id
         ORDER BY a.created_at DESC
         LIMIT ?`
    ).all(limit);
    res.json(rows);
  });
  router.post("/activities", (req, res) => {
    const {
      type = "note",
      subject,
      body = "",
      contact_id = null,
      company_id = null,
      deal_id = null,
      ticket_id = null,
      owner_id = 1
    } = req.body ?? {};
    if (!subject?.trim()) {
      res.status(400).json({ error: "Activity subject is required" });
      return;
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const result = db.prepare(
      `INSERT INTO activities
          (type, subject, body, contact_id, company_id, deal_id, ticket_id, owner_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      type,
      subject.trim(),
      String(body).trim(),
      contact_id ? Number(contact_id) : null,
      company_id ? Number(company_id) : null,
      deal_id ? Number(deal_id) : null,
      ticket_id ? Number(ticket_id) : null,
      owner_id ? Number(owner_id) : 1,
      now
    );
    const created = db.prepare(
      `SELECT a.*, o.name as owner_name, o.avatar_color as owner_color
         FROM activities a
         LEFT JOIN owners o ON o.id = a.owner_id
         WHERE a.id = ?`
    ).get(Number(result.lastInsertRowid));
    res.status(201).json(created);
  });
  router.delete("/activities/:id", (req, res) => {
    const id = Number(req.params.id);
    const info = db.prepare("DELETE FROM activities WHERE id = ?").run(id);
    if (info.changes === 0) {
      res.status(404).json({ error: "Activity not found" });
      return;
    }
    res.json({ deleted: true, id });
  });
  router.get("/campaigns", (_req, res) => {
    const rows = db.prepare("SELECT * FROM campaigns ORDER BY created_at DESC").all();
    res.json(rows);
  });
  router.post("/campaigns", (req, res) => {
    const { name, subject, body = "", segment = "all", status = "draft" } = req.body ?? {};
    if (!name?.trim() || !subject?.trim()) {
      res.status(400).json({ error: "Campaign name and email subject are required" });
      return;
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const result = db.prepare(
      `INSERT INTO campaigns (name, subject, body, segment, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
    ).run(name.trim(), subject.trim(), String(body).trim(), segment, status, now);
    const created = db.prepare("SELECT * FROM campaigns WHERE id = ?").get(Number(result.lastInsertRowid));
    res.status(201).json(created);
  });
  router.post("/campaigns/:id/send", (req, res) => {
    const id = Number(req.params.id);
    const campaign = db.prepare("SELECT * FROM campaigns WHERE id = ?").get(id);
    if (!campaign) {
      res.status(404).json({ error: "Campaign not found" });
      return;
    }
    const targets = campaign.segment === "all" ? db.prepare("SELECT * FROM contacts").all() : db.prepare("SELECT * FROM contacts WHERE lifecycle_stage = ?").all(campaign.segment);
    const sentCount = targets.length;
    const openCount = sentCount > 0 ? Math.max(1, Math.round(sentCount * 0.62)) : 0;
    const clickCount = sentCount > 0 ? Math.max(1, Math.round(sentCount * 0.24)) : 0;
    const replyCount = sentCount > 0 ? Math.max(0, Math.round(sentCount * 0.08)) : 0;
    const now = (/* @__PURE__ */ new Date()).toISOString();
    db.prepare(
      `UPDATE campaigns
       SET status = 'sent', sent_count = ?, open_count = ?, click_count = ?, reply_count = ?, sent_at = ?
       WHERE id = ?`
    ).run(sentCount, openCount, clickCount, replyCount, now, id);
    const insertAct = db.prepare(
      `INSERT INTO activities (type, subject, body, contact_id, company_id, owner_id, created_at)
       VALUES ('campaign', ?, ?, ?, ?, 3, ?)`
    );
    for (const c of targets) {
      insertAct.run(
        `Campaign Sent: ${campaign.name}`,
        `Email subject: "${campaign.subject}"`,
        c.id,
        c.company_id ?? null,
        now
      );
    }
    const updated = db.prepare("SELECT * FROM campaigns WHERE id = ?").get(id);
    res.json({ campaign: updated, targetedContacts: sentCount });
  });
  router.delete("/campaigns/:id", (req, res) => {
    const id = Number(req.params.id);
    const info = db.prepare("DELETE FROM campaigns WHERE id = ?").run(id);
    if (info.changes === 0) {
      res.status(404).json({ error: "Campaign not found" });
      return;
    }
    res.json({ deleted: true, id });
  });
  router.get("/workflows", (_req, res) => {
    const workflows = db.prepare("SELECT * FROM workflows ORDER BY created_at DESC").all();
    const getRuns = db.prepare(
      "SELECT * FROM workflow_runs WHERE workflow_id = ? ORDER BY executed_at DESC LIMIT 5"
    );
    const hydrated = workflows.map((w) => ({
      ...w,
      recent_runs: getRuns.all(w.id)
    }));
    res.json(hydrated);
  });
  router.post("/workflows", (req, res) => {
    const {
      name,
      description = "",
      trigger_type = "contact_lifecycle",
      trigger_value = "mql",
      action_type = "create_task",
      action_config = "Follow up with lead",
      is_active = 1
    } = req.body ?? {};
    if (!name?.trim()) {
      res.status(400).json({ error: "Workflow name is required" });
      return;
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const result = db.prepare(
      `INSERT INTO workflows
          (name, description, trigger_type, trigger_value, action_type, action_config, is_active, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      name.trim(),
      String(description).trim(),
      trigger_type,
      trigger_value,
      action_type,
      String(action_config).trim(),
      is_active ? 1 : 0,
      now
    );
    const created = db.prepare("SELECT * FROM workflows WHERE id = ?").get(Number(result.lastInsertRowid));
    res.status(201).json({ ...created, recent_runs: [] });
  });
  router.patch("/workflows/:id", (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare("SELECT * FROM workflows WHERE id = ?").get(id);
    if (!existing) {
      res.status(404).json({ error: "Workflow not found" });
      return;
    }
    const b = req.body ?? {};
    db.prepare(
      `UPDATE workflows SET
        name = ?, description = ?, trigger_type = ?, trigger_value = ?,
        action_type = ?, action_config = ?, is_active = ?
       WHERE id = ?`
    ).run(
      b.name !== void 0 ? String(b.name).trim() : existing.name,
      b.description !== void 0 ? String(b.description).trim() : existing.description,
      b.trigger_type ?? existing.trigger_type,
      b.trigger_value ?? existing.trigger_value,
      b.action_type ?? existing.action_type,
      b.action_config !== void 0 ? String(b.action_config).trim() : existing.action_config,
      b.is_active !== void 0 ? b.is_active ? 1 : 0 : existing.is_active,
      id
    );
    const updated = db.prepare("SELECT * FROM workflows WHERE id = ?").get(id);
    const runs = db.prepare("SELECT * FROM workflow_runs WHERE workflow_id = ? ORDER BY executed_at DESC LIMIT 5").all(id);
    res.json({ ...updated, recent_runs: runs });
  });
  router.post("/workflows/:id/run", (req, res) => {
    const id = Number(req.params.id);
    const workflow = db.prepare("SELECT * FROM workflows WHERE id = ?").get(id);
    if (!workflow) {
      res.status(404).json({ error: "Workflow not found" });
      return;
    }
    const result = executeWorkflow(workflow);
    const updated = db.prepare("SELECT * FROM workflows WHERE id = ?").get(id);
    const recent_runs = db.prepare("SELECT * FROM workflow_runs WHERE workflow_id = ? ORDER BY executed_at DESC LIMIT 5").all(id);
    res.json({
      ...result,
      workflow: { ...updated, recent_runs }
    });
  });
  router.delete("/workflows/:id", (req, res) => {
    const id = Number(req.params.id);
    const info = db.prepare("DELETE FROM workflows WHERE id = ?").run(id);
    if (info.changes === 0) {
      res.status(404).json({ error: "Workflow not found" });
      return;
    }
    res.json({ deleted: true, id });
  });
  router.post("/admin/clear-all", (req, res) => {
    initializeCleanWorkspace(db, true);
    logAudit(db, {
      actorName: "Admin",
      action: "admin.clear_all",
      resourceType: "workspace",
      details: "Cleared all CRM records and reset integrations to disconnected clean state",
      ipAddress: req.ip || ""
    });
    res.json({ cleared: true, message: "All dummy data cleared. Workspace is now clean." });
  });
  router.post("/admin/reset-demo", (req, res) => {
    seedDatabase(db, true);
    logAudit(db, {
      actorName: "Admin",
      action: "admin.reset_demo",
      resourceType: "workspace",
      details: "Workspace re-seeded to default demo dataset",
      ipAddress: req.ip || ""
    });
    res.json({ reset: true, message: "Demo workspace re-seeded successfully." });
  });
  return router;
}

// server/websiteIntakeRoutes.ts
import express6 from "express";

// server/leadAttribution.ts
var PAID_MEDIUMS = /* @__PURE__ */ new Set([
  "cpc",
  "ppc",
  "paid",
  "paid_search",
  "paid-search",
  "paidsearch",
  "paid_social",
  "paid-social",
  "paidsocial",
  "cpm",
  "cpv",
  "cpa",
  "cpl",
  "display",
  "retargeting",
  "remarketing",
  "sponsored",
  "sem",
  "ads",
  "ad",
  "social_paid",
  "social-paid",
  "paid_ad",
  "paid-ad"
]);
var META_UTM_SOURCES = /* @__PURE__ */ new Set(["facebook", "fb", "instagram", "ig", "meta"]);
var ALLOWED_ATTRIBUTION_KEYS = /* @__PURE__ */ new Set([
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
  "gclid",
  "fbclid",
  "landing_url",
  "referrer",
  "first_touched_at"
]);
function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function cleanOptionalString(raw, fieldName, maxLength) {
  if (raw === void 0 || raw === null) return null;
  if (typeof raw !== "string") {
    throw new Error(`Attribution field "${fieldName}" must be a string or null`);
  }
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > maxLength) {
    throw new Error(`Attribution field "${fieldName}" exceeds maximum length of ${maxLength}`);
  }
  return trimmed;
}
function cleanOptionalHttpUrl(raw, fieldName) {
  const val = cleanOptionalString(raw, fieldName, 2e3);
  if (!val) return null;
  try {
    const parsed = new URL(val);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error(`Attribution field "${fieldName}" must use http:// or https://`);
    }
    return parsed.toString();
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("Attribution field")) {
      throw err;
    }
    throw new Error(`Attribution field "${fieldName}" must be a valid URL`);
  }
}
function sanitizeAttributionInput(raw) {
  if (raw === void 0 || raw === null) {
    return {
      utm_source: null,
      utm_medium: null,
      utm_campaign: null,
      utm_content: null,
      utm_term: null,
      gclid: null,
      fbclid: null,
      landing_url: null,
      referrer: null,
      first_touched_at: null
    };
  }
  if (!isPlainObject(raw)) {
    throw new Error("Attribution payload must be an object");
  }
  for (const key of Object.keys(raw)) {
    if (!ALLOWED_ATTRIBUTION_KEYS.has(key)) {
      throw new Error(`Unexpected attribution field: ${key}`);
    }
  }
  const firstTouchedRaw = cleanOptionalString(raw.first_touched_at, "first_touched_at", 64);
  let firstTouchedAt = null;
  if (firstTouchedRaw) {
    const ms = Date.parse(firstTouchedRaw);
    if (Number.isNaN(ms)) {
      throw new Error('Attribution field "first_touched_at" must be a valid ISO timestamp');
    }
    firstTouchedAt = new Date(ms).toISOString();
  }
  return {
    utm_source: cleanOptionalString(raw.utm_source, "utm_source", 255),
    utm_medium: cleanOptionalString(raw.utm_medium, "utm_medium", 255),
    utm_campaign: cleanOptionalString(raw.utm_campaign, "utm_campaign", 255),
    utm_content: cleanOptionalString(raw.utm_content, "utm_content", 255),
    utm_term: cleanOptionalString(raw.utm_term, "utm_term", 255),
    gclid: cleanOptionalString(raw.gclid, "gclid", 255),
    fbclid: cleanOptionalString(raw.fbclid, "fbclid", 255),
    landing_url: cleanOptionalHttpUrl(raw.landing_url, "landing_url"),
    referrer: cleanOptionalHttpUrl(raw.referrer, "referrer"),
    first_touched_at: firstTouchedAt
  };
}
function isPaidMedium(medium) {
  if (!medium) return false;
  const normalized = medium.trim().toLowerCase();
  if (!normalized) return false;
  if (PAID_MEDIUMS.has(normalized)) return true;
  if (normalized === "organic" || normalized === "referral" || normalized === "direct" || normalized === "none" || normalized === "email" || normalized === "social") {
    return false;
  }
  return /\b(cpc|ppc|paid|cpm|cpv|cpa|cpl|sem|retargeting|remarketing|sponsored)\b/i.test(
    normalized
  );
}
function classifyReferrerSource(referrer, landingUrl) {
  if (!referrer) {
    return { identifiable: false, trafficSource: "direct/other" };
  }
  try {
    const refUrl = new URL(referrer);
    const refHost = refUrl.hostname.toLowerCase();
    if (!refHost) {
      return { identifiable: false, trafficSource: "direct/other" };
    }
    if (landingUrl) {
      try {
        const landHost = new URL(landingUrl).hostname.toLowerCase();
        if (landHost && landHost === refHost) {
          return { identifiable: false, trafficSource: "direct/other" };
        }
      } catch {
      }
    }
    if (/(^|\.)google\.[a-z.]+$/i.test(refHost)) {
      return { identifiable: true, trafficSource: "google" };
    }
    if (/(^|\.)(facebook\.com|fb\.com|instagram\.com|threads\.net)$/i.test(refHost)) {
      return { identifiable: true, trafficSource: "meta" };
    }
    return { identifiable: true, trafficSource: "direct/other" };
  } catch {
    return { identifiable: false, trafficSource: "direct/other" };
  }
}
function classifyLeadAttribution(formSource, attribution) {
  const sanitized = sanitizeAttributionInput(attribution);
  const utmSourceLower = sanitized.utm_source?.toLowerCase() ?? "";
  const paidMedium = isPaidMedium(sanitized.utm_medium);
  if (sanitized.gclid || utmSourceLower === "google" && paidMedium) {
    return {
      ...sanitized,
      form_source: formSource,
      lead_type: "paid",
      traffic_source: "google"
    };
  }
  if (sanitized.fbclid || META_UTM_SOURCES.has(utmSourceLower) && paidMedium) {
    return {
      ...sanitized,
      form_source: formSource,
      lead_type: "paid",
      traffic_source: "meta"
    };
  }
  const referrerClass = classifyReferrerSource(sanitized.referrer, sanitized.landing_url);
  const hasAnyUtm = Boolean(
    sanitized.utm_source || sanitized.utm_medium || sanitized.utm_campaign || sanitized.utm_content || sanitized.utm_term
  );
  if (hasAnyUtm || referrerClass.identifiable) {
    let trafficSource = "direct/other";
    if (utmSourceLower === "google") {
      trafficSource = "google";
    } else if (META_UTM_SOURCES.has(utmSourceLower)) {
      trafficSource = "meta";
    } else if (referrerClass.identifiable) {
      trafficSource = referrerClass.trafficSource;
    }
    return {
      ...sanitized,
      form_source: formSource,
      lead_type: "organic",
      traffic_source: trafficSource
    };
  }
  return {
    ...sanitized,
    form_source: formSource,
    lead_type: formSource === "landing_page" ? "paid" : "organic",
    traffic_source: "direct/other"
  };
}

// server/websiteIntakeRoutes.ts
var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
var PHONE_CHARS_RE = /^[0-9+().\-\s]{7,30}$/;
var FREE_EMAIL_DOMAINS2 = /* @__PURE__ */ new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "icloud.com",
  "aol.com",
  "proton.me",
  "protonmail.com"
]);
var LANDING_PAGE_ALLOWED_KEYS = /* @__PURE__ */ new Set([
  "form_source",
  "first_name",
  "email",
  "business_name",
  "books_behind",
  "phone",
  "consent",
  "attribution",
  "honeypot"
]);
var CONTACT_PAGE_ALLOWED_KEYS = /* @__PURE__ */ new Set([
  "form_source",
  "client_type",
  "full_name",
  "email",
  "work_email",
  "business_name",
  "phone",
  "current_software",
  "primary_service",
  "help_message",
  "consent",
  "attribution",
  "honeypot"
]);
function isPlainObject2(val) {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}
function asTrimmedString(val, field, maxLength) {
  if (val === void 0 || val === null) return "";
  if (typeof val !== "string") {
    throw new Error(`Field "${field}" must be a string`);
  }
  const trimmed = val.trim();
  if (trimmed.length > maxLength) {
    throw new Error(`Field "${field}" exceeds maximum length of ${maxLength}`);
  }
  return trimmed;
}
function createWebsiteIntakeRouter(db) {
  const router = express6.Router();
  const intakeLimiter = createRateLimiter({ windowMs: 6e4, max: 60 });
  router.post("/intake/website-form", intakeLimiter, (req, res) => {
    const body = req.body;
    if (!isPlainObject2(body)) {
      res.status(400).json({ error: "Invalid request body; expected JSON object" });
      return;
    }
    if ("title" in body) {
      res.status(400).json({ error: "Unsupported field: title" });
      return;
    }
    if (body.honeypot !== void 0 && body.honeypot !== null) {
      if (typeof body.honeypot !== "string") {
        res.status(400).json({ error: 'Field "honeypot" must be a string' });
        return;
      }
      if (body.honeypot.trim().length > 0) {
        const ignoredResp = {
          submitted: false,
          accepted: true,
          ignored: true
        };
        res.status(200).json(ignoredResp);
        return;
      }
    }
    const formSourceRaw = body.form_source;
    if (typeof formSourceRaw !== "string" || !FORM_SOURCES.includes(formSourceRaw)) {
      res.status(400).json({
        error: 'form_source must be either "landing_page" or "contact_page"'
      });
      return;
    }
    const formSource = formSourceRaw;
    const allowedKeys = formSource === "landing_page" ? LANDING_PAGE_ALLOWED_KEYS : CONTACT_PAGE_ALLOWED_KEYS;
    for (const key of Object.keys(body)) {
      if (!allowedKeys.has(key)) {
        res.status(400).json({ error: `Unexpected field "${key}" for ${formSource}` });
        return;
      }
    }
    if (body.consent !== true) {
      res.status(400).json({ error: "Explicit consent (consent: true) is required" });
      return;
    }
    let firstName = "";
    let lastName = "";
    let normalizedEmail = "";
    let phone = "";
    let businessName = "";
    let booksBehind = null;
    let clientType = null;
    let currentSoftware = null;
    let primaryService = null;
    let helpMessage = null;
    try {
      const rawEmail = formSource === "contact_page" ? body.work_email !== void 0 ? asTrimmedString(body.work_email, "work_email", 254) : asTrimmedString(body.email, "email", 254) : asTrimmedString(body.email, "email", 254);
      normalizedEmail = rawEmail.toLowerCase();
      if (!normalizedEmail || !EMAIL_RE.test(normalizedEmail)) {
        res.status(400).json({ error: "A valid email address is required" });
        return;
      }
      phone = asTrimmedString(body.phone, "phone", 30);
      const digitsOnly = phone.replace(/\D/g, "");
      if (!phone || !PHONE_CHARS_RE.test(phone) || digitsOnly.length < 7) {
        res.status(400).json({ error: "A valid phone number (at least 7 digits) is required" });
        return;
      }
      businessName = asTrimmedString(body.business_name, "business_name", 160);
      if (formSource === "landing_page") {
        firstName = asTrimmedString(body.first_name, "first_name", 100);
        if (!firstName) {
          res.status(400).json({ error: "first_name is required" });
          return;
        }
        const rawBooksBehind = asTrimmedString(body.books_behind, "books_behind", 10);
        if (!BOOKS_BEHIND_OPTIONS.includes(rawBooksBehind)) {
          res.status(400).json({
            error: 'books_behind is required and must be "Yes" or "No"'
          });
          return;
        }
        booksBehind = rawBooksBehind;
      } else {
        const rawClientType = asTrimmedString(body.client_type, "client_type", 40);
        if (!CLIENT_TYPE_OPTIONS.includes(rawClientType)) {
          res.status(400).json({
            error: 'client_type is required and must be "Business Owner" or "Accounting Firm"'
          });
          return;
        }
        clientType = rawClientType;
        const fullName = asTrimmedString(body.full_name, "full_name", 160);
        if (!fullName) {
          res.status(400).json({ error: "full_name is required" });
          return;
        }
        const parts = fullName.split(/\s+/);
        firstName = parts[0] ?? "";
        lastName = parts.slice(1).join(" ");
        const rawSoftware = asTrimmedString(body.current_software, "current_software", 60);
        if (rawSoftware) {
          if (!CURRENT_SOFTWARE_OPTIONS.includes(rawSoftware)) {
            res.status(400).json({
              error: `Invalid current_software option: "${rawSoftware}"`
            });
            return;
          }
          currentSoftware = rawSoftware;
        }
        const rawService = asTrimmedString(body.primary_service, "primary_service", 80);
        if (rawService) {
          if (!PRIMARY_SERVICE_OPTIONS.includes(rawService)) {
            res.status(400).json({
              error: `Invalid primary_service option: "${rawService}"`
            });
            return;
          }
          primaryService = rawService;
        }
        const rawHelp = asTrimmedString(body.help_message, "help_message", 2e3);
        helpMessage = rawHelp || null;
      }
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "Invalid form field"
      });
      return;
    }
    let classified;
    try {
      classified = classifyLeadAttribution(formSource, body.attribution ?? {});
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "Invalid attribution metadata"
      });
      return;
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const contactSourceLabel = formSource === "landing_page" ? "Website \u2014 Bookkeeping Offer" : "Website \u2014 Contact Us";
    let contactId = 0;
    let created = false;
    let attributionPreserved = false;
    let companyId = null;
    db.exec("BEGIN IMMEDIATE;");
    try {
      if (businessName) {
        const existingCo = db.prepare("SELECT id FROM companies WHERE LOWER(name) = LOWER(?)").get(businessName);
        if (existingCo) {
          companyId = existingCo.id;
        } else {
          const emailDomain = normalizedEmail.split("@")[1] ?? "";
          const companyDomain = FREE_EMAIL_DOMAINS2.has(emailDomain) ? "" : emailDomain;
          const industry = clientType === "Accounting Firm" ? "Accounting & Tax Advisory" : "Accounting & Finance";
          const coRes = db.prepare(
            `INSERT INTO companies (name, domain, industry, lifecycle_stage, owner_id, created_at, updated_at)
               VALUES (?, ?, ?, 'lead', 1, ?, ?)`
          ).run(businessName, companyDomain, industry, now, now);
          companyId = Number(coRes.lastInsertRowid);
        }
      }
      const existingContact = db.prepare("SELECT id FROM contacts WHERE LOWER(email) = ?").get(normalizedEmail);
      if (existingContact) {
        contactId = existingContact.id;
        db.prepare(
          `UPDATE contacts
           SET first_name = COALESCE(NULLIF(first_name, ''), ?),
               last_name = COALESCE(NULLIF(last_name, ''), ?),
               phone = COALESCE(NULLIF(?, ''), phone),
               company_id = COALESCE(?, company_id),
               client_type = COALESCE(?, client_type),
               books_behind = COALESCE(?, books_behind),
               current_software = COALESCE(?, current_software),
               primary_service = COALESCE(?, primary_service),
               help_message = COALESCE(?, help_message),
               consent = 1,
               consent_at = COALESCE(consent_at, ?),
               updated_at = ?
           WHERE id = ?`
        ).run(
          firstName,
          lastName,
          phone,
          companyId,
          clientType,
          booksBehind,
          currentSoftware,
          primaryService,
          helpMessage,
          now,
          now,
          contactId
        );
      } else {
        const ctRes = db.prepare(
          `INSERT INTO contacts
              (first_name, last_name, email, phone, job_title, lifecycle_stage, lead_status, source,
               company_id, owner_id, client_type, books_behind, current_software, primary_service,
               help_message, consent, consent_at, created_at, updated_at)
             VALUES (?, ?, ?, ?, '', 'lead', 'new', ?, ?, 1, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
        ).run(
          firstName,
          lastName,
          normalizedEmail,
          phone,
          contactSourceLabel,
          companyId,
          clientType,
          booksBehind,
          currentSoftware,
          primaryService,
          helpMessage,
          now,
          now,
          now
        );
        contactId = Number(ctRes.lastInsertRowid);
        created = true;
      }
      const existingAttr = db.prepare("SELECT id FROM contact_attributions WHERE contact_id = ?").get(contactId);
      if (existingAttr) {
        attributionPreserved = true;
      } else {
        db.prepare(
          `INSERT INTO contact_attributions
            (contact_id, form_source, lead_type, traffic_source, utm_source, utm_medium, utm_campaign,
             utm_content, utm_term, gclid, fbclid, landing_url, referrer, first_touched_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          contactId,
          classified.form_source,
          classified.lead_type,
          classified.traffic_source,
          classified.utm_source,
          classified.utm_medium,
          classified.utm_campaign,
          classified.utm_content,
          classified.utm_term,
          classified.gclid,
          classified.fbclid,
          classified.landing_url,
          classified.referrer,
          classified.first_touched_at ?? now,
          now,
          now
        );
      }
      const detailParts = [
        `Form: ${formSource}`,
        `Classification: ${classified.lead_type} / ${classified.traffic_source}`
      ];
      if (booksBehind) detailParts.push(`Books behind: ${booksBehind}`);
      if (clientType) detailParts.push(`I am a: ${clientType}`);
      if (currentSoftware) detailParts.push(`Current software: ${currentSoftware}`);
      if (primaryService) detailParts.push(`Primary service: ${primaryService}`);
      if (helpMessage) detailParts.push(`Notes: ${helpMessage}`);
      db.prepare(
        `INSERT INTO activities (type, subject, body, contact_id, company_id, owner_id, created_at)
         VALUES ('note', ?, ?, ?, ?, 1, ?)`
      ).run(
        `Website Form Submitted: ${formSource === "landing_page" ? "Bookkeeping Offer" : "Contact Us"}`,
        detailParts.join(" \xB7 "),
        contactId,
        companyId,
        now
      );
      db.exec("COMMIT;");
    } catch (err) {
      try {
        db.exec("ROLLBACK;");
      } catch {
      }
      res.status(400).json({
        error: err instanceof Error ? err.message : "Failed to save website form submission"
      });
      return;
    }
    const contact = db.prepare(
      `SELECT c.*,
                co.name as company_name,
                o.name as owner_name,
                o.avatar_color as owner_color,
                ca.lead_type as lead_type,
                ca.traffic_source as traffic_source,
                ca.form_source as form_source
         FROM contacts c
         LEFT JOIN companies co ON co.id = c.company_id
         LEFT JOIN owners o ON o.id = c.owner_id
         LEFT JOIN contact_attributions ca ON ca.contact_id = c.id
         WHERE c.id = ?`
    ).get(contactId);
    const attribution = db.prepare("SELECT * FROM contact_attributions WHERE contact_id = ?").get(contactId);
    if (created) {
      dispatchOutboundWebhooks(
        db,
        "contact.created",
        {
          id: contactId,
          email: normalizedEmail,
          form_source: formSource,
          lead_type: attribution?.lead_type ?? classified.lead_type,
          traffic_source: attribution?.traffic_source ?? classified.traffic_source
        },
        `Website lead (${formSource}): ${normalizedEmail}`
      );
    }
    logAudit(db, {
      actorName: `Website (${formSource})`,
      action: "website_form.submitted",
      resourceType: "contact",
      resourceId: contactId,
      details: `${created ? "Created" : "Matched"} ${normalizedEmail} (${attribution?.lead_type ?? classified.lead_type} / ${attribution?.traffic_source ?? classified.traffic_source})`,
      ipAddress: req.ip || ""
    });
    const response = {
      submitted: true,
      created,
      contactId,
      contact,
      attribution: attribution ?? null,
      attributionPreserved
    };
    res.status(created ? 201 : 200).json(response);
  });
  return router;
}

// server/index.ts
function createApp(dbPath, options) {
  const db = createDatabase(dbPath);
  const shouldSeedDemo = options?.seedDemo !== void 0 ? options.seedDemo : process.env.CRM_SEED_DEMO === "true";
  if (shouldSeedDemo) {
    seedDatabase(db, false);
  } else {
    initializeCleanWorkspace(db, false);
  }
  const app = express7();
  app.set("etag", false);
  app.use(securityHeadersMiddleware);
  app.use(cors({ origin: true, credentials: true }));
  app.use(express7.json({ limit: "2mb" }));
  app.use("/api", (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
    res.setHeader("Pragma", "no-cache");
    next();
  });
  app.use("/api", resolveAuthMiddleware(db));
  app.use("/api", enforceAuthIfEnabled(db));
  app.use("/api", createSecurityAndIntegrationsRouter(db));
  app.use("/api", createLeadGenRouter(db));
  app.use("/api", createImportRouter(db));
  app.use("/api", createGrowthRouter(db));
  app.use("/api", createWebsiteIntakeRouter(db));
  app.use("/api", createApiRouter(db));
  const distDir = path2.resolve(process.cwd(), "dist");
  if (fs2.existsSync(distDir)) {
    app.use(express7.static(distDir));
    app.get(/^(?!\/api).*/, (_req, res) => {
      res.sendFile(path2.join(distDir, "index.html"));
    });
  }
  return { app, db };
}
var isDirectEntry = process.argv[1] && path2.resolve(process.argv[1]) === path2.resolve(fileURLToPath(import.meta.url));
if (isDirectEntry) {
  const PORT = Number(process.env.PORT ?? 4e3);
  const { app } = createApp(process.env.CRM_DB_PATH);
  app.listen(PORT, () => {
    console.log(`PulseCRM API server running at http://localhost:${PORT}`);
  });
}

// server/vercelHandler.ts
var cachedApp = null;
function normalizeVercelApiUrl(rawUrl) {
  if (!rawUrl || rawUrl === "/") {
    return "/api/health";
  }
  const parsed = new URL(rawUrl, "http://localhost");
  const rewrittenPath = parsed.searchParams.get("__path");
  if (rewrittenPath !== null && (parsed.pathname === "/api" || parsed.pathname === "/api/" || parsed.pathname === "/api/index")) {
    parsed.searchParams.delete("__path");
    const cleanSubpath = rewrittenPath.replace(/^\/+/, "");
    const search2 = parsed.searchParams.toString();
    return `/api/${cleanSubpath}${search2 ? `?${search2}` : ""}`;
  }
  parsed.searchParams.delete("__path");
  const search = parsed.searchParams.toString();
  const pathname = parsed.pathname.startsWith("/api") ? parsed.pathname : `/api${parsed.pathname.startsWith("/") ? "" : "/"}${parsed.pathname}`;
  return `${pathname}${search ? `?${search}` : ""}`;
}
function handler(req, res) {
  if (!cachedApp) {
    cachedApp = createApp().app;
  }
  req.url = normalizeVercelApiUrl(req.url);
  return cachedApp(req, res);
}
export {
  handler as default,
  normalizeVercelApiUrl
};

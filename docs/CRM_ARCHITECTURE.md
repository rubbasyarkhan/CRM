# PulseCRM — HubSpot-Style CRM Analysis, Architecture & Implementation Guide

## 1. Executive Summary & Product Vision

**PulseCRM** is a full-stack, HubSpot-inspired Customer Relationship Management (CRM) platform built for B2B sales, marketing, and customer service teams. It delivers a unified customer record architecture where **Contacts**, **Companies**, **Deals**, **Tickets**, **Tasks**, **Timeline Activities**, **Email Campaigns**, and **Workflow Automations** operate on a single relational data graph.

### Core Design Principles
1. **Single Source of Truth (Unified Object Graph)**: Every interaction (note, email, call, meeting, task, campaign send, workflow trigger) attaches to CRM records and bubbles up into a chronological 3-column HubSpot-style activity timeline.
2. **Zero-Friction Pipeline Execution**: Visual drag-and-drop Kanban boards for Sales Deals and Support Tickets with instant probability-weighted revenue forecasting.
3. **Cross-Hub Synergy**: Sales Hub (Contacts, Companies, Deals, Tasks), Marketing Hub (Segmented Email Campaigns), Service Hub (Ticketing & SLA Tracking), and Operations Hub (Event-Driven Workflow Automation) in one cohesive workspace.
4. **Zero-Config Local & Cloud Portability**: Backed by Node.js 22 native SQLite (`node:sqlite`, WAL mode, foreign keys) with Express + TypeScript API and React 19 + Vite + TypeScript frontend—requiring no external database server or SaaS credentials to run out of the box.

---

## 2. HubSpot Parity Analysis

| HubSpot Module | Core Capability | PulseCRM Implementation | Status |
| :--- | :--- | :--- | :--- |
| **CRM — Contacts** | Contact directory, lifecycle stages (`Subscriber` → `Evangelist`), lead status, owner assignment, 3-column record view | Full CRUD, search, lifecycle & status filters, inline property editing, CSV export, 3-column detail drawer | Implemented |
| **CRM — Companies** | Account records, domain, industry, employee count, annual revenue, associated contacts & deals | Full CRUD, industry filter, roll-up metrics (associated contacts, deals, total deal value), 3-column detail drawer | Implemented |
| **Sales Hub — Deals** | Multi-stage sales pipeline, stage probabilities, weighted forecast, drag-and-drop Kanban + List views | Drag-and-drop Kanban board + tabular List view, real-time stage column totals & weighted forecasts, close dates, associations | Implemented |
| **Service Hub — Tickets** | Customer support pipeline (`New`, `Waiting on Contact`, `Waiting on Us`, `Closed`), priority & SLA tracking | Kanban + List view, priority badges (`Low`/`Medium`/`High`/`Urgent`), category tags, contact/company linking | Implemented |
| **Sales Hub — Tasks** | Action queue (`All`, `Due Today`, `Overdue`, `Completed`), call/email/to-do/meeting types | Dedicated Task queue with smart date tabs, one-click completion toggle, linked CRM objects | Implemented |
| **Unified Timeline** | Notes, logged emails, calls, meetings, and system audit events on every record | Multi-type activity composer inside Record Drawer, automatic timeline logging on deal stage changes, campaigns & workflows | Implemented |
| **Marketing Hub — Campaigns** | Audience segmentation by lifecycle stage, email creation, delivery & engagement analytics | Campaign builder targeting lifecycle segments, live send execution engine, open/click/reply metrics, automatic contact timeline logging | Implemented |
| **Operations — Workflows** | Trigger-condition-action automation rules with activation toggles and run history | Active/Paused workflow rules, manual & event-triggered execution engine creating real tasks & timeline logs, persistent run logs | Implemented |
| **Reporting & Dashboards** | Revenue KPIs, sales funnel conversion, monthly closed revenue, activity stream | Real-time computed executive dashboard with KPI cards, funnel visualization, monthly trend chart, and live activity feed | Implemented |
| **Productivity** | Global search (`Cmd/Ctrl + K`), Quick Create (`+`), workspace settings, CSV export | Instant cross-object Command Palette, unified Quick Create modal, pipeline probability editor, CSV export, demo data reset | Implemented |

---

## 3. System Architecture

```mermaid
flowchart LR
    subgraph Client["Frontend (React 19 + TypeScript + Vite)"]
        UI["Workspace Shell (Sidebar + TopBar + Cmd+K)"]
        Pages["Hub Pages (Dashboard, Contacts, Companies, Deals, Tickets, Tasks, Marketing, Automation, Settings)"]
        Drawer["3-Column Record Drawer (About | Timeline | Associations)"]
        API["Typed REST Client (src/api.ts)"]
        UI --> Pages
        Pages --> Drawer
        Pages --> API
        Drawer --> API
    end

    subgraph Server["Backend API (Express + TypeScript)"]
        Router["REST Controllers (/api/*)"]
        Engine["Automation & Campaign Execution Engine"]
        Analytics["Forecast & Funnel Aggregator"]
        DB["SQLite Repository (node:sqlite WAL)"]
        Router --> Engine
        Router --> Analytics
        Router --> DB
        Engine --> DB
        Analytics --> DB
    end

    API -- "JSON over HTTP (/api/*)" --> Router
    DB --> File[("data/crm.sqlite")]
```

### Technology Stack Justification
- **Frontend**: React 19 + TypeScript + Vite + Vanilla CSS Design System (`src/index.css`). Provides fast HMR, strict compile-time safety, custom HubSpot-inspired light canvas (`#f5f8fa` / `#ffffff`) paired with a deep obsidian navigation rail (`#1f2d3d`) and coral primary accents (`#ff5c35`), and lightweight custom SVG charts with zero heavy charting runtime overhead.
- **Backend**: Express 5 + TypeScript executed via `tsx` in development and compilable for production. Clean RESTful resource architecture with explicit input validation and structured error responses.
- **Database**: SQLite via Node.js 22 built-in `node:sqlite` (`DatabaseSync`) with `PRAGMA journal_mode = WAL` and `PRAGMA foreign_keys = ON`. Eliminates native C++ build failures across platforms while giving full relational integrity, SQL aggregations, and instant portability.
- **Shared Contracts**: `shared/types.ts` ensures 100% end-to-end type agreement between API responses and React UI state.

---

## 4. Relational Data Model (ERD)

```mermaid
erDiagram
    OWNERS ||--o{ CONTACTS : owns
    OWNERS ||--o{ COMPANIES : owns
    OWNERS ||--o{ DEALS : owns
    OWNERS ||--o{ TICKETS : owns
    OWNERS ||--o{ TASKS : assigned_to

    COMPANIES ||--o{ CONTACTS : employs
    COMPANIES ||--o{ DEALS : linked_to
    COMPANIES ||--o{ TICKETS : linked_to

    CONTACTS ||--o{ DEALS : primary_contact
    CONTACTS ||--o{ TICKETS : requester
    CONTACTS ||--o{ ACTIVITIES : timeline
    CONTACTS ||--o{ TASKS : subject

    DEALS ||--o{ ACTIVITIES : timeline
    DEALS ||--o{ TASKS : subject
    COMPANIES ||--o{ ACTIVITIES : timeline
    TICKETS ||--o{ ACTIVITIES : timeline

    PIPELINE_STAGES ||--o{ DEALS : stage

    WORKFLOWS ||--o{ WORKFLOW_RUNS : executes
```

### Core Tables (`server/db.ts`)
1. `owners` — CRM users / sales & support reps (`id`, `name`, `email`, `role`, `avatar_color`).
2. `pipeline_stages` — Configurable deal stages (`id`, `key`, `label`, `probability`, `sort_order`, `color`).
3. `companies` — B2B accounts (`id`, `name`, `domain`, `industry`, `employees`, `annual_revenue`, `city`, `country`, `lifecycle_stage`, `owner_id`, `created_at`, `updated_at`).
4. `contacts` — People records (`id`, `first_name`, `last_name`, `email`, `phone`, `job_title`, `lifecycle_stage`, `lead_status`, `source`, `company_id`, `owner_id`, `created_at`, `updated_at`).
5. `deals` — Revenue opportunities (`id`, `title`, `amount`, `stage`, `priority`, `close_date`, `company_id`, `contact_id`, `owner_id`, `created_at`, `updated_at`).
6. `tickets` — Customer support cases (`id`, `subject`, `description`, `status`, `priority`, `category`, `company_id`, `contact_id`, `owner_id`, `created_at`, `updated_at`).
7. `tasks` — Actionable follow-ups (`id`, `title`, `type`, `priority`, `due_date`, `completed`, `contact_id`, `company_id`, `deal_id`, `owner_id`, `created_at`).
8. `activities` — Chronological timeline entries (`id`, `type`, `subject`, `body`, `contact_id`, `company_id`, `deal_id`, `ticket_id`, `owner_id`, `created_at`).
9. `campaigns` — Marketing email campaigns (`id`, `name`, `subject`, `body`, `segment`, `status`, `sent_count`, `open_count`, `click_count`, `reply_count`, `sent_at`, `created_at`).
10. `workflows` & `workflow_runs` — Automation rules and execution audit history (`trigger_type`, `trigger_value`, `action_type`, `action_config`, `is_active`, `run_count`, `last_run_at`).
11. `sessions`, `api_keys`, `audit_logs`, `workspace_settings` — `scrypt` authentication sessions, SHA-256 scoped API keys (`pk_live_...`), security settings, and immutable audit logs.
12. `integrations`, `webhooks`, `webhook_deliveries` — 24 HubSpot ecosystem connectors (masked credentials) across Scheduling, Email, Messaging, Sales Intelligence, Ads/Forms, and Billing/Support, plus HMAC-SHA256 signed outbound webhooks.
13. `meetings` & `emails` — Calendly scheduled/completed meetings and two-way CRM inbox/sent client email threads linked to Contacts, Companies, and Deals.
14. `lead_forms` — No-code embeddable lead capture forms with auto-deal creation and Calendly redirect URLs.
15. `sequences` & `sequence_enrollments` — Multi-step personalized outbound cadences with smart auto-stop on reply or Calendly booking.
16. `products` & `quotes` — Product pricing catalog and multi-item client proposals that automatically close linked Deals Won when accepted.
17. `contact_attributions` & `schema_migrations` — Reversible migrations (`server/migrations.ts`) and 1-to-1 first-touch website lead attribution separated from `contacts` (`form_source`, `lead_type`, `traffic_source`, `utm_*`, `gclid`, `fbclid`, `landing_url`, `referrer`, `first_touched_at`).

---

## 5. REST API Specification

Base URL: `/api` (proxied automatically by Vite in development from `:5173` → `:4000`).

### Health, Auth & Security
- `GET /api/health` — Database connectivity & record counts.
- `GET /api/auth/me`, `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/demo-login`, `POST /api/auth/logout` — `scrypt` authentication & `HttpOnly` session lifecycle.
- `PATCH /api/security/settings`, `GET /api/security/api-keys`, `POST /api/security/api-keys`, `DELETE /api/security/api-keys/:id`, `GET /api/security/audit-logs` — Strict auth enforcement, scoped API keys, and audit logs.
- `GET /api/dashboard` — KPIs, pipeline funnel, weighted forecast, monthly revenue series, upcoming Calendly meetings, recent activities, upcoming tasks.
- `GET /api/search?q=<query>` — Unified cross-object search across contacts, companies, deals, tickets, and tasks.
- `GET /api/owners` — List workspace team members (excluding password hashes).
- `GET /api/pipeline-stages` & `PATCH /api/pipeline-stages/:id` — Read and update deal stage names and win probabilities.
- `POST /api/admin/reset-demo` — Wipe and re-seed realistic demo workspace.

### CRM, Lead Gen & Revenue Objects
- **Contacts, Intake & Attribution**: `GET /api/contacts` (supports `search`, `lifecycle`, `minScore`, `leadType`, `trafficSource`, `formSource`), `GET /api/contacts/:id` (returns `record` separately from `attribution`), `POST /api/contacts`, `PATCH /api/contacts/:id`, `DELETE /api/contacts/:id`, `POST /api/intake/website-form` (public validated website intake for `/bookkeeping-offer/` and `/contact/` with server-side attribution & first-touch preservation), `POST /api/contacts/import/preview`, `POST /api/contacts/import/commit`, `GET /api/contacts/export.csv`
- **Companies**: `GET /api/companies`, `GET /api/companies/:id`, `POST /api/companies`, `PATCH /api/companies/:id`, `DELETE /api/companies/:id`, `GET /api/companies/export.csv`
- **Lead Forms**: `GET /api/forms`, `POST /api/forms`, `DELETE /api/forms/:id`, `GET /api/forms/public/:slug`, `POST /api/forms/public/:slug/submit`
- **Outbound Sequences**: `GET /api/sequences`, `POST /api/sequences`, `POST /api/sequences/:id/enroll`, `POST /api/sequences/enrollments/:enrollmentId/advance`, `DELETE /api/sequences/:id`
- **Meetings & Calendly**: `GET /api/meetings`, `POST /api/meetings`, `PATCH /api/meetings/:id`, `DELETE /api/meetings/:id`, `POST /api/webhooks/calendly`, `POST /api/calendly/sync`, `POST /api/calendly/simulate-booking`
- **Mail Inbox**: `GET /api/emails`, `POST /api/emails/send`, `PATCH /api/emails/:id`, `DELETE /api/emails/:id`, `POST /api/webhooks/mail/inbound`, `POST /api/emails/simulate-inbound`
- **Deals**: `GET /api/deals`, `GET /api/deals/:id`, `POST /api/deals`, `PATCH /api/deals/:id`, `DELETE /api/deals/:id`, `GET /api/deals/export.csv`
- **Products & Quotes (CPQ)**: `GET /api/products`, `POST /api/products`, `DELETE /api/products/:id`, `GET /api/quotes`, `POST /api/quotes`, `PATCH /api/quotes/:id` (auto-closes linked Deal Won on `accepted`), `DELETE /api/quotes/:id`
- **Tickets, Tasks & Activities**: `GET/POST/PATCH/DELETE /api/tickets`, `/api/tasks`, `/api/activities`

### Marketing, Automation & Integrations
- **Campaigns**: `GET /api/campaigns`, `POST /api/campaigns`, `POST /api/campaigns/:id/send`, `DELETE /api/campaigns/:id`
- **Workflows**: `GET /api/workflows`, `POST /api/workflows`, `PATCH /api/workflows/:id`, `POST /api/workflows/:id/run`, `DELETE /api/workflows/:id`
- **Integrations & Webhooks**: `GET /api/integrations`, `POST /api/integrations/:slug/connect` (secret-preserving merge + required credential validation), `POST /api/integrations/:slug/sync` (real live API sync for Meta Graph API v21.0, WhatsApp Cloud, Slack, Microsoft Teams, Calendly, Stripe, GitHub), `POST /api/integrations/:slug/disconnect`, `GET/POST/PATCH/DELETE /api/webhooks`, `POST /api/webhooks/:id/test` (live HMAC-SHA256 HTTP delivery), `POST /api/webhooks/inbound/lead`, `GET /api/webhooks/meta` (Meta subscription challenge verification), `POST /api/webhooks/meta` (`X-Hub-Signature-256` verification + Meta Lead Ads ingestion into separated `contacts` + `contact_attributions`), `POST /api/admin/clear-all` (100% clean workspace reset)

---

## 6. Security, Scalability & Production Roadmap

### Current Safeguards
- Parameterized SQL queries throughout (`DatabaseSync.prepare(...)`) preventing SQL injection.
- Strict relational foreign keys (`ON DELETE SET NULL` / `ON DELETE CASCADE`) preserving referential integrity.
- Input validation and sanitized CSV export escaping formula-injection prefixes.

### Phase 2+ Roadmap (Scale-Up Path)
1. **Multi-Tenant Auth & RBAC**: JWT/OAuth2 SSO, workspace isolation, field-level permissions, and audit logs.
2. **PostgreSQL + Prisma/Drizzle Migration**: Drop-in migration from SQLite to PostgreSQL for horizontal scaling and multi-region read replicas.
3. **Real Email & Calendar Sync**: Two-way Gmail/Microsoft 365 OAuth sync, SMTP/SendGrid transactional delivery with webhook open/click tracking, and calendar booking links.
4. **AI Sales Copilot**: Automated call summarization, next-best-action deal coaching, predictive lead scoring, and email drafting.
5. **Public Webhooks & Zapier/REST API Keys**: Outbound webhooks on object mutations and OAuth app marketplace integrations.

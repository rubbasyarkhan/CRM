# PulseCRM — Engineering & Agent Working Rules (`AGENTS.md`)

This document defines the rules, engineering standards, verification gates, and collaboration workflow for both human developers and AI coding agents working in `rubbasyarkhan/CRM`.

---

## 1. Core Engineering Principles

1. **Unified Data Graph First**: Contacts, Companies, Deals, Tickets, Tasks, Activities, Campaigns, and Workflows share one relational model (`server/db.ts` + `shared/types.ts`). Every new feature must preserve referential integrity (`PRAGMA foreign_keys = ON`) and attach meaningful timeline events to `activities`.
2. **End-to-End Type Safety**: Never duplicate API payload types between client and server. Always define shared contracts in `shared/types.ts` and use `import type` for type-only imports (`verbatimModuleSyntax: true`).
3. **Zero-Config Portability**: The app must start cleanly with `npm install && npm run dev` without requiring external databases, Docker daemons, or paid SaaS API keys. Keep SQLite (`node:sqlite`) as the default local store until an explicit PostgreSQL adapter is requested.
4. **Function-Driven Premium UI**: Style with Vanilla CSS tokens in `src/index.css`. Avoid ad-hoc inline styling sprawl, Tailwind unless explicitly requested, or decorative clutter. All numeric metrics, currency figures, and tables must use `tabular-nums`.

---

## 2. Coding & Architecture Standards

### Backend (`server/`)
- **Parameterized SQL Only**: Never interpolate user input into SQL strings. Always use bound parameters via `db.prepare(...).run(...)` / `.get(...)` / `.all(...)`.
- **Clean Validation & Status Codes**: Return `201` on creation, `200` on read/update/delete, `400` on invalid input, `404` when a record is missing, and `409` on uniqueness conflicts (e.g., duplicate contact email).
- **Automatic Audit Trails**: Significant CRM state changes (e.g., creating contacts/deals, moving deal stages, launching campaigns, running workflows) must write structured entries into `activities` or `workflow_runs`.
- **Safe Exports**: All CSV exports must sanitize spreadsheet formula prefixes (`=`, `+`, `-`, `@`) and properly quote commas/newlines.

### Frontend (`src/`)
- **Component Boundaries**:
  - `src/pages/` — Top-level hub views (Dashboard, Contacts, Companies, Deals, Tickets, Tasks, Campaigns, Workflows, Settings).
  - `src/components/` — Reusable shell & cross-hub components (`Sidebar`, `TopBar`, `CommandPalette`, `QuickCreateModal`, `RecordDrawer`).
  - `src/api.ts` — Single typed REST client; never scatter raw `fetch('/api/...')` calls across pages.
- **Accessibility & Testing Hooks**: Give key interactive buttons and search/filter controls stable `id` attributes and clear `aria-label` / semantic HTML tags (`<aside>`, `<header>`, `<main>`, `<section>`, single `<h1>` per view).
- **Optimistic & Resilient UX**: Drag-and-drop transitions (Deals & Tickets Kanban) update UI immediately and persist via `PATCH`, surfacing clear toast confirmations or error messages.

---

## 3. Mandatory Verification Gates (Before Any Commit or PR)

Every change—whether authored by a human or an AI agent—**must** pass all 4 verification commands with zero errors:

```bash
npm run typecheck   # Strict TypeScript check across client, server, shared & tests
npm run lint        # Oxlint static analysis
npm test            # End-to-end API integration test suite (in-memory SQLite)
npm run build       # Production Vite bundle verification
```

Rules for testing:
- Any new API route or business rule (e.g., new workflow action, new pipeline metric, new filter) **must** include an integration test in `tests/api.test.ts`.
- Never skip or silence failing tests to get a green build. Fix the root cause.

---

## 4. How AI Agents Must Work in This Repository

1. **Plan Before Editing**: Read existing architecture docs (`docs/CRM_ARCHITECTURE.md`) and affected files before proposing changes. For multi-module features, outline schema → API → shared types → UI → tests in order.
2. **Keep Changes Scoped & Atomic**: Do not perform unrelated refactors while fixing a bug or implementing a feature. Preserve existing comments and documentation unless they become inaccurate.
3. **Never Commit Secrets or Runtime Artifacts**:
   - Never commit `.env` files, API keys, OAuth tokens, or `data/*.sqlite*` database files.
   - Use environment variables (`PORT`, `CRM_DB_PATH`) for runtime configuration.
4. **Verify in Live Environment**: When changing UI flows or API endpoints, start the app (`npm run dev`), verify real HTTP responses and rendered UI behavior, and confirm no console/server errors occur.
5. **Document Architectural Changes**: Any change that adds database tables, API endpoints, or major hub capabilities must also update `docs/CRM_ARCHITECTURE.md` and `README.md`.

---

## 5. Git & Pull Request Workflow

- **Default Branch**: `main` must always remain buildable and green.
- **Feature Branches**: Use descriptive branch names (`feat/deal-forecasting`, `fix/csv-bom-parser`, `docs/api-spec`).
- **Commit Messages**: Use concise Conventional Commits (`feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`).
- **PR Checklist**:
  - Summary of changes & motivation
  - Verification output (`typecheck`, `lint`, `test`, `build`)
  - Screenshots or live verification notes for UI updates

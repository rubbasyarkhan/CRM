# PulseCRM — HubSpot-Style Full-Stack CRM

A complete, working HubSpot-inspired Customer Relationship Management (CRM) platform built with **React 19 + TypeScript + Vite + Express + SQLite (`node:sqlite`)**.

## Key Capabilities

- **Executive Revenue Dashboard**: 5-Step Guided Quick-Start Bar, live KPIs (Open Pipeline, Weighted Forecast, Closed Won Revenue, Win Rate, Clients/Companies, Meetings & Unread Mail), Upcoming Calendly Meetings strip, Sales Pipeline Funnel, 6-Month Revenue Trend chart, Activity Feed, and Upcoming Tasks.
- **Contacts, Lead Scoring & Bulk CSV Import**: Automatic `0–100` engagement Lead Scores (`Hot`, `Warm`, `Cold`) with 1-click **Hot Leads (70+)** filter, **3-step Bulk CSV Lead Importer** with auto-column mapping & email/company deduplication, CSV exports, and **HubSpot-style 3-column Record Drawers**.
- **No-Code Lead Capture Forms**: Build website forms with live interactive preview, 1-click HTML embed snippet, automatic Contact + Company + Deal creation, and instant Calendly redirect.
- **Outbound Sales Sequences**: Personalized multi-step email & call cadences (`{{first_name}}`, `{{company}}`) that **automatically pause** the moment a lead replies via email or books a Calendly meeting.
- **Meetings & Calendly Sync**: Live Calendly webhook (`POST /api/webhooks/calendly`) + Calendly API pull sync that automatically populates Companies, Contacts (`SQL`), Deals (`Appointment Scheduled`), Meetings, and Timelines.
- **Mail Inbox & Two-Way Sync**: Unified CRM Mail Inbox (`All`, `Inbox`, `Sent`) with inbound email webhook (`POST /api/webhooks/mail/inbound`), quick replies, compose modal, and automatic client profile linking.
- **Deals Pipeline (Kanban + List) & Quotes/Products (CPQ)**: 7-stage drag-and-drop Kanban pipeline, Product pricing catalog, multi-item Client Proposals with bundle discounts, and 1-click **Accept & Win Deal** (automatically marks the linked Deal `Closed Won`).
- **Service Hub (Support Tickets)**: Drag-and-drop support ticket board (`New`, `Waiting on Us`, `Waiting on Contact`, `Closed`), priority badges (`Low`–`Urgent`), and account/contact linking.
- **Tasks Queue**: Smart tabs (`All`, `Open`, `Due Today`, `Overdue`, `Completed`) with one-click completion and linked record jumps.
- **Marketing Hub (Email Campaigns)**: Segment contacts by lifecycle stage, launch campaigns with live delivery & engagement metrics, and automatically log campaign touches onto contact timelines.
- **Operations Hub (Workflow Automation)**: Active/paused trigger → action workflows with live manual and event-driven execution + persistent audit logs.
- **Integrations Marketplace & Webhooks**: **24 native third-party connectors** (Gmail, Google Calendar, Microsoft 365, Calendly, Slack, Microsoft Teams, WhatsApp Business, Zoom, Twilio, Apollo.io, LinkedIn Sales Navigator, Clay/Clearbit, Meta Lead Ads, Google Ads, LinkedIn Ads, Typeform, Stripe, QuickBooks Online, Shopify, DocuSign, Zapier/Make, Intercom/Zendesk, Jira, GitHub) + **6,000+ apps** via HMAC-SHA256 signed outbound webhooks, Inbound Lead/Mail/Calendly webhooks, and scoped REST API keys.
- **Security & Access Control**: `scrypt` password auth, `HttpOnly` session cookies, RBAC roles, scoped SHA-256 API keys (`pk_live_...`), SSRF protection, rate limiting, strict HTTP security headers, and immutable Security Audit Logs.
- **Productivity**: Global Cross-Object Command Search (`Cmd/Ctrl + K`), Unified Quick Create (`+`) modal, Pipeline Stage Probability editor, CSV exports, and one-click Demo Data Reset.

---

## Quick Start

**Requirements**: Node.js 22+ (uses built-in `node:sqlite`, zero external database setup required).

```bash
# 1. Install dependencies
npm install

# 2. Start both Express API (:4000) and Vite frontend (:5173)
npm run dev
```

Open `http://localhost:5173` in your browser. The SQLite database (`data/crm.sqlite`, via Node.js 22 native `node:sqlite`) starts **100% clean** with zero dummy records and zero pre-connected integrations. Optional sample demo data can be loaded anytime via Settings or `CRM_SEED_DEMO=true`.

---

## Deploying to Vercel

PulseCRM includes a pre-configured [vercel.json](vercel.json) and Node.js 22 Serverless API entry point ([api/index.js](api/index.js)):
- Static React 19 + Vite bundle is served globally from `dist/`.
- All `/api/*` endpoints run as a Node 22 Serverless Function (`server/db.ts` uses `/tmp/pulsecrm.sqlite` on Vercel with automatic clean schema initialization — note that `/tmp` on serverless is ephemeral across cold starts; attach PostgreSQL or Turso for permanent cloud persistence).
- Import `rubbasyarkhan/CRM` into Vercel or run `npx vercel --prod`.

### Website Lead Source Tracking (`outsourceaccountants.com`) & Meta Lead Ads
- Dedicated standalone tracked forms at `/bookkeeping-offer/` (`landing_page`) and `/contact/` (`contact_page`) submitting to `POST /api/intake/website-form`.
- Real **Meta Lead Ads** webhook at `GET /api/webhooks/meta` (Meta verification handshake) and `POST /api/webhooks/meta` (`X-Hub-Signature-256` signature validation + Graph API v21.0 `leadgen_id` fetch), storing leads cleanly across separated `contacts` + `contact_attributions` tables (`lead_type='paid'`, `traffic_source='meta'`).
- 30-day first-party cookie attribution tracker ([oa-lead-tracker.js](public/oa-lead-tracker.js) + [leadTracking.ts](src/utils/leadTracking.ts)) preserving first-touch `gclid`, `fbclid`, UTMs, landing URL, and referrer across navigation and submitting cross-domain to PulseCRM.
- Separate `contact_attributions` table via reversible migrations ([migrations.ts](server/migrations.ts)), server-side priority classification ([leadAttribution.ts](server/leadAttribution.ts)), Contacts list separated Contact Information & Lead Attribution tables, and separated Contact Detail attribution view.

---

## Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Runs Express API (`:4000`) and Vite React app (`:5173`) concurrently |
| `npm run build` | Type-checks and builds production bundle into `dist/` |
| `npm start` | Starts Express server serving both `/api/*` and the production `dist/` bundle |
| `npm run typecheck` | Runs strict TypeScript checks across `src/`, `api/`, `server/`, `shared/`, and `tests/` |
| `npm run lint` | Runs Oxlint static analysis |
| `npm test` | Runs end-to-end API integration tests against in-memory SQLite |

---

## Documentation

- [Complete Feature List & HubSpot Integrations Roadmap](docs/FEATURE_LIST_AND_INTEGRATIONS.md)
- [Architecture, ERD, Parity Matrix & API Spec](docs/CRM_ARCHITECTURE.md)
- [Engineering & AI Agent Working Rules](AGENTS.md)

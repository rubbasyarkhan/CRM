# PulseCRM — Complete Feature List, Security Architecture & HubSpot Integrations Roadmap

This document is the master product roadmap for **PulseCRM**, organized feature-by-feature so every release ships cleanly with zero breakage.

---

## Status Legend
- **Built** — Implemented, tested in `tests/api.test.ts`, and live in the UI.
- **In Progress (Current Milestone)** — Being implemented now in this release.
- **Planned** — Scheduled next in the feature-by-feature roadmap.

---

## 1. Security, Identity & Compliance (Foundation)

| # | Feature | Capabilities | Status |
| :--- | :--- | :--- | :--- |
| S1 | **Password Auth & Sessions** | `scrypt` salted password hashing, timing-safe comparison, `HttpOnly` `SameSite=Lax` session tokens (SHA-256 stored), Sign In / Register / Sign Out | **Built** |
| S2 | **Role-Based Access Control (RBAC)** | Workspace roles (`admin`, `manager`, `rep`, `viewer`), owner attribution, optional strict API auth enforcement mode | **Built** |
| S3 | **Scoped API Keys** | Generate Stripe/HubSpot-style `pk_live_...` keys with scopes (`read:crm`, `write:crm`, `webhooks:manage`); SHA-256 hashed at rest; shown once on creation; instant revocation | **Built** |
| S4 | **Security Hardening & Rate Limiting** | Strict HTTP security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`), sliding-window rate limiting, SSRF webhook target validation, parameterized SQL, CSV formula-injection sanitization | **Built** |
| S5 | **Security Audit Logs** | Immutable audit trail recording logins, sign-ups, API key creation/revocation, integration connects/disconnects, webhook triggers, and workspace resets | **Built** |
| S6 | **SSO / OAuth2 & 2FA (TOTP)** | Google/Microsoft SSO login, TOTP authenticator app 2FA, IP allowlisting | Planned |

---

## 2. HubSpot Ecosystem Integrations & Developer Platform (24 Native + 6,000+ via Webhooks/API)

| # | Category | Connectors & Capabilities | Status |
| :--- | :--- | :--- | :--- |
| I1 | **Integrations Marketplace UI** | Unified directory of **24 native connectors** with category filtering, connection status, masked credential config, Test/Sync action, and disconnect cleanup | **Built** |
| I2 | **Email & Calendar (4)** | **Gmail / Google Workspace**, **Google Calendar**, **Microsoft 365 / Outlook**, **Calendly** (live webhook + API pull) | **Built** |
| I3 | **Messaging, Video & Voice (5)** | **Slack**, **Microsoft Teams**, **WhatsApp Business Cloud**, **Zoom Meetings**, **Twilio (SMS & Voice)** | **Built** |
| I4 | **Lead Sourcing & Enrichment (3)** | **Apollo.io**, **LinkedIn Sales Navigator**, **Clay & Clearbit Enrichment** | **Built** |
| I5 | **Marketing, Forms & Paid Ads (4)** | **Meta (Facebook & Instagram) Lead Ads**, **Google Ads**, **LinkedIn Ads**, **Typeform**, plus live **Inbound Lead Capture API** | **Built** |
| I6 | **Commerce, Accounting & E-Sign (4)** | **Stripe Billing**, **QuickBooks Online**, **Shopify**, **DocuSign eSignature** | **Built** |
| I7 | **Support, Dev & Automation (4 + 6,000+)** | **Zapier & Make (6,000+ apps)**, **Intercom & Zendesk**, **Jira Software**, **GitHub** | **Built** |
| I8 | **Outbound Webhooks (HMAC-SHA256)** | Subscribe to `contact.created`, `deal.stage_changed`, `ticket.created`, `meeting.scheduled`, `*`; signed with `X-PulseCRM-Signature`; live Test Event & delivery history log | **Built** |

---

## 3. Core CRM & Sales Hub

| # | Feature | Capabilities | Status |
| :--- | :--- | :--- | :--- |
| C1 | **Contacts Directory & 3-Column View** | CRUD, lifecycle stages (`Subscriber` → `Evangelist`), lead status, owner assignment, inline editing, CSV export, 3-column drawer | **Built** |
| C2 | **Companies Directory & Roll-Ups** | CRUD, industry/revenue/headcount, automatic roll-up of contact count & pipeline value, 3-column drawer, CSV export | **Built** |
| C3 | **Deals Kanban & List Pipeline** | Drag-and-drop 7-stage pipeline, stage probabilities, weighted forecast, automatic stage-change timeline logging & workflow triggers | **Built** |
| C4 | **Unified Activity Timeline** | Log Notes, Emails, Calls, Meetings + automatic system audit entries across Contacts, Companies, Deals, Tickets | **Built** |
| C5 | **Tasks Queue** | Smart tabs (`All`, `Open`, `Due Today`, `Overdue`, `Completed`), linked CRM records, one-click completion | **Built** |
| C6 | **Products, Line Items & Quotes** | Product catalog, multi-item proposals with bundle discounts, proposal preview modal, and 1-click **Accept & Win Deal** | **Built** |
| C7 | **Automatic Engagement Lead Scoring** | Live `0–100` engagement lead score (Meetings, Inbound Mail, Deals, Lifecycle Stage) + 1-click **Hot Leads (70+)** segment | **Built** |
| C8 | **Sales Email Sequences & Templates** | Multi-step personalized cadences (`{{first_name}}`, `{{company}}`) with **Smart Auto-Stop** on email reply or Calendly booking | **Built** |
| C9 | **CSV Bulk Import & Deduplication** | Drag-and-drop/paste CSV importer (UTF-8 BOM safe, Apollo/LinkedIn/HubSpot auto-column mapping), email/domain duplicate detection, skip or update enrichment modes | **Built** |

---

## 4. Marketing Hub

| # | Feature | Capabilities | Status |
| :--- | :--- | :--- | :--- |
| M1 | **Segmented Email Campaigns** | Lifecycle-segmented broadcasts, live send execution, open/click/reply metrics, timeline activity logging | **Built** |
| M2 | **Embeddable Lead Forms Builder** | No-code form builder with live interactive preview, 1-click HTML embed snippet, auto-deal creation, and Calendly redirect | **Built** |
| M3 | **Hot-Lead & Lifecycle Segments** | Instant filtering by Lifecycle Stage, Industry, Priority, and `Hot Leads (70+)` score | **Built** |

---

## 5. Service Hub

| # | Feature | Capabilities | Status |
| :--- | :--- | :--- | :--- |
| SV1 | **Support Tickets Pipeline** | Drag-and-drop Kanban + List view (`New`, `Waiting on Us`, `Waiting on Contact`, `Closed`), priority badges, associations | **Built** |
| SV2 | **SLA Timers & Escalation Rules** | First-response and time-to-close SLA countdown badges with automated breach alerts | Planned |
| SV3 | **Knowledge Base & Customer Portal** | Searchable help-center articles linked to tickets + customer self-service status view | Planned |

---

## 6. Operations Hub & Executive Analytics

| # | Feature | Capabilities | Status |
| :--- | :--- | :--- | :--- |
| O1 | **Workflow Automation Engine** | Trigger → Action rules (contact lifecycle, deal stage, ticket priority), active/paused toggle, manual & automatic runs, audit logs | **Built** |
| O2 | **Executive Revenue Dashboard** | KPIs, Sales Pipeline Funnel, 6-Month Revenue vs. Pipeline chart, live activity stream, upcoming tasks | **Built** |
| O3 | **Global Command Palette (`Cmd+K`)** | Instant cross-object search across Contacts, Companies, Deals, Tickets, and Tasks | **Built** |
| O4 | **Custom Reports & Forecasting Board** | Rep quota attainment, sales velocity, attribution reports, and saved custom dashboard widgets | Planned |

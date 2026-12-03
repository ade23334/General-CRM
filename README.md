# Microfinance CRM

A secure, multi-branch Customer Relationship Management platform for a microfinance institution. The CRM manages prospect acquisition, customer relationships, sales activities, customer service, communications, documents, reporting and integrations. The existing Loan Management System (LMS) remains the authoritative system for loan origination, approvals, disbursements, repayment schedules, balances and repayment transactions.

> **Security and financial integrity notice:** This project handles sensitive personal information and may display information about people's financial relationships. No schema or software can honestly be described as having “no loopholes”. Security requires reviewed application code, least-privilege access, secure infrastructure, independent testing, operational controls and incident response. Do not deploy with real customer data until the production-readiness checklist in this document has been completed and independently reviewed.

## 1. Product boundaries

### The CRM owns

- Leads, lead sources, qualification, assignment and conversion history.
- CRM customer profiles and relationship ownership.
- Customer contacts, addresses, tags and CRM notes.
- Opportunities and sales pipeline.
- Tasks, meetings, calls and follow-ups.
- Customer communications and campaign records.
- Customer support tickets, complaints and resolutions.
- Document metadata and secure object-storage references.
- CRM users, roles, permissions, branch access and CRM configuration.
- CRM audit events, notifications, workflows, reporting and integration monitoring.

### The LMS owns

- Loan applications and credit decisions.
- Loan product rules and loan pricing.
- Loan agreements and loan account lifecycle.
- Disbursements.
- Interest, fees, penalties and repayment schedules.
- Repayment transactions, allocations and loan balances.
- Restructuring, settlement, write-offs and collections accounting where these are LMS functions.

The CRM may display a read-only loan summary received from the LMS. It must not calculate or independently change an LMS loan balance. LMS data must show its source and last-synchronised time. If the LMS is unavailable, show the last known data as potentially stale rather than implying it is live.

## 2. Technology baseline

- **Frontend:** React + TypeScript.
- **Backend:** Node.js + TypeScript, Express hosting a tRPC v11 API at `/api/trpc` (keep business rules on the server).
- **Database:** Neon PostgreSQL.
- **ORM:** Prisma.
- **Validation:** Zod or an equivalent runtime validation library.
- **API contract:** tRPC router types (`AppRouter`) shared with the web app; Zod input schemas in `packages/contracts`. Plain HTTP routes are kept only for health checks and external callers such as LMS webhooks.
- **Data fetching:** TanStack Query via `@trpc/tanstack-react-query`.
- **UI:** Tailwind CSS + shadcn/ui (or an agreed equivalent).
- **File storage:** Private S3-compatible object storage; do not store uploaded files in PostgreSQL or expose public bucket URLs. One deliberate exception: the organization's logo and sign-in hero image (at most two small, public, non-personal images per organization, 1 MB and 2 MB) are kept in `SystemSetting` so branding works before object storage exists. Move them to object storage once the Documents module adds it.
- **Background processing:** A durable job/queue mechanism for notifications, workflows and LMS synchronisation. Do not rely on in-process timers for critical jobs.

Pin compatible versions of Node.js, Prisma CLI and Prisma Client in the package manifest and lockfile. Upgrade them deliberately, not independently in production.

## 3. Repository structure

Recommended starting structure (adapt to the agreed framework without mixing frontend and backend business logic):

```text
microfinance-crm/
├── apps/
│   ├── web/                    # React application
│   └── api/                    # Node.js API and business services
├── packages/
│   ├── contracts/              # Shared DTOs and validation contracts
│   └── config/                 # Shared lint/TypeScript configuration
├── prisma/
│   ├── schema.prisma
│   ├── migrations/
│   └── seed.ts                 # Development-only seed data
├── docs/
│   ├── architecture.md
│   ├── data-dictionary.md
│   ├── api-contracts.md
│   ├── security-and-privacy.md
│   └── runbooks/
├── .env.example
├── package.json
└── README.md
```

## 4. CRM modules and scope

1. **Dashboard and workspace** — role-aware KPIs, personal work queues, branch summaries and date filters.
2. **Lead management** — capture, sources, qualification, scoring rules, assignment, pipeline, duplicate review, follow-up and conversion.
3. **Customer management** — individual/business profiles, contacts, addresses, identifiers, segmentation, relationship ownership, profile quality and customer 360 view.
4. **Opportunities** — pipeline stages, estimated value, expected close date, ownership, stalled-opportunity alerts and conversion to an LMS application hand-off.
5. **Tasks and activities** — calls, meetings, visits, reminders, recurring tasks, assignment, due dates and completion history.
6. **Communication management** — SMS, email, WhatsApp provider integration, templates, consent/preferences, delivery tracking and communication timeline.
7. **Marketing and campaigns** — campaign planning, audience selection, approval, delivery, lead attribution and performance.
8. **Customer support and complaints** — ticket intake, categorisation, assignment, priority, SLA, escalation, investigation and resolution.
9. **Document management** — metadata, private object-storage keys, verification status, versioning, access history and expiry reminders.
10. **Loan relationship overview** — read-only LMS customer/loan references and snapshots, with sync freshness and reconciliation status.
11. **Team and branch management** — branches, departments, CRM employee profiles, targets, assignments and workload visibility. This is not an HR/payroll module.
12. **Reports and analytics** — leads, conversion, acquisition, activities, campaigns, service, branch and LMS-sourced portfolio summaries.
13. **User and role management** — authentication integration, roles, permissions, branch/record scope and account lifecycle.
14. **Workflow and automation** — event-triggered rules, conditions, actions, execution history, retries and approval routing.
15. **Notifications** — in-app and provider-based delivery, preferences, read state and retry/error monitoring.
16. **System settings** — institution configuration, custom values, numbering, templates, integrations and retention settings.
17. **Audit logs and activity tracking** — attributable, append-only security and business event history.

## 5. Developer ownership

Each CRM module has **one owner who builds it end to end**: the screens, the tRPC router, the Zod contracts, the Prisma models it uses, its tests and its audit events. This keeps each person working in their own folders and avoids merge conflicts. Both developers still review security-sensitive changes and anything shared.

A module lives in three places, named the same:

```text
apps/web/src/features/<module>/   # screens and components
apps/api/src/modules/<module>/    # <module>.router.ts and services
packages/contracts/src/           # the module's Zod input/output schemas
```

### Completed

- Monorepo structure (npm workspaces), tRPC API, React web app and single `npm run dev` command.
- Prisma schema, initial migration on Neon and development seed.
- Staff sign-in: Argon2id passwords, server-side sessions, login rate limiting, CSRF origin check, audit events for login/logout.
- Permission-checked tRPC procedures (`protectedProcedure`, `permissionProcedure`).
- Branded login page, application shell (header, collapsible sidebar) and admin dashboard design. The dashboard uses mock data from `apps/web/src/features/dashboard/mock-data.ts`.
- Shared foundations: audit helper, branch scoping, reference numbers, phone/email normalisation, permission catalogue (`packages/contracts/src/permissions.ts`), shared UI kit (`apps/web/src/components/ui`), permission-filtered sidebar.
- Frank's modules, first version: Leads, Customers (with encrypted identity numbers), Opportunities (board and list), Users & roles, Branches & departments, Settings (institution, lead sources, pipeline stages, tags), Audit log viewer with append-only enforcement in PostgreSQL, and LMS integration (signed webhook, read-only loan snapshots, event retry).
- Tasks module (built by Frank while Chibuye is busy): tasks with type, priority, due date, reminders and daily/weekly/monthly recurrence; My tasks / Created by me / Team lists and a month calendar; header reminder bell; logged activities (calls, emails, meetings, field and branch visits) that can complete a task and update the customer's last contact; tasks and activity logs on lead, customer and opportunity pages; a lead's next follow-up date creates a follow-up task automatically.
- Campaigns module (built by Frank): plan (objective, channel or offline medium, service, branch, dates, budget, targets, attribution window), approve (creator can't approve), run and complete campaigns. SMS campaigns send "waves" through the bulk SMS engine without a second bulk approval; the first wave marks the campaign running. Leads can be linked to a campaign (picker when the source is Campaign) and are linked automatically when their phone received a campaign SMS within the attribution window; converted opportunities inherit the campaign. Results: reach, responses, leads and conversions vs targets, won value, spend, cost per lead and ROI, with a funnel and daily chart. A dashboard card shows running campaigns.
- Self-service password reset: "Forgot your password?" texts a one-time link (30 minutes) to the phone on the user's profile, sent directly through the SMS provider and never stored as a message; generic responses so accounts can't be discovered; rate limits per IP and email; password policy (12+ characters with letters and a number/symbol); a reset signs the user out everywhere and is audited. Users without a phone on their profile still need an administrator to reset their password. In development (sandbox SMS) the link is printed in the API console.
- Omnichannel module (built by Frank; formerly Communications): SMS and WhatsApp inbox with one conversation per contact and channel, templates with {{variables}}, STOP/START opt-outs, click-to-call and call logging, bulk SMS with audience filters, opt-out/duplicate/invalid removal and second-person approval above a threshold, and a channels page. Messages are sent by a database-backed dispatcher (`apps/api/src/modules/omnichannel/dispatcher.ts`) with retries; providers are pluggable (`sandbox` by default, Africa's Talking for SMS, Meta Cloud API for WhatsApp) and configured in `.env` (`COMMS_SMS_PROVIDER`, `COMMS_WHATSAPP_PROVIDER`, see `.env.example`). Provider callbacks arrive at `/integrations/omnichannel/...`.
- Live dashboard (`dashboard.summary`): won value, open pipeline, new leads and conversion rate for a chosen period (vs the previous period), pipeline by stage, lead activity for the last 7 days, upcoming opportunities and lead follow-ups; branch-scoped, permission-aware, auto-refreshing, with CSV export and a "Create new" menu. Lead activity and follow-ups will switch to calls/meetings and tasks once the Tasks module exists.
- Lead journey in five fixed phases (Capture → First contact → Needs assessment → Qualification → Conversion). Each phase has its own section and an admin-editable checklist; the server blocks moving on until required fields and checklist items are done, and amounts/terms must fall within the chosen service's limits. Conversion creates the customer and, optionally, an opportunity.
- Permission management in Users & roles: roles such as Loan officer or Branch manager (each user has one, with default permissions; `EmployeeType` in the schema), groups (`Role` in the schema), individual GRANT/DENY exceptions with reason and optional expiry, a permissions matrix and a "who has this" view. Effective permissions = role + groups + grants − denials (deny wins), computed in one place (`apps/api/src/modules/auth/permissions.ts`) and enforced on every request. A lock-out guard keeps at least one active user able to manage permissions.
- Service-driven lead forms: each service (see "Services" at the end of this README) defines extra lead fields per phase and the documents/requirements ticked in Qualification, with conditions such as "collateral only for non-MOU SME clients". Edited in Settings → Services → (service); the same rules (`packages/contracts/src/services.ts`) drive the form and the server-side phase blockers.
- Settings: services catalogue (loans, savings, insurance with amount/term limits), admin-managed dropdown lists (loss and disqualification reasons, contact relationships, address types, loan purposes), lead journey checklist editor, lead sources, pipeline stages, tags and institution profile. The profile controls the registered and displayed organization names, navigation initials, sign-in tagline, logo, sign-in hero image and primary/accent colours; the saved identity is used across the login screen, application shell, exports and messaging.
- Branding images: Settings → Organization has Upload / Replace / Remove buttons for the logo and the sign-in hero image (or an `https://` link instead). The browser scales pictures down before upload (logo 1000 px, hero 2400 px; hero saved as JPEG, logo keeps transparency); the server checks the real file type (PNG, JPEG or WebP only, never SVG) and size, saves the image (`settings.uploadBrandImage` / `removeBrandImage`, audited) and serves it publicly at `/api/branding/<organizationId>/<logo|hero>?v=<hash>` (`apps/api/src/modules/settings/brand-images.ts`), cached until the picture changes. With no hero image the login page uses `apps/web/public/hero-bg.jpg`. The image row is written with raw SQL because Prisma's JSON serialisation of a value this size is very slow against Neon.
- Reports module (`/reports`, `reports.*` router in `apps/api/src/modules/reports/`): seven read-only reports for any period (presets or custom dates, up to two years) and branch, each with CSV download (opens in Excel) and a print/PDF layout (A4 landscape, navigation hidden). **Summary**: headline leads, conversion, won value, open pipeline, activities, tasks, messages, new customers and the LMS loan book (outstanding, overdue, portfolio at risk, last received), plus a branch comparison. **Loan portfolio** (needs `customers.read`): today's position from the read-only LMS loan snapshots (never recalculated) by status, product and the borrower's branch, portfolio at risk (outstanding on loans with anything overdue ÷ outstanding), payments due in 7/30 days, the 25 largest arrears, and a warning when snapshots are over 24 hours old. **Customers & activity**: new customers by branch, type and origin (converted lead source or added directly), customers by status, and activities by type, branch and over time (per day, week or month). **Leads & conversion**: leads captured in the period and how far they got through the five journey steps, by source, branch and service, with lost/disqualified reasons. **Sales pipeline**: won in the period (vs the previous period), open pipeline today by stage, win rate of opportunities opened in the period, by branch and service, loss reasons. **Staff performance**: per person, leads captured and converted, calls, visits, tasks done and overdue, deals and value won. **Messaging & campaigns**: messages sent/delivered/failed by channel, SMS parts, opt-outs, bulk sends, and approved campaigns with targets, spend, cost per lead and ROI (campaign results are totals to date). Every report needs `reports.read` plus the permission for its data (e.g. `leads.read`); sections the user can't see are left out, and branch limits follow each module's own rules (messages through their conversation or bulk send). Money is in the organization's currency; other currencies are counted but left out of totals. Filters live in the URL, so a report view can be bookmarked or shared.
- Support module (`/support`, `support.*` router in `apps/api/src/modules/support/`): customer queries, requests and complaints as tickets. Queue views (open, assigned to me, unassigned, overdue, escalated, resolved and closed) with search and filters; a ticket page with the request, a timeline of internal notes, resolution summaries and every change (from the audit log), and actions: start work, waiting for the customer, escalate (to a named person, with a reason), resolve (summary required), close and reopen (reason required; a reopened ticket gets a new deadline). Categories are an editable list (Settings → Dropdown lists → Support ticket categories; the defaults are created the first time Support is used). Deadlines come from priority (Critical 4 h, High 24 h, Normal 72 h, Low 120 h by default, calendar hours, editable in Settings → Support); changing priority recalculates the deadline and staff can set a specific date. Tickets follow the customer's branch and are visible to that branch, to people with `data.all_branches`, and to whoever logged or is assigned them (so an escalation to another branch's manager is visible to them). The customer gets an SMS when a ticket is logged (reference and deadline) and when it's resolved, through the normal SMS queue; skipped (and recorded in the ticket history) for opted-out numbers, customers without a phone, or tickets without a customer. Omnichannel conversations have a **Create ticket** button that links the conversation's customer and branch and quotes the latest inbound message. Needs `support.read` to view and `support.manage` to log and work tickets; deadlines need `settings.manage`. The Reports module's **Customer service** tab covers tickets opened, resolved, open and overdue, % resolved on time, average first-response and resolution times, by category, priority, branch and person.

- Idle sign-out: sessions end after `SESSION_IDLE_MINUTES` (default 30) without the person using the app. See [Idle sign-out](#idle-sign-out) below.
- LMS hand-off: a won loan opportunity is sent to the LMS as a loan application with one click, delivered reliably and tracked back. See [LMS hand-off](#lms-hand-off-opportunity--loan-application) below for the contract the LMS team needs to implement.
- Access tests for Customers and Support (`apps/api/test/customers-access.test.ts`, `support-access.test.ts`): permissions, branch isolation, extra-branch access, all-branch access, cross-organization isolation, write protection and audit. Writing them found and fixed a leak: filtering the customer or lead list by a branch the user can't access returned that branch's records; it now answers FORBIDDEN.

### Idle sign-out

The server records the last time the person actually used the app, based on a header the web app adds only for clicks, typing and changes, not for background refreshes like the notification bell, so a screen left open on a shared branch computer still signs out. After `SESSION_IDLE_MINUTES` the session is revoked (`auth.session.idle_timeout`). The web app warns two minutes earlier ("Are you still there?") and shows why on the sign-in page. Production refuses `SESSION_IDLE_MINUTES=0`.

### LMS hand-off (opportunity → loan application)

The CRM still never makes credit decisions or calculates balances. It hands the LMS everything it needs to start the application, then shows what the LMS reports.

**In the CRM.** On a won opportunity, the **Loan application** panel lists what's missing (won status, a customer, a loan product (savings and insurance products aren't sent), an amount) and then offers **Send to LMS** (`opportunities.manage`, branch-scoped). One application per opportunity. The panel shows delivery ("With the LMS", "Couldn't send yet, will retry", "Not sent" with the reason and **Try again now**) and the LMS's own status and reason. The submitter and opportunity owner are notified when the LMS approves, declines or disburses, or when sending gives up (notification type `lms.application_updated`).

**Delivery.** `crm.LmsApplication` is the queue. The dispatcher sends due applications (claimed with `FOR UPDATE SKIP LOCKED` and a lease, so several API instances are safe), retrying after 1 min, 5 min, 15 min, 1 h and 3 h, and gives up after 6 attempts (or at once when the LMS rejects the data). The CRM keeps a copy of what it sent with identity numbers masked; the plain number exists only in the outgoing request. Settings: `LMS_HANDOFF_MODE` (`sandbox` accepts locally for development, `http` sends for real, `off` hides the button), `LMS_APPLICATION_URL`, `LMS_OUTBOUND_SECRET`.

**What the LMS team implements.**

1. *Accept applications*: `POST <LMS_APPLICATION_URL>` with a JSON body shaped like `LmsApplicationPayload` (`packages/contracts/src/lms.ts`): `applicationId`, `submittedAt`, `opportunity` (reference, name, amount as a decimal string, currency, termMonths, purpose), `product` (code, name, category), `customer` (CRM reference, LMS customer id if already linked, names, date of birth, phone, email, identity numbers), `branch`, `officer`, and `documents` (verified documents: type, file name, verified date; files themselves go through the LMS's own process). Headers:
   - `X-CRM-Timestamp`: Unix seconds. Reject if more than 5 minutes off.
   - `X-CRM-Signature`: `sha256=` + hex HMAC-SHA256 of `"<timestamp>.<raw body>"` with the shared `LMS_OUTBOUND_SECRET` (same scheme as the inbound webhook).
   - `X-Idempotency-Key`: the CRM application id. **The same key must return the same LMS application**, never a second one, because the CRM retries when a response is lost.

   Answer `2xx` with `{"applicationId": "<LMS application number>", "status": "received"}`. Answer `4xx` with `{"error": "<short reason, no personal data>"}` for data the LMS will never accept (the CRM stops and shows the reason); `5xx`, `408`, `409` or `429` make the CRM retry.
2. *Report progress*: send `application.updated` to the existing CRM webhook (`POST /integrations/lms/webhook`, signed as today) whenever the status changes: `{"eventType": "application.updated", "data": {"applicationId": "<CRM id>", "externalApplicationId": "<LMS number>", "status": "under_review" | "more_information_required" | "approved" | "declined" | "disbursed" | "withdrawn" | …, "statusReason": "<optional plain reason>", "externalCustomerId": "<optional LMS customer id>", "sourceUpdatedAt": "<ISO time>"}}`. Out-of-order events are ignored. When `externalCustomerId` is given and the customer isn't linked yet, the CRM links them, so later `customer.loans.snapshot` / `loan.updated` events match automatically. An existing link is never changed by this; a different id is audited HIGH for review.

**Trying it locally** (sandbox): win a loan opportunity linked to a customer, click **Send to LMS**, then play the LMS with `npx tsx --env-file=.env apps/api/scripts/send-lms-application-update.ts <CRM application id> <SBX-… number> approved LMS-CUST-1` (both ids are on the panel in sandbox mode), and `npx tsx --env-file=.env apps/api/scripts/send-lms-webhook.ts LMS-CUST-1` to see loans appear on the customer.

### Running the tests

The API tests need a PostgreSQL database with the migrations and seed applied; each test runs in a transaction that is rolled back. **Never point them at a shared or production database.** CI builds a throwaway Postgres 17 (`.github/workflows/ci.yml`). Locally, use a disposable database and a separate env file (copy the CI values), then from `apps/api`: `npx tsx --env-file=<that file> --test --test-concurrency=1 test/*.test.ts`.

### Module ownership

| Module | Owner | Route | Scope |
|---|---|---|---|
| Leads | Frank | `/leads` | Capture, sources, qualification, scoring, assignment, duplicate review, conversion to customer |
| Customers | Frank | `/customers` | Individual/business profiles, contacts, addresses, identifiers, tags, customer 360 view |
| Opportunities | Frank | `/opportunities` | Pipeline stages, values, ownership, stalled alerts, hand-off to LMS application |
| Users & roles | Frank | `/users` | Invite/deactivate users, roles and permissions, password reset, session timeout |
| Branches | Frank | `/branches` | Branches, departments, employee profiles, branch access |
| Settings | Frank | `/settings` | Institution configuration, numbering, currency/timezone, retention settings, integration settings |
| Audit log | Frank | `/audit` | Audit event viewer and filters; append-only enforcement in the database |
| LMS integration | Frank | — | Integration contract, customer matching, read-only loan summaries, idempotency, reconciliation, hand-off of won opportunities as loan applications |
| Dashboard | Adess | `/` | Role-aware dashboard; replace mock data with data from the other modules' routers |
| Tasks | Chibuye | `/tasks` | Tasks, activities, calls, meetings, field visits, reminders, calendar |
| Omnichannel (formerly Communications) | Chibuye | `/omnichannel` | SMS and WhatsApp inbox, calls, bulk SMS with approval, templates, consent/opt-outs, delivery tracking, provider adapters |
| Campaigns | Chibuye | `/campaigns` | Campaign planning, audiences, approval, delivery, attribution |
| Support | Adess | `/support` | Tickets, complaints, priority, SLA, escalation, resolution |
| Documents | Adess| `/documents` | Document metadata, secure upload/download via private storage, verification, expiry reminders |
| Notifications | Adess | header bell | In-app notifications, preferences, read state, delivery retries |
| Reports | Adess | `/reports` | Reports and analytics across modules |

### Shared foundations

These are used by every module. The listed person maintains them; changes need review from the other developer.

| Area | Maintainer | Location |
|---|---|---|
| Authentication, sessions, tRPC procedures and permission checks | Frank | `apps/api/src/modules/auth/`, `apps/api/src/trpc/` |
| Prisma schema and migrations | Frank | `prisma/` |
| App shell (header, sidebar, routing) and reusable UI components | Chibuye | `apps/web/src/components/` |
| Brand tokens and styling | Chibuye | `apps/web/src/index.css` |
| Workflow/automation engine and approvals | Joint | `apps/api/src/modules/workflows/` |
| Audit event taxonomy, API error format, validation standards | Joint | `packages/contracts/` |
| Security reviews, end-to-end tests, deployment, monitoring, incident response | Joint | — |

### Working across modules

- A module only reads or writes another module's data through that module's router or service, not by querying its tables directly.
- When your module needs something from another module (for example, the dashboard needs pipeline totals), ask its owner to add a procedure, or open a pull request against their module for them to review.
- **No developer may change a shared Prisma model or API contract unilaterally.** Open a pull request, explain migration impact, obtain review from the other developer and test against a restored staging database.
- Each module must include authorization tests, validation, audit behaviour and failure handling (see section 10).

## 6. Data model and database rules

The initial Prisma schema is in `prisma/schema.prisma`. It is a foundation, not a substitute for a reviewed data dictionary and migration plan.

- Use UUID primary keys. Public business references (e.g. `LEAD-...`) are separate from internal IDs.
- Every tenant-owned record carries `organizationId`; branch-scoped records also carry `branchId` where applicable.
- Enforce tenant and branch scope in the API on every read and write. Never trust an `organizationId`, `branchId`, `ownerId` or `userId` supplied by the browser.
- Use restrictive foreign-key deletion behaviour for business records. Prefer status changes/soft deletion and retention workflows over cascading deletion of customer or financial-reference history.
- Use database unique constraints for identifiers and idempotency keys. Application-level “check then insert” logic alone is race-prone.
- Store money as `Decimal`, never floating point. Store currency explicitly (ISO 4217 code); do not assume every customer or transaction is in ZMW.
- Store timestamps as UTC (`timestamptz`) and convert for display using the institution/branch timezone.
- Store national identifiers only when necessary. Encrypt the value at application level using managed keys; store a keyed HMAC/hash for duplicate lookup. Never log plaintext identifiers.
- Store files in private object storage. The database stores metadata and opaque object keys only. Validate MIME type and file signature, scan uploads for malware, limit size, and issue short-lived signed URLs after authorization.
- Passwords must be hashed using Argon2id or an appropriately configured modern password hashing scheme. Never store plaintext passwords or reversible password encryption.
- API keys, OAuth secrets, provider credentials and encryption keys must live in a secrets manager/environment, never in source control or ordinary database settings.
- Audit events must be append-only. Enforce this with database permissions and PostgreSQL triggers/migrations; Prisma alone does not make a table immutable.
- Avoid storing full card, bank login or mobile-money credentials. Use payment-provider tokens/references where needed.

## 7. Neon and Prisma setup

Create a Neon project and two connection strings:

- `DATABASE_URL`: pooled connection string for the running application.
- `DIRECT_URL`: direct (non-pooled) connection string for Prisma migrations and administrative schema operations.

Keep both secrets outside source control. Add them to the deployment platform's secret manager. A local `.env` file must be ignored by Git.

Example `.env.example` (placeholders only):

```dotenv
# Neon pooled connection string for application traffic
DATABASE_URL="postgresql://USER:PASSWORD@HOST/DB?sslmode=require"

# Neon direct connection string for migrations
DIRECT_URL="postgresql://USER:PASSWORD@HOST/DB?sslmode=require"

# Application settings
NODE_ENV="development"
APP_URL="http://localhost:5173"
API_URL="http://localhost:3000"
```

Suggested commands (adjust to the pinned Prisma version and package scripts):

```bash
npm install
npx prisma validate
npx prisma generate
npx prisma migrate dev --name initial_crm_schema
npx prisma studio
```

Run the API (port 3000) and web app (port 5173) together with `npm run dev`. `npm install` also runs `prisma generate`. Use `npm run dev:api` or `npm run dev:web` to run one on its own.

**Shared development database.** The current Neon development database also contains tables and columns from three migrations that are not part of this system (`20261102090000_credit_checks`, `20261116090000_forecasts`, `20261116120000_marketing`: credit checks, forecasts, marketing consent, segments, journeys, referrals, customer lifecycle and UTM fields). They were left in place on purpose because some hold data; the application doesn't use them. `prisma migrate status` therefore lists those three as "not found locally", and `prisma migrate deploy` still applies this repository's migrations normally. Don't run `prisma migrate dev` or `migrate reset` against that database, and never carry those objects into staging or production: a new database built from this repository's migrations is the reference.

For production, deploy reviewed migrations with `prisma migrate deploy`; never run `migrate dev` against production. Take and verify a backup/restore point before risky migrations. Test migrations on staging first.

## 8. Security requirements — release blockers

1. **Authentication:** staff sign in with email and password only; two-factor sign-in is not part of the system (decided 3 Dec 2026). Use a maintained password-hashing library; secure sessions/cookies; rate-limit login and recovery; protect against credential stuffing. *(Idle sign-out is implemented; see [Idle sign-out](#idle-sign-out). Rate limits are in memory per API instance; move them to a shared store before running more than one.)*
2. **Authorization:** deny by default. Check permission + tenant + branch + record ownership on the server for every endpoint. Hiding a button in the UI is not authorization.
3. **Separation of duties:** users who create or edit sensitive records should not automatically be able to approve their own restricted actions. Define approval thresholds and maker-checker controls with the institution.
4. **Sensitive data:** classify fields; minimize collection; encrypt in transit and at rest; encrypt highly sensitive identifiers at application level; redact logs and error messages.
5. **Audit:** record actor, action, entity, entity ID, timestamp, request/correlation ID and safe before/after values. Do not place secrets or full identity documents in audit JSON.
6. **File security:** private buckets, malware scanning, file-signature checks, access authorization, short-lived download URLs and access logging.
7. **API security:** schema validation, output encoding, CSRF protection where cookie sessions are used, CORS allowlist, rate limits, secure headers and safe error responses.
8. **Database security:** separate migration and runtime credentials; runtime role must not own schema or have DDL privileges; use least-privilege grants and TLS.
9. **Integrations:** authenticate LMS webhooks/API calls, verify signatures, use idempotency keys, replay protection, retry queues and dead-letter handling.
10. **Resilience:** encrypted backups, point-in-time recovery where available, tested restores, monitoring, alerting and a documented incident response plan.
11. **Privacy:** document lawful purpose, notices/consent where applicable, access/correction requests, retention schedules and secure disposal. Obtain local legal/compliance review for applicable Zambian requirements.
12. **Testing:** authorization matrix tests, cross-branch isolation tests, tenant-isolation tests, duplicate/race tests, integration replay tests, penetration testing and dependency scanning.

## 9. Critical implementation notes

- The Prisma schema intentionally models CRM ownership and LMS read-only references; it does not recreate loan accounting or repayment tables.
- The `AuditEvent` model is an event record. Make it append-only using a dedicated database role and a PostgreSQL trigger that rejects `UPDATE` and `DELETE`. Consider exporting signed/immutable audit archives to separate storage.
- Prisma does not express every PostgreSQL constraint or security policy. Add reviewed SQL migrations for composite tenant-safe foreign keys, append-only triggers, row-level security (if adopted), and any partial indexes required by the final authorization model.
- A relation existing in the schema does not prove the caller is allowed to access it. Implement authorization centrally in the API/service layer.
- Before production, review all `onDelete` actions, indexes, retention periods, field encryption, access scopes and the institution's actual workflows with the business owner and security reviewer.

## 10. Definition of done for every feature

- Business acceptance criteria documented.
- API input/output contracts and validation implemented.
- Server-side permission, tenant and branch checks tested.
- Database constraints and migration reviewed.
- Audit events created for sensitive actions.
- Error, retry and duplicate-submission behaviour tested.
- Unit and integration tests pass.
- UI loading, empty, success and error states implemented.
- No secrets or sensitive personal data in logs.
- Documentation and release notes updated.

## 11. Suggested first sprint

1. Confirm the existing LMS technology, API capabilities, customer identifier and integration owner.
2. Agree whether the CRM is single-institution or will support multiple institutions (schema starts with organization/tenant support).
3. Confirm branch hierarchy, user roles, data visibility and approval separation.
4. Review and refine the Prisma schema with both developers.
5. Implement authentication, organization/branch context and permission middleware before customer-facing endpoints.
6. Build lead and customer foundations with audit events and automated tests.
7. Build a staging environment and test backup/restore before loading any real data.

---

**Project rule:** Real customer data must not be used in development, screenshots, test fixtures or AI coding tools. Use synthetic records until the institution has approved a secure, documented test-data process.




Add-ons
1. Vehicle Finance
2. SMEs
3. 

### Services
1. Payroll Backed Loans
    Requirements 
    1. 3 months latest payslips
    2. 3 months Bank Statement 
    3. National Registeration ID
    4. Work ID, where applicable
    5. A signed loan pre-approval form 

2. SME Financing 
    Requirements 
    1. PACRA registeration 
    2. ZRA tax clearance
    3. Active Bank Account
    4. Collateral (For Non-MOU Clients)

3. Gulani Loans 
    Requirements 
    1. 3 latest payslips
    2. NRC 
    3. Work ID, Where applicable 
    4. 3 latest Bank statements 
    5. Letter from Employer 
    6. Valid Quotation

4. Term Deposits 
    Requirement 
    1. Completed KYC Form (Individual or Corporate)
    2. Uploaded KYC Form 

5. Salary Advances
    Requirement 
    1. 3 latest Payslips
    2. Letter From Employer
    3. 3 latest Bank Statements 

6. Zipake
    Requirement 
    1. Active Airtel Money Account 
    2. Valid NRC
    3. Minimum Deposit Amount 

7. Vehicle Assets Financing
    Requirements 
    1. Valid National ID
    2. Proof of income for employed applicants 
    3. Business registeration documents for SMEs
    4. Recent bank statements/finance records 
    5. Vehicle documentation, including ownership aand valuation requirements where applicable 
    6. Customer's minimum required contribution 
    7. Additional security or documentation were determined by the institution's credit assessment.
    

Items needed chatbot and app 
A lead can start from whatsaapp, whatsapp should be able to do the kyc for NRC and the rest when a lead is created via whatspp credit analytics get a notification etc

A customers app for people to apply for and track loans 
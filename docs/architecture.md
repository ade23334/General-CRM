# Architecture

How the CRM is put together, where each module's responsibilities stop, how work flows between modules and
external systems, and where data is stored. Written for developers joining the project. The detailed data
model is in [data-dictionary.md](data-dictionary.md) and the API in [api-contracts.md](api-contracts.md).

Status markers: **Built** (in `main` or the working tree), **Foundation** (schema, permissions and contracts
exist; API and screens still to build), **Planned**.

---

## 1. System overview

```text
 Browser (React SPA, apps/web)                                     External systems
 ─────────────────────────────                                     ────────────────
   │  HTTPS, session cookie (SameSite=Strict)                      LMS ──signed webhook──┐
   ▼                                                               SMS / WhatsApp ◄──────┤ provider callbacks
 Express app (apps/api)                                            Object storage (S3)   │
   ├─ /api/trpc/*        tRPC procedures (all business APIs)       ClamAV (virus scan)   │
   ├─ /api/branding/*    public brand images                                             │
   ├─ /api/documents     multipart upload            (Foundation)                        │
   ├─ /integrations/lms/webhook        ◄──────────────────────────────────────────────────┘
   ├─ /integrations/omnichannel/*      provider callbacks
   └─ background loop: dispatcher (messages, bulk sends, document scans)
   │
   ▼  Prisma
 PostgreSQL on Neon — schemas "core" (organization, users, settings) and "crm" (customer data)
```

- **Monorepo** (npm workspaces): `apps/api` (Node + Express + tRPC v11), `apps/web` (React 19 + Vite +
  TanStack Query + Tailwind 4), `packages/contracts` (Zod schemas and constants shared by both),
  `prisma/` (schema, migrations, seed).
- **One API, two kinds of route.** Business operations are tRPC procedures under `/api/trpc`; their input is
  validated with the Zod schemas in `packages/contracts` and their output types flow to the web app through
  `AppRouter`. Plain HTTP routes exist only where tRPC's JSON transport doesn't fit: signed webhooks, provider
  callbacks, public brand images and (Foundation) file uploads.
- **Business rules live on the server.** The web app hides buttons a user can't use, but every procedure
  re-checks permission, branch access and state.

## 2. Request handling, identity and access

1. `helmet`, CORS limited to `APP_URL`, `express.json` (1 MB; 4 MB for brand-image upload only).
2. `requireSameOrigin` on `/api`: non-GET requests must come from the web app's origin (CSRF defence in
   depth alongside `SameSite=Strict` cookies).
3. `createContext` resolves the session cookie to a `SessionUser`: id, organization, role
   (`employeeTypeCode`), primary branch, `branchIds` the user may access, and effective `permissions`
   (role + groups + grants − denials; deny wins — `apps/api/src/modules/auth/permissions.ts`).
4. Procedures are built from `publicProcedure`, `protectedProcedure` (signed in) or
   `permissionProcedure("<code>")` (signed in + permission). Permission codes are listed in
   `packages/contracts/src/permissions.ts`.
5. **Organization scope**: every query filters by `organizationId`.
6. **Branch scope**: users without `data.all_branches` only see records in `branchIds`
   (`branchScope()` in `apps/api/src/lib/scope.ts`). Modules add narrow exceptions, listed per module below.
   A record outside scope is reported as *not found*, so its existence isn't revealed.
7. **Audit**: every change writes an `AuditEvent` (actor, action, entity, before/after, request id, IP) in
   the same transaction as the change. The table is append-only (enforced by a database trigger).

## 3. Modules and their boundaries

| # | Module | Route | Status | Owns (writes) | Reads from |
|---|---|---|---|---|---|
| 1 | Dashboard | `/` | Built | — | Leads, opportunities, tasks, campaigns, support |
| 2 | Leads | `/leads` | Built | Lead, LeadNote, LeadAssignment | Services, lookups |
| 3 | Customers | `/customers` | Built | Customer, contacts, addresses, identifiers, tags | LMS snapshots |
| 4 | Opportunities | `/opportunities` | Built | Opportunity | Leads, customers |
| 5 | Tasks & activities | `/tasks` | Built | Task, Activity | Leads, customers, opportunities |
| 6 | Omnichannel | `/omnichannel` | Built | Conversation, CommunicationMessage, templates, consents, broadcasts | Customers, leads |
| 7 | Campaigns | `/campaigns` | Built | Campaign, CampaignRecipient | Leads, opportunities, messages |
| 8 | **Support** | `/support` | **Built** | SupportTicket, TicketComment | Customers, conversations, messages |
| 9 | **Documents** | `/documents` | **Foundation** | CustomerDocument + files in object storage | Customers, leads, tickets |
| 10 | LMS integration | `/integrations` | Built | LmsCustomerLink, LmsLoanSnapshot, IntegrationEvent | — |
| 11 | Branches | `/branches` | Built | Branch, Department | — |
| 12 | **Reports** | `/reports` | **Built** | nothing (read-only) | Every module above |
| 13 | Users & roles | `/users` | Built | User, roles, permissions | — |
| 14 | Workflows | — | Planned | WorkflowDefinition, WorkflowExecution | — |
| 15 | Notifications | header bell | Planned | Notification | — |
| 16 | Settings | `/settings` | Built | SystemSetting, LookupValue, Service, LeadSource, Tag | — |
| 17 | Audit log | `/audit` | Built | AuditEvent (append-only) | — |

**Rules between modules**

- A module writes only its own tables. Cross-module effects go through the owning module's service
  functions (for example Support queues an SMS through `queueMessage()` in Omnichannel, never by inserting
  `CommunicationMessage` rows itself).
- Reports never write. Each report re-applies the owning module's visibility rules rather than inventing
  its own.
- The LMS owns loans. The CRM stores read-only loan snapshots and never calculates or changes balances.

### 3.1 Reports (Built)

- Code: `apps/api/src/modules/reports/` (one service function per report), `apps/web/src/features/reports/`.
- Seven reports: Summary, Leads & conversion, Sales pipeline, Loan portfolio, Customers & activity, Staff
  performance, Customer service, Messaging & campaigns. All take a period (`from`, exclusive `to`, at most
  731 days) and an optional branch.
- **Access**: `reports.read` **and** the permission for the data in each report (e.g. `leads.read` for the
  leads report, `customers.read` for the loan portfolio, `support.read` for customer service). Sections a
  user can't see are returned as `null` and hidden.
- **Scope**: the same rules as the source module — leads/opportunities/customers by branch, activities by
  branch or creator/assignee, messages through their conversation's or bulk send's branch, campaigns through
  `campaignScope`, tickets through `ticketScope`, loans through the borrower's branch.
- **Money**: totals are in the organization's currency; records in another currency are counted but left
  out of sums (reported as `otherCurrency`).
- **Loan portfolio** is today's position from `LmsLoanSnapshot` (the period filter doesn't apply) and always
  reports when the data was last received; snapshots older than 24 h are flagged as possibly out of date.
- **Exports**: CSV and print/PDF are produced in the browser from the same response. No report data is
  stored or emailed.
- **Performance**: aggregation uses `groupBy`/`count` in the database; the activity trend is bucketed in SQL
  (`date_trunc` in the organization's timezone). The customer-service report loads at most 50,000 ticket
  rows for the period.

### 3.2 Support (Built)

- Code: `apps/api/src/modules/support/` (`support.service.ts` rules, `support.router.ts` procedures),
  `apps/web/src/features/support/`, Settings → Support, the "Create ticket" button in the Omnichannel inbox.
- **Lifecycle**:
  `OPEN → ASSIGNED → IN_PROGRESS ⇄ WAITING_FOR_CUSTOMER → (ESCALATED) → RESOLVED → CLOSED`, with
  `REOPENED` from Resolved or Closed. Assigning moves `OPEN → ASSIGNED`; unassigning moves it back.
  Resolving requires a summary; reopening requires a reason and sets a fresh deadline.
- **Deadlines (SLA)**: `dueAt = logged-at + hours[priority]` (calendar hours, from Settings; defaults
  Critical 4, High 24, Normal 72, Low 120). Changing priority recalculates from the logging time; staff may
  set a specific date. Overdue = open status and `dueAt < now`.
- **First response** is the first note, status change or escalation.
- **Access**: `support.read` to view, `support.manage` to log and work tickets, `settings.manage` for
  deadlines. **Scope**: the ticket's branch (the customer's branch, else the one chosen, else the logger's),
  plus tickets the user logged or is assigned — so a ticket escalated to another branch's manager is
  visible to them.
- **Approval rules**: none; escalation hands the ticket to a named person with a recorded reason.
- **Customer SMS**: when a ticket is logged (reference and deadline) and when it is resolved, through the
  Omnichannel queue. Skipped when there is no customer, no valid phone, or the number opted out; the outcome
  is recorded as `ticket.customer_notified` / `ticket.customer_not_notified`.
- **Retention (first release)**: tickets and notes are kept; there is no deletion. Ticket history is read
  from the audit log.

### 3.3 Documents (Foundation)

First-release requirements, agreed 1 Dec 2026:

| Topic | Decision |
|---|---|
| What can be stored | PDF, JPEG, PNG; at most 10 MB; type checked from the file's first bytes |
| Linked to | exactly one customer, lead or support ticket |
| Document types | editable list `DOCUMENT_TYPE` (Settings → Dropdown lists); defaults include NRC, passport, payslip, bank statement, PACRA certificate |
| Storage | private S3-compatible bucket; provider chosen before go-live; local folder in development |
| Virus scanning | ClamAV; a file can't be downloaded or verified until its scan is CLEAN; infected files are deleted from storage and the row kept as a record |
| Download | only through a signed link valid for 60 seconds, issued after permission and scope checks; every download is audited |
| Verification | maker-checker: needs `documents.verify` and the verifier must not be the uploader |
| Versions | uploading a replacement archives the previous version and links the two (`replacesId`) |
| Expiry | `expiresAt` is the document's own expiry (e.g. passport); a daily task marks it `EXPIRED`; "expiring within 30 days" is a list view |
| Retention | 10 years after the customer relationship ends (setting `documents.retention_years`); then listed as due for review; files are destroyed only by a person with `documents.dispose`, with a reason, and the metadata row is kept |
| Roles | upload/replace/archive: `documents.manage`; view/download: `documents.read`; verify/reject: `documents.verify` (branch managers, credit analysts); dispose: `documents.dispose` (head office administrators) |
| Scope | the branch of the linked record (stored on the document as `branchId`), plus documents the user uploaded |

### 3.4 Roles for these modules (default grants, editable in Users & roles)

| Role | Reports | Support | Documents |
|---|---|---|---|
| Head office administrator | all reports | read, manage, deadlines | read, manage, verify, dispose |
| Branch manager | all reports for their branch | read, manage | read, manage, verify |
| Loan officer | — | — | read, manage |
| Credit analyst | summary, leads, pipeline, loan portfolio, customers, staff, campaigns (no messaging figures) | — | read, verify |
| Customer service officer | — | read, manage | — |

New permission codes reach an existing database when the seed runs (`npm run db:seed`), which grants each
new code to the roles that list it.

## 4. Event flows

### 4.1 Support ticket from the inbox

1. A staff member presses **Create ticket** on a conversation → `support.create` with `conversationId`.
2. The server loads the conversation within the user's inbox scope, takes its customer and branch, sets the
   source to the channel (SMS/WhatsApp) and appends the latest inbound message to the description.
3. The ticket row and `ticket.created` audit event are written in one transaction, with `dueAt` from the SLA.
4. After the commit, `notifyCustomer()` queues an SMS through `queueMessage()`; the dispatcher sends it.
   The outcome is audited. A failed or skipped SMS never fails the ticket.

### 4.2 Document upload → scan → verify (to build)

1. `POST /api/documents` (multipart: `file`, `meta`). Session, same-origin and `documents.manage` are
   checked; the linked record must be in scope.
2. The server reads the file into memory (≤ 10 MB), checks its signature against PDF/JPEG/PNG, computes
   SHA-256 and writes it to storage under `org/<organizationId>/documents/<documentId>` (never the original
   filename). The row is created with `scanStatus = PENDING`, `status = PENDING_VERIFICATION`, `branchId`
   copied from the linked record; audit `document.uploaded`.
3. A dispatcher task picks up `PENDING` scans, streams the object to ClamAV (`INSTREAM`), and records
   `CLEAN`, `INFECTED` (object deleted, audit severity `CRITICAL`) or `FAILED` (retried with backoff, then
   left for an administrator).
4. A different user with `documents.verify` verifies or rejects. Rejection records the reason and either
   `REJECTED` or `REQUIRES_RESUBMISSION`.
5. Downloads: `documents.downloadUrl` returns a 60-second signed URL (S3 presigned GET, or an HMAC-signed
   local URL in development) and audits `document.downloaded`.
6. Daily task: documents past `expiresAt` → `EXPIRED`. When a customer's status becomes `INACTIVE` or
   `ARCHIVED`, their documents get `retainUntil = today + retention years`; when that date passes they
   appear in the *Retention due* view.

### 4.3 Background work

- **Dispatcher** (`apps/api/src/modules/omnichannel/dispatcher.ts`): one loop per API instance, started in
  `server.ts` (disable with `OMNI_DISPATCHER=off`). It sends queued messages; rows are claimed with
  `FOR UPDATE SKIP LOCKED` and a lease, so several instances are safe. Other modules add periodic work with
  `registerDispatcherTask()` (bulk sends today; document scans and the daily document task to come).
- **LMS webhook** (`/integrations/lms/webhook`): HMAC-SHA256 signed (`LMS_WEBHOOK_SECRET`, 5-minute clock
  window), stored as an `IntegrationEvent`, processed idempotently, retried when the customer isn't linked
  yet. Older data never overwrites newer (`sourceUpdatedAt`).

## 5. Storage

### 5.1 Database

PostgreSQL (Neon), accessed only through Prisma. Two schemas: `core` (organization, branches, users, roles,
settings, lookups) and `crm` (customer data, activity, communications, support, documents, integration).
Money is `Decimal(19,4)` and leaves the API as a string. Business records use `onDelete: Restrict`; records
are archived or soft-deleted, not cascaded away.

Settings stored as `SystemSetting` rows (key → JSON value, one per organization):

| Key | Owner | Value |
|---|---|---|
| `organization.branding` | Settings | brand name, initials, tagline, logo/hero URLs, colours |
| `organization.branding.image.logo` / `.hero` | Settings | uploaded brand image (the one exception to "no files in PostgreSQL") |
| `pipeline.stages` | Settings | ordered stage names |
| `lead.journey.checklists`, `lead.journey.retired_checklist_ids` | Settings | journey checklists |
| `omnichannel.bulk_approval_threshold` | Omnichannel | recipients above which bulk sends need approval |
| `support.sla_hours` | Support | `{ CRITICAL, HIGH, NORMAL, LOW }` hours |
| `documents.retention_years` | Documents | integer, default 10 (Foundation) |

Admin-editable lists are `LookupValue` rows by `listKey`: `LOSS_REASON`, `DISQUALIFY_REASON`,
`CONTACT_RELATIONSHIP`, `ADDRESS_TYPE`, `LOAN_PURPOSE`, `TICKET_CATEGORY`, `DOCUMENT_TYPE`. Records store
the chosen label, so renaming or retiring a value doesn't change history.

### 5.2 Object storage (Documents)

- One private bucket per environment; no public access, server-side encryption on.
- Key format `org/<organizationId>/documents/<documentId>`; the original filename is metadata only.
- Accessed through a small `StorageDriver` interface (`put`, `get` stream, `delete`, `signedGetUrl`) with
  two drivers: `s3` (AWS S3, Cloudflare R2 or MinIO via endpoint) and `local` (development only, refused in
  production like the SMS sandbox).

## 6. Integrations and configuration

| Integration | Direction | Configuration | Development |
|---|---|---|---|
| LMS | in (webhook) | `LMS_WEBHOOK_SECRET`, `LMS_ORGANIZATION_CODE` | signed test payload script |
| SMS (Africa's Talking) | out + delivery callbacks | `COMMS_SMS_PROVIDER`, `AT_*`, `OMNI_WEBHOOK_TOKEN` | `sandbox` simulates send and delivery |
| WhatsApp (Meta Cloud API) | out + callbacks | `COMMS_WHATSAPP_PROVIDER`, `WHATSAPP_*` | `sandbox` |
| Object storage | out | `STORAGE_DRIVER` (`local`/`s3`), `STORAGE_LOCAL_DIR`, `S3_BUCKET`, `S3_REGION`, `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` (Foundation) | `local` folder, git-ignored |
| Virus scanning (ClamAV) | out | `DOCUMENT_SCANNER` (`sandbox`/`clamav`), `CLAMAV_HOST`, `CLAMAV_PORT` (default 3310) (Foundation) | `sandbox` treats the EICAR test string as infected, everything else clean |

Sandbox providers are refused when `NODE_ENV=production`.

## 7. Open items

- **Storage provider** for production documents is not chosen yet (decide before go-live).
- **Database ahead of the code**: the shared development database has three migrations
  (`20261102090000_credit_checks`, `20261116090000_forecasts`, `20261116120000_marketing`) that are not in
  this repository. Merge them before applying `20261201090000_documents_foundation`; never run
  `prisma migrate dev` against the shared database while they differ (it offers to reset it).
- Notifications (in-app reminders for expiring documents and overdue tickets) wait for the Notifications
  module.
- Support deadlines use calendar hours; business-hours deadlines would need working hours and holidays in
  Settings.

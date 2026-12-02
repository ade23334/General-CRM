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
   ├─ /api/documents     multipart upload            (Built)                             │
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
  callbacks, public brand images and document file uploads.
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
| 9 | **Documents** | `/documents` | **Built** | CustomerDocument + files in object storage | Customers, leads, tickets |
| 10 | LMS integration | `/integrations` | Built | LmsCustomerLink, LmsLoanSnapshot, IntegrationEvent | — |
| 11 | Branches | `/branches` | Built | Branch, Department | — |
| 12 | **Reports** | `/reports` | **Built** | nothing (read-only) | Every module above |
| 13 | Users & roles | `/users` | Built | User, roles, permissions | — |
| 14 | Workflows (Automation) | `/workflows` | **Built** | WorkflowDefinition (versions), WorkflowExecution, WorkflowStep(+Attempt), BusinessEvent | Leads, Support, Customers, Documents publish events; actions use Tasks, Notifications, Omnichannel |
| 15 | Notifications | header bell, `/notifications` | **Built** | Notification, NotificationPreference, NotificationDelivery(+Attempt) | Tasks, Leads, Support, Documents call `notify()` |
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

### 3.3 Documents (Built)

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

### 4.2 Document upload → scan → verify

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
  `registerDispatcherTask()` (bulk sends; workflow events and runs (§4.5); notification scans and SMS deliveries (§4.4); document scans; the hourly document housekeeping that marks expired documents and starts retention for ended relationships).
- **LMS webhook** (`/integrations/lms/webhook`): HMAC-SHA256 signed (`LMS_WEBHOOK_SECRET`, 5-minute clock
  window), stored as an `IntegrationEvent`, processed idempotently, retried when the customer isn't linked
  yet. Older data never overwrites newer (`sourceUpdatedAt`).

### 4.4 Notifications

Built 1 Dec 2026. Code: `apps/api/src/modules/notifications/`, contracts `packages/contracts/src/notifications.ts`.

1. **Event.** A module calls `notify(tx, { type, userIds, title, body, actionUrl, entity, eventKey, actorUserId })`
   with the **transaction client of the business change**, so the notification commits with the change or
   not at all. `eventKey` is the id of the audit event the change wrote (scheduled events use
   `<recordId>:<trigger date>`).
2. **Recipients.** Blanks, duplicates and the actor are dropped; inactive users are skipped. Each user's
   preference for the type (or the type's default) decides in-app and SMS.
3. **Idempotency.** `Notification.dedupeKey = "<type>:<eventKey>"` is unique per user and inserted with
   `ON CONFLICT DO NOTHING` (doesn't abort the caller's transaction); `NotificationDelivery` is unique per
   (notification, channel). A repeated event creates nothing.
4. **Delivery.** SMS copies are `NotificationDelivery` rows (`PENDING`). The dispatcher task `notifications`
   claims due rows with `FOR UPDATE SKIP LOCKED` and a 2-minute lease (`SENDING`), re-checks the user is
   active, SMS is still wanted, the profile has a valid number and that number hasn't opted out (`ChannelConsent`),
   then sends through the existing SMS provider (`omnichannel/providers.ts`). Each try is a
   `NotificationDeliveryAttempt` row.
5. **Retries.** Transient errors retry after 1, 2, 4, 8 minutes; the 5th failure, or any permanent provider
   error, sets `FAILED` and writes audit `notification.delivery_failed` (WARNING). A worker that dies
   mid-send loses its lease and the row is taken over. Delivery is at-least-once: a crash after the
   provider accepted the SMS but before the row was updated can send it twice.
6. **Visibility.** Users see the SMS state on each notification; holders of `notifications.manage` see all
   deliveries by status (Notifications → Delivery status) and can retry a failed or skipped one once
   (audited `notification.delivery_retried`).
7. **Scheduled events** (every minute): task reminders that came due in the last 24 h, open tickets past
   their deadline in the last 7 days, and live documents expiring within 30 days.

SMS text is `"<Brand> CRM: <title>. <link>"`. Titles never contain customer names or identity numbers;
details (the body) are shown only in the CRM.

### 4.5 Workflows and automation

Built 1 Dec 2026. Code: `apps/api/src/modules/workflows/` (`events.ts`, `engine.ts`, `workflows.router.ts`,
`worker.ts`); contracts `packages/contracts/src/workflows.ts`; screens `/workflows` (menu: Administration → Automation).

**Trace: trigger → outcome.**

1. **Event (outbox).** A module calls a publisher (`publishLeadEvent`, `publishTicketEvent`,
   `publishCustomerStatusEvent`, `publishDocumentRejectedEvent`, all over `publishEvent`) with the
   **transaction client of the change** and the change's audit event id as `eventKey`. One `BusinessEvent`
   row is written with the same commit; `(organizationId, dedupeKey)` is unique, so a repeat is ignored.
   Published today: `lead.created`, `lead.assigned`, `ticket.created`, `ticket.escalated`,
   `customer.status_changed`, `document.rejected`. The payload holds names and flags for conditions, plus
   ids for actions — never phone or identity numbers.
2. **Runs.** The dispatcher task `workflows` claims PENDING events (`FOR UPDATE SKIP LOCKED`, 1-minute lease)
   and, in one transaction, creates a `WorkflowExecution` (+ one `WorkflowStep` per action) for every
   **ACTIVE** version with that trigger, then marks the event PROCESSED. `(workflowId, eventId)` is unique,
   so re-processing adds nothing. An event that keeps failing (5 tries) is FAILED and shown on the Runs page.
3. **Conditions** are evaluated once against the event payload (all must match) and stored on the run
   (`output.conditions`, each with the actual value). No match → run SKIPPED, no action taken.
4. **Steps** run in order. Each step's effect and its `SUCCEEDED`/`SKIPPED` mark are written in **one
   transaction** (a SAVEPOINT when already inside one), so a crash or retry can never repeat a finished step
   and a half-done step leaves nothing behind. Anything a step creates elsewhere (notifications) uses
   `<runId>:<position>` as its idempotency key. Each try is a `WorkflowStepAttempt` row.
5. **Retries.** A transient error puts the run back to PENDING after 1, 2, 4 min; on the 3rd failure
   (`WORKFLOW_MAX_ATTEMPTS`), or at once for a `PermanentActionError` (record gone, chosen user inactive,
   wrong action for the record), the run is FAILED, audited `workflow.run_failed` (WARNING) and the
   submitter notified (`workflow.run_failed`). A worker that dies mid-run loses its 2-minute lease and the
   run is resumed from its first unfinished step. Someone with `workflows.manage` can **Retry now** a FAILED
   or CANCELLED run of an active workflow: one immediate pass from the first unfinished step (audited
   `workflow.run_retried`).
6. **Actions** (`ACTION_HANDLERS`): notify staff (`workflow.alert` notification), create a task, assign the
   lead/ticket to a person, text the customer (through the existing SMS queue; opted-out numbers and missing
   numbers are SKIPPED with the reason). Each effect is audited `workflow.<effect>` with the workflow, version
   and run in its metadata. Actions don't publish events, so workflows can't trigger each other in loops.

**Lifecycle and maker-checker.** A workflow is a family of version rows (`familyId`, `version`):
`DRAFT → PENDING_APPROVAL → ACTIVE ⇄ PAUSED → ARCHIVED`. Only drafts can be edited; editing a live workflow
means **Edit as new version** (v+1 draft) while the live version keeps running. Submitting needs
`workflows.manage` and at least one other person who can approve (they are notified). Approving or
rejecting needs `workflows.approve` **and** that the checker is not the creator, an editor (`editorIds`) or
the submitter of that version — enforced on the server, regardless of permissions. Approval activates the
version and archives the previous live one in the same transaction. Pausing (with a reason) is immediate
and needs no approval — stopping automation should never wait; runs already queued are CANCELLED. Resume
restarts the same approved content. Every change and decision is an audit event on the version and shown
as its history.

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
| `documents.retention_years` | Documents | integer, default 10 |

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
| Object storage | out | `STORAGE_DRIVER` (`local`/`s3`), `STORAGE_LOCAL_DIR`, `S3_BUCKET`, `S3_REGION`, `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | `local` folder, git-ignored |
| Virus scanning (ClamAV) | out | `DOCUMENT_SCANNER` (`sandbox`/`clamav`), `CLAMAV_HOST`, `CLAMAV_PORT` (default 3310) | `sandbox` treats the EICAR test string as infected, everything else clean |

Sandbox providers are refused when `NODE_ENV=production`.

## 7. Open items

- **Two-factor sign-in (MFA) is not implemented** (checked 2 Dec 2026). `User.mfaEnabled` exists and is
  shown on the user page, but nothing enrols a second factor or asks for one at login. README §8.1 makes
  MFA for privileged roles a release blocker. **Deferred by decision on 2 Dec 2026**: revisit before go-live
  (or record an accepted risk with the business owner).
- **Audit log is append-only, but the app could switch that off.** Triggers `audit_event_no_update_delete`
  and `audit_event_no_truncate` (migration `20261030120000_audit_append_only`) are active and reject
  changes (verified 2 Dec 2026). However the app connects as `neondb_owner`, the owner of the tables, and
  an owner can disable triggers. Production needs separate credentials (README §8.8):
  [`prisma/sql/production-roles.sql`](../prisma/sql/production-roles.sql) creates `crm_migrator` (owns
  everything; used only for `prisma migrate deploy`, seed and admin scripts) and `crm_app` (the API: rows
  only, no DDL, SELECT/INSERT only on `core."AuditEvent"`), with default privileges so future migrations
  keep working. CI applies it to its database, checks `crm_app` is refused audit edits, trigger changes and
  DDL, and runs the whole test suite as `crm_app`. Still to do per environment: run it, then set
  `DIRECT_URL` (used by `prisma migrate deploy`) to `crm_migrator` and `DATABASE_URL` (used by the API)
  to `crm_app`.
- **CI** (`.github/workflows/ci.yml`): on each push/PR, builds an empty Postgres from the migrations,
  fails if it differs from `schema.prisma`, seeds, type-checks, runs the tests and builds. It uses only
  throwaway test secrets. Making it a required check on `main` is a GitHub branch-protection setting.
- **Storage provider** for production documents is not chosen yet (decide before go-live). The `s3` driver
  (AWS Signature V4, no SDK) is written but has not been run against a real bucket; test it once the
  provider is chosen. Likewise the `clamav` scanner needs a ClamAV daemon to test against.
- **Database ahead of the code**: the shared development database has three migrations
  (`20261102090000_credit_checks`, `20261116090000_forecasts`, `20261116120000_marketing`) that are not in
  this repository. `20261201090000_documents_foundation` was applied with `prisma migrate deploy` on
  1 Dec 2026 (additive only). Never run `prisma migrate dev` against the shared database while the
  histories differ (it offers to reset it).
- **Credit-check documents**: the one existing document row (from the credit-check work, not in this
  repository) uses a different storage key format (`orgs/<org>/docs/…`), so the Documents scanner can't
  read it and marks its scan FAILED. When the credit-check code is merged, it should store files through
  `modules/documents/storage.ts`.
- **Email notifications** are listed in preferences as "not available yet": there is no email provider.
  Adding one means a new channel in the delivery worker; the preference and delivery tables already
  accept `EMAIL`.
- **Staff mobile numbers** (built 2 Dec 2026): users add or change their own number under Notifications →
  Preferences (also in the account menu). Because the number receives password-reset links, a change
  needs the current password (5 tries / 15 min) and a 6-digit code sent to the NEW number (10 minutes,
  5 wrong codes cancel it, one code a minute and 5 an hour); the OLD number gets an SMS saying it
  changed; every step is audited with masked numbers. Codes go straight to the SMS provider (never into
  the inbox) and only their HMAC is stored (`core."PhoneVerification"`). `User.phoneVerifiedAt` marks a
  confirmed number; an administrator changing it in Users & roles clears it. The rate limits are in
  memory per API instance, like the login limits.
- **Dependencies**: `npm audit` is clean (2 Dec 2026). The only findings were in the Prisma CLI's config
  loader (`effect`, `deepmerge-ts`); they are pinned to patched versions with `overrides` in the root
  `package.json` instead of the major Prisma 7 upgrade. Remove the overrides when upgrading Prisma.
- **First load**: modules are lazy-loaded (`App.tsx`), so the first download is ~160 KB gzipped
  instead of ~310 KB; each module downloads when first opened.
- More notification types (campaign/bulk-send approvals, LMS arrears alerts, verification requests to
  checkers) can be added by defining the type in `NOTIFICATION_TYPES` and calling `notify()`.
- Support deadlines use calendar hours; business-hours deadlines would need working hours and holidays in
  Settings.

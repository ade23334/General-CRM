# API contracts

Request and response contracts for the **Reports**, **Support**, **Documents**, **Notifications** and **Workflows** modules. Input schemas are
the Zod schemas in `packages/contracts/src` (named below); TypeScript output types come from `AppRouter`
(`inferRouterOutputs<AppRouter>`). Behaviour behind the fields is in [data-dictionary.md](data-dictionary.md).

---

## 1. Conventions

### Transport

- tRPC v11 over HTTP at `/api/trpc/<router>.<procedure>`, serialized with **superjson** (dates stay dates).
  - Query: `GET /api/trpc/reports.leads?input=<url-encoded {"json": …, "meta": …}>`
  - Mutation: `POST /api/trpc/support.create` with body `{"json": { … }}`
  - The web client batches calls (`?batch=1`); the shapes are the same.
- Auth: the session cookie set by `auth.login` — `__Host-mfcrm_session` over HTTPS, `mfcrm_session` in
  local development (HttpOnly, SameSite=Strict). Non-GET requests from
  another origin are refused (403 `FORBIDDEN_ORIGIN`).
- Money is a decimal **string** (`"40000.00"`). Percentages are numbers with one decimal (`18.2`) or `null`
  when there's nothing to divide by. Dates are ISO timestamps; `@db.Date` fields are midnight UTC of that day.

### Errors

```json
{ "error": { "json": { "message": "…", "code": -32600,
  "data": { "code": "BAD_REQUEST", "httpStatus": 400, "correlationId": "…", "zodError": { "fieldErrors": { "note": ["…"] }, "formErrors": [] } } } } }
```

| `data.code` | HTTP | When |
|---|---|---|
| `UNAUTHORIZED` | 401 | not signed in |
| `FORBIDDEN` | 403 | missing permission, or a branch the user can't access |
| `NOT_FOUND` | 404 | record doesn't exist **or is outside the user's scope** |
| `BAD_REQUEST` | 400 | input fails its schema (`zodError` filled) or a business rule (message explains) |
| `CONFLICT` | 409 | unique-value clash |
| `INTERNAL_SERVER_ERROR` | 500 | unexpected; logged with `correlationId` |

### Shared input pieces

- `listQuerySchema`: `page` (≥1, default 1), `pageSize` (1–100, default 25), `search` (≤100 chars).
- Paged responses: `{ items: T[], total: number, page: number, pageSize: number }`.

---

## 2. Reports — router `reports` (Built)

Every procedure is a **query**, needs `reports.read`, and takes `reportInputSchema`:

| Field | Type | Rules |
|---|---|---|
| `from` | date | start, inclusive |
| `to` | date | end, **exclusive**; must be after `from`; period ≤ 731 days |
| `branchId` | uuid? | limit to one branch; `FORBIDDEN` if not one of the user's branches |

Every response starts with `meta`:

```ts
meta: { organizationName: string; currency: string; timezone: string; from: Date; to: Date;
        previousFrom: Date;            // start of the equally long previous period
        branchName: string;            // branch name, "All branches" or "Your branches"
        generatedAt: Date }
```

Change values (`…Change`) are % vs the previous period, `null` when the previous period was 0 and this one
isn't.

| Procedure | Extra permission | Response (besides `meta`) |
|---|---|---|
| `summary` | — (sections need their own) | `leads {captured, capturedChange, convertedInPeriod, conversionRate}` · `sales {wonCount, wonValue, wonValueChange, openCount, openValue}` · `work {activities, tasksCompleted, tasksOverdue}` · `messages {sent, deliveryRate}` · `customers {newCustomers}` · `support {opened, openNow, overdueNow}` · `portfolio {loans, outstanding, overdue, portfolioAtRisk, lastSyncedAt, stale}` · `branches[] {id, name, leadsCaptured, leadsConverted, conversionRate, wonCount, wonValue, openValue}`. Each section is `null` without its permission (`leads.read`, `opportunities.read`, `tasks.read`, `communications.read`, `customers.read`, `support.read`). |
| `leads` | `leads.read` | `totals {captured, capturedChange, converted, conversionRate, convertedInPeriod, lost, disqualified, open}` · `funnel[] {key, label, count, share}` (5 journey steps + `CONVERTED`) · `bySource[] / byBranch[] / byService[] {id, name, leads, converted, closed, open, conversionRate}` · `reasons[] {outcome: "Lost"\|"Disqualified", reason, count}` |
| `pipeline` | `opportunities.read` | `totals {wonCount, wonValue, wonValueChange, averageWonValue, openCount, openValue, created, winRate, otherCurrency}` · `cohort[] {status, count, value}` · `stages[] {stage, count, value}` (open today) · `byBranch[] / byService[] {id, name, wonCount, wonValue, openCount, openValue}` · `lossReasons[] {reason, count}` |
| `portfolio` | `customers.read` | Today's position (period ignored). `totals {loans, activeLoans, borrowers, principal, outstanding, overdue, loansInArrears, atRiskOutstanding, portfolioAtRisk, otherCurrency}` · `freshness {lastSyncedAt, oldestSyncedAt, staleAfterHours, staleLoans, links: {SYNCED?: n, …}}` · `dueSoon {next7Days, next30Days: {loans, amount}}` · `byStatus[] {status, loans, outstanding, overdue}` · `byProduct[] / byBranch[] {name, loans, principal, outstanding, overdue, inArrears, portfolioAtRisk}` · `arrears[]` (top 25 by overdue) `{id, customerId, customerName, customerReference, branch, externalLoanId, productName, loanStatus, currency, outstanding, overdue, nextDueAt, nextDueAmount, syncedAt, stale}` |
| `customers` | `customers.read` or `tasks.read` | `customers {totals {newCustomers, newCustomersChange, individual, business, fromLeads, addedDirectly, allCustomers}, byBranch[] {id, name, individual, business, total}, byOrigin[] {origin, count}, byStatus[] {status, count}} \| null` · `activity {totals {activities, calls, visits, hours}, byType[] {type, label, count, minutes}, byBranch[] {id, name, calls, visits, other, total}, trend {unit: "day"\|"week"\|"month", points[] {start: "YYYY-MM-DD", count}}} \| null` |
| `staff` | any of `leads.read`, `opportunities.read`, `tasks.read` | `columns {leads, sales, work}` (which column groups are filled) · `rows[] {id, name, role, branch, active, leadsCaptured, leadsConverted, activities, calls, visits, tasksCompleted, tasksOverdue, wonCount, wonValue}` (unavailable columns `null`) · `totals` (same counters + `staff`, `wonValue`) |
| `support` | `support.read` | `totals {opened, resolved, openNow, overdueNow, metDeadline, avgFirstResponseHours, avgResolutionHours, complaints}` · `byCategory[] / byPriority[] / byBranch[] / byPerson[] {name, opened, resolved, openNow, overdueNow, metDeadline, avgFirstResponseHours, avgResolutionHours}` |
| `messaging` | `communications.read` or `campaigns.read` | `messages {totals {sent, delivered, failed, received, optOuts, deliveryRate}, byChannel[] {channel, sent, delivered, failed, pending, received, deliveryRate, segments, optOuts}, bulkSends[] (≤50)} \| null` · `campaigns[] {id, name, reference, channel, medium, status, startsAt, endsAt, currency, sent, delivered, leads, targetLeads, conversions, targetConversions, budget, spend, costPerLead, wonValue, roi} \| null` (approved campaigns overlapping the period; results are totals to date) |

Example — `GET /api/trpc/reports.leads?input={"json":{"from":"2026-01-01T00:00:00.000Z","to":"2026-12-01T00:00:00.000Z"},"meta":{"values":{"from":["Date"],"to":["Date"]}}}`
→ `{"result":{"data":{"json":{"meta":{…},"totals":{"captured":11,"converted":2,"conversionRate":18.2,…},…}}}}`

---

## 3. Support — router `support` (Built)

Ticket item (`TicketItem`, returned by `list`, `get`, `update`, `assign`, `escalate`, `setStatus`):

```ts
{ id, reference, subject, description, category,
  status: TicketStatus, priority: TicketPriority, source: string | null,
  dueAt: Date | null, overdue: boolean, metDeadline: boolean | null,
  firstResponseAt, resolvedAt, closedAt, createdAt, updatedAt,          // Date | null
  customer: { id, reference, name, phone } | null,
  branch: { id, name } | null,
  assignedTo: { id, name } | null,
  createdBy: { id, name } }
```

| Procedure | Type | Permission | Input | Response | Rules and errors |
|---|---|---|---|---|---|
| `options` | query | `support.read` | — | `{ categories: string[], sla: {CRITICAL, HIGH, NORMAL, LOW} }` | Creates the default categories on first call. |
| `counts` | query | `support.read` | — | `{ open, mine, unassigned, overdue, escalated }` | Within the user's ticket scope. |
| `list` | query | `support.read` | `ticketListQuerySchema`: `view` (`open` default, `mine`, `unassigned`, `overdue`, `escalated`, `closed`, `all`), `priority?`, `category?`, `branchId?`, `customerId?`, `search?`, `page`, `pageSize` | paged `TicketItem` | Search matches reference, subject, customer name/reference/phone. Open views sort by deadline then priority; `closed` by last update. |
| `get` | query | `support.read` | `{ id }` | `{ ticket: TicketItem, comments[] {id, body, isInternal, createdAt, author}, history[] {id, action, createdAt, actor, before, after, metadata} }` | `NOT_FOUND` outside scope. `history` = the ticket's audit events (≤200). |
| `create` | mutation | `support.manage` | `ticketCreateSchema`: `subject` (3–200), `description` (3–5000), `category`, `priority` (default `NORMAL`), `source` (default `WALK_IN`), `customerId?`, `branchId?`, `assignedToId?`, `conversationId?` | `{ id, reference, sms: { sent: boolean, reason?: string } }` | Category must be active. Customer must be in branch scope (`NOT_FOUND`). With `conversationId`: customer/branch/source from the conversation, latest inbound message quoted. Sets `dueAt`; status `ASSIGNED` if an assignee is given. Then texts the customer (see `sms`). |
| `update` | mutation | `support.manage` | `ticketUpdateSchema`: `id`, `subject?`, `category?`, `priority?`, `dueAt?: Date \| null` | `TicketItem` | New priority without `dueAt` recalculates the deadline from `createdAt` (open tickets only). |
| `assign` | mutation | `support.manage` | `{ id, assignedToId: uuid \| null }` | `TicketItem` | Only open tickets ("Reopen the ticket before reassigning it."). Assignee must be an active user. `OPEN ⇄ ASSIGNED` follows. |
| `setStatus` | mutation | `support.manage` | `ticketStatusSchema`: `id`, `status` (`IN_PROGRESS`, `WAITING_FOR_CUSTOMER`, `RESOLVED`, `CLOSED`, `REOPENED`), `note?` (≤2000) | `{ ticket: TicketItem, sms: {sent, reason?} \| null }` | `note` required (≥3) for `RESOLVED` and `REOPENED`. `IN_PROGRESS`/`WAITING_FOR_CUSTOMER`/`RESOLVED` only from open statuses; `REOPENED` only from `RESOLVED`/`CLOSED` (new deadline from now). `RESOLVED` texts the customer. |
| `escalate` | mutation | `support.manage` | `ticketEscalateSchema`: `id`, `assignedToId`, `reason` (3–1000) | `TicketItem` | Open tickets only. Status `ESCALATED`, new assignee, reason saved as a note, audit severity WARNING. |
| `comment` | mutation | `support.manage` | `ticketCommentSchema`: `id`, `body` (1–4000) | `{ id }` | Internal note; the first one sets `firstResponseAt`. |
| `updateSla` | mutation | `settings.manage` | `ticketSlaSchema`: `CRITICAL`, `HIGH`, `NORMAL`, `LOW` (whole hours 1–2160) | the saved hours | Applies to new tickets and to priority changes. |

Example — `POST /api/trpc/support.create` with
`{"json":{"subject":"Repayment not reflecting","description":"Paid on Friday by mobile money.","category":"Loan repayment query","priority":"HIGH","source":"PHONE","customerId":"<uuid>"}}`
→ `{"result":{"data":{"json":{"id":"<uuid>","reference":"TKT-2612-XAQGWE","sms":{"sent":true}}}}}`

---

## 4. Documents (Built)

Schemas are in `packages/contracts/src/documents.ts`. Document item (`DocumentItem`):

```ts
{ id, category, description: string | null, originalFilename, mimeType, sizeBytes: number,
  status: DocumentStatus, scanStatus: DocumentScanStatus,
  owner: { kind: "customer" | "lead" | "ticket", id, reference, name },
  branch: { id, name } | null,
  version: number, replacesId: string | null, replacedById: string | null,
  expiresAt: Date | null, expiringSoon: boolean,          // within 30 days
  retainUntil: Date | null, retentionDue: boolean, archivedAt: Date | null, disposedAt: Date | null,
  uploadedBy: { id, name }, verifiedBy: { id, name } | null, verifiedAt: Date | null, rejectionReason: string | null,
  canVerify: boolean,                                     // has documents.verify, isn't the uploader, scan is CLEAN
  createdAt: Date }
```

### 4.1 Upload — `POST /api/documents` (HTTP, multipart)

Plain HTTP because files don't fit tRPC's JSON transport. Same session cookie and same-origin rule.

- Permission `documents.manage`.
- Body `multipart/form-data`: field `file` (one file) and field `meta` (JSON matching
  `documentUploadMetaSchema`: `customerId?` / `leadId?` / `ticketId?` (exactly one unless `replacesId`),
  `category`, `description?` (≤500), `expiresAt?` (date), `replacesId?`).
- Checks, in order: signed in (401) → permission (403) → `meta` valid (400 with `fieldErrors`) → file present
  and ≤ 10 MB (413) → signature is PDF/JPEG/PNG (415) → `category` active in `DOCUMENT_TYPE` (400) → owner
  record exists and is in scope (404) → `replacesId` in scope, not already replaced, not disposed (404/409).
- Effect: stores the file, creates the row (`scanStatus PENDING`, `status PENDING_VERIFICATION`,
  `version = previous + 1` and previous archived when replacing), audits `document.uploaded`, queues the scan.
- Response `201`: `{ "document": DocumentItem }`. Errors use `{ "error": { "code", "message", "fieldErrors"? } }`.

### 4.2 Router `documents`

| Procedure | Type | Permission | Input | Response | Rules and errors |
|---|---|---|---|---|---|
| `options` | query | `documents.read` | — | `{ types: string[], maxBytes, mimeTypes, retentionYears }` | Creates default types on first call. |
| `counts` | query | `documents.read` | — | `{ pending, attention, expiring, retentionDue }` | Within the user's scope; drives the view-tab badges. |
| `list` | query | `documents.read` | `documentListQuerySchema`: `view` (`all`, `pending`, `verified`, `attention`, `expiring`, `retention_due`, `archived`), owner ids, `branchId?`, `category?`, `status?`, `search?`, paging | paged `DocumentItem` | `attention` = rejected, resubmission needed, scan failed or infected. Archived and disposed excluded except in `archived`. |
| `get` | query | `documents.read` | `{ id }` | `{ document: DocumentItem, versions: DocumentItem[]` (newest first, whole chain) `, scanDetail: string \| null` (only for `INFECTED`/`FAILED`) `, history[] {id, action, createdAt, severity, actor, before, after, metadata} }` | `NOT_FOUND` outside scope. |
| `downloadUrl` | mutation | `documents.read` | `{ id }` | `{ url: string, expiresAt: Date, filename }` | 60-second signed URL. `BAD_REQUEST` unless `scanStatus = CLEAN` and not disposed. Audits `document.downloaded`. A mutation (not a query) so every issue is deliberate and audited. |
| `update` | mutation | `documents.manage` | `documentUpdateSchema`: `id`, `category?`, `description?`, `expiresAt?` | `DocumentItem` | Not on archived/disposed documents. Changing category or expiry of a verified document sends it back to `PENDING_VERIFICATION`. |
| `verify` | mutation | `documents.verify` | `{ id }` | `DocumentItem` | `BAD_REQUEST` if the caller uploaded it ("Someone else must verify your upload"), scan isn't `CLEAN`, or status isn't `PENDING_VERIFICATION`. |
| `reject` | mutation | `documents.verify` | `documentRejectSchema`: `id`, `reason` (3–1000), `requestResubmission` (default true) | `DocumentItem` | Same maker-checker rule. Status `REQUIRES_RESUBMISSION` or `REJECTED`. |
| `archive` | mutation | `documents.manage` | `documentArchiveSchema`: `id`, `reason` | `DocumentItem` | File kept until retention review. |
| `dispose` | mutation | `documents.dispose` | `documentDisposeSchema`: `id`, `reason` | `DocumentItem` | Only when `retainUntil` has passed (`BAD_REQUEST` otherwise). Deletes the stored file, sets `disposedAt`/`disposedById`, keeps the row; audit severity WARNING. |
| `rescan` | mutation | `documents.manage` | `{ id }` | `DocumentItem` | Only when `scanStatus = FAILED`; scans immediately. (Failed scans are also retried every 30 minutes during the first day.) |
| `updateRetention` | mutation | `settings.manage` | `documentRetentionSchema`: `retentionYears` (1–50) | `{ retentionYears }` | Applies to retention dates set from now on. |

### 4.3 Signed download (development storage)

With `STORAGE_DRIVER=local`, `downloadUrl` returns
`/api/documents/file/<id>?exp=<unix>&sig=<hmac>`; the route checks the HMAC and expiry (no session needed
within the 60 seconds) and streams the file with `Content-Disposition: attachment`. With `s3` it returns
the provider's presigned GET URL.

---

## 5. Notifications — router `notifications` (Built)

Schemas in `packages/contracts/src/notifications.ts`. Every procedure needs a signed-in user and works on
**their own** notifications only, except the two marked `notifications.manage`.

| Procedure | Type | Permission | Input | Response | Rules |
|---|---|---|---|---|---|
| `list` | query | signed in | `notificationListQuerySchema`: `view` (`all` default, `unread`), `page`, `pageSize` | paged `{ id, type, typeLabel, group, title, body, actionUrl, readAt, createdAt, deliveries[] {channel, status, lastError, attempts, sentAt} }` + `unread` | In-app notifications only (`inApp = true`), newest first. |
| `unreadCount` | query | signed in | — | `{ unread }` | Polled by the header bell every 30 s. |
| `markRead` | mutation | signed in | `{ ids: uuid[] }` (1–100) | `{ updated }` | Other users' ids are silently ignored (`updated` counts only yours). |
| `markAllRead` | mutation | signed in | — | `{ updated }` | |
| `preferences` | query | signed in | — | `{ types[] {type, label, description, group, inAppRequired, IN_APP, SMS, defaults}, phone: string \| null` (masked) `, emailAvailable: false }` | Effective values (stored choice or default). |
| `updatePreferences` | mutation | signed in | `notificationPreferencesSchema`: `preferences[] {type, channel: IN_APP\|SMS, enabled}` | `{ updated }` | `BAD_REQUEST` when turning off in-app for an `inAppRequired` type. Only real changes are stored and audited (`notification.preferences_updated`). |
| `deliveries` | query | `notifications.manage` | `notificationDeliveryListQuerySchema`: `status` (`FAILED` default, `SKIPPED`, `PENDING`, `SENT`), paging | paged `{ id, channel, status, destination, attempts, lastError, sentAt, updatedAt, typeLabel, title, createdAt, recipient {id, name}, attemptLog[] {attemptNumber, outcome, error, finishedAt} }` + `counts {STATUS: n}` | Organization-wide. |
| `retryDelivery` | mutation | `notifications.manage` | `{ deliveryId }` | `{ outcome, status, lastError }` | Only `FAILED`/`SKIPPED`. One immediate attempt (on error it goes back to `FAILED`). `CONFLICT` if someone is already retrying. Audited. |

**For module authors** — the server-side entry point is `notify(tx, input)` in
`apps/api/src/modules/notifications/notifications.service.ts` (see [architecture.md §4.4](architecture.md)):
call it inside the business change's transaction, pass the audit event id as `eventKey` and the acting user
as `actorUserId`, and keep `title` free of customer details. It returns `{ created[], duplicates, skipped[] }`
and never sends anything itself.

**Tests**: `npm test` (Node's test runner via tsx). `apps/api/test/notifications.test.ts` runs each case in a
rolled-back transaction with a throwaway organization and a fake SMS provider: duplicate events, retries
with backoff, the attempt limit, permanent errors, lease takeover, opt-outs, missing numbers, defaults,
preferences (including at send time) and access rules.

---

## 6. Workflows — router `workflows` (Built)

Schemas in `packages/contracts/src/workflows.ts`. Write procedures return `{ id }` or `{ ok: true }`;
lifecycle errors are `BAD_REQUEST` with a message, maker-checker violations are `FORBIDDEN`, records of
another organization are `NOT_FOUND`.

| Procedure | Type | Permission | Input | Rules |
|---|---|---|---|---|
| `options` | query | `workflows.read` | — | `{ triggers, actions, operators, users[] {id, name} }` |
| `list` | query | `workflows.read` | `workflowListQuerySchema` (`search?`, `status?`, paging) | One row per workflow: `{ id, familyId, name, trigger, triggerLabel, latest {id, version, status}, live {…} \| null, runs7d {succeeded, skipped, failed}, lastRunAt }` + `pendingApproval` |
| `get` | query | `workflows.read` | `{ id }` (a version) | `{ workflow` (content, status, who/when for each lifecycle step, `rejectionReason`)`, versions[], history[]` (audit) `, allowed {edit, submit, withdraw, decide, decideBlockedReason, pause, resume, archive, newVersion} }` |
| `create` | mutation | `workflows.manage` | `workflowDefinitionSchema`: `name` (3–120), `description?`, `trigger`, `conditions[]` (≤10), `actions[]` (1–5) | Validated with `validateWorkflowDefinition` (fields exist for the trigger, operator fits the type, actions allowed for the record) and named users must be active. Creates v1 `DRAFT`. |
| `update` | mutation | `workflows.manage` | same + `id` | `DRAFT` only. Adds the caller to `editorIds`. |
| `newVersion` | mutation | `workflows.manage` | `{ id }` | Copies a live/archived version into a new `DRAFT` (v+1). One open draft/pending per workflow. |
| `submit` | mutation | `workflows.manage` | `{ id }` | `DRAFT` → `PENDING_APPROVAL`. `BAD_REQUEST` if nobody else holds `workflows.approve`. Notifies the possible approvers. |
| `withdraw` | mutation | `workflows.manage` | `{ id }` | `PENDING_APPROVAL` → `DRAFT`. |
| `approve` | mutation | `workflows.approve` | `{ id }` | `FORBIDDEN` if the caller created, edited or submitted this version. → `ACTIVE`; the previous live version → `ARCHIVED`. Notifies the submitter. |
| `reject` | mutation | `workflows.approve` | `{ id, reason }` | Same rule. → `DRAFT` with `rejectionReason`. Notifies the submitter. |
| `pause` | mutation | `workflows.manage` | `{ id, reason }` | `ACTIVE` → `PAUSED`, immediately; queued runs are cancelled. |
| `resume` | mutation | `workflows.manage` | `{ id }` | `PAUSED` → `ACTIVE` unless a newer version is active. |
| `archive` | mutation | `workflows.manage` | `{ id, reason }` | Any status but `PENDING_APPROVAL`/`ARCHIVED`. |
| `runs` | query | `workflows.read` | `workflowRunListQuerySchema`: `workflowId?` (any version: all versions' runs), `status?`, paging | `{ items[] {id, status, workflow {id, name, version}, trigger, triggerReference, error, attempts, steps {total, done}, createdAt, finishedAt, nextAttemptAt}, counts, failedEvents }` |
| `run` | query | `workflows.read` | `{ id }` | Full trace: `run` (status, error, attempts, retries, `conditions` with actual values), `workflow`, `event` (type, record, actor, payload), `steps[]` (action config, status, output, `attemptLog[]`), `canRetry` |
| `retryRun` | mutation | `workflows.manage` | `{ id }` | `FAILED`/`CANCELLED` runs of an `ACTIVE` workflow: one pass now from the first unfinished step. `CONFLICT` if already being retried. Returns `{ outcome }`. |
| `events` | query | `workflows.read` | paging | `{ items[] {id, type, reference, entityType, entityId, status, attempts, error, runs, createdAt, processedAt} }` |

**For module authors**: publish with the helpers in `apps/api/src/modules/workflows/events.ts` inside your
change's transaction, passing the audit event id as `eventKey`. To add a trigger: define it in
`WORKFLOW_TRIGGERS` (label, record kind, fields) and publish it; to add an action: add it to
`workflowActionSchema` / `WORKFLOW_ACTIONS` and a handler in `ACTION_HANDLERS` that does all its writes
through the `tx` it is given (that is what makes retries safe).

**Tests**: `apps/api/test/workflows.test.ts` — permission boundaries (no permission, viewer, maker can't
approve, editors/submitters can't approve even with the permission, other organizations), approval paths
(reject → edit → resubmit → approve; new version replaces old), end-to-end trace, duplicate events,
pause/cancel, retries without repeating finished steps, rollback of a half-done step, the attempt limit,
permanent errors and manual retry.

---

## 6a. Profile — router `profile` (Built)

The signed-in user's own details. All need only a signed-in user and act on that user alone.

| Procedure | Type | Input | Response | Rules |
|---|---|---|---|---|
| `get` | query | — | `{ name, email, phone, phoneVerifiedAt, pending: { phone (masked), expiresAt, resendAfter } \| null }` | |
| `requestPhoneChange` | mutation | `phoneChangeRequestSchema`: `phone`, `currentPassword` | `{ sentTo (masked), expiresAt }` | `BAD_REQUEST` for an invalid number, a wrong password (audited), a repeat within 60 s or the same confirmed number; `TOO_MANY_REQUESTS` after 5 password tries in 15 min or 5 codes in an hour. Texts a 6-digit code (valid 10 min) to the new number. |
| `confirmPhoneChange` | mutation | `phoneChangeConfirmSchema`: `code` (6 digits) | `{ phone }` | Wrong code: `BAD_REQUEST` with attempts left; the 5th wrong code cancels the change. Success saves the number as confirmed, audits `user.phone_changed` (WARNING, masked numbers) and texts the old number. |
| `cancelPhoneChange` | mutation | — | `{ ok }` | |

Tests: `apps/api/test/profile.test.ts`.

---

## 7. Change rules

- Adding an optional input field or a new response field is backward-compatible.
- Removing or renaming a field, or tightening validation, needs both web and API updated in the same change.
- Keep this page and the Zod schemas in step: the schema names above are the source of truth.

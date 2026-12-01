# Data dictionary

Tables, fields and relationships used by the **Reports**, **Support** and **Documents** modules, plus the
settings, lists and audit actions they depend on. The source of truth is `prisma/schema.prisma`; this page
explains meaning and rules that the schema can't express. See [architecture.md](architecture.md) for how the
modules use them.

Conventions (all tables):

- `id` is a UUID. Every business table has `organizationId` and every query filters by it.
- Timestamps are `timestamptz`; plain dates (`@db.Date`) are calendar dates in the organization's timezone.
- `reference` fields are human-facing (`TKT-2611-7KX3QM`) and unique per organization.
- Foreign keys use `ON DELETE RESTRICT`; nothing cascades. Records are closed, archived or tombstoned instead
  of deleted.
- "Branch-scoped" means users without `data.all_branches` see a row only if its `branchId` is one of their
  branches (plus any module exceptions noted).

---

## 1. Support

### SupportTicket — `crm."SupportTicket"`

One customer query, request or complaint.

| Field | Type | Null | Meaning and rules |
|---|---|---|---|
| `id` | uuid | no | |
| `organizationId` | uuid → Organization | no | |
| `branchId` | uuid → Branch | yes | The linked customer's branch; else the branch chosen when logging; else the logger's primary branch. Drives visibility. |
| `customerId` | uuid → Customer | yes | The customer the ticket is about. Null for someone who isn't a customer yet. |
| `createdById` | uuid → User | no | Who logged it. Can always see it. |
| `assignedToId` | uuid → User | yes | Current owner. Null = in the team queue. Can always see it. |
| `reference` | text | no | `TKT-YYMM-XXXXXX`, unique per organization. Legacy rows may use another format. |
| `subject` | text | no | 3–200 characters. |
| `description` | text | no | 3–5000 characters. Tickets from the inbox end with the customer's latest message quoted. |
| `category` | text | no | A label from lookup list `TICKET_CATEGORY` at the time of logging. Must be an active value when set or changed. |
| `status` | TicketStatus | no | See lifecycle below. Default `OPEN`. |
| `priority` | TicketPriority | no | `LOW`, `NORMAL` (default), `HIGH`, `CRITICAL`. |
| `source` | text | yes | How it came in: `WALK_IN`, `PHONE`, `SMS`, `WHATSAPP`, `EMAIL`, `OTHER` (legacy rows may hold other text). |
| `dueAt` | timestamptz | yes | Deadline. Set at logging from `support.sla_hours`; recalculated from `createdAt` when priority changes; reset from *now* on reopen; may be set by hand. |
| `firstResponseAt` | timestamptz | yes | First note, status change or escalation. Set once. |
| `resolvedAt` | timestamptz | yes | Set on `RESOLVED` (or on `CLOSED` if never resolved); cleared on reopen. |
| `closedAt` | timestamptz | yes | Set on `CLOSED`; cleared on reopen. |
| `createdAt`, `updatedAt` | timestamptz | no | |

Indexes: `(organizationId, reference)` unique; `(organizationId, branchId, status, priority)`;
`(organizationId, assignedToId, status, dueAt)`; `(organizationId, customerId, createdAt)`.

**TicketStatus** and allowed moves:

| Status | Open? | Reached by |
|---|---|---|
| `OPEN` | yes | logged without an assignee; unassigning an `ASSIGNED` ticket |
| `ASSIGNED` | yes | logged with an assignee; assigning an `OPEN` ticket |
| `IN_PROGRESS` | yes | "Start working" from any open status |
| `WAITING_FOR_CUSTOMER` | yes | from any open status |
| `ESCALATED` | yes | escalate (new assignee + reason) from any open status |
| `REOPENED` | yes | from `RESOLVED` or `CLOSED`, reason required |
| `RESOLVED` | no | from any open status, resolution summary required |
| `CLOSED` | no | from any status except `CLOSED` |

Derived values (computed, not stored): **overdue** = open status and `dueAt < now`; **met deadline** =
`resolvedAt <= dueAt`.

### TicketComment — `crm."TicketComment"`

| Field | Type | Null | Meaning |
|---|---|---|---|
| `id` | uuid | no | |
| `ticketId` | uuid → SupportTicket | no | |
| `authorId` | uuid → User | no | |
| `body` | text | no | 1–4000 characters (resolution summaries and status notes up to 2000). |
| `isInternal` | boolean | no | `true`: staff note (including "Escalated: <reason>" and reopen/close notes). `false`: the resolution summary written when resolving. Customers never see comments directly. |
| `createdAt` | timestamptz | no | |

### Support settings and lists

- `SystemSetting` key `support.sla_hours`: `{ "CRITICAL": 4, "HIGH": 24, "NORMAL": 72, "LOW": 120 }`, whole
  hours 1–2160 each. Absent or invalid → those defaults.
- `LookupValue` list `TICKET_CATEGORY`: created on first use with Loan repayment query, Balance or statement
  request, Complaint, Product enquiry, Change of personal details, Mobile money or payment issue, Other.
  The customer-service report counts category `Complaint` (case-insensitive) as complaints.

### Support audit actions (`AuditEvent.entityType = "SupportTicket"`)

| Action | before / after / metadata |
|---|---|
| `ticket.created` | after: reference, category, priority, source, customerId, branchId, assignedToId, dueAt; metadata: conversationId when from the inbox |
| `ticket.updated` | before/after: subject, category, priority, dueAt |
| `ticket.assigned` | before: assignedToId; after: assignedToId, assignedTo (name) |
| `ticket.status_changed` | before: status; after: status, dueAt |
| `ticket.escalated` (severity WARNING) | before: status, assignedToId; after: status, assignedToId, assignedTo; metadata: reason |
| `ticket.note_added` | metadata: commentId |
| `ticket.customer_notified` / `ticket.customer_not_notified` | metadata: kind (`created`/`resolved`), sent, reason |
| `settings.ticket_sla_updated` (entity `SystemSetting`) | before/after: the hours |

The ticket page's history is built from these events.

---

## 2. Documents

### CustomerDocument — `crm."CustomerDocument"`

Metadata for one stored file. The file itself is in object storage at `storageKey`. Fields marked **new**
are added by migration `20261201090000_documents_foundation`.

| Field | Type | Null | Meaning and rules |
|---|---|---|---|
| `id` | uuid | no | Also the last part of the storage key. |
| `organizationId` | uuid → Organization | no | |
| `customerId` | uuid → Customer | yes | Owner record. Uploads through the Documents API set exactly one of `customerId`, `leadId`, `ticketId` (rows created by other features, e.g. credit checks, may have none). |
| `leadId` | uuid → Lead | yes | Owner record (see above). |
| `ticketId` | uuid → SupportTicket | yes | Owner record (see above). |
| `branchId` **new** | uuid → Branch | yes | Branch of the owner record, copied at upload. Drives visibility. Not changed if the customer later moves branch. |
| `uploadedById` | uuid → User | no | Uploader. Can always see the document; can never verify it. |
| `category` | text | no | Document type: a label from lookup list `DOCUMENT_TYPE`. |
| `description` **new** | text | yes | Uploader's note, ≤ 500 characters. |
| `originalFilename` | text | no | As uploaded; shown and used as the download name; never used to build storage keys. |
| `storageKey` | text | no | `org/<organizationId>/documents/<id>`. Unique per organization. |
| `mimeType` | text | no | Detected from the file signature: `application/pdf`, `image/jpeg` or `image/png`. |
| `sizeBytes` | bigint | no | ≤ 10,485,760 (10 MB). |
| `checksumSha256` | text | no | Hex SHA-256 of the stored bytes; used to detect tampering and duplicate uploads. |
| `status` | DocumentStatus | no | Verification state, see below. Default `PENDING_VERIFICATION`. |
| `scanStatus` **new** | DocumentScanStatus | no | `PENDING` (default), `CLEAN`, `INFECTED`, `FAILED`. Only `CLEAN` files can be downloaded or verified. |
| `scannedAt` **new** | timestamptz | yes | When the last scan finished. |
| `scanDetail` **new** | text | yes | Scanner verdict, e.g. the threat signature name. Never file content. |
| `verifiedById` | uuid → User **(new relation)** | yes | Who verified or rejected it. Must differ from `uploadedById`. |
| `verifiedAt` | timestamptz | yes | When verified or rejected. |
| `rejectionReason` **new** | text | yes | Set when `REJECTED` or `REQUIRES_RESUBMISSION`. |
| `expiresAt` | date | yes | The document's own expiry (e.g. passport). After it passes, status becomes `EXPIRED`. |
| `version` | int | no | 1 for a first upload; previous version + 1 for a replacement. |
| `replacesId` **new** | uuid → CustomerDocument, unique | yes | The earlier version this one replaces. A document can be replaced once (later replacements chain). |
| `archivedAt` **new** | timestamptz | yes | When archived (replaced, or archived by hand with a reason). |
| `retainUntil` **new** | date | yes | Keep until. Null while the customer relationship is active; set to *relationship end + `documents.retention_years`*. |
| `disposedAt` **new** | timestamptz | yes | When the file was permanently deleted from storage after retention review (or after an infected scan). The row stays as a record. |
| `disposedById` **new** | uuid → User | yes | Who disposed of it (null when the scanner removed an infected file). |
| `createdAt`, `updatedAt` | timestamptz | no | |

Relationships: `replaces` / `replacedBy` (self, one-to-one, name `DocumentVersions`); `verifiedBy`
(`DocumentVerifier`) and `disposedBy` (`DocumentDisposer`) to User; `branch` to Branch. A `CreditCheck`
(another branch of work) may reference a document through `CreditCheck.documentId`.

Indexes: `(organizationId, storageKey)` unique; `replacesId` unique; `(organizationId, customerId, category)`;
`(organizationId, status, expiresAt)`; **new** `(organizationId, branchId, status)`, `(organizationId, leadId)`,
`(organizationId, ticketId)`, `(organizationId, scanStatus)`, `(organizationId, retainUntil)`.

**DocumentStatus** (verification):

| Status | Meaning | Set by |
|---|---|---|
| `PENDING_VERIFICATION` | Uploaded, not checked yet | upload |
| `VERIFIED` | A second person confirmed it is genuine and readable | verify (`documents.verify`, not the uploader, scan `CLEAN`) |
| `REJECTED` | Not acceptable; no new copy expected | reject with `requestResubmission = false` |
| `REQUIRES_RESUBMISSION` | Customer should bring a better or correct copy | reject with `requestResubmission = true` |
| `EXPIRED` | `expiresAt` has passed | daily task |
| `ARCHIVED` | Replaced by a newer version, or archived by hand | replace / archive |

**Visibility (scope)**: `data.all_branches` → all; otherwise `branchId` in the user's branches, or uploaded
by the user. Downloads additionally require `scanStatus = CLEAN` and `disposedAt IS NULL`.

### Documents settings and lists

- `SystemSetting` key `documents.retention_years`: integer 1–50, default **10**.
- `LookupValue` list `DOCUMENT_TYPE`: created on first use with National registration card (NRC), Passport,
  Payslip, Bank statement, Proof of residence, Business registration (PACRA) certificate, Tax clearance or
  TPIN certificate, Vehicle documents, Collateral valuation, Signed loan application, Other.

### Documents audit actions (`entityType = "CustomerDocument"`)

`document.uploaded` (after: category, owner ids, mimeType, sizeBytes, version, replacesId),
`document.scanned` (after: scanStatus; severity `CRITICAL` when `INFECTED`), `document.downloaded`,
`document.updated` (before/after: category, description, expiresAt), `document.verified`,
`document.rejected` (metadata: reason, requestResubmission), `document.archived` (metadata: reason),
`document.expired`, `document.retention_set` (after: retainUntil), `document.disposed` (severity `WARNING`;
metadata: reason). Audit JSON never contains file content or identity numbers.

### Permissions

| Code | Meaning |
|---|---|
| `documents.read` | View and download documents in scope |
| `documents.manage` | Upload, replace, edit details, archive |
| `documents.verify` **new** | Verify or reject documents uploaded by someone else |
| `documents.dispose` **new** | Permanently delete files past their retention date |

---

## 3. Reports (read-only)

Reports own no tables. Each report reads the tables below with the owning module's scope; the fields that
drive each figure are listed so changes to them can be checked against the reports.

| Report | Tables and fields |
|---|---|
| Summary | Lead (`createdAt`, `status`, `convertedAt`, `branchId`); Opportunity (`status`, `wonAt`, `estimatedValue`, `currency`); Activity (`occurredAt`); Task (`status`, `completedAt`, `dueAt`); CommunicationMessage (`direction`, `status`, `createdAt`); Customer (`createdAt`); SupportTicket (`createdAt`, `status`, `dueAt`); LmsLoanSnapshot (see Loan portfolio) |
| Leads & conversion | Lead: `createdAt` (period), `status`, `journeyPhase`, `sourceId` → LeadSource, `branchId`, `serviceId` → Service, `lostReason`, `disqualificationReason`, `convertedAt` |
| Sales pipeline | Opportunity: `createdAt`, `status`, `wonAt`, `stage` (ordered by setting `pipeline.stages`), `estimatedValue`, `currency`, `branchId`, `serviceId`, `lossReason` |
| Loan portfolio | LmsLoanSnapshot: `loanStatus`, `productName`, `principalAmount`, `outstandingBalance`, `overdueAmount`, `nextDueAt`, `nextDueAmount`, `currency`, `syncedAt`; Customer `branchId`, `deletedAt`; LmsCustomerLink `syncStatus` |
| Customers & activity | Customer: `createdAt`, `branchId`, `customerType`, `status`; Lead `convertedCustomerId` + `sourceId` (origin); Activity: `occurredAt`, `type`, `branchId`, `durationMinutes`, `createdById`, `assignedToId` |
| Staff performance | User (`branchId`, `status`, `employeeTypeId`); Lead `createdById`, `ownerId`, `convertedAt`; Activity `createdById`, `type`; Task `assignedToId`, `status`, `completedAt`, `dueAt`; Opportunity `ownerId`, `wonAt` |
| Customer service | SupportTicket: `createdAt`, `resolvedAt`, `status`, `dueAt`, `firstResponseAt`, `category`, `priority`, `branchId`, `assignedToId` |
| Messaging & campaigns | CommunicationMessage: `channel`, `direction`, `status`, `segments`, `createdAt`, `conversationId`/`broadcastId` (for scope); ChannelConsent `status`, `changedAt`; Broadcast counters; Campaign targets, spend, dates + campaign metrics |

Definitions used across reports:

- **Period** is `[from, to)`; the previous period is the same length immediately before `from`.
- **Conversion rate** = leads captured in the period that are now `CONVERTED` ÷ leads captured in the period.
- **Funnel**: a lead "reached" a journey step if its current `journeyPhase` is that step or later, or it was
  converted.
- **Win rate** = won ÷ (won + lost) among opportunities opened in the period.
- **Portfolio at risk** = outstanding balance of loans with `overdueAmount > 0` ÷ total outstanding.
- **Delivery rate** = delivered (`DELIVERED`, `READ`) ÷ sent (`SENT`, `DELIVERED`, `READ`), outbound only.
- **Resolved on time** = tickets resolved in the period with `resolvedAt <= dueAt` ÷ tickets resolved in
  the period that had a deadline.

---

## 4. Notifications

All in schema `core`. Types, channels and defaults are in `packages/contracts/src/notifications.ts`.

### Notification — `core."Notification"`

| Field | Type | Null | Meaning and rules |
|---|---|---|---|
| `id` | uuid | no | |
| `organizationId` | uuid → Organization | no | |
| `userId` | uuid → User | no | Recipient. Users only ever read their own. |
| `type` | text | no | Type code, e.g. `ticket.escalated` (default `system.message` for older rows). |
| `dedupeKey` | text | yes | `<type>:<eventKey>`. **Unique per user**: the same event never notifies the same person twice. |
| `title` | text | no | ≤ 200 chars. Also the SMS text, so never customer names or identity numbers. |
| `body` | text | no | ≤ 2,000 chars. Shown in the CRM only. |
| `actionUrl` | text | yes | App path opened from the notification, e.g. `/support/<id>`. |
| `entityType`, `entityId` | text | yes | The record it is about. |
| `inApp` | bool | no | false when the user turned in-app off for this type but still gets SMS (the row then exists only as the SMS's parent). |
| `readAt` | timestamptz | yes | Set by mark-read. Unread = `inApp AND readAt IS NULL`. |
| `channel`, `sentAt` | | | Legacy columns, unused (`channel` is always `IN_APP`). |
| `createdAt` | timestamptz | no | |

Indexes: `(userId, dedupeKey)` unique; `(userId, inApp, createdAt)`; `(organizationId, userId, readAt, createdAt)`.

### NotificationPreference — `core."NotificationPreference"`

One row per user, type and channel the user has changed; no row = the type's default.
`(userId, type, channel)` unique. `channel` is `IN_APP` or `SMS` (`EMAIL` reserved). Types marked
`inAppRequired` (`ticket.escalated`) ignore an in-app "off".

### NotificationDelivery — `core."NotificationDelivery"`

| Field | Type | Null | Meaning and rules |
|---|---|---|---|
| `notificationId` | uuid → Notification | no | `(notificationId, channel)` **unique**: one delivery per channel. |
| `channel` | NotificationChannel | no | `SMS` today. |
| `status` | NotificationDeliveryStatus | no | `PENDING` → `SENDING` → `SENT`; or back to `PENDING` with a later `nextAttemptAt` after a transient error; `FAILED` after 5 attempts or a permanent provider error; `SKIPPED` when not sendable (user inactive, SMS turned off, no valid number, number opted out). |
| `attempts` | int | no | Tries so far. |
| `nextAttemptAt` | timestamptz | yes | Due time while `PENDING`; lease end while `SENDING`; null when final. |
| `destination` | text | yes | Masked number, e.g. `26097***4567`. The full number is read from `User.phone` at send time and never stored here. |
| `lastError` | text | yes | Last error, or why it was skipped. |
| `provider`, `providerMessageId`, `sentAt` | | yes | From the SMS provider. |

### NotificationDeliveryAttempt — `core."NotificationDeliveryAttempt"`

Append-only log of tries: `deliveryId`, `attemptNumber` (unique per delivery), `outcome` (`SENT`, `ERROR`
= will retry, `FAILED`, `SKIPPED`), `provider`, `error`, `startedAt`, `finishedAt`.

### Notification types

| Type | Sent to | Trigger | Default |
|---|---|---|---|
| `task.assigned` | assignee | task created for, or reassigned to, someone else | in-app |
| `task.reminder` | assignee | task `reminderAt` reached (open tasks) | in-app |
| `lead.assigned` | new owner | lead created for, or assigned to, someone else | in-app |
| `ticket.assigned` | assignee | ticket logged for, or assigned to, someone else | in-app |
| `ticket.escalated` | new assignee | escalation | in-app (required) + SMS |
| `ticket.overdue` | assignee | open ticket passes `dueAt` | in-app |
| `document.rejected` | uploader | rejected or resubmission requested | in-app |
| `document.expiring` | uploader | live document within 30 days of `expiresAt` | in-app |

### Audit actions

`notification.preferences_updated` (entity User; after: list of changes), `notification.delivery_failed`
(entity NotificationDelivery, WARNING), `notification.delivery_retried`. Marking read is not audited.

### Permissions

Viewing, marking and preferences need only a signed-in user (own records only).
`notifications.manage` (**new**, head office administrators): see all deliveries and retry them.

---

## 5. Workflows and automation

Schema `crm`. Triggers, fields, operators and actions are catalogued in `packages/contracts/src/workflows.ts`.

### WorkflowDefinition — one row per version

| Field | Meaning and rules |
|---|---|
| `familyId` | Shared by all versions of a workflow (= id of version 1). `(familyId, version)` unique. |
| `version` | 1, 2, … A new version is a copy started from a live/archived one. |
| `name`, `description` | |
| `triggerEvent` | Trigger code, e.g. `lead.created`. |
| `conditions` | JSON `WorkflowCondition[]` `{ field, op, value }`; all must match. Validated against the trigger's fields. |
| `actions` | JSON `WorkflowAction[]` (1–5), run in order. Types: `notify_users`, `create_task`, `assign_owner`, `send_sms`. |
| `status` | `DRAFT` (editable) → `PENDING_APPROVAL` → `ACTIVE` ⇄ `PAUSED` → `ARCHIVED`. Content is frozen after submission. At most one ACTIVE/PAUSED version per family (approval archives the previous one). |
| `createdById`, `updatedById`, `editorIds[]` | Everyone who created or edited this version. None of them may approve or reject it. |
| `submittedById/At`, `approvedById/At`, `rejectedById/At`, `rejectionReason` | Approval state. Rejection returns the version to `DRAFT` with the reason. |
| `activatedAt`, `pausedAt`, `archivedAt` | Lifecycle timestamps. |

### BusinessEvent — outbox

| Field | Meaning and rules |
|---|---|
| `type`, `entityType`, `entityId` | e.g. `lead.created` / `Lead` / id. |
| `dedupeKey` | `<type>:<eventKey>` (normally the audit event id). `(organizationId, dedupeKey)` **unique**. |
| `actorUserId` | Who caused it (null for system). |
| `payload` | `{ reference, fields: {…}, refs: { ownerId, customerId, leadId, branchId } }`. No phone or identity numbers. |
| `status`, `attempts`, `nextAttemptAt`, `error`, `processedAt` | `PENDING` → `PROCESSED`; `FAILED` after 5 failed tries (listed on the Runs page). |

### WorkflowExecution — one run

| Field | Meaning and rules |
|---|---|
| `workflowId` | The **version** that ran. `(workflowId, eventId)` **unique**: an event runs a version once. |
| `eventId` | The BusinessEvent that started it. |
| `status` | `PENDING` (waiting or waiting to retry) → `RUNNING` (claimed, `nextAttemptAt` = lease end) → `SUCCEEDED` / `SKIPPED` (conditions not met) / `FAILED` / `CANCELLED` (workflow paused or archived first). |
| `triggerReference`, `input` | Readable record reference; the payload evaluated. |
| `output.conditions` | `{ matched, results: [{ field, op, value, actual, matched }] }`, stored once. |
| `attempts`, `nextAttemptAt`, `error` | Worker passes; next try; last error. |
| `manualRetries`, `initiatedById` | Retries by hand and who did the last one. |
| `startedAt`, `finishedAt` | |

### WorkflowStep and WorkflowStepAttempt

`WorkflowStep`: one per action (`position`, `type`), `status` `PENDING`/`SUCCEEDED`/`SKIPPED`/`FAILED`,
`attempts`, `lastError`, `output` (e.g. `{ taskId, reference }`, `{ messageId }`, `{ reason }` when skipped).
`(executionId, position)` unique. `WorkflowStepAttempt`: append-only, one per try (`attemptNumber`,
`outcome` `SUCCEEDED`/`SKIPPED`/`ERROR`/`FAILED`, `error`, times).

### Audit actions

On `WorkflowDefinition`: `workflow.created`, `.updated`, `.version_created`, `.submitted`, `.withdrawn`,
`.approved`, `.rejected`, `.paused` (WARNING), `.resumed`, `.archived`. On runs: `workflow.run_failed`
(WARNING), `workflow.run_retried`. On the affected record: `workflow.task_created`, `.lead_assigned`,
`.ticket_assigned`, `.sms_queued` (metadata: workflow, version, run).

### Permissions (new)

| Code | Meaning | Default |
|---|---|---|
| `workflows.read` | View workflows, runs and events | Head office administrators |
| `workflows.manage` | Create, edit, submit, withdraw, pause, resume, archive, retry runs | Head office administrators |
| `workflows.approve` | Approve or reject versions someone else made | Head office administrators |

Holding both `manage` and `approve` is allowed; maker-checker is enforced per version by identity, so at
least two people with `workflows.approve` (or one maker and one checker) are needed to activate anything.

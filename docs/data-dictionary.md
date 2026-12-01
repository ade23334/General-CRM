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

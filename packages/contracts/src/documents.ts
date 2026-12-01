import { z } from "zod";
import { idSchema, listQuerySchema } from "./common.js";

// Contracts for the Documents module. Behaviour is specified in docs/api-contracts.md (§ Documents);
// the data model in docs/data-dictionary.md (CustomerDocument).

// ---- Limits agreed for the first release ----

/** Largest file accepted, in bytes (10 MB). */
export const DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;
/** Types accepted. The server checks the file's signature (first bytes), not just its name or declared type. */
export const DOCUMENT_MIME_TYPES = ["application/pdf", "image/jpeg", "image/png"] as const;
export type DocumentMimeType = (typeof DOCUMENT_MIME_TYPES)[number];
/** Signed download links expire after this many seconds. */
export const DOCUMENT_DOWNLOAD_TTL_SECONDS = 60;
/** Default retention after the customer relationship ends (Settings key documents.retention_years). */
export const DEFAULT_DOCUMENT_RETENTION_YEARS = 10;
/** "Expiring soon" means the document's own expiry date (e.g. a passport) is within this many days. */
export const DOCUMENT_EXPIRY_WARNING_DAYS = 30;

/** Starting document types, created the first time an organization uses Documents. Edited in Settings → Dropdown lists. */
export const DEFAULT_DOCUMENT_TYPES = [
  "National registration card (NRC)",
  "Passport",
  "Payslip",
  "Bank statement",
  "Proof of residence",
  "Business registration (PACRA) certificate",
  "Tax clearance or TPIN certificate",
  "Vehicle documents",
  "Collateral valuation",
  "Signed loan application",
  "Other",
];

// ---- Statuses ----

export const DOCUMENT_STATUSES = ["PENDING_VERIFICATION", "VERIFIED", "REJECTED", "REQUIRES_RESUBMISSION", "EXPIRED", "ARCHIVED"] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];
export const DOCUMENT_STATUS_LABELS: Record<DocumentStatus, string> = {
  PENDING_VERIFICATION: "Awaiting verification",
  VERIFIED: "Verified",
  REJECTED: "Rejected",
  REQUIRES_RESUBMISSION: "Resubmission needed",
  EXPIRED: "Expired",
  ARCHIVED: "Archived",
};

export const DOCUMENT_SCAN_STATUSES = ["PENDING", "CLEAN", "INFECTED", "FAILED"] as const;
export type DocumentScanStatus = (typeof DOCUMENT_SCAN_STATUSES)[number];
export const DOCUMENT_SCAN_LABELS: Record<DocumentScanStatus, string> = {
  PENDING: "Scanning",
  CLEAN: "Clean",
  INFECTED: "Blocked: threat found",
  FAILED: "Scan failed",
};

// ---- Inputs ----

/** Which record a document belongs to: exactly one. */
export const documentOwnerSchema = z
  .object({ customerId: idSchema.optional(), leadId: idSchema.optional(), ticketId: idSchema.optional() })
  .refine((v) => [v.customerId, v.leadId, v.ticketId].filter(Boolean).length === 1, {
    message: "Attach the document to one customer, lead or ticket",
    path: ["customerId"],
  });

/**
 * Metadata sent with an upload (multipart field "meta", JSON) to POST /api/documents.
 * The file goes in the multipart field "file".
 */
export const documentUploadMetaSchema = z
  .object({
    customerId: idSchema.optional(),
    leadId: idSchema.optional(),
    ticketId: idSchema.optional(),
    category: z.string().trim().min(1, "Choose a document type").max(100),
    description: z.string().trim().max(500).optional().transform((s) => s || undefined),
    /** The document's own expiry date (YYYY-MM-DD), e.g. for an NRC or passport. */
    expiresAt: z.coerce.date().optional(),
    /** Upload a new version of this document; the old one is archived. Takes its owner from the old one. */
    replacesId: idSchema.optional(),
  })
  .refine((v) => !!v.replacesId || [v.customerId, v.leadId, v.ticketId].filter(Boolean).length === 1, {
    message: "Attach the document to one customer, lead or ticket",
    path: ["customerId"],
  });
export type DocumentUploadMeta = z.infer<typeof documentUploadMetaSchema>;

export const DOCUMENT_VIEWS = ["all", "pending", "verified", "attention", "expiring", "retention_due", "archived"] as const;
export const documentListQuerySchema = listQuerySchema.extend({
  /** attention = rejected, resubmission needed, scan failed or threat found; retention_due = past retainUntil. */
  view: z.enum(DOCUMENT_VIEWS).default("all"),
  customerId: idSchema.optional(),
  leadId: idSchema.optional(),
  ticketId: idSchema.optional(),
  branchId: idSchema.optional(),
  category: z.string().trim().max(100).optional(),
  status: z.enum(DOCUMENT_STATUSES).optional(),
});
export type DocumentListQuery = z.infer<typeof documentListQuerySchema>;

export const documentUpdateSchema = z.object({
  id: idSchema,
  category: z.string().trim().min(1).max(100).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  expiresAt: z.coerce.date().nullable().optional(),
});

export const documentVerifySchema = z.object({ id: idSchema });

export const documentRejectSchema = z.object({
  id: idSchema,
  reason: z.string().trim().min(3, "Say what is wrong with the document").max(1000),
  /** true: the customer should bring a corrected or clearer copy (status REQUIRES_RESUBMISSION). */
  requestResubmission: z.boolean().default(true),
});

export const documentArchiveSchema = z.object({ id: idSchema, reason: z.string().trim().min(3, "Say why it is being archived").max(500) });

export const documentDisposeSchema = z.object({ id: idSchema, reason: z.string().trim().min(3, "Record why the file can be destroyed").max(500) });

export const documentRetentionSchema = z.object({
  retentionYears: z.coerce.number().int("Whole years only").min(1).max(50),
});

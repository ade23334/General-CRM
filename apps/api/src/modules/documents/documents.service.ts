import { Prisma, type PrismaClient } from "@prisma/client";
import {
  DEFAULT_DOCUMENT_RETENTION_YEARS,
  DEFAULT_DOCUMENT_TYPES,
  DOCUMENT_EXPIRY_WARNING_DAYS,
  documentRetentionSchema,
  type DocumentMimeType,
  type DocumentScanStatus,
  type DocumentStatus,
} from "@mfcrm/contracts";
import { prisma } from "../../lib/prisma.js";
import { canSeeAllBranches } from "../../lib/scope.js";
import type { SessionUser } from "../../trpc/context.js";
import { customerDisplayName } from "../customers/customers.service.js";
import { registerDispatcherTask } from "../omnichannel/dispatcher.js";
import { scanFile } from "./scanner.js";
import { storage } from "./storage.js";

type Db = PrismaClient | Prisma.TransactionClient;

export const RETENTION_KEY = "documents.retention_years";
const DAY_MS = 86_400_000;

/**
 * Documents a user may see: the branch of the linked record (stored on the document), plus their own uploads.
 * Head-office users (data.all_branches) see the whole organization.
 */
export function documentScope(user: SessionUser): Prisma.CustomerDocumentWhereInput {
  if (canSeeAllBranches(user)) return { organizationId: user.organizationId };
  return { organizationId: user.organizationId, OR: [{ branchId: { in: user.branchIds } }, { uploadedById: user.id }] };
}

export const documentInclude = {
  customer: { select: { id: true, reference: true, customerType: true, firstName: true, middleName: true, lastName: true, businessName: true } },
  lead: { select: { id: true, reference: true, firstName: true, lastName: true, businessName: true } },
  ticket: { select: { id: true, reference: true, subject: true } },
  branch: { select: { id: true, name: true } },
  uploadedBy: { select: { id: true, firstName: true, lastName: true } },
  verifiedBy: { select: { id: true, firstName: true, lastName: true } },
  replacedBy: { select: { id: true } },
} satisfies Prisma.CustomerDocumentInclude;

export type DocumentRow = Prisma.CustomerDocumentGetPayload<{ include: typeof documentInclude }>;

const person = (u: { id: string; firstName: string; lastName: string }) => ({ id: u.id, name: `${u.firstName.trim()} ${u.lastName.trim()}` });

/** Midnight UTC today, for comparing with @db.Date columns. */
export const todayUtc = (now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

function ownerOf(d: DocumentRow) {
  if (d.customer) return { kind: "customer" as const, id: d.customer.id, reference: d.customer.reference, name: customerDisplayName(d.customer) };
  if (d.lead) {
    const name = d.lead.businessName || `${d.lead.firstName} ${d.lead.lastName}`.trim();
    return { kind: "lead" as const, id: d.lead.id, reference: d.lead.reference, name };
  }
  if (d.ticket) return { kind: "ticket" as const, id: d.ticket.id, reference: d.ticket.reference, name: d.ticket.subject };
  return null;
}

/** The DocumentItem response shape (docs/api-contracts.md §4). */
export function toDocumentItem(d: DocumentRow, user: SessionUser, now = new Date()) {
  const today = todayUtc(now);
  const live = !d.archivedAt && !d.disposedAt;
  return {
    id: d.id,
    category: d.category,
    description: d.description,
    originalFilename: d.originalFilename,
    mimeType: d.mimeType,
    sizeBytes: Number(d.sizeBytes),
    status: d.status as DocumentStatus,
    scanStatus: d.scanStatus as DocumentScanStatus,
    owner: ownerOf(d),
    branch: d.branch,
    version: d.version,
    replacesId: d.replacesId,
    replacedById: d.replacedBy?.id ?? null,
    expiresAt: d.expiresAt,
    expiringSoon: live && !!d.expiresAt && d.expiresAt >= today && d.expiresAt.getTime() - today.getTime() <= DOCUMENT_EXPIRY_WARNING_DAYS * DAY_MS,
    retainUntil: d.retainUntil,
    retentionDue: !d.disposedAt && !!d.retainUntil && d.retainUntil < today,
    archivedAt: d.archivedAt,
    disposedAt: d.disposedAt,
    uploadedBy: person(d.uploadedBy),
    verifiedBy: d.verifiedBy ? person(d.verifiedBy) : null,
    verifiedAt: d.verifiedAt,
    rejectionReason: d.rejectionReason,
    canVerify:
      user.permissions.includes("documents.verify") &&
      d.uploadedById !== user.id &&
      d.scanStatus === "CLEAN" &&
      d.status === "PENDING_VERIFICATION" &&
      live,
    createdAt: d.createdAt,
  };
}
export type DocumentItem = ReturnType<typeof toDocumentItem>;

const lookupCode = (label: string) => label.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, "");

/** Active document types (DOCUMENT_TYPE list); creates the defaults on first use. */
export async function documentTypes(db: Db, organizationId: string) {
  const any = await db.lookupValue.count({ where: { organizationId, listKey: "DOCUMENT_TYPE" } });
  if (any === 0) {
    await db.lookupValue.createMany({
      data: DEFAULT_DOCUMENT_TYPES.map((label, i) => ({ organizationId, listKey: "DOCUMENT_TYPE", code: lookupCode(label), label, sortOrder: i })),
      skipDuplicates: true,
    });
  }
  const rows = await db.lookupValue.findMany({
    where: { organizationId, listKey: "DOCUMENT_TYPE", isActive: true },
    select: { label: true },
    orderBy: [{ sortOrder: "asc" }, { label: "asc" }],
  });
  return rows.map((r) => r.label);
}

export async function getRetentionYears(db: Db, organizationId: string) {
  const setting = await db.systemSetting.findUnique({ where: { organizationId_key: { organizationId, key: RETENTION_KEY } } });
  const parsed = documentRetentionSchema.safeParse({ retentionYears: setting?.value });
  return parsed.success ? parsed.data.retentionYears : DEFAULT_DOCUMENT_RETENTION_YEARS;
}

export const addYears = (d: Date, years: number) => new Date(Date.UTC(d.getUTCFullYear() + years, d.getUTCMonth(), d.getUTCDate()));

/** Identifies the file from its first bytes. The declared type and file name are not trusted. */
export function detectMimeType(file: Buffer): DocumentMimeType | null {
  if (file.length >= 5 && file.subarray(0, 5).toString("latin1") === "%PDF-") return "application/pdf";
  if (file.length >= 3 && file[0] === 0xff && file[1] === 0xd8 && file[2] === 0xff) return "image/jpeg";
  if (file.length >= 8 && file.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  return null;
}

/**
 * Customer relationship ended (INACTIVE or ARCHIVED): start the retention clock on their documents that
 * don't have one. Relationship resumed: clear it on documents not yet disposed of.
 */
export async function applyCustomerRetention(db: Db, organizationId: string, customerId: string, status: string, now = new Date(), actorUserId?: string) {
  const ended = status === "INACTIVE" || status === "ARCHIVED";
  const where: Prisma.CustomerDocumentWhereInput = ended
    ? { organizationId, customerId, retainUntil: null, disposedAt: null }
    : { organizationId, customerId, disposedAt: null, retainUntil: { not: null } };
  const docs = await db.customerDocument.findMany({ where, select: { id: true } });
  if (docs.length === 0) return 0;
  const retainUntil = ended ? addYears(todayUtc(now), await getRetentionYears(db, organizationId)) : null;
  await db.customerDocument.updateMany({ where: { id: { in: docs.map((d) => d.id) } }, data: { retainUntil } });
  await db.auditEvent.createMany({
    data: docs.map((d) => ({
      organizationId,
      actorUserId,
      action: "document.retention_set",
      entityType: "CustomerDocument",
      entityId: d.id,
      after: { retainUntil: retainUntil?.toISOString().slice(0, 10) ?? null },
      metadata: { customerStatus: status },
    })),
  });
  return docs.length;
}

const systemAudit = (organizationId: string, action: string, entityId: string, opts: { severity?: "INFO" | "WARNING" | "CRITICAL"; after?: Prisma.InputJsonValue; metadata?: Prisma.InputJsonValue } = {}) =>
  prisma.auditEvent.create({ data: { organizationId, action, entityType: "CustomerDocument", entityId, severity: opts.severity ?? "INFO", after: opts.after, metadata: opts.metadata } });

// ---------------------------------------------------------------------------
// Background work (runs on the dispatcher tick; see docs/architecture.md §4.2–4.3)
// ---------------------------------------------------------------------------

const SCAN_BATCH = 5;
/** A scan claimed this long ago without finishing is assumed lost and picked up again. */
const SCAN_LEASE_MS = 5 * 60_000;
/** Failed scans are retried at this interval for a day; after that they wait for "Scan again". */
const SCAN_RETRY_MS = 30 * 60_000;
const SCAN_RETRY_WINDOW_MS = DAY_MS;
const SCANNING = "Scanning…";

export async function scanOne(id: string) {
  const d = await prisma.customerDocument.findUnique({ where: { id } });
  if (!d || d.disposedAt) return;
  let result: Awaited<ReturnType<typeof scanFile>>;
  try {
    result = await scanFile(await storage.get(d.storageKey));
  } catch (err) {
    const detail = `Scan failed: ${(err as Error).message}`.slice(0, 300);
    await prisma.customerDocument.update({ where: { id }, data: { scanStatus: "FAILED", scannedAt: new Date(), scanDetail: detail } });
    await systemAudit(d.organizationId, "document.scanned", id, { severity: "WARNING", after: { scanStatus: "FAILED" } });
    return;
  }
  if (result.verdict === "CLEAN") {
    await prisma.customerDocument.update({ where: { id }, data: { scanStatus: "CLEAN", scannedAt: new Date(), scanDetail: null } });
    await systemAudit(d.organizationId, "document.scanned", id, { after: { scanStatus: "CLEAN" } });
    return;
  }
  // Infected: remove the file at once, keep the row as the record of what happened.
  await storage.delete(d.storageKey);
  await prisma.customerDocument.update({
    where: { id },
    data: { scanStatus: "INFECTED", scannedAt: new Date(), scanDetail: result.signature, disposedAt: new Date(), disposedById: null },
  });
  await systemAudit(d.organizationId, "document.scanned", id, { severity: "CRITICAL", after: { scanStatus: "INFECTED" }, metadata: { signature: result.signature } });
}

async function scanPending() {
  const now = Date.now();
  const candidates = await prisma.customerDocument.findMany({
    where: {
      disposedAt: null,
      OR: [
        // New uploads, and ones whose scan was claimed but never finished.
        { scanStatus: "PENDING", OR: [{ scanDetail: null }, { updatedAt: { lt: new Date(now - SCAN_LEASE_MS) } }] },
        // Automatic retries of failed scans during the first day.
        { scanStatus: "FAILED", scannedAt: { lt: new Date(now - SCAN_RETRY_MS) }, createdAt: { gt: new Date(now - SCAN_RETRY_WINDOW_MS) } },
      ],
    },
    select: { id: true, updatedAt: true },
    orderBy: { createdAt: "asc" },
    take: SCAN_BATCH,
  });
  for (const c of candidates) {
    // Claim: only one API instance wins the conditional update.
    const claimed = await prisma.customerDocument.updateMany({ where: { id: c.id, updatedAt: c.updatedAt }, data: { scanStatus: "PENDING", scanDetail: SCANNING } });
    if (claimed.count !== 1) continue;
    await scanOne(c.id).catch((err) => console.error({ msg: "document scan crashed", documentId: c.id, error: (err as Error).message }));
  }
}

let lastDaily = 0;
const DAILY_INTERVAL_MS = 60 * 60_000; // hourly check; each run is idempotent

/** Marks documents past their own expiry date EXPIRED, and starts retention for ended relationships. */
export async function runDocumentHousekeeping(now = new Date()) {
  const today = todayUtc(now);
  const expiring = await prisma.customerDocument.findMany({
    where: { expiresAt: { lt: today }, status: { in: ["PENDING_VERIFICATION", "VERIFIED"] }, archivedAt: null, disposedAt: null },
    select: { id: true, organizationId: true, status: true },
    take: 500,
  });
  for (const d of expiring) {
    const r = await prisma.customerDocument.updateMany({ where: { id: d.id, status: d.status }, data: { status: "EXPIRED" } });
    if (r.count === 1) await systemAudit(d.organizationId, "document.expired", d.id, { after: { status: "EXPIRED" } });
  }
  // Customers whose relationship ended without going through customers.setStatus (e.g. older data).
  const ended = await prisma.customer.findMany({
    where: { status: { in: ["INACTIVE", "ARCHIVED"] }, documents: { some: { retainUntil: null, disposedAt: null } } },
    select: { id: true, organizationId: true, status: true },
    take: 200,
  });
  for (const c of ended) await applyCustomerRetention(prisma, c.organizationId, c.id, c.status, now);
}

registerDispatcherTask("documents", async () => {
  await scanPending();
  if (Date.now() - lastDaily >= DAILY_INTERVAL_MS) {
    lastDaily = Date.now();
    await runDocumentHousekeeping();
  }
});

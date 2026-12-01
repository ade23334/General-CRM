import { TRPCError } from "@trpc/server";
import type { Prisma } from "@prisma/client";
import {
  byIdSchema,
  DOCUMENT_DOWNLOAD_TTL_SECONDS,
  DOCUMENT_EXPIRY_WARNING_DAYS,
  DOCUMENT_MAX_BYTES,
  DOCUMENT_MIME_TYPES,
  documentArchiveSchema,
  documentDisposeSchema,
  documentListQuerySchema,
  documentRejectSchema,
  documentRetentionSchema,
  documentUpdateSchema,
  documentVerifySchema,
} from "@mfcrm/contracts";
import { permissionProcedure, router } from "../../trpc/trpc.js";
import type { Context } from "../../trpc/context.js";
import { audit } from "../../lib/audit.js";
import { page } from "../../lib/records.js";
import { assertBranchAccess, found } from "../../lib/scope.js";
import {
  documentInclude,
  documentScope,
  documentTypes,
  getRetentionYears,
  RETENTION_KEY,
  scanOne,
  todayUtc,
  toDocumentItem,
} from "./documents.service.js";
import { storage } from "./storage.js";
import { notify } from "../notifications/notifications.service.js";
import { publishDocumentRejectedEvent } from "../workflows/events.js";

const read = permissionProcedure("documents.read");
const manage = permissionProcedure("documents.manage");
const verifier = permissionProcedure("documents.verify");
const disposer = permissionProcedure("documents.dispose");
const settings = permissionProcedure("settings.manage");
type AuthedCtx = Context & { user: NonNullable<Context["user"]> };

const bad = (message: string): never => {
  throw new TRPCError({ code: "BAD_REQUEST", message });
};
const DAY_MS = 86_400_000;
const NOT_LIVE = "This document has been archived or deleted.";

async function findDocument(ctx: AuthedCtx, id: string) {
  return found(await ctx.prisma.customerDocument.findFirst({ where: { AND: [{ id }, documentScope(ctx.user)] }, include: documentInclude }), "Document");
}

/** Maker-checker and readiness rules shared by verify and reject. */
function assertCheckable(ctx: AuthedCtx, d: { uploadedById: string; scanStatus: string; status: string; archivedAt: Date | null; disposedAt: Date | null }) {
  if (d.archivedAt || d.disposedAt) bad(NOT_LIVE);
  if (d.uploadedById === ctx.user.id) bad("Someone else must verify your upload.");
  if (d.scanStatus !== "CLEAN") bad("The virus scan must finish clean before the document can be checked.");
  if (d.status !== "PENDING_VERIFICATION") bad("Only documents awaiting verification can be verified or rejected.");
}

export const documentsRouter = router({
  /** What the upload form needs. */
  options: read.query(async ({ ctx }) => ({
    types: await documentTypes(ctx.prisma, ctx.user.organizationId),
    maxBytes: DOCUMENT_MAX_BYTES,
    mimeTypes: [...DOCUMENT_MIME_TYPES],
    retentionYears: await getRetentionYears(ctx.prisma, ctx.user.organizationId),
  })),

  /** Counts for the list's view tabs. */
  counts: read.query(async ({ ctx }) => {
    const today = todayUtc();
    const scope = documentScope(ctx.user);
    const live: Prisma.CustomerDocumentWhereInput = { archivedAt: null, disposedAt: null };
    const [pending, attention, expiring, retentionDue] = await Promise.all([
      ctx.prisma.customerDocument.count({ where: { AND: [scope, live, { status: "PENDING_VERIFICATION" }] } }),
      ctx.prisma.customerDocument.count({ where: { AND: [scope, { archivedAt: null }, { OR: [{ status: { in: ["REJECTED", "REQUIRES_RESUBMISSION"] } }, { scanStatus: { in: ["FAILED", "INFECTED"] } }] }] } }),
      ctx.prisma.customerDocument.count({ where: { AND: [scope, live, { expiresAt: { gte: today, lte: new Date(today.getTime() + DOCUMENT_EXPIRY_WARNING_DAYS * DAY_MS) } }] } }),
      ctx.prisma.customerDocument.count({ where: { AND: [scope, { disposedAt: null, retainUntil: { lt: today } }] } }),
    ]);
    return { pending, attention, expiring, retentionDue };
  }),

  list: read.input(documentListQuerySchema).query(async ({ ctx, input }) => {
    const today = todayUtc();
    const and: Prisma.CustomerDocumentWhereInput[] = [documentScope(ctx.user)];
    const live = { archivedAt: null, disposedAt: null };
    switch (input.view) {
      case "all":
        and.push(live);
        break;
      case "pending":
        and.push(live, { status: "PENDING_VERIFICATION" });
        break;
      case "verified":
        and.push(live, { status: "VERIFIED" });
        break;
      case "attention":
        // Infected files are disposed of by the scanner but stay listed here so someone follows up.
        and.push({ archivedAt: null }, { OR: [{ status: { in: ["REJECTED", "REQUIRES_RESUBMISSION"] } }, { scanStatus: { in: ["FAILED", "INFECTED"] } }] });
        break;
      case "expiring":
        and.push(live, { expiresAt: { gte: today, lte: new Date(today.getTime() + DOCUMENT_EXPIRY_WARNING_DAYS * DAY_MS) } });
        break;
      case "retention_due":
        and.push({ disposedAt: null, retainUntil: { lt: today } });
        break;
      case "archived":
        and.push({ OR: [{ archivedAt: { not: null } }, { disposedAt: { not: null } }] });
        break;
    }
    if (input.customerId) and.push({ customerId: input.customerId });
    if (input.leadId) and.push({ leadId: input.leadId });
    if (input.ticketId) and.push({ ticketId: input.ticketId });
    if (input.category) and.push({ category: input.category });
    if (input.status) and.push({ status: input.status });
    if (input.branchId) {
      assertBranchAccess(ctx.user, input.branchId);
      and.push({ branchId: input.branchId });
    }
    if (input.search) {
      const s = { contains: input.search, mode: "insensitive" as const };
      and.push({
        OR: [
          { originalFilename: s },
          { category: s },
          { description: s },
          { customer: { is: { OR: [{ firstName: s }, { lastName: s }, { businessName: s }, { reference: s }] } } },
          { lead: { is: { OR: [{ firstName: s }, { lastName: s }, { businessName: s }, { reference: s }] } } },
          { ticket: { is: { OR: [{ reference: s }, { subject: s }] } } },
        ],
      });
    }
    const where: Prisma.CustomerDocumentWhereInput = { AND: and };
    const orderBy: Prisma.CustomerDocumentOrderByWithRelationInput[] =
      input.view === "expiring" ? [{ expiresAt: "asc" }] : input.view === "retention_due" ? [{ retainUntil: "asc" }] : input.view === "pending" ? [{ createdAt: "asc" }] : [{ createdAt: "desc" }];
    const [rows, total] = await Promise.all([
      ctx.prisma.customerDocument.findMany({ where, include: documentInclude, orderBy, ...page(input) }),
      ctx.prisma.customerDocument.count({ where }),
    ]);
    const now = new Date();
    return { items: rows.map((d) => toDocumentItem(d, ctx.user, now)), total, page: input.page, pageSize: input.pageSize };
  }),

  /** One document, every version in its chain, and its history from the audit log. */
  get: read.input(byIdSchema).query(async ({ ctx, input }) => {
    const d = await findDocument(ctx, input.id);
    // Walk the version chain both ways (chains are short: one per re-upload).
    const chain = [d];
    let back = d.replacesId;
    while (back && chain.length < 50) {
      const prev = await ctx.prisma.customerDocument.findFirst({ where: { id: back, organizationId: ctx.user.organizationId }, include: documentInclude });
      if (!prev) break;
      chain.push(prev);
      back = prev.replacesId;
    }
    let forward = d.replacedBy?.id;
    while (forward && chain.length < 50) {
      const next = await ctx.prisma.customerDocument.findFirst({ where: { id: forward, organizationId: ctx.user.organizationId }, include: documentInclude });
      if (!next) break;
      chain.unshift(next);
      forward = next.replacedBy?.id;
    }
    const history = await ctx.prisma.auditEvent.findMany({
      where: { organizationId: ctx.user.organizationId, entityType: "CustomerDocument", entityId: d.id },
      select: { id: true, action: true, occurredAt: true, severity: true, before: true, after: true, metadata: true, actor: { select: { firstName: true, lastName: true } } },
      orderBy: { occurredAt: "asc" },
      take: 200,
    });
    const now = new Date();
    return {
      document: toDocumentItem(d, ctx.user, now),
      versions: chain.sort((a, b) => b.version - a.version).map((v) => toDocumentItem(v, ctx.user, now)),
      scanDetail: d.scanStatus === "INFECTED" || d.scanStatus === "FAILED" ? d.scanDetail : null,
      history: history.map((h) => ({
        id: h.id,
        action: h.action,
        createdAt: h.occurredAt,
        severity: h.severity,
        actor: h.actor ? `${h.actor.firstName.trim()} ${h.actor.lastName.trim()}` : "System",
        before: h.before as Record<string, unknown> | null,
        after: h.after as Record<string, unknown> | null,
        metadata: h.metadata as Record<string, unknown> | null,
      })),
    };
  }),

  /** Issues a short-lived link. A mutation so each issue is deliberate and audited. */
  downloadUrl: read.input(byIdSchema).mutation(async ({ ctx, input }) => {
    const d = await findDocument(ctx, input.id);
    if (d.disposedAt) bad("This file has been deleted.");
    if (d.scanStatus !== "CLEAN") bad(d.scanStatus === "INFECTED" ? "This file was blocked by the virus scan." : "The file can be downloaded once its virus scan has finished.");
    const url = await storage.signedGetUrl(d.storageKey, { documentId: d.id, filename: d.originalFilename, contentType: d.mimeType, ttlSeconds: DOCUMENT_DOWNLOAD_TTL_SECONDS });
    await audit(ctx, { action: "document.downloaded", entityType: "CustomerDocument", entityId: d.id });
    return { url, expiresAt: new Date(Date.now() + DOCUMENT_DOWNLOAD_TTL_SECONDS * 1000), filename: d.originalFilename };
  }),

  update: manage.input(documentUpdateSchema).mutation(async ({ ctx, input }) => {
    const d = await findDocument(ctx, input.id);
    if (d.archivedAt || d.disposedAt) bad(NOT_LIVE);
    if (input.category !== undefined && input.category !== d.category && !(await documentTypes(ctx.prisma, ctx.user.organizationId)).includes(input.category)) {
      bad("Choose a document type from the list.");
    }
    const dateKey = (v: Date | null | undefined) => (v ? v.toISOString().slice(0, 10) : null);
    const data: Prisma.CustomerDocumentUpdateInput = {};
    const before: Record<string, string | null> = {};
    const after: Record<string, string | null> = {};
    if (input.category !== undefined && input.category !== d.category) {
      data.category = input.category;
      before.category = d.category;
      after.category = input.category;
    }
    if (input.description !== undefined && (input.description || null) !== d.description) {
      data.description = input.description || null;
      before.description = d.description;
      after.description = input.description || null;
    }
    if (input.expiresAt !== undefined && dateKey(input.expiresAt) !== dateKey(d.expiresAt)) {
      data.expiresAt = input.expiresAt;
      before.expiresAt = dateKey(d.expiresAt);
      after.expiresAt = dateKey(input.expiresAt);
    }
    if (Object.keys(data).length === 0) return toDocumentItem(d, ctx.user);
    // A verified document whose type or expiry changes must be checked again; a new expiry also revives an EXPIRED one.
    const needsRecheck = (("category" in after || "expiresAt" in after) && d.status === "VERIFIED") || ("expiresAt" in after && d.status === "EXPIRED");
    if (needsRecheck) {
      data.status = "PENDING_VERIFICATION";
      data.verifiedBy = { disconnect: true };
      data.verifiedAt = null;
      before.status = d.status;
      after.status = "PENDING_VERIFICATION";
    }
    const updated = await ctx.prisma.$transaction(async (tx) => {
      const u = await tx.customerDocument.update({ where: { id: d.id }, data, include: documentInclude });
      await audit(ctx, { action: "document.updated", entityType: "CustomerDocument", entityId: d.id, before, after }, tx);
      return u;
    });
    return toDocumentItem(updated, ctx.user);
  }),

  verify: verifier.input(documentVerifySchema).mutation(async ({ ctx, input }) => {
    const d = await findDocument(ctx, input.id);
    assertCheckable(ctx, d);
    const updated = await ctx.prisma.$transaction(async (tx) => {
      const r = await tx.customerDocument.updateMany({
        where: { id: d.id, status: "PENDING_VERIFICATION" },
        data: { status: "VERIFIED", verifiedById: ctx.user.id, verifiedAt: new Date(), rejectionReason: null },
      });
      if (r.count !== 1) bad("Someone else has just checked this document. Refresh to see the result.");
      await audit(ctx, { action: "document.verified", entityType: "CustomerDocument", entityId: d.id, before: { status: d.status }, after: { status: "VERIFIED" } }, tx);
      return tx.customerDocument.findUniqueOrThrow({ where: { id: d.id }, include: documentInclude });
    });
    return toDocumentItem(updated, ctx.user);
  }),

  reject: verifier.input(documentRejectSchema).mutation(async ({ ctx, input }) => {
    const d = await findDocument(ctx, input.id);
    assertCheckable(ctx, d);
    const status = input.requestResubmission ? "REQUIRES_RESUBMISSION" : "REJECTED";
    const updated = await ctx.prisma.$transaction(async (tx) => {
      const r = await tx.customerDocument.updateMany({
        where: { id: d.id, status: "PENDING_VERIFICATION" },
        data: { status, verifiedById: ctx.user.id, verifiedAt: new Date(), rejectionReason: input.reason },
      });
      if (r.count !== 1) bad("Someone else has just checked this document. Refresh to see the result.");
      const event = await audit(
        ctx,
        { action: "document.rejected", entityType: "CustomerDocument", entityId: d.id, before: { status: d.status }, after: { status }, metadata: { reason: input.reason, requestResubmission: input.requestResubmission } },
        tx,
      );
      await notify(tx, {
        organizationId: ctx.user.organizationId,
        type: "document.rejected",
        userIds: [d.uploadedById],
        actorUserId: ctx.user.id,
        title: input.requestResubmission ? `A ${d.category} you uploaded needs a new copy` : `A ${d.category} you uploaded was rejected`,
        body: `${d.originalFilename}: ${input.reason}`,
        actionUrl: `/documents/${d.id}`,
        entity: { type: "CustomerDocument", id: d.id },
        eventKey: event.id,
      });
      await publishDocumentRejectedEvent(tx, d.id, input.requestResubmission, event.id, ctx.user.id);
      return tx.customerDocument.findUniqueOrThrow({ where: { id: d.id }, include: documentInclude });
    });
    return toDocumentItem(updated, ctx.user);
  }),

  archive: manage.input(documentArchiveSchema).mutation(async ({ ctx, input }) => {
    const d = await findDocument(ctx, input.id);
    if (d.archivedAt || d.disposedAt) bad("This document is already archived.");
    const updated = await ctx.prisma.$transaction(async (tx) => {
      const u = await tx.customerDocument.update({ where: { id: d.id }, data: { status: "ARCHIVED", archivedAt: new Date() }, include: documentInclude });
      await audit(ctx, { action: "document.archived", entityType: "CustomerDocument", entityId: d.id, before: { status: d.status }, after: { status: "ARCHIVED" }, metadata: { reason: input.reason } }, tx);
      return u;
    });
    return toDocumentItem(updated, ctx.user);
  }),

  /** Permanently deletes the file after its retention date. The row stays as the record. */
  dispose: disposer.input(documentDisposeSchema).mutation(async ({ ctx, input }) => {
    const d = await findDocument(ctx, input.id);
    if (d.disposedAt) bad("This file has already been deleted.");
    if (!d.retainUntil || d.retainUntil >= todayUtc()) bad("This document is still within its retention period and can't be deleted.");
    // Mark first so a storage failure can't leave a live row pointing at a missing file.
    const updated = await ctx.prisma.$transaction(async (tx) => {
      const u = await tx.customerDocument.update({
        where: { id: d.id },
        data: { disposedAt: new Date(), disposedById: ctx.user.id, ...(d.archivedAt ? {} : { archivedAt: new Date(), status: "ARCHIVED" }) },
        include: documentInclude,
      });
      await audit(
        ctx,
        { action: "document.disposed", entityType: "CustomerDocument", entityId: d.id, severity: "WARNING", before: { status: d.status }, metadata: { reason: input.reason, retainUntil: d.retainUntil?.toISOString().slice(0, 10) ?? null } },
        tx,
      );
      return u;
    });
    await storage.delete(d.storageKey);
    return toDocumentItem(updated, ctx.user);
  }),

  /** Retries a failed virus scan now (failed scans also retry automatically during the first day). */
  rescan: manage.input(byIdSchema).mutation(async ({ ctx, input }) => {
    const d = await findDocument(ctx, input.id);
    if (d.disposedAt) bad("This file has been deleted.");
    if (d.scanStatus !== "FAILED") bad("Only documents whose scan failed can be scanned again.");
    await ctx.prisma.customerDocument.update({ where: { id: d.id }, data: { scanStatus: "PENDING", scanDetail: "Scanning…" } });
    await scanOne(d.id);
    return toDocumentItem(await ctx.prisma.customerDocument.findUniqueOrThrow({ where: { id: d.id }, include: documentInclude }), ctx.user);
  }),

  updateRetention: settings.input(documentRetentionSchema).mutation(async ({ ctx, input }) => {
    const before = await getRetentionYears(ctx.prisma, ctx.user.organizationId);
    await ctx.prisma.$transaction(async (tx) => {
      await tx.systemSetting.upsert({
        where: { organizationId_key: { organizationId: ctx.user.organizationId, key: RETENTION_KEY } },
        update: { value: input.retentionYears },
        create: { organizationId: ctx.user.organizationId, key: RETENTION_KEY, value: input.retentionYears, description: "Years documents are kept after the customer relationship ends" },
      });
      await audit(ctx, { action: "settings.document_retention_updated", entityType: "SystemSetting", before: { retentionYears: before }, after: { retentionYears: input.retentionYears } }, tx);
    });
    return { retentionYears: input.retentionYears };
  }),
});

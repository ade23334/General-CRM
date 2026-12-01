import { createHash, randomUUID } from "node:crypto";
import { Readable, Transform } from "node:stream";
import { Router, type Request, type Response } from "express";
import { Prisma } from "@prisma/client";
import { DOCUMENT_MAX_BYTES, documentUploadMetaSchema } from "@mfcrm/contracts";
import { audit } from "../../lib/audit.js";
import { prisma } from "../../lib/prisma.js";
import { branchScope } from "../../lib/scope.js";
import { resolveSessionUser } from "../auth/session.js";
import { ticketScope } from "../support/support.service.js";
import { detectMimeType, documentInclude, documentScope, documentTypes, toDocumentItem } from "./documents.service.js";
import { contentDisposition, documentStorageKey, storage, verifyLocalDownload } from "./storage.js";

/**
 * File transfer for Documents, outside tRPC because files don't fit its JSON transport.
 * Contract: docs/api-contracts.md §4.1 (upload) and §4.3 (local signed download).
 */
export const documentsHttpRouter = Router();

/** Room for the multipart boundaries and the "meta" field on top of the file itself. */
const FORM_OVERHEAD = 64 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class TooLarge extends Error {}

function fail(res: Response, status: number, code: string, message: string, fieldErrors?: Record<string, string[] | undefined>) {
  res.status(status).json({ error: { code, message, correlationId: res.locals.correlationId, ...(fieldErrors ? { fieldErrors } : {}) } });
}

/** Parses the multipart body with the platform's FormData parser, stopping at the size limit. */
async function readForm(req: Request) {
  const limit = DOCUMENT_MAX_BYTES + FORM_OVERHEAD;
  if (Number(req.get("content-length") ?? 0) > limit) throw new TooLarge();
  let seen = 0;
  const counter = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      seen += chunk.length;
      cb(seen > limit ? new TooLarge() : null, chunk);
    },
  });
  req.on("error", (err) => counter.destroy(err));
  const body = Readable.toWeb(req.pipe(counter)) as ReadableStream<Uint8Array>;
  const request = new Request("http://upload.local/", {
    method: "POST",
    headers: { "content-type": req.get("content-type") ?? "" },
    body,
    duplex: "half",
  } as RequestInit);
  try {
    return await request.formData();
  } catch (err) {
    if (seen > limit || err instanceof TooLarge || (err as Error).cause instanceof TooLarge) throw new TooLarge();
    throw err;
  }
}

documentsHttpRouter.post("/", async (req, res) => {
  const user = await resolveSessionUser(req);
  if (!user) return fail(res, 401, "UNAUTHORIZED", "Sign in to upload documents.");
  if (!user.permissions.includes("documents.manage")) return fail(res, 403, "FORBIDDEN", "You don't have permission to upload documents.");
  if (!req.is("multipart/form-data")) return fail(res, 400, "BAD_REQUEST", "Send the file as multipart/form-data.");

  let form: FormData;
  try {
    form = await readForm(req);
  } catch (err) {
    if (err instanceof TooLarge) return fail(res, 413, "FILE_TOO_LARGE", "The file is larger than 10 MB.");
    return fail(res, 400, "BAD_REQUEST", "The upload could not be read. Try again.");
  }

  let metaJson: unknown;
  try {
    metaJson = JSON.parse(String(form.get("meta") ?? "{}"));
  } catch {
    return fail(res, 400, "VALIDATION_ERROR", "The document details are not valid JSON.");
  }
  const meta = documentUploadMetaSchema.safeParse(metaJson);
  if (!meta.success) {
    const flat = meta.error.flatten();
    return fail(res, 400, "VALIDATION_ERROR", meta.error.issues[0]?.message ?? "Check the document details.", flat.fieldErrors);
  }
  const input = meta.data;

  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return fail(res, 400, "VALIDATION_ERROR", "Choose a file to upload.", { file: ["Choose a file to upload."] });
  if (file.size > DOCUMENT_MAX_BYTES) return fail(res, 413, "FILE_TOO_LARGE", "The file is larger than 10 MB.");
  const bytes = Buffer.from(await file.arrayBuffer());
  const mimeType = detectMimeType(bytes);
  if (!mimeType) return fail(res, 415, "UNSUPPORTED_FILE_TYPE", "Only PDF, JPEG and PNG files can be uploaded.");

  if (!(await documentTypes(prisma, user.organizationId)).includes(input.category)) {
    return fail(res, 400, "VALIDATION_ERROR", "Choose a document type from the list.", { category: ["Choose a document type from the list."] });
  }

  // Owner: the record being replaced decides it; otherwise the given customer, lead or ticket (in scope).
  let owner: { customerId: string | null; leadId: string | null; ticketId: string | null; branchId: string | null };
  let replaces: { id: string; version: number; status: string } | null = null;
  if (input.replacesId) {
    const old = await prisma.customerDocument.findFirst({
      where: { AND: [{ id: input.replacesId }, documentScope(user)] },
      select: { id: true, version: true, status: true, customerId: true, leadId: true, ticketId: true, branchId: true, disposedAt: true, replacedBy: { select: { id: true } } },
    });
    if (!old || old.disposedAt) return fail(res, 404, "NOT_FOUND", "The document being replaced was not found.");
    if (old.replacedBy) return fail(res, 409, "CONFLICT", "That document has already been replaced. Replace the newest version instead.");
    owner = { customerId: old.customerId, leadId: old.leadId, ticketId: old.ticketId, branchId: old.branchId };
    replaces = old;
  } else if (input.customerId) {
    const c = await prisma.customer.findFirst({ where: { id: input.customerId, deletedAt: null, ...branchScope(user) }, select: { id: true, branchId: true } });
    if (!c) return fail(res, 404, "NOT_FOUND", "Customer not found.");
    owner = { customerId: c.id, leadId: null, ticketId: null, branchId: c.branchId };
  } else if (input.leadId) {
    const l = await prisma.lead.findFirst({ where: { id: input.leadId, deletedAt: null, ...branchScope(user) }, select: { id: true, branchId: true } });
    if (!l) return fail(res, 404, "NOT_FOUND", "Lead not found.");
    owner = { customerId: null, leadId: l.id, ticketId: null, branchId: l.branchId };
  } else {
    const t = await prisma.supportTicket.findFirst({ where: { AND: [{ id: input.ticketId }, ticketScope(user)] }, select: { id: true, branchId: true, customerId: true } });
    if (!t) return fail(res, 404, "NOT_FOUND", "Ticket not found.");
    owner = { customerId: null, leadId: null, ticketId: t.id, branchId: t.branchId };
  }

  const id = randomUUID();
  const storageKey = documentStorageKey(user.organizationId, id);
  const originalFilename = (file.name || "document").replace(/[\u0000-\u001f\u007f/\\]/g, "_").slice(0, 200);
  await storage.put(storageKey, bytes, mimeType);

  const ctx = { prisma, req, user, correlationId: res.locals.correlationId as string };
  try {
    const created = await prisma.$transaction(async (tx) => {
      if (replaces) {
        await tx.customerDocument.update({ where: { id: replaces.id }, data: { status: "ARCHIVED", archivedAt: new Date() } });
        await audit(ctx, { action: "document.archived", entityType: "CustomerDocument", entityId: replaces.id, before: { status: replaces.status }, metadata: { reason: "Replaced by a new version", replacedById: id } }, tx);
      }
      const doc = await tx.customerDocument.create({
        data: {
          id,
          organizationId: user.organizationId,
          ...owner,
          uploadedById: user.id,
          category: input.category,
          description: input.description ?? null,
          originalFilename,
          storageKey,
          mimeType,
          sizeBytes: BigInt(bytes.length),
          checksumSha256: createHash("sha256").update(bytes).digest("hex"),
          expiresAt: input.expiresAt ?? null,
          version: replaces ? replaces.version + 1 : 1,
          replacesId: replaces?.id ?? null,
        },
        include: documentInclude,
      });
      await audit(
        ctx,
        {
          action: "document.uploaded",
          entityType: "CustomerDocument",
          entityId: id,
          after: { category: doc.category, customerId: doc.customerId, leadId: doc.leadId, ticketId: doc.ticketId, mimeType, sizeBytes: bytes.length, version: doc.version, replacesId: doc.replacesId },
        },
        tx,
      );
      return doc;
    });
    res.status(201).json({ document: toDocumentItem(created, user) });
  } catch (err) {
    await storage.delete(storageKey).catch(() => undefined);
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return fail(res, 409, "CONFLICT", "That document has just been replaced by someone else. Refresh and try again.");
    }
    throw err;
  }
});

/** Development storage only: the signed link issued by documents.downloadUrl (no session needed while valid). */
documentsHttpRouter.get("/file/:id", async (req, res) => {
  const { id } = req.params;
  const exp = Number(req.query.exp);
  const sig = typeof req.query.sig === "string" ? req.query.sig : "";
  if (!UUID.test(id) || !verifyLocalDownload(id, exp, sig)) {
    res.status(403).type("text/plain").send("This download link is invalid or has expired. Go back and download the document again.");
    return;
  }
  const d = await prisma.customerDocument.findUnique({ where: { id }, select: { storageKey: true, mimeType: true, originalFilename: true, scanStatus: true, disposedAt: true } });
  if (!d || d.scanStatus !== "CLEAN" || d.disposedAt) {
    res.status(404).type("text/plain").send("Document not available.");
    return;
  }
  const file = await storage.get(d.storageKey);
  res.set({
    "Content-Type": d.mimeType,
    "Content-Length": String(file.length),
    "Content-Disposition": contentDisposition(d.originalFilename),
    "Cache-Control": "no-store",
    "Content-Security-Policy": "default-src 'none'",
    "X-Content-Type-Options": "nosniff",
  });
  res.send(file);
});

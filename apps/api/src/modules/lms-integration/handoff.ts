import { randomBytes } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { LMS_HANDOFF_MAX_ATTEMPTS, type LmsApplicationPayload, type LmsWebhookEvent } from "@mfcrm/contracts";
import { env } from "../../config/env.js";
import { prisma as defaultPrisma } from "../../lib/prisma.js";
import { fullName } from "../../lib/records.js";
import { decryptIdentifier, maskIdentifier } from "../customers/identifiers.js";
import { notify } from "../notifications/notifications.service.js";
import { registerDispatcherTask } from "../omnichannel/dispatcher.js";
import { LMS_SOURCE } from "./lms.service.js";
import { signLmsPayload } from "./webhook.js";

/**
 * Hand-off of a won opportunity to the LMS as a loan application.
 *
 * Delivery is durable and idempotent: the application row is the queue (delivery QUEUED/RETRYING +
 * nextAttemptAt), rows are claimed with FOR UPDATE SKIP LOCKED and a lease, and every request carries
 * X-Idempotency-Key = the application id, so a retry after a lost response can't create a second
 * application in the LMS. The LMS reports progress back through the signed webhook (application.updated).
 */

type Db = PrismaClient | Prisma.TransactionClient;
const LEASE = "2 minutes";
const TIMEOUT_MS = 20_000;

/** 1 min, 5 min, 15 min, 1 h, 3 h between attempts. */
export const handoffBackoffMs = (attempt: number) => [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000, 3 * 60 * 60_000][attempt - 1] ?? 3 * 60 * 60_000;

/** A failure the LMS told us won't go away by retrying (e.g. it rejected the data). */
export class PermanentHandoffError extends Error {}

export interface HandoffResult {
  externalApplicationId: string;
  status?: string;
}
export type HandoffSender = (payload: LmsApplicationPayload, idempotencyKey: string) => Promise<HandoffResult>;

/** Accepts every application locally; for development and demos. */
export const sandboxSender: HandoffSender = async () => ({ externalApplicationId: `SBX-${randomBytes(4).toString("hex").toUpperCase()}`, status: "received" });

/**
 * POSTs the application to LMS_APPLICATION_URL, signed like the inbound webhook:
 *   X-CRM-Timestamp: unix seconds, X-CRM-Signature: sha256=HMAC(LMS_OUTBOUND_SECRET, "<timestamp>.<body>").
 * 2xx with {"applicationId": "..."} = accepted. 4xx (except 408/409/429) = permanent; anything else = retry.
 */
export const httpSender: HandoffSender = async (payload, idempotencyKey) => {
  const body = JSON.stringify(payload);
  const timestamp = String(Math.floor(Date.now() / 1000));
  let res: Response;
  try {
    res = await fetch(env.LMS_APPLICATION_URL!, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CRM-Timestamp": timestamp,
        "X-CRM-Signature": `sha256=${signLmsPayload(env.LMS_OUTBOUND_SECRET!, timestamp, body)}`,
        "X-Idempotency-Key": idempotencyKey,
      },
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw new Error(`Couldn't reach the LMS (${(err as Error).name === "TimeoutError" ? "timed out" : "network error"})`);
  }
  const text = await res.text().catch(() => "");
  if (!res.ok) {
    // Only the status code and a short, generic reason: the response may echo personal data.
    const retryable = res.status >= 500 || [408, 409, 429].includes(res.status);
    const reason = parseLmsError(text);
    const message = `LMS answered ${res.status}${reason ? `: ${reason}` : ""}`;
    throw retryable ? new Error(message) : new PermanentHandoffError(message);
  }
  let json: { applicationId?: unknown; status?: unknown };
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error("LMS accepted but didn't return JSON");
  }
  if (typeof json.applicationId !== "string" || !json.applicationId.trim()) throw new Error("LMS response has no applicationId");
  return { externalApplicationId: json.applicationId.trim().slice(0, 100), status: typeof json.status === "string" ? json.status.slice(0, 50) : undefined };
};

/** The LMS may explain a rejection in {"error": "..."}; keep it short. */
function parseLmsError(text: string) {
  try {
    const e = (JSON.parse(text) as { error?: unknown }).error;
    return typeof e === "string" ? e.replace(/\s+/g, " ").slice(0, 200) : null;
  } catch {
    return null;
  }
}

export function defaultSender(): HandoffSender | null {
  return env.LMS_HANDOFF_MODE === "http" ? httpSender : env.LMS_HANDOFF_MODE === "sandbox" ? sandboxSender : null;
}

/** Everything the LMS needs, read fresh at send time. `redacted` is the copy kept in the CRM. */
export async function buildPayload(db: Db, applicationId: string): Promise<{ payload: LmsApplicationPayload; redacted: LmsApplicationPayload }> {
  const app = await db.lmsApplication.findUniqueOrThrow({
    where: { id: applicationId },
    include: {
      branch: { select: { code: true, name: true } },
      customer: {
        include: {
          identifiers: { select: { type: true, encryptedValue: true, issuingCountry: true } },
          lmsLink: { select: { externalCustomerId: true } },
          documents: {
            where: { status: "VERIFIED", archivedAt: null, disposedAt: null },
            select: { category: true, originalFilename: true, verifiedAt: true },
            orderBy: { createdAt: "asc" },
          },
        },
      },
      opportunity: {
        include: {
          service: { select: { code: true, name: true, category: true } },
          owner: { select: { firstName: true, lastName: true, email: true } },
          lead: { select: { requestedTermMonths: true, loanPurpose: { select: { label: true } } } },
        },
      },
    },
  });
  const o = app.opportunity;
  const c = app.customer;
  if (!o.service) throw new PermanentHandoffError("The opportunity has no product (service)");
  if (!o.estimatedValue) throw new PermanentHandoffError("The opportunity has no amount");

  const base = {
    applicationId: app.id,
    submittedAt: (app.submittedAt ?? app.createdAt).toISOString(),
    opportunity: {
      reference: o.reference,
      name: o.name,
      amount: o.estimatedValue.toFixed(2),
      currency: o.currency ?? "ZMW",
      termMonths: o.lead?.requestedTermMonths ?? null,
      purpose: o.lead?.loanPurpose?.label ?? null,
    },
    product: { code: o.service.code, name: o.service.name, category: o.service.category },
    branch: app.branch,
    officer: o.owner ? { name: fullName(o.owner), email: o.owner.email } : null,
    documents: c.documents.map((d) => ({ category: d.category, filename: d.originalFilename, verifiedAt: d.verifiedAt?.toISOString() ?? null })),
  };
  const customer = (reveal: boolean): LmsApplicationPayload["customer"] => ({
    reference: c.reference,
    externalCustomerId: c.lmsLink?.externalCustomerId ?? null,
    type: c.customerType,
    firstName: c.firstName,
    middleName: c.middleName,
    lastName: c.lastName,
    businessName: c.businessName,
    dateOfBirth: c.dateOfBirth ? c.dateOfBirth.toISOString().slice(0, 10) : null,
    phone: c.primaryPhone,
    email: c.primaryEmail,
    identifiers: c.identifiers.map((i) => ({
      type: i.type,
      value: reveal ? decryptIdentifier(i.encryptedValue) : maskIdentifier(i.encryptedValue),
      issuingCountry: i.issuingCountry,
    })),
  });
  return { payload: { ...base, customer: customer(true) }, redacted: { ...base, customer: customer(false) } };
}

/** Claims due applications (several API instances can run this safely). */
async function claimDue(db: PrismaClient, limit = 10): Promise<string[]> {
  const rows = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
    UPDATE "crm"."LmsApplication" SET delivery = 'SENDING', "nextAttemptAt" = now() + ${Prisma.raw(`interval '${LEASE}'`)}, "updatedAt" = now()
    WHERE id IN (
      SELECT id FROM "crm"."LmsApplication"
      WHERE (delivery IN ('QUEUED', 'RETRYING') AND ("nextAttemptAt" IS NULL OR "nextAttemptAt" <= now()))
         -- A crashed sender leaves SENDING behind; take it back once the lease is over.
         OR (delivery = 'SENDING' AND "nextAttemptAt" <= now())
      ORDER BY "createdAt"
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id`);
  return rows.map((r) => r.id);
}

/** Sends one application now. Records the outcome on the row; never throws for delivery failures. */
export async function deliverApplication(db: Db, applicationId: string, sender: HandoffSender) {
  const app = await db.lmsApplication.findUniqueOrThrow({
    where: { id: applicationId },
    select: { id: true, organizationId: true, attempts: true, delivery: true, submittedById: true, opportunityId: true, opportunity: { select: { ownerId: true, reference: true } } },
  });
  if (app.delivery === "SUBMITTED") return app.delivery;
  const attempt = app.attempts + 1;
  try {
    const { payload, redacted } = await buildPayload(db, app.id);
    const result = await sender(payload, app.id);
    await db.lmsApplication.update({
      where: { id: app.id },
      data: {
        delivery: "SUBMITTED",
        attempts: attempt,
        nextAttemptAt: null,
        lastError: null,
        externalApplicationId: result.externalApplicationId,
        lmsStatus: result.status ?? "received",
        lmsStatusAt: new Date(),
        payloadRedacted: redacted as unknown as Prisma.InputJsonValue,
      },
    });
    await systemAudit(db, app.organizationId, "lms.application.submitted", app.id, "INFO", { attempt, externalApplicationId: result.externalApplicationId, opportunityId: app.opportunityId });
    return "SUBMITTED" as const;
  } catch (err) {
    const permanent = err instanceof PermanentHandoffError;
    const message = err instanceof Error ? err.message.slice(0, 300) : "Send failed";
    const giveUp = permanent || attempt >= LMS_HANDOFF_MAX_ATTEMPTS;
    await db.lmsApplication.update({
      where: { id: app.id },
      data: { delivery: giveUp ? "FAILED" : "RETRYING", attempts: attempt, lastError: message, nextAttemptAt: giveUp ? null : new Date(Date.now() + handoffBackoffMs(attempt)) },
    });
    // Log ids and the reason only: payloads hold personal data.
    console.warn({ msg: "LMS hand-off failed", applicationId: app.id, attempt, permanent, error: message });
    if (giveUp) {
      await systemAudit(db, app.organizationId, "lms.application.failed", app.id, "HIGH", { attempt, error: message, opportunityId: app.opportunityId });
      await notify(db, {
        organizationId: app.organizationId,
        type: "lms.application_updated",
        userIds: [app.submittedById, app.opportunity.ownerId],
        title: "A loan application couldn't be sent to the LMS",
        body: `${app.opportunity.reference}: ${message}. Fix the cause and use "Try again" on the opportunity.`,
        actionUrl: `/opportunities/${app.opportunityId}`,
        entity: { type: "Opportunity", id: app.opportunityId },
        eventKey: `${app.id}:failed:${attempt}`,
      });
    }
    return giveUp ? ("FAILED" as const) : ("RETRYING" as const);
  }
}

function systemAudit(db: Db, organizationId: string, action: string, entityId: string, severity: "INFO" | "HIGH", metadata: Prisma.InputJsonValue) {
  return db.auditEvent.create({ data: { organizationId, action, entityType: "LmsApplication", entityId, severity, metadata } });
}

/** One pass of the background sender. Registered as a dispatcher task (see server.ts). */
export async function runHandoffBatch(db: PrismaClient = defaultPrisma, sender = defaultSender()) {
  if (!sender) return 0;
  const ids = await claimDue(db);
  for (const id of ids) await deliverApplication(db, id, sender).catch((err) => console.error({ msg: "LMS hand-off crashed", applicationId: id, error: (err as Error).message }));
  return ids.length;
}

type ApplicationUpdate = Extract<LmsWebhookEvent, { eventType: "application.updated" }>["data"];

/** Notable LMS statuses worth telling the officer about. */
const NOTIFY_STATUSES = new Set(["approved", "declined", "rejected", "disbursed", "withdrawn", "more_information_required"]);

/**
 * Applies an application.updated event: mirrors the LMS status (ignoring out-of-order events) and, when
 * the LMS names its customer id, links the CRM customer so loan snapshots match from then on.
 */
export async function applyApplicationUpdate(tx: Prisma.TransactionClient, organizationId: string, data: ApplicationUpdate) {
  const app = await tx.lmsApplication.findFirst({
    where: { id: data.applicationId, organizationId },
    include: { opportunity: { select: { id: true, reference: true, ownerId: true } } },
  });
  if (!app) throw new Error(`No CRM application ${data.applicationId}`);
  if (app.externalApplicationId && app.externalApplicationId !== data.externalApplicationId) {
    throw new Error("externalApplicationId doesn't match the application the LMS accepted");
  }
  const at = new Date(data.sourceUpdatedAt);
  if (app.lmsStatusAt && app.lmsStatusAt > at) return { ignored: "older than current status" as const };

  const status = data.status.toLowerCase();
  await tx.lmsApplication.update({
    where: { id: app.id },
    data: {
      externalApplicationId: data.externalApplicationId,
      lmsStatus: status,
      lmsStatusReason: data.statusReason ?? null,
      lmsStatusAt: at,
      // The LMS reporting on it proves it has it, even if our own request's response was lost.
      ...(app.delivery !== "SUBMITTED" ? { delivery: "SUBMITTED" as const, nextAttemptAt: null, lastError: null } : {}),
    },
  });

  if (data.externalCustomerId) {
    const existing = await tx.lmsCustomerLink.findUnique({ where: { customerId: app.customerId } });
    if (!existing) {
      await tx.lmsCustomerLink.create({
        data: { organizationId, customerId: app.customerId, externalCustomerId: data.externalCustomerId, sourceSystem: LMS_SOURCE, syncStatus: "PENDING" },
      });
    } else if (existing.externalCustomerId !== data.externalCustomerId) {
      // Never silently re-point an existing link: that would move someone's loans onto another customer.
      await tx.auditEvent.create({
        data: {
          organizationId,
          action: "lms.application.customer_mismatch",
          entityType: "LmsApplication",
          entityId: app.id,
          severity: "HIGH",
          metadata: { linkedExternalCustomerId: existing.externalCustomerId, reportedExternalCustomerId: data.externalCustomerId },
        },
      });
    }
  }

  await tx.auditEvent.create({
    data: { organizationId, action: "lms.application.status_changed", entityType: "LmsApplication", entityId: app.id, metadata: { from: app.lmsStatus, to: status } },
  });
  if (NOTIFY_STATUSES.has(status) && status !== app.lmsStatus) {
    await notify(tx, {
      organizationId,
      type: "lms.application_updated",
      userIds: [app.opportunity.ownerId, app.submittedById],
      title: `Loan application ${humanStatus(status)}`,
      body: `${app.opportunity.reference}: the LMS marked the application ${humanStatus(status)}${data.statusReason ? `. Reason: ${data.statusReason}` : ""}.`,
      actionUrl: `/opportunities/${app.opportunity.id}`,
      entity: { type: "Opportunity", id: app.opportunity.id },
      eventKey: `${app.id}:${status}:${data.sourceUpdatedAt}`,
    });
  }
  return { ignored: null };
}

export const humanStatus = (s: string) => s.replace(/_/g, " ");

// Every dispatcher tick: send applications that are due (new, or waiting to retry).
registerDispatcherTask("lms-handoff", async () => {
  await runHandoffBatch();
});

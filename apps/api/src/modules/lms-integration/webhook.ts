import { createHmac, timingSafeEqual } from "node:crypto";
import express, { type Request, type Response } from "express";
import type { Prisma } from "@prisma/client";
import { lmsWebhookEventSchema } from "@mfcrm/contracts";
import { env } from "../../config/env.js";
import { prisma } from "../../lib/prisma.js";
import { isUniqueViolation } from "../../lib/records.js";
import { LMS_SOURCE, processEvent } from "./lms.service.js";

const MAX_CLOCK_SKEW_S = 5 * 60;

/** HMAC-SHA256 over "<timestamp>.<raw body>", hex encoded. Exported for the dev script and tests. */
export function signLmsPayload(secret: string, timestamp: string, rawBody: Buffer | string) {
  return createHmac("sha256", secret).update(`${timestamp}.`).update(rawBody).digest("hex");
}

function verifySignature(timestamp: string, rawBody: Buffer, header: string) {
  const match = /^sha256=([0-9a-f]{64})$/i.exec(header.trim());
  if (!match) return false;
  const expected = Buffer.from(signLmsPayload(env.LMS_WEBHOOK_SECRET, timestamp, rawBody), "hex");
  const given = Buffer.from(match[1]!, "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

let organizationId: string | undefined;
async function lmsOrganizationId() {
  organizationId ??= (
    await prisma.organization.findUniqueOrThrow({ where: { code: env.LMS_ORGANIZATION_CODE }, select: { id: true } })
  ).id;
  return organizationId;
}

const reject = (res: Response, status: number, message: string) => res.status(status).json({ error: message });

async function handleWebhook(req: Request, res: Response) {
  const rawBody = req.body;
  if (!Buffer.isBuffer(rawBody)) return reject(res, 415, "Content-Type must be application/json");

  // 1. Authenticate before parsing anything.
  const timestamp = req.get("x-lms-timestamp") ?? "";
  const signature = req.get("x-lms-signature") ?? "";
  if (!/^\d{1,12}$/.test(timestamp) || !signature) return reject(res, 401, "Missing or invalid signature");
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > MAX_CLOCK_SKEW_S) return reject(res, 401, "Timestamp outside the allowed window");
  if (!verifySignature(timestamp, rawBody, signature)) return reject(res, 401, "Missing or invalid signature");

  const idempotencyKey = req.get("x-idempotency-key")?.trim() ?? "";
  if (!idempotencyKey || idempotencyKey.length > 200) return reject(res, 400, "X-Idempotency-Key header is required (max 200 characters)");

  // 2. Validate.
  let json: unknown;
  try {
    json = JSON.parse(rawBody.toString("utf8"));
  } catch {
    return reject(res, 400, "Body is not valid JSON");
  }
  const parsed = lmsWebhookEventSchema.safeParse(json);
  if (!parsed.success) {
    // Report field paths only, never the submitted values.
    const fields = parsed.error.issues.map((i) => i.path.join(".") || "(root)");
    return res.status(400).json({ error: "Payload failed validation", fields: [...new Set(fields)] });
  }

  // 3. Store (idempotent), then process.
  let eventId: string;
  try {
    const orgId = await lmsOrganizationId();
    const event = await prisma.integrationEvent.create({
      data: {
        organizationId: orgId,
        sourceSystem: LMS_SOURCE,
        direction: "INBOUND",
        eventType: parsed.data.eventType,
        idempotencyKey,
        externalEventId: parsed.data.eventId,
        payload: parsed.data as unknown as Prisma.InputJsonValue,
      },
      select: { id: true },
    });
    eventId = event.id;
  } catch (err) {
    if (isUniqueViolation(err)) return res.status(200).json({ status: "duplicate" });
    console.error({ msg: "Failed to store LMS webhook event", error: err instanceof Error ? err.name : "unknown" });
    return reject(res, 500, "Could not store event");
  }

  // Processing failures are recorded on the event for retry; the LMS doesn't need to resend.
  await processEvent(prisma, eventId).catch((err) =>
    console.error({ lmsEventId: eventId, msg: "LMS event processing crashed", error: err instanceof Error ? err.name : "unknown" }),
  );
  return res.status(202).json({ status: "accepted", eventId });
}

/** Mounted at POST /integrations/lms/webhook, before express.json so the raw bytes can be verified. */
export const lmsWebhookRouter = express.Router();
lmsWebhookRouter.post("/", express.raw({ type: "application/json", limit: "1mb" }), (req, res, next) => {
  handleWebhook(req, res).catch(next);
});

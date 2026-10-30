import { createHmac, timingSafeEqual } from "node:crypto";
import express, { Router, type Request, type Response } from "express";
import { z } from "zod";
import { env } from "../../config/env.js";
import { prisma } from "../../lib/prisma.js";
import { applyDeliveryStatus, recordInbound } from "./messaging.service.js";

/**
 * Provider callbacks (delivery reports and inbound messages). Mounted at /integrations/omnichannel,
 * outside /api and before express.json (WhatsApp signatures are over the raw body).
 * Logs never include message text or phone numbers.
 */

const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

let orgId: string | undefined;
async function organizationId() {
  orgId ??= (await prisma.organization.findUniqueOrThrow({ where: { code: env.OMNI_ORGANIZATION_CODE }, select: { id: true } })).id;
  return orgId;
}

/** Africa's Talking doesn't sign callbacks, so callback URLs carry ?token=OMNI_WEBHOOK_TOKEN. */
function requireToken(req: Request, res: Response) {
  if (!env.OMNI_WEBHOOK_TOKEN) {
    if (env.NODE_ENV === "production") {
      res.status(503).end();
      return false;
    }
    return true; // development without a token configured
  }
  const token = typeof req.query.token === "string" ? req.query.token : "";
  if (!safeEqual(token, env.OMNI_WEBHOOK_TOKEN)) {
    res.status(401).end();
    return false;
  }
  return true;
}

export const omnichannelWebhookRouter = Router();

// ---- Africa's Talking (form-encoded) ----
const urlencoded = express.urlencoded({ extended: false, limit: "64kb" });

const atDelivery = z.object({ id: z.string().min(1), status: z.string(), failureReason: z.string().optional() });
omnichannelWebhookRouter.post("/sms/africastalking/delivery", urlencoded, async (req, res) => {
  if (!requireToken(req, res)) return;
  const parsed = atDelivery.safeParse(req.body);
  if (!parsed.success) return void res.status(400).end();
  const s = parsed.data.status.toLowerCase();
  const status = s === "success" ? "DELIVERED" : ["failed", "rejected", "absentsubscriber", "expired"].includes(s) ? "FAILED" : s === "sent" || s === "buffered" ? "SENT" : null;
  if (status) await applyDeliveryStatus("africastalking", parsed.data.id, status, parsed.data.failureReason ?? parsed.data.status);
  res.status(200).end();
});

const atInbound = z.object({ from: z.string(), text: z.string().default(""), id: z.string().min(1), date: z.string().optional() });
omnichannelWebhookRouter.post("/sms/africastalking/inbound", urlencoded, async (req, res) => {
  if (!requireToken(req, res)) return;
  const parsed = atInbound.safeParse(req.body);
  if (!parsed.success) return void res.status(400).end();
  try {
    await recordInbound({
      organizationId: await organizationId(),
      channel: "SMS",
      from: parsed.data.from,
      body: parsed.data.text,
      provider: "africastalking",
      providerMessageId: parsed.data.id,
      receivedAt: parsed.data.date ? new Date(parsed.data.date) : undefined,
    });
    res.status(200).end();
  } catch (err) {
    console.error({ msg: "inbound SMS failed", error: (err as Error).message });
    res.status(500).end();
  }
});

// ---- WhatsApp Cloud API ----
omnichannelWebhookRouter.get("/whatsapp", (req, res) => {
  const mode = req.query["hub.mode"];
  const token = typeof req.query["hub.verify_token"] === "string" ? req.query["hub.verify_token"] : "";
  if (mode === "subscribe" && env.WHATSAPP_VERIFY_TOKEN && safeEqual(token, env.WHATSAPP_VERIFY_TOKEN)) {
    res.status(200).send(String(req.query["hub.challenge"] ?? ""));
    return;
  }
  res.status(403).end();
});

interface WhatsAppPayload {
  entry?: {
    changes?: {
      value?: {
        messages?: { from: string; id: string; timestamp?: string; type: string; text?: { body: string }; button?: { text: string }; interactive?: { button_reply?: { title: string } } }[];
        statuses?: { id: string; status: string; errors?: { title?: string; code?: number }[] }[];
      };
    }[];
  }[];
}

omnichannelWebhookRouter.post("/whatsapp", express.raw({ type: "application/json", limit: "1mb" }), async (req, res) => {
  if (env.COMMS_WHATSAPP_PROVIDER !== "meta" || !env.WHATSAPP_APP_SECRET) return void res.status(404).end();
  const raw = req.body instanceof Buffer ? req.body : Buffer.alloc(0);
  const expected = `sha256=${createHmac("sha256", env.WHATSAPP_APP_SECRET).update(raw).digest("hex")}`;
  if (!safeEqual(req.get("x-hub-signature-256") ?? "", expected)) return void res.status(401).end();

  let payload: WhatsAppPayload;
  try {
    payload = JSON.parse(raw.toString("utf8")) as WhatsAppPayload;
  } catch {
    return void res.status(400).end();
  }
  try {
    const org = await organizationId();
    for (const entry of payload.entry ?? []) {
      for (const change of entry.changes ?? []) {
        for (const m of change.value?.messages ?? []) {
          const body = m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? `[${m.type} message]`;
          await recordInbound({
            organizationId: org,
            channel: "WHATSAPP",
            from: m.from,
            body,
            provider: "meta-whatsapp",
            providerMessageId: m.id,
            receivedAt: m.timestamp ? new Date(Number(m.timestamp) * 1000) : undefined,
          });
        }
        for (const s of change.value?.statuses ?? []) {
          const status = s.status === "delivered" ? "DELIVERED" : s.status === "read" ? "READ" : s.status === "failed" ? "FAILED" : s.status === "sent" ? "SENT" : null;
          if (status) await applyDeliveryStatus("meta-whatsapp", s.id, status, s.errors?.[0]?.title);
        }
      }
    }
    res.status(200).end();
  } catch (err) {
    console.error({ msg: "WhatsApp webhook failed", error: (err as Error).message });
    res.status(500).end();
  }
});

// ---- Development only: simulate an inbound message (replies, STOP/START) ----
if (env.NODE_ENV !== "production") {
  const simulate = z.object({ channel: z.enum(["SMS", "WHATSAPP"]).default("SMS"), from: z.string().min(7), body: z.string().min(1).max(1000) });
  omnichannelWebhookRouter.post("/sandbox/inbound", express.json({ limit: "16kb" }), async (req, res) => {
    const parsed = simulate.safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ error: "channel, from and body are required" });
    const result = await recordInbound({
      organizationId: await organizationId(),
      channel: parsed.data.channel,
      from: parsed.data.from,
      body: parsed.data.body,
      provider: `sandbox-${parsed.data.channel.toLowerCase()}`,
      providerMessageId: `sbx_in_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    });
    res.status(200).json(result);
  });
}

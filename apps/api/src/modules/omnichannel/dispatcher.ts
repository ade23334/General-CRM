import { Prisma } from "@prisma/client";
import { env } from "../../config/env.js";
import { prisma } from "../../lib/prisma.js";
import { isOptedOut } from "./messaging.service.js";
import { ProviderError, providerFor } from "./providers.js";

/**
 * Sends queued outbound messages. State lives in the database (status QUEUED + nextAttemptAt), so nothing
 * is lost on restart, and rows are claimed with FOR UPDATE SKIP LOCKED plus a short lease, so several API
 * instances can run the dispatcher safely. Other modules (e.g. bulk sends) can add periodic work with
 * registerDispatcherTask.
 */

const TICK_MS = 3_000;
const BATCH = 25;
const CONCURRENCY = 5;
const MAX_ATTEMPTS = 5;
const LEASE = "2 minutes";
const WHATSAPP_WINDOW_MS = 24 * 3600 * 1000;

type Task = () => Promise<void>;
const tasks = new Map<string, Task>();

/** Runs `fn` on every dispatcher tick (before sending). Must be quick and idempotent. */
export function registerDispatcherTask(name: string, fn: Task) {
  tasks.set(name, fn);
}

const backoffMs = (attempt: number) => Math.min(30_000 * 2 ** (attempt - 1), 30 * 60_000);

async function claimBatch(): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
    UPDATE "crm"."CommunicationMessage" SET "nextAttemptAt" = now() + ${Prisma.raw(`interval '${LEASE}'`)}
    WHERE id IN (
      SELECT id FROM "crm"."CommunicationMessage"
      WHERE status = 'QUEUED' AND direction = 'OUTBOUND' AND ("nextAttemptAt" IS NULL OR "nextAttemptAt" <= now())
      ORDER BY "createdAt"
      LIMIT ${BATCH}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id`);
  return rows.map((r) => r.id);
}

async function sendOne(id: string) {
  const m = await prisma.communicationMessage.findUnique({
    where: { id },
    include: { conversation: { select: { lastInboundAt: true } }, template: { select: { category: true, whatsappTemplateName: true, whatsappLanguage: true } } },
  });
  if (!m || m.status !== "QUEUED") return;
  const fail = (errorMessage: string, status: "FAILED" | "CANCELLED" = "FAILED") =>
    prisma.communicationMessage.update({ where: { id }, data: { status, errorMessage, failureCode: errorMessage.slice(0, 100), nextAttemptAt: null } });

  const channel = m.channel as "SMS" | "WHATSAPP";
  const meta = (m.metadata ?? {}) as { system?: string; whatsappTemplate?: { name: string; language: string; parameters: string[] } };

  // Opted-out numbers only get transactional messages sent directly by staff, and consent confirmations.
  const isBulkOrMarketing = !!m.broadcastId || m.template?.category === "MARKETING";
  if (isBulkOrMarketing && meta.system !== "consent_confirmation" && (await isOptedOut(prisma, m.organizationId, channel, m.recipient))) {
    await fail("Recipient has opted out", "CANCELLED");
    return;
  }

  // WhatsApp only allows free-form messages within 24 hours of the customer's last message.
  const whatsappTemplate =
    meta.whatsappTemplate ??
    (m.template?.whatsappTemplateName ? { name: m.template.whatsappTemplateName, language: m.template.whatsappLanguage ?? "en", parameters: [] } : undefined);
  if (channel === "WHATSAPP" && !whatsappTemplate) {
    const last = m.conversation?.lastInboundAt?.getTime() ?? 0;
    if (Date.now() - last > WHATSAPP_WINDOW_MS) {
      await fail("Outside WhatsApp's 24-hour reply window. Use an approved WhatsApp template.");
      return;
    }
  }

  const provider = providerFor(channel);
  const attempt = m.attempts + 1;
  try {
    const result = await provider.send({ to: m.recipient, body: m.body, whatsappTemplate });
    await prisma.communicationMessage.update({
      where: { id },
      data: { status: "SENT", sentAt: new Date(), provider: provider.name, providerMessageId: result.providerMessageId, attempts: attempt, nextAttemptAt: null, errorMessage: null },
    });
  } catch (err) {
    const permanent = err instanceof ProviderError ? err.permanent : false;
    const message = err instanceof Error ? err.message : "Send failed";
    if (permanent || attempt >= MAX_ATTEMPTS) {
      await prisma.communicationMessage.update({
        where: { id },
        data: { status: "FAILED", provider: provider.name, attempts: attempt, errorMessage: message, failureCode: message.slice(0, 100), nextAttemptAt: null },
      });
    } else {
      await prisma.communicationMessage.update({
        where: { id },
        data: { attempts: attempt, errorMessage: message, nextAttemptAt: new Date(Date.now() + backoffMs(attempt)) },
      });
    }
    // Log without message content or phone numbers.
    console.warn({ msg: "message send failed", messageId: id, attempt, permanent, error: message });
  }
}

async function tick() {
  for (const [name, fn] of tasks) {
    try {
      await fn();
    } catch (err) {
      console.error({ msg: "dispatcher task failed", task: name, error: (err as Error).message });
    }
  }
  const ids = await claimBatch();
  for (let i = 0; i < ids.length; i += CONCURRENCY) {
    await Promise.all(ids.slice(i, i + CONCURRENCY).map((id) => sendOne(id).catch((err) => console.error({ msg: "send crashed", messageId: id, error: (err as Error).message }))));
  }
}

let timer: NodeJS.Timeout | undefined;
let running = false;

/** Starts the dispatcher loop (no-op when OMNI_DISPATCHER=off). */
export function startDispatcher() {
  if (env.OMNI_DISPATCHER === "off" || timer) return;
  timer = setInterval(() => {
    if (running) return;
    running = true;
    tick()
      .catch((err) => console.error({ msg: "dispatcher tick failed", error: (err as Error).message }))
      .finally(() => {
        running = false;
      });
  }, TICK_MS);
  timer.unref();
}

export function stopDispatcher() {
  if (timer) clearInterval(timer);
  timer = undefined;
}

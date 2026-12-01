import { DOCUMENT_EXPIRY_WARNING_DAYS } from "@mfcrm/contracts";
import { prisma } from "../../lib/prisma.js";
import { registerDispatcherTask } from "../omnichannel/dispatcher.js";
import { OPEN_STATUSES } from "../support/support.service.js";
import { OPEN_TASK_STATUSES } from "../tasks/tasks.service.js";
import { dedupeKeyOf, notify, runDeliveryBatch, type Db, type NotifyInput } from "./notifications.service.js";

/**
 * Time-based events. Each has a stable eventKey (record id + the date that triggered it), so running a
 * scan again — or on two API instances — never notifies twice. Already-notified keys are filtered first
 * to keep repeat scans cheap.
 */

const DAY_MS = 86_400_000;
const LOOKBACK_MS = DAY_MS; // events older than this are not announced late (e.g. after a long outage)
const SCAN_LIMIT = 200;

async function notifyEach(db: Db, events: (NotifyInput & { userId: string })[]) {
  if (events.length === 0) return 0;
  const done = await db.notification.findMany({
    where: { OR: events.map((e) => ({ userId: e.userId, dedupeKey: dedupeKeyOf(e.type, e.eventKey) })) },
    select: { userId: true, dedupeKey: true },
  });
  const seen = new Set(done.map((n) => `${n.userId}|${n.dedupeKey}`));
  let created = 0;
  for (const e of events) {
    if (seen.has(`${e.userId}|${dedupeKeyOf(e.type, e.eventKey)}`)) continue;
    created += (await notify(db, e)).created.length;
  }
  return created;
}

export async function scanTaskReminders(db: Db, now = new Date()) {
  const tasks = await db.task.findMany({
    where: { status: { in: [...OPEN_TASK_STATUSES] }, assignedToId: { not: null }, reminderAt: { lte: now, gt: new Date(now.getTime() - LOOKBACK_MS) } },
    select: { id: true, organizationId: true, reference: true, title: true, assignedToId: true, reminderAt: true },
    take: SCAN_LIMIT,
  });
  return notifyEach(
    db,
    tasks.map((t) => ({
      organizationId: t.organizationId,
      type: "task.reminder",
      userId: t.assignedToId!,
      userIds: [t.assignedToId],
      title: `Reminder for task ${t.reference}`,
      body: t.title,
      actionUrl: `/tasks?task=${t.id}`,
      entity: { type: "Task", id: t.id },
      eventKey: `${t.id}:${t.reminderAt!.toISOString()}`,
    })),
  );
}

export async function scanOverdueTickets(db: Db, now = new Date()) {
  const tickets = await db.supportTicket.findMany({
    where: { status: { in: OPEN_STATUSES }, assignedToId: { not: null }, dueAt: { lte: now, gt: new Date(now.getTime() - 7 * DAY_MS) } },
    select: { id: true, organizationId: true, reference: true, subject: true, assignedToId: true, dueAt: true },
    take: SCAN_LIMIT,
  });
  return notifyEach(
    db,
    tickets.map((t) => ({
      organizationId: t.organizationId,
      type: "ticket.overdue",
      userId: t.assignedToId!,
      userIds: [t.assignedToId],
      title: `Ticket ${t.reference} is past its deadline`,
      body: t.subject,
      actionUrl: `/support/${t.id}`,
      entity: { type: "SupportTicket", id: t.id },
      eventKey: `${t.id}:${t.dueAt!.toISOString()}`,
    })),
  );
}

export async function scanExpiringDocuments(db: Db, now = new Date()) {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const docs = await db.customerDocument.findMany({
    where: {
      archivedAt: null,
      disposedAt: null,
      status: { in: ["PENDING_VERIFICATION", "VERIFIED"] },
      expiresAt: { gte: today, lte: new Date(today.getTime() + DOCUMENT_EXPIRY_WARNING_DAYS * DAY_MS) },
    },
    select: { id: true, organizationId: true, category: true, originalFilename: true, uploadedById: true, expiresAt: true },
    take: SCAN_LIMIT,
  });
  return notifyEach(
    db,
    docs.map((d) => {
      const date = d.expiresAt!.toISOString().slice(0, 10);
      return {
        organizationId: d.organizationId,
        type: "document.expiring" as const,
        userId: d.uploadedById,
        userIds: [d.uploadedById],
        title: `A ${d.category} you uploaded expires on ${date}`,
        body: `${d.originalFilename}. Ask the customer for a current copy.`,
        actionUrl: `/documents/${d.id}`,
        entity: { type: "CustomerDocument", id: d.id },
        eventKey: `${d.id}:${date}`,
      };
    }),
  );
}

const SCAN_EVERY_MS = 60_000;
let lastScan = 0;

registerDispatcherTask("notifications", async () => {
  if (Date.now() - lastScan >= SCAN_EVERY_MS) {
    lastScan = Date.now();
    for (const scan of [scanTaskReminders, scanOverdueTickets, scanExpiringDocuments]) {
      await scan(prisma).catch((err) => console.error({ msg: "notification scan failed", scan: scan.name, error: (err as Error).message }));
    }
  }
  await runDeliveryBatch(prisma);
});

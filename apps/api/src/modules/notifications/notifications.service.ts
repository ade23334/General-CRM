import { randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import {
  NOTIFICATION_MAX_ATTEMPTS,
  NOTIFICATION_TYPES,
  normalizeMsisdn,
  type NotificationType,
  type NotificationTypeDefinition,
} from "@mfcrm/contracts";
import { env } from "../../config/env.js";
import { getOrganizationBranding, organizationIdentity } from "../../lib/organization-branding.js";
import { isOptedOut } from "../omnichannel/messaging.service.js";
import { ProviderError, providerFor, type ChannelProvider } from "../omnichannel/providers.js";

/**
 * Notifications: one shared entry point (notify) for every module, plus the worker that delivers SMS copies.
 *
 * Guarantees (docs/architecture.md §4.4):
 * - Not lost: call notify() with the transaction client of the business change, so the notification and its
 *   pending deliveries commit together with the change (or not at all). Deliveries live in the database and
 *   are retried; a delivery that gives up is FAILED, audited and listed for administrators.
 * - No duplicates: each notification has dedupeKey = "<type>:<eventKey>", unique per user, and each delivery is
 *   unique per (notification, channel). Repeating the same event inserts nothing.
 * - Preferences: read per user and type when the event happens, and SMS is re-checked at send time.
 */

export type Db = PrismaClient | Prisma.TransactionClient;
const def = (type: string): NotificationTypeDefinition | undefined => (NOTIFICATION_TYPES as Record<string, NotificationTypeDefinition>)[type];

export interface NotifyInput {
  organizationId: string;
  type: NotificationType;
  /** Recipients. Blanks, duplicates and the actor are dropped. */
  userIds: (string | null | undefined)[];
  /** Goes out by SMS: no customer names or identity numbers. */
  title: string;
  /** Shown in the CRM only. */
  body: string;
  actionUrl?: string;
  entity?: { type: string; id: string };
  /**
   * Identity of the business event, e.g. the audit event id of the change, or "<recordId>:<dueAt>" for
   * scheduled events. The same eventKey for the same type and user never notifies twice.
   */
  eventKey: string;
  /** Who caused the event; they aren't told about their own action. */
  actorUserId?: string | null;
}

export interface NotifyResult {
  created: string[];
  duplicates: number;
  skipped: { userId: string; reason: "inactive" | "preferences" }[];
}

export const dedupeKeyOf = (type: string, eventKey: string) => `${type}:${eventKey}`.slice(0, 300);

/** Effective channel choices for these users and this type (stored preference, else the type default). */
export async function channelChoices(db: Db, userIds: string[], type: NotificationType) {
  const d = def(type)!;
  const prefs = await db.notificationPreference.findMany({ where: { userId: { in: userIds }, type }, select: { userId: true, channel: true, enabled: true } });
  const stored = new Map(prefs.map((p) => [`${p.userId}:${p.channel}`, p.enabled]));
  return new Map(
    userIds.map((id) => [
      id,
      {
        inApp: d.inAppRequired ? true : (stored.get(`${id}:IN_APP`) ?? d.defaults.IN_APP),
        sms: stored.get(`${id}:SMS`) ?? d.defaults.SMS,
      },
    ]),
  );
}

/**
 * Records a notification for each recipient and queues their SMS copy. Safe to call twice for the same event.
 * Pass the business change's transaction client as `db`.
 */
export async function notify(db: Db, input: NotifyInput): Promise<NotifyResult> {
  const result: NotifyResult = { created: [], duplicates: 0, skipped: [] };
  if (!def(input.type)) throw new Error(`Unknown notification type ${input.type}`);
  const recipients = [...new Set(input.userIds.filter((u): u is string => !!u && u !== input.actorUserId))];
  if (recipients.length === 0) return result;

  const active = await db.user.findMany({
    where: { id: { in: recipients }, organizationId: input.organizationId, status: "ACTIVE", deletedAt: null },
    select: { id: true },
  });
  const activeIds = new Set(active.map((u) => u.id));
  for (const id of recipients) if (!activeIds.has(id)) result.skipped.push({ userId: id, reason: "inactive" });

  const choices = await channelChoices(db, [...activeIds], input.type);
  const dedupeKey = dedupeKeyOf(input.type, input.eventKey);
  const rows: (Prisma.NotificationCreateManyInput & { id: string; sms: boolean })[] = [];
  for (const userId of activeIds) {
    const c = choices.get(userId)!;
    if (!c.inApp && !c.sms) {
      result.skipped.push({ userId, reason: "preferences" });
      continue;
    }
    rows.push({
      id: randomUUID(),
      organizationId: input.organizationId,
      userId,
      type: input.type,
      dedupeKey,
      title: input.title.slice(0, 200),
      body: input.body.slice(0, 2000),
      actionUrl: input.actionUrl ?? null,
      entityType: input.entity?.type ?? null,
      entityId: input.entity?.id ?? null,
      inApp: c.inApp,
      sms: c.sms,
    });
  }
  if (rows.length === 0) return result;

  // ON CONFLICT DO NOTHING: a repeated event inserts nothing and, unlike catching P2002, doesn't abort the caller's transaction.
  await db.notification.createMany({ data: rows.map(({ sms: _sms, ...r }) => r), skipDuplicates: true });
  const inserted = new Set((await db.notification.findMany({ where: { id: { in: rows.map((r) => r.id) } }, select: { id: true } })).map((n) => n.id));
  result.duplicates = rows.length - inserted.size;
  result.created = rows.filter((r) => inserted.has(r.id)).map((r) => r.id);

  const sms = rows.filter((r) => r.sms && inserted.has(r.id));
  if (sms.length > 0) {
    await db.notificationDelivery.createMany({
      data: sms.map((r) => ({ organizationId: input.organizationId, notificationId: r.id, channel: "SMS" as const, status: "PENDING" as const, nextAttemptAt: new Date() })),
      skipDuplicates: true,
    });
  }
  return result;
}

// ---------------------------------------------------------------------------
// Delivery worker
// ---------------------------------------------------------------------------

/** How long a claimed delivery stays SENDING before another worker may take it over (crash recovery). */
export const DELIVERY_LEASE_MS = 2 * 60_000;
/** 1, 2, 4, 8 minutes between attempts. */
export const deliveryBackoffMs = (attempt: number) => Math.min(60_000 * 2 ** (attempt - 1), 30 * 60_000);
export const maskDestination = (msisdn: string) => `${msisdn.slice(0, 5)}***${msisdn.slice(-4)}`;

/**
 * Claims due deliveries (PENDING and due, or SENDING with an expired lease). Safe with several workers.
 * `organizationId` limits the claim to one organization (used by tests).
 */
export async function claimDueDeliveries(db: Db, now = new Date(), limit = 20, organizationId?: string) {
  const org = organizationId ? Prisma.sql`AND "organizationId" = ${organizationId}::uuid` : Prisma.empty;
  const rows = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
    UPDATE "core"."NotificationDelivery"
    SET status = 'SENDING', "nextAttemptAt" = ${new Date(now.getTime() + DELIVERY_LEASE_MS)}, "updatedAt" = ${now}
    WHERE id IN (
      SELECT id FROM "core"."NotificationDelivery"
      WHERE ((status = 'PENDING' AND ("nextAttemptAt" IS NULL OR "nextAttemptAt" <= ${now}))
         OR (status = 'SENDING' AND "nextAttemptAt" <= ${now})) ${org}
      ORDER BY "createdAt"
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id`);
  return rows.map((r) => r.id);
}

export interface DeliveryDeps {
  provider?: ChannelProvider;
  now?: Date;
  /** Manual retry: one attempt; on error the delivery goes straight back to FAILED. */
  manual?: boolean;
  /** SMS sender name per organization (cached by the caller across a batch). */
  brandName?: (organizationId: string) => Promise<string>;
}

async function defaultBrandName(organizationId: string, db: Db) {
  const [org, branding] = await Promise.all([
    db.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { name: true } }),
    getOrganizationBranding(db, organizationId),
  ]);
  return organizationIdentity(org.name, branding).brandName;
}

export function smsText(brand: string, title: string, actionUrl: string | null) {
  const link = actionUrl ? ` ${env.APP_URL.replace(/\/$/, "")}${actionUrl}` : "";
  return `${brand} CRM: ${title}.${link}`;
}

type Outcome = "SENT" | "ERROR" | "FAILED" | "SKIPPED";

/** Sends one claimed (SENDING) delivery and records the attempt. Never throws for provider errors. */
export async function processDelivery(db: Db, deliveryId: string, deps: DeliveryDeps = {}): Promise<Outcome | null> {
  const now = deps.now ?? new Date();
  const d = await db.notificationDelivery.findUnique({
    where: { id: deliveryId },
    include: { notification: { select: { organizationId: true, userId: true, type: true, title: true, actionUrl: true, user: { select: { phone: true, status: true, deletedAt: true } } } } },
  });
  if (!d || d.status !== "SENDING") return null;
  const attemptNumber = d.attempts + 1;
  const n = d.notification;

  const finish = async (outcome: Outcome, data: Prisma.NotificationDeliveryUpdateInput, error?: string, provider?: string) => {
    await db.notificationDelivery.update({ where: { id: d.id }, data: { attempts: attemptNumber, ...data } });
    await db.notificationDeliveryAttempt.create({ data: { deliveryId: d.id, attemptNumber, outcome, provider: provider ?? null, error: error?.slice(0, 500) ?? null, startedAt: now } });
    if (outcome === "FAILED") {
      // Visible to administrators (audit log + delivery failures list).
      await db.auditEvent.create({
        data: { organizationId: d.organizationId, action: "notification.delivery_failed", entityType: "NotificationDelivery", entityId: d.id, severity: "WARNING", metadata: { channel: d.channel, type: n.type, attempts: attemptNumber, error: error?.slice(0, 200) ?? null } },
      });
    }
    return outcome;
  };
  const skip = (reason: string) => finish("SKIPPED", { status: "SKIPPED", lastError: reason, nextAttemptAt: null }, reason);

  // Conditions are checked again at send time: things may have changed since the event.
  if (n.user.status !== "ACTIVE" || n.user.deletedAt) return skip("The user is no longer active.");
  const choice = (await channelChoices(db, [n.userId], n.type as NotificationType)).get(n.userId);
  if (def(n.type) && !choice?.sms) return skip("SMS turned off in the user's preferences.");
  const to = normalizeMsisdn(n.user.phone);
  if (!to) return skip("No valid mobile number on the user's profile.");
  if (await isOptedOut(db, n.organizationId, "SMS", to)) return finish("SKIPPED", { status: "SKIPPED", destination: maskDestination(to), lastError: "This number has opted out of SMS.", nextAttemptAt: null }, "Opted out");

  const provider = deps.provider ?? providerFor("SMS");
  const brand = deps.brandName ? await deps.brandName(n.organizationId) : await defaultBrandName(n.organizationId, db);
  try {
    const res = await provider.send({ to, body: smsText(brand, n.title, n.actionUrl) });
    return finish("SENT", { status: "SENT", destination: maskDestination(to), provider: provider.name, providerMessageId: res.providerMessageId, sentAt: new Date(), lastError: null, nextAttemptAt: null }, undefined, provider.name);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Send failed";
    const permanent = err instanceof ProviderError && err.permanent;
    if (permanent || deps.manual || attemptNumber >= NOTIFICATION_MAX_ATTEMPTS) {
      return finish("FAILED", { status: "FAILED", destination: maskDestination(to), provider: provider.name, lastError: message.slice(0, 500), nextAttemptAt: null }, message, provider.name);
    }
    return finish("ERROR", { status: "PENDING", provider: provider.name, lastError: message.slice(0, 500), nextAttemptAt: new Date(now.getTime() + deliveryBackoffMs(attemptNumber)) }, message, provider.name);
  }
}

/** One worker pass: claim and send due deliveries. */
export async function runDeliveryBatch(db: Db, deps: DeliveryDeps = {}) {
  const brands = new Map<string, Promise<string>>();
  const brandName = (orgId: string) => {
    if (!brands.has(orgId)) brands.set(orgId, defaultBrandName(orgId, db));
    return brands.get(orgId)!;
  };
  const ids = await claimDueDeliveries(db, deps.now);
  const outcomes: (Outcome | null)[] = [];
  for (const id of ids) {
    try {
      outcomes.push(await processDelivery(db, id, { brandName, ...deps }));
    } catch (err) {
      // Database trouble: the lease expires and the delivery is picked up again.
      console.error({ msg: "notification delivery crashed", deliveryId: id, error: (err as Error).message });
    }
  }
  return outcomes;
}

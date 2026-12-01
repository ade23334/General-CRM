import { TRPCError } from "@trpc/server";
import type { Prisma } from "@prisma/client";
import {
  AVAILABLE_NOTIFICATION_CHANNELS,
  NOTIFICATION_TYPE_CODES,
  NOTIFICATION_TYPES,
  normalizeMsisdn,
  notificationDeliveryListQuerySchema,
  notificationListQuerySchema,
  notificationMarkReadSchema,
  notificationPreferencesSchema,
  notificationRetrySchema,
  type NotificationTypeDefinition,
} from "@mfcrm/contracts";
import { permissionProcedure, protectedProcedure, router } from "../../trpc/trpc.js";
import { audit } from "../../lib/audit.js";
import { page } from "../../lib/records.js";
import { found } from "../../lib/scope.js";
import { channelChoices, maskDestination, processDelivery } from "./notifications.service.js";
import "./notifications.scheduled.js"; // registers the delivery worker and scheduled scans

const manage = permissionProcedure("notifications.manage");
const types = NOTIFICATION_TYPES as Record<string, NotificationTypeDefinition>;
const person = (u: { firstName: string; lastName: string }) => `${u.firstName.trim()} ${u.lastName.trim()}`;

export const notificationsRouter = router({
  /** The signed-in user's in-app notifications, newest first, with the state of any SMS copy. */
  list: protectedProcedure.input(notificationListQuerySchema).query(async ({ ctx, input }) => {
    const where: Prisma.NotificationWhereInput = { userId: ctx.user.id, inApp: true, ...(input.view === "unread" ? { readAt: null } : {}) };
    const [rows, total, unread] = await Promise.all([
      ctx.prisma.notification.findMany({
        where,
        orderBy: { createdAt: "desc" },
        select: {
          id: true, type: true, title: true, body: true, actionUrl: true, readAt: true, createdAt: true,
          deliveries: { select: { channel: true, status: true, lastError: true, attempts: true, sentAt: true } },
        },
        ...page(input),
      }),
      ctx.prisma.notification.count({ where }),
      ctx.prisma.notification.count({ where: { userId: ctx.user.id, inApp: true, readAt: null } }),
    ]);
    return {
      items: rows.map((n) => ({ ...n, typeLabel: types[n.type]?.label ?? "Notification", group: types[n.type]?.group ?? null })),
      total,
      unread,
      page: input.page,
      pageSize: input.pageSize,
    };
  }),

  unreadCount: protectedProcedure.query(async ({ ctx }) => ({
    unread: await ctx.prisma.notification.count({ where: { userId: ctx.user.id, inApp: true, readAt: null } }),
  })),

  /** Only the user's own notifications are touched; other ids are ignored. */
  markRead: protectedProcedure.input(notificationMarkReadSchema).mutation(async ({ ctx, input }) => {
    const r = await ctx.prisma.notification.updateMany({ where: { id: { in: input.ids }, userId: ctx.user.id, readAt: null }, data: { readAt: new Date() } });
    return { updated: r.count };
  }),

  markAllRead: protectedProcedure.mutation(async ({ ctx }) => {
    const r = await ctx.prisma.notification.updateMany({ where: { userId: ctx.user.id, readAt: null }, data: { readAt: new Date() } });
    return { updated: r.count };
  }),

  /** The user's choices for every type, plus whether SMS can reach them. */
  preferences: protectedProcedure.query(async ({ ctx }) => {
    const me = await ctx.prisma.user.findUniqueOrThrow({ where: { id: ctx.user.id }, select: { phone: true } });
    const phone = normalizeMsisdn(me.phone);
    const rows = await Promise.all(
      NOTIFICATION_TYPE_CODES.map(async (type) => {
        const c = (await channelChoices(ctx.prisma, [ctx.user.id], type)).get(ctx.user.id)!;
        const d = types[type]!;
        return { type, label: d.label, description: d.description, group: d.group, inAppRequired: !!d.inAppRequired, IN_APP: c.inApp, SMS: c.sms, defaults: d.defaults };
      }),
    );
    return { types: rows, phone: phone ? maskDestination(phone) : null, emailAvailable: false };
  }),

  updatePreferences: protectedProcedure.input(notificationPreferencesSchema).mutation(async ({ ctx, input }) => {
    for (const p of input.preferences) {
      if (p.channel === "IN_APP" && !p.enabled && types[p.type]?.inAppRequired) {
        throw new TRPCError({ code: "BAD_REQUEST", message: `“${types[p.type]!.label}” always shows in the CRM; only its SMS can be turned off.` });
      }
    }
    const before = await ctx.prisma.notificationPreference.findMany({ where: { userId: ctx.user.id }, select: { type: true, channel: true, enabled: true } });
    const old = new Map(before.map((b) => [`${b.type}:${b.channel}`, b.enabled]));
    const changed = input.preferences.filter((p) => {
      const current = old.get(`${p.type}:${p.channel}`) ?? types[p.type]!.defaults[p.channel as (typeof AVAILABLE_NOTIFICATION_CHANNELS)[number]];
      return current !== p.enabled;
    });
    if (changed.length === 0) return { updated: 0 };
    await ctx.prisma.$transaction(async (tx) => {
      for (const p of changed) {
        await tx.notificationPreference.upsert({
          where: { userId_type_channel: { userId: ctx.user.id, type: p.type, channel: p.channel } },
          update: { enabled: p.enabled },
          create: { organizationId: ctx.user.organizationId, userId: ctx.user.id, type: p.type, channel: p.channel, enabled: p.enabled },
        });
      }
      await audit(ctx, { action: "notification.preferences_updated", entityType: "User", entityId: ctx.user.id, after: { changes: changed.map((c) => `${c.type}/${c.channel}=${c.enabled ? "on" : "off"}`) } }, tx);
    });
    return { updated: changed.length };
  }),

  /** Administrators: deliveries across the organization, failures first by default. */
  deliveries: manage.input(notificationDeliveryListQuerySchema).query(async ({ ctx, input }) => {
    const where: Prisma.NotificationDeliveryWhereInput = { organizationId: ctx.user.organizationId, status: input.status };
    const [rows, total, counts] = await Promise.all([
      ctx.prisma.notificationDelivery.findMany({
        where,
        orderBy: { updatedAt: "desc" },
        include: {
          notification: { select: { type: true, title: true, createdAt: true, user: { select: { id: true, firstName: true, lastName: true } } } },
          attemptLog: { orderBy: { attemptNumber: "asc" }, select: { attemptNumber: true, outcome: true, error: true, finishedAt: true } },
        },
        ...page(input),
      }),
      ctx.prisma.notificationDelivery.count({ where }),
      ctx.prisma.notificationDelivery.groupBy({ by: ["status"], where: { organizationId: ctx.user.organizationId }, _count: true }),
    ]);
    return {
      items: rows.map((d) => ({
        id: d.id,
        channel: d.channel,
        status: d.status,
        destination: d.destination,
        attempts: d.attempts,
        lastError: d.lastError,
        sentAt: d.sentAt,
        updatedAt: d.updatedAt,
        typeLabel: types[d.notification.type]?.label ?? d.notification.type,
        title: d.notification.title,
        createdAt: d.notification.createdAt,
        recipient: { id: d.notification.user.id, name: person(d.notification.user) },
        attemptLog: d.attemptLog,
      })),
      counts: Object.fromEntries(counts.map((c) => [c.status, c._count])) as Partial<Record<string, number>>,
      total,
      page: input.page,
      pageSize: input.pageSize,
    };
  }),

  /** Administrators: one more attempt now for a failed or skipped delivery. */
  retryDelivery: manage.input(notificationRetrySchema).mutation(async ({ ctx, input }) => {
    const d = found(await ctx.prisma.notificationDelivery.findFirst({ where: { id: input.deliveryId, organizationId: ctx.user.organizationId } }), "Delivery");
    if (d.status !== "FAILED" && d.status !== "SKIPPED") throw new TRPCError({ code: "BAD_REQUEST", message: "Only failed or skipped deliveries can be retried." });
    const claimed = await ctx.prisma.notificationDelivery.updateMany({ where: { id: d.id, status: d.status }, data: { status: "SENDING", nextAttemptAt: new Date(Date.now() + 120_000) } });
    if (claimed.count !== 1) throw new TRPCError({ code: "CONFLICT", message: "Someone else is already retrying this delivery." });
    await audit(ctx, { action: "notification.delivery_retried", entityType: "NotificationDelivery", entityId: d.id, before: { status: d.status, attempts: d.attempts } });
    const outcome = await processDelivery(ctx.prisma, d.id, { manual: true });
    const after = await ctx.prisma.notificationDelivery.findUniqueOrThrow({ where: { id: d.id }, select: { status: true, lastError: true } });
    return { outcome, status: after.status, lastError: after.lastError };
  }),
});

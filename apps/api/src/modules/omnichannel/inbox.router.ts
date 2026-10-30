import { TRPCError } from "@trpc/server";
import type { Prisma } from "@prisma/client";
import {
  consentListQuerySchema,
  consentSetSchema,
  contactMessagesQuerySchema,
  conversationAssignSchema,
  conversationLinkSchema,
  conversationListQuerySchema,
  conversationMessagesQuerySchema,
  conversationStatusSchema,
  normalizeMsisdn,
  renderTemplate,
  SAMPLE_TEMPLATE_VALUES,
  sendMessageSchema,
  simulateInboundSchema,
  SMS_MAX_SEGMENTS,
  smsSegments,
  templateCreateSchema,
  templateListQuerySchema,
  templatePreviewSchema,
  templateUpdateSchema,
  templateVariables,
  unknownTemplateVariables,
  WHATSAPP_MAX_CHARS,
} from "@mfcrm/contracts";
import { z } from "zod";
import { env } from "../../config/env.js";
import { audit } from "../../lib/audit.js";
import { isUniqueViolation } from "../../lib/records.js";
import { branchScope, found, orgScope } from "../../lib/scope.js";
import { permissionProcedure, router } from "../../trpc/trpc.js";
import type { Context, SessionUser } from "../../trpc/context.js";
import {

  conversationInclude,
  conversationScope,
  findConversation,
  maskAddress,
  optedOutSet,
  templateValuesFor,
  toConversationItem,
  windowOpen,
} from "./inbox.service.js";
import { findOrCreateConversation, isOptedOut, queueMessage, recordInbound } from "./messaging.service.js";
import { providerStatus } from "./providers.js";

const read = permissionProcedure("communications.read");
const send = permissionProcedure("communications.send");
const manage = permissionProcedure("communications.manage");

const person = (p: { firstName: string; lastName: string }) => `${p.firstName.trim()} ${p.lastName.trim()}`.trim();

/** Customer or lead in the user's branch scope, with its phone. */
async function scopedContact(ctx: { prisma: Context["prisma"]; user: SessionUser }, link: { customerId?: string; leadId?: string }) {
  if (link.customerId) {
    const c = found(
      await ctx.prisma.customer.findFirst({
        where: { id: link.customerId, ...branchScope(ctx.user), deletedAt: null },
        select: { id: true, branchId: true, primaryPhone: true, normalizedPhone: true },
      }),
      "Customer",
    );
    return { customerId: c.id, leadId: null, branchId: c.branchId, phone: c.normalizedPhone ?? normalizeMsisdn(c.primaryPhone) };
  }
  const l = found(
    await ctx.prisma.lead.findFirst({ where: { id: link.leadId, ...branchScope(ctx.user), deletedAt: null }, select: { id: true, branchId: true, normalizedPhone: true, phone: true } }),
    "Lead",
  );
  return { customerId: null, leadId: l.id, branchId: l.branchId, phone: l.normalizedPhone ?? normalizeMsisdn(l.phone) };
}

const messageInclude = {
  sender: { select: { firstName: true, lastName: true } },
  template: { select: { id: true, name: true } },
} satisfies Prisma.CommunicationMessageInclude;

function toMessageItem(m: Prisma.CommunicationMessageGetPayload<{ include: typeof messageInclude }>) {
  return {
    id: m.id,
    direction: m.direction,
    channel: m.channel,
    status: m.status,
    body: m.body,
    createdAt: m.createdAt,
    sentAt: m.sentAt,
    deliveredAt: m.deliveredAt,
    readAt: m.readAt,
    errorMessage: m.errorMessage,
    segments: m.segments,
    sender: m.sender ? person(m.sender) : null,
    template: m.template,
    broadcastId: m.broadcastId,
    system: !!(m.metadata && typeof m.metadata === "object" && "system" in (m.metadata as object)),
  };
}

// ---- Templates ----

const templatesRouter = router({
  list: read.input(templateListQuerySchema).query(async ({ ctx, input }) => {
    const rows = await ctx.prisma.messageTemplate.findMany({
      where: { ...orgScope(ctx.user), ...(input.channel ? { channel: input.channel } : {}), ...(input.includeInactive ? {} : { isActive: true }) },
      include: { _count: { select: { messages: true } } },
      orderBy: [{ isActive: "desc" }, { category: "asc" }, { name: "asc" }],
    });
    return rows.map(({ _count, ...t }) => ({
      ...t,
      channel: t.channel as "SMS" | "WHATSAPP",
      variables: templateVariables(t.body),
      segments: t.channel === "SMS" ? smsSegments(renderTemplate(t.body, SAMPLE_TEMPLATE_VALUES)).segments : null,
      usageCount: _count.messages,
    }));
  }),

  preview: read.input(templatePreviewSchema).query(({ input }) => {
    const rendered = renderTemplate(input.body, SAMPLE_TEMPLATE_VALUES);
    return {
      rendered,
      unknownVariables: unknownTemplateVariables(input.body),
      sms: input.channel === "SMS" ? smsSegments(rendered) : null,
      characters: rendered.length,
    };
  }),

  create: manage.input(templateCreateSchema).mutation(async ({ ctx, input }) => {
    try {
      return await ctx.prisma.$transaction(async (tx) => {
        const t = await tx.messageTemplate.create({
          data: {
            organizationId: ctx.user.organizationId,
            createdById: ctx.user.id,
            code: input.code,
            name: input.name,
            channel: input.channel,
            category: input.category,
            body: input.body,
            whatsappTemplateName: input.channel === "WHATSAPP" ? (input.whatsappTemplateName ?? null) : null,
            whatsappLanguage: input.channel === "WHATSAPP" ? (input.whatsappLanguage ?? "en") : null,
          },
        });
        await audit(ctx, { action: "message_template.created", entityType: "MessageTemplate", entityId: t.id, after: { code: t.code, name: t.name, channel: t.channel, category: t.category } }, tx);
        return t;
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new TRPCError({ code: "CONFLICT", message: `A template with code ${input.code} already exists.` });
      throw err;
    }
  }),

  update: manage.input(templateUpdateSchema).mutation(async ({ ctx, input }) => {
    const before = found(await ctx.prisma.messageTemplate.findFirst({ where: { id: input.id, ...orgScope(ctx.user) } }), "Template");
    try {
      return await ctx.prisma.$transaction(async (tx) => {
        const t = await tx.messageTemplate.update({
          where: { id: before.id },
          data: {
            code: input.code,
            name: input.name,
            channel: input.channel,
            category: input.category,
            body: input.body,
            whatsappTemplateName: input.channel === "WHATSAPP" ? (input.whatsappTemplateName ?? null) : null,
            whatsappLanguage: input.channel === "WHATSAPP" ? (input.whatsappLanguage ?? "en") : null,
          },
        });
        await audit(
          ctx,
          {
            action: "message_template.updated",
            entityType: "MessageTemplate",
            entityId: t.id,
            before: { code: before.code, name: before.name, channel: before.channel, category: before.category, body: before.body },
            after: { code: t.code, name: t.name, channel: t.channel, category: t.category, body: t.body },
          },
          tx,
        );
        return t;
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new TRPCError({ code: "CONFLICT", message: `A template with code ${input.code} already exists.` });
      throw err;
    }
  }),

  setActive: manage.input(z.object({ id: z.string().uuid(), isActive: z.boolean() })).mutation(async ({ ctx, input }) => {
    const t = found(await ctx.prisma.messageTemplate.findFirst({ where: { id: input.id, ...orgScope(ctx.user) } }), "Template");
    return ctx.prisma.$transaction(async (tx) => {
      const updated = await tx.messageTemplate.update({ where: { id: t.id }, data: { isActive: input.isActive } });
      await audit(ctx, { action: input.isActive ? "message_template.activated" : "message_template.deactivated", entityType: "MessageTemplate", entityId: t.id }, tx);
      return updated;
    });
  }),
});

// ---- Consent (opt-outs) ----

const consentRouter = router({
  list: read.input(consentListQuerySchema).query(async ({ ctx, input }) => {
    const digits = input.search?.replace(/\D/g, "");
    const where: Prisma.ChannelConsentWhereInput = {
      ...orgScope(ctx.user),
      ...(input.status !== "ALL" ? { status: input.status } : {}),
      ...(input.channel ? { channel: input.channel } : {}),
      ...(digits ? { address: { contains: digits.replace(/^0/, "") } } : {}),
    };
    const [rows, total] = await Promise.all([
      ctx.prisma.channelConsent.findMany({
        where,
        include: { changedBy: { select: { firstName: true, lastName: true } } },
        orderBy: { changedAt: "desc" },
        skip: (input.page - 1) * input.pageSize,
        take: input.pageSize,
      }),
      ctx.prisma.channelConsent.count({ where }),
    ]);
    return {
      items: rows.map((r) => ({
        id: r.id,
        channel: r.channel as "SMS" | "WHATSAPP",
        address: r.address,
        status: r.status,
        reason: r.reason,
        source: r.source,
        changedAt: r.changedAt,
        changedBy: r.changedBy ? person(r.changedBy) : null,
      })),
      total,
      page: input.page,
      pageSize: input.pageSize,
    };
  }),

  set: manage.input(consentSetSchema).mutation(async ({ ctx, input }) => {
    const address = normalizeMsisdn(input.address);
    if (!address) throw new TRPCError({ code: "BAD_REQUEST", message: "Enter a valid phone number." });
    return ctx.prisma.$transaction(async (tx) => {
      const before = await tx.channelConsent.findUnique({ where: { organizationId_channel_address: { organizationId: ctx.user.organizationId, channel: input.channel, address } } });
      const row = await tx.channelConsent.upsert({
        where: { organizationId_channel_address: { organizationId: ctx.user.organizationId, channel: input.channel, address } },
        update: { status: input.status, reason: input.reason, source: "STAFF", changedById: ctx.user.id, changedAt: new Date() },
        create: { organizationId: ctx.user.organizationId, channel: input.channel, address, status: input.status, reason: input.reason, source: "STAFF", changedById: ctx.user.id },
      });
      await audit(
        ctx,
        {
          action: input.status === "OPTED_OUT" ? "consent.opted_out" : "consent.opted_in",
          entityType: "ChannelConsent",
          entityId: row.id,
          severity: "WARNING",
          before: before ? { status: before.status } : undefined,
          after: { status: row.status, channel: row.channel, address: maskAddress(address), reason: input.reason },
        },
        tx,
      );
      return { id: row.id, status: row.status };
    });
  }),
});

// ---- Inbox ----

export const inboxRouter = router({
  templates: templatesRouter,
  consent: consentRouter,

  conversations: read.input(conversationListQuerySchema).query(async ({ ctx, input }) => {
    const digits = input.search?.replace(/\D/g, "");
    const and: Prisma.ConversationWhereInput[] = [conversationScope(ctx.user)];
    if (input.channel) and.push({ channel: input.channel });
    if (input.status !== "ALL") and.push({ status: input.status });
    if (input.assigned === "me") and.push({ assignedToId: ctx.user.id });
    if (input.assigned === "unassigned") and.push({ assignedToId: null });
    if (input.unreadOnly) and.push({ unreadCount: { gt: 0 } });
    // Threads that only hold bulk sends stay out of the inbox until the person replies (search still finds them).
    if (!input.search) and.push({ lastMessageAt: { not: null } });
    if (input.search) {
      const term = input.search;
      and.push({
        OR: [
          { displayName: { contains: term, mode: "insensitive" } },
          ...(digits && digits.length >= 3 ? [{ address: { contains: digits.replace(/^0/, "") } }] : []),
          { customer: { normalizedName: { contains: term.toLowerCase() } } },
          { lead: { OR: [{ firstName: { contains: term, mode: "insensitive" } }, { lastName: { contains: term, mode: "insensitive" } }, { businessName: { contains: term, mode: "insensitive" } }] } },
        ],
      });
    }
    const where: Prisma.ConversationWhereInput = { AND: and };
    const [rows, total, unreadTotal] = await Promise.all([
      ctx.prisma.conversation.findMany({
        where,
        include: conversationInclude,
        orderBy: [{ lastMessageAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
        skip: (input.page - 1) * input.pageSize,
        take: input.pageSize,
      }),
      ctx.prisma.conversation.count({ where }),
      ctx.prisma.conversation.count({ where: { AND: [conversationScope(ctx.user), { status: "OPEN" }, { unreadCount: { gt: 0 } }] } }),
    ]);
    const out = await optedOutSet(ctx.prisma, ctx.user.organizationId, rows);
    return {
      items: rows.map((c) => toConversationItem(c, out.has(`${c.channel}:${c.address}`))),
      total,
      unreadTotal,
      page: input.page,
      pageSize: input.pageSize,
    };
  }),

  conversation: read.input(z.object({ id: z.string().uuid() })).query(async ({ ctx, input }) => {
    const c = found(await ctx.prisma.conversation.findFirst({ where: { AND: [{ id: input.id }, conversationScope(ctx.user)] }, include: conversationInclude }), "Conversation");
    const optedOut = await isOptedOut(ctx.prisma, ctx.user.organizationId, c.channel as "SMS" | "WHATSAPP", c.address);
    return toConversationItem(c, optedOut);
  }),

  messages: read.input(conversationMessagesQuerySchema).query(async ({ ctx, input }) => {
    const c = await findConversation(ctx.prisma, ctx.user, input.conversationId);
    const rows = await ctx.prisma.communicationMessage.findMany({
      where: { conversationId: c.id },
      include: messageInclude,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: input.limit + 1,
      ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
    });
    const hasMore = rows.length > input.limit;
    const items = rows.slice(0, input.limit).map(toMessageItem);
    return { items, nextCursor: hasMore ? items[items.length - 1]!.id : null };
  }),

  markRead: read.input(z.object({ id: z.string().uuid() })).mutation(async ({ ctx, input }) => {
    const c = await findConversation(ctx.prisma, ctx.user, input.id);
    if (c.unreadCount > 0) await ctx.prisma.conversation.update({ where: { id: c.id }, data: { unreadCount: 0 } });
    return { ok: true as const };
  }),

  assign: send.input(conversationAssignSchema).mutation(async ({ ctx, input }) => {
    const c = await findConversation(ctx.prisma, ctx.user, input.id);
    if (input.userId) {
      found(await ctx.prisma.user.findFirst({ where: { id: input.userId, ...orgScope(ctx.user), status: "ACTIVE", deletedAt: null } }), "User");
    }
    return ctx.prisma.$transaction(async (tx) => {
      await tx.conversation.update({ where: { id: c.id }, data: { assignedToId: input.userId } });
      await audit(ctx, { action: "conversation.assigned", entityType: "Conversation", entityId: c.id, before: { assignedToId: c.assignedToId }, after: { assignedToId: input.userId } }, tx);
      return { ok: true as const };
    });
  }),

  setStatus: send.input(conversationStatusSchema).mutation(async ({ ctx, input }) => {
    const c = await findConversation(ctx.prisma, ctx.user, input.id);
    await ctx.prisma.$transaction(async (tx) => {
      await tx.conversation.update({ where: { id: c.id }, data: { status: input.status, ...(input.status === "CLOSED" ? { unreadCount: 0 } : {}) } });
      await audit(ctx, { action: input.status === "CLOSED" ? "conversation.closed" : "conversation.reopened", entityType: "Conversation", entityId: c.id }, tx);
    });
    return { ok: true as const };
  }),

  linkContact: send.input(conversationLinkSchema).mutation(async ({ ctx, input }) => {
    const c = await findConversation(ctx.prisma, ctx.user, input.id);
    const contact = await scopedContact(ctx, input);
    await ctx.prisma.$transaction(async (tx) => {
      await tx.conversation.update({ where: { id: c.id }, data: { customerId: contact.customerId, leadId: contact.leadId, branchId: contact.branchId } });
      // Older messages in this thread now show in the contact's history too.
      await tx.communicationMessage.updateMany({ where: { conversationId: c.id }, data: { customerId: contact.customerId, leadId: contact.leadId } });
      await audit(
        ctx,
        { action: "conversation.linked", entityType: "Conversation", entityId: c.id, before: { customerId: c.customerId, leadId: c.leadId }, after: { customerId: contact.customerId, leadId: contact.leadId } },
        tx,
      );
    });
    return { ok: true as const };
  }),

  send: send.input(sendMessageSchema).mutation(async ({ ctx, input }) => {
    const orgId = ctx.user.organizationId;

    // Resolve or create the conversation.
    let conversation;
    if (input.conversationId) {
      conversation = await findConversation(ctx.prisma, ctx.user, input.conversationId);
    } else {
      const address = normalizeMsisdn(input.to);
      if (!address) throw new TRPCError({ code: "BAD_REQUEST", message: "Enter a valid phone number." });
      const link = input.customerId || input.leadId ? await scopedContact(ctx, input) : null;
      conversation = await findOrCreateConversation(ctx.prisma, {
        organizationId: orgId,
        channel: input.channel!,
        address,
        customerId: link?.customerId,
        leadId: link?.leadId,
        branchId: link?.branchId,
      });
      // A brand-new thread for an unknown number becomes visible to the sender's branch.
      if (!conversation.branchId && !conversation.customerId && !conversation.leadId && ctx.user.branchIds[0]) {
        conversation = await ctx.prisma.conversation.update({ where: { id: conversation.id }, data: { branchId: ctx.user.branchIds[0], assignedToId: conversation.assignedToId ?? ctx.user.id } });
      }
    }
    const channel = conversation.channel as "SMS" | "WHATSAPP";

    const template = input.templateId
      ? found(await ctx.prisma.messageTemplate.findFirst({ where: { id: input.templateId, ...orgScope(ctx.user), isActive: true } }), "Template")
      : null;
    if (template && template.channel !== channel) throw new TRPCError({ code: "BAD_REQUEST", message: `That template is for ${template.channel === "SMS" ? "SMS" : "WhatsApp"}.` });

    const values = await templateValuesFor(ctx.prisma, orgId, conversation);
    const body = renderTemplate(input.body?.trim() ? input.body : (template?.body ?? ""), values);
    if (!body) throw new TRPCError({ code: "BAD_REQUEST", message: "The message is empty." });
    if (channel === "SMS" && smsSegments(body).segments > SMS_MAX_SEGMENTS) {
      throw new TRPCError({ code: "BAD_REQUEST", message: `That's more than ${SMS_MAX_SEGMENTS} SMS parts. Shorten the message.` });
    }
    if (channel === "WHATSAPP" && body.length > WHATSAPP_MAX_CHARS) throw new TRPCError({ code: "BAD_REQUEST", message: "WhatsApp messages can be at most 4,096 characters." });

    // WhatsApp: free-form text only within 24h of the customer's last message; otherwise an approved template.
    const whatsappTemplate =
      channel === "WHATSAPP" && template?.whatsappTemplateName
        ? { name: template.whatsappTemplateName, language: template.whatsappLanguage ?? "en", parameters: templateVariables(template.body).map((v) => (values[v as keyof typeof values] ?? "").toString()) }
        : undefined;
    if (channel === "WHATSAPP" && !whatsappTemplate && !windowOpen(conversation.lastInboundAt)) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "The 24-hour WhatsApp window is closed. Choose an approved WhatsApp template to message this customer." });
    }

    const optedOut = await isOptedOut(ctx.prisma, orgId, channel, conversation.address);
    if (optedOut && template?.category === "MARKETING") {
      throw new TRPCError({ code: "BAD_REQUEST", message: "This number has opted out. Marketing messages can't be sent to it." });
    }
    if (optedOut && !input.acknowledgeOptOut) {
      throw new TRPCError({ code: "PRECONDITION_FAILED", message: "This number has opted out. Only send service messages they need, then confirm to send." });
    }

    const result = await ctx.prisma.$transaction(async (tx) => {
      const { message } = await queueMessage(tx, {
        organizationId: orgId,
        channel,
        to: conversation.address,
        body,
        senderUserId: ctx.user.id,
        customerId: conversation.customerId,
        leadId: conversation.leadId,
        templateId: template?.id ?? null,
        metadata: whatsappTemplate ? { whatsappTemplate } : undefined,
      });
      await audit(
        ctx,
        {
          action: "message.sent",
          entityType: "Conversation",
          entityId: conversation.id,
          metadata: { channel, recipient: maskAddress(conversation.address), templateId: template?.id ?? null, optedOutAcknowledged: optedOut || undefined, messageId: message.id },
        },
        tx,
      );
      return message;
    });
    return { messageId: result.id, conversationId: conversation.id };
  }),

  retry: send.input(z.object({ messageId: z.string().uuid() })).mutation(async ({ ctx, input }) => {
    const m = found(
      await ctx.prisma.communicationMessage.findFirst({ where: { id: input.messageId, organizationId: ctx.user.organizationId, direction: "OUTBOUND", status: "FAILED" } }),
      "Failed message",
    );
    if (!m.conversationId) throw new TRPCError({ code: "BAD_REQUEST", message: "This message can't be retried here." });
    const c = await findConversation(ctx.prisma, ctx.user, m.conversationId);
    const message = await ctx.prisma.$transaction(async (tx) => {
      const { message } = await queueMessage(tx, {
        organizationId: m.organizationId,
        channel: m.channel as "SMS" | "WHATSAPP",
        to: c.address,
        body: m.body,
        senderUserId: ctx.user.id,
        customerId: m.customerId,
        leadId: m.leadId,
        templateId: m.templateId,
        metadata: (m.metadata ?? undefined) as Prisma.InputJsonValue | undefined,
      });
      await audit(ctx, { action: "message.retried", entityType: "Conversation", entityId: c.id, metadata: { failedMessageId: m.id, messageId: message.id } }, tx);
      return message;
    });
    return { messageId: message.id };
  }),

  /** Conversations for a customer's or lead's phone number, for the embedded Messages panel. */
  contactMessages: read.input(contactMessagesQuerySchema).query(async ({ ctx, input }) => {
    const contact = await scopedContact(ctx, input);
    const or: Prisma.ConversationWhereInput[] = [contact.customerId ? { customerId: contact.customerId } : { leadId: contact.leadId! }];
    if (contact.phone) or.push({ address: contact.phone });
    const rows = await ctx.prisma.conversation.findMany({
      where: { organizationId: ctx.user.organizationId, OR: or },
      include: conversationInclude,
      orderBy: { lastMessageAt: { sort: "desc", nulls: "last" } },
    });
    const out = await optedOutSet(ctx.prisma, ctx.user.organizationId, [
      ...rows,
      ...(contact.phone ? [{ channel: "SMS", address: contact.phone }, { channel: "WHATSAPP", address: contact.phone }] : []),
    ]);
    return {
      phone: contact.phone,
      optedOut: { SMS: contact.phone ? out.has(`SMS:${contact.phone}`) : false, WHATSAPP: contact.phone ? out.has(`WHATSAPP:${contact.phone}`) : false },
      conversations: rows.map((c) => toConversationItem(c, out.has(`${c.channel}:${c.address}`))),
    };
  }),

  /** Provider configuration (no secrets), callback URLs and today's volumes. */
  channels: read.query(async ({ ctx }) => {
    const since = new Date();
    since.setHours(0, 0, 0, 0);
    const counts = await ctx.prisma.communicationMessage.groupBy({
      by: ["channel", "status"],
      where: { organizationId: ctx.user.organizationId, direction: "OUTBOUND", createdAt: { gte: since } },
      _count: true,
    });
    const inbound = await ctx.prisma.communicationMessage.groupBy({
      by: ["channel"],
      where: { organizationId: ctx.user.organizationId, direction: "INBOUND", createdAt: { gte: since } },
      _count: true,
    });
    const tally = (channel: string, statuses: string[]) => counts.filter((c) => c.channel === channel && statuses.includes(c.status)).reduce((n, c) => n + c._count, 0);
    const token = env.OMNI_WEBHOOK_TOKEN ? `••••${env.OMNI_WEBHOOK_TOKEN.slice(-4)}` : null;
    return {
      sandbox: providerStatus().some((p) => !p.live),
      canSimulate: env.NODE_ENV !== "production",
      channels: providerStatus().map((p) => ({
        ...p,
        today: {
          queued: tally(p.channel, ["QUEUED"]),
          sent: tally(p.channel, ["SENT", "DELIVERED", "READ"]),
          delivered: tally(p.channel, ["DELIVERED", "READ"]),
          failed: tally(p.channel, ["FAILED"]),
          inbound: inbound.find((i) => i.channel === p.channel)?._count ?? 0,
        },
        webhooks:
          p.channel === "SMS"
            ? [
                { label: "Delivery reports", path: `/integrations/omnichannel/sms/africastalking/delivery?token=${token ?? "<OMNI_WEBHOOK_TOKEN>"}` },
                { label: "Incoming messages", path: `/integrations/omnichannel/sms/africastalking/inbound?token=${token ?? "<OMNI_WEBHOOK_TOKEN>"}` },
              ]
            : [{ label: "Webhook (messages and statuses)", path: "/integrations/omnichannel/whatsapp" }],
      })),
      tokenConfigured: !!env.OMNI_WEBHOOK_TOKEN,
    };
  }),

  /** Development only: pretend a customer sent a message (to try replies and STOP/START). */
  simulateInbound: manage.input(simulateInboundSchema).mutation(async ({ ctx, input }) => {
    if (env.NODE_ENV === "production") throw new TRPCError({ code: "FORBIDDEN", message: "Not available in production." });
    const result = await recordInbound({
      organizationId: ctx.user.organizationId,
      channel: input.channel,
      from: input.from,
      body: input.body,
      provider: `sandbox-${input.channel.toLowerCase()}`,
      providerMessageId: `sbx_in_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    });
    if (result.status === "ignored") throw new TRPCError({ code: "BAD_REQUEST", message: "Enter a valid phone number." });
    return result;
  }),
});


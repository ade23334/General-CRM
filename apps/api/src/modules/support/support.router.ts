import { TRPCError } from "@trpc/server";
import type { Prisma } from "@prisma/client";
import {
  byIdSchema,
  ticketAssignSchema,
  ticketCommentSchema,
  ticketCreateSchema,
  ticketEscalateSchema,
  ticketListQuerySchema,
  ticketSlaSchema,
  ticketStatusSchema,
  ticketUpdateSchema,
  type TicketPriority,
} from "@mfcrm/contracts";
import { permissionProcedure, router } from "../../trpc/trpc.js";
import type { Context } from "../../trpc/context.js";
import { audit } from "../../lib/audit.js";
import { generateReference, page, withUniqueRetry } from "../../lib/records.js";
import { assertBranchAccess, branchScope, found } from "../../lib/scope.js";
import { conversationScope } from "../omnichannel/inbox.service.js";
import { notify } from "../notifications/notifications.service.js";
import { publishTicketEvent } from "../workflows/events.js";
import { dueFrom, getSla, notifyCustomer, OPEN_STATUSES, SLA_KEY, ticketCategories, ticketInclude, ticketScope, toTicketItem } from "./support.service.js";

const read = permissionProcedure("support.read");
const manage = permissionProcedure("support.manage");
type AuthedCtx = Context & { user: NonNullable<Context["user"]> };

const isOpen = (status: string) => (OPEN_STATUSES as string[]).includes(status);
const bad = (message: string): never => {
  throw new TRPCError({ code: "BAD_REQUEST", message });
};

async function findTicket(ctx: AuthedCtx, id: string) {
  return found(await ctx.prisma.supportTicket.findFirst({ where: { AND: [{ id }, ticketScope(ctx.user)] }, include: ticketInclude }), "Ticket");
}

/** The person must be an active member of the organization. */
async function assertAssignable(ctx: AuthedCtx, userId: string) {
  const u = await ctx.prisma.user.findFirst({ where: { id: userId, organizationId: ctx.user.organizationId, status: "ACTIVE", deletedAt: null }, select: { id: true } });
  if (!u) bad("Choose an active staff member to assign.");
}

/** Tells the (new) assignee. Runs inside the change's transaction so it commits with it. */
function notifyTicketAssignee(
  tx: Prisma.TransactionClient,
  ctx: AuthedCtx,
  t: { id: string; reference: string; subject: string; assignedToId: string | null },
  type: "ticket.assigned" | "ticket.escalated",
  eventId: string,
  reason?: string,
) {
  return notify(tx, {
    organizationId: ctx.user.organizationId,
    type,
    userIds: [t.assignedToId],
    actorUserId: ctx.user.id,
    title: type === "ticket.escalated" ? `Ticket ${t.reference} escalated to you` : `Ticket ${t.reference} assigned to you`,
    body: reason ? `${t.subject} — Reason: ${reason}` : t.subject,
    actionUrl: `/support/${t.id}`,
    entity: { type: "SupportTicket", id: t.id },
    eventKey: eventId,
  });
}

async function assertCategory(ctx: AuthedCtx, category: string) {
  const categories = await ticketCategories(ctx.prisma, ctx.user.organizationId);
  if (!categories.includes(category)) bad("Choose a category from the list.");
}

export const supportRouter = router({
  /** Everything the ticket form needs: categories and the deadline rules. */
  options: read.query(async ({ ctx }) => ({
    categories: await ticketCategories(ctx.prisma, ctx.user.organizationId),
    sla: await getSla(ctx.prisma, ctx.user.organizationId),
  })),

  /** Queue counts for the view tabs. */
  counts: read.query(async ({ ctx }) => {
    const scope = ticketScope(ctx.user);
    const open: Prisma.SupportTicketWhereInput = { AND: [scope, { status: { in: OPEN_STATUSES } }] };
    const [openCount, mine, unassigned, overdue, escalated] = await Promise.all([
      ctx.prisma.supportTicket.count({ where: open }),
      ctx.prisma.supportTicket.count({ where: { AND: [open, { assignedToId: ctx.user.id }] } }),
      ctx.prisma.supportTicket.count({ where: { AND: [open, { assignedToId: null }] } }),
      ctx.prisma.supportTicket.count({ where: { AND: [open, { dueAt: { lt: new Date() } }] } }),
      ctx.prisma.supportTicket.count({ where: { AND: [scope, { status: "ESCALATED" }] } }),
    ]);
    return { open: openCount, mine, unassigned, overdue, escalated };
  }),

  list: read.input(ticketListQuerySchema).query(async ({ ctx, input }) => {
    const now = new Date();
    const and: Prisma.SupportTicketWhereInput[] = [ticketScope(ctx.user)];
    const openOnly = { status: { in: OPEN_STATUSES } };
    if (input.view === "open") and.push(openOnly);
    if (input.view === "mine") and.push(openOnly, { assignedToId: ctx.user.id });
    if (input.view === "unassigned") and.push(openOnly, { assignedToId: null });
    if (input.view === "overdue") and.push(openOnly, { dueAt: { lt: now } });
    if (input.view === "escalated") and.push({ status: "ESCALATED" });
    if (input.view === "closed") and.push({ status: { in: ["RESOLVED", "CLOSED"] } });
    if (input.priority) and.push({ priority: input.priority });
    if (input.category) and.push({ category: input.category });
    if (input.customerId) and.push({ customerId: input.customerId });
    if (input.branchId) {
      assertBranchAccess(ctx.user, input.branchId);
      and.push({ branchId: input.branchId });
    }
    if (input.search) {
      const s = { contains: input.search, mode: "insensitive" as const };
      and.push({
        OR: [
          { reference: s },
          { subject: s },
          { customer: { is: { OR: [{ firstName: s }, { lastName: s }, { businessName: s }, { reference: s }, { primaryPhone: s }] } } },
        ],
      });
    }
    const where: Prisma.SupportTicketWhereInput = { AND: and };
    const closedView = input.view === "closed";
    const [rows, total] = await Promise.all([
      ctx.prisma.supportTicket.findMany({
        where,
        include: ticketInclude,
        orderBy: closedView ? [{ updatedAt: "desc" }] : [{ dueAt: { sort: "asc", nulls: "last" } }, { priority: "desc" }, { createdAt: "asc" }],
        ...page(input),
      }),
      ctx.prisma.supportTicket.count({ where }),
    ]);
    return { items: rows.map((t) => toTicketItem(t, now)), total, page: input.page, pageSize: input.pageSize };
  }),

  /** One ticket with its notes and history (from the audit log). */
  get: read.input(byIdSchema).query(async ({ ctx, input }) => {
    const t = await findTicket(ctx, input.id);
    const [comments, history] = await Promise.all([
      ctx.prisma.ticketComment.findMany({
        where: { ticketId: t.id },
        include: { author: { select: { firstName: true, lastName: true } } },
        orderBy: { createdAt: "asc" },
      }),
      ctx.prisma.auditEvent.findMany({
        where: { organizationId: ctx.user.organizationId, entityType: "SupportTicket", entityId: t.id },
        select: { id: true, action: true, occurredAt: true, before: true, after: true, metadata: true, actor: { select: { firstName: true, lastName: true } } },
        orderBy: { occurredAt: "asc" },
        take: 200,
      }),
    ]);
    return {
      ticket: toTicketItem(t),
      comments: comments.map((c) => ({
        id: c.id,
        body: c.body,
        /** false marks a resolution summary; everything else is an internal staff note. */
        isInternal: c.isInternal,
        createdAt: c.createdAt,
        author: `${c.author.firstName.trim()} ${c.author.lastName.trim()}`,
      })),
      history: history.map((h) => ({
        id: h.id,
        action: h.action,
        createdAt: h.occurredAt,
        actor: h.actor ? `${h.actor.firstName.trim()} ${h.actor.lastName.trim()}` : "System",
        before: h.before as Record<string, unknown> | null,
        after: h.after as Record<string, unknown> | null,
        metadata: h.metadata as Record<string, unknown> | null,
      })),
    };
  }),

  create: manage.input(ticketCreateSchema).mutation(async ({ ctx, input }) => {
    await assertCategory(ctx, input.category);
    if (input.assignedToId) await assertAssignable(ctx, input.assignedToId);

    let customerId = input.customerId ?? null;
    let branchId = input.branchId ?? null;
    let source: string = input.source;
    let description = input.description;

    // From an inbox conversation: take its customer, branch and channel, and quote the latest message.
    if (input.conversationId) {
      const conversation = found(
        await ctx.prisma.conversation.findFirst({ where: { AND: [{ id: input.conversationId }, conversationScope(ctx.user)] } }),
        "Conversation",
      );
      customerId = customerId ?? conversation.customerId;
      branchId = branchId ?? conversation.branchId;
      source = conversation.channel;
      const last = await ctx.prisma.communicationMessage.findFirst({
        where: { conversationId: conversation.id, direction: "INBOUND" },
        orderBy: { createdAt: "desc" },
        select: { body: true, createdAt: true },
      });
      if (last && !description.includes(last.body)) description = `${description}\n\nCustomer's message (${conversation.address}): "${last.body}"`.slice(0, 5000);
    }
    if (customerId) {
      const customer = found(
        await ctx.prisma.customer.findFirst({ where: { id: customerId, ...branchScope(ctx.user), deletedAt: null }, select: { id: true, branchId: true } }),
        "Customer",
      );
      branchId = customer.branchId;
    } else if (branchId) {
      assertBranchAccess(ctx.user, branchId);
    } else {
      branchId = ctx.user.primaryBranchId;
    }

    const sla = await getSla(ctx.prisma, ctx.user.organizationId);
    const now = new Date();
    const ticket = await withUniqueRetry(() =>
      ctx.prisma.$transaction(async (tx) => {
        const t = await tx.supportTicket.create({
          data: {
            organizationId: ctx.user.organizationId,
            reference: generateReference("TKT", now),
            subject: input.subject,
            description,
            category: input.category,
            priority: input.priority,
            source,
            customerId,
            branchId,
            createdById: ctx.user.id,
            assignedToId: input.assignedToId ?? null,
            status: input.assignedToId ? "ASSIGNED" : "OPEN",
            dueAt: dueFrom(now, input.priority, sla),
          },
        });
        const event = await audit(
          ctx,
          {
            action: "ticket.created",
            entityType: "SupportTicket",
            entityId: t.id,
            after: { reference: t.reference, category: t.category, priority: t.priority, source: t.source, customerId, branchId, assignedToId: t.assignedToId, dueAt: t.dueAt?.toISOString() ?? null },
            metadata: input.conversationId ? { conversationId: input.conversationId } : undefined,
          },
          tx,
        );
        await notifyTicketAssignee(tx, ctx, t, "ticket.assigned", event.id);
        await publishTicketEvent(tx, "ticket.created", t.id, event.id, ctx.user.id);
        return t;
      }),
    );

    const sms = await notifyCustomer(ctx.prisma, ctx.user, ticket, "created");
    await audit(ctx, { action: sms.sent ? "ticket.customer_notified" : "ticket.customer_not_notified", entityType: "SupportTicket", entityId: ticket.id, metadata: { kind: "created", ...sms } });
    return { id: ticket.id, reference: ticket.reference, sms };
  }),

  update: manage.input(ticketUpdateSchema).mutation(async ({ ctx, input }) => {
    const t = await findTicket(ctx, input.id);
    if (input.category && input.category !== t.category) await assertCategory(ctx, input.category);
    const data: Prisma.SupportTicketUncheckedUpdateInput = {};
    if (input.subject !== undefined) data.subject = input.subject;
    if (input.category !== undefined) data.category = input.category;
    if (input.priority !== undefined) data.priority = input.priority;
    if (input.dueAt !== undefined) data.dueAt = input.dueAt;
    else if (input.priority && input.priority !== t.priority && isOpen(t.status)) {
      // A new priority means a new deadline, counted from when the ticket was logged.
      data.dueAt = dueFrom(t.createdAt, input.priority as TicketPriority, await getSla(ctx.prisma, ctx.user.organizationId));
    }
    const before = { subject: t.subject, category: t.category, priority: t.priority, dueAt: t.dueAt?.toISOString() ?? null };
    return ctx.prisma.$transaction(async (tx) => {
      const u = await tx.supportTicket.update({ where: { id: t.id }, data, include: ticketInclude });
      await audit(
        ctx,
        { action: "ticket.updated", entityType: "SupportTicket", entityId: t.id, before, after: { subject: u.subject, category: u.category, priority: u.priority, dueAt: u.dueAt?.toISOString() ?? null } },
        tx,
      );
      return toTicketItem(u);
    });
  }),

  assign: manage.input(ticketAssignSchema).mutation(async ({ ctx, input }) => {
    const t = await findTicket(ctx, input.id);
    if (!isOpen(t.status)) bad("Reopen the ticket before reassigning it.");
    if (input.assignedToId) await assertAssignable(ctx, input.assignedToId);
    const status = input.assignedToId ? (t.status === "OPEN" ? "ASSIGNED" : t.status) : t.status === "ASSIGNED" ? "OPEN" : t.status;
    return ctx.prisma.$transaction(async (tx) => {
      const u = await tx.supportTicket.update({ where: { id: t.id }, data: { assignedToId: input.assignedToId, status }, include: ticketInclude });
      const event = await audit(ctx, { action: "ticket.assigned", entityType: "SupportTicket", entityId: t.id, before: { assignedToId: t.assignedToId }, after: { assignedToId: input.assignedToId, assignedTo: u.assignedTo ? `${u.assignedTo.firstName} ${u.assignedTo.lastName}` : null } }, tx);
      if (input.assignedToId && input.assignedToId !== t.assignedToId) await notifyTicketAssignee(tx, ctx, u, "ticket.assigned", event.id);
      return toTicketItem(u);
    });
  }),

  setStatus: manage.input(ticketStatusSchema).mutation(async ({ ctx, input }) => {
    const t = await findTicket(ctx, input.id);
    const now = new Date();
    const data: Prisma.SupportTicketUncheckedUpdateInput = { status: input.status };
    switch (input.status) {
      case "IN_PROGRESS":
      case "WAITING_FOR_CUSTOMER":
      case "RESOLVED":
        if (!isOpen(t.status)) bad("This ticket is already resolved or closed. Reopen it first.");
        if (input.status === "RESOLVED") data.resolvedAt = now;
        break;
      case "CLOSED":
        if (t.status === "CLOSED") bad("This ticket is already closed.");
        data.closedAt = now;
        if (!t.resolvedAt) data.resolvedAt = now;
        break;
      case "REOPENED": {
        if (isOpen(t.status)) bad("Only a resolved or closed ticket can be reopened.");
        // A reopened ticket gets a fresh deadline from now.
        data.resolvedAt = null;
        data.closedAt = null;
        data.dueAt = dueFrom(now, t.priority as TicketPriority, await getSla(ctx.prisma, ctx.user.organizationId));
        break;
      }
    }
    if (!t.firstResponseAt) data.firstResponseAt = now;

    const updated = await ctx.prisma.$transaction(async (tx) => {
      const u = await tx.supportTicket.update({ where: { id: t.id }, data, include: ticketInclude });
      if (input.note) {
        // A resolution summary is stored as a non-internal comment; other notes are internal.
        await tx.ticketComment.create({ data: { ticketId: t.id, authorId: ctx.user.id, body: input.note, isInternal: input.status !== "RESOLVED" } });
      }
      await audit(ctx, { action: "ticket.status_changed", entityType: "SupportTicket", entityId: t.id, before: { status: t.status }, after: { status: u.status, dueAt: u.dueAt?.toISOString() ?? null } }, tx);
      return u;
    });

    let sms: { sent: boolean; reason?: string } | null = null;
    if (input.status === "RESOLVED") {
      sms = await notifyCustomer(ctx.prisma, ctx.user, updated, "resolved");
      await audit(ctx, { action: sms.sent ? "ticket.customer_notified" : "ticket.customer_not_notified", entityType: "SupportTicket", entityId: t.id, metadata: { kind: "resolved", ...sms } });
    }
    return { ticket: toTicketItem(updated), sms };
  }),

  /** Hands the ticket to someone more senior, with a reason. */
  escalate: manage.input(ticketEscalateSchema).mutation(async ({ ctx, input }) => {
    const t = await findTicket(ctx, input.id);
    if (!isOpen(t.status)) bad("Reopen the ticket before escalating it.");
    if (input.assignedToId === t.assignedToId && t.status === "ESCALATED") bad("The ticket is already escalated to that person.");
    await assertAssignable(ctx, input.assignedToId);
    const now = new Date();
    return ctx.prisma.$transaction(async (tx) => {
      const u = await tx.supportTicket.update({
        where: { id: t.id },
        data: { status: "ESCALATED", assignedToId: input.assignedToId, ...(t.firstResponseAt ? {} : { firstResponseAt: now }) },
        include: ticketInclude,
      });
      await tx.ticketComment.create({ data: { ticketId: t.id, authorId: ctx.user.id, body: `Escalated: ${input.reason}`, isInternal: true } });
      const event = await audit(
        ctx,
        {
          action: "ticket.escalated",
          entityType: "SupportTicket",
          entityId: t.id,
          severity: "WARNING",
          before: { status: t.status, assignedToId: t.assignedToId },
          after: { status: u.status, assignedToId: u.assignedToId, assignedTo: u.assignedTo ? `${u.assignedTo.firstName} ${u.assignedTo.lastName}` : null },
          metadata: { reason: input.reason },
        },
        tx,
      );
      await notifyTicketAssignee(tx, ctx, u, "ticket.escalated", event.id, input.reason);
      await publishTicketEvent(tx, "ticket.escalated", t.id, event.id, ctx.user.id);
      return toTicketItem(u);
    });
  }),

  /** Internal staff note. The first note on a ticket counts as its first response. */
  comment: manage.input(ticketCommentSchema).mutation(async ({ ctx, input }) => {
    const t = await findTicket(ctx, input.id);
    return ctx.prisma.$transaction(async (tx) => {
      const c = await tx.ticketComment.create({ data: { ticketId: t.id, authorId: ctx.user.id, body: input.body, isInternal: true } });
      await tx.supportTicket.update({ where: { id: t.id }, data: { updatedAt: new Date(), ...(t.firstResponseAt ? {} : { firstResponseAt: new Date() }) } });
      await audit(ctx, { action: "ticket.note_added", entityType: "SupportTicket", entityId: t.id, metadata: { commentId: c.id } }, tx);
      return { id: c.id };
    });
  }),

  /** Deadline hours per priority (Settings → Support). */
  updateSla: permissionProcedure("settings.manage")
    .input(ticketSlaSchema)
    .mutation(async ({ ctx, input }) => {
      const before = await getSla(ctx.prisma, ctx.user.organizationId);
      await ctx.prisma.$transaction(async (tx) => {
        await tx.systemSetting.upsert({
          where: { organizationId_key: { organizationId: ctx.user.organizationId, key: SLA_KEY } },
          update: { value: input },
          create: { organizationId: ctx.user.organizationId, key: SLA_KEY, value: input, description: "Support ticket deadline, in hours, by priority" },
        });
        await audit(ctx, { action: "settings.ticket_sla_updated", entityType: "SystemSetting", before, after: input }, tx);
      });
      return input;
    }),
});

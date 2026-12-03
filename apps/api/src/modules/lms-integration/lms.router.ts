import { TRPCError } from "@trpc/server";
import {
  byIdSchema,
  lmsApplicationInput,
  lmsCustomerSummaryInput,
  lmsEventsQuery,
  lmsLinkCustomerInput,
  lmsLinksQuery,
  lmsUnlinkCustomerInput,
} from "@mfcrm/contracts";
import { audit } from "../../lib/audit.js";
import { fullName, isUniqueViolation, money, page } from "../../lib/records.js";
import { branchScope, canSeeAllBranches, found, orgScope } from "../../lib/scope.js";
import { env } from "../../config/env.js";
import { permissionProcedure, router } from "../../trpc/trpc.js";
import type { Context, SessionUser } from "../../trpc/context.js";
import { defaultSender, deliverApplication } from "./handoff.js";
import { LMS_SOURCE, STALE_AFTER_MS, processEvent, retryUnmatchedEvents } from "./lms.service.js";

const customerName = (c: { businessName: string | null; firstName: string | null; lastName: string | null }) =>
  c.businessName || fullName(c) || "Unnamed customer";

/** Customer filter for relations: the user's branches unless they can see all. */
const customerInScope = (user: SessionUser) => (canSeeAllBranches(user) ? {} : { branchId: { in: user.branchIds } });

const applicationSelect = {
  id: true,
  delivery: true,
  attempts: true,
  nextAttemptAt: true,
  lastError: true,
  externalApplicationId: true,
  lmsStatus: true,
  lmsStatusReason: true,
  lmsStatusAt: true,
  submittedAt: true,
  submittedBy: { select: { firstName: true, lastName: true } },
} as const;

type Ctx = Context & { user: SessionUser };

/** The opportunity, if the user can see it, with what the hand-off needs. */
async function scopedOpportunity(ctx: Ctx, opportunityId: string) {
  return found(
    await ctx.prisma.opportunity.findFirst({
      where: { id: opportunityId, ...branchScope(ctx.user), deletedAt: null },
      select: {
        id: true,
        reference: true,
        status: true,
        branchId: true,
        customerId: true,
        estimatedValue: true,
        customer: { select: { deletedAt: true } },
        service: { select: { category: true, name: true } },
        lmsApplication: { select: applicationSelect },
      },
    }),
    "Opportunity",
  );
}

/** Plain-language reasons the opportunity can't be sent yet (empty = ready). */
function handoffBlockers(o: Awaited<ReturnType<typeof scopedOpportunity>>) {
  const blockers: string[] = [];
  if (o.status !== "WON") blockers.push("Mark the opportunity as won first.");
  if (!o.customerId || o.customer?.deletedAt) blockers.push("Link it to a customer (convert the lead first).");
  if (!o.service) blockers.push("Choose the loan product.");
  else if (o.service.category !== "LOAN") blockers.push(`${o.service.name} isn't a loan product, so it doesn't go to the LMS.`);
  if (!o.estimatedValue || o.estimatedValue.lte(0)) blockers.push("Enter the loan amount.");
  return blockers;
}

const applicationView = (a: NonNullable<Awaited<ReturnType<typeof scopedOpportunity>>["lmsApplication"]>) => ({
  ...a,
  submittedBy: fullName(a.submittedBy),
});

/** Sends right away so the officer sees the result; failures stay queued for the background sender. */
async function deliverNow(ctx: Ctx, applicationId: string) {
  const sender = defaultSender();
  if (sender) await deliverApplication(ctx.prisma, applicationId, sender);
}

const applicationRouter = router({
  /** The opportunity's application, or what's still needed before it can be sent. */
  get: permissionProcedure("opportunities.read")
    .input(lmsApplicationInput)
    .query(async ({ ctx, input }) => {
      const o = await scopedOpportunity(ctx, input.opportunityId);
      return {
        enabled: env.LMS_HANDOFF_MODE !== "off",
        sandbox: env.LMS_HANDOFF_MODE === "sandbox",
        application: o.lmsApplication ? applicationView(o.lmsApplication) : null,
        blockers: o.lmsApplication ? [] : handoffBlockers(o),
      };
    }),

  /** Hands a won opportunity to the LMS. One application per opportunity. */
  submit: permissionProcedure("opportunities.manage")
    .input(lmsApplicationInput)
    .mutation(async ({ ctx, input }) => {
      if (env.LMS_HANDOFF_MODE === "off") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Sending applications to the LMS isn't switched on." });
      const o = await scopedOpportunity(ctx, input.opportunityId);
      if (o.lmsApplication) throw new TRPCError({ code: "CONFLICT", message: "This opportunity has already been sent to the LMS." });
      const blockers = handoffBlockers(o);
      if (blockers.length) throw new TRPCError({ code: "BAD_REQUEST", message: blockers.join(" ") });

      let id: string;
      try {
        id = await ctx.prisma.$transaction(async (tx) => {
          const app = await tx.lmsApplication.create({
            data: { organizationId: ctx.user.organizationId, opportunityId: o.id, customerId: o.customerId!, branchId: o.branchId, submittedById: ctx.user.id, submittedAt: new Date() },
            select: { id: true },
          });
          await audit(ctx, { action: "lms.application.queued", entityType: "LmsApplication", entityId: app.id, metadata: { opportunityId: o.id, reference: o.reference } }, tx);
          return app.id;
        });
      } catch (err) {
        // Two clicks at once: the unique opportunityId lets only one through.
        if (isUniqueViolation(err)) throw new TRPCError({ code: "CONFLICT", message: "This opportunity has already been sent to the LMS." });
        throw err;
      }
      await deliverNow(ctx, id);
      return applicationView((await scopedOpportunity(ctx, o.id)).lmsApplication!);
    }),

  /** Sends a failed or waiting application again now (e.g. after fixing the cause). */
  retry: permissionProcedure("opportunities.manage")
    .input(lmsApplicationInput)
    .mutation(async ({ ctx, input }) => {
      if (env.LMS_HANDOFF_MODE === "off") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Sending applications to the LMS isn't switched on." });
      const o = await scopedOpportunity(ctx, input.opportunityId);
      const app = o.lmsApplication;
      if (!app) throw new TRPCError({ code: "BAD_REQUEST", message: "This opportunity hasn't been sent to the LMS yet." });
      // Conditional, so a retry can't collide with the background sender mid-send.
      const { count } = await ctx.prisma.lmsApplication.updateMany({
        where: { id: app.id, delivery: { in: ["FAILED", "RETRYING"] } },
        data: { delivery: "QUEUED", attempts: 0, nextAttemptAt: null },
      });
      if (count === 0) throw new TRPCError({ code: "CONFLICT", message: app.delivery === "SUBMITTED" ? "The LMS already has this application." : "It's being sent right now." });
      await audit(ctx, { action: "lms.application.retried", entityType: "LmsApplication", entityId: app.id, metadata: { previousError: app.lastError } });
      await deliverNow(ctx, app.id);
      return applicationView((await scopedOpportunity(ctx, o.id)).lmsApplication!);
    }),
});

export const lmsRouter = router({
  /** Hand-off of won opportunities to the LMS as loan applications. */
  application: applicationRouter,

  /** Read-only LMS loan summary for the customer 360 page. */
  customerSummary: permissionProcedure("customers.read")
    .input(lmsCustomerSummaryInput)
    .query(async ({ ctx, input }) => {
      found(
        await ctx.prisma.customer.findFirst({ where: { id: input.customerId, ...branchScope(ctx.user), deletedAt: null }, select: { id: true } }),
        "Customer",
      );
      const [link, loans] = await Promise.all([
        ctx.prisma.lmsCustomerLink.findFirst({ where: { customerId: input.customerId, ...orgScope(ctx.user) } }),
        ctx.prisma.lmsLoanSnapshot.findMany({
          where: { customerId: input.customerId, ...orgScope(ctx.user) },
          orderBy: [{ sourceUpdatedAt: "desc" }],
        }),
      ]);
      const asOf = link?.lastSyncedAt ?? loans.reduce<Date | null>((max, l) => (!max || l.syncedAt > max ? l.syncedAt : max), null);
      const stale = !link?.lastSyncedAt || Date.now() - link.lastSyncedAt.getTime() > STALE_AFTER_MS;

      return {
        link: link && {
          externalCustomerId: link.externalCustomerId,
          syncStatus: link.syncStatus,
          lastSyncedAt: link.lastSyncedAt,
          lastError: link.lastError,
        },
        loans: loans.map((l) => ({
          id: l.id,
          externalLoanId: l.externalLoanId,
          productName: l.productName,
          loanStatus: l.loanStatus,
          currency: l.currency,
          principalAmount: money(l.principalAmount),
          outstandingBalance: money(l.outstandingBalance),
          nextDueAt: l.nextDueAt,
          nextDueAmount: money(l.nextDueAmount),
          overdueAmount: money(l.overdueAmount),
          sourceUpdatedAt: l.sourceUpdatedAt,
          syncedAt: l.syncedAt,
        })),
        stale,
        asOf,
      };
    }),

  linkCustomer: permissionProcedure("integrations.manage")
    .input(lmsLinkCustomerInput)
    .mutation(async ({ ctx, input }) => {
      found(
        await ctx.prisma.customer.findFirst({ where: { id: input.customerId, ...branchScope(ctx.user), deletedAt: null }, select: { id: true } }),
        "Customer",
      );
      const existing = await ctx.prisma.lmsCustomerLink.findUnique({ where: { customerId: input.customerId } });
      if (existing) {
        throw new TRPCError({
          code: "CONFLICT",
          message: `This customer is already linked to LMS customer ${existing.externalCustomerId}. Unlink it first.`,
        });
      }

      try {
        await ctx.prisma.$transaction(async (tx) => {
          const link = await tx.lmsCustomerLink.create({
            data: {
              organizationId: ctx.user.organizationId,
              customerId: input.customerId,
              externalCustomerId: input.externalCustomerId,
              sourceSystem: LMS_SOURCE,
              syncStatus: "PENDING",
            },
          });
          await audit(
            ctx,
            { action: "lms.customer_linked", entityType: "Customer", entityId: input.customerId, after: { externalCustomerId: link.externalCustomerId } },
            tx,
          );
        });
      } catch (err) {
        if (isUniqueViolation(err)) {
          throw new TRPCError({ code: "CONFLICT", message: "That LMS customer is already linked to another customer." });
        }
        throw err;
      }

      // Events that arrived before the link existed can now be matched.
      const retry = await retryUnmatchedEvents(ctx.prisma, ctx.user.organizationId, input.externalCustomerId);
      return { ok: true as const, ...retry };
    }),

  unlinkCustomer: permissionProcedure("integrations.manage")
    .input(lmsUnlinkCustomerInput)
    .mutation(async ({ ctx, input }) => {
      found(
        await ctx.prisma.customer.findFirst({ where: { id: input.customerId, ...branchScope(ctx.user), deletedAt: null }, select: { id: true } }),
        "Customer",
      );
      const link = found(await ctx.prisma.lmsCustomerLink.findFirst({ where: { customerId: input.customerId, ...orgScope(ctx.user) } }), "LMS link");
      // Snapshots are kept as history; only the link is removed.
      await ctx.prisma.$transaction(async (tx) => {
        await tx.lmsCustomerLink.delete({ where: { id: link.id } });
        await audit(
          ctx,
          { action: "lms.customer_unlinked", entityType: "Customer", entityId: input.customerId, severity: "WARNING", before: { externalCustomerId: link.externalCustomerId } },
          tx,
        );
      });
      return { ok: true as const };
    }),

  events: permissionProcedure("integrations.manage")
    .input(lmsEventsQuery)
    .query(async ({ ctx, input }) => {
      const where = {
        ...orgScope(ctx.user),
        sourceSystem: LMS_SOURCE,
        ...(input.status && { status: input.status }),
        ...(input.eventType && { eventType: input.eventType }),
        ...(input.search && {
          OR: [
            { idempotencyKey: { contains: input.search, mode: "insensitive" as const } },
            { externalEventId: { contains: input.search, mode: "insensitive" as const } },
          ],
        }),
      };
      const [items, total] = await Promise.all([
        ctx.prisma.integrationEvent.findMany({
          where,
          orderBy: { receivedAt: "desc" },
          ...page(input),
          select: {
            id: true,
            eventType: true,
            status: true,
            idempotencyKey: true,
            externalEventId: true,
            attempts: true,
            receivedAt: true,
            processedAt: true,
            lastError: true,
          },
        }),
        ctx.prisma.integrationEvent.count({ where }),
      ]);
      return { items, total, page: input.page, pageSize: input.pageSize };
    }),

  event: permissionProcedure("integrations.manage")
    .input(byIdSchema)
    .query(async ({ ctx, input }) =>
      found(await ctx.prisma.integrationEvent.findFirst({ where: { id: input.id, ...orgScope(ctx.user), sourceSystem: LMS_SOURCE } }), "Event"),
    ),

  retryEvent: permissionProcedure("integrations.manage")
    .input(byIdSchema)
    .mutation(async ({ ctx, input }) => {
      const event = found(
        await ctx.prisma.integrationEvent.findFirst({ where: { id: input.id, ...orgScope(ctx.user), sourceSystem: LMS_SOURCE } }),
        "Event",
      );
      if (event.status !== "FAILED" && event.status !== "DEAD_LETTER") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Only failed events can be retried." });
      }
      const result = await processEvent(ctx.prisma, event.id);
      await audit(ctx, {
        action: "lms.event_retried",
        entityType: "IntegrationEvent",
        entityId: event.id,
        metadata: { eventType: event.eventType, outcome: result.status },
      });
      return { status: result.status, lastError: result.lastError };
    }),

  links: permissionProcedure("integrations.manage")
    .input(lmsLinksQuery)
    .query(async ({ ctx, input }) => {
      const search = input.search;
      const where = {
        ...orgScope(ctx.user),
        sourceSystem: LMS_SOURCE,
        ...(input.syncStatus && { syncStatus: input.syncStatus }),
        customer: {
          ...customerInScope(ctx.user),
          ...(search && {
            OR: [
              { firstName: { contains: search, mode: "insensitive" as const } },
              { lastName: { contains: search, mode: "insensitive" as const } },
              { businessName: { contains: search, mode: "insensitive" as const } },
              { reference: { contains: search, mode: "insensitive" as const } },
            ],
          }),
        },
      };
      // A search can also match the LMS id itself.
      const finalWhere = search
        ? { OR: [where, { ...orgScope(ctx.user), sourceSystem: LMS_SOURCE, ...(input.syncStatus && { syncStatus: input.syncStatus }), externalCustomerId: { contains: search, mode: "insensitive" as const }, customer: customerInScope(ctx.user) }] }
        : where;

      const [rows, total] = await Promise.all([
        ctx.prisma.lmsCustomerLink.findMany({
          where: finalWhere,
          orderBy: { updatedAt: "desc" },
          ...page(input),
          include: { customer: { select: { id: true, reference: true, firstName: true, lastName: true, businessName: true } } },
        }),
        ctx.prisma.lmsCustomerLink.count({ where: finalWhere }),
      ]);
      return {
        items: rows.map((l) => ({
          id: l.id,
          externalCustomerId: l.externalCustomerId,
          syncStatus: l.syncStatus,
          lastSyncedAt: l.lastSyncedAt,
          lastError: l.lastError,
          customer: { id: l.customer.id, reference: l.customer.reference, name: customerName(l.customer) },
        })),
        total,
        page: input.page,
        pageSize: input.pageSize,
      };
    }),
});

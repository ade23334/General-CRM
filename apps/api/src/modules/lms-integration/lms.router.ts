import { TRPCError } from "@trpc/server";
import {
  byIdSchema,
  lmsCustomerSummaryInput,
  lmsEventsQuery,
  lmsLinkCustomerInput,
  lmsLinksQuery,
  lmsUnlinkCustomerInput,
} from "@mfcrm/contracts";
import { audit } from "../../lib/audit.js";
import { fullName, isUniqueViolation, money, page } from "../../lib/records.js";
import { branchScope, canSeeAllBranches, found, orgScope } from "../../lib/scope.js";
import { permissionProcedure, router } from "../../trpc/trpc.js";
import type { SessionUser } from "../../trpc/context.js";
import { LMS_SOURCE, STALE_AFTER_MS, processEvent, retryUnmatchedEvents } from "./lms.service.js";

const customerName = (c: { businessName: string | null; firstName: string | null; lastName: string | null }) =>
  c.businessName || fullName(c) || "Unnamed customer";

/** Customer filter for relations: the user's branches unless they can see all. */
const customerInScope = (user: SessionUser) => (canSeeAllBranches(user) ? {} : { branchId: { in: user.branchIds } });

export const lmsRouter = router({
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

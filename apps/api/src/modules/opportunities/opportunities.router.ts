import { TRPCError } from "@trpc/server";
import { Prisma } from "@prisma/client";
import {
  opportunityByIdSchema,
  opportunityCreateSchema,
  opportunityListQuerySchema,
  opportunityMarkLostSchema,
  opportunityMoveStageSchema,
  opportunityUpdateSchema,
} from "@mfcrm/contracts";
import { permissionProcedure, router } from "../../trpc/trpc.js";
import type { Context, SessionUser } from "../../trpc/context.js";
import { audit } from "../../lib/audit.js";
import { ATTRIBUTABLE_STATUSES, findLinkableCampaign } from "../leads/campaign-link.js";
import { money, page, withUniqueRetry } from "../../lib/records.js";
import { branchScope, found } from "../../lib/scope.js";
import { getPipelineStages } from "../settings/settings.service.js";
import {
  createOpportunity,
  CurrencyTotals,
  customerName,
  findActiveService,
  leadName,
  opportunityInclude,
  toOpportunityItem,
} from "./opportunities.service.js";

const read = permissionProcedure("opportunities.read");
const manage = permissionProcedure("opportunities.manage");

type Ctx = Context & { user: SessionUser };

const scoped = (user: SessionUser) => ({ ...branchScope(user), deletedAt: null });

async function orgCurrency(ctx: Ctx) {
  const org = await ctx.prisma.organization.findUnique({ where: { id: ctx.user.organizationId }, select: { currency: true } });
  return org?.currency ?? "ZMW";
}

async function loadOpportunity(ctx: Ctx, id: string) {
  return found(await ctx.prisma.opportunity.findFirst({ where: { id, ...scoped(ctx.user) } }), "Opportunity");
}

async function assertValidStage(ctx: Ctx, stage: string) {
  const stages = await getPipelineStages(ctx.prisma, ctx.user.organizationId);
  if (!stages.includes(stage)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: `"${stage}" is not a pipeline stage.` });
  }
  return stages;
}

async function assertActiveOwner(ctx: Ctx, ownerId: string) {
  const owner = await ctx.prisma.user.findFirst({
    where: { id: ownerId, organizationId: ctx.user.organizationId, status: "ACTIVE", deletedAt: null },
    select: { id: true },
  });
  if (!owner) throw new TRPCError({ code: "BAD_REQUEST", message: "Choose an active user as the owner." });
}

const dateOnly = (value: string) => new Date(`${value}T00:00:00.000Z`);

/** Applies a status/stage change in a transaction together with its audit event. */
async function changeOpportunity(
  ctx: Ctx,
  id: string,
  data: Prisma.OpportunityUpdateInput,
  action: string,
  before: Prisma.InputJsonValue,
  after: Prisma.InputJsonValue,
) {
  return ctx.prisma.$transaction(async (tx) => {
    const updated = await tx.opportunity.update({ where: { id }, data, include: opportunityInclude });
    await audit(ctx, { action, entityType: "Opportunity", entityId: id, before, after }, tx);
    return toOpportunityItem(updated);
  });
}

export const opportunitiesRouter = router({
  list: read.input(opportunityListQuerySchema).query(async ({ ctx, input }) => {
    const filters: Prisma.OpportunityWhereInput = {
      customerId: input.customerId,
      leadId: input.leadId,
      stage: input.stage,
      status: input.status,
      ownerId: input.ownerId,
      branchId: input.branchId,
      campaignId: input.campaignId,
    };
    if (input.search) {
      const contains = { contains: input.search, mode: "insensitive" as const };
      filters.OR = [
        { name: contains },
        { reference: contains },
        { customer: { OR: [{ businessName: contains }, { firstName: contains }, { lastName: contains }] } },
        { lead: { OR: [{ businessName: contains }, { firstName: contains }, { lastName: contains }] } },
      ];
    }
    const where: Prisma.OpportunityWhereInput = { AND: [scoped(ctx.user), filters] };
    const [rows, total] = await ctx.prisma.$transaction([
      ctx.prisma.opportunity.findMany({
        where,
        include: opportunityInclude,
        orderBy: [{ expectedCloseAt: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }],
        ...page(input),
      }),
      ctx.prisma.opportunity.count({ where }),
    ]);
    return { items: rows.map(toOpportunityItem), total, page: input.page, pageSize: input.pageSize };
  }),

  /** Open opportunities grouped into pipeline stage columns, in stage order. */
  board: read.query(async ({ ctx }) => {
    const [stages, currency, rows] = await Promise.all([
      getPipelineStages(ctx.prisma, ctx.user.organizationId),
      orgCurrency(ctx),
      ctx.prisma.opportunity.findMany({
        where: { ...scoped(ctx.user), status: "OPEN" },
        include: opportunityInclude,
        orderBy: [{ expectedCloseAt: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }],
        take: 500,
      }),
    ]);
    // Opportunities left in a stage that was later removed get their own column at the end.
    const stageOrder = [...stages, ...new Set(rows.map((r) => r.stage).filter((s) => !stages.includes(s)))];
    const columns = stageOrder.map((stage) => {
      const items = rows.filter((r) => r.stage === stage);
      const totals = new CurrencyTotals();
      for (const r of items) totals.add(r.currency, r.estimatedValue);
      return {
        stage,
        inPipeline: stages.includes(stage),
        count: items.length,
        totals: totals.toList(currency),
        items: items.map(toOpportunityItem),
      };
    });
    return { orgCurrency: currency, columns, truncated: rows.length === 500 };
  }),

  /** Open-pipeline totals per stage plus weighted forecast, for dashboards. Totals are per currency. */
  pipelineSummary: read.query(async ({ ctx }) => {
    const [stages, currency, rows] = await Promise.all([
      getPipelineStages(ctx.prisma, ctx.user.organizationId),
      orgCurrency(ctx),
      ctx.prisma.opportunity.findMany({
        where: { ...scoped(ctx.user), status: "OPEN" },
        select: { stage: true, currency: true, estimatedValue: true, probability: true },
      }),
    ]);
    const stageOrder = [...stages, ...new Set(rows.map((r) => r.stage).filter((s) => !stages.includes(s)))];
    const openValue = new CurrencyTotals();
    const weighted = new CurrencyTotals();
    for (const r of rows) {
      openValue.add(r.currency, r.estimatedValue);
      if (r.estimatedValue) weighted.add(r.currency, r.estimatedValue.mul(r.probability ?? 0).div(100));
    }
    return {
      orgCurrency: currency,
      openCount: rows.length,
      openValue: openValue.toList(currency),
      weightedForecast: weighted.toList(currency),
      stages: stageOrder.map((stage) => {
        const inStage = rows.filter((r) => r.stage === stage);
        const value = new CurrencyTotals();
        for (const r of inStage) value.add(r.currency, r.estimatedValue);
        return { stage, count: inStage.length, value: value.toList(currency) };
      }),
    };
  }),

  get: read.input(opportunityByIdSchema).query(async ({ ctx, input }) => {
    const o = found(
      await ctx.prisma.opportunity.findFirst({
        where: { id: input.id, ...scoped(ctx.user) },
        include: { ...opportunityInclude, createdBy: { select: { id: true, firstName: true, lastName: true } } },
      }),
      "Opportunity",
    );
    return {
      ...toOpportunityItem(o),
      description: o.description,
      lossReason: o.lossReason,
      wonAt: o.wonAt,
      createdAt: o.createdAt,
      updatedAt: o.updatedAt,
      createdBy: { id: o.createdBy.id, name: `${o.createdBy.firstName.trim()} ${o.createdBy.lastName.trim()}` },
      customerReference: o.customer?.reference ?? null,
      leadReference: o.lead?.reference ?? null,
    };
  }),

  create: manage.input(opportunityCreateSchema).mutation(async ({ ctx, input }) => {
    // The branch comes from the linked customer or lead, which must be in the user's scope.
    let branchId: string;
    let linkedName: string;
    let leadCampaignId: string | null = null;
    if (input.customerId) {
      const customer = found(
        await ctx.prisma.customer.findFirst({ where: { id: input.customerId, ...scoped(ctx.user) } }),
        "Customer",
      );
      branchId = customer.branchId;
      linkedName = customerName(customer);
    } else {
      const lead = found(await ctx.prisma.lead.findFirst({ where: { id: input.leadId!, ...scoped(ctx.user) } }), "Lead");
      branchId = lead.branchId;
      linkedName = leadName(lead);
      leadCampaignId = lead.campaignId;
    }

    const stages = await getPipelineStages(ctx.prisma, ctx.user.organizationId);
    const stage = input.stage ?? stages[0]!;
    if (!stages.includes(stage)) throw new TRPCError({ code: "BAD_REQUEST", message: `"${stage}" is not a pipeline stage.` });
    const ownerId = input.ownerId ?? ctx.user.id;
    if (input.ownerId) await assertActiveOwner(ctx, input.ownerId);
    const currency = input.currency ?? (await orgCurrency(ctx));

    if (input.serviceId) await findActiveService(ctx.prisma, ctx.user, input.serviceId);
    if (input.campaignId) await findLinkableCampaign(ctx.prisma, ctx.user, input.campaignId, ATTRIBUTABLE_STATUSES);
    const campaignId = input.campaignId ?? leadCampaignId;

    const created = await withUniqueRetry(() =>
      ctx.prisma.$transaction((tx) =>
        createOpportunity(tx, ctx, {
          branchId,
          customerId: input.customerId ?? null,
          leadId: input.leadId ?? null,
          ownerId,
          name: input.name,
          description: input.description,
          stage,
          estimatedValue: input.estimatedValue,
          currency,
          probability: input.probability,
          expectedCloseAt: input.expectedCloseAt ? dateOnly(input.expectedCloseAt) : null,
          serviceId: input.serviceId,
          campaignId,
          linkedName,
        }),
      ),
    );
    return toOpportunityItem(created);
  }),

  update: manage.input(opportunityUpdateSchema).mutation(async ({ ctx, input }) => {
    const existing = await loadOpportunity(ctx, input.id);
    if (input.ownerId) await assertActiveOwner(ctx, input.ownerId);
    if (input.serviceId) await findActiveService(ctx.prisma, ctx.user, input.serviceId);
    if (input.campaignId && input.campaignId !== existing.campaignId) {
      await findLinkableCampaign(ctx.prisma, ctx.user, input.campaignId, ATTRIBUTABLE_STATUSES);
    }

    const data: Prisma.OpportunityUncheckedUpdateInput = {
      name: input.name,
      description: input.description ?? null,
    };
    if (input.estimatedValue !== undefined) data.estimatedValue = input.estimatedValue;
    if (input.currency !== undefined) data.currency = input.currency;
    if (input.probability !== undefined) data.probability = input.probability;
    if (input.expectedCloseAt !== undefined) data.expectedCloseAt = input.expectedCloseAt ? dateOnly(input.expectedCloseAt) : null;
    if (input.ownerId !== undefined) data.ownerId = input.ownerId;
    if (input.serviceId !== undefined) data.serviceId = input.serviceId;
    if (input.campaignId !== undefined) data.campaignId = input.campaignId;

    const before = {
      name: existing.name,
      estimatedValue: money(existing.estimatedValue),
      currency: existing.currency,
      probability: existing.probability,
      expectedCloseAt: existing.expectedCloseAt?.toISOString().slice(0, 10) ?? null,
      ownerId: existing.ownerId,
      serviceId: existing.serviceId,
      campaignId: existing.campaignId,
    };
    return ctx.prisma.$transaction(async (tx) => {
      const updated = await tx.opportunity.update({ where: { id: existing.id }, data, include: opportunityInclude });
      await audit(
        ctx,
        {
          action: "opportunity.updated",
          entityType: "Opportunity",
          entityId: existing.id,
          before,
          after: {
            name: updated.name,
            estimatedValue: money(updated.estimatedValue),
            currency: updated.currency,
            probability: updated.probability,
            expectedCloseAt: updated.expectedCloseAt?.toISOString().slice(0, 10) ?? null,
            ownerId: updated.ownerId,
            serviceId: updated.serviceId,
            campaignId: updated.campaignId,
          },
        },
        tx,
      );
      return toOpportunityItem(updated);
    });
  }),

  moveStage: manage.input(opportunityMoveStageSchema).mutation(async ({ ctx, input }) => {
    const existing = await loadOpportunity(ctx, input.id);
    if (existing.status === "WON" || existing.status === "LOST") {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Reopen the opportunity before changing its stage." });
    }
    await assertValidStage(ctx, input.stage);
    if (existing.stage === input.stage) {
      return toOpportunityItem(found(await ctx.prisma.opportunity.findUnique({ where: { id: existing.id }, include: opportunityInclude })));
    }
    return changeOpportunity(
      ctx,
      existing.id,
      { stage: input.stage },
      "opportunity.stage_changed",
      { stage: existing.stage },
      { stage: input.stage },
    );
  }),

  markWon: manage.input(opportunityByIdSchema).mutation(async ({ ctx, input }) => {
    const existing = await loadOpportunity(ctx, input.id);
    if (existing.status === "WON") throw new TRPCError({ code: "BAD_REQUEST", message: "This opportunity is already won." });
    return changeOpportunity(
      ctx,
      existing.id,
      { status: "WON", wonAt: new Date(), lossReason: null },
      "opportunity.won",
      { status: existing.status },
      { status: "WON" },
    );
  }),

  markLost: manage.input(opportunityMarkLostSchema).mutation(async ({ ctx, input }) => {
    const existing = await loadOpportunity(ctx, input.id);
    if (existing.status === "LOST") throw new TRPCError({ code: "BAD_REQUEST", message: "This opportunity is already lost." });
    return changeOpportunity(
      ctx,
      existing.id,
      { status: "LOST", lossReason: input.reason, wonAt: null },
      "opportunity.lost",
      { status: existing.status },
      { status: "LOST", lossReason: input.reason },
    );
  }),

  reopen: manage.input(opportunityByIdSchema).mutation(async ({ ctx, input }) => {
    const existing = await loadOpportunity(ctx, input.id);
    if (existing.status === "OPEN") throw new TRPCError({ code: "BAD_REQUEST", message: "This opportunity is already open." });
    return changeOpportunity(
      ctx,
      existing.id,
      { status: "OPEN", wonAt: null, lossReason: null },
      "opportunity.reopened",
      { status: existing.status, lossReason: existing.lossReason },
      { status: "OPEN" },
    );
  }),

  setOnHold: manage.input(opportunityByIdSchema).mutation(async ({ ctx, input }) => {
    const existing = await loadOpportunity(ctx, input.id);
    if (existing.status !== "OPEN") throw new TRPCError({ code: "BAD_REQUEST", message: "Only open opportunities can be put on hold." });
    return changeOpportunity(
      ctx,
      existing.id,
      { status: "ON_HOLD" },
      "opportunity.on_hold",
      { status: existing.status },
      { status: "ON_HOLD" },
    );
  }),
});

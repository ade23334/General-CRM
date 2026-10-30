import { TRPCError } from "@trpc/server";
import { Prisma } from "@prisma/client";
import {
  ACTIVE_CAMPAIGN_STATUSES,
  byIdSchema,
  campaignInputSchema,
  campaignListSchema,
  campaignRejectSchema,
  campaignSpendSchema,
  campaignUpdateSchema,
  type CampaignInput,
  type CampaignStatusValue,
} from "@mfcrm/contracts";
import { audit } from "../../lib/audit.js";
import { generateReference, money, page, withUniqueRetry } from "../../lib/records.js";
import { assertBranchAccess, canSeeAllBranches, found } from "../../lib/scope.js";
import type { Context, SessionUser } from "../../trpc/context.js";
import { permissionProcedure, protectedProcedure, router } from "../../trpc/trpc.js";
import { deliveredOf, messageCounts, sentOf } from "../omnichannel/broadcasts.service.js";
import { campaignMetrics, campaignScope, rowMetrics } from "./campaigns.service.js";

const read = permissionProcedure("campaigns.read");
const manage = permissionProcedure("campaigns.manage");
const approver = permissionProcedure("campaigns.approve");

type Ctx = Pick<Context, "req" | "correlationId" | "prisma"> & { user: SessionUser };

const userName = (u: { firstName: string; lastName: string } | null | undefined) => (u ? `${u.firstName.trim()} ${u.lastName.trim()}` : null);
const userSelect = { select: { id: true, firstName: true, lastName: true } } as const;

async function orgCurrency(ctx: Ctx) {
  const org = await ctx.prisma.organization.findUnique({ where: { id: ctx.user.organizationId }, select: { currency: true, timezone: true } });
  return { currency: org?.currency ?? "ZMW", timezone: org?.timezone ?? "Africa/Lusaka" };
}

async function findCampaign(ctx: Ctx, id: string) {
  return found(await ctx.prisma.campaign.findFirst({ where: { AND: [{ id }, campaignScope(ctx.user)] } }), "Campaign");
}

/** Validates ids in the input against the organization and the user's scope, and normalises the record data. */
async function campaignData(ctx: Ctx, input: CampaignInput) {
  const orgId = ctx.user.organizationId;
  if (input.branchId) assertBranchAccess(ctx.user, input.branchId);
  else if (!canSeeAllBranches(ctx.user)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Choose a branch. Only users who can see every branch can run organisation-wide campaigns." });
  }
  if (input.branchId) found(await ctx.prisma.branch.findFirst({ where: { id: input.branchId, organizationId: orgId } }), "Branch");
  if (input.serviceId) found(await ctx.prisma.service.findFirst({ where: { id: input.serviceId, organizationId: orgId } }), "Service");
  if (input.ownerId) {
    found(await ctx.prisma.user.findFirst({ where: { id: input.ownerId, organizationId: orgId, status: "ACTIVE", deletedAt: null } }), "Owner");
  }
  const messaging = input.channel !== "OTHER";
  if (messaging && input.templateId) {
    const t = found(await ctx.prisma.messageTemplate.findFirst({ where: { id: input.templateId, organizationId: orgId } }), "Template");
    if (t.channel !== input.channel) throw new TRPCError({ code: "BAD_REQUEST", message: "That template is for a different channel." });
  }
  if (input.audience?.branchIds.length) for (const b of input.audience.branchIds) assertBranchAccess(ctx.user, b);
  const { currency } = await orgCurrency(ctx);
  return {
    name: input.name,
    description: input.description ?? null,
    objective: input.objective,
    channel: input.channel,
    medium: input.channel === "OTHER" ? (input.medium ?? null) : null,
    serviceId: input.serviceId ?? null,
    branchId: input.branchId ?? null,
    ownerId: input.ownerId ?? ctx.user.id,
    startsAt: input.startsAt,
    endsAt: input.endsAt,
    budget: input.budget ?? null,
    currency: input.currency ?? currency,
    targetLeads: input.targetLeads ?? null,
    targetConversions: input.targetConversions ?? null,
    attributionDays: input.attributionDays,
    audience: messaging && input.audience ? (input.audience as Prisma.InputJsonValue) : Prisma.DbNull,
    messageBody: messaging ? (input.messageBody ?? null) : null,
    templateId: messaging ? (input.templateId ?? null) : null,
  };
}

const auditSnapshot = (c: { status: string; name: string; channel: string; objective: string; budget: Prisma.Decimal | null; startsAt: Date | null; endsAt: Date | null }) => ({
  status: c.status,
  name: c.name,
  channel: c.channel,
  objective: c.objective,
  budget: money(c.budget),
  startsAt: c.startsAt?.toISOString() ?? null,
  endsAt: c.endsAt?.toISOString() ?? null,
});

/** Moves a campaign between statuses with a guarded update so concurrent actions can't both succeed. */
async function transition(
  ctx: Ctx,
  id: string,
  from: CampaignStatusValue[],
  to: CampaignStatusValue,
  action: string,
  extra: Prisma.CampaignUncheckedUpdateManyInput = {},
  check?: (c: Awaited<ReturnType<typeof findCampaign>>) => void,
) {
  const campaign = await findCampaign(ctx, id);
  if (!from.includes(campaign.status as CampaignStatusValue)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: `A ${campaign.status.toLowerCase().replace(/_/g, " ")} campaign can't be ${action.split(".")[1]!.replace(/_/g, " ")}.` });
  }
  check?.(campaign);
  await ctx.prisma.$transaction(async (tx) => {
    const updated = await tx.campaign.updateMany({ where: { id, status: campaign.status }, data: { status: to, ...extra } });
    if (updated.count !== 1) throw new TRPCError({ code: "CONFLICT", message: "Someone else just changed this campaign. Reload and try again." });
    await audit(ctx, { action, entityType: "Campaign", entityId: id, before: { status: campaign.status }, after: { status: to }, severity: action === "campaign.cancelled" ? "WARNING" : "INFO" }, tx);
  });
  return { ok: true as const, status: to };
}

const isMessaging = (channel: string) => channel === "SMS" || channel === "WHATSAPP";

export const campaignsRouter = router({
  /** Live campaigns for pickers (e.g. the lead form's "Campaign" source). */
  options: protectedProcedure.query(async ({ ctx }) => {
    if (!ctx.user.permissions.includes("campaigns.read") && !ctx.user.permissions.includes("leads.manage")) {
      throw new TRPCError({ code: "FORBIDDEN", message: "You don't have permission to do that." });
    }
    return ctx.prisma.campaign.findMany({
      where: { AND: [campaignScope(ctx.user), { status: { in: [...ACTIVE_CAMPAIGN_STATUSES] } }] },
      select: { id: true, reference: true, name: true },
      orderBy: [{ startsAt: "desc" }, { name: "asc" }],
      take: 100,
    });
  }),

  list: read.input(campaignListSchema).query(async ({ ctx, input }) => {
    const and: Prisma.CampaignWhereInput[] = [campaignScope(ctx.user)];
    if (input.status === "ACTIVE") and.push({ status: { in: ["APPROVED", "SCHEDULED", "RUNNING", "PAUSED"] } });
    else if (input.status) and.push({ status: input.status });
    if (input.objective) and.push({ objective: input.objective });
    if (input.channel) and.push({ channel: input.channel });
    if (input.search) and.push({ OR: [{ name: { contains: input.search, mode: "insensitive" } }, { reference: { contains: input.search, mode: "insensitive" } }] });
    const where: Prisma.CampaignWhereInput = { AND: and };

    const [rows, total, awaiting] = await Promise.all([
      ctx.prisma.campaign.findMany({
        where,
        include: { owner: userSelect, service: { select: { id: true, name: true } }, branch: { select: { id: true, name: true } } },
        orderBy: [{ createdAt: "desc" }],
        ...page(input),
      }),
      ctx.prisma.campaign.count({ where }),
      ctx.user.permissions.includes("campaigns.approve")
        ? ctx.prisma.campaign.findMany({
            where: { AND: [campaignScope(ctx.user), { status: "PENDING_APPROVAL", NOT: { createdById: ctx.user.id } }] },
            select: { id: true, reference: true, name: true, submittedAt: true },
            orderBy: { submittedAt: "asc" },
            take: 10,
          })
        : Promise.resolve([]),
    ]);
    const metrics = await rowMetrics(ctx.prisma, rows);
    return {
      items: rows.map((c) => {
        const m = metrics.get(c.id)!;
        return {
          id: c.id,
          reference: c.reference,
          name: c.name,
          objective: c.objective,
          channel: c.channel,
          medium: c.medium,
          status: c.status,
          startsAt: c.startsAt,
          endsAt: c.endsAt,
          budget: money(c.budget),
          actualSpend: money(c.actualSpend),
          currency: c.currency,
          targetLeads: c.targetLeads,
          targetConversions: c.targetConversions,
          owner: c.owner ? { id: c.owner.id, name: userName(c.owner)! } : null,
          service: c.service,
          branch: c.branch,
          metrics: { sent: m.sent, delivered: m.delivered, leads: m.leads, conversions: m.conversions, wonValue: money(m.wonValue), roi: m.roi },
        };
      }),
      total,
      page: input.page,
      pageSize: input.pageSize,
      awaitingMyApproval: awaiting,
    };
  }),

  get: read.input(byIdSchema).query(async ({ ctx, input }) => {
    await findCampaign(ctx, input.id);
    const c = await ctx.prisma.campaign.findUniqueOrThrow({
      where: { id: input.id },
      include: {
        owner: userSelect,
        createdBy: userSelect,
        approvedBy: userSelect,
        service: { select: { id: true, name: true, category: true } },
        branch: { select: { id: true, name: true } },
        template: { select: { id: true, name: true, body: true } },
        broadcasts: {
          select: { id: true, reference: true, name: true, status: true, totalRecipients: true, skippedCount: true, startedAt: true, scheduledAt: true, createdAt: true },
          orderBy: { createdAt: "desc" },
        },
      },
    });
    const { timezone } = await orgCurrency(ctx);
    const [metrics, counts, leads, opportunities] = await Promise.all([
      campaignMetrics(ctx.prisma, c, timezone),
      messageCounts(c.broadcasts.map((b) => b.id)),
      ctx.prisma.lead.findMany({
        where: { campaignId: c.id, deletedAt: null },
        select: {
          id: true,
          reference: true,
          firstName: true,
          lastName: true,
          businessName: true,
          status: true,
          journeyPhase: true,
          createdAt: true,
          service: { select: { name: true } },
          owner: userSelect,
        },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      ctx.prisma.opportunity.findMany({
        where: { campaignId: c.id, deletedAt: null },
        select: { id: true, reference: true, name: true, stage: true, status: true, estimatedValue: true, currency: true, createdAt: true },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
    ]);

    const isCreator = c.createdById === ctx.user.id;
    const can = (p: string) => ctx.user.permissions.includes(p);
    return {
      id: c.id,
      reference: c.reference,
      name: c.name,
      description: c.description,
      objective: c.objective,
      channel: c.channel,
      medium: c.medium,
      status: c.status,
      startsAt: c.startsAt,
      endsAt: c.endsAt,
      budget: money(c.budget),
      actualSpend: money(c.actualSpend),
      currency: c.currency,
      targetLeads: c.targetLeads,
      targetConversions: c.targetConversions,
      attributionDays: c.attributionDays,
      audience: c.audience,
      messageBody: c.messageBody,
      template: c.template,
      service: c.service,
      branch: c.branch,
      branchId: c.branchId,
      serviceId: c.serviceId,
      ownerId: c.ownerId,
      templateId: c.templateId,
      owner: c.owner ? { id: c.owner.id, name: userName(c.owner)! } : null,
      createdBy: { id: c.createdBy.id, name: userName(c.createdBy)! },
      approvedBy: c.approvedBy ? { id: c.approvedBy.id, name: userName(c.approvedBy)! } : null,
      approvedAt: c.approvedAt,
      submittedAt: c.submittedAt,
      completedAt: c.completedAt,
      rejectedReason: c.rejectedReason,
      createdAt: c.createdAt,
      metrics,
      waves: c.broadcasts.map((b) => {
        const s = counts.get(b.id) ?? {};
        return {
          id: b.id,
          reference: b.reference,
          name: b.name,
          status: b.status,
          recipients: Math.max(b.totalRecipients, 0),
          skipped: b.skippedCount,
          sent: sentOf(s),
          delivered: deliveredOf(s),
          failed: s.FAILED ?? 0,
          startedAt: b.startedAt,
          scheduledAt: b.scheduledAt,
          createdAt: b.createdAt,
        };
      }),
      leads: leads.map((l) => ({
        id: l.id,
        reference: l.reference,
        name: l.businessName?.trim() || `${l.firstName} ${l.lastName}`.trim(),
        status: l.status,
        journeyPhase: l.journeyPhase,
        service: l.service?.name ?? null,
        owner: userName(l.owner),
        createdAt: l.createdAt,
      })),
      opportunities: opportunities.map((o) => ({ ...o, estimatedValue: money(o.estimatedValue) })),
      permissions: {
        canEdit: can("campaigns.manage") && (c.status === "DRAFT" || c.status === "PENDING_APPROVAL"),
        canManage: can("campaigns.manage"),
        canApprove: can("campaigns.approve") && !isCreator && c.status === "PENDING_APPROVAL",
        isCreator,
        canSendWave: can("communications.bulk") && isMessaging(c.channel) && ACTIVE_CAMPAIGN_STATUSES.includes(c.status as CampaignStatusValue),
      },
    };
  }),

  create: manage.input(campaignInputSchema).mutation(async ({ ctx, input }) => {
    const data = await campaignData(ctx, input);
    const campaign = await withUniqueRetry(() =>
      ctx.prisma.$transaction(async (tx) => {
        const c = await tx.campaign.create({
          data: { ...data, organizationId: ctx.user.organizationId, createdById: ctx.user.id, reference: generateReference("CMP"), status: "DRAFT" },
        });
        await audit(ctx, { action: "campaign.created", entityType: "Campaign", entityId: c.id, after: auditSnapshot(c) }, tx);
        return c;
      }),
    );
    return { id: campaign.id, reference: campaign.reference };
  }),

  update: manage.input(campaignUpdateSchema).mutation(async ({ ctx, input }) => {
    const before = await findCampaign(ctx, input.id);
    if (before.status !== "DRAFT" && before.status !== "PENDING_APPROVAL") {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Only draft campaigns (or ones awaiting approval) can be edited." });
    }
    const { id, ...rest } = input;
    const data = await campaignData(ctx, rest);
    await ctx.prisma.$transaction(async (tx) => {
      // Editing a submitted campaign sends it back to draft so the approver sees the final version.
      const c = await tx.campaign.update({ where: { id }, data: { ...data, status: "DRAFT", submittedAt: null } });
      await audit(ctx, { action: "campaign.updated", entityType: "Campaign", entityId: id, before: auditSnapshot(before), after: auditSnapshot(c) }, tx);
    });
    return { ok: true as const };
  }),

  submit: manage.input(byIdSchema).mutation(({ ctx, input }) =>
    transition(ctx, input.id, ["DRAFT"], "PENDING_APPROVAL", "campaign.submitted", { submittedAt: new Date(), rejectedReason: null }, (c) => {
      const missing: string[] = [];
      if (!c.startsAt || !c.endsAt) missing.push("start and end dates");
      if (c.channel === "OTHER" && !c.medium) missing.push("how it reaches people (medium)");
      if (isMessaging(c.channel) && !c.audience) missing.push("an audience");
      if (isMessaging(c.channel) && !c.messageBody && !c.templateId) missing.push("a message");
      if (missing.length) throw new TRPCError({ code: "BAD_REQUEST", message: `Add ${missing.join(", ")} before submitting.` });
    }),
  ),

  approve: approver.input(byIdSchema).mutation(async ({ ctx, input }) => {
    const c = await findCampaign(ctx, input.id);
    const to: CampaignStatusValue = c.startsAt && c.startsAt > new Date() ? "SCHEDULED" : "APPROVED";
    return transition(ctx, input.id, ["PENDING_APPROVAL"], to, "campaign.approved", { approvedById: ctx.user.id, approvedAt: new Date() }, (camp) => {
      if (camp.createdById === ctx.user.id) throw new TRPCError({ code: "FORBIDDEN", message: "Someone other than the creator must approve this campaign." });
    });
  }),

  reject: approver.input(campaignRejectSchema).mutation(({ ctx, input }) =>
    transition(ctx, input.id, ["PENDING_APPROVAL"], "DRAFT", "campaign.rejected", { rejectedReason: input.reason, submittedAt: null }, (c) => {
      if (c.createdById === ctx.user.id) throw new TRPCError({ code: "FORBIDDEN", message: "Someone other than the creator must review this campaign." });
    }),
  ),

  start: manage.input(byIdSchema).mutation(({ ctx, input }) => transition(ctx, input.id, ["APPROVED", "SCHEDULED"], "RUNNING", "campaign.started")),
  pause: manage.input(byIdSchema).mutation(({ ctx, input }) => transition(ctx, input.id, ["RUNNING"], "PAUSED", "campaign.paused")),
  resume: manage.input(byIdSchema).mutation(({ ctx, input }) => transition(ctx, input.id, ["PAUSED"], "RUNNING", "campaign.resumed")),
  complete: manage.input(byIdSchema).mutation(({ ctx, input }) =>
    transition(ctx, input.id, ["APPROVED", "SCHEDULED", "RUNNING", "PAUSED"], "COMPLETED", "campaign.completed", { completedAt: new Date() }),
  ),

  cancel: manage.input(byIdSchema).mutation(async ({ ctx, input }) => {
    const result = await transition(ctx, input.id, ["DRAFT", "PENDING_APPROVAL", "APPROVED", "SCHEDULED", "RUNNING", "PAUSED"], "CANCELLED", "campaign.cancelled", {
      completedAt: new Date(),
    });
    // Waves that haven't started yet are cancelled with the campaign; sends already under way finish normally.
    await ctx.prisma.broadcast.updateMany({
      where: { campaignId: input.id, status: { in: ["DRAFT", "PENDING_APPROVAL", "SCHEDULED"] } },
      data: { status: "CANCELLED", cancelledAt: new Date() },
    });
    return result;
  }),

  recordSpend: manage.input(campaignSpendSchema).mutation(async ({ ctx, input }) => {
    const before = await findCampaign(ctx, input.id);
    await ctx.prisma.$transaction(async (tx) => {
      await tx.campaign.update({ where: { id: input.id }, data: { actualSpend: input.actualSpend } });
      await audit(ctx, { action: "campaign.spend_recorded", entityType: "Campaign", entityId: input.id, before: { actualSpend: money(before.actualSpend) }, after: { actualSpend: input.actualSpend } }, tx);
    });
    return { ok: true as const };
  }),
});

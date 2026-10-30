import { TRPCError } from "@trpc/server";
import { Prisma } from "@prisma/client";
import {
  broadcastCreateSchema,
  broadcastGetSchema,
  broadcastListSchema,
  broadcastPreviewSchema,
  broadcastRejectSchema,
  bulkApprovalThresholdSchema,
  byIdSchema,
  audienceSchema,
  formatMsisdn,
  idSchema,
  renderTemplate,
  type Audience,
} from "@mfcrm/contracts";
import { audit } from "../../lib/audit.js";
import { campaignVisibility, findLinkableCampaign, SENDABLE_STATUSES } from "../leads/campaign-link.js";
import { z } from "zod";
import { generateReference, withUniqueRetry } from "../../lib/records.js";
import { canSeeAllBranches, found } from "../../lib/scope.js";
import type { SessionUser } from "../../trpc/context.js";
import { permissionProcedure, protectedProcedure, router } from "../../trpc/trpc.js";
import {
  THRESHOLD_KEY,
  deliveredOf,
  getApprovalThreshold,
  messageCounts,
  resolveAudience,
  resolveBody,
  sentOf,
  summarise,
  targetBranches,
  type AudienceScope,
} from "./broadcasts.service.js";

const read = permissionProcedure("communications.read");
const bulk = permissionProcedure("communications.bulk");
const approver = permissionProcedure("communications.approve");

const scopeOf = (user: SessionUser): AudienceScope => ({ organizationId: user.organizationId, allBranches: canSeeAllBranches(user), branchIds: user.branchIds });

/** Broadcasts a user may see: everything with all-branch access; otherwise their own and their branches'. */
function visible(user: SessionUser): Prisma.BroadcastWhereInput {
  return canSeeAllBranches(user)
    ? { organizationId: user.organizationId }
    : { organizationId: user.organizationId, OR: [{ createdById: user.id }, { branchId: { in: user.branchIds } }] };
}

const personName = (u: { firstName: string; lastName: string } | null) => (u ? `${u.firstName.trim()} ${u.lastName.trim()}` : null);

const includeUsers = {
  createdBy: { select: { id: true, firstName: true, lastName: true } },
  approvedBy: { select: { id: true, firstName: true, lastName: true } },
  template: { select: { id: true, name: true } },
  branch: { select: { id: true, name: true } },
  campaign: { select: { id: true, name: true, reference: true } },
} satisfies Prisma.BroadcastInclude;

type BroadcastRow = Prisma.BroadcastGetPayload<{ include: typeof includeUsers }>;

function toItem(b: BroadcastRow, live?: Record<string, number>) {
  const sending = b.status === "SENDING";
  return {
    id: b.id,
    reference: b.reference,
    name: b.name,
    channel: b.channel,
    status: b.status,
    body: b.body,
    template: b.template,
    branch: b.branch,
    campaign: b.campaign,
    scheduledAt: b.scheduledAt,
    startedAt: b.startedAt,
    completedAt: b.completedAt,
    cancelledAt: b.cancelledAt,
    approvalRequired: b.approvalRequired,
    approvedAt: b.approvedAt,
    approvedBy: b.approvedBy ? { id: b.approvedBy.id, name: personName(b.approvedBy) } : null,
    rejectedReason: b.rejectedReason,
    createdBy: { id: b.createdBy.id, name: personName(b.createdBy) },
    createdAt: b.createdAt,
    /** -1 while the audience is still being expanded. */
    expanding: sending && b.totalRecipients < 0,
    totalRecipients: Math.max(0, b.totalRecipients),
    skippedCount: b.skippedCount,
    estimatedSegments: b.estimatedSegments,
    sentCount: live ? sentOf(live) : b.sentCount,
    deliveredCount: live ? deliveredOf(live) : b.deliveredCount,
    failedCount: live ? (live.FAILED ?? 0) : b.failedCount,
    queuedCount: live ? (live.QUEUED ?? 0) : 0,
    cancelledCount: live ? (live.CANCELLED ?? 0) : 0,
  };
}

/** A single branch when the audience is limited to exactly one, so branch staff can see it. */
function broadcastBranch(user: SessionUser, audience: Audience) {
  const branches = targetBranches(scopeOf(user), audience.branchIds);
  return branches && branches.length === 1 ? branches[0]! : null;
}

export const broadcastsRouter = router({
  /** Current approval threshold (recipients above which a second person must approve). */
  threshold: read.query(async ({ ctx }) => ({ threshold: await getApprovalThreshold(ctx.prisma, ctx.user.organizationId) })),

  setThreshold: permissionProcedure("communications.manage")
    .input(bulkApprovalThresholdSchema)
    .mutation(async ({ ctx, input }) => {
      const before = await getApprovalThreshold(ctx.prisma, ctx.user.organizationId);
      await ctx.prisma.$transaction(async (tx) => {
        await tx.systemSetting.upsert({
          where: { organizationId_key: { organizationId: ctx.user.organizationId, key: THRESHOLD_KEY } },
          update: { value: input.threshold },
          create: { organizationId: ctx.user.organizationId, key: THRESHOLD_KEY, value: input.threshold, description: "Bulk SMS recipients above which approval is required" },
        });
        await audit(ctx, { action: "settings.bulk_approval_threshold_updated", entityType: "SystemSetting", before: { threshold: before }, after: { threshold: input.threshold } }, tx);
      });
      return { threshold: input.threshold };
    }),

  /** Active SMS templates for the composer (read-only; templates are managed in the inbox module). */
  templateOptions: bulk.query(({ ctx }) =>
    ctx.prisma.messageTemplate.findMany({
      where: { organizationId: ctx.user.organizationId, channel: "SMS", isActive: true },
      select: { id: true, code: true, name: true, category: true, body: true },
      orderBy: { name: "asc" },
    }),
  ),

  /** Campaign details for a campaign-linked bulk send (name, default audience and message), if it can send now. */
  campaignPrefill: bulk.input(z.object({ campaignId: idSchema })).query(async ({ ctx, input }) => {
    const campaign = await ctx.prisma.campaign.findFirst({
      where: { id: input.campaignId, ...campaignVisibility(ctx.user) },
      select: { id: true, name: true, reference: true, status: true, channel: true, endsAt: true, audience: true, messageBody: true, templateId: true },
    });
    if (!campaign) throw new TRPCError({ code: "NOT_FOUND", message: "Campaign not found." });
    const problem = !ctx.user.permissions.includes("campaigns.manage")
      ? "You need permission to run campaigns to send on its behalf."
      : campaign.channel !== "SMS"
        ? "This isn't an SMS campaign."
        : !(SENDABLE_STATUSES as string[]).includes(campaign.status)
          ? "The campaign must be approved before it can send."
          : campaign.endsAt && campaign.endsAt.getTime() < Date.now()
            ? "The campaign has ended."
            : null;
    const audience = audienceSchema.safeParse(campaign.audience ?? undefined);
    return {
      id: campaign.id,
      name: campaign.name,
      reference: campaign.reference,
      status: campaign.status,
      endsAt: campaign.endsAt,
      audience: audience.success ? audience.data : null,
      messageBody: campaign.messageBody,
      templateId: campaign.templateId,
      canSend: problem === null,
      problem,
    };
  }),

  /** Resolves the audience now and renders a sample. A mutation because audiences can carry thousands of numbers. */
  preview: bulk.input(broadcastPreviewSchema).mutation(async ({ ctx, input }) => {
    const { body } = await resolveBody(ctx.prisma, ctx.user.organizationId, input);
    const resolved = await resolveAudience(ctx.prisma, scopeOf(ctx.user), input.audience);
    const threshold = await getApprovalThreshold(ctx.prisma, ctx.user.organizationId);
    const summary = summarise(resolved, body);
    return {
      ...summary,
      threshold,
      approvalRequired: summary.total > threshold,
      sample: resolved.recipients.slice(0, 5).map((r) => ({
        address: formatMsisdn(r.address),
        name: r.values.full_name || null,
        message: renderTemplate(body, r.values),
      })),
    };
  }),

  create: bulk.input(broadcastCreateSchema).mutation(async ({ ctx, input }) => {
    // A send linked to an approved campaign was already approved by a second person when the campaign was.
    let campaign: Awaited<ReturnType<typeof findLinkableCampaign>> | null = null;
    if (input.campaignId) {
      if (!ctx.user.permissions.includes("campaigns.manage")) {
        throw new TRPCError({ code: "FORBIDDEN", message: "You need permission to run campaigns to send on a campaign's behalf." });
      }
      campaign = await findLinkableCampaign(ctx.prisma, ctx.user, input.campaignId, SENDABLE_STATUSES);
      if (campaign.channel !== "SMS") throw new TRPCError({ code: "BAD_REQUEST", message: `Campaign "${campaign.name}" isn't an SMS campaign.` });
      if (campaign.endsAt && campaign.endsAt.getTime() < Date.now()) {
        throw new TRPCError({ code: "BAD_REQUEST", message: `Campaign "${campaign.name}" has ended. Extend its end date to send more messages.` });
      }
      if (input.scheduledAt && campaign.endsAt && input.scheduledAt > campaign.endsAt) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Schedule the send before the campaign ends." });
      }
    }
    const { body, templateId } = await resolveBody(ctx.prisma, ctx.user.organizationId, input);
    const resolved = await resolveAudience(ctx.prisma, scopeOf(ctx.user), input.audience);
    const summary = summarise(resolved, body);
    if (summary.total === 0) throw new TRPCError({ code: "BAD_REQUEST", message: "No one in this audience can receive SMS." });
    const threshold = await getApprovalThreshold(ctx.prisma, ctx.user.organizationId);
    const approvalRequired = !campaign && summary.total > threshold;

    const created = await withUniqueRetry(() =>
      ctx.prisma.$transaction(async (tx) => {
        const b = await tx.broadcast.create({
          data: {
            organizationId: ctx.user.organizationId,
            branchId: broadcastBranch(ctx.user, input.audience),
            reference: generateReference("BLK"),
            name: input.name,
            channel: "SMS",
            templateId,
            body,
            audience: input.audience as unknown as Prisma.InputJsonValue,
            status: approvalRequired ? "PENDING_APPROVAL" : "SCHEDULED",
            scheduledAt: input.scheduledAt ?? null,
            approvalRequired,
            totalRecipients: summary.total,
            skippedCount: summary.invalid + summary.optedOut + summary.duplicates,
            estimatedSegments: summary.estimatedSegments,
            createdById: ctx.user.id,
            campaignId: campaign?.id ?? null,
          },
        });
        await audit(
          ctx,
          {
            action: "broadcast.created",
            entityType: "Broadcast",
            entityId: b.id,
            after: { reference: b.reference, name: b.name, recipients: summary.total, estimatedSegments: summary.estimatedSegments, approvalRequired, scheduledAt: input.scheduledAt?.toISOString() ?? null, templateId, campaignId: campaign?.id ?? null },
            metadata: campaign ? { approvalViaCampaign: true, campaignReference: campaign.reference, wouldNeedApproval: summary.total > threshold } : undefined,
            severity: approvalRequired ? "WARNING" : "INFO",
          },
          tx,
        );
        return b;
      }),
    );
    return { id: created.id, reference: created.reference, status: created.status, approvalRequired, approvalViaCampaign: !!campaign };
  }),

  approve: approver.input(byIdSchema).mutation(async ({ ctx, input }) => {
    const b = found(await ctx.prisma.broadcast.findFirst({ where: { id: input.id, ...visible(ctx.user) } }), "Bulk send");
    if (b.createdById === ctx.user.id) throw new TRPCError({ code: "FORBIDDEN", message: "Someone other than the creator must approve this send." });
    if (b.status !== "PENDING_APPROVAL") throw new TRPCError({ code: "BAD_REQUEST", message: "This send isn't waiting for approval." });
    await ctx.prisma.$transaction(async (tx) => {
      const r = await tx.broadcast.updateMany({
        where: { id: b.id, status: "PENDING_APPROVAL" },
        data: { status: "SCHEDULED", approvedById: ctx.user.id, approvedAt: new Date() },
      });
      if (r.count === 0) throw new TRPCError({ code: "CONFLICT", message: "This send was changed by someone else. Refresh and try again." });
      await audit(ctx, { action: "broadcast.approved", entityType: "Broadcast", entityId: b.id, severity: "WARNING", metadata: { recipients: b.totalRecipients } }, tx);
    });
    return { ok: true as const };
  }),

  reject: approver.input(broadcastRejectSchema).mutation(async ({ ctx, input }) => {
    const b = found(await ctx.prisma.broadcast.findFirst({ where: { id: input.id, ...visible(ctx.user) } }), "Bulk send");
    if (b.createdById === ctx.user.id) throw new TRPCError({ code: "FORBIDDEN", message: "Cancel your own send instead of rejecting it." });
    if (b.status !== "PENDING_APPROVAL") throw new TRPCError({ code: "BAD_REQUEST", message: "This send isn't waiting for approval." });
    await ctx.prisma.$transaction(async (tx) => {
      const r = await tx.broadcast.updateMany({
        where: { id: b.id, status: "PENDING_APPROVAL" },
        data: { status: "CANCELLED", rejectedReason: input.reason, cancelledAt: new Date(), approvedById: ctx.user.id },
      });
      if (r.count === 0) throw new TRPCError({ code: "CONFLICT", message: "This send was changed by someone else. Refresh and try again." });
      await audit(ctx, { action: "broadcast.rejected", entityType: "Broadcast", entityId: b.id, metadata: { reason: input.reason } }, tx);
    });
    return { ok: true as const };
  }),

  /** Creator (with communications.bulk) or an approver can cancel until the send finishes. */
  cancel: protectedProcedure.input(byIdSchema).mutation(async ({ ctx, input }) => {
    const can = (p: string) => ctx.user.permissions.includes(p);
    if (!can("communications.bulk") && !can("communications.approve")) throw new TRPCError({ code: "FORBIDDEN", message: "You don't have permission to do that." });
    const b = found(await ctx.prisma.broadcast.findFirst({ where: { id: input.id, ...visible(ctx.user) } }), "Bulk send");
    const isCreator = b.createdById === ctx.user.id;
    if (!(isCreator && can("communications.bulk")) && !can("communications.approve")) {
      throw new TRPCError({ code: "FORBIDDEN", message: "Only the creator or an approver can cancel this send." });
    }
    const cancellable = ["DRAFT", "PENDING_APPROVAL", "SCHEDULED", "SENDING"] as const;
    if (!cancellable.includes(b.status as (typeof cancellable)[number])) throw new TRPCError({ code: "BAD_REQUEST", message: "This send has already finished." });

    const stopped = await ctx.prisma.$transaction(async (tx) => {
      const r = await tx.broadcast.updateMany({ where: { id: b.id, status: { in: [...cancellable] } }, data: { status: "CANCELLED", cancelledAt: new Date() } });
      if (r.count === 0) throw new TRPCError({ code: "CONFLICT", message: "This send was changed by someone else. Refresh and try again." });
      const m = await tx.communicationMessage.updateMany({ where: { broadcastId: b.id, status: "QUEUED" }, data: { status: "CANCELLED", errorMessage: "Bulk send cancelled", nextAttemptAt: null } });
      await audit(ctx, { action: "broadcast.cancelled", entityType: "Broadcast", entityId: b.id, severity: "WARNING", metadata: { previousStatus: b.status, unsentMessagesCancelled: m.count } }, tx);
      return m.count;
    });
    return { ok: true as const, unsentMessagesCancelled: stopped };
  }),

  list: read.input(broadcastListSchema).query(async ({ ctx, input }) => {
    const where: Prisma.BroadcastWhereInput = {
      ...visible(ctx.user),
      ...(input.status ? { status: input.status } : {}),
      ...(input.campaignId ? { campaignId: input.campaignId } : {}),
    };
    const [rows, total, pendingForMe] = await Promise.all([
      ctx.prisma.broadcast.findMany({ where, include: includeUsers, orderBy: { createdAt: "desc" }, skip: (input.page - 1) * input.pageSize, take: input.pageSize }),
      ctx.prisma.broadcast.count({ where }),
      ctx.user.permissions.includes("communications.approve")
        ? ctx.prisma.broadcast.findMany({
            where: { ...visible(ctx.user), status: "PENDING_APPROVAL", NOT: { createdById: ctx.user.id } },
            include: includeUsers,
            orderBy: { createdAt: "asc" },
            take: 10,
          })
        : Promise.resolve([] as BroadcastRow[]),
    ]);
    const live = await messageCounts(rows.filter((r) => r.status === "SENDING").map((r) => r.id));
    return {
      items: rows.map((r) => toItem(r, live.get(r.id))),
      total,
      page: input.page,
      pageSize: input.pageSize,
      pendingForMe: pendingForMe.map((r) => toItem(r)),
    };
  }),

  get: read.input(broadcastGetSchema).query(async ({ ctx, input }) => {
    const b = found(await ctx.prisma.broadcast.findFirst({ where: { id: input.id, ...visible(ctx.user) }, include: includeUsers }), "Bulk send");
    const recipientsWhere: Prisma.CommunicationMessageWhereInput = {
      broadcastId: b.id,
      ...(input.recipientsStatus ? { status: input.recipientsStatus } : {}),
    };
    const [live, reasons, recipients, recipientsTotal, threshold] = await Promise.all([
      messageCounts([b.id]),
      ctx.prisma.communicationMessage.groupBy({
        by: ["errorMessage"],
        where: { broadcastId: b.id, status: { in: ["FAILED", "CANCELLED"] } },
        _count: true,
        orderBy: { _count: { errorMessage: "desc" } },
        take: 10,
      }),
      ctx.prisma.communicationMessage.findMany({
        where: recipientsWhere,
        select: {
          id: true,
          recipient: true,
          status: true,
          errorMessage: true,
          sentAt: true,
          deliveredAt: true,
          segments: true,
          customer: { select: { id: true, customerType: true, firstName: true, lastName: true, businessName: true } },
          lead: { select: { id: true, firstName: true, lastName: true, businessName: true } },
        },
        orderBy: { createdAt: "asc" },
        skip: (input.recipientsPage - 1) * input.recipientsPageSize,
        take: input.recipientsPageSize,
      }),
      ctx.prisma.communicationMessage.count({ where: recipientsWhere }),
      getApprovalThreshold(ctx.prisma, ctx.user.organizationId),
    ]);
    const counts = live.get(b.id) ?? {};
    return {
      ...toItem(b, counts),
      audience: b.audience as unknown as Audience,
      threshold,
      counts: {
        queued: counts.QUEUED ?? 0,
        sent: counts.SENT ?? 0,
        delivered: deliveredOf(counts),
        failed: counts.FAILED ?? 0,
        cancelled: counts.CANCELLED ?? 0,
      },
      failureReasons: reasons.map((r) => ({ reason: r.errorMessage ?? "Unknown", count: r._count })),
      recipients: {
        items: recipients.map((m) => ({
          id: m.id,
          address: formatMsisdn(m.recipient),
          name: m.customer
            ? m.customer.customerType === "BUSINESS"
              ? m.customer.businessName
              : [m.customer.firstName, m.customer.lastName].filter(Boolean).join(" ")
            : m.lead
              ? m.lead.businessName || `${m.lead.firstName} ${m.lead.lastName}`
              : null,
          link: m.customer ? { kind: "customer" as const, id: m.customer.id } : m.lead ? { kind: "lead" as const, id: m.lead.id } : null,
          status: m.status,
          errorMessage: m.errorMessage,
          sentAt: m.sentAt,
          deliveredAt: m.deliveredAt,
          segments: m.segments,
        })),
        total: recipientsTotal,
        page: input.recipientsPage,
        pageSize: input.recipientsPageSize,
      },
      canApprove: ctx.user.permissions.includes("communications.approve") && b.createdById !== ctx.user.id && b.status === "PENDING_APPROVAL",
      canCancel:
        ["DRAFT", "PENDING_APPROVAL", "SCHEDULED", "SENDING"].includes(b.status) &&
        ((b.createdById === ctx.user.id && ctx.user.permissions.includes("communications.bulk")) || ctx.user.permissions.includes("communications.approve")),
    };
  }),
});

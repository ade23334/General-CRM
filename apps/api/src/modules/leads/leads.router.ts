import { TRPCError } from "@trpc/server";
import { Prisma, type PrismaClient } from "@prisma/client";
import {
  byIdSchema,
  LEAD_JOURNEY_PHASE_INFO,
  LEAD_JOURNEY_PHASES,
  leadAddNoteSchema,
  leadAdvancePhaseSchema,
  leadAssignSchema,
  leadCloseSchema,
  leadConvertSchema,
  leadCreateSchema,
  leadGoBackPhaseSchema,
  leadListQuerySchema,
  leadOptionsQuerySchema,
  leadReopenSchema,
  leadSetChecklistItemSchema,
  leadSetServiceRequirementSchema,
  leadUpdateCaptureSchema,
  leadUpdateFirstContactSchema,
  leadUpdateNeedsAssessmentSchema,
  PHASE_ENTRY_STATUS,
  applicableRequirements,
  parseServiceFields,
  parseServiceRequirements,
  type LeadJourneyPhase,
  type ServiceDetails,
  type ServiceFieldPhase,
} from "@mfcrm/contracts";
import { permissionProcedure, protectedProcedure, router } from "../../trpc/trpc.js";
import type { SessionUser } from "../../trpc/context.js";
import { notify } from "../notifications/notifications.service.js";
import { publishLeadEvent } from "../workflows/events.js";
import { audit } from "../../lib/audit.js";
import { ATTRIBUTABLE_STATUSES, attributableCampaignOptions, findLinkableCampaign, recentCampaignMessage } from "./campaign-link.js";
import { assertBranchAccess, branchScope, found } from "../../lib/scope.js";
import { fullName, generateReference, money, normalizeEmail, normalizePhone, page, withUniqueRetry } from "../../lib/records.js";
import { assertLeadOwnerAccess, findDuplicates, normalizeName, recomputeCompleteness, resolveBranch } from "../customers/customers.service.js";
import { createOpportunity, findActiveService } from "../opportunities/opportunities.service.js";
import { getJourneyChecklists, getPipelineStages } from "../settings/settings.service.js";
import { cancelFollowUpTask, syncFollowUpTask } from "./followups.js";
import { findChecklistItem, mergeServiceDetails, nextPhase, phaseBlockers, phaseLabel, previousPhase, readDetails, readProgress } from "./journey.js";

const read = permissionProcedure("leads.read");
const manage = permissionProcedure("leads.manage");

type Db = PrismaClient | Prisma.TransactionClient;

const CLOSED = ["CONVERTED", "DISQUALIFIED", "LOST"] as const;
const phaseIndex = (p: LeadJourneyPhase) => LEAD_JOURNEY_PHASES.indexOf(p);

/** Tells the lead's new owner (not when they assigned it to themselves). Runs inside the change's transaction. */
function notifyLeadOwner(tx: Prisma.TransactionClient, actor: SessionUser, lead: { id: string; reference: string; ownerId: string | null }, eventId: string, reason?: string | null) {
  return notify(tx, {
    organizationId: actor.organizationId,
    type: "lead.assigned",
    userIds: [lead.ownerId],
    actorUserId: actor.id,
    title: `Lead ${lead.reference} assigned to you`,
    body: `From ${actor.firstName} ${actor.lastName}${reason ? ` — ${reason}` : ""}`,
    actionUrl: `/leads/${lead.id}`,
    entity: { type: "Lead", id: lead.id },
    eventKey: eventId,
  });
}

async function scopedLead(db: Db, user: SessionUser, id: string) {
  return found(await db.lead.findFirst({ where: { id, deletedAt: null, ...branchScope(user) }, include: { service: true } }), "Lead");
}

type ScopedLead = Awaited<ReturnType<typeof scopedLead>>;

/** Journey edits are only allowed on open leads. */
function assertOpen(lead: ScopedLead) {
  if (lead.status === "CONVERTED") throw new TRPCError({ code: "BAD_REQUEST", message: "Converted leads can't be changed. Edit the customer instead." });
  if (lead.status === "LOST" || lead.status === "DISQUALIFIED") {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Reopen this lead before changing it." });
  }
}

/** A section can be edited once the lead has reached its phase (earlier phases stay editable). */
function assertReached(lead: ScopedLead, phase: LeadJourneyPhase) {
  if (phaseIndex(lead.journeyPhase) < phaseIndex(phase)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: `This lead hasn't reached ${phaseLabel(phase)} yet.` });
  }
}

async function assertSource(db: Db, user: SessionUser, sourceId: string) {
  const source = await db.leadSource.findFirst({ where: { id: sourceId, organizationId: user.organizationId } });
  if (!source) throw new TRPCError({ code: "BAD_REQUEST", message: "Choose a valid lead source." });
}

async function assertLoanPurpose(db: Db, user: SessionUser, loanPurposeId: string, currentId: string | null) {
  const value = await db.lookupValue.findFirst({
    where: { id: loanPurposeId, organizationId: user.organizationId, listKey: "LOAN_PURPOSE" },
  });
  // An inactive value may stay on a lead that already had it, but can't be newly chosen.
  if (!value || (!value.isActive && value.id !== currentId)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Choose a valid loan purpose." });
  }
}

/** All blockers for the phases up to and including `upTo`, flattened. */
function blockersThrough(lead: ScopedLead, checklists: Awaited<ReturnType<typeof getJourneyChecklists>>, upTo: LeadJourneyPhase) {
  const all = phaseBlockers(lead, lead.service, checklists);
  return LEAD_JOURNEY_PHASES.slice(0, phaseIndex(upTo) + 1).flatMap((p) => all[p].map((b) => ({ phase: p, blocker: b })));
}

/** Validates and merges one phase's service field values; throws BAD_REQUEST naming the first bad field. */
function applyServiceDetails(
  service: { formFields: Prisma.JsonValue } | null,
  stored: ServiceDetails,
  incoming: Record<string, string | number | boolean | null> | undefined,
  phase: ServiceFieldPhase,
) {
  if (!service || !incoming) return { details: stored, changedKeys: [] as string[] };
  const result = mergeServiceDetails(parseServiceFields(service.formFields), stored, incoming, phase);
  const firstError = Object.values(result.errors)[0];
  if (firstError) throw new TRPCError({ code: "BAD_REQUEST", message: firstError });
  return result;
}

const person = (u: { id: string; firstName: string; lastName: string } | null) => (u ? { id: u.id, name: fullName(u) } : null);
const leadName = (l: { firstName: string; lastName: string; businessName: string | null }) => l.businessName || fullName(l);

export const leadsRouter = router({
  list: read.input(leadListQuerySchema).query(async ({ ctx, input }) => {
    const search = input.search?.trim();
    const phoneSearch = search ? normalizePhone(search) : null;
    // The branch filter below replaces branchScope's branchId, so it must be a branch the user may see.
    if (input.branchId) assertBranchAccess(ctx.user, input.branchId);
    const where: Prisma.LeadWhereInput = {
      ...branchScope(ctx.user),
      deletedAt: null,
      // A phase filter means "leads currently working through that phase", so closed leads are excluded
      // unless a status is chosen explicitly.
      ...(input.journeyPhase ? { journeyPhase: input.journeyPhase, status: { notIn: [...CLOSED] } } : {}),
      ...(input.status ? { status: input.status } : {}),
      ...(input.temperature ? { temperature: input.temperature } : {}),
      ...(input.ownerId ? { ownerId: input.ownerId } : {}),
      ...(input.sourceId ? { sourceId: input.sourceId } : {}),
      ...(input.branchId ? { branchId: input.branchId } : {}),
      ...(input.campaignId ? { campaignId: input.campaignId } : {}),
      ...(search
        ? {
            OR: [
              { firstName: { contains: search, mode: "insensitive" } },
              { lastName: { contains: search, mode: "insensitive" } },
              { businessName: { contains: search, mode: "insensitive" } },
              { reference: { contains: search, mode: "insensitive" } },
              { normalizedEmail: { contains: search.toLowerCase() } },
              ...(phoneSearch && phoneSearch.length >= 4 ? [{ normalizedPhone: { contains: phoneSearch } }] : []),
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      ctx.prisma.lead.findMany({
        where,
        orderBy: { createdAt: "desc" },
        ...page(input),
        include: {
          owner: { select: { id: true, firstName: true, lastName: true } },
          source: { select: { id: true, name: true } },
          branch: { select: { id: true, name: true } },
          service: { select: { id: true, name: true, category: true } },
          campaign: { select: { id: true, name: true, reference: true } },
        },
      }),
      ctx.prisma.lead.count({ where }),
    ]);
    return {
      items: rows.map((l) => ({
        id: l.id,
        reference: l.reference,
        name: leadName(l),
        contactName: fullName(l),
        phone: l.phone,
        email: l.email,
        customerType: l.customerType,
        status: l.status,
        journeyPhase: l.journeyPhase,
        temperature: l.temperature,
        service: l.service,
        estimatedAmount: money(l.estimatedAmount),
        currency: l.currency,
        nextFollowUpAt: l.nextFollowUpAt,
        owner: person(l.owner),
        source: l.source,
        campaign: l.campaign,
        branch: l.branch,
        createdAt: l.createdAt,
      })),
      total,
      page: input.page,
      pageSize: input.pageSize,
    };
  }),

  options: read.input(leadOptionsQuerySchema).query(async ({ ctx, input }) => {
    const search = input.search?.trim();
    const rows = await ctx.prisma.lead.findMany({
      where: {
        ...branchScope(ctx.user),
        deletedAt: null,
        status: { notIn: [...CLOSED] },
        ...(search
          ? {
              OR: [
                { firstName: { contains: search, mode: "insensitive" } },
                { lastName: { contains: search, mode: "insensitive" } },
                { businessName: { contains: search, mode: "insensitive" } },
                { reference: { contains: search, mode: "insensitive" } },
              ],
            }
          : {}),
      },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: { id: true, reference: true, firstName: true, lastName: true, businessName: true },
    });
    return rows.map((l) => ({ id: l.id, reference: l.reference, name: leadName(l) }));
  }),

  /** Campaigns a lead (or opportunity) can be attributed to. */
  campaignOptions: protectedProcedure.query(({ ctx }) =>
    ctx.user.permissions.some((p) => p === "leads.read" || p === "opportunities.read") ? attributableCampaignOptions(ctx.prisma, ctx.user) : [],
  ),

  get: read.input(byIdSchema).query(async ({ ctx, input }) => {
    const l = found(
      await ctx.prisma.lead.findFirst({
        where: { id: input.id, deletedAt: null, ...branchScope(ctx.user) },
        include: {
          owner: { select: { id: true, firstName: true, lastName: true } },
          createdBy: { select: { id: true, firstName: true, lastName: true } },
          source: { select: { id: true, name: true, code: true } },
          campaign: { select: { id: true, name: true, reference: true, status: true } },
          branch: { select: { id: true, name: true } },
          service: true,
          loanPurpose: { select: { id: true, label: true } },
          convertedCustomer: { select: { id: true, reference: true } },
          notesHistory: {
            orderBy: { createdAt: "desc" },
            include: { author: { select: { id: true, firstName: true, lastName: true } } },
          },
          assignments: {
            orderBy: { assignedAt: "desc" },
            include: { assignedTo: { select: { id: true, firstName: true, lastName: true } } },
          },
        },
      }),
      "Lead",
    );
    const checklists = await getJourneyChecklists(ctx.prisma, ctx.user.organizationId);
    const progress = readProgress(l.journeyChecklist);
    const requirementProgress = readProgress(l.serviceRequirements);
    const serviceDetails = readDetails(l.serviceDetails);
    const blockers = phaseBlockers(l, l.service, checklists);

    // Names for assigners and checklist tickers, limited to the user's organization.
    const userIds = [
      ...new Set([
        ...l.assignments.map((a) => a.assignedById),
        ...Object.values(progress).map((p) => p.doneById),
        ...Object.values(requirementProgress).map((p) => p.doneById),
      ]),
    ];
    const users = await ctx.prisma.user.findMany({
      where: { id: { in: userIds }, organizationId: ctx.user.organizationId },
      select: { id: true, firstName: true, lastName: true },
    });
    const nameOf = new Map(users.map((u) => [u.id, fullName(u)]));

    const current = phaseIndex(l.journeyPhase);
    const converted = l.status === "CONVERTED";
    const journey = LEAD_JOURNEY_PHASES.map((phase, i) => ({
      phase,
      ...LEAD_JOURNEY_PHASE_INFO[phase],
      state: (converted || i < current ? "done" : i === current ? "current" : "upcoming") as "done" | "current" | "upcoming",
      checklist: checklists[phase].map((item) => {
        const done = progress[item.id];
        return {
          ...item,
          done: !!done,
          doneAt: done?.doneAt ?? null,
          doneBy: done ? (nameOf.get(done.doneById) ?? "Unknown user") : null,
        };
      }),
      blockers: blockers[phase],
    }));

    const s = l.service;
    const formFields = parseServiceFields(s?.formFields);
    const requirements = parseServiceRequirements(s?.requirements);
    // Only requirements that apply to the current answers are shown and enforced.
    const serviceRequirements = applicableRequirements(requirements, serviceDetails).map((r) => {
      const done = requirementProgress[r.id];
      return {
        ...r,
        done: !!done,
        doneAt: done?.doneAt ?? null,
        doneBy: done ? (nameOf.get(done.doneById) ?? "Unknown user") : null,
      };
    });
    return {
      id: l.id,
      reference: l.reference,
      name: leadName(l),
      firstName: l.firstName,
      lastName: l.lastName,
      businessName: l.businessName,
      phone: l.phone,
      email: l.email,
      customerType: l.customerType,
      status: l.status,
      temperature: l.temperature,
      journeyPhase: l.journeyPhase,
      journey,
      service: s
        ? {
            id: s.id,
            name: s.name,
            category: s.category,
            isActive: s.isActive,
            currency: s.currency,
            minAmount: money(s.minAmount),
            maxAmount: money(s.maxAmount),
            minTermMonths: s.minTermMonths,
            maxTermMonths: s.maxTermMonths,
            description: s.description,
            formFields,
            requirements,
          }
        : null,
      // Values for the service's own fields, and its applicable requirements (Qualification)
      serviceDetails,
      serviceRequirements,
      // First contact
      firstContactAt: l.firstContactAt,
      firstContactChannel: l.firstContactChannel,
      firstContactOutcome: l.firstContactOutcome,
      // Needs assessment
      estimatedAmount: money(l.estimatedAmount),
      currency: l.currency,
      requestedTermMonths: l.requestedTermMonths,
      loanPurpose: l.loanPurpose,
      monthlyIncome: money(l.monthlyIncome),
      hasExistingLoans: l.hasExistingLoans,
      existingLoansNotes: l.existingLoansNotes,
      // Closing and history
      interestedProduct: l.interestedProduct,
      disqualificationReason: l.disqualificationReason,
      lostReason: l.lostReason,
      notes: l.notes,
      convertedAt: l.convertedAt,
      lastContactedAt: l.lastContactedAt,
      nextFollowUpAt: l.nextFollowUpAt,
      createdAt: l.createdAt,
      updatedAt: l.updatedAt,
      owner: person(l.owner),
      createdBy: person(l.createdBy),
      source: l.source,
      campaign: l.campaign,
      branch: l.branch,
      convertedCustomer: l.convertedCustomer,
      noteHistory: l.notesHistory.map((n) => ({ id: n.id, body: n.body, createdAt: n.createdAt, author: person(n.author) })),
      assignments: l.assignments.map((a) => ({
        id: a.id,
        assignedTo: person(a.assignedTo),
        assignedBy: nameOf.get(a.assignedById) ?? "Unknown user",
        reason: a.reason,
        assignedAt: a.assignedAt,
        endedAt: a.endedAt,
      })),
    };
  }),

  /** Creating a lead is the Capture phase. */
  create: manage.input(leadCreateSchema).mutation(async ({ ctx, input }) => {
    const branchId = await resolveBranch(ctx.prisma, ctx.user, input.branchId);
    await assertLeadOwnerAccess(ctx.prisma, ctx.user.organizationId, input.ownerId, branchId);
    await assertSource(ctx.prisma, ctx.user, input.sourceId);
    const service = await findActiveService(ctx.prisma, ctx.user, input.serviceId);
    const { details: serviceDetails } = applyServiceDetails(service, {}, input.serviceDetails, "CAPTURE");
    const normalizedPhone = normalizePhone(input.phone)!;
    const normalizedEmail = normalizeEmail(input.email);
    // Chosen campaign, or automatic attribution when this number received a campaign SMS recently.
    const chosenCampaign = input.campaignId ? await findLinkableCampaign(ctx.prisma, ctx.user, input.campaignId, ATTRIBUTABLE_STATUSES) : null;
    const autoCampaign = chosenCampaign ? null : await recentCampaignMessage(ctx.prisma, ctx.user.organizationId, normalizedPhone);
    const campaignId = chosenCampaign?.id ?? autoCampaign?.campaign.id ?? null;

    if (!input.confirmDuplicate) {
      const duplicates = await findDuplicates(ctx.prisma, ctx.user, { normalizedPhone, normalizedEmail });
      if (duplicates.length > 0) return { created: false as const, duplicates };
    }

    const ownerId = input.ownerId ?? ctx.user.id;
    const lead = await withUniqueRetry(() =>
      ctx.prisma.$transaction(async (tx) => {
        const created = await tx.lead.create({
          data: {
            organizationId: ctx.user.organizationId,
            branchId,
            sourceId: input.sourceId,
            serviceId: input.serviceId,
            campaignId,
            ownerId,
            createdById: ctx.user.id,
            reference: generateReference("LEAD"),
            firstName: input.firstName,
            lastName: input.lastName,
            businessName: input.businessName,
            email: input.email,
            normalizedEmail,
            phone: input.phone,
            normalizedPhone,
            customerType: input.customerType,
            temperature: input.temperature,
            notes: input.notes,
            serviceDetails,
          },
        });
        await tx.leadAssignment.create({
          data: { organizationId: ctx.user.organizationId, leadId: created.id, assignedToId: ownerId, assignedById: ctx.user.id, reason: "Initial owner" },
        });
        const event = await audit(
          ctx,
          {
            action: "lead.created",
            entityType: "Lead",
            entityId: created.id,
            after: { reference: created.reference, branchId, ownerId, sourceId: input.sourceId, serviceId: input.serviceId, campaignId, duplicateConfirmed: input.confirmDuplicate },
            metadata: { serviceFields: Object.keys(serviceDetails), campaignAttribution: chosenCampaign ? "chosen" : autoCampaign ? "received_campaign_sms" : null },
          },
          tx,
        );
        await notifyLeadOwner(tx, ctx.user, { id: created.id, reference: created.reference, ownerId }, event.id);
        await publishLeadEvent(tx, "lead.created", created.id, event.id, ctx.user.id);
        return created;
      }),
    );
    return {
      created: true as const,
      id: lead.id,
      /** Set when the lead was linked to a campaign automatically because they received its SMS. */
      campaignAutoLinked: autoCampaign ? { id: autoCampaign.campaign.id, name: autoCampaign.campaign.name, receivedAt: autoCampaign.receivedAt } : null,
    };
  }),

  updateCapture: manage.input(leadUpdateCaptureSchema).mutation(async ({ ctx, input }) => {
    const existing = await scopedLead(ctx.prisma, ctx.user, input.id);
    assertOpen(existing);
    await assertSource(ctx.prisma, ctx.user, input.sourceId);
    const serviceChanged = input.serviceId !== existing.serviceId;
    if (serviceChanged && phaseIndex(existing.journeyPhase) >= phaseIndex("QUALIFICATION")) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "The service can't be changed once the lead is in Qualification. Go back to Needs assessment first.",
      });
    }
    const service = serviceChanged ? await findActiveService(ctx.prisma, ctx.user, input.serviceId) : existing.service;
    const campaignId = input.campaignId ?? null;
    if (campaignId && campaignId !== existing.campaignId) await findLinkableCampaign(ctx.prisma, ctx.user, campaignId, ATTRIBUTABLE_STATUSES);
    // Values for fields the new service doesn't have are kept in storage but ignored.
    const { details: serviceDetails, changedKeys } = applyServiceDetails(service, readDetails(existing.serviceDetails), input.serviceDetails, "CAPTURE");
    const data = {
      firstName: input.firstName,
      lastName: input.lastName,
      businessName: input.businessName ?? null,
      phone: input.phone,
      normalizedPhone: normalizePhone(input.phone)!,
      email: input.email ?? null,
      normalizedEmail: normalizeEmail(input.email),
      customerType: input.customerType,
      sourceId: input.sourceId,
      serviceId: input.serviceId,
      campaignId,
      temperature: input.temperature,
      notes: input.notes ?? null,
    };
    const changed = (Object.keys(data) as (keyof typeof data)[]).filter((k) => String(existing[k] ?? "") !== String(data[k] ?? ""));
    await ctx.prisma.$transaction(async (tx) => {
      await tx.lead.update({ where: { id: existing.id }, data: { ...data, serviceDetails } });
      // Only field names are audited: service answers can include personal or financial details.
      await audit(
        ctx,
        {
          action: "lead.capture_updated",
          entityType: "Lead",
          entityId: existing.id,
          metadata: {
            changedFields: changed,
            changedServiceFields: changedKeys,
            ...(serviceChanged ? { serviceChangedFrom: existing.serviceId, serviceChangedTo: input.serviceId } : {}),
          },
        },
        tx,
      );
    });
    return { ok: true as const };
  }),

  updateFirstContact: manage.input(leadUpdateFirstContactSchema).mutation(async ({ ctx, input }) => {
    const existing = await scopedLead(ctx.prisma, ctx.user, input.id);
    assertOpen(existing);
    assertReached(existing, "FIRST_CONTACT");
    if (input.firstContactAt && input.firstContactAt.getTime() > Date.now() + 5 * 60_000) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "The first contact can't be in the future." });
    }
    const data = {
      firstContactAt: input.firstContactAt ?? null,
      firstContactChannel: input.firstContactChannel ?? null,
      firstContactOutcome: input.firstContactOutcome ?? null,
      nextFollowUpAt: input.nextFollowUpAt ?? null,
      ...(input.firstContactAt && (!existing.lastContactedAt || existing.lastContactedAt < input.firstContactAt)
        ? { lastContactedAt: input.firstContactAt }
        : {}),
    };
    await ctx.prisma.$transaction(async (tx) => {
      await tx.lead.update({ where: { id: existing.id }, data });
      await syncFollowUpTask(tx, ctx, existing, data.nextFollowUpAt);
      await audit(
        ctx,
        {
          action: "lead.first_contact_updated",
          entityType: "Lead",
          entityId: existing.id,
          after: { firstContactAt: data.firstContactAt?.toISOString() ?? null, firstContactChannel: data.firstContactChannel },
        },
        tx,
      );
    });
    return { ok: true as const };
  }),

  updateNeedsAssessment: manage.input(leadUpdateNeedsAssessmentSchema).mutation(async ({ ctx, input }) => {
    const existing = await scopedLead(ctx.prisma, ctx.user, input.id);
    assertOpen(existing);
    assertReached(existing, "NEEDS_ASSESSMENT");
    if (input.loanPurposeId) await assertLoanPurpose(ctx.prisma, ctx.user, input.loanPurposeId, existing.loanPurposeId);
    const { details: serviceDetails, changedKeys } = applyServiceDetails(
      existing.service,
      readDetails(existing.serviceDetails),
      input.serviceDetails,
      "NEEDS_ASSESSMENT",
    );
    const data = {
      estimatedAmount: input.estimatedAmount ? new Prisma.Decimal(input.estimatedAmount) : null,
      currency: input.estimatedAmount ? input.currency : null,
      requestedTermMonths: input.requestedTermMonths ?? null,
      loanPurposeId: input.loanPurposeId ?? null,
      monthlyIncome: input.monthlyIncome ? new Prisma.Decimal(input.monthlyIncome) : null,
      hasExistingLoans: input.hasExistingLoans ?? null,
      existingLoansNotes: input.existingLoansNotes ?? null,
      serviceDetails,
    };
    await ctx.prisma.$transaction(async (tx) => {
      await tx.lead.update({ where: { id: existing.id }, data });
      // Amounts are business data, not identity data, so they're safe to keep in the audit trail.
      await audit(
        ctx,
        {
          action: "lead.needs_assessment_updated",
          entityType: "Lead",
          entityId: existing.id,
          before: { estimatedAmount: money(existing.estimatedAmount), requestedTermMonths: existing.requestedTermMonths },
          after: { estimatedAmount: money(data.estimatedAmount), currency: data.currency, requestedTermMonths: data.requestedTermMonths },
          metadata: { changedServiceFields: changedKeys },
        },
        tx,
      );
    });
    return { ok: true as const };
  }),

  setChecklistItem: manage.input(leadSetChecklistItemSchema).mutation(async ({ ctx, input }) => {
    const existing = await scopedLead(ctx.prisma, ctx.user, input.id);
    assertOpen(existing);
    const checklists = await getJourneyChecklists(ctx.prisma, ctx.user.organizationId);
    const match = findChecklistItem(checklists, input.itemId);
    if (!match) throw new TRPCError({ code: "BAD_REQUEST", message: "That checklist item no longer exists." });
    assertReached(existing, match.phase);

    const progress = readProgress(existing.journeyChecklist);
    if (input.done === !!progress[input.itemId]) return { ok: true as const };
    if (input.done) progress[input.itemId] = { doneAt: new Date().toISOString(), doneById: ctx.user.id };
    else delete progress[input.itemId];

    await ctx.prisma.$transaction(async (tx) => {
      await tx.lead.update({ where: { id: existing.id }, data: { journeyChecklist: progress } });
      await audit(
        ctx,
        {
          action: input.done ? "lead.checklist_ticked" : "lead.checklist_unticked",
          entityType: "Lead",
          entityId: existing.id,
          metadata: { phase: match.phase, itemId: match.item.id, label: match.item.label },
        },
        tx,
      );
    });
    return { ok: true as const };
  }),

  /** Tick or untick one of the service's requirements. Requirements belong to Qualification. */
  setServiceRequirement: manage.input(leadSetServiceRequirementSchema).mutation(async ({ ctx, input }) => {
    const existing = await scopedLead(ctx.prisma, ctx.user, input.id);
    assertOpen(existing);
    assertReached(existing, "QUALIFICATION");
    if (!existing.service) throw new TRPCError({ code: "BAD_REQUEST", message: "Choose a service for this lead first." });
    const requirement = applicableRequirements(parseServiceRequirements(existing.service.requirements), readDetails(existing.serviceDetails)).find(
      (r) => r.id === input.requirementId,
    );
    if (!requirement) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "That requirement doesn't apply to this lead's service. Refresh and try again." });
    }

    const progress = readProgress(existing.serviceRequirements);
    if (input.done === !!progress[requirement.id]) return { ok: true as const };
    if (input.done) progress[requirement.id] = { doneAt: new Date().toISOString(), doneById: ctx.user.id };
    else delete progress[requirement.id];

    await ctx.prisma.$transaction(async (tx) => {
      await tx.lead.update({ where: { id: existing.id }, data: { serviceRequirements: progress } });
      await audit(
        ctx,
        {
          action: input.done ? "lead.requirement_ticked" : "lead.requirement_unticked",
          entityType: "Lead",
          entityId: existing.id,
          metadata: { serviceId: existing.serviceId, requirementId: requirement.id, label: requirement.label },
        },
        tx,
      );
    });
    return { ok: true as const };
  }),

  advancePhase: manage.input(leadAdvancePhaseSchema).mutation(async ({ ctx, input }) => {
    const existing = await scopedLead(ctx.prisma, ctx.user, input.id);
    assertOpen(existing);
    const from = existing.journeyPhase;
    const to = nextPhase(from);
    if (!to) throw new TRPCError({ code: "BAD_REQUEST", message: "This is the last phase. Convert the lead to a customer instead." });

    const checklists = await getJourneyChecklists(ctx.prisma, ctx.user.organizationId);
    const blockers = blockersThrough(existing, checklists, from);
    if (blockers.length > 0) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `Finish ${phaseLabel(blockers[0]!.phase)} first: ${blockers.map((b) => b.blocker).join("; ")}.`,
      });
    }

    await ctx.prisma.$transaction(async (tx) => {
      // Guard against two people advancing the same lead at once.
      const moved = await tx.lead.updateMany({
        where: { id: existing.id, journeyPhase: from, status: { notIn: [...CLOSED] } },
        data: { journeyPhase: to, status: PHASE_ENTRY_STATUS[to] },
      });
      if (moved.count === 0) throw new TRPCError({ code: "CONFLICT", message: "This lead was changed by someone else. Refresh and try again." });
      await audit(
        ctx,
        {
          action: "lead.phase_advanced",
          entityType: "Lead",
          entityId: existing.id,
          before: { journeyPhase: from, status: existing.status },
          after: { journeyPhase: to, status: PHASE_ENTRY_STATUS[to] },
        },
        tx,
      );
    });
    return { ok: true as const, journeyPhase: to };
  }),

  goBackPhase: manage.input(leadGoBackPhaseSchema).mutation(async ({ ctx, input }) => {
    const existing = await scopedLead(ctx.prisma, ctx.user, input.id);
    assertOpen(existing);
    const from = existing.journeyPhase;
    const to = previousPhase(from);
    if (!to) throw new TRPCError({ code: "BAD_REQUEST", message: "This lead is already in the first phase." });
    await ctx.prisma.$transaction(async (tx) => {
      const moved = await tx.lead.updateMany({
        where: { id: existing.id, journeyPhase: from, status: { notIn: [...CLOSED] } },
        data: { journeyPhase: to, status: PHASE_ENTRY_STATUS[to] },
      });
      if (moved.count === 0) throw new TRPCError({ code: "CONFLICT", message: "This lead was changed by someone else. Refresh and try again." });
      await audit(
        ctx,
        {
          action: "lead.phase_reverted",
          entityType: "Lead",
          entityId: existing.id,
          before: { journeyPhase: from },
          after: { journeyPhase: to },
          metadata: { reason: input.reason },
        },
        tx,
      );
    });
    return { ok: true as const, journeyPhase: to };
  }),

  /** Mark a lead lost or disqualified. The reason is a lookup label or free text. */
  close: manage.input(leadCloseSchema).mutation(async ({ ctx, input }) => {
    const existing = await scopedLead(ctx.prisma, ctx.user, input.id);
    assertOpen(existing);
    await ctx.prisma.$transaction(async (tx) => {
      await tx.lead.update({
        where: { id: existing.id },
        data: {
          status: input.outcome,
          lostReason: input.outcome === "LOST" ? input.reason : null,
          disqualificationReason: input.outcome === "DISQUALIFIED" ? input.reason : null,
        },
      });
      await cancelFollowUpTask(tx, ctx, existing.id, input.outcome === "LOST" ? "Lead marked lost" : "Lead disqualified");
      await audit(
        ctx,
        {
          action: input.outcome === "LOST" ? "lead.lost" : "lead.disqualified",
          entityType: "Lead",
          entityId: existing.id,
          before: { status: existing.status },
          after: { status: input.outcome, reason: input.reason },
        },
        tx,
      );
    });
    return { ok: true as const };
  }),

  /** Reopen a lost or disqualified lead; it returns to the phase it was in. */
  reopen: manage.input(leadReopenSchema).mutation(async ({ ctx, input }) => {
    const existing = await scopedLead(ctx.prisma, ctx.user, input.id);
    if (existing.status !== "LOST" && existing.status !== "DISQUALIFIED") {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Only lost or disqualified leads can be reopened." });
    }
    const status = PHASE_ENTRY_STATUS[existing.journeyPhase];
    await ctx.prisma.$transaction(async (tx) => {
      await tx.lead.update({ where: { id: existing.id }, data: { status, lostReason: null, disqualificationReason: null } });
      await audit(
        ctx,
        {
          action: "lead.reopened",
          entityType: "Lead",
          entityId: existing.id,
          before: { status: existing.status, reason: existing.lostReason ?? existing.disqualificationReason },
          after: { status, journeyPhase: existing.journeyPhase },
        },
        tx,
      );
    });
    return { ok: true as const };
  }),

  assign: manage.input(leadAssignSchema).mutation(async ({ ctx, input }) => {
    const existing = await scopedLead(ctx.prisma, ctx.user, input.id);
    await assertLeadOwnerAccess(ctx.prisma, ctx.user.organizationId, input.ownerId, existing.branchId);
    if (existing.ownerId === input.ownerId) return { ok: true as const };
    const now = new Date();
    await ctx.prisma.$transaction(async (tx) => {
      await tx.leadAssignment.updateMany({ where: { leadId: existing.id, endedAt: null }, data: { endedAt: now } });
      await tx.leadAssignment.create({
        data: {
          organizationId: ctx.user.organizationId,
          leadId: existing.id,
          assignedToId: input.ownerId,
          assignedById: ctx.user.id,
          reason: input.reason,
          assignedAt: now,
        },
      });
      await tx.lead.update({ where: { id: existing.id }, data: { ownerId: input.ownerId } });
      const event = await audit(
        ctx,
        {
          action: "lead.assigned",
          entityType: "Lead",
          entityId: existing.id,
          before: { ownerId: existing.ownerId },
          after: { ownerId: input.ownerId },
          ...(input.reason ? { metadata: { reason: input.reason } } : {}),
        },
        tx,
      );
      await notifyLeadOwner(tx, ctx.user, { id: existing.id, reference: existing.reference, ownerId: input.ownerId }, event.id, input.reason);
      await publishLeadEvent(tx, "lead.assigned", existing.id, event.id, ctx.user.id);
    });
    return { ok: true as const };
  }),

  addNote: manage.input(leadAddNoteSchema).mutation(async ({ ctx, input }) => {
    const existing = await scopedLead(ctx.prisma, ctx.user, input.id);
    return ctx.prisma.$transaction(async (tx) => {
      const note = await tx.leadNote.create({
        data: { organizationId: ctx.user.organizationId, leadId: existing.id, authorId: ctx.user.id, body: input.body },
      });
      await audit(ctx, { action: "lead.note_added", entityType: "Lead", entityId: existing.id, metadata: { noteId: note.id } }, tx);
      return { id: note.id };
    });
  }),

  /** Final step of the journey: create the customer and, optionally, an opportunity. */
  convert: manage.input(leadConvertSchema).mutation(async ({ ctx, input }) => {
    const lead = await scopedLead(ctx.prisma, ctx.user, input.id);
    if (lead.status === "CONVERTED" || lead.convertedCustomerId) {
      throw new TRPCError({ code: "CONFLICT", message: "This lead has already been converted." });
    }
    assertOpen(lead);
    if (lead.journeyPhase !== "CONVERSION") {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Take the lead through every phase before converting it." });
    }
    const checklists = await getJourneyChecklists(ctx.prisma, ctx.user.organizationId);
    const blockers = blockersThrough(lead, checklists, "CONVERSION");
    if (blockers.length > 0) {
      throw new TRPCError({ code: "BAD_REQUEST", message: `Before converting: ${blockers.map((b) => b.blocker).join("; ")}.` });
    }

    let stage: string | undefined;
    let currency = lead.currency;
    if (input.createOpportunity) {
      [stage] = await getPipelineStages(ctx.prisma, ctx.user.organizationId);
      if (!currency) {
        const org = await ctx.prisma.organization.findUnique({ where: { id: ctx.user.organizationId }, select: { currency: true } });
        currency = org?.currency ?? "ZMW";
      }
    }

    const business = lead.customerType === "BUSINESS";
    const profile = {
      customerType: lead.customerType,
      firstName: business ? null : lead.firstName,
      lastName: business ? null : lead.lastName,
      businessName: business ? (lead.businessName ?? fullName(lead)) : null,
    };
    const name = leadName(lead);

    const result = await withUniqueRetry(() =>
      ctx.prisma.$transaction(async (tx) => {
        // Re-check inside the transaction so two simultaneous conversions can't both succeed.
        const claimed = await tx.lead.updateMany({
          where: { id: lead.id, convertedCustomerId: null, status: { notIn: [...CLOSED] } },
          data: { status: "CONVERTED", convertedAt: new Date() },
        });
        if (claimed.count === 0) throw new TRPCError({ code: "CONFLICT", message: "This lead has already been converted." });

        const customer = await tx.customer.create({
          data: {
            organizationId: lead.organizationId,
            branchId: lead.branchId,
            ownerId: lead.ownerId,
            createdById: ctx.user.id,
            reference: generateReference("CUST"),
            ...profile,
            status: "ACTIVE",
            normalizedName: normalizeName(profile),
            primaryPhone: lead.phone,
            normalizedPhone: lead.normalizedPhone,
            primaryEmail: lead.email,
            normalizedEmail: lead.normalizedEmail,
            notes: lead.notes,
          },
        });
        // Business leads keep the person they dealt with as the primary contact.
        if (business) {
          await tx.customerContact.create({
            data: {
              organizationId: lead.organizationId,
              customerId: customer.id,
              name: fullName(lead),
              relationship: "Primary contact",
              phone: lead.phone,
              email: lead.email,
              isPrimary: true,
            },
          });
        }
        await tx.lead.update({ where: { id: lead.id }, data: { convertedCustomerId: customer.id } });
        await cancelFollowUpTask(tx, ctx, lead.id, "Lead converted to a customer");
        await recomputeCompleteness(tx, customer.id);
        await audit(
          ctx,
          { action: "lead.converted", entityType: "Lead", entityId: lead.id, before: { status: lead.status }, after: { status: "CONVERTED", customerId: customer.id } },
          tx,
        );
        await audit(
          ctx,
          { action: "customer.created", entityType: "Customer", entityId: customer.id, after: { reference: customer.reference, fromLeadId: lead.id } },
          tx,
        );

        let opportunityId: string | undefined;
        if (input.createOpportunity && stage) {
          const opportunity = await createOpportunity(tx, ctx, {
            branchId: lead.branchId,
            customerId: customer.id,
            leadId: lead.id,
            ownerId: lead.ownerId ?? ctx.user.id,
            name: lead.service ? `${lead.service.name} — ${name}` : name,
            stage,
            estimatedValue: lead.estimatedAmount,
            currency: currency ?? "ZMW",
            serviceId: lead.serviceId,
            campaignId: lead.campaignId,
            linkedName: name,
          });
          opportunityId = opportunity.id;
        }
        return { customerId: customer.id, opportunityId };
      }),
    );
    return result;
  }),
});

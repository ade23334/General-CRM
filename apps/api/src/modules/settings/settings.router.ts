import { TRPCError } from "@trpc/server";
import {
  byIdSchema,
  BRAND_IMAGE_KINDS,
  BRAND_IMAGE_MAX_BYTES,
  brandImageKindSchema,
  brandImageUploadSchema,
  leadSourceInputSchema,
  leadSourceSetActiveSchema,
  leadSourceUpdateSchema,
  organizationProfileSchema,
  pipelineStagesSchema,
  tagInputSchema,
  tagUpdateSchema,
  LEAD_JOURNEY_PHASE_INFO,
  LEAD_JOURNEY_PHASES,
  lookupListKeySchema,
  DEFAULT_JOURNEY_CHECKLISTS,
  journeyChecklistsUpdateSchema,
  slugifyLabel,
  parseServiceFields,
  parseServiceRequirements,
  type JourneyChecklists,
} from "@mfcrm/contracts";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { permissionProcedure, protectedProcedure, router } from "../../trpc/trpc.js";
import { audit } from "../../lib/audit.js";
import { isUniqueViolation, money } from "../../lib/records.js";
import { found, orgScope } from "../../lib/scope.js";
import { createHash } from "node:crypto";
import {
  brandImageBasePath,
  brandImageKey,
  brandImagePath,
  detectBrandImageType,
  getOrganizationBranding,
  ORGANIZATION_BRANDING_KEY,
  organizationIdentity,
} from "../../lib/organization-branding.js";
import {
  getJourneyChecklists,
  getPipelineStages,
  getRetiredChecklistIds,
  JOURNEY_CHECKLISTS_KEY,
  PIPELINE_STAGES_KEY,
  RETIRED_CHECKLIST_IDS_KEY,
} from "./settings.service.js";
import { lookupsRouter } from "./lookups.router.js";
import { servicesRouter } from "./services.router.js";

const manage = permissionProcedure("settings.manage");

function conflict(err: unknown, message: string): never {
  if (isUniqueViolation(err)) throw new TRPCError({ code: "CONFLICT", message });
  throw err;
}

const leadSourcesRouter = router({
  list: manage.query(async ({ ctx }) => {
    const sources = await ctx.prisma.leadSource.findMany({
      where: orgScope(ctx.user),
      include: { _count: { select: { leads: true } } },
      orderBy: [{ isActive: "desc" }, { name: "asc" }],
    });
    return sources.map(({ _count, ...s }) => ({ ...s, leadCount: _count.leads }));
  }),

  create: manage.input(leadSourceInputSchema).mutation(async ({ ctx, input }) => {
    try {
      return await ctx.prisma.$transaction(async (tx) => {
        const source = await tx.leadSource.create({
          data: { organizationId: ctx.user.organizationId, code: input.code, name: input.name, description: input.description ?? null },
        });
        await audit(ctx, { action: "settings.lead_source_created", entityType: "LeadSource", entityId: source.id, after: { code: source.code, name: source.name } }, tx);
        return source;
      });
    } catch (err) {
      conflict(err, `A lead source with code ${input.code} already exists.`);
    }
  }),

  update: manage.input(leadSourceUpdateSchema).mutation(async ({ ctx, input }) => {
    const before = found(await ctx.prisma.leadSource.findFirst({ where: { id: input.id, ...orgScope(ctx.user) } }), "Lead source");
    try {
      return await ctx.prisma.$transaction(async (tx) => {
        const source = await tx.leadSource.update({
          where: { id: input.id },
          data: { code: input.code, name: input.name, description: input.description ?? null },
        });
        await audit(
          ctx,
          {
            action: "settings.lead_source_updated",
            entityType: "LeadSource",
            entityId: source.id,
            before: { code: before.code, name: before.name, description: before.description },
            after: { code: source.code, name: source.name, description: source.description },
          },
          tx,
        );
        return source;
      });
    } catch (err) {
      conflict(err, `A lead source with code ${input.code} already exists.`);
    }
  }),

  setActive: manage.input(leadSourceSetActiveSchema).mutation(async ({ ctx, input }) => {
    const before = found(await ctx.prisma.leadSource.findFirst({ where: { id: input.id, ...orgScope(ctx.user) } }), "Lead source");
    return ctx.prisma.$transaction(async (tx) => {
      const source = await tx.leadSource.update({ where: { id: input.id }, data: { isActive: input.isActive } });
      await audit(
        ctx,
        {
          action: input.isActive ? "settings.lead_source_activated" : "settings.lead_source_deactivated",
          entityType: "LeadSource",
          entityId: source.id,
          before: { isActive: before.isActive },
          after: { isActive: source.isActive },
        },
        tx,
      );
      return source;
    });
  }),
});

const tagsRouter = router({
  list: manage.query(async ({ ctx }) => {
    const tags = await ctx.prisma.tag.findMany({
      where: orgScope(ctx.user),
      include: { _count: { select: { customerTags: true } } },
      orderBy: { name: "asc" },
    });
    return tags.map(({ _count, ...t }) => ({ ...t, customerCount: _count.customerTags }));
  }),

  create: manage.input(tagInputSchema).mutation(async ({ ctx, input }) => {
    try {
      return await ctx.prisma.$transaction(async (tx) => {
        const tag = await tx.tag.create({ data: { organizationId: ctx.user.organizationId, name: input.name, color: input.color ?? null } });
        await audit(ctx, { action: "settings.tag_created", entityType: "Tag", entityId: tag.id, after: { name: tag.name, color: tag.color } }, tx);
        return tag;
      });
    } catch (err) {
      conflict(err, `A tag named "${input.name}" already exists.`);
    }
  }),

  update: manage.input(tagUpdateSchema).mutation(async ({ ctx, input }) => {
    const before = found(await ctx.prisma.tag.findFirst({ where: { id: input.id, ...orgScope(ctx.user) } }), "Tag");
    try {
      return await ctx.prisma.$transaction(async (tx) => {
        const tag = await tx.tag.update({ where: { id: input.id }, data: { name: input.name, color: input.color ?? null } });
        await audit(
          ctx,
          { action: "settings.tag_updated", entityType: "Tag", entityId: tag.id, before: { name: before.name, color: before.color }, after: { name: tag.name, color: tag.color } },
          tx,
        );
        return tag;
      });
    } catch (err) {
      conflict(err, `A tag named "${input.name}" already exists.`);
    }
  }),

  delete: manage.input(byIdSchema).mutation(async ({ ctx, input }) => {
    const tag = found(
      await ctx.prisma.tag.findFirst({ where: { id: input.id, ...orgScope(ctx.user) }, include: { _count: { select: { customerTags: true } } } }),
      "Tag",
    );
    if (tag._count.customerTags > 0) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `This tag is on ${tag._count.customerTags} customer(s). Rename it instead, or remove it from those customers first.`,
      });
    }
    await ctx.prisma.$transaction(async (tx) => {
      await tx.tag.delete({ where: { id: tag.id } });
      await audit(ctx, { action: "settings.tag_deleted", entityType: "Tag", entityId: tag.id, before: { name: tag.name, color: tag.color } }, tx);
    });
    return { ok: true as const };
  }),
});

export const settingsRouter = router({
  /** Active lead sources for pickers. */
  leadSourceOptions: protectedProcedure.query(({ ctx }) =>
    ctx.prisma.leadSource.findMany({
      where: { ...orgScope(ctx.user), isActive: true },
      select: { id: true, code: true, name: true },
      orderBy: { name: "asc" },
    }),
  ),

  /** Customer tags for pickers. */
  tagOptions: protectedProcedure.query(({ ctx }) =>
    ctx.prisma.tag.findMany({
      where: orgScope(ctx.user),
      select: { id: true, name: true, color: true },
      orderBy: { name: "asc" },
    }),
  ),

  /** Ordered opportunity pipeline stages. */
  pipelineStages: protectedProcedure.query(({ ctx }) => getPipelineStages(ctx.prisma, ctx.user.organizationId)),

  /** Active services for dropdowns, with amount/term limits (amounts as decimal strings). */
  serviceOptions: protectedProcedure.query(async ({ ctx }) => {
    const services = await ctx.prisma.service.findMany({
      where: { ...orgScope(ctx.user), isActive: true },
      orderBy: [{ category: "asc" }, { sortOrder: "asc" }, { name: "asc" }],
    });
    return services.map((s) => ({
      id: s.id,
      code: s.code,
      name: s.name,
      category: s.category,
      currency: s.currency,
      minAmount: money(s.minAmount),
      maxAmount: money(s.maxAmount),
      minTermMonths: s.minTermMonths,
      maxTermMonths: s.maxTermMonths,
      description: s.description,
      formFields: parseServiceFields(s.formFields),
      requirements: parseServiceRequirements(s.requirements),
    }));
  }),

  /** Active values of one admin-managed dropdown list. */
  lookupOptions: protectedProcedure.input(z.object({ listKey: lookupListKeySchema })).query(({ ctx, input }) =>
    ctx.prisma.lookupValue.findMany({
      where: { ...orgScope(ctx.user), listKey: input.listKey, isActive: true },
      select: { id: true, code: true, label: true },
      orderBy: [{ sortOrder: "asc" }, { label: "asc" }],
    }),
  ),

  /** The lead journey: fixed phases with their configured checklists. */
  leadJourney: protectedProcedure.query(async ({ ctx }) => {
    const checklists = await getJourneyChecklists(ctx.prisma, ctx.user.organizationId);
    return LEAD_JOURNEY_PHASES.map((phase) => ({ phase, ...LEAD_JOURNEY_PHASE_INFO[phase], checklist: checklists[phase] }));
  }),

  organization: manage.query(async ({ ctx }) => {
    const org = found(await ctx.prisma.organization.findUnique({ where: { id: ctx.user.organizationId } }), "Organization");
    const branding = await getOrganizationBranding(ctx.prisma, org.id);
    return { id: org.id, name: org.name, code: org.code, timezone: org.timezone, currency: org.currency, ...organizationIdentity(org.name, branding) };
  }),

  updateOrganization: manage.input(organizationProfileSchema).mutation(async ({ ctx, input }) => {
    const before = found(await ctx.prisma.organization.findUnique({ where: { id: ctx.user.organizationId } }), "Organization");
    const beforeBranding = await getOrganizationBranding(ctx.prisma, before.id);
    const branding = {
      brandName: input.brandName ?? "",
      shortName: input.shortName ?? "",
      tagline: input.tagline ?? "",
      logoUrl: input.logoUrl ?? "",
      heroImageUrl: input.heroImageUrl ?? "",
      primaryColor: input.primaryColor,
      accentColor: input.accentColor,
    };
    return ctx.prisma.$transaction(async (tx) => {
      const org = await tx.organization.update({
        where: { id: ctx.user.organizationId },
        data: { name: input.name, timezone: input.timezone, currency: input.currency },
      });
      await tx.systemSetting.upsert({
        where: { organizationId_key: { organizationId: org.id, key: ORGANIZATION_BRANDING_KEY } },
        update: { value: branding },
        create: { organizationId: org.id, key: ORGANIZATION_BRANDING_KEY, value: branding, description: "Organization name, logo and visual identity" },
      });
      await audit(
        ctx,
        {
          action: "settings.organization_updated",
          entityType: "Organization",
          entityId: org.id,
          severity: "WARNING",
          before: { name: before.name, timezone: before.timezone, currency: before.currency, ...beforeBranding },
          after: { name: org.name, timezone: org.timezone, currency: org.currency, ...branding },
        },
        tx,
      );
      // Drop uploaded images the profile no longer points at (replaced by a link or cleared).
      for (const kind of BRAND_IMAGE_KINDS) {
        const url = kind === "logo" ? branding.logoUrl : branding.heroImageUrl;
        if (!url.startsWith(brandImageBasePath(org.id, kind))) {
          await tx.systemSetting.deleteMany({ where: { organizationId: org.id, key: brandImageKey(kind) } });
        }
      }
      return { id: org.id, name: org.name, code: org.code, timezone: org.timezone, currency: org.currency, ...organizationIdentity(org.name, branding) };
    });
  }),

  /** Stores an uploaded logo or hero image and makes it live straight away. Returns its URL. */
  uploadBrandImage: manage.input(brandImageUploadSchema).mutation(async ({ ctx, input }) => {
    const buf = Buffer.from(input.dataBase64, "base64");
    const label = input.kind === "logo" ? "Logo" : "Hero image";
    const maxMb = BRAND_IMAGE_MAX_BYTES[input.kind] / (1024 * 1024);
    if (buf.length === 0) throw new TRPCError({ code: "BAD_REQUEST", message: "The image file is empty." });
    if (buf.length > BRAND_IMAGE_MAX_BYTES[input.kind]) {
      throw new TRPCError({ code: "BAD_REQUEST", message: `${label} must be ${maxMb} MB or smaller.` });
    }
    const mimeType = detectBrandImageType(buf);
    if (!mimeType) throw new TRPCError({ code: "BAD_REQUEST", message: "Use a PNG, JPEG or WebP image." });

    const organizationId = ctx.user.organizationId;
    const hash = createHash("sha256").update(buf).digest("hex").slice(0, 16);
    const url = brandImagePath(organizationId, input.kind, hash);
    const field = input.kind === "logo" ? "logoUrl" : "heroImageUrl";
    const before = await getOrganizationBranding(ctx.prisma, organizationId);
    const branding = { ...before, [field]: url };

    // Raw SQL: Prisma's JSON serialisation takes tens of seconds for a value this size; this takes about one.
    // Kept outside the transaction so the slow network write can't expire it. Until the branding row
    // below points at the new hash, the old URL simply serves the new picture.
    await ctx.prisma.$executeRaw`
      INSERT INTO core."SystemSetting" (id, "organizationId", key, value, description, "isSecret", "updatedAt")
      VALUES (
        gen_random_uuid(), ${organizationId}::uuid, ${brandImageKey(input.kind)},
        jsonb_build_object('mimeType', ${mimeType}::text, 'size', ${buf.length}::int, 'hash', ${hash}::text, 'data', ${buf.toString("base64")}::text),
        ${`Uploaded organization ${input.kind} image`}, false, now()
      )
      ON CONFLICT ("organizationId", key) DO UPDATE SET value = EXCLUDED.value, "updatedAt" = now()`;

    await ctx.prisma.$transaction(async (tx) => {
      await tx.systemSetting.upsert({
        where: { organizationId_key: { organizationId, key: ORGANIZATION_BRANDING_KEY } },
        update: { value: branding },
        create: { organizationId, key: ORGANIZATION_BRANDING_KEY, value: branding, description: "Organization name, logo and visual identity" },
      });
      await audit(
        ctx,
        {
          action: "settings.brand_image_uploaded",
          entityType: "Organization",
          entityId: organizationId,
          severity: "WARNING",
          before: { [field]: before[field] ?? "" },
          after: { [field]: url },
          metadata: { kind: input.kind, mimeType, size: buf.length },
        },
        tx,
      );
    });
    return { kind: input.kind, url };
  }),

  /** Deletes an uploaded logo or hero image; the app falls back to the brand name / default photo. */
  removeBrandImage: manage.input(brandImageKindSchema).mutation(async ({ ctx, input }) => {
    const organizationId = ctx.user.organizationId;
    const field = input.kind === "logo" ? "logoUrl" : "heroImageUrl";
    const before = await getOrganizationBranding(ctx.prisma, organizationId);
    await ctx.prisma.$transaction(async (tx) => {
      await tx.systemSetting.deleteMany({ where: { organizationId, key: brandImageKey(input.kind) } });
      if (before[field]) {
        await tx.systemSetting.update({
          where: { organizationId_key: { organizationId, key: ORGANIZATION_BRANDING_KEY } },
          data: { value: { ...before, [field]: "" } },
        });
      }
      await audit(
        ctx,
        {
          action: "settings.brand_image_removed",
          entityType: "Organization",
          entityId: organizationId,
          severity: "WARNING",
          before: { [field]: before[field] ?? "" },
          after: { [field]: "" },
          metadata: { kind: input.kind },
        },
        tx,
      );
    });
    return { kind: input.kind };
  }),

  updatePipelineStages: manage.input(pipelineStagesSchema).mutation(async ({ ctx, input }) => {
    const before = await getPipelineStages(ctx.prisma, ctx.user.organizationId);
    const removed = before.filter((s) => !input.stages.includes(s));
    if (removed.length) {
      // Read-only check so open opportunities are never left in a stage that no longer exists.
      const inUse = await ctx.prisma.opportunity.groupBy({
        by: ["stage"],
        where: { ...orgScope(ctx.user), deletedAt: null, status: "OPEN", stage: { in: removed } },
        _count: { _all: true },
      });
      if (inUse.length) {
        const detail = inUse.map((s) => `${s.stage} (${s._count._all})`).join(", ");
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `These stages still have open opportunities: ${detail}. Move those opportunities to another stage first.`,
        });
      }
    }
    await ctx.prisma.$transaction(async (tx) => {
      await tx.systemSetting.upsert({
        where: { organizationId_key: { organizationId: ctx.user.organizationId, key: PIPELINE_STAGES_KEY } },
        update: { value: input.stages },
        create: {
          organizationId: ctx.user.organizationId,
          key: PIPELINE_STAGES_KEY,
          value: input.stages,
          description: "Ordered opportunity pipeline stages",
        },
      });
      await audit(
        ctx,
        { action: "settings.pipeline_updated", entityType: "SystemSetting", entityId: PIPELINE_STAGES_KEY, before: { stages: before }, after: { stages: input.stages } },
        tx,
      );
    });
    return input.stages;
  }),

  /**
   * Replaces the per-phase checklists. Existing items keep their id (it's stored in leads' progress);
   * items sent without an id are new and get one derived from the label. Ids are never reused.
   */
  updateJourneyChecklists: manage.input(journeyChecklistsUpdateSchema).mutation(async ({ ctx, input }) => {
    const orgId = ctx.user.organizationId;
    const before = await getJourneyChecklists(ctx.prisma, orgId);
    const retired = await getRetiredChecklistIds(ctx.prisma, orgId);
    const currentIds = new Set(LEAD_JOURNEY_PHASES.flatMap((p) => before[p].map((i) => i.id)));
    const defaultIds = new Set(LEAD_JOURNEY_PHASES.flatMap((p) => DEFAULT_JOURNEY_CHECKLISTS[p].map((i) => i.id)));

    // Ids the client may send: current items, or the built-in defaults (used by "Reset to defaults").
    const used = new Set<string>();
    for (const phase of LEAD_JOURNEY_PHASES) {
      for (const item of input[phase]) {
        if (!item.id) continue;
        if (!currentIds.has(item.id) && !defaultIds.has(item.id)) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "A checklist item was changed elsewhere. Reload and try again." });
        }
        if (used.has(item.id)) {
          throw new TRPCError({ code: "BAD_REQUEST", message: `The checklist item "${item.label}" appears twice.` });
        }
        used.add(item.id);
      }
    }

    const taken = new Set([...used, ...retired, ...currentIds]);
    const next = {} as JourneyChecklists;
    for (const phase of LEAD_JOURNEY_PHASES) {
      next[phase] = input[phase].map((item) => {
        if (item.id) return { id: item.id, label: item.label, required: item.required };
        const base = slugifyLabel(item.label);
        let id = base;
        for (let n = 2; taken.has(id); n++) id = `${base}_${n}`;
        taken.add(id);
        return { id, label: item.label, required: item.required };
      });
    }
    const nextIds = new Set(LEAD_JOURNEY_PHASES.flatMap((p) => next[p].map((i) => i.id)));
    const removed = [...currentIds].filter((id) => !nextIds.has(id));
    const retiredNext = [...new Set([...retired, ...removed])].filter((id) => !nextIds.has(id));

    await ctx.prisma.$transaction(async (tx) => {
      await tx.systemSetting.upsert({
        where: { organizationId_key: { organizationId: orgId, key: JOURNEY_CHECKLISTS_KEY } },
        update: { value: next },
        create: { organizationId: orgId, key: JOURNEY_CHECKLISTS_KEY, value: next, description: "Lead journey checklist items per phase" },
      });
      await tx.systemSetting.upsert({
        where: { organizationId_key: { organizationId: orgId, key: RETIRED_CHECKLIST_IDS_KEY } },
        update: { value: retiredNext },
        create: {
          organizationId: orgId,
          key: RETIRED_CHECKLIST_IDS_KEY,
          value: retiredNext,
          description: "Removed lead journey checklist item ids (never reused)",
        },
      });
      await audit(
        ctx,
        {
          action: "settings.journey_checklists_updated",
          entityType: "SystemSetting",
          entityId: JOURNEY_CHECKLISTS_KEY,
          before: before as unknown as Prisma.InputJsonValue,
          after: next as unknown as Prisma.InputJsonValue,
          metadata: removed.length ? { removedItemIds: removed } : undefined,
        },
        tx,
      );
    });
    return next;
  }),

  leadSources: leadSourcesRouter,
  tags: tagsRouter,
  services: servicesRouter,
  lookups: lookupsRouter,
});

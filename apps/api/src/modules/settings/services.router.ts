import { TRPCError } from "@trpc/server";
import type { Prisma, PrismaClient, Service } from "@prisma/client";
import {
  byIdSchema,
  formDefinitionProblems,
  parseServiceFields,
  parseServiceRequirements,
  requirementDefinitionProblems,
  serviceFormUpdateSchema,
  serviceInputSchema,
  serviceRequirementsUpdateSchema,
  serviceSetActiveSchema,
  serviceUpdateSchema,
  type ServiceField,
} from "@mfcrm/contracts";
import { permissionProcedure, router } from "../../trpc/trpc.js";
import { audit } from "../../lib/audit.js";
import { isUniqueViolation, money } from "../../lib/records.js";
import { found, orgScope } from "../../lib/scope.js";

const manage = permissionProcedure("settings.manage");

const toItem = (s: Service) => {
  const formFields = parseServiceFields(s.formFields);
  const requirements = parseServiceRequirements(s.requirements);
  return {
    id: s.id,
    category: s.category,
    code: s.code,
    name: s.name,
    description: s.description,
    currency: s.currency,
    minAmount: money(s.minAmount),
    maxAmount: money(s.maxAmount),
    minTermMonths: s.minTermMonths,
    maxTermMonths: s.maxTermMonths,
    sortOrder: s.sortOrder,
    isActive: s.isActive,
    formFields,
    requirements,
    fieldCount: formFields.length,
    requirementCount: requirements.length,
  };
};

/** Safe audit snapshot: the catalogue holds no personal data, so the whole row is fine. */
const snapshot = (s: Service) => toItem(s) as unknown as Prisma.InputJsonValue;

function conflict(err: unknown, code: string): never {
  if (isUniqueViolation(err)) throw new TRPCError({ code: "CONFLICT", message: `A service with code ${code} already exists.` });
  throw err;
}

const badRequest = (message: string): never => {
  throw new TRPCError({ code: "BAD_REQUEST", message });
};

// Keys/ids of removed fields and requirements, per service. Leads keep values under these keys,
// so a removed key must never be reused for a different question.
const retiredKey = (serviceId: string) => `service.retired_keys.${serviceId}`;
type Retired = { fields: string[]; requirements: string[] };

async function getRetired(db: Pick<PrismaClient, "systemSetting">, organizationId: string, serviceId: string): Promise<Retired> {
  const s = await db.systemSetting.findUnique({ where: { organizationId_key: { organizationId, key: retiredKey(serviceId) } } });
  const v = (s?.value ?? {}) as Partial<Retired>;
  const strings = (a: unknown) => (Array.isArray(a) ? a.filter((x): x is string => typeof x === "string") : []);
  return { fields: strings(v.fields), requirements: strings(v.requirements) };
}

async function saveRetired(tx: Prisma.TransactionClient, organizationId: string, serviceId: string, retired: Retired) {
  await tx.systemSetting.upsert({
    where: { organizationId_key: { organizationId, key: retiredKey(serviceId) } },
    create: {
      organizationId,
      key: retiredKey(serviceId),
      value: retired,
      description: "Field keys and requirement ids removed from this service; never reused.",
    },
    update: { value: retired },
  });
}

/** Types an existing field may switch between without making captured values invalid. */
const COMPATIBLE_TYPES: ServiceField["type"][][] = [["TEXT", "LONG_TEXT"]];
const typeChangeAllowed = (from: ServiceField["type"], to: ServiceField["type"]) =>
  from === to || COMPATIBLE_TYPES.some((group) => group.includes(from) && group.includes(to));

export const servicesRouter = router({
  /** Full catalogue including inactive services, with how many leads/opportunities use each. */
  list: manage.query(async ({ ctx }) => {
    const services = await ctx.prisma.service.findMany({
      where: orgScope(ctx.user),
      include: { _count: { select: { leads: true, opportunities: true } } },
      orderBy: [{ category: "asc" }, { sortOrder: "asc" }, { name: "asc" }],
    });
    return services.map((s) => ({ ...toItem(s), leadCount: s._count.leads, opportunityCount: s._count.opportunities }));
  }),

  /** One service with its lead form, requirements and the keys that may not be reused. */
  get: manage.input(byIdSchema).query(async ({ ctx, input }) => {
    const s = found(
      await ctx.prisma.service.findFirst({
        where: { id: input.id, ...orgScope(ctx.user) },
        include: { _count: { select: { leads: true, opportunities: true } } },
      }),
      "Service",
    );
    const retired = await getRetired(ctx.prisma, ctx.user.organizationId, s.id);
    return { ...toItem(s), leadCount: s._count.leads, opportunityCount: s._count.opportunities, retired };
  }),

  create: manage.input(serviceInputSchema).mutation(async ({ ctx, input }) => {
    const org = found(await ctx.prisma.organization.findUnique({ where: { id: ctx.user.organizationId } }), "Organization");
    try {
      return await ctx.prisma.$transaction(async (tx) => {
        const service = await tx.service.create({
          data: {
            organizationId: ctx.user.organizationId,
            category: input.category,
            code: input.code,
            name: input.name,
            description: input.description ?? null,
            currency: input.currency ?? org.currency,
            minAmount: input.minAmount ?? null,
            maxAmount: input.maxAmount ?? null,
            minTermMonths: input.minTermMonths ?? null,
            maxTermMonths: input.maxTermMonths ?? null,
            sortOrder: input.sortOrder,
          },
        });
        await audit(ctx, { action: "settings.service_created", entityType: "Service", entityId: service.id, after: snapshot(service) }, tx);
        return toItem(service);
      });
    } catch (err) {
      conflict(err, input.code);
    }
  }),

  update: manage.input(serviceUpdateSchema).mutation(async ({ ctx, input }) => {
    const before = found(await ctx.prisma.service.findFirst({ where: { id: input.id, ...orgScope(ctx.user) } }), "Service");
    try {
      return await ctx.prisma.$transaction(async (tx) => {
        const service = await tx.service.update({
          where: { id: before.id },
          data: {
            category: input.category,
            code: input.code,
            name: input.name,
            description: input.description ?? null,
            currency: input.currency ?? before.currency,
            minAmount: input.minAmount ?? null,
            maxAmount: input.maxAmount ?? null,
            minTermMonths: input.minTermMonths ?? null,
            maxTermMonths: input.maxTermMonths ?? null,
            sortOrder: input.sortOrder,
          },
        });
        await audit(
          ctx,
          { action: "settings.service_updated", entityType: "Service", entityId: service.id, before: snapshot(before), after: snapshot(service) },
          tx,
        );
        return toItem(service);
      });
    } catch (err) {
      conflict(err, input.code);
    }
  }),

  /**
   * Replaces the service's lead form fields. Existing keys keep their meaning: labels may change,
   * types only between compatible types; removed keys are retired and can't be reused.
   */
  updateForm: manage.input(serviceFormUpdateSchema).mutation(async ({ ctx, input }) => {
    const before = found(await ctx.prisma.service.findFirst({ where: { id: input.id, ...orgScope(ctx.user) } }), "Service");
    const oldFields = parseServiceFields(before.formFields);
    const requirements = parseServiceRequirements(before.requirements);
    const fields = input.formFields;

    const problems = formDefinitionProblems(fields);
    if (problems.length) badRequest(`${problems[0]}.`);

    const retired = await getRetired(ctx.prisma, ctx.user.organizationId, before.id);
    const oldByKey = new Map(oldFields.map((f) => [f.key, f]));
    for (const f of fields) {
      const old = oldByKey.get(f.key);
      if (!old && retired.fields.includes(f.key)) {
        badRequest(`The key "${f.key}" belonged to a removed field and can't be reused. Give "${f.label}" a different label.`);
      }
      if (old && !typeChangeAllowed(old.type, f.type)) {
        badRequest(`"${old.label}" can't change type once created, because leads may already hold values for it. Remove it and add a new field instead.`);
      }
    }

    // Requirements that depend on a field must still make sense against the new fields.
    const reqProblems = requirementDefinitionProblems(requirements, fields);
    if (reqProblems.length) badRequest(`${reqProblems[0]}. Update the requirements first.`);

    const newKeys = new Set(fields.map((f) => f.key));
    const removed = oldFields.filter((f) => !newKeys.has(f.key)).map((f) => f.key);

    return ctx.prisma.$transaction(async (tx) => {
      const service = await tx.service.update({ where: { id: before.id }, data: { formFields: fields as unknown as Prisma.InputJsonValue } });
      if (removed.length) {
        await saveRetired(tx, ctx.user.organizationId, before.id, { ...retired, fields: [...new Set([...retired.fields, ...removed])] });
      }
      await audit(
        ctx,
        {
          action: "settings.service_form_updated",
          entityType: "Service",
          entityId: service.id,
          before: oldFields as unknown as Prisma.InputJsonValue,
          after: fields as unknown as Prisma.InputJsonValue,
          metadata: { removedKeys: removed },
        },
        tx,
      );
      return toItem(service);
    });
  }),

  /** Replaces the service's requirements. Removed ids are retired and can't be reused. */
  updateRequirements: manage.input(serviceRequirementsUpdateSchema).mutation(async ({ ctx, input }) => {
    const before = found(await ctx.prisma.service.findFirst({ where: { id: input.id, ...orgScope(ctx.user) } }), "Service");
    const fields = parseServiceFields(before.formFields);
    const oldReqs = parseServiceRequirements(before.requirements);
    const reqs = input.requirements;

    const problems = requirementDefinitionProblems(reqs, fields);
    if (problems.length) badRequest(`${problems[0]}.`);

    const retired = await getRetired(ctx.prisma, ctx.user.organizationId, before.id);
    const oldIds = new Set(oldReqs.map((r) => r.id));
    for (const r of reqs) {
      if (!oldIds.has(r.id) && retired.requirements.includes(r.id)) {
        badRequest(`The id "${r.id}" belonged to a removed requirement and can't be reused. Give "${r.label}" a different label.`);
      }
    }
    const newIds = new Set(reqs.map((r) => r.id));
    const removed = oldReqs.filter((r) => !newIds.has(r.id)).map((r) => r.id);

    return ctx.prisma.$transaction(async (tx) => {
      const service = await tx.service.update({ where: { id: before.id }, data: { requirements: reqs as unknown as Prisma.InputJsonValue } });
      if (removed.length) {
        await saveRetired(tx, ctx.user.organizationId, before.id, { ...retired, requirements: [...new Set([...retired.requirements, ...removed])] });
      }
      await audit(
        ctx,
        {
          action: "settings.service_requirements_updated",
          entityType: "Service",
          entityId: service.id,
          before: oldReqs as unknown as Prisma.InputJsonValue,
          after: reqs as unknown as Prisma.InputJsonValue,
          metadata: { removedIds: removed },
        },
        tx,
      );
      return toItem(service);
    });
  }),

  /** Services are deactivated, never deleted: leads and opportunities keep pointing at them. */
  setActive: manage.input(serviceSetActiveSchema).mutation(async ({ ctx, input }) => {
    const before = found(await ctx.prisma.service.findFirst({ where: { id: input.id, ...orgScope(ctx.user) } }), "Service");
    return ctx.prisma.$transaction(async (tx) => {
      const service = await tx.service.update({ where: { id: before.id }, data: { isActive: input.isActive } });
      await audit(
        ctx,
        {
          action: input.isActive ? "settings.service_activated" : "settings.service_deactivated",
          entityType: "Service",
          entityId: service.id,
          before: { isActive: before.isActive },
          after: { isActive: service.isActive },
        },
        tx,
      );
      return toItem(service);
    });
  }),
});

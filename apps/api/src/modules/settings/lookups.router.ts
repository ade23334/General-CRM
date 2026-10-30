import { TRPCError } from "@trpc/server";
import {
  LOOKUP_LISTS,
  lookupCreateSchema,
  lookupListQuerySchema,
  lookupReorderSchema,
  lookupSetActiveSchema,
  lookupUpdateSchema,
} from "@mfcrm/contracts";
import { permissionProcedure, router } from "../../trpc/trpc.js";
import { audit } from "../../lib/audit.js";
import { isUniqueViolation } from "../../lib/records.js";
import { found, orgScope } from "../../lib/scope.js";

const manage = permissionProcedure("settings.manage");

/** "Chose another lender" → "CHOSE_ANOTHER_LENDER" */
const codeFromLabel = (label: string) =>
  label
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60) || "VALUE";

function conflict(err: unknown): never {
  if (isUniqueViolation(err)) throw new TRPCError({ code: "CONFLICT", message: "That code is already used in this list. Choose another code." });
  throw err;
}

export const lookupsRouter = router({
  /** Every value of one list, including inactive ones, in display order. */
  list: manage.input(lookupListQuerySchema).query(({ ctx, input }) =>
    ctx.prisma.lookupValue.findMany({
      where: { ...orgScope(ctx.user), listKey: input.listKey },
      select: { id: true, code: true, label: true, sortOrder: true, isActive: true },
      orderBy: [{ sortOrder: "asc" }, { label: "asc" }],
    }),
  ),

  /** Value counts per list, for the list menu. */
  counts: manage.query(async ({ ctx }) => {
    const rows = await ctx.prisma.lookupValue.groupBy({
      by: ["listKey", "isActive"],
      where: orgScope(ctx.user),
      _count: { _all: true },
    });
    return Object.keys(LOOKUP_LISTS).map((listKey) => ({
      listKey,
      active: rows.find((r) => r.listKey === listKey && r.isActive)?._count._all ?? 0,
      inactive: rows.find((r) => r.listKey === listKey && !r.isActive)?._count._all ?? 0,
    }));
  }),

  create: manage.input(lookupCreateSchema).mutation(async ({ ctx, input }) => {
    const code = input.code || codeFromLabel(input.label);
    const last = await ctx.prisma.lookupValue.findFirst({
      where: { ...orgScope(ctx.user), listKey: input.listKey },
      orderBy: { sortOrder: "desc" },
      select: { sortOrder: true },
    });
    try {
      return await ctx.prisma.$transaction(async (tx) => {
        const value = await tx.lookupValue.create({
          data: {
            organizationId: ctx.user.organizationId,
            listKey: input.listKey,
            code,
            label: input.label,
            sortOrder: (last?.sortOrder ?? -1) + 1,
          },
        });
        await audit(
          ctx,
          { action: "settings.lookup_created", entityType: "LookupValue", entityId: value.id, after: { listKey: value.listKey, code: value.code, label: value.label } },
          tx,
        );
        return value;
      });
    } catch (err) {
      conflict(err);
    }
  }),

  update: manage.input(lookupUpdateSchema).mutation(async ({ ctx, input }) => {
    const before = found(await ctx.prisma.lookupValue.findFirst({ where: { id: input.id, ...orgScope(ctx.user) } }), "List value");
    try {
      return await ctx.prisma.$transaction(async (tx) => {
        const value = await tx.lookupValue.update({ where: { id: before.id }, data: { label: input.label, code: input.code } });
        await audit(
          ctx,
          {
            action: "settings.lookup_updated",
            entityType: "LookupValue",
            entityId: value.id,
            before: { listKey: before.listKey, code: before.code, label: before.label },
            after: { listKey: value.listKey, code: value.code, label: value.label },
          },
          tx,
        );
        return value;
      });
    } catch (err) {
      conflict(err);
    }
  }),

  /** Values are deactivated, never deleted: records that used them keep their value. */
  setActive: manage.input(lookupSetActiveSchema).mutation(async ({ ctx, input }) => {
    const before = found(await ctx.prisma.lookupValue.findFirst({ where: { id: input.id, ...orgScope(ctx.user) } }), "List value");
    return ctx.prisma.$transaction(async (tx) => {
      const value = await tx.lookupValue.update({ where: { id: before.id }, data: { isActive: input.isActive } });
      await audit(
        ctx,
        {
          action: input.isActive ? "settings.lookup_activated" : "settings.lookup_deactivated",
          entityType: "LookupValue",
          entityId: value.id,
          before: { isActive: before.isActive },
          after: { isActive: value.isActive, listKey: value.listKey, label: value.label },
        },
        tx,
      );
      return value;
    });
  }),

  /** Sets display order. `ids` must be exactly the list's values, in the new order. */
  reorder: manage.input(lookupReorderSchema).mutation(async ({ ctx, input }) => {
    const existing = await ctx.prisma.lookupValue.findMany({
      where: { ...orgScope(ctx.user), listKey: input.listKey },
      select: { id: true },
      orderBy: [{ sortOrder: "asc" }, { label: "asc" }],
    });
    const known = new Set(existing.map((v) => v.id));
    if (input.ids.length !== known.size || new Set(input.ids).size !== input.ids.length || !input.ids.every((id) => known.has(id))) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "The list changed while you were editing. Reload and try again." });
    }
    await ctx.prisma.$transaction(async (tx) => {
      for (const [i, id] of input.ids.entries()) {
        await tx.lookupValue.update({ where: { id }, data: { sortOrder: i } });
      }
      await audit(
        ctx,
        {
          action: "settings.lookup_reordered",
          entityType: "LookupValue",
          metadata: { listKey: input.listKey, before: existing.map((v) => v.id), after: input.ids },
        },
        tx,
      );
    });
    return { ok: true as const };
  }),
});

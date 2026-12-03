import { TRPCError } from "@trpc/server";
import type { Prisma, PrismaClient } from "@prisma/client";
import {
  addressInputSchema,
  addressUpdateSchema,
  byChildIdSchema,
  byIdSchema,
  contactInputSchema,
  contactUpdateSchema,
  customerActivityQuerySchema,
  customerCreateSchema,
  customerListQuerySchema,
  customerOptionsQuerySchema,
  customerSetStatusSchema,
  customerSetTagsSchema,
  customerUpdateSchema,
  identifierAddSchema,
} from "@mfcrm/contracts";
import { permissionProcedure, router } from "../../trpc/trpc.js";
import type { SessionUser } from "../../trpc/context.js";
import { audit } from "../../lib/audit.js";
import { assertBranchAccess, branchScope, found } from "../../lib/scope.js";
import { fullName, generateReference, isUniqueViolation, normalizeEmail, normalizePhone, page, withUniqueRetry } from "../../lib/records.js";
import { assertOwner, customerDisplayName, findDuplicates, normalizeName, recomputeCompleteness, resolveBranch } from "./customers.service.js";
import { applyCustomerRetention } from "../documents/documents.service.js";
import { publishCustomerStatusEvent } from "../workflows/events.js";
import { decryptIdentifier, encryptIdentifier, identifierLookupHash, maskIdentifier } from "./identifiers.js";

const read = permissionProcedure("customers.read");
const manage = permissionProcedure("customers.manage");
const identifiers = permissionProcedure("customers.identifiers");

type Db = PrismaClient | Prisma.TransactionClient;

/** Loads an in-scope, non-deleted customer or throws NOT_FOUND. */
async function scopedCustomer(db: Db, user: SessionUser, id: string) {
  return found(await db.customer.findFirst({ where: { id, deletedAt: null, ...branchScope(user) } }), "Customer");
}

const userName = (u: { id: string; firstName: string; lastName: string } | null) => (u ? { id: u.id, name: fullName(u) } : null);

export const customersRouter = router({
  /**
   * Audit timeline for a customer: events on the customer itself (contacts, addresses, identifiers and
   * tags are audited against the customer), its converted lead(s) and its opportunities.
   * before/after/metadata are never returned: they can hold personal data.
   */
  activity: read.input(customerActivityQuerySchema).query(async ({ ctx, input }) => {
    const customer = await scopedCustomer(ctx.prisma, ctx.user, input.id);
    const [leads, opportunities] = await Promise.all([
      ctx.prisma.lead.findMany({ where: { convertedCustomerId: customer.id, organizationId: ctx.user.organizationId }, select: { id: true } }),
      ctx.prisma.opportunity.findMany({ where: { customerId: customer.id, organizationId: ctx.user.organizationId }, select: { id: true } }),
    ]);
    const where = {
      organizationId: ctx.user.organizationId,
      entityId: { in: [customer.id, ...leads.map((l) => l.id), ...opportunities.map((o) => o.id)] },
    };
    const [rows, total] = await Promise.all([
      ctx.prisma.auditEvent.findMany({
        where,
        select: {
          id: true,
          action: true,
          entityType: true,
          entityId: true,
          severity: true,
          occurredAt: true,
          actor: { select: { id: true, firstName: true, lastName: true } },
        },
        orderBy: { occurredAt: "desc" },
        ...page(input),
      }),
      ctx.prisma.auditEvent.count({ where }),
    ]);
    return {
      items: rows.map((r) => ({
        id: r.id,
        action: r.action,
        entityType: r.entityType,
        entityId: r.entityId,
        severity: r.severity,
        occurredAt: r.occurredAt,
        actor: userName(r.actor),
      })),
      total,
      page: input.page,
      pageSize: input.pageSize,
    };
  }),

  list: read.input(customerListQuerySchema).query(async ({ ctx, input }) => {
    const search = input.search?.trim();
    const phoneSearch = search ? normalizePhone(search) : null;
    // The branch filter below replaces branchScope's branchId, so it must be a branch the user may see.
    if (input.branchId) assertBranchAccess(ctx.user, input.branchId);
    const where: Prisma.CustomerWhereInput = {
      ...branchScope(ctx.user),
      deletedAt: null,
      ...(input.status ? { status: input.status } : {}),
      ...(input.customerType ? { customerType: input.customerType } : {}),
      ...(input.ownerId ? { ownerId: input.ownerId } : {}),
      ...(input.branchId ? { branchId: input.branchId } : {}),
      ...(input.tagId ? { tags: { some: { tagId: input.tagId } } } : {}),
      ...(search
        ? {
            OR: [
              { normalizedName: { contains: search.toLowerCase() } },
              { reference: { contains: search, mode: "insensitive" } },
              { normalizedEmail: { contains: search.toLowerCase() } },
              ...(phoneSearch && phoneSearch.length >= 4 ? [{ normalizedPhone: { contains: phoneSearch } }] : []),
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      ctx.prisma.customer.findMany({
        where,
        orderBy: { createdAt: "desc" },
        ...page(input),
        include: {
          owner: { select: { id: true, firstName: true, lastName: true } },
          branch: { select: { id: true, name: true } },
          tags: { include: { tag: { select: { id: true, name: true, color: true } } } },
        },
      }),
      ctx.prisma.customer.count({ where }),
    ]);
    return {
      items: rows.map((c) => ({
        id: c.id,
        reference: c.reference,
        name: customerDisplayName(c),
        customerType: c.customerType,
        status: c.status,
        primaryPhone: c.primaryPhone,
        primaryEmail: c.primaryEmail,
        profileCompleteness: c.profileCompleteness,
        owner: userName(c.owner),
        branch: c.branch,
        tags: c.tags.map((t) => t.tag),
        createdAt: c.createdAt,
      })),
      total,
      page: input.page,
      pageSize: input.pageSize,
    };
  }),

  options: read.input(customerOptionsQuerySchema).query(async ({ ctx, input }) => {
    const search = input.search?.trim();
    const rows = await ctx.prisma.customer.findMany({
      where: {
        ...branchScope(ctx.user),
        deletedAt: null,
        status: { not: "ARCHIVED" },
        ...(search
          ? { OR: [{ normalizedName: { contains: search.toLowerCase() } }, { reference: { contains: search, mode: "insensitive" } }] }
          : {}),
      },
      orderBy: { normalizedName: "asc" },
      take: 20,
      select: { id: true, reference: true, customerType: true, firstName: true, middleName: true, lastName: true, businessName: true },
    });
    return rows.map((c) => ({ id: c.id, reference: c.reference, name: customerDisplayName(c) }));
  }),

  get: read.input(byIdSchema).query(async ({ ctx, input }) => {
    const c = found(
      await ctx.prisma.customer.findFirst({
        where: { id: input.id, deletedAt: null, ...branchScope(ctx.user) },
        include: {
          owner: { select: { id: true, firstName: true, lastName: true } },
          createdBy: { select: { id: true, firstName: true, lastName: true } },
          branch: { select: { id: true, name: true, code: true } },
          contacts: { orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }] },
          addresses: { orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }] },
          identifiers: { orderBy: { createdAt: "asc" } },
          tags: { include: { tag: { select: { id: true, name: true, color: true } } } },
          convertedFromLeads: { where: { deletedAt: null }, select: { id: true, reference: true, convertedAt: true } },
          _count: { select: { opportunities: true, tasks: true, tickets: true, documents: true } },
        },
      }),
      "Customer",
    );
    return {
      id: c.id,
      reference: c.reference,
      name: customerDisplayName(c),
      customerType: c.customerType,
      status: c.status,
      firstName: c.firstName,
      middleName: c.middleName,
      lastName: c.lastName,
      businessName: c.businessName,
      primaryPhone: c.primaryPhone,
      primaryEmail: c.primaryEmail,
      dateOfBirth: c.dateOfBirth,
      notes: c.notes,
      profileCompleteness: c.profileCompleteness,
      relationshipStartedAt: c.relationshipStartedAt,
      lastInteractionAt: c.lastInteractionAt,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
      owner: userName(c.owner),
      createdBy: userName(c.createdBy),
      branch: c.branch,
      contacts: c.contacts.map((k) => ({ id: k.id, name: k.name, relationship: k.relationship, phone: k.phone, email: k.email, isPrimary: k.isPrimary })),
      addresses: c.addresses.map((a) => ({
        id: a.id,
        addressType: a.addressType,
        line1: a.line1,
        line2: a.line2,
        city: a.city,
        province: a.province,
        countryCode: a.countryCode,
        postalCode: a.postalCode,
        isPrimary: a.isPrimary,
      })),
      identifiers: c.identifiers.map((i) => ({
        id: i.id,
        type: i.type,
        masked: maskIdentifier(i.encryptedValue),
        issuingCountry: i.issuingCountry,
        expiresAt: i.expiresAt,
        verifiedAt: i.verifiedAt,
      })),
      tags: c.tags.map((t) => t.tag),
      convertedFromLeads: c.convertedFromLeads,
      counts: c._count,
    };
  }),

  create: manage.input(customerCreateSchema).mutation(async ({ ctx, input }) => {
    const branchId = await resolveBranch(ctx.prisma, ctx.user, input.branchId);
    await assertOwner(ctx.prisma, ctx.user, input.ownerId);
    const normalizedPhone = normalizePhone(input.primaryPhone);
    const normalizedEmail = normalizeEmail(input.primaryEmail);

    if (!input.confirmDuplicate) {
      const duplicates = await findDuplicates(ctx.prisma, ctx.user, { normalizedPhone, normalizedEmail });
      if (duplicates.length > 0) return { created: false as const, duplicates };
    }

    const individual = input.customerType === "INDIVIDUAL";
    const customer = await ctx.prisma.$transaction(async (tx) => {
      const created = await withUniqueRetry(() =>
        tx.customer.create({
          data: {
            organizationId: ctx.user.organizationId,
            branchId,
            ownerId: input.ownerId ?? ctx.user.id,
            createdById: ctx.user.id,
            reference: generateReference("CUST"),
            customerType: input.customerType,
            status: "ACTIVE",
            firstName: individual ? input.firstName : null,
            middleName: individual ? input.middleName : null,
            lastName: individual ? input.lastName : null,
            businessName: input.businessName,
            normalizedName: normalizeName(input),
            primaryPhone: input.primaryPhone,
            normalizedPhone,
            primaryEmail: input.primaryEmail,
            normalizedEmail,
            dateOfBirth: individual ? input.dateOfBirth : null,
            notes: input.notes,
          },
        }),
      );
      await recomputeCompleteness(tx, created.id);
      await audit(
        ctx,
        {
          action: "customer.created",
          entityType: "Customer",
          entityId: created.id,
          after: { reference: created.reference, customerType: created.customerType, branchId, duplicateConfirmed: input.confirmDuplicate },
        },
        tx,
      );
      return created;
    });
    return { created: true as const, id: customer.id };
  }),

  update: manage.input(customerUpdateSchema).mutation(async ({ ctx, input }) => {
    const existing = await scopedCustomer(ctx.prisma, ctx.user, input.id);
    await assertOwner(ctx.prisma, ctx.user, input.ownerId);
    const individual = input.customerType === "INDIVIDUAL";
    const data = {
      customerType: input.customerType,
      firstName: individual ? (input.firstName ?? null) : null,
      middleName: individual ? (input.middleName ?? null) : null,
      lastName: individual ? (input.lastName ?? null) : null,
      businessName: input.businessName ?? null,
      normalizedName: normalizeName(input),
      primaryPhone: input.primaryPhone ?? null,
      normalizedPhone: normalizePhone(input.primaryPhone),
      primaryEmail: input.primaryEmail ?? null,
      normalizedEmail: normalizeEmail(input.primaryEmail),
      dateOfBirth: individual ? (input.dateOfBirth ?? null) : null,
      notes: input.notes ?? null,
      ownerId: input.ownerId ?? null,
    };
    await ctx.prisma.$transaction(async (tx) => {
      await tx.customer.update({ where: { id: existing.id }, data });
      await recomputeCompleteness(tx, existing.id);
      const changed = (Object.keys(data) as (keyof typeof data)[]).filter(
        (k) => k !== "normalizedName" && k !== "normalizedPhone" && k !== "normalizedEmail" && String(existing[k] ?? "") !== String(data[k] ?? ""),
      );
      await audit(ctx, { action: "customer.updated", entityType: "Customer", entityId: existing.id, metadata: { changedFields: changed } }, tx);
    });
    return { ok: true as const };
  }),

  setStatus: manage.input(customerSetStatusSchema).mutation(async ({ ctx, input }) => {
    const existing = await scopedCustomer(ctx.prisma, ctx.user, input.id);
    if (existing.status === input.status) return { ok: true as const };
    await ctx.prisma.$transaction(async (tx) => {
      await tx.customer.update({ where: { id: existing.id }, data: { status: input.status } });
      // Ending (or resuming) the relationship starts (or clears) the document retention clock.
      await applyCustomerRetention(tx, ctx.user.organizationId, existing.id, input.status, new Date(), ctx.user.id);
      const event = await audit(
        ctx,
        { action: "customer.status_changed", entityType: "Customer", entityId: existing.id, before: { status: existing.status }, after: { status: input.status } },
        tx,
      );
      await publishCustomerStatusEvent(tx, existing.id, existing.status, event.id, ctx.user.id);
    });
    return { ok: true as const };
  }),

  contacts: router({
    add: manage.input(contactInputSchema).mutation(async ({ ctx, input }) => {
      const customer = await scopedCustomer(ctx.prisma, ctx.user, input.customerId);
      return ctx.prisma.$transaction(async (tx) => {
        if (input.isPrimary) await tx.customerContact.updateMany({ where: { customerId: customer.id }, data: { isPrimary: false } });
        const contact = await tx.customerContact.create({
          data: {
            organizationId: ctx.user.organizationId,
            customerId: customer.id,
            name: input.name,
            relationship: input.relationship,
            phone: input.phone,
            email: input.email,
            isPrimary: input.isPrimary,
          },
        });
        await recomputeCompleteness(tx, customer.id);
        await audit(ctx, { action: "customer.contact_added", entityType: "Customer", entityId: customer.id, metadata: { contactId: contact.id } }, tx);
        return { id: contact.id };
      });
    }),

    update: manage.input(contactUpdateSchema).mutation(async ({ ctx, input }) => {
      const contact = found(await ctx.prisma.customerContact.findFirst({ where: { id: input.id, organizationId: ctx.user.organizationId } }), "Contact");
      const customer = await scopedCustomer(ctx.prisma, ctx.user, contact.customerId);
      await ctx.prisma.$transaction(async (tx) => {
        if (input.isPrimary) await tx.customerContact.updateMany({ where: { customerId: customer.id, id: { not: contact.id } }, data: { isPrimary: false } });
        await tx.customerContact.update({
          where: { id: contact.id },
          data: { name: input.name, relationship: input.relationship ?? null, phone: input.phone ?? null, email: input.email ?? null, isPrimary: input.isPrimary },
        });
        await audit(ctx, { action: "customer.contact_updated", entityType: "Customer", entityId: customer.id, metadata: { contactId: contact.id } }, tx);
      });
      return { ok: true as const };
    }),

    remove: manage.input(byChildIdSchema).mutation(async ({ ctx, input }) => {
      const contact = found(await ctx.prisma.customerContact.findFirst({ where: { id: input.id, organizationId: ctx.user.organizationId } }), "Contact");
      const customer = await scopedCustomer(ctx.prisma, ctx.user, contact.customerId);
      await ctx.prisma.$transaction(async (tx) => {
        await tx.customerContact.delete({ where: { id: contact.id } });
        await recomputeCompleteness(tx, customer.id);
        await audit(
          ctx,
          { action: "customer.contact_removed", entityType: "Customer", entityId: customer.id, before: { contactId: contact.id, name: contact.name } },
          tx,
        );
      });
      return { ok: true as const };
    }),
  }),

  addresses: router({
    add: manage.input(addressInputSchema).mutation(async ({ ctx, input }) => {
      const customer = await scopedCustomer(ctx.prisma, ctx.user, input.customerId);
      return ctx.prisma.$transaction(async (tx) => {
        const first = (await tx.customerAddress.count({ where: { customerId: customer.id } })) === 0;
        const isPrimary = input.isPrimary || first;
        if (isPrimary) await tx.customerAddress.updateMany({ where: { customerId: customer.id }, data: { isPrimary: false } });
        const address = await tx.customerAddress.create({
          data: {
            organizationId: ctx.user.organizationId,
            customerId: customer.id,
            addressType: input.addressType,
            line1: input.line1,
            line2: input.line2,
            city: input.city,
            province: input.province,
            countryCode: input.countryCode ?? "ZM",
            postalCode: input.postalCode,
            isPrimary,
          },
        });
        await recomputeCompleteness(tx, customer.id);
        await audit(ctx, { action: "customer.address_added", entityType: "Customer", entityId: customer.id, metadata: { addressId: address.id } }, tx);
        return { id: address.id };
      });
    }),

    update: manage.input(addressUpdateSchema).mutation(async ({ ctx, input }) => {
      const address = found(await ctx.prisma.customerAddress.findFirst({ where: { id: input.id, organizationId: ctx.user.organizationId } }), "Address");
      const customer = await scopedCustomer(ctx.prisma, ctx.user, address.customerId);
      await ctx.prisma.$transaction(async (tx) => {
        if (input.isPrimary) await tx.customerAddress.updateMany({ where: { customerId: customer.id, id: { not: address.id } }, data: { isPrimary: false } });
        await tx.customerAddress.update({
          where: { id: address.id },
          data: {
            addressType: input.addressType,
            line1: input.line1,
            line2: input.line2 ?? null,
            city: input.city ?? null,
            province: input.province ?? null,
            countryCode: input.countryCode ?? null,
            postalCode: input.postalCode ?? null,
            isPrimary: input.isPrimary,
          },
        });
        await audit(ctx, { action: "customer.address_updated", entityType: "Customer", entityId: customer.id, metadata: { addressId: address.id } }, tx);
      });
      return { ok: true as const };
    }),

    remove: manage.input(byChildIdSchema).mutation(async ({ ctx, input }) => {
      const address = found(await ctx.prisma.customerAddress.findFirst({ where: { id: input.id, organizationId: ctx.user.organizationId } }), "Address");
      const customer = await scopedCustomer(ctx.prisma, ctx.user, address.customerId);
      await ctx.prisma.$transaction(async (tx) => {
        await tx.customerAddress.delete({ where: { id: address.id } });
        if (address.isPrimary) {
          const next = await tx.customerAddress.findFirst({ where: { customerId: customer.id }, orderBy: { createdAt: "asc" } });
          if (next) await tx.customerAddress.update({ where: { id: next.id }, data: { isPrimary: true } });
        }
        await recomputeCompleteness(tx, customer.id);
        await audit(ctx, { action: "customer.address_removed", entityType: "Customer", entityId: customer.id, before: { addressId: address.id } }, tx);
      });
      return { ok: true as const };
    }),
  }),

  setTags: manage.input(customerSetTagsSchema).mutation(async ({ ctx, input }) => {
    const customer = await scopedCustomer(ctx.prisma, ctx.user, input.customerId);
    const tagIds = [...new Set(input.tagIds)];
    const valid = await ctx.prisma.tag.count({ where: { id: { in: tagIds }, organizationId: ctx.user.organizationId } });
    if (valid !== tagIds.length) throw new TRPCError({ code: "BAD_REQUEST", message: "One or more tags don't exist." });
    await ctx.prisma.$transaction(async (tx) => {
      const before = await tx.customerTag.findMany({ where: { customerId: customer.id }, select: { tagId: true } });
      await tx.customerTag.deleteMany({ where: { customerId: customer.id, tagId: { notIn: tagIds } } });
      await tx.customerTag.createMany({ data: tagIds.map((tagId) => ({ customerId: customer.id, tagId })), skipDuplicates: true });
      await audit(
        ctx,
        { action: "customer.tags_changed", entityType: "Customer", entityId: customer.id, before: { tagIds: before.map((t) => t.tagId) }, after: { tagIds } },
        tx,
      );
    });
    return { ok: true as const };
  }),

  identifiers: router({
    add: identifiers.input(identifierAddSchema).mutation(async ({ ctx, input }) => {
      const customer = await scopedCustomer(ctx.prisma, ctx.user, input.customerId);
      try {
        return await ctx.prisma.$transaction(async (tx) => {
          const identifier = await tx.customerIdentifier.create({
            data: {
              organizationId: ctx.user.organizationId,
              customerId: customer.id,
              type: input.type,
              encryptedValue: encryptIdentifier(input.value),
              lookupHash: identifierLookupHash(input.type, input.value),
              issuingCountry: input.issuingCountry ?? "ZM",
              expiresAt: input.expiresAt,
            },
          });
          await recomputeCompleteness(tx, customer.id);
          // Only the type is audited; never the number itself.
          await audit(
            ctx,
            { action: "customer.identifier_added", entityType: "Customer", entityId: customer.id, metadata: { identifierId: identifier.id, type: input.type } },
            tx,
          );
          return { id: identifier.id };
        });
      } catch (err) {
        if (isUniqueViolation(err)) {
          throw new TRPCError({ code: "CONFLICT", message: "This identity number is already registered to another customer." });
        }
        throw err;
      }
    }),

    reveal: identifiers.input(byChildIdSchema).mutation(async ({ ctx, input }) => {
      const identifier = found(
        await ctx.prisma.customerIdentifier.findFirst({ where: { id: input.id, organizationId: ctx.user.organizationId } }),
        "Identifier",
      );
      const customer = await scopedCustomer(ctx.prisma, ctx.user, identifier.customerId);
      await audit(ctx, {
        action: "customer.identifier_revealed",
        entityType: "Customer",
        entityId: customer.id,
        severity: "HIGH",
        metadata: { identifierId: identifier.id, type: identifier.type },
      });
      return { value: decryptIdentifier(identifier.encryptedValue) };
    }),

    remove: identifiers.input(byChildIdSchema).mutation(async ({ ctx, input }) => {
      const identifier = found(
        await ctx.prisma.customerIdentifier.findFirst({ where: { id: input.id, organizationId: ctx.user.organizationId } }),
        "Identifier",
      );
      const customer = await scopedCustomer(ctx.prisma, ctx.user, identifier.customerId);
      await ctx.prisma.$transaction(async (tx) => {
        await tx.customerIdentifier.delete({ where: { id: identifier.id } });
        await recomputeCompleteness(tx, customer.id);
        await audit(
          ctx,
          {
            action: "customer.identifier_removed",
            entityType: "Customer",
            entityId: customer.id,
            severity: "WARNING",
            metadata: { identifierId: identifier.id, type: identifier.type },
          },
          tx,
        );
      });
      return { ok: true as const };
    }),
  }),
});

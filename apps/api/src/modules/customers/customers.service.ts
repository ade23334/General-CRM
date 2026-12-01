import type { Prisma, PrismaClient } from "@prisma/client";
import type { DuplicateMatch } from "@mfcrm/contracts";
import type { SessionUser } from "../../trpc/context.js";
import { TRPCError } from "@trpc/server";
import { assertBranchAccess, canSeeAllBranches } from "../../lib/scope.js";
import { fullName } from "../../lib/records.js";
import { computeEffectivePermissions, grantedCodes, permissionSourcesInclude } from "../auth/permissions.js";

type Db = PrismaClient | Prisma.TransactionClient;

/** Lower-cased, single-spaced display name used for search and duplicate review. */
export function normalizeName(p: { customerType: string; firstName?: string | null; middleName?: string | null; lastName?: string | null; businessName?: string | null }) {
  const name = p.customerType === "BUSINESS" ? (p.businessName ?? "") : [p.firstName, p.middleName, p.lastName].filter(Boolean).join(" ");
  return name.toLowerCase().replace(/\s+/g, " ").trim();
}

export function customerDisplayName(c: { customerType: string; firstName?: string | null; middleName?: string | null; lastName?: string | null; businessName?: string | null }) {
  if (c.customerType === "BUSINESS" && c.businessName) return c.businessName;
  return [c.firstName, c.middleName, c.lastName].filter(Boolean).join(" ").trim() || c.businessName || "Unnamed customer";
}

/**
 * Finds non-deleted leads and customers in the organization sharing a phone or email.
 * Matches in branches the user can't access are reported without identifying details.
 */
export async function findDuplicates(
  db: Db,
  user: SessionUser,
  keys: { normalizedPhone: string | null; normalizedEmail: string | null },
  exclude: { leadId?: string; customerId?: string } = {},
): Promise<DuplicateMatch[]> {
  const or = (phoneField: string, emailField: string) =>
    [
      keys.normalizedPhone ? { [phoneField]: keys.normalizedPhone } : null,
      keys.normalizedEmail ? { [emailField]: keys.normalizedEmail } : null,
    ].filter(Boolean) as object[];

  const leadOr = or("normalizedPhone", "normalizedEmail");
  if (leadOr.length === 0) return [];

  const [leads, customers] = await Promise.all([
    db.lead.findMany({
      where: { organizationId: user.organizationId, deletedAt: null, OR: leadOr, ...(exclude.leadId ? { id: { not: exclude.leadId } } : {}) },
      select: { id: true, reference: true, firstName: true, lastName: true, businessName: true, branchId: true, normalizedPhone: true, normalizedEmail: true },
      take: 10,
    }),
    db.customer.findMany({
      where: { organizationId: user.organizationId, deletedAt: null, OR: or("normalizedPhone", "normalizedEmail"), ...(exclude.customerId ? { id: { not: exclude.customerId } } : {}) },
      select: { id: true, reference: true, customerType: true, firstName: true, middleName: true, lastName: true, businessName: true, branchId: true, normalizedPhone: true, normalizedEmail: true },
      take: 10,
    }),
  ]);

  const visible = (branchId: string) => canSeeAllBranches(user) || user.branchIds.includes(branchId);
  const matchedOn = (r: { normalizedPhone: string | null; normalizedEmail: string | null }) => {
    const on: ("phone" | "email")[] = [];
    if (keys.normalizedPhone && r.normalizedPhone === keys.normalizedPhone) on.push("phone");
    if (keys.normalizedEmail && r.normalizedEmail === keys.normalizedEmail) on.push("email");
    return on;
  };

  return [
    ...leads.map((l): DuplicateMatch =>
      visible(l.branchId)
        ? { kind: "lead", id: l.id, reference: l.reference, name: l.businessName || fullName(l), matchedOn: matchedOn(l) }
        : { kind: "lead", id: null, reference: null, name: "Lead in another branch", matchedOn: matchedOn(l) },
    ),
    ...customers.map((c): DuplicateMatch =>
      visible(c.branchId)
        ? { kind: "customer", id: c.id, reference: c.reference, name: customerDisplayName(c), matchedOn: matchedOn(c) }
        : { kind: "customer", id: null, reference: null, name: "Customer in another branch", matchedOn: matchedOn(c) },
    ),
  ];
}

/** Recalculates and stores profileCompleteness (0–100) from the customer's profile and related records. */
export async function recomputeCompleteness(db: Db, customerId: string) {
  const c = await db.customer.findUniqueOrThrow({
    where: { id: customerId },
    select: {
      customerType: true,
      firstName: true,
      lastName: true,
      businessName: true,
      primaryPhone: true,
      primaryEmail: true,
      dateOfBirth: true,
      ownerId: true,
      _count: { select: { addresses: true, identifiers: true, contacts: true } },
    },
  });
  const checks: [boolean, number][] = [
    [c.customerType === "BUSINESS" ? !!c.businessName : !!c.firstName && !!c.lastName, 20],
    [!!c.primaryPhone, 20],
    [!!c.primaryEmail, 10],
    [c.customerType === "BUSINESS" ? c._count.contacts > 0 : !!c.dateOfBirth, 10],
    [!!c.ownerId, 5],
    [c._count.addresses > 0, 15],
    [c._count.identifiers > 0, 20],
  ];
  const score = checks.reduce((sum, [ok, pts]) => sum + (ok ? pts : 0), 0);
  await db.customer.update({ where: { id: customerId }, data: { profileCompleteness: score } });
  return score;
}

/** The owner must be an active user in the same organization. */
export async function assertOwner(db: Db, user: SessionUser, ownerId: string | undefined) {
  if (!ownerId) return;
  const owner = await db.user.findFirst({ where: { id: ownerId, organizationId: user.organizationId, status: "ACTIVE", deletedAt: null } });
  if (!owner) throw new TRPCError({ code: "BAD_REQUEST", message: "Choose an active user as the owner." });
}

export function canUserReadLeadInBranch(
  user: { branchId: string | null; branchAccess: { branchId: string }[]; permissions: string[] },
  branchId: string,
) {
  return (
    user.permissions.includes("leads.read") &&
    (user.permissions.includes("data.all_branches") || user.branchId === branchId || user.branchAccess.some((b) => b.branchId === branchId))
  );
}

export async function userCanReadLeadInBranch(db: Db, organizationId: string, userId: string, branchId: string) {
  const user = await db.user.findFirst({
    where: { id: userId, organizationId, status: "ACTIVE", deletedAt: null },
    include: {
      ...permissionSourcesInclude(),
      branchAccess: { select: { branchId: true } },
    },
  });
  if (!user) return false;
  return canUserReadLeadInBranch(
    {
      branchId: user.branchId,
      branchAccess: user.branchAccess,
      permissions: grantedCodes(computeEffectivePermissions(user)),
    },
    branchId,
  );
}

export async function assertLeadOwnerAccess(db: Db, organizationId: string, ownerId: string | undefined, branchId: string) {
  if (!ownerId) return;
  const owner = await db.user.findFirst({
    where: { id: ownerId, organizationId, status: "ACTIVE", deletedAt: null },
    include: {
      ...permissionSourcesInclude(),
      branchAccess: { select: { branchId: true } },
    },
  });
  if (!owner) throw new TRPCError({ code: "BAD_REQUEST", message: "Choose an active user as the owner." });
  if (
    !canUserReadLeadInBranch(
      {
        branchId: owner.branchId,
        branchAccess: owner.branchAccess,
        permissions: grantedCodes(computeEffectivePermissions(owner)),
      },
      branchId,
    )
  ) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Choose an owner who can access leads in this branch." });
  }
}

/** Resolves the branch for a new record: the requested one (if allowed) or the user's own. */
export async function resolveBranch(db: Db, user: SessionUser, branchId: string | undefined) {
  const id = branchId ?? user.branchIds[0];
  if (!id) throw new TRPCError({ code: "BAD_REQUEST", message: "Choose a branch." });
  assertBranchAccess(user, id);
  const branch = await db.branch.findFirst({ where: { id, organizationId: user.organizationId, status: "ACTIVE" } });
  if (!branch) throw new TRPCError({ code: "BAD_REQUEST", message: "Choose an active branch." });
  return branch.id;
}

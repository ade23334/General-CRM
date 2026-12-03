/**
 * Shared test plumbing: run a test inside a transaction that is always rolled back, and build tRPC
 * callers that act as a given user against that transaction.
 */
import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "../src/lib/prisma.js";
import type { SessionUser } from "../src/trpc/context.js";
import { appRouter } from "../src/trpc/router.js";

export type Tx = Prisma.TransactionClient;
class Rollback extends Error {}

export async function inRollback(fn: (tx: Tx) => Promise<void>) {
  try {
    await prisma.$transaction(
      async (tx) => {
        await fn(tx);
        throw new Rollback();
      },
      { timeout: 120_000, maxWait: 30_000 },
    );
  } catch (err) {
    if (!(err instanceof Rollback)) throw err;
  }
}

/**
 * A transaction client that also answers `$transaction(...)` (nested work just joins the outer
 * transaction), so procedures that open their own transaction run inside the test's.
 */
export function asClient(tx: Tx): PrismaClient {
  return new Proxy(tx, {
    get(target, prop, receiver) {
      if (prop === "$transaction") {
        return async (arg: unknown) => {
          if (typeof arg === "function") return (arg as (t: Tx) => Promise<unknown>)(receiver as Tx);
          const out: unknown[] = [];
          for (const op of arg as Promise<unknown>[]) out.push(await op);
          return out;
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  }) as unknown as PrismaClient;
}

export interface FakeRes {
  cookies: Record<string, string>;
  cookie(name: string, value: string): void;
  clearCookie(name: string): void;
}

export function fakeReq(ip = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`, headers: Record<string, string> = {}) {
  return { ip, headers, get: (h: string) => headers[h.toLowerCase()] ?? (h.toLowerCase() === "user-agent" ? "test" : undefined) };
}

export function fakeRes(): FakeRes {
  const cookies: Record<string, string> = {};
  return { cookies, cookie: (n, v) => void (cookies[n] = v), clearCookie: (n) => void delete cookies[n] };
}

/** A tRPC caller acting as `user` (or signed out when null) inside the test transaction. */
export function callerFor(tx: Tx, user: SessionUser | null, opts: { req?: ReturnType<typeof fakeReq>; res?: FakeRes } = {}) {
  return appRouter.createCaller({
    prisma: asClient(tx) as never,
    req: (opts.req ?? fakeReq()) as never,
    res: (opts.res ?? fakeRes()) as never,
    correlationId: "test",
    user,
  });
}

export const suffix = () => randomUUID().slice(0, 8);

export async function makeOrg(tx: Tx) {
  const s = suffix();
  return tx.organization.create({ data: { name: `Test org ${s}`, code: `T${s}` } });
}

export async function makeBranch(tx: Tx, organizationId: string, name: string) {
  const s = suffix();
  return tx.branch.create({ data: { organizationId, name: `${name} ${s}`, code: `${name.slice(0, 3).toUpperCase()}${s}` } });
}

/** A user row plus the SessionUser a signed-in request for them would carry. */
export async function makeUser(
  tx: Tx,
  organizationId: string,
  opts: { permissions?: string[]; branchId?: string | null; extraBranchIds?: string[]; passwordHash?: string; firstName?: string } = {},
) {
  const s = suffix();
  const email = `user.${s}@example.test`;
  const user = await tx.user.create({
    data: {
      organizationId,
      email,
      normalizedEmail: email,
      firstName: opts.firstName ?? "Test",
      lastName: s,
      status: "ACTIVE",
      branchId: opts.branchId ?? null,
      passwordHash: opts.passwordHash,
      branchAccess: opts.extraBranchIds?.length ? { create: opts.extraBranchIds.map((branchId) => ({ branchId })) } : undefined,
    },
  });
  if (opts.permissions?.length) {
    // Grant through a group so the database-backed permission calculation sees them too.
    const perms = await tx.permission.findMany({ where: { code: { in: opts.permissions } } });
    if (perms.length !== opts.permissions.length) throw new Error(`Unknown permission in ${opts.permissions.join(", ")} (did the seed run?)`);
    const role = await tx.role.create({
      data: { organizationId, name: `Group ${s}`, code: `G${s}`, permissions: { create: perms.map((p) => ({ permissionId: p.id })) } },
    });
    await tx.userRole.create({ data: { userId: user.id, roleId: role.id } });
  }
  const branchIds = [...new Set([...(opts.branchId ? [opts.branchId] : []), ...(opts.extraBranchIds ?? [])])];
  const session: SessionUser = {
    id: user.id,
    organizationId,
    email,
    firstName: user.firstName,
    lastName: user.lastName,
    employeeTypeCode: null,
    employeeTypeName: null,
    primaryBranchId: opts.branchId ?? null,
    primaryBranchName: null,
    branchIds,
    permissions: opts.permissions ?? [],
  };
  return { user, session };
}

process.on("exit", () => void prisma.$disconnect());

import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";
import { prisma } from "../lib/prisma.js";
import { resolveSessionUser } from "../modules/auth/session.js";

/** Authenticated CRM user, resolved server-side from the session. Never from client input. */
export interface SessionUser {
  id: string;
  organizationId: string;
  email: string;
  firstName: string;
  lastName: string;
  employeeTypeCode: string | null;
  employeeTypeName: string | null;
  primaryBranchId: string | null;
  primaryBranchName: string | null;
  branchIds: string[];
  permissions: string[];
}

export async function createContext({ req, res }: CreateExpressContextOptions) {
  const user = await resolveSessionUser(req);
  return {
    prisma,
    req,
    res,
    user,
    correlationId: res.locals.correlationId as string,
  };
}

export type Context = Awaited<ReturnType<typeof createContext>>;

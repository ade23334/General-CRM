import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";
import { prisma } from "../lib/prisma.js";

/** Authenticated CRM user, resolved server-side from the session. Never from client input. */
export interface SessionUser {
  id: string;
  organizationId: string;
  branchIds: string[];
  permissions: string[];
}

// TODO(auth): resolve the session cookie into a SessionUser.
async function resolveSessionUser(_req: CreateExpressContextOptions["req"]): Promise<SessionUser | null> {
  return null;
}

export async function createContext({ req, res }: CreateExpressContextOptions) {
  const user = await resolveSessionUser(req);
  return {
    prisma,
    user,
    correlationId: res.locals.correlationId as string,
  };
}

export type Context = Awaited<ReturnType<typeof createContext>>;

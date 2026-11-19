import { createHash, randomBytes } from "node:crypto";
import type { CookieOptions, Request } from "express";
import { parseCookie } from "cookie";
import { env } from "../../config/env.js";
import { prisma } from "../../lib/prisma.js";
import type { SessionUser } from "../../trpc/context.js";
import { computeEffectivePermissions, grantedCodes, permissionSourcesInclude } from "./permissions.js";

const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const TOUCH_INTERVAL_MS = 5 * 60 * 1000;

const secure = env.NODE_ENV === "production";
// The __Host- prefix pins the cookie to this exact host over HTTPS.
export const SESSION_COOKIE = secure ? "__Host-mfcrm_session" : "mfcrm_session";

export function sessionCookieOptions(persistent: boolean): CookieOptions {
  return {
    httpOnly: true,
    secure,
    sameSite: "strict",
    path: "/",
    ...(persistent ? { maxAge: SESSION_TTL_MS } : {}),
  };
}

// Only a SHA-256 of the token is stored, so a database leak does not yield usable sessions.
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export async function createSession(userId: string, ipAddress?: string, userAgent?: string) {
  const token = randomBytes(32).toString("base64url");
  await prisma.userSession.create({
    data: {
      userId,
      refreshTokenHash: hashToken(token),
      ipAddress,
      userAgent: userAgent?.slice(0, 512),
      expiresAt: new Date(Date.now() + SESSION_TTL_MS),
    },
  });
  return token;
}

export function readSessionToken(req: Request) {
  const header = req.headers.cookie;
  return header ? parseCookie(header)[SESSION_COOKIE] : undefined;
}

export async function revokeSession(token: string) {
  await prisma.userSession.updateMany({
    where: { refreshTokenHash: hashToken(token), revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function resolveSessionUser(req: Request): Promise<SessionUser | null> {
  const token = readSessionToken(req);
  if (!token) return null;

  const session = await prisma.userSession.findUnique({
    where: { refreshTokenHash: hashToken(token) },
    include: {
      user: {
        include: {
          ...permissionSourcesInclude(),
          branch: { select: { id: true, name: true } },
          branchAccess: { select: { branchId: true } },
        },
      },
    },
  });
  const now = Date.now();
  if (!session || session.revokedAt || session.expiresAt.getTime() <= now) return null;
  const { user } = session;
  if (user.status !== "ACTIVE" || user.deletedAt) return null;

  if (!session.lastUsedAt || now - session.lastUsedAt.getTime() > TOUCH_INTERVAL_MS) {
    await prisma.userSession.update({ where: { id: session.id }, data: { lastUsedAt: new Date(now) } });
  }

  const branchIds = new Set(user.branchAccess.map((b) => b.branchId));
  if (user.branchId) branchIds.add(user.branchId);

  return {
    id: user.id,
    organizationId: user.organizationId,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    employeeTypeCode: user.employeeType?.isActive ? user.employeeType.code : null,
    employeeTypeName: user.employeeType?.isActive ? user.employeeType.name : null,
    primaryBranchId: user.branch?.id ?? null,
    primaryBranchName: user.branch?.name ?? null,
    branchIds: [...branchIds],
    permissions: grantedCodes(computeEffectivePermissions(user)),
  };
}

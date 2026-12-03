import { createHash, randomBytes } from "node:crypto";
import type { CookieOptions, Request } from "express";
import { parseCookie } from "cookie";
import { env } from "../../config/env.js";
import { prisma } from "../../lib/prisma.js";
import type { SessionUser } from "../../trpc/context.js";
import { computeEffectivePermissions, grantedCodes, permissionSourcesInclude } from "./permissions.js";

const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const TOUCH_INTERVAL_MS = 5 * 60 * 1000;
/** How often "the person is using the app" is written to the session row. */
const ACTIVE_TOUCH_INTERVAL_MS = 30 * 1000;
export const IDLE_TIMEOUT_MS = env.SESSION_IDLE_MINUTES * 60 * 1000;

/**
 * The web app sends this header when the person clicked, typed or scrolled in the last minute, or on any
 * change (mutation). Background refreshes (dashboards, the notification bell) don't, so a screen left
 * open on a shared branch computer still signs out. It only extends the idle timer; it grants nothing.
 */
export const ACTIVITY_HEADER = "x-mfcrm-activity";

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
      lastActiveAt: new Date(),
    },
  });
  return token;
}

/** True when the session has gone longer than the idle timeout without the person using the app. */
export function isIdle(session: { lastActiveAt: Date | null; createdAt: Date }, now = Date.now()) {
  if (IDLE_TIMEOUT_MS <= 0) return false;
  return now - (session.lastActiveAt ?? session.createdAt).getTime() > IDLE_TIMEOUT_MS;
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

  if (isIdle(session, now)) {
    const { count } = await prisma.userSession.updateMany({ where: { id: session.id, revokedAt: null }, data: { revokedAt: new Date(now) } });
    if (count > 0) {
      await prisma.auditEvent.create({
        data: {
          organizationId: user.organizationId,
          actorUserId: user.id,
          action: "auth.session.idle_timeout",
          entityType: "User",
          entityId: user.id,
          metadata: { idleMinutes: env.SESSION_IDLE_MINUTES },
        },
      });
    }
    return null;
  }

  const active = req.get(ACTIVITY_HEADER) === "1";
  if (active && (!session.lastActiveAt || now - session.lastActiveAt.getTime() > ACTIVE_TOUCH_INTERVAL_MS)) {
    await prisma.userSession.update({ where: { id: session.id }, data: { lastUsedAt: new Date(now), lastActiveAt: new Date(now) } });
  } else if (!session.lastUsedAt || now - session.lastUsedAt.getTime() > TOUCH_INTERVAL_MS) {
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

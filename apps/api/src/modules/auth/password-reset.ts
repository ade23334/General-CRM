import { createHash, randomBytes } from "node:crypto";
import { normalizeMsisdn, RESET_LINK_TTL_MINUTES } from "@mfcrm/contracts";
import { env } from "../../config/env.js";
import { getOrganizationBranding, organizationIdentity } from "../../lib/organization-branding.js";
import { prisma } from "../../lib/prisma.js";
import { providerFor } from "../omnichannel/providers.js";
import { hashPassword } from "./password.js";

// Self-service password reset. The link goes by SMS to the phone on the user's profile, sent straight
// to the SMS provider and never stored as a CommunicationMessage, so it can't show up in the
// omnichannel inbox. Only a SHA-256 of the token is stored.

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const maskPhone = (digits: string) => `•••${digits.slice(-3)}`;

interface AuditMeta {
  ip?: string;
  userAgent?: string;
  correlationId?: string;
}

async function auditEvent(user: { id: string; organizationId: string }, action: string, severity: "INFO" | "WARNING" | "HIGH", meta: AuditMeta, metadata?: object) {
  await prisma.auditEvent.create({
    data: {
      organizationId: user.organizationId,
      actorUserId: user.id,
      action,
      entityType: "User",
      entityId: user.id,
      severity,
      requestId: meta.correlationId,
      ipAddress: meta.ip,
      userAgent: meta.userAgent?.slice(0, 512),
      metadata: metadata as never,
    },
  });
}

/**
 * Creates a reset link and texts it to the user, if the email belongs to exactly one active user with a phone.
 * Always resolves without revealing whether anything was sent. Runs in the background after the response.
 */
export async function sendPasswordResetLink(normalizedEmail: string, meta: AuditMeta) {
  const users = await prisma.user.findMany({
    where: { normalizedEmail, deletedAt: null, status: "ACTIVE" },
    select: { id: true, organizationId: true, phone: true, firstName: true },
    take: 2,
  });
  if (users.length !== 1) return;
  const user = users[0]!;
  const phone = normalizeMsisdn(user.phone);
  if (!phone) {
    await auditEvent(user, "auth.password_reset_unavailable", "WARNING", meta, { reason: "no_phone_on_profile" });
    return;
  }

  const [org, branding] = await Promise.all([
    prisma.organization.findUniqueOrThrow({ where: { id: user.organizationId }, select: { name: true } }),
    getOrganizationBranding(prisma, user.organizationId),
  ]);
  const brandName = organizationIdentity(org.name, branding).brandName;
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + RESET_LINK_TTL_MINUTES * 60_000);
  await prisma.$transaction([
    // Only the newest link works.
    prisma.passwordResetToken.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: new Date() } }),
    prisma.passwordResetToken.create({ data: { userId: user.id, tokenHash: hashToken(token), expiresAt } }),
  ]);

  const link = `${env.APP_URL.replace(/\/$/, "")}/reset-password?token=${token}`;
  const body = `${brandName} CRM: reset your password here within ${RESET_LINK_TTL_MINUTES} min: ${link} If you didn't ask for this, ignore this SMS.`;
  const provider = providerFor("SMS");
  try {
    await provider.send({ to: phone, body });
    await auditEvent(user, "auth.password_reset_requested", "WARNING", meta, { sentTo: maskPhone(phone), provider: provider.name });
    if (!provider.live && env.NODE_ENV !== "production") {
      // Sandbox SMS sends nothing, so show the link to the developer instead.
      console.info(`[dev] Password reset link for ${normalizedEmail}: ${link}`);
    }
  } catch (err) {
    await auditEvent(user, "auth.password_reset_send_failed", "WARNING", meta, { provider: provider.name, error: (err as Error).message.slice(0, 200) });
  }
}

/** Looks up a usable reset token. Returns null for unknown, used or expired tokens and inactive users. */
export async function findValidResetToken(token: string) {
  const row = await prisma.passwordResetToken.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: { select: { id: true, organizationId: true, status: true, deletedAt: true, firstName: true } } },
  });
  if (!row || row.usedAt || row.expiresAt <= new Date() || row.user.status !== "ACTIVE" || row.user.deletedAt) return null;
  return row;
}

/** Sets the new password, burns the token (and any others), and signs the user out everywhere. */
export async function completePasswordReset(token: string, password: string, meta: AuditMeta) {
  const row = await findValidResetToken(token);
  if (!row) return false;
  const passwordHash = await hashPassword(password);
  const now = new Date();
  const claimed = await prisma.$transaction(async (tx) => {
    // Guarded update: if two submissions race, only one uses the token.
    const used = await tx.passwordResetToken.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: now } });
    if (used.count !== 1) return false;
    await tx.passwordResetToken.updateMany({ where: { userId: row.userId, usedAt: null }, data: { usedAt: now } });
    await tx.user.update({ where: { id: row.userId }, data: { passwordHash, passwordChangedAt: now } });
    const revoked = await tx.userSession.updateMany({ where: { userId: row.userId, revokedAt: null }, data: { revokedAt: now } });
    await tx.auditEvent.create({
      data: {
        organizationId: row.user.organizationId,
        actorUserId: row.userId,
        action: "auth.password_reset_completed",
        entityType: "User",
        entityId: row.userId,
        severity: "HIGH",
        requestId: meta.correlationId,
        ipAddress: meta.ip,
        userAgent: meta.userAgent?.slice(0, 512),
        metadata: { sessionsRevoked: revoked.count },
      },
    });
    return true;
  });
  return claimed;
}

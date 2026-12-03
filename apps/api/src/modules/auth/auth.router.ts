import { TRPCError } from "@trpc/server";
import { loginInputSchema, requestPasswordResetSchema, resetPasswordSchema, resetTokenSchema } from "@mfcrm/contracts";
import { z } from "zod";
import { env } from "../../config/env.js";
import { getOrganizationBranding, organizationIdentity } from "../../lib/organization-branding.js";
import { protectedProcedure, publicProcedure, router } from "../../trpc/trpc.js";
import { verifyDummyPassword, verifyPassword } from "./password.js";
import { completePasswordReset, findValidResetToken, sendPasswordResetLink } from "./password-reset.js";
import { allowResetRequestEmail, consumeLoginAttempt, consumeResetAttempt, consumeResetRequestIp, resetEmailAttempts } from "./rate-limit.js";
import { SESSION_COOKIE, createSession, readSessionToken, revokeSession, sessionCookieOptions } from "./session.js";

// One message for every failure so the response never reveals which emails exist.
const INVALID_CREDENTIALS = "Invalid email or password";

export const authRouter = router({
  /** The signed-in user, or null. Includes the idle timeout so the web app can warn before it hits. */
  me: publicProcedure.query(({ ctx }) => (ctx.user ? { ...ctx.user, idleTimeoutMinutes: env.SESSION_IDLE_MINUTES } : null)),

  branding: publicProcedure.query(async ({ ctx }) => {
    const org = await ctx.prisma.organization.findUniqueOrThrow({
      where: ctx.user ? { id: ctx.user.organizationId } : { code: env.LMS_ORGANIZATION_CODE },
      select: { id: true, name: true },
    });
    const branding = await getOrganizationBranding(ctx.prisma, org.id);
    return organizationIdentity(org.name, branding);
  }),

  login: publicProcedure.input(loginInputSchema).mutation(async ({ ctx, input }) => {
    const normalizedEmail = input.email.toLowerCase();
    const ip = ctx.req.ip ?? "unknown";
    const userAgent = ctx.req.get("user-agent");

    const retryAfter = await consumeLoginAttempt(ip, normalizedEmail);
    if (retryAfter !== null) {
      throw new TRPCError({
        code: "TOO_MANY_REQUESTS",
        message: `Too many attempts. Try again in ${Math.ceil(retryAfter / 60)} minute(s).`,
      });
    }

    // normalizedEmail is unique per organization; refuse to guess if it matches more than one.
    const candidates = await ctx.prisma.user.findMany({
      where: { normalizedEmail, deletedAt: null },
      select: { id: true, organizationId: true, passwordHash: true, status: true },
      take: 2,
    });
    const user = candidates.length === 1 ? candidates[0] : undefined;

    const passwordOk = user?.passwordHash
      ? await verifyPassword(user.passwordHash, input.password)
      : await verifyDummyPassword(input.password);

    if (!user || !passwordOk || user.status !== "ACTIVE") {
      if (user) {
        await ctx.prisma.auditEvent.create({
          data: {
            organizationId: user.organizationId,
            actorUserId: user.id,
            action: "auth.login.failed",
            entityType: "User",
            entityId: user.id,
            severity: "WARNING",
            requestId: ctx.correlationId,
            ipAddress: ip,
            userAgent,
            metadata: { reason: passwordOk ? "inactive_account" : "bad_password" },
          },
        });
      }
      throw new TRPCError({ code: "UNAUTHORIZED", message: INVALID_CREDENTIALS });
    }

    await resetEmailAttempts(normalizedEmail);
    const token = await createSession(user.id, ip, userAgent);
    await ctx.prisma.$transaction([
      ctx.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } }),
      ctx.prisma.auditEvent.create({
        data: {
          organizationId: user.organizationId,
          actorUserId: user.id,
          action: "auth.login.succeeded",
          entityType: "User",
          entityId: user.id,
          requestId: ctx.correlationId,
          ipAddress: ip,
          userAgent,
        },
      }),
    ]);

    ctx.res.cookie(SESSION_COOKIE, token, sessionCookieOptions(input.rememberMe));
    return { ok: true as const };
  }),

  /** Called by the "Stay signed in" button; the activity header on the request is what resets the timer. */
  keepAlive: protectedProcedure.mutation(() => ({ ok: true as const })),

  logout: protectedProcedure.mutation(async ({ ctx }) => {
    const token = readSessionToken(ctx.req);
    if (token) await revokeSession(token);
    await ctx.prisma.auditEvent.create({
      data: {
        organizationId: ctx.user.organizationId,
        actorUserId: ctx.user.id,
        action: "auth.logout",
        entityType: "User",
        entityId: ctx.user.id,
        requestId: ctx.correlationId,
      },
    });
    ctx.res.clearCookie(SESSION_COOKIE, sessionCookieOptions(false));
    return { ok: true as const };
  }),

  /** Always answers the same way, whether or not the email belongs to anyone. */
  requestPasswordReset: publicProcedure.input(requestPasswordResetSchema).mutation(async ({ ctx, input }) => {
    const ip = ctx.req.ip ?? "unknown";
    const retryAfter = await consumeResetRequestIp(ip);
    if (retryAfter !== null) {
      throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: `Too many requests. Try again in ${Math.ceil(retryAfter / 60)} minute(s).` });
    }
    const normalizedEmail = input.email.toLowerCase();
    if (await allowResetRequestEmail(normalizedEmail)) {
      // Fire and forget so response time doesn't reveal whether the account exists.
      const meta = { ip, userAgent: ctx.req.get("user-agent"), correlationId: ctx.correlationId };
      void sendPasswordResetLink(normalizedEmail, meta).catch((err) => console.error({ msg: "password reset send failed", error: (err as Error).message }));
    }
    return { ok: true as const };
  }),

  /** Lets the reset page say up front whether a link is still usable. */
  checkResetToken: publicProcedure.input(z.object({ token: resetTokenSchema })).query(async ({ ctx, input }) => {
    const retryAfter = await consumeResetAttempt(ctx.req.ip ?? "unknown");
    if (retryAfter !== null) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Too many attempts. Try again later." });
    const row = await findValidResetToken(input.token);
    return row ? { valid: true as const, firstName: row.user.firstName.trim(), expiresAt: row.expiresAt } : { valid: false as const };
  }),

  resetPassword: publicProcedure.input(resetPasswordSchema).mutation(async ({ ctx, input }) => {
    const retryAfter = await consumeResetAttempt(ctx.req.ip ?? "unknown");
    if (retryAfter !== null) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Too many attempts. Try again later." });
    const ok = await completePasswordReset(input.token, input.password, {
      ip: ctx.req.ip,
      userAgent: ctx.req.get("user-agent"),
      correlationId: ctx.correlationId,
    });
    if (!ok) throw new TRPCError({ code: "BAD_REQUEST", message: "This reset link has expired or has already been used. Request a new one." });
    return { ok: true as const };
  }),
});

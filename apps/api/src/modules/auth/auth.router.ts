import { TRPCError } from "@trpc/server";
import { loginInputSchema } from "@mfcrm/contracts";
import { protectedProcedure, publicProcedure, router } from "../../trpc/trpc.js";
import { verifyDummyPassword, verifyPassword } from "./password.js";
import { consumeLoginAttempt, resetEmailAttempts } from "./rate-limit.js";
import { SESSION_COOKIE, createSession, readSessionToken, revokeSession, sessionCookieOptions } from "./session.js";

// One message for every failure so the response never reveals which emails exist.
const INVALID_CREDENTIALS = "Invalid email or password";

export const authRouter = router({
  me: publicProcedure.query(({ ctx }) => ctx.user),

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
});

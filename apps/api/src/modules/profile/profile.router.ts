import { createHash, createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { RateLimiterMemory, RateLimiterRes } from "rate-limiter-flexible";
import {
  normalizeMsisdn,
  PHONE_CODE_MAX_ATTEMPTS,
  PHONE_CODE_RESEND_SECONDS,
  PHONE_CODE_TTL_MINUTES,
  phoneChangeConfirmSchema,
  phoneChangeRequestSchema,
} from "@mfcrm/contracts";
import { env } from "../../config/env.js";
import { audit } from "../../lib/audit.js";
import { atomically } from "../../lib/transaction.js";
import { getOrganizationBranding, organizationIdentity } from "../../lib/organization-branding.js";
import { protectedProcedure, router } from "../../trpc/trpc.js";
import { verifyPassword } from "../auth/password.js";
import { providerFor } from "../omnichannel/providers.js";

/**
 * The signed-in user's own profile. The mobile number receives password-reset links, so changing it needs
 * the current password and a code sent to the NEW number, and the OLD number is told about the change.
 * Codes go straight to the SMS provider (never stored as CommunicationMessage, so never in the inbox);
 * only an HMAC of the code is stored.
 */

const bad = (message: string): never => {
  throw new TRPCError({ code: "BAD_REQUEST", message });
};
// Separate from other uses of the same key material.
const codeKey = createHash("sha256").update(`mfcrm-phone-code:${env.IDENTIFIER_HMAC_KEY}`).digest();
/** HMAC of a code for this user and number (exported for tests, which can't read the SMS). */
export const codeHash = (userId: string, phone: string, code: string) => createHmac("sha256", codeKey).update(`${userId}:${phone}:${code}`).digest("hex");
const mask = (digits: string) => `${digits.slice(0, 5)}***${digits.slice(-4)}`;
const pretty = (digits: string) => `+${digits}`;

// Password guesses through this form, per user (per API instance, like the login limiter).
const passwordTries = new RateLimiterMemory({ keyPrefix: "phone_pw", points: 5, duration: 15 * 60 });
// Codes sent per user per hour (on top of the 60-second resend gap), to limit SMS cost and abuse.
const codesSent = new RateLimiterMemory({ keyPrefix: "phone_code", points: 5, duration: 60 * 60 });

async function limited(limiter: RateLimiterMemory, key: string, message: (wait: string) => string) {
  try {
    await limiter.consume(key);
  } catch (err) {
    if (err instanceof RateLimiterRes) {
      throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: message(`${Math.ceil(err.msBeforeNext / 60_000)} minute(s)`) });
    }
    throw err;
  }
}

async function brandName(db: Parameters<typeof getOrganizationBranding>[0], organizationId: string) {
  const [org, branding] = await Promise.all([
    db.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { name: true } }),
    getOrganizationBranding(db, organizationId),
  ]);
  return organizationIdentity(org.name, branding).brandName;
}

export const profileRouter = router({
  /** The signed-in user's own details and any pending number change. */
  get: protectedProcedure.query(async ({ ctx }) => {
    const u = await ctx.prisma.user.findUniqueOrThrow({
      where: { id: ctx.user.id },
      select: { firstName: true, lastName: true, email: true, phone: true, phoneVerifiedAt: true, phoneVerification: { select: { phone: true, expiresAt: true, createdAt: true } } },
    });
    const pending = u.phoneVerification && u.phoneVerification.expiresAt > new Date() ? u.phoneVerification : null;
    return {
      name: `${u.firstName} ${u.lastName}`.trim(),
      email: u.email,
      phone: u.phone,
      phoneVerifiedAt: u.phoneVerifiedAt,
      pending: pending ? { phone: mask(pending.phone), expiresAt: pending.expiresAt, resendAfter: new Date(pending.createdAt.getTime() + PHONE_CODE_RESEND_SECONDS * 1000) } : null,
    };
  }),

  /** Step 1: check the password and text a code to the new number. */
  requestPhoneChange: protectedProcedure.input(phoneChangeRequestSchema).mutation(async ({ ctx, input }) => {
    const phone = normalizeMsisdn(input.phone);
    if (!phone) bad("Enter a valid mobile number, e.g. 0971 234 567 or +260 971 234 567.");
    const me = await ctx.prisma.user.findUniqueOrThrow({
      where: { id: ctx.user.id },
      select: { passwordHash: true, phone: true, phoneVerifiedAt: true, phoneVerification: { select: { createdAt: true } } },
    });
    if (normalizeMsisdn(me.phone) === phone && me.phoneVerifiedAt) bad("That is already your confirmed number.");
    const last = me.phoneVerification?.createdAt;
    if (last && Date.now() - last.getTime() < PHONE_CODE_RESEND_SECONDS * 1000) bad(`Wait a minute before asking for another code.`);

    await limited(passwordTries, ctx.user.id, (w) => `Too many attempts. Try again in ${w}.`);
    if (!me.passwordHash || !(await verifyPassword(me.passwordHash, input.currentPassword))) {
      await audit(ctx, { action: "user.phone_change_password_failed", entityType: "User", entityId: ctx.user.id, severity: "WARNING" });
      bad("Your current password is not correct.");
    }
    await limited(codesSent, ctx.user.id, (w) => `Too many codes sent. Try again in ${w}.`);

    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    const expiresAt = new Date(Date.now() + PHONE_CODE_TTL_MINUTES * 60_000);
    await ctx.prisma.phoneVerification.upsert({
      where: { userId: ctx.user.id },
      update: { phone: phone!, codeHash: codeHash(ctx.user.id, phone!, code), attempts: 0, expiresAt, createdAt: new Date() },
      create: { userId: ctx.user.id, phone: phone!, codeHash: codeHash(ctx.user.id, phone!, code), expiresAt },
    });

    const provider = providerFor("SMS");
    const brand = await brandName(ctx.prisma, ctx.user.organizationId);
    try {
      await provider.send({ to: phone!, body: `${brand} CRM: your code to confirm this number is ${code}. It expires in ${PHONE_CODE_TTL_MINUTES} minutes. If you didn't ask for it, ignore this SMS.` });
    } catch (err) {
      await ctx.prisma.phoneVerification.delete({ where: { userId: ctx.user.id } }).catch(() => undefined);
      await audit(ctx, { action: "user.phone_code_send_failed", entityType: "User", entityId: ctx.user.id, severity: "WARNING", metadata: { to: mask(phone!), error: (err as Error).message.slice(0, 200) } });
      bad("The code couldn't be sent to that number. Check it and try again.");
    }
    if (!provider.live && env.NODE_ENV !== "production") {
      // The sandbox sends nothing, so show the code to the developer instead.
      console.info(`[dev] Phone confirmation code for user ${ctx.user.id}: ${code}`);
    }
    await audit(ctx, { action: "user.phone_change_requested", entityType: "User", entityId: ctx.user.id, metadata: { to: mask(phone!) } });
    return { sentTo: mask(phone!), expiresAt };
  }),

  /** Step 2: the code from the SMS. On success the number is saved as confirmed. */
  confirmPhoneChange: protectedProcedure.input(phoneChangeConfirmSchema).mutation(async ({ ctx, input }) => {
    const pending = await ctx.prisma.phoneVerification.findUnique({ where: { userId: ctx.user.id } });
    if (!pending || pending.expiresAt <= new Date()) bad("The code has expired. Ask for a new one.");
    const p = pending!;
    // Count the attempt first, conditionally, so parallel guesses can't exceed the limit.
    const counted = await ctx.prisma.phoneVerification.updateMany({ where: { id: p.id, attempts: { lt: PHONE_CODE_MAX_ATTEMPTS } }, data: { attempts: { increment: 1 } } });
    if (counted.count !== 1) {
      await ctx.prisma.phoneVerification.deleteMany({ where: { id: p.id } });
      bad("Too many wrong codes. Ask for a new one.");
    }
    const given = Buffer.from(codeHash(ctx.user.id, p.phone, input.code));
    const expected = Buffer.from(p.codeHash);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      const left = PHONE_CODE_MAX_ATTEMPTS - (p.attempts + 1);
      if (left <= 0) await ctx.prisma.phoneVerification.deleteMany({ where: { id: p.id } });
      bad(left > 0 ? `That code is not correct. ${left} attempt${left === 1 ? "" : "s"} left.` : "Too many wrong codes. Ask for a new one.");
    }

    const before = await ctx.prisma.user.findUniqueOrThrow({ where: { id: ctx.user.id }, select: { phone: true } });
    await atomically(ctx.prisma, async (tx) => {
      await tx.user.update({ where: { id: ctx.user.id }, data: { phone: pretty(p.phone), phoneVerifiedAt: new Date() } });
      await tx.phoneVerification.delete({ where: { id: p.id } });
      await audit(
        ctx,
        { action: "user.phone_changed", entityType: "User", entityId: ctx.user.id, severity: "WARNING", before: { phone: before.phone ? mask(normalizeMsisdn(before.phone) ?? before.phone) : null }, after: { phone: mask(p.phone) } },
        tx,
      );
    });

    // Tell the old number, so a change the owner didn't make is noticed.
    const old = normalizeMsisdn(before.phone);
    if (old && old !== p.phone) {
      const brand = await brandName(ctx.prisma, ctx.user.organizationId);
      await providerFor("SMS")
        .send({ to: old, body: `${brand} CRM: the mobile number on your account was changed to one ending ${p.phone.slice(-4)}. If this wasn't you, tell your administrator now.` })
        .catch((err) => console.warn({ msg: "old-number alert failed", userId: ctx.user.id, error: (err as Error).message }));
    }
    return { phone: pretty(p.phone) };
  }),

  /** Abandon a pending change. */
  cancelPhoneChange: protectedProcedure.mutation(async ({ ctx }) => {
    await ctx.prisma.phoneVerification.deleteMany({ where: { userId: ctx.user.id } });
    return { ok: true as const };
  }),
});

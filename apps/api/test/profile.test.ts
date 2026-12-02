/**
 * Changing one's own mobile number: password check, code to the new number, attempt limits.
 * Each test runs in a rolled-back transaction with a throwaway organization; SMS goes to the sandbox
 * provider (sends nothing). Run: npm test -w @mfcrm/api
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, it } from "node:test";
import type { Prisma } from "@prisma/client";
import { PHONE_CODE_MAX_ATTEMPTS } from "@mfcrm/contracts";
import { prisma } from "../src/lib/prisma.js";
import { hashPassword } from "../src/modules/auth/password.js";
import { codeHash } from "../src/modules/profile/profile.router.js";
import { appRouter } from "../src/trpc/router.js";

type Tx = Prisma.TransactionClient;
class Rollback extends Error {}
const PASSWORD = "Correct-horse-battery-1";

async function inRollback(fn: (tx: Tx, f: Awaited<ReturnType<typeof fixture>>) => Promise<void>) {
  try {
    await prisma.$transaction(
      async (tx) => {
        await fn(tx, await fixture(tx));
        throw new Rollback();
      },
      { timeout: 120_000, maxWait: 30_000 },
    );
  } catch (err) {
    if (!(err instanceof Rollback)) throw err;
  }
}

async function fixture(tx: Tx) {
  const s = randomUUID().slice(0, 8);
  const org = await tx.organization.create({ data: { name: `Test org ${s}`, code: `P${s}` } });
  const user = await tx.user.create({
    data: { organizationId: org.id, email: `me.${s}@example.test`, normalizedEmail: `me.${s}@example.test`, firstName: "Me", lastName: "Test", status: "ACTIVE", phone: "+260 971 111 222", passwordHash: await hashPassword(PASSWORD) },
  });
  const me = appRouter.createCaller({
    prisma: tx as never,
    req: { ip: "127.0.0.1", get: () => "test" } as never,
    res: {} as never,
    correlationId: "test",
    user: { id: user.id, organizationId: org.id, email: user.email, firstName: "Me", lastName: "Test", employeeTypeCode: null, employeeTypeName: null, primaryBranchId: null, primaryBranchName: null, branchIds: [], permissions: [] },
  });
  /** The SMS isn't readable in tests, so plant a known code for the pending change. */
  const plant = async (code: string) => {
    const p = await tx.phoneVerification.findUniqueOrThrow({ where: { userId: user.id } });
    await tx.phoneVerification.update({ where: { id: p.id }, data: { codeHash: codeHash(user.id, p.phone, code) } });
  };
  return { orgId: org.id, userId: user.id, me, plant };
}

describe("changing my mobile number", () => {
  it("needs the right password and a valid number", async () => {
    await inRollback(async (tx, f) => {
      await assert.rejects(f.me.profile.requestPhoneChange({ phone: "0977 333 444", currentPassword: "wrong" }), /current password is not correct/);
      assert.equal(await tx.phoneVerification.count({ where: { userId: f.userId } }), 0, "no code sent");
      assert.equal(await tx.auditEvent.count({ where: { entityId: f.userId, action: "user.phone_change_password_failed" } }), 1);
      await assert.rejects(f.me.profile.requestPhoneChange({ phone: "not-a-phone-1", currentPassword: PASSWORD }), /valid mobile number/);
    });
  });

  it("confirms with the code sent to the new number, then saves it as confirmed", async () => {
    await inRollback(async (tx, f) => {
      const sent = await f.me.profile.requestPhoneChange({ phone: "0977 333 444", currentPassword: PASSWORD });
      assert.equal(sent.sentTo, "26097***3444");
      const row = await tx.phoneVerification.findUniqueOrThrow({ where: { userId: f.userId } });
      assert.equal(row.phone, "260977333444");
      assert.doesNotMatch(row.codeHash, /^\d{6}$/, "the code itself is never stored");
      assert.equal((await tx.user.findUniqueOrThrow({ where: { id: f.userId } })).phone, "+260 971 111 222", "unchanged until confirmed");

      await f.plant("246810");
      await assert.rejects(f.me.profile.confirmPhoneChange({ code: "111111" }), new RegExp(`${PHONE_CODE_MAX_ATTEMPTS - 1} attempts left`));
      const done = await f.me.profile.confirmPhoneChange({ code: "246810" });
      assert.equal(done.phone, "+260977333444");
      const u = await tx.user.findUniqueOrThrow({ where: { id: f.userId } });
      assert.equal(u.phone, "+260977333444");
      assert.ok(u.phoneVerifiedAt);
      assert.equal(await tx.phoneVerification.count({ where: { userId: f.userId } }), 0);
      const changed = await tx.auditEvent.findFirstOrThrow({ where: { entityId: f.userId, action: "user.phone_changed" } });
      assert.deepEqual(changed.after, { phone: "26097***3444" }, "audit holds masked numbers only");
    });
  });

  it(`cancels the change after ${PHONE_CODE_MAX_ATTEMPTS} wrong codes, even if the right one follows`, async () => {
    await inRollback(async (tx, f) => {
      await f.me.profile.requestPhoneChange({ phone: "0977 333 444", currentPassword: PASSWORD });
      await f.plant("246810");
      for (let i = 0; i < PHONE_CODE_MAX_ATTEMPTS; i++) await assert.rejects(f.me.profile.confirmPhoneChange({ code: "000000" }));
      await assert.rejects(f.me.profile.confirmPhoneChange({ code: "246810" }), /expired|new one/);
      assert.equal((await tx.user.findUniqueOrThrow({ where: { id: f.userId } })).phone, "+260 971 111 222");
    });
  });

  it("won't send another code within a minute, and expired codes don't work", async () => {
    await inRollback(async (tx, f) => {
      await f.me.profile.requestPhoneChange({ phone: "0977 333 444", currentPassword: PASSWORD });
      await assert.rejects(f.me.profile.requestPhoneChange({ phone: "0977 333 444", currentPassword: PASSWORD }), /Wait a minute/);
      await f.plant("246810");
      await tx.phoneVerification.update({ where: { userId: f.userId }, data: { expiresAt: new Date(Date.now() - 1000) } });
      await assert.rejects(f.me.profile.confirmPhoneChange({ code: "246810" }), /expired/);
    });
  });

  it("a code only works for the account that asked for it", async () => {
    await inRollback(async (tx, f) => {
      const other = await fixture(tx);
      await f.me.profile.requestPhoneChange({ phone: "0977 333 444", currentPassword: PASSWORD });
      await f.plant("246810");
      await assert.rejects(other.me.profile.confirmPhoneChange({ code: "246810" }), /expired|new one/);
      assert.equal((await tx.user.findUniqueOrThrow({ where: { id: other.userId } })).phone, "+260 971 111 222");
    });
  });
});

process.on("exit", () => void prisma.$disconnect());

/**
 * Notifications: duplicates, retries, opt-outs, preferences and access rules.
 *
 * Runs against the database in DATABASE_URL, but every test runs inside a transaction that is rolled back,
 * with its own throwaway organization and users, so nothing is left behind and real data is never touched.
 * SMS goes to a fake provider. Run: npm test -w @mfcrm/api
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, it } from "node:test";
import type { Prisma } from "@prisma/client";
import { NOTIFICATION_MAX_ATTEMPTS } from "@mfcrm/contracts";
import { prisma } from "../src/lib/prisma.js";
import { ProviderError, type ChannelProvider } from "../src/modules/omnichannel/providers.js";
import {
  claimDueDeliveries,
  DELIVERY_LEASE_MS,
  deliveryBackoffMs,
  notify,
  processDelivery,
  type NotifyInput,
} from "../src/modules/notifications/notifications.service.js";
import { appRouter } from "../src/trpc/router.js";

type Tx = Prisma.TransactionClient;
class Rollback extends Error {}

/** Runs `fn` in a transaction that is always rolled back. */
async function inRollback(fn: (tx: Tx, f: Fixture) => Promise<void>) {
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

interface Fixture {
  orgId: string;
  alice: string; // recipient, phone +260 971 234 567
  bob: string; // the actor
  phone: string;
}

async function fixture(tx: Tx): Promise<Fixture> {
  const suffix = randomUUID().slice(0, 8);
  const org = await tx.organization.create({ data: { name: `Test org ${suffix}`, code: `T${suffix}` } });
  const mk = (first: string, phone: string | null) =>
    tx.user.create({
      data: { organizationId: org.id, email: `${first}.${suffix}@example.test`, normalizedEmail: `${first}.${suffix}@example.test`, firstName: first, lastName: "Test", phone, status: "ACTIVE" },
    });
  const alice = await mk("alice", "+260 971 234 567");
  const bob = await mk("bob", null);
  return { orgId: org.id, alice: alice.id, bob: bob.id, phone: "260971234567" };
}

/** Fake SMS provider: plays a script of outcomes, then succeeds. */
function fakeProvider(script: ("ok" | "transient" | "permanent")[] = []) {
  const sent: { to: string; body: string }[] = [];
  let i = 0;
  const provider: ChannelProvider = {
    name: "test-sms",
    channel: "SMS",
    live: false,
    async send(req) {
      const step = script[i++] ?? "ok";
      if (step === "transient") throw new ProviderError("Gateway timeout", false);
      if (step === "permanent") throw new ProviderError("Invalid destination", true);
      sent.push(req);
      return { providerMessageId: `test-${i}` };
    },
  };
  return { provider, sent, calls: () => i };
}

const event = (f: Fixture, over: Partial<NotifyInput> = {}): NotifyInput => ({
  organizationId: f.orgId,
  type: "ticket.escalated", // SMS on by default
  userIds: [f.alice],
  actorUserId: f.bob,
  title: "Ticket TKT-TEST escalated to you",
  body: "Customer can't see repayment — Reason: urgent",
  actionUrl: "/support/00000000-0000-4000-8000-000000000000",
  eventKey: "evt-1",
  ...over,
});

/** Claims (at `now`) and processes this organization's due deliveries. */
async function tick(tx: Tx, f: Fixture, now: Date, provider: ChannelProvider) {
  const ids = await claimDueDeliveries(tx, now, 20, f.orgId);
  const out = [];
  for (const id of ids) out.push(await processDelivery(tx, id, { provider, now, brandName: async () => "Test MFI" }));
  return out;
}

describe("notify: duplicate events", () => {
  it("the same event twice creates one notification and one delivery", async () => {
    await inRollback(async (tx, f) => {
      const first = await notify(tx, event(f));
      const second = await notify(tx, event(f));
      assert.equal(first.created.length, 1);
      assert.equal(second.created.length, 0);
      assert.equal(second.duplicates, 1);
      assert.equal(await tx.notification.count({ where: { userId: f.alice } }), 1);
      assert.equal(await tx.notificationDelivery.count({ where: { organizationId: f.orgId } }), 1);
    });
  });

  it("a different event for the same record is a new notification", async () => {
    await inRollback(async (tx, f) => {
      await notify(tx, event(f));
      const other = await notify(tx, event(f, { eventKey: "evt-2" }));
      assert.equal(other.created.length, 1);
      assert.equal(await tx.notification.count({ where: { userId: f.alice } }), 2);
    });
  });

  it("a delivery is sent once even if processed twice", async () => {
    await inRollback(async (tx, f) => {
      await notify(tx, event(f));
      const fake = fakeProvider();
      const now = new Date();
      const [id] = await claimDueDeliveries(tx, now, 20, f.orgId);
      assert.ok(id);
      assert.equal(await processDelivery(tx, id, { provider: fake.provider, now, brandName: async () => "Test MFI" }), "SENT");
      assert.equal(await processDelivery(tx, id, { provider: fake.provider, now, brandName: async () => "Test MFI" }), null);
      assert.deepEqual(await claimDueDeliveries(tx, new Date(now.getTime() + 3_600_000), 20, f.orgId), []);
      assert.equal(fake.sent.length, 1);
    });
  });

  it("does not notify the person who caused the event, or inactive users", async () => {
    await inRollback(async (tx, f) => {
      await tx.user.update({ where: { id: f.alice }, data: { status: "SUSPENDED" } });
      const r = await notify(tx, event(f, { userIds: [f.alice, f.bob, f.bob, null] }));
      assert.equal(r.created.length, 0);
      assert.deepEqual(r.skipped, [{ userId: f.alice, reason: "inactive" }]);
    });
  });
});

describe("delivery: retries", () => {
  it("retries transient failures with backoff, then sends", async () => {
    await inRollback(async (tx, f) => {
      await notify(tx, event(f));
      const fake = fakeProvider(["transient", "transient"]);
      let now = new Date();
      assert.deepEqual(await tick(tx, f, now, fake.provider), ["ERROR"]);
      // Not due again until the backoff has passed.
      assert.deepEqual(await tick(tx, f, new Date(now.getTime() + 1000), fake.provider), []);
      now = new Date(now.getTime() + deliveryBackoffMs(1) + 1);
      assert.deepEqual(await tick(tx, f, now, fake.provider), ["ERROR"]);
      now = new Date(now.getTime() + deliveryBackoffMs(2) + 1);
      assert.deepEqual(await tick(tx, f, now, fake.provider), ["SENT"]);

      const d = await tx.notificationDelivery.findFirstOrThrow({ where: { organizationId: f.orgId }, include: { attemptLog: { orderBy: { attemptNumber: "asc" } } } });
      assert.equal(d.status, "SENT");
      assert.equal(d.attempts, 3);
      assert.deepEqual(d.attemptLog.map((a) => a.outcome), ["ERROR", "ERROR", "SENT"]);
      assert.equal(d.destination, "26097***4567");
      assert.match(fake.sent[0]!.body, /^Test MFI CRM: Ticket TKT-TEST escalated to you\. http.*\/support\//);
      assert.doesNotMatch(fake.sent[0]!.body, /repayment/, "the in-app body never goes out by SMS");
    });
  });

  it(`gives up after ${NOTIFICATION_MAX_ATTEMPTS} attempts, marks FAILED and audits it`, async () => {
    await inRollback(async (tx, f) => {
      await notify(tx, event(f));
      const fake = fakeProvider(Array(10).fill("transient"));
      let now = new Date();
      for (let attempt = 1; attempt <= NOTIFICATION_MAX_ATTEMPTS; attempt++) {
        await tick(tx, f, now, fake.provider);
        now = new Date(now.getTime() + deliveryBackoffMs(attempt) + 1);
      }
      assert.equal(fake.calls(), NOTIFICATION_MAX_ATTEMPTS, "bounded: no further attempts");
      assert.deepEqual(await tick(tx, f, new Date(now.getTime() + 86_400_000), fake.provider), []);
      const d = await tx.notificationDelivery.findFirstOrThrow({ where: { organizationId: f.orgId } });
      assert.equal(d.status, "FAILED");
      assert.equal(d.lastError, "Gateway timeout");
      assert.equal(d.nextAttemptAt, null);
      assert.equal(await tx.auditEvent.count({ where: { organizationId: f.orgId, action: "notification.delivery_failed", entityId: d.id } }), 1);
      // The user still has the in-app notification, with the failure visible on it.
      const n = await tx.notification.findFirstOrThrow({ where: { userId: f.alice }, include: { deliveries: true } });
      assert.equal(n.inApp, true);
      assert.equal(n.deliveries[0]!.status, "FAILED");
    });
  });

  it("does not retry a permanent provider error", async () => {
    await inRollback(async (tx, f) => {
      await notify(tx, event(f));
      const fake = fakeProvider(["permanent"]);
      assert.deepEqual(await tick(tx, f, new Date(), fake.provider), ["FAILED"]);
      assert.equal(fake.calls(), 1);
    });
  });

  it("takes over a delivery whose worker died mid-send (expired lease)", async () => {
    await inRollback(async (tx, f) => {
      await notify(tx, event(f));
      const now = new Date();
      const [id] = await claimDueDeliveries(tx, now, 20, f.orgId); // claimed, never processed
      assert.ok(id);
      assert.deepEqual(await claimDueDeliveries(tx, new Date(now.getTime() + 1000), 20, f.orgId), [], "still leased");
      assert.deepEqual(await claimDueDeliveries(tx, new Date(now.getTime() + DELIVERY_LEASE_MS + 1), 20, f.orgId), [id]);
    });
  });
});

describe("delivery: opt-outs and preferences", () => {
  it("skips SMS to a number that has opted out, without calling the provider", async () => {
    await inRollback(async (tx, f) => {
      await tx.channelConsent.create({ data: { organizationId: f.orgId, channel: "SMS", address: f.phone, status: "OPTED_OUT", source: "INBOUND_KEYWORD" } });
      await notify(tx, event(f));
      const fake = fakeProvider();
      assert.deepEqual(await tick(tx, f, new Date(), fake.provider), ["SKIPPED"]);
      assert.equal(fake.calls(), 0);
      const d = await tx.notificationDelivery.findFirstOrThrow({ where: { organizationId: f.orgId } });
      assert.equal(d.status, "SKIPPED");
      assert.match(d.lastError ?? "", /opted out/);
      assert.equal(await tx.notification.count({ where: { userId: f.alice, inApp: true } }), 1, "still shown in the CRM");
    });
  });

  it("skips SMS when the user has no mobile number", async () => {
    await inRollback(async (tx, f) => {
      await notify(tx, event(f, { userIds: [f.bob], actorUserId: f.alice }));
      assert.deepEqual(await tick(tx, f, new Date(), fakeProvider().provider), ["SKIPPED"]);
    });
  });

  it("uses type defaults: no SMS for a type that is in-app only by default", async () => {
    await inRollback(async (tx, f) => {
      const r = await notify(tx, event(f, { type: "task.assigned" }));
      assert.equal(r.created.length, 1);
      assert.equal(await tx.notificationDelivery.count({ where: { organizationId: f.orgId } }), 0);
    });
  });

  it("follows the user's choices: SMS only, nothing at all", async () => {
    await inRollback(async (tx, f) => {
      const pref = (type: string, channel: "IN_APP" | "SMS", enabled: boolean) =>
        tx.notificationPreference.create({ data: { organizationId: f.orgId, userId: f.alice, type, channel, enabled } });
      await pref("task.assigned", "IN_APP", false);
      await pref("task.assigned", "SMS", true);
      await pref("lead.assigned", "IN_APP", false);

      await notify(tx, event(f, { type: "task.assigned" }));
      const n = await tx.notification.findFirstOrThrow({ where: { userId: f.alice, type: "task.assigned" } });
      assert.equal(n.inApp, false, "hidden in the CRM");
      assert.equal(await tx.notificationDelivery.count({ where: { notificationId: n.id } }), 1, "but sent by SMS");

      const none = await notify(tx, event(f, { type: "lead.assigned" }));
      assert.deepEqual(none.skipped, [{ userId: f.alice, reason: "preferences" }]);
    });
  });

  it("can't hide a type whose in-app notice is required", async () => {
    await inRollback(async (tx, f) => {
      await tx.notificationPreference.create({ data: { organizationId: f.orgId, userId: f.alice, type: "ticket.escalated", channel: "IN_APP", enabled: false } });
      await notify(tx, event(f));
      assert.equal((await tx.notification.findFirstOrThrow({ where: { userId: f.alice } })).inApp, true);
    });
  });

  it("re-checks SMS preference at send time", async () => {
    await inRollback(async (tx, f) => {
      await notify(tx, event(f));
      await tx.notificationPreference.create({ data: { organizationId: f.orgId, userId: f.alice, type: "ticket.escalated", channel: "SMS", enabled: false } });
      const fake = fakeProvider();
      assert.deepEqual(await tick(tx, f, new Date(), fake.provider), ["SKIPPED"]);
      assert.equal(fake.calls(), 0);
    });
  });
});

describe("router: access", () => {
  const session = (f: Fixture, id: string, permissions: string[] = []) => ({
    id, organizationId: f.orgId, email: "x@example.test", firstName: "T", lastName: "User",
    employeeTypeCode: null, employeeTypeName: null, primaryBranchId: null, primaryBranchName: null, branchIds: [], permissions,
  });
  const caller = (tx: Tx, user: ReturnType<typeof session>) =>
    appRouter.createCaller({ prisma: tx as never, req: { ip: "127.0.0.1", get: () => "test" } as never, res: {} as never, user, correlationId: "test" });

  it("users only see and mark their own notifications", async () => {
    await inRollback(async (tx, f) => {
      const { created } = await notify(tx, event(f));
      const asBob = caller(tx, session(f, f.bob));
      assert.equal((await asBob.notifications.list({ view: "all", page: 1, pageSize: 25 })).total, 0);
      assert.equal((await asBob.notifications.markRead({ ids: created })).updated, 0, "can't mark someone else's");
      const asAlice = caller(tx, session(f, f.alice));
      assert.equal((await asAlice.notifications.unreadCount()).unread, 1);
      assert.equal((await asAlice.notifications.markRead({ ids: created })).updated, 1);
      assert.equal((await asAlice.notifications.unreadCount()).unread, 0);
    });
  });

  it("delivery failures and retries need notifications.manage", async () => {
    await inRollback(async (tx, f) => {
      const plain = caller(tx, session(f, f.alice));
      await assert.rejects(plain.notifications.deliveries({ status: "FAILED", page: 1, pageSize: 25 }), { code: "FORBIDDEN" });
      const admin = caller(tx, session(f, f.bob, ["notifications.manage"]));
      assert.equal((await admin.notifications.deliveries({ status: "FAILED", page: 1, pageSize: 25 })).total, 0);
    });
  });

  it("rejects turning off a required in-app notice", async () => {
    await inRollback(async (tx, f) => {
      const asAlice = caller(tx, session(f, f.alice));
      await assert.rejects(asAlice.notifications.updatePreferences({ preferences: [{ type: "ticket.escalated", channel: "IN_APP", enabled: false }] }), { code: "BAD_REQUEST" });
    });
  });
});

process.on("exit", () => void prisma.$disconnect());

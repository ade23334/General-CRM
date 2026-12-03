/**
 * Support tickets: support.read vs support.manage, and who sees which tickets. Tickets follow the
 * customer's branch and are visible to that branch, to data.all_branches, and to whoever logged or is
 * assigned them; never across organizations. Each test runs in a rolled-back transaction.
 * Run: npm test -w @mfcrm/api
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TRPCError } from "@trpc/server";
import { callerFor, inRollback, makeBranch, makeOrg, makeUser, suffix, type Tx } from "./helpers.js";

async function rejectsWith(p: Promise<unknown>, code: TRPCError["code"], message?: RegExp) {
  await assert.rejects(p, (err: unknown) => {
    assert.ok(err instanceof TRPCError, `expected a TRPCError, got ${String(err)}`);
    assert.equal(err.code, code);
    if (message) assert.match(err.message, message);
    return true;
  });
}

async function makeCustomer(tx: Tx, organizationId: string, branchId: string, createdById: string) {
  const lastName = `Tembo ${suffix()}`;
  return tx.customer.create({
    data: {
      organizationId,
      branchId,
      createdById,
      reference: `CUST-${suffix()}`,
      customerType: "INDIVIDUAL",
      firstName: "Grace",
      lastName,
      normalizedName: `grace ${lastName}`.toLowerCase(),
    },
  });
}

async function makeTicket(
  tx: Tx,
  t: { organizationId: string; branchId: string | null; createdById: string; customerId?: string; assignedToId?: string; status?: "OPEN" | "ASSIGNED" | "RESOLVED" },
) {
  return tx.supportTicket.create({
    data: {
      organizationId: t.organizationId,
      branchId: t.branchId,
      customerId: t.customerId ?? null,
      createdById: t.createdById,
      assignedToId: t.assignedToId ?? null,
      reference: `TKT-${suffix()}`,
      subject: `Repayment query ${suffix()}`,
      description: "Customer asks about a missed repayment",
      category: "Complaint",
      status: t.status ?? (t.assignedToId ? "ASSIGNED" : "OPEN"),
      priority: "NORMAL",
      source: "WALK_IN",
    },
  });
}

/** One organization with Lusaka and Ndola, a customer and an open ticket in each; a second organization with its own ticket. */
async function world(tx: Tx) {
  const org = await makeOrg(tx);
  const lusaka = await makeBranch(tx, org.id, "Lusaka");
  const ndola = await makeBranch(tx, org.id, "Ndola");
  const { user: clerk } = await makeUser(tx, org.id, { branchId: lusaka.id });
  const lusakaCustomer = await makeCustomer(tx, org.id, lusaka.id, clerk.id);
  const ndolaCustomer = await makeCustomer(tx, org.id, ndola.id, clerk.id);
  const lusakaTicket = await makeTicket(tx, { organizationId: org.id, branchId: lusaka.id, customerId: lusakaCustomer.id, createdById: clerk.id });
  const ndolaTicket = await makeTicket(tx, { organizationId: org.id, branchId: ndola.id, customerId: ndolaCustomer.id, createdById: clerk.id });

  const otherOrg = await makeOrg(tx);
  const kitwe = await makeBranch(tx, otherOrg.id, "Kitwe");
  const { user: otherClerk } = await makeUser(tx, otherOrg.id, { branchId: kitwe.id });
  const foreignTicket = await makeTicket(tx, { organizationId: otherOrg.id, branchId: kitwe.id, createdById: otherClerk.id });
  return { org, lusaka, ndola, clerk, lusakaCustomer, ndolaCustomer, lusakaTicket, ndolaTicket, otherOrg, kitwe, otherClerk, foreignTicket };
}

const ticketInput = { subject: "Statement request", description: "Needs last month's statement", category: "Complaint" };
const ids = (r: { items: { id: string }[] }) => new Set(r.items.map((t) => t.id));

describe("support permissions", () => {
  it("without support permissions you can't list, open or log tickets", async () => {
    await inRollback(async (tx) => {
      const w = await world(tx);
      const { session } = await makeUser(tx, w.org.id, { branchId: w.lusaka.id, permissions: ["customers.read"] });
      const api = callerFor(tx, session);
      await rejectsWith(api.support.list({ view: "all" }), "FORBIDDEN");
      await rejectsWith(api.support.get({ id: w.lusakaTicket.id }), "FORBIDDEN");
      await rejectsWith(api.support.counts(), "FORBIDDEN");
      await rejectsWith(api.support.create({ ...ticketInput, customerId: w.lusakaCustomer.id }), "FORBIDDEN");
    });
  });

  it("support.read can view tickets but not log, assign, escalate, note or resolve them", async () => {
    await inRollback(async (tx) => {
      const w = await world(tx);
      const { user: senior } = await makeUser(tx, w.org.id, { branchId: w.lusaka.id, permissions: ["support.read", "support.manage"] });
      const { session } = await makeUser(tx, w.org.id, { branchId: w.lusaka.id, permissions: ["support.read"] });
      const api = callerFor(tx, session);
      assert.equal((await api.support.get({ id: w.lusakaTicket.id })).ticket.id, w.lusakaTicket.id);
      const id = w.lusakaTicket.id;
      await rejectsWith(api.support.create({ ...ticketInput, customerId: w.lusakaCustomer.id }), "FORBIDDEN");
      await rejectsWith(api.support.update({ id, subject: "Changed subject" }), "FORBIDDEN");
      await rejectsWith(api.support.assign({ id, assignedToId: senior.id }), "FORBIDDEN");
      await rejectsWith(api.support.escalate({ id, assignedToId: senior.id, reason: "Needs a manager" }), "FORBIDDEN");
      await rejectsWith(api.support.comment({ id, body: "Called the customer" }), "FORBIDDEN");
      await rejectsWith(api.support.setStatus({ id, status: "RESOLVED", note: "Sent the statement" }), "FORBIDDEN");
      const after = await tx.supportTicket.findUniqueOrThrow({ where: { id } });
      assert.equal(after.status, "OPEN");
      assert.equal(after.assignedToId, null);
      assert.equal(await tx.ticketComment.count({ where: { ticketId: id } }), 0);
      assert.equal(await tx.supportTicket.count({ where: { organizationId: w.org.id } }), 2, "nothing logged");
    });
  });
});

describe("support branch isolation", () => {
  it("a branch user sees their branch's tickets, not another branch's", async () => {
    await inRollback(async (tx) => {
      const w = await world(tx);
      const { session } = await makeUser(tx, w.org.id, { branchId: w.lusaka.id, permissions: ["support.read"] });
      const api = callerFor(tx, session);
      const list = await api.support.list({ view: "all" });
      assert.deepEqual(ids(list), new Set([w.lusakaTicket.id]));
      assert.equal(list.total, 1);
      assert.equal((await api.support.counts()).open, 1);
      await rejectsWith(api.support.get({ id: w.ndolaTicket.id }), "NOT_FOUND");
      await rejectsWith(api.support.list({ view: "all", branchId: w.ndola.id }), "FORBIDDEN");
      assert.equal((await api.support.list({ view: "all", customerId: w.ndolaCustomer.id })).total, 0);
      assert.equal((await api.support.list({ view: "all", search: w.ndolaTicket.reference })).total, 0);
    });
  });

  it("extra branch access adds that branch's tickets", async () => {
    await inRollback(async (tx) => {
      const w = await world(tx);
      const { session } = await makeUser(tx, w.org.id, { branchId: w.lusaka.id, extraBranchIds: [w.ndola.id], permissions: ["support.read"] });
      const api = callerFor(tx, session);
      assert.deepEqual(ids(await api.support.list({ view: "all" })), new Set([w.lusakaTicket.id, w.ndolaTicket.id]));
      assert.equal((await api.support.get({ id: w.ndolaTicket.id })).ticket.id, w.ndolaTicket.id);
    });
  });

  it("someone in another branch sees a ticket assigned to them, and one they logged, but nothing else there", async () => {
    await inRollback(async (tx) => {
      const w = await world(tx);
      const { user: ndolaStaff, session } = await makeUser(tx, w.org.id, { branchId: w.ndola.id, permissions: ["support.read"] });
      const assigned = await makeTicket(tx, { organizationId: w.org.id, branchId: w.lusaka.id, createdById: w.clerk.id, assignedToId: ndolaStaff.id });
      const logged = await makeTicket(tx, { organizationId: w.org.id, branchId: w.lusaka.id, createdById: ndolaStaff.id });
      const api = callerFor(tx, session);
      assert.deepEqual(ids(await api.support.list({ view: "all" })), new Set([w.ndolaTicket.id, assigned.id, logged.id]));
      assert.deepEqual(ids(await api.support.list({ view: "mine" })), new Set([assigned.id]));
      assert.equal((await api.support.get({ id: assigned.id })).ticket.id, assigned.id);
      assert.equal((await api.support.get({ id: logged.id })).ticket.id, logged.id);
      await rejectsWith(api.support.get({ id: w.lusakaTicket.id }), "NOT_FOUND");
    });
  });

  it("a ticket with no branch is visible only to its creator, its assignee and data.all_branches", async () => {
    await inRollback(async (tx) => {
      const w = await world(tx);
      const { user: creator, session: creatorS } = await makeUser(tx, w.org.id, { branchId: null, permissions: ["support.read"] });
      const { session: branchUser } = await makeUser(tx, w.org.id, { branchId: w.lusaka.id, permissions: ["support.read"] });
      const { session: allBranches } = await makeUser(tx, w.org.id, { permissions: ["support.read", "data.all_branches"] });
      const t = await makeTicket(tx, { organizationId: w.org.id, branchId: null, createdById: creator.id });
      assert.equal((await callerFor(tx, creatorS).support.get({ id: t.id })).ticket.id, t.id);
      assert.equal((await callerFor(tx, allBranches).support.get({ id: t.id })).ticket.id, t.id);
      await rejectsWith(callerFor(tx, branchUser).support.get({ id: t.id }), "NOT_FOUND");
    });
  });

  it("data.all_branches sees every branch's tickets but never another organization's", async () => {
    await inRollback(async (tx) => {
      const w = await world(tx);
      const { session } = await makeUser(tx, w.org.id, { permissions: ["support.read", "support.manage", "data.all_branches"] });
      const api = callerFor(tx, session);
      const list = await api.support.list({ view: "all" });
      assert.deepEqual(ids(list), new Set([w.lusakaTicket.id, w.ndolaTicket.id]));
      assert.equal((await api.support.list({ view: "all", search: w.foreignTicket.reference })).total, 0);
      await rejectsWith(api.support.get({ id: w.foreignTicket.id }), "NOT_FOUND");
      await rejectsWith(api.support.comment({ id: w.foreignTicket.id, body: "Hello" }), "NOT_FOUND");
      await rejectsWith(api.support.setStatus({ id: w.foreignTicket.id, status: "CLOSED" }), "NOT_FOUND");
      assert.equal((await tx.supportTicket.findUniqueOrThrow({ where: { id: w.foreignTicket.id } })).status, "OPEN");
    });
  });

  it("a manager can't log a ticket for another branch's customer or into another branch", async () => {
    await inRollback(async (tx) => {
      const w = await world(tx);
      const { session } = await makeUser(tx, w.org.id, { branchId: w.lusaka.id, permissions: ["support.read", "support.manage"] });
      const api = callerFor(tx, session);
      await rejectsWith(api.support.create({ ...ticketInput, customerId: w.ndolaCustomer.id }), "NOT_FOUND");
      await rejectsWith(api.support.create({ ...ticketInput, branchId: w.ndola.id }), "FORBIDDEN");
      // A customer of this branch wins over a branchId pointing elsewhere.
      const made = await api.support.create({ ...ticketInput, customerId: w.lusakaCustomer.id, branchId: w.ndola.id });
      assert.equal((await tx.supportTicket.findUniqueOrThrow({ where: { id: made.id } })).branchId, w.lusaka.id);
      assert.equal(await tx.supportTicket.count({ where: { branchId: w.ndola.id } }), 1, "only the fixture ticket");
    });
  });

  it("a manager can't escalate, assign or note another branch's ticket", async () => {
    await inRollback(async (tx) => {
      const w = await world(tx);
      const { user: me, session } = await makeUser(tx, w.org.id, { branchId: w.lusaka.id, permissions: ["support.read", "support.manage"] });
      const api = callerFor(tx, session);
      const id = w.ndolaTicket.id;
      await rejectsWith(api.support.escalate({ id, assignedToId: me.id, reason: "Taking it over" }), "NOT_FOUND");
      await rejectsWith(api.support.assign({ id, assignedToId: me.id }), "NOT_FOUND");
      await rejectsWith(api.support.comment({ id, body: "Note" }), "NOT_FOUND");
      const after = await tx.supportTicket.findUniqueOrThrow({ where: { id } });
      assert.equal(after.assignedToId, null, "couldn't assign it to themselves to gain access");
      assert.equal(await tx.auditEvent.count({ where: { entityId: id } }), 0);
    });
  });
});

describe("handling tickets", () => {
  it("escalating to someone in another branch gives them the ticket, and is audited and notified", async () => {
    await inRollback(async (tx) => {
      const w = await world(tx);
      const { session } = await makeUser(tx, w.org.id, { branchId: w.lusaka.id, permissions: ["support.read", "support.manage"] });
      const { user: senior, session: seniorS } = await makeUser(tx, w.org.id, { branchId: w.ndola.id, permissions: ["support.read", "support.manage"] });
      await rejectsWith(callerFor(tx, seniorS).support.get({ id: w.lusakaTicket.id }), "NOT_FOUND");

      const escalated = await callerFor(tx, session).support.escalate({ id: w.lusakaTicket.id, assignedToId: senior.id, reason: "Disputed charge" });
      assert.equal(escalated.status, "ESCALATED");
      const event = await tx.auditEvent.findFirstOrThrow({ where: { entityId: w.lusakaTicket.id, action: "ticket.escalated" } });
      assert.equal(event.severity, "WARNING");
      assert.equal(await tx.notification.count({ where: { userId: senior.id, type: "ticket.escalated" } }), 1);

      const seniorApi = callerFor(tx, seniorS);
      assert.equal((await seniorApi.support.get({ id: w.lusakaTicket.id })).ticket.status, "ESCALATED");
      await seniorApi.support.comment({ id: w.lusakaTicket.id, body: "Looking into it" });
    });
  });

  it("can't escalate or assign to someone in another organization", async () => {
    await inRollback(async (tx) => {
      const w = await world(tx);
      const { session } = await makeUser(tx, w.org.id, { permissions: ["support.read", "support.manage", "data.all_branches"] });
      const api = callerFor(tx, session);
      await rejectsWith(api.support.escalate({ id: w.lusakaTicket.id, assignedToId: w.otherClerk.id, reason: "Wrong org" }), "BAD_REQUEST");
      await rejectsWith(api.support.assign({ id: w.lusakaTicket.id, assignedToId: w.otherClerk.id }), "BAD_REQUEST");
      await rejectsWith(api.support.create({ ...ticketInput, customerId: w.lusakaCustomer.id, assignedToId: w.otherClerk.id }), "BAD_REQUEST");
      assert.equal((await tx.supportTicket.findUniqueOrThrow({ where: { id: w.lusakaTicket.id } })).assignedToId, null);
    });
  });

  it("resolving needs a summary, which is kept as the resolution note", async () => {
    await inRollback(async (tx) => {
      const w = await world(tx);
      const { session } = await makeUser(tx, w.org.id, { branchId: w.lusaka.id, permissions: ["support.read", "support.manage"] });
      const api = callerFor(tx, session);
      await rejectsWith(api.support.setStatus({ id: w.lusakaTicket.id, status: "RESOLVED" }), "BAD_REQUEST", /Describe how the request was resolved/);
      await rejectsWith(api.support.setStatus({ id: w.lusakaTicket.id, status: "RESOLVED", note: "ok" }), "BAD_REQUEST");
      assert.equal((await tx.supportTicket.findUniqueOrThrow({ where: { id: w.lusakaTicket.id } })).status, "OPEN");

      const res = await api.support.setStatus({ id: w.lusakaTicket.id, status: "RESOLVED", note: "Statement emailed" });
      assert.equal(res.ticket.status, "RESOLVED");
      assert.ok(res.ticket.resolvedAt);
      const note = await tx.ticketComment.findFirstOrThrow({ where: { ticketId: w.lusakaTicket.id } });
      assert.equal(note.body, "Statement emailed");
      assert.equal(note.isInternal, false, "a resolution summary is not an internal note");
      assert.equal(await tx.auditEvent.count({ where: { entityId: w.lusakaTicket.id, action: "ticket.status_changed" } }), 1);
      await rejectsWith(api.support.escalate({ id: w.lusakaTicket.id, assignedToId: w.clerk.id, reason: "Too late" }), "BAD_REQUEST");
    });
  });
});

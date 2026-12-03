/**
 * Customers: who may read and change which customers. Permission checks (customers.read / .manage /
 * .identifiers) and branch and organization isolation, exercised through the tRPC procedures.
 * Each test runs in a rolled-back transaction with throwaway organizations. Run: npm test -w @mfcrm/api
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TRPCError } from "@trpc/server";
import { callerFor, inRollback, makeBranch, makeOrg, makeUser, suffix, type Tx } from "./helpers.js";

/** Rejects with a TRPCError of this code (and nothing else). */
async function rejectsWith(p: Promise<unknown>, code: TRPCError["code"]) {
  await assert.rejects(p, (err: unknown) => {
    assert.ok(err instanceof TRPCError, `expected a TRPCError, got ${String(err)}`);
    assert.equal(err.code, code);
    return true;
  });
}

async function makeCustomer(tx: Tx, organizationId: string, branchId: string, createdById: string, lastName = `Banda ${suffix()}`) {
  return tx.customer.create({
    data: {
      organizationId,
      branchId,
      createdById,
      reference: `CUST-${suffix()}`,
      customerType: "INDIVIDUAL",
      firstName: "Mary",
      lastName,
      normalizedName: `mary ${lastName}`.toLowerCase(),
    },
  });
}

/** One organization with two branches, a customer in each, and a second organization with its own customer. */
async function world(tx: Tx) {
  const org = await makeOrg(tx);
  const lusaka = await makeBranch(tx, org.id, "Lusaka");
  const ndola = await makeBranch(tx, org.id, "Ndola");
  const { user: creator } = await makeUser(tx, org.id, { branchId: lusaka.id });
  const inLusaka = await makeCustomer(tx, org.id, lusaka.id, creator.id);
  const inNdola = await makeCustomer(tx, org.id, ndola.id, creator.id);

  const otherOrg = await makeOrg(tx);
  const otherBranch = await makeBranch(tx, otherOrg.id, "Kitwe");
  const { user: otherCreator } = await makeUser(tx, otherOrg.id, { branchId: otherBranch.id });
  const elsewhere = await makeCustomer(tx, otherOrg.id, otherBranch.id, otherCreator.id);
  return { org, lusaka, ndola, inLusaka, inNdola, otherOrg, elsewhere };
}

const individual = (lastName = `Phiri ${suffix()}`) => ({ customerType: "INDIVIDUAL" as const, firstName: "John", lastName });

describe("customer permissions", () => {
  it("a signed-in user without customer permissions can't list, open or create customers", async () => {
    await inRollback(async (tx) => {
      const w = await world(tx);
      const { session } = await makeUser(tx, w.org.id, { branchId: w.lusaka.id, permissions: [] });
      const api = callerFor(tx, session);
      await rejectsWith(api.customers.list({}), "FORBIDDEN");
      await rejectsWith(api.customers.get({ id: w.inLusaka.id }), "FORBIDDEN");
      await rejectsWith(api.customers.create(individual()), "FORBIDDEN");
    });
  });

  it("a signed-out request is refused as unauthorized", async () => {
    await inRollback(async (tx) => {
      const w = await world(tx);
      await rejectsWith(callerFor(tx, null).customers.get({ id: w.inLusaka.id }), "UNAUTHORIZED");
    });
  });

  it("a read-only user can't create, edit, change status or add contacts", async () => {
    await inRollback(async (tx) => {
      const w = await world(tx);
      const { session } = await makeUser(tx, w.org.id, { branchId: w.lusaka.id, permissions: ["customers.read"] });
      const api = callerFor(tx, session);
      await rejectsWith(api.customers.create(individual()), "FORBIDDEN");
      await rejectsWith(api.customers.update({ id: w.inLusaka.id, ...individual("Changed") }), "FORBIDDEN");
      await rejectsWith(api.customers.setStatus({ id: w.inLusaka.id, status: "DORMANT" }), "FORBIDDEN");
      await rejectsWith(api.customers.contacts.add({ customerId: w.inLusaka.id, name: "Next of kin" }), "FORBIDDEN");
      const after = await tx.customer.findUniqueOrThrow({ where: { id: w.inLusaka.id } });
      assert.equal(after.lastName, w.inLusaka.lastName, "unchanged");
      assert.equal(after.status, "ACTIVE");
      assert.equal(await tx.customer.count({ where: { organizationId: w.org.id } }), 2, "nothing created");
    });
  });
});

describe("customer branch isolation", () => {
  it("a branch user sees their own branch's customers but not another branch's", async () => {
    await inRollback(async (tx) => {
      const w = await world(tx);
      const { session } = await makeUser(tx, w.org.id, { branchId: w.lusaka.id, permissions: ["customers.read"] });
      const api = callerFor(tx, session);
      const list = await api.customers.list({});
      assert.deepEqual(list.items.map((c) => c.id), [w.inLusaka.id]);
      assert.equal(list.total, 1);
      assert.equal((await api.customers.get({ id: w.inLusaka.id })).id, w.inLusaka.id);
      await rejectsWith(api.customers.get({ id: w.inNdola.id }), "NOT_FOUND");
      await rejectsWith(api.customers.activity({ id: w.inNdola.id }), "NOT_FOUND");
      const options = await api.customers.options({ search: "mary" });
      assert.deepEqual(options.map((o) => o.id), [w.inLusaka.id]);
    });
  });

  it("searching by another branch's customer name or reference finds nothing", async () => {
    await inRollback(async (tx) => {
      const w = await world(tx);
      const { session } = await makeUser(tx, w.org.id, { branchId: w.lusaka.id, permissions: ["customers.read"] });
      const api = callerFor(tx, session);
      assert.equal((await api.customers.list({ search: w.inNdola.reference })).total, 0);
      assert.equal((await api.customers.list({ search: w.inNdola.lastName! })).total, 0);
      assert.equal((await api.customers.options({ search: w.inNdola.reference })).length, 0);
    });
  });

  // Regression: the branch filter used to replace the user's branch scope, listing another branch's customers.
  it("filtering the list by a branch you can't access is refused, and own-branch filtering still works", async () => {
    await inRollback(async (tx) => {
      const w = await world(tx);
      const { session } = await makeUser(tx, w.org.id, { branchId: w.lusaka.id, permissions: ["customers.read"] });
      const api = callerFor(tx, session);
      await assert.rejects(api.customers.list({ branchId: w.ndola.id }), (err: unknown) => err instanceof TRPCError && err.code === "FORBIDDEN");
      assert.deepEqual((await api.customers.list({ branchId: w.lusaka.id })).items.map((c) => c.id), [w.inLusaka.id]);
    });
  });

  it("the same applies to the leads list", async () => {
    await inRollback(async (tx) => {
      const w = await world(tx);
      const { session } = await makeUser(tx, w.org.id, { branchId: w.lusaka.id, permissions: ["leads.read"] });
      await assert.rejects(callerFor(tx, session).leads.list({ branchId: w.ndola.id }), (err: unknown) => err instanceof TRPCError && err.code === "FORBIDDEN");
    });
  });

  it("extra branch access grants that branch's customers too", async () => {
    await inRollback(async (tx) => {
      const w = await world(tx);
      const { session } = await makeUser(tx, w.org.id, { branchId: w.lusaka.id, extraBranchIds: [w.ndola.id], permissions: ["customers.read"] });
      const api = callerFor(tx, session);
      const list = await api.customers.list({});
      assert.deepEqual(new Set(list.items.map((c) => c.id)), new Set([w.inLusaka.id, w.inNdola.id]));
      assert.equal((await api.customers.get({ id: w.inNdola.id })).id, w.inNdola.id);
    });
  });

  it("data.all_branches sees every branch but never another organization's customer", async () => {
    await inRollback(async (tx) => {
      const w = await world(tx);
      const { session } = await makeUser(tx, w.org.id, { branchId: null, permissions: ["customers.read", "customers.manage", "data.all_branches"] });
      const api = callerFor(tx, session);
      const list = await api.customers.list({});
      assert.deepEqual(new Set(list.items.map((c) => c.id)), new Set([w.inLusaka.id, w.inNdola.id]));
      assert.ok(!list.items.some((c) => c.id === w.elsewhere.id));
      assert.equal((await api.customers.list({ search: w.elsewhere.reference })).total, 0);
      await rejectsWith(api.customers.get({ id: w.elsewhere.id }), "NOT_FOUND");
      await rejectsWith(api.customers.update({ id: w.elsewhere.id, ...individual("Hijacked") }), "NOT_FOUND");
      assert.equal((await tx.customer.findUniqueOrThrow({ where: { id: w.elsewhere.id } })).lastName, w.elsewhere.lastName);
    });
  });

  it("a manager can't edit or add to another branch's customer, and nothing changes", async () => {
    await inRollback(async (tx) => {
      const w = await world(tx);
      const { session } = await makeUser(tx, w.org.id, { branchId: w.lusaka.id, permissions: ["customers.read", "customers.manage"] });
      const api = callerFor(tx, session);
      await rejectsWith(api.customers.update({ id: w.inNdola.id, ...individual("Changed") }), "NOT_FOUND");
      await rejectsWith(api.customers.setStatus({ id: w.inNdola.id, status: "ARCHIVED" }), "NOT_FOUND");
      await rejectsWith(api.customers.contacts.add({ customerId: w.inNdola.id, name: "Next of kin" }), "NOT_FOUND");
      await rejectsWith(api.customers.addresses.add({ customerId: w.inNdola.id, addressType: "HOME", line1: "Plot 1" }), "NOT_FOUND");
      const after = await tx.customer.findUniqueOrThrow({ where: { id: w.inNdola.id } });
      assert.equal(after.lastName, w.inNdola.lastName);
      assert.equal(after.status, "ACTIVE");
      assert.equal(await tx.customerContact.count({ where: { customerId: w.inNdola.id } }), 0);
      assert.equal(await tx.auditEvent.count({ where: { entityId: w.inNdola.id } }), 0, "no audit for refused writes");
    });
  });

  it("a manager can't create a customer in a branch they don't have", async () => {
    await inRollback(async (tx) => {
      const w = await world(tx);
      const { session } = await makeUser(tx, w.org.id, { branchId: w.lusaka.id, permissions: ["customers.read", "customers.manage"] });
      await rejectsWith(callerFor(tx, session).customers.create({ ...individual(), branchId: w.ndola.id }), "FORBIDDEN");
      assert.equal(await tx.customer.count({ where: { branchId: w.ndola.id } }), 1, "only the fixture customer");
    });
  });
});

describe("customer writes", () => {
  it("creating and editing an own-branch customer works and is audited", async () => {
    await inRollback(async (tx) => {
      const w = await world(tx);
      const { user, session } = await makeUser(tx, w.org.id, { branchId: w.lusaka.id, permissions: ["customers.read", "customers.manage"] });
      const api = callerFor(tx, session);
      const res = await api.customers.create(individual("Mwale"));
      assert.equal(res.created, true);
      const id = (res as { id: string }).id;
      const row = await tx.customer.findUniqueOrThrow({ where: { id } });
      assert.equal(row.branchId, w.lusaka.id, "defaults to the user's branch");
      assert.equal(row.organizationId, w.org.id);
      assert.equal(row.createdById, user.id);
      const created = await tx.auditEvent.findFirstOrThrow({ where: { entityId: id, action: "customer.created" } });
      assert.equal(created.actorUserId, user.id);

      await api.customers.update({ id: w.inLusaka.id, ...individual("Renamed"), firstName: "Mary" });
      assert.equal((await tx.customer.findUniqueOrThrow({ where: { id: w.inLusaka.id } })).lastName, "Renamed");
      const updated = await tx.auditEvent.findFirstOrThrow({ where: { entityId: w.inLusaka.id, action: "customer.updated" } });
      assert.deepEqual((updated.metadata as { changedFields: string[] }).changedFields, ["lastName"]);
    });
  });
});

describe("customer identity numbers", () => {
  it("adding and revealing need customers.identifiers; get only ever shows the masked number", async () => {
    await inRollback(async (tx) => {
      const w = await world(tx);
      const { session: reader } = await makeUser(tx, w.org.id, { branchId: w.lusaka.id, permissions: ["customers.read", "customers.manage"] });
      const { user: officer, session: idOfficer } = await makeUser(tx, w.org.id, {
        branchId: w.lusaka.id,
        permissions: ["customers.read", "customers.identifiers"],
      });
      const readerApi = callerFor(tx, reader);
      await rejectsWith(readerApi.customers.identifiers.add({ customerId: w.inLusaka.id, type: "NATIONAL_ID", value: "123456/10/1" }), "FORBIDDEN");

      const { id } = await callerFor(tx, idOfficer).customers.identifiers.add({ customerId: w.inLusaka.id, type: "NATIONAL_ID", value: "123456/10/1" });
      const stored = await tx.customerIdentifier.findUniqueOrThrow({ where: { id } });
      assert.doesNotMatch(stored.encryptedValue, /123456/, "stored encrypted");

      const got = await readerApi.customers.get({ id: w.inLusaka.id });
      assert.deepEqual(got.identifiers.map((i) => i.masked), ["••••10/1"]);
      assert.doesNotMatch(JSON.stringify(got), /123456/, "plain number never in get");

      await rejectsWith(readerApi.customers.identifiers.reveal({ id }), "FORBIDDEN");
      assert.equal(await tx.auditEvent.count({ where: { entityId: w.inLusaka.id, action: "customer.identifier_revealed" } }), 0);

      const revealed = await callerFor(tx, idOfficer).customers.identifiers.reveal({ id });
      assert.equal(revealed.value, "123456/10/1");
      const event = await tx.auditEvent.findFirstOrThrow({ where: { entityId: w.inLusaka.id, action: "customer.identifier_revealed" } });
      assert.equal(event.severity, "HIGH");
      assert.equal(event.actorUserId, officer.id);
      assert.doesNotMatch(JSON.stringify(event), /123456/, "audit never holds the number");
    });
  });

  it("customers.identifiers doesn't reach another branch's or another organization's identity numbers", async () => {
    await inRollback(async (tx) => {
      const w = await world(tx);
      const { session: ndolaOfficer } = await makeUser(tx, w.org.id, { branchId: w.ndola.id, permissions: ["customers.read", "customers.identifiers", "data.all_branches"] });
      const { id } = await callerFor(tx, ndolaOfficer).customers.identifiers.add({ customerId: w.inLusaka.id, type: "PASSPORT", value: "ZN123456" });

      const { session: branchOnly } = await makeUser(tx, w.org.id, { branchId: w.ndola.id, permissions: ["customers.read", "customers.identifiers"] });
      await rejectsWith(callerFor(tx, branchOnly).customers.identifiers.reveal({ id }), "NOT_FOUND");
      await rejectsWith(callerFor(tx, branchOnly).customers.identifiers.add({ customerId: w.inLusaka.id, type: "TAX_ID", value: "TPIN9999" }), "NOT_FOUND");

      const { session: foreign } = await makeUser(tx, w.otherOrg.id, { permissions: ["customers.read", "customers.identifiers", "data.all_branches"] });
      await rejectsWith(callerFor(tx, foreign).customers.identifiers.reveal({ id }), "NOT_FOUND");
      await rejectsWith(callerFor(tx, foreign).customers.identifiers.remove({ id }), "NOT_FOUND");
      assert.equal(await tx.customerIdentifier.count({ where: { id } }), 1, "still there");
      assert.equal(await tx.auditEvent.count({ where: { action: "customer.identifier_revealed", entityId: w.inLusaka.id } }), 0);
    });
  });
});

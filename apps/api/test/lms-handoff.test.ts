/**
 * Hand-off of won opportunities to the LMS: eligibility, access, idempotent delivery with retries, the
 * signed HTTP request, and status updates coming back. Rolled-back transactions; the LMS is simulated.
 * Run: npm test -w @mfcrm/api
 */
import assert from "node:assert/strict";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { Prisma } from "@prisma/client";
import { LMS_HANDOFF_MAX_ATTEMPTS, type LmsApplicationPayload } from "@mfcrm/contracts";
import { env } from "../src/config/env.js";
import { encryptIdentifier, identifierLookupHash } from "../src/modules/customers/identifiers.js";
import {
  PermanentHandoffError,
  applyApplicationUpdate,
  deliverApplication,
  httpSender,
  runHandoffBatch,
  type HandoffSender,
} from "../src/modules/lms-integration/handoff.js";
import { signLmsPayload } from "../src/modules/lms-integration/webhook.js";
import { asClient, callerFor, inRollback, makeBranch, makeOrg, makeUser, suffix, type Tx } from "./helpers.js";

const NRC = "123456/10/1";

async function world(tx: Tx, opts: { status?: "OPEN" | "WON"; category?: "LOAN" | "SAVINGS"; withCustomer?: boolean } = {}) {
  const org = await makeOrg(tx);
  const lusaka = await makeBranch(tx, org.id, "Lusaka");
  const ndola = await makeBranch(tx, org.id, "Ndola");
  const officer = await makeUser(tx, org.id, { branchId: lusaka.id, permissions: ["opportunities.read", "opportunities.manage"] });
  const s = suffix();
  const service = await tx.service.create({ data: { organizationId: org.id, category: opts.category ?? "LOAN", code: `PBL${s}`, name: "Payroll Backed Loan" } });
  const customer = await tx.customer.create({
    data: {
      organizationId: org.id,
      branchId: lusaka.id,
      createdById: officer.user.id,
      reference: `CUS-${s}`,
      customerType: "INDIVIDUAL",
      firstName: "Mwila",
      lastName: "Banda",
      normalizedName: "mwila banda",
      primaryPhone: "+260971234567",
    },
  });
  await tx.customerIdentifier.create({
    data: { organizationId: org.id, customerId: customer.id, type: "NATIONAL_ID", encryptedValue: encryptIdentifier(NRC), lookupHash: identifierLookupHash("NATIONAL_ID", NRC), issuingCountry: "ZM" },
  });
  const opportunity = await tx.opportunity.create({
    data: {
      organizationId: org.id,
      branchId: lusaka.id,
      customerId: opts.withCustomer === false ? null : customer.id,
      ownerId: officer.user.id,
      createdById: officer.user.id,
      reference: `OPP-${s}`,
      name: "Payroll loan for Mwila",
      stage: "won",
      status: opts.status ?? "WON",
      estimatedValue: new Prisma.Decimal("15000"),
      currency: "ZMW",
      serviceId: service.id,
    },
  });
  return { org, lusaka, ndola, officer, customer, opportunity };
}

/** An application row without going through submit (for delivery tests). */
const queued = (tx: Tx, w: Awaited<ReturnType<typeof world>>) =>
  tx.lmsApplication.create({
    data: { organizationId: w.org.id, opportunityId: w.opportunity.id, customerId: w.customer.id, branchId: w.lusaka.id, submittedById: w.officer.user.id, submittedAt: new Date() },
  });

describe("sending an opportunity to the LMS", () => {
  it("lists what's missing, and refuses to send until it's fixed", async () => {
    await inRollback(async (tx) => {
      const w = await world(tx, { status: "OPEN", withCustomer: false });
      const api = callerFor(tx, w.officer.session);
      const view = await api.lms.application.get({ opportunityId: w.opportunity.id });
      assert.equal(view.application, null);
      assert.deepEqual(view.blockers, ["Mark the opportunity as won first.", "Link it to a customer (convert the lead first)."]);
      await assert.rejects(api.lms.application.submit({ opportunityId: w.opportunity.id }), /Mark the opportunity as won first/);
      assert.equal(await tx.lmsApplication.count({ where: { opportunityId: w.opportunity.id } }), 0);
    });
  });

  it("won't send a savings product", async () => {
    await inRollback(async (tx) => {
      const w = await world(tx, { category: "SAVINGS" });
      await assert.rejects(callerFor(tx, w.officer.session).lms.application.submit({ opportunityId: w.opportunity.id }), /isn't a loan product/);
    });
  });

  it("sends a won loan opportunity once; the CRM keeps only a masked copy of what was sent", async () => {
    await inRollback(async (tx) => {
      assert.equal(env.LMS_HANDOFF_MODE, "sandbox", "tests expect the sandbox LMS");
      const w = await world(tx);
      const api = callerFor(tx, w.officer.session);
      const app = await api.lms.application.submit({ opportunityId: w.opportunity.id });
      assert.equal(app.delivery, "SUBMITTED");
      assert.match(app.externalApplicationId ?? "", /^SBX-/);
      assert.equal(app.lmsStatus, "received");

      const row = await tx.lmsApplication.findUniqueOrThrow({ where: { opportunityId: w.opportunity.id } });
      const stored = JSON.stringify(row.payloadRedacted);
      assert.ok(!stored.includes(NRC) && !stored.includes("123456101"), "no plaintext identity number stored");
      assert.equal((row.payloadRedacted as unknown as LmsApplicationPayload).customer.identifiers[0]!.value, `••••${NRC.slice(-4)}`);
      assert.equal(await tx.auditEvent.count({ where: { entityId: row.id, action: { in: ["lms.application.queued", "lms.application.submitted"] } } }), 2);

      await assert.rejects(api.lms.application.submit({ opportunityId: w.opportunity.id }), /already been sent/);
    });
  });

  it("needs opportunities.manage, and is invisible to other branches", async () => {
    await inRollback(async (tx) => {
      const w = await world(tx);
      const reader = await makeUser(tx, w.org.id, { branchId: w.lusaka.id, permissions: ["opportunities.read"] });
      await assert.rejects(callerFor(tx, reader.session).lms.application.submit({ opportunityId: w.opportunity.id }), /permission/);
      const other = await makeUser(tx, w.org.id, { branchId: w.ndola.id, permissions: ["opportunities.read", "opportunities.manage"] });
      await assert.rejects(callerFor(tx, other.session).lms.application.get({ opportunityId: w.opportunity.id }), /not found/i);
      await assert.rejects(callerFor(tx, other.session).lms.application.submit({ opportunityId: w.opportunity.id }), /not found/i);
      const otherOrg = await makeOrg(tx);
      const outsider = await makeUser(tx, otherOrg.id, { permissions: ["opportunities.read", "opportunities.manage", "data.all_branches"] });
      await assert.rejects(callerFor(tx, outsider.session).lms.application.submit({ opportunityId: w.opportunity.id }), /not found/i);
      assert.equal(await tx.lmsApplication.count({ where: { opportunityId: w.opportunity.id } }), 0);
    });
  });
});

describe("delivery", () => {
  it("the LMS gets the real identity number and the application id as idempotency key", async () => {
    await inRollback(async (tx) => {
      const w = await world(tx);
      const app = await queued(tx, w);
      let seen: { payload: LmsApplicationPayload; key: string } | undefined;
      const sender: HandoffSender = async (payload, key) => ((seen = { payload, key }), { externalApplicationId: "LMS-77" });
      assert.equal(await deliverApplication(asClient(tx), app.id, sender), "SUBMITTED");
      assert.equal(seen!.key, app.id);
      assert.equal(seen!.payload.customer.identifiers[0]!.value, NRC);
      assert.equal(seen!.payload.opportunity.amount, "15000.00");
      assert.equal(seen!.payload.product.code.startsWith("PBL"), true);
    });
  });

  it(`retries with growing gaps, gives up after ${LMS_HANDOFF_MAX_ATTEMPTS} attempts and tells the officer`, async () => {
    await inRollback(async (tx) => {
      const w = await world(tx);
      const app = await queued(tx, w);
      const down: HandoffSender = async () => {
        throw new Error("LMS answered 503");
      };
      const db = asClient(tx);
      assert.equal(await deliverApplication(db, app.id, down), "RETRYING");
      const first = await tx.lmsApplication.findUniqueOrThrow({ where: { id: app.id } });
      assert.equal(first.attempts, 1);
      assert.ok(first.nextAttemptAt && first.nextAttemptAt.getTime() > Date.now() + 50_000, "about a minute later");
      for (let i = 2; i < LMS_HANDOFF_MAX_ATTEMPTS; i++) assert.equal(await deliverApplication(db, app.id, down), "RETRYING");
      assert.equal(await deliverApplication(db, app.id, down), "FAILED");
      const last = await tx.lmsApplication.findUniqueOrThrow({ where: { id: app.id } });
      assert.equal(last.delivery, "FAILED");
      assert.equal(last.lastError, "LMS answered 503");
      assert.equal(await tx.notification.count({ where: { userId: w.officer.user.id, type: "lms.application_updated" } }), 1, "told once, not per attempt");
    });
  });

  it("a rejection by the LMS fails at once, and 'try again' sends it after the fix", async () => {
    await inRollback(async (tx) => {
      const w = await world(tx);
      const manager = await makeUser(tx, w.org.id, { branchId: w.lusaka.id, permissions: ["opportunities.read", "opportunities.manage"] });
      const app = await tx.lmsApplication.create({
        data: { organizationId: w.org.id, opportunityId: w.opportunity.id, customerId: w.customer.id, branchId: w.lusaka.id, submittedById: manager.user.id, submittedAt: new Date() },
      });
      const rejecting: HandoffSender = async () => {
        throw new PermanentHandoffError("LMS answered 422: employer not on MOU list");
      };
      assert.equal(await deliverApplication(asClient(tx), app.id, rejecting), "FAILED");
      // The officer owns the opportunity and didn't submit it, so they're told.
      assert.equal(await tx.notification.count({ where: { userId: w.officer.user.id, type: "lms.application_updated" } }), 1);
      assert.equal(await tx.auditEvent.count({ where: { entityId: app.id, action: "lms.application.failed", severity: "HIGH" } }), 1);

      const retried = await callerFor(tx, w.officer.session).lms.application.retry({ opportunityId: w.opportunity.id });
      assert.equal(retried.delivery, "SUBMITTED", "sandbox accepts it on retry");
      await assert.rejects(callerFor(tx, w.officer.session).lms.application.retry({ opportunityId: w.opportunity.id }), /already has this application/);
    });
  });

  it("the background sender picks up due applications and skips ones that aren't due", async () => {
    await inRollback(async (tx) => {
      const w = await world(tx);
      const due = await queued(tx, w);
      const w2 = await world(tx);
      const later = await tx.lmsApplication.create({
        data: { organizationId: w2.org.id, opportunityId: w2.opportunity.id, customerId: w2.customer.id, branchId: w2.lusaka.id, submittedById: w2.officer.user.id, delivery: "RETRYING", attempts: 1, nextAttemptAt: new Date(Date.now() + 3_600_000) },
      });
      const sent: string[] = [];
      await runHandoffBatch(asClient(tx), async (_p, key) => (sent.push(key), { externalApplicationId: `LMS-${sent.length}` }));
      assert.ok(sent.includes(due.id));
      assert.ok(!sent.includes(later.id));
      assert.equal((await tx.lmsApplication.findUniqueOrThrow({ where: { id: due.id } })).delivery, "SUBMITTED");
    });
  });
});

describe("the signed HTTP request", () => {
  it("signs the body, sends the idempotency key, and treats 4xx as permanent and 5xx as retryable", async () => {
    let lastReq: { headers: IncomingMessage["headers"]; body: string } | undefined;
    let reply: { status: number; body: string } = { status: 201, body: JSON.stringify({ applicationId: "LMS-9001", status: "received" }) };
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        lastReq = { headers: req.headers, body };
        res.writeHead(reply.status, { "Content-Type": "application/json" }).end(reply.body);
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const saved = { url: env.LMS_APPLICATION_URL, secret: env.LMS_OUTBOUND_SECRET };
    env.LMS_APPLICATION_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/applications`;
    env.LMS_OUTBOUND_SECRET = "s".repeat(40);
    try {
      const payload = { applicationId: "00000000-0000-4000-8000-000000000001" } as LmsApplicationPayload;
      const ok = await httpSender(payload, "key-1");
      assert.deepEqual(ok, { externalApplicationId: "LMS-9001", status: "received" });
      const ts = String(lastReq!.headers["x-crm-timestamp"]);
      assert.equal(lastReq!.headers["x-crm-signature"], `sha256=${signLmsPayload(env.LMS_OUTBOUND_SECRET, ts, lastReq!.body)}`);
      assert.equal(lastReq!.headers["x-idempotency-key"], "key-1");

      reply = { status: 422, body: JSON.stringify({ error: "Product code unknown" }) };
      await assert.rejects(httpSender(payload, "key-1"), (e: unknown) => e instanceof PermanentHandoffError && /422: Product code unknown/.test(e.message));
      reply = { status: 503, body: "" };
      await assert.rejects(httpSender(payload, "key-1"), (e: unknown) => !(e instanceof PermanentHandoffError) && /503/.test((e as Error).message));
      reply = { status: 200, body: "{}" };
      await assert.rejects(httpSender(payload, "key-1"), /no applicationId/);
    } finally {
      env.LMS_APPLICATION_URL = saved.url;
      env.LMS_OUTBOUND_SECRET = saved.secret;
      server.close();
    }
  });
});

describe("status updates from the LMS", () => {
  /** An LMS timestamp `minutes` after now. Delivery stamps lmsStatusAt with the current time, so updates must come later. */
  const later = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();

  it("mirrors the status, ignores out-of-order updates, links the customer and notifies on a decision", async () => {
    await inRollback(async (tx) => {
      const w = await world(tx);
      const app = await queued(tx, w);
      await deliverApplication(asClient(tx), app.id, async () => ({ externalApplicationId: "LMS-5" }));

      await applyApplicationUpdate(tx, w.org.id, {
        applicationId: app.id, externalApplicationId: "LMS-5", status: "Approved", externalCustomerId: "LMS-CUST-1", sourceUpdatedAt: later(60),
      });
      let row = await tx.lmsApplication.findUniqueOrThrow({ where: { id: app.id } });
      assert.equal(row.lmsStatus, "approved");
      const link = await tx.lmsCustomerLink.findUniqueOrThrow({ where: { customerId: w.customer.id } });
      assert.equal(link.externalCustomerId, "LMS-CUST-1");
      assert.equal(await tx.notification.count({ where: { userId: w.officer.user.id, type: "lms.application_updated" } }), 1, "told about the decision");

      const older = await applyApplicationUpdate(tx, w.org.id, { applicationId: app.id, externalApplicationId: "LMS-5", status: "under_review", sourceUpdatedAt: later(30) });
      assert.equal(older.ignored, "older than current status");
      row = await tx.lmsApplication.findUniqueOrThrow({ where: { id: app.id } });
      assert.equal(row.lmsStatus, "approved");
    });
  });

  it("never re-points an existing customer link, and refuses a mismatched LMS application id", async () => {
    await inRollback(async (tx) => {
      const w = await world(tx);
      await tx.lmsCustomerLink.create({ data: { organizationId: w.org.id, customerId: w.customer.id, externalCustomerId: "LMS-CUST-OLD" } });
      const app = await queued(tx, w);
      await deliverApplication(asClient(tx), app.id, async () => ({ externalApplicationId: "LMS-6" }));
      await applyApplicationUpdate(tx, w.org.id, { applicationId: app.id, externalApplicationId: "LMS-6", status: "disbursed", externalCustomerId: "LMS-CUST-NEW", sourceUpdatedAt: later(60) });
      assert.equal((await tx.lmsCustomerLink.findUniqueOrThrow({ where: { customerId: w.customer.id } })).externalCustomerId, "LMS-CUST-OLD");
      assert.equal(await tx.auditEvent.count({ where: { entityId: app.id, action: "lms.application.customer_mismatch", severity: "HIGH" } }), 1);
      await assert.rejects(
        applyApplicationUpdate(tx, w.org.id, { applicationId: app.id, externalApplicationId: "LMS-OTHER", status: "declined", sourceUpdatedAt: later(120) }),
        /doesn't match/,
      );
    });
  });

  it("an update for another organization's application is refused", async () => {
    await inRollback(async (tx) => {
      const w = await world(tx);
      const app = await queued(tx, w);
      const otherOrg = await makeOrg(tx);
      await assert.rejects(
        applyApplicationUpdate(tx, otherOrg.id, { applicationId: app.id, externalApplicationId: "X", status: "approved", sourceUpdatedAt: "2026-12-03T10:00:00Z" }),
        /No CRM application/,
      );
    });
  });
});

// Development-only: plays the LMS reporting progress on an application the CRM handed off.
// Usage: npx tsx --env-file=.env apps/api/scripts/send-lms-application-update.ts <crmApplicationId> <externalApplicationId> <status> [externalCustomerId] [baseUrl]
//   status: received | under_review | more_information_required | approved | declined | disbursed | withdrawn
// The CRM application id and LMS application number are shown on the opportunity's "Loan application" panel
// (in sandbox mode the LMS number starts with SBX-). Passing externalCustomerId links the customer, so a later
// `send-lms-webhook.ts <externalCustomerId>` shows loans on their page.
import { createHmac, randomUUID } from "node:crypto";

const [applicationId, externalApplicationId, status, externalCustomerId, baseUrl = "http://localhost:3000"] = process.argv.slice(2);
const secret = process.env.LMS_WEBHOOK_SECRET;
if (!applicationId || !externalApplicationId || !status || !secret) {
  console.error("Usage: npx tsx --env-file=.env apps/api/scripts/send-lms-application-update.ts <crmApplicationId> <externalApplicationId> <status> [externalCustomerId] [baseUrl]");
  console.error("LMS_WEBHOOK_SECRET must be set.");
  process.exit(1);
}

const body = JSON.stringify({
  eventId: `evt_${randomUUID()}`,
  eventType: "application.updated",
  data: {
    applicationId,
    externalApplicationId,
    status,
    ...(status === "declined" ? { statusReason: "Affordability below the product minimum (sample)" } : {}),
    ...(externalCustomerId ? { externalCustomerId } : {}),
    sourceUpdatedAt: new Date().toISOString(),
  },
});

const timestamp = String(Math.floor(Date.now() / 1000));
const signature = createHmac("sha256", secret).update(`${timestamp}.`).update(body).digest("hex");
const res = await fetch(`${baseUrl}/integrations/lms/webhook`, {
  method: "POST",
  headers: { "content-type": "application/json", "x-lms-timestamp": timestamp, "x-lms-signature": `sha256=${signature}`, "x-idempotency-key": randomUUID() },
  body,
});
console.log(res.status, await res.text());

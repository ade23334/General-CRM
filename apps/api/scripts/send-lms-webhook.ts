// Development-only: sends a signed sample `customer.loans.snapshot` event to the CRM webhook.
// Usage: npx tsx --env-file=.env apps/api/scripts/send-lms-webhook.ts <externalCustomerId> [baseUrl]
// Synthetic loan data only.
import { createHmac, randomUUID } from "node:crypto";

const [externalCustomerId, baseUrl = "http://localhost:3000"] = process.argv.slice(2);
const secret = process.env.LMS_WEBHOOK_SECRET;
if (!externalCustomerId || !secret) {
  console.error("Usage: npx tsx --env-file=.env apps/api/scripts/send-lms-webhook.ts <externalCustomerId> [baseUrl]");
  console.error("LMS_WEBHOOK_SECRET must be set.");
  process.exit(1);
}

const now = new Date();
const inDays = (days: number) => new Date(now.getTime() + days * 86_400_000).toISOString().slice(0, 10);

const body = JSON.stringify({
  eventId: `evt_${randomUUID()}`,
  eventType: "customer.loans.snapshot",
  data: {
    externalCustomerId,
    loans: [
      {
        externalLoanId: `${externalCustomerId}-L1`,
        productName: "SME working capital",
        loanStatus: "ACTIVE",
        principalAmount: "25000.00",
        outstandingBalance: "14250.50",
        currency: "ZMW",
        nextDueAt: inDays(12),
        nextDueAmount: "2375.00",
        overdueAmount: "0.00",
        sourceUpdatedAt: now.toISOString(),
      },
      {
        externalLoanId: `${externalCustomerId}-L2`,
        productName: "Asset finance",
        loanStatus: "IN_ARREARS",
        principalAmount: "12000.00",
        outstandingBalance: "6800.00",
        currency: "ZMW",
        nextDueAt: inDays(-3),
        nextDueAmount: "1100.00",
        overdueAmount: "1100.00",
        sourceUpdatedAt: now.toISOString(),
      },
    ],
  },
});

const timestamp = String(Math.floor(Date.now() / 1000));
const signature = createHmac("sha256", secret).update(`${timestamp}.`).update(body).digest("hex");

const res = await fetch(`${baseUrl}/integrations/lms/webhook`, {
  method: "POST",
  headers: {
    "content-type": "application/json",
    "x-lms-timestamp": timestamp,
    "x-lms-signature": `sha256=${signature}`,
    "x-idempotency-key": randomUUID(),
  },
  body,
});
console.log(res.status, await res.text());

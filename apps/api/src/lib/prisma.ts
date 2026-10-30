import { PrismaClient } from "@prisma/client";

// Interactive transactions default to a 5s timeout, which multi-step writes can exceed when the
// database is far from the API (e.g. local dev against a remote Neon region). Keep transactions
// short regardless; these limits are a safety margin, not a target.
export const prisma = new PrismaClient({
  transactionOptions: { maxWait: 10_000, timeout: 20_000 },
});

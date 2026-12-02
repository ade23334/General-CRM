import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";

type Db = PrismaClient | Prisma.TransactionClient;
const isClient = (db: Db): db is PrismaClient => typeof (db as PrismaClient).$transaction === "function";

/**
 * Runs fn atomically: a real transaction on the client, or a SAVEPOINT when `db` is already a transaction
 * (so the work is rolled back on its own either way). Use it instead of `prisma.$transaction` in code that
 * may be called inside another transaction, such as the tests, which run in rolled-back transactions.
 */
export async function atomically<T>(db: Db, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  if (isClient(db)) return db.$transaction(fn, { timeout: 30_000 });
  const name = `sp_${randomUUID().replace(/-/g, "")}`;
  await db.$executeRawUnsafe(`SAVEPOINT ${name}`);
  try {
    const out = await fn(db);
    await db.$executeRawUnsafe(`RELEASE SAVEPOINT ${name}`);
    return out;
  } catch (err) {
    await db.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT ${name}`);
    throw err;
  }
}

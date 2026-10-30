// Development-only seed data. Synthetic records only — never real customer data.
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("Refusing to seed production");
  // TODO: create a demo organization, branch, roles and an admin user.
}

main().finally(() => prisma.$disconnect());

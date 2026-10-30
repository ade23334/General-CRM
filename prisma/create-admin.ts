// Creates (or resets the password of) a System Admin user in the DEMO organization.
// Usage: npm run user:create-admin -- <email> <firstName> <lastName>
// A random password is generated and printed once. It is never stored in plaintext.
import { randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { hashPassword } from "../apps/api/src/modules/auth/password.ts";

const prisma = new PrismaClient();

async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("Use the admin UI to create users in production");
  const [email, firstName, lastName] = process.argv.slice(2);
  if (!email || !firstName || !lastName) {
    throw new Error("Usage: npm run user:create-admin -- <email> <firstName> <lastName>");
  }

  const org = await prisma.organization.findUniqueOrThrow({ where: { code: "DEMO" } });
  const branch = await prisma.branch.findUniqueOrThrow({
    where: { organizationId_code: { organizationId: org.id, code: "HQ" } },
  });
  const role = await prisma.role.findUniqueOrThrow({
    where: { organizationId_code: { organizationId: org.id, code: "SYSTEM_ADMIN" } },
  });

  const password = randomBytes(12).toString("base64url");
  const passwordHash = await hashPassword(password);
  const normalizedEmail = email.trim().toLowerCase();

  const user = await prisma.user.upsert({
    where: { organizationId_normalizedEmail: { organizationId: org.id, normalizedEmail } },
    update: { passwordHash, passwordChangedAt: new Date(), status: "ACTIVE" },
    create: {
      organizationId: org.id,
      branchId: branch.id,
      email: email.trim(),
      normalizedEmail,
      passwordHash,
      passwordChangedAt: new Date(),
      firstName,
      lastName,
      status: "ACTIVE",
    },
  });
  await prisma.userRole.upsert({
    where: { userId_roleId: { userId: user.id, roleId: role.id } },
    update: {},
    create: { userId: user.id, roleId: role.id },
  });

  console.log(`Admin ready: ${normalizedEmail}`);
  console.log(`Password:    ${password}`);
}

main().finally(() => prisma.$disconnect());

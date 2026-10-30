// Development-only seed data. Synthetic records only — never real customer data.
// Usage: set SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD in .env, then `npm run db:seed`.
import { PrismaClient } from "@prisma/client";
import { hashPassword } from "../apps/api/src/modules/auth/password.ts";

const prisma = new PrismaClient();

const PERMISSIONS = [
  "users.read", "users.manage", "roles.manage", "branches.manage",
  "leads.read", "leads.manage", "customers.read", "customers.manage",
  "opportunities.read", "opportunities.manage", "tasks.read", "tasks.manage",
  "communications.send", "campaigns.manage", "support.read", "support.manage",
  "documents.read", "documents.manage", "reports.read", "settings.manage", "audit.read",
];

async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("Refusing to seed production");
  const email = process.env.SEED_ADMIN_EMAIL;
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (!email || !password || password.length < 12) {
    throw new Error("Set SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD (12+ characters) in .env");
  }

  const org = await prisma.organization.upsert({
    where: { code: "DEMO" },
    update: {},
    create: { name: "Demo Microfinance", code: "DEMO" },
  });
  const branch = await prisma.branch.upsert({
    where: { organizationId_code: { organizationId: org.id, code: "HQ" } },
    update: {},
    create: { organizationId: org.id, code: "HQ", name: "Head Office" },
  });

  for (const code of PERMISSIONS) {
    await prisma.permission.upsert({ where: { code }, update: {}, create: { code } });
  }
  const role = await prisma.role.upsert({
    where: { organizationId_code: { organizationId: org.id, code: "SYSTEM_ADMIN" } },
    update: {},
    create: { organizationId: org.id, code: "SYSTEM_ADMIN", name: "System administrator", isSystem: true },
  });
  const permissions = await prisma.permission.findMany({ where: { code: { in: PERMISSIONS } } });
  await prisma.rolePermission.createMany({
    data: permissions.map((p) => ({ roleId: role.id, permissionId: p.id })),
    skipDuplicates: true,
  });

  const normalizedEmail = email.trim().toLowerCase();
  const passwordHash = await hashPassword(password);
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
      firstName: "System",
      lastName: "Admin",
      status: "ACTIVE",
    },
  });
  await prisma.userRole.upsert({
    where: { userId_roleId: { userId: user.id, roleId: role.id } },
    update: {},
    create: { userId: user.id, roleId: role.id },
  });

  console.log(`Seeded organization ${org.code}, branch ${branch.code}, admin ${normalizedEmail}`);
}

main().finally(() => prisma.$disconnect());

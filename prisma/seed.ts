// Development-only seed data. Synthetic records only — never real customer data.
// Usage: set SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD in .env, then `npm run db:seed`.
import { PrismaClient } from "@prisma/client";
import { PERMISSION_CODES as PERMISSIONS, PERMISSIONS as PERMISSION_DESCRIPTIONS } from "../packages/contracts/src/permissions.ts";
import { hashPassword } from "../apps/api/src/modules/auth/password.ts";

const LEAD_SOURCES = [
  ["WALK_IN", "Walk-in"],
  ["REFERRAL", "Customer referral"],
  ["FIELD_AGENT", "Field agent"],
  ["CAMPAIGN", "Campaign"],
  ["WEBSITE", "Website"],
];

// Example catalogue for development. Real products, limits and terms come from the institution.
const SERVICES = [
  { code: "SME_WC", name: "SME working capital loan", category: "LOAN", minAmount: "5000", maxAmount: "250000", minTermMonths: 3, maxTermMonths: 24 },
  { code: "ASSET_FIN", name: "Asset finance loan", category: "LOAN", minAmount: "10000", maxAmount: "500000", minTermMonths: 6, maxTermMonths: 36 },
  { code: "SALARY", name: "Salary-based personal loan", category: "LOAN", minAmount: "2000", maxAmount: "100000", minTermMonths: 3, maxTermMonths: 48 },
  { code: "GROUP", name: "Group lending (women's groups)", category: "LOAN", minAmount: "1000", maxAmount: "20000", minTermMonths: 3, maxTermMonths: 12 },
  { code: "AGRI", name: "Agricultural input loan", category: "LOAN", minAmount: "2000", maxAmount: "80000", minTermMonths: 4, maxTermMonths: 12 },
  { code: "SAVINGS", name: "Savings account", category: "SAVINGS" },
  { code: "FIXED_DEP", name: "Fixed deposit", category: "SAVINGS", minAmount: "1000", minTermMonths: 3, maxTermMonths: 24 },
  { code: "CREDIT_LIFE", name: "Credit life insurance", category: "INSURANCE" },
] as const;

const LOOKUPS: Record<string, string[]> = {
  LOSS_REASON: ["Chose another lender", "Interest rate too high", "No longer needs a loan", "Could not be reached", "Application not completed"],
  DISQUALIFY_REASON: ["Under minimum age", "No verifiable income", "Outside service area", "Poor credit history", "Incomplete KYC documents"],
  CONTACT_RELATIONSHIP: ["Spouse", "Next of kin", "Guarantor", "Business partner", "Employer", "Parent", "Sibling"],
  ADDRESS_TYPE: ["Home", "Business", "Postal", "Work"],
  LOAN_PURPOSE: ["Working capital", "Stock purchase", "Asset purchase", "Agricultural inputs", "School fees", "Home improvement", "Medical expenses", "Debt consolidation"],
};

const prisma = new PrismaClient();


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
    const description = PERMISSION_DESCRIPTIONS[code];
    await prisma.permission.upsert({ where: { code }, update: { description }, create: { code, description } });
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

  for (const [i, s] of SERVICES.entries()) {
    await prisma.service.upsert({
      where: { organizationId_code: { organizationId: org.id, code: s.code } },
      update: {},
      create: { organizationId: org.id, currency: "ZMW", sortOrder: i, ...s },
    });
  }
  for (const [listKey, values] of Object.entries(LOOKUPS)) {
    for (const [i, label] of values.entries()) {
      const code = label.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, "");
      await prisma.lookupValue.upsert({
        where: { organizationId_listKey_code: { organizationId: org.id, listKey, code } },
        update: {},
        create: { organizationId: org.id, listKey, code, label, sortOrder: i },
      });
    }
  }

  for (const [code, name] of LEAD_SOURCES) {
    await prisma.leadSource.upsert({
      where: { organizationId_code: { organizationId: org.id, code: code! } },
      update: {},
      create: { organizationId: org.id, code: code!, name: name! },
    });
  }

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

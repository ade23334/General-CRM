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

// MFZ services from the README, with service-specific lead fields (income/turnover is asked by the
// general needs-assessment question for every loan, so it is not repeated here) and the documents required before
// qualification. Admins refine these in Settings → Services. Amount/term limits are left unset until
// the credit team confirms them.
type SeedField = { key: string; label: string; type: string; phase: "CAPTURE" | "NEEDS_ASSESSMENT"; required: boolean; helpText?: string; options?: string[]; showWhen?: { field: string; equals: string | boolean } };
type SeedReq = { id: string; label: string; required: boolean; appliesWhen?: { field: string; equals: string | boolean } };
const employerFields: SeedField[] = [
  { key: "employer_name", label: "Employer", type: "TEXT", phase: "CAPTURE", required: true },
  { key: "employment_type", label: "Employment type", type: "SELECT", phase: "CAPTURE", required: true, options: ["Civil servant", "Permanent (private sector)", "Contract", "Other"] },
  { key: "man_number", label: "Employee / man number", type: "TEXT", phase: "CAPTURE", required: false },
];
const SERVICES: { code: string; name: string; category: "LOAN" | "SAVINGS" | "INSURANCE" | "OTHER"; description: string; formFields: SeedField[]; requirements: SeedReq[] }[] = [
  {
    code: "PAYROLL",
    name: "Payroll backed loan",
    category: "LOAN",
    description: "Loan repaid through the employer's payroll.",
    formFields: [...employerFields, { key: "employer_has_mou", label: "Employer has an MOU with MFZ", type: "YES_NO", phase: "CAPTURE", required: true }],
    requirements: [
      { id: "payslips_3_months", label: "3 latest payslips", required: true },
      { id: "bank_statements_3_months", label: "3 months' bank statements", required: true },
      { id: "nrc", label: "National Registration Card (NRC)", required: true },
      { id: "work_id", label: "Work ID (where applicable)", required: false },
      { id: "signed_pre_approval_form", label: "Signed loan pre-approval form", required: true },
    ],
  },
  {
    code: "SME",
    name: "SME financing",
    category: "LOAN",
    description: "Financing for registered small and medium enterprises.",
    formFields: [
      { key: "business_name", label: "Registered business name", type: "TEXT", phase: "CAPTURE", required: true },
      { key: "pacra_number", label: "PACRA registration number", type: "TEXT", phase: "CAPTURE", required: true },
      { key: "tpin", label: "ZRA TPIN", type: "TEXT", phase: "CAPTURE", required: false },
      { key: "mou_client", label: "MOU client", type: "YES_NO", phase: "CAPTURE", required: true, helpText: "Non-MOU clients must provide collateral." },
      { key: "years_trading", label: "Years in operation", type: "NUMBER", phase: "NEEDS_ASSESSMENT", required: true },
      { key: "collateral_description", label: "Collateral offered", type: "LONG_TEXT", phase: "NEEDS_ASSESSMENT", required: true, showWhen: { field: "mou_client", equals: false } },
    ],
    requirements: [
      { id: "pacra_certificate", label: "PACRA registration", required: true },
      { id: "zra_tax_clearance", label: "ZRA tax clearance", required: true },
      { id: "active_bank_account", label: "Active bank account", required: true },
      { id: "collateral", label: "Collateral documents", required: true, appliesWhen: { field: "mou_client", equals: false } },
    ],
  },
  {
    code: "GULANI",
    name: "Gulani loan",
    category: "LOAN",
    description: "Purchase financing for employed customers, against a supplier quotation.",
    formFields: [
      ...employerFields,
      { key: "item_to_buy", label: "Item to buy", type: "TEXT", phase: "NEEDS_ASSESSMENT", required: true },
      { key: "supplier", label: "Supplier", type: "TEXT", phase: "NEEDS_ASSESSMENT", required: true },
      { key: "quotation_amount", label: "Quotation amount", type: "MONEY", phase: "NEEDS_ASSESSMENT", required: true },
    ],
    requirements: [
      { id: "payslips_3_months", label: "3 latest payslips", required: true },
      { id: "nrc", label: "NRC", required: true },
      { id: "work_id", label: "Work ID (where applicable)", required: false },
      { id: "bank_statements_3_months", label: "3 latest bank statements", required: true },
      { id: "employer_letter", label: "Letter from employer", required: true },
      { id: "valid_quotation", label: "Valid quotation", required: true },
    ],
  },
  {
    code: "TERM_DEPOSIT",
    name: "Term deposit",
    category: "SAVINGS",
    description: "Fixed-term deposit for individuals and corporates.",
    formFields: [
      { key: "depositor_type", label: "Depositor type", type: "SELECT", phase: "CAPTURE", required: true, options: ["Individual", "Corporate"] },
      { key: "tenure_months", label: "Tenure (months)", type: "NUMBER", phase: "NEEDS_ASSESSMENT", required: true },
    ],
    requirements: [
      { id: "kyc_form_completed", label: "Completed KYC form (individual or corporate)", required: true },
      { id: "kyc_form_uploaded", label: "KYC form uploaded", required: true },
    ],
  },
  {
    code: "SALARY_ADVANCE",
    name: "Salary advance",
    category: "LOAN",
    description: "Short-term advance against the next salary.",
    formFields: employerFields,
    requirements: [
      { id: "payslips_3_months", label: "3 latest payslips", required: true },
      { id: "employer_letter", label: "Letter from employer", required: true },
      { id: "bank_statements_3_months", label: "3 latest bank statements", required: true },
    ],
  },
  {
    code: "ZIPAKE",
    name: "Zipake",
    category: "SAVINGS",
    description: "Savings through Airtel Money.",
    formFields: [{ key: "airtel_money_number", label: "Airtel Money number", type: "PHONE", phase: "CAPTURE", required: true }],
    requirements: [
      { id: "active_airtel_money", label: "Active Airtel Money account", required: true },
      { id: "nrc", label: "Valid NRC", required: true },
      { id: "minimum_deposit", label: "Minimum deposit amount paid", required: true },
    ],
  },
  {
    code: "VEHICLE",
    name: "Vehicle asset financing",
    category: "LOAN",
    description: "Financing for vehicles for employed applicants and SMEs.",
    formFields: [
      { key: "applicant_type", label: "Applicant type", type: "SELECT", phase: "CAPTURE", required: true, options: ["Employed", "SME"] },
      { key: "employer_name", label: "Employer", type: "TEXT", phase: "CAPTURE", required: true, showWhen: { field: "applicant_type", equals: "Employed" } },
      { key: "business_name", label: "Registered business name", type: "TEXT", phase: "CAPTURE", required: true, showWhen: { field: "applicant_type", equals: "SME" } },
      { key: "vehicle_make_model", label: "Vehicle make and model", type: "TEXT", phase: "NEEDS_ASSESSMENT", required: true },
      { key: "vehicle_year", label: "Year of manufacture", type: "NUMBER", phase: "NEEDS_ASSESSMENT", required: false },
      { key: "vehicle_condition", label: "New or used", type: "SELECT", phase: "NEEDS_ASSESSMENT", required: true, options: ["New", "Used"] },
      { key: "dealer", label: "Dealer or seller", type: "TEXT", phase: "NEEDS_ASSESSMENT", required: false },
      { key: "vehicle_price", label: "Vehicle price", type: "MONEY", phase: "NEEDS_ASSESSMENT", required: true },
      { key: "customer_contribution", label: "Customer contribution", type: "MONEY", phase: "NEEDS_ASSESSMENT", required: true },
    ],
    requirements: [
      { id: "national_id", label: "Valid national ID", required: true },
      { id: "proof_of_income", label: "Proof of income", required: true, appliesWhen: { field: "applicant_type", equals: "Employed" } },
      { id: "business_registration", label: "Business registration documents", required: true, appliesWhen: { field: "applicant_type", equals: "SME" } },
      { id: "bank_statements", label: "Recent bank statements or financial records", required: true },
      { id: "vehicle_documents", label: "Vehicle documents (ownership and valuation where applicable)", required: true },
      { id: "minimum_contribution", label: "Customer's minimum contribution confirmed", required: true },
      { id: "additional_security", label: "Additional security or documents requested by credit", required: false },
    ],
  },
];
// Example services from earlier development seeds; deactivated so officers only see real MFZ services.
const RETIRED_SERVICE_CODES = ["SME_WC", "ASSET_FIN", "SALARY", "GROUP", "AGRI", "SAVINGS", "FIXED_DEP", "CREDIT_LIFE"];

const LOOKUPS: Record<string, string[]> = {
  LOSS_REASON: ["Chose another lender", "Interest rate too high", "No longer needs a loan", "Could not be reached", "Application not completed"],
  DISQUALIFY_REASON: ["Under minimum age", "No verifiable income", "Outside service area", "Poor credit history", "Incomplete KYC documents"],
  CONTACT_RELATIONSHIP: ["Spouse", "Next of kin", "Guarantor", "Business partner", "Employer", "Parent", "Sibling"],
  ADDRESS_TYPE: ["Home", "Business", "Postal", "Work"],
  LOAN_PURPOSE: ["Working capital", "Stock purchase", "Asset purchase", "Agricultural inputs", "School fees", "Home improvement", "Medical expenses", "Debt consolidation"],
};

// Default roles (EmployeeType model) and their starting permissions. Admins adjust these in Users & roles → Permissions.
const EMPLOYEE_TYPES: { code: string; name: string; description: string; permissions: readonly string[] | "ALL" }[] = [
  { code: "HQ_ADMIN", name: "Head office administrator", description: "Runs the CRM: users, settings and integrations.", permissions: "ALL" },
  {
    code: "BRANCH_MANAGER",
    name: "Branch manager",
    description: "Oversees a branch's officers, pipeline and service.",
    permissions: ["users.read", "leads.read", "leads.manage", "customers.read", "customers.manage", "customers.identifiers", "opportunities.read", "opportunities.manage", "tasks.read", "tasks.manage", "communications.read", "communications.send", "communications.bulk", "communications.approve", "campaigns.read", "campaigns.manage", "campaigns.approve", "support.read", "support.manage", "documents.read", "documents.manage", "reports.read", "audit.read"],
  },
  {
    code: "LOAN_OFFICER",
    name: "Loan officer",
    description: "Finds and qualifies prospects and manages their customers.",
    permissions: ["leads.read", "leads.manage", "customers.read", "customers.manage", "opportunities.read", "opportunities.manage", "tasks.read", "tasks.manage", "communications.read", "communications.send", "campaigns.read", "documents.read", "documents.manage"],
  },
  {
    code: "CREDIT_ANALYST",
    name: "Credit analyst",
    description: "Reviews qualified prospects and their documents.",
    permissions: ["leads.read", "customers.read", "customers.identifiers", "opportunities.read", "campaigns.read", "documents.read", "reports.read"],
  },
  {
    code: "CUSTOMER_SERVICE",
    name: "Customer service officer",
    description: "Handles customer queries and complaints.",
    permissions: ["leads.read", "customers.read", "support.read", "support.manage", "communications.read", "communications.send", "tasks.read", "tasks.manage"],
  },
];

// MFZ branch network (public branch list).
const MFZ_BRANCHES = [
  { code: "ARCADES", name: "Arcades", address: "Arcades Mall Unit No 31A, along Great East Road, Lusaka", phone: "0967389032" },
  { code: "WOODGATE", name: "Woodgate", address: "Woodgate House, Lusaka", phone: "0970404268" },
  { code: "CENTRAL_PARK", name: "Central Park", address: "Central Park, Cairo Road Northend, Lusaka", phone: "0760783878" },
  { code: "CHIPATA", name: "Chipata", address: "Parenyatwa Road, Chipata", phone: "0978753731" },
  { code: "NDOLA", name: "Ndola", address: "Rekays Mall Shop No. 1, Building 3, Ndola", phone: "0972340091" },
  { code: "SOLWEZI", name: "Solwezi", address: "Plot 349 Independence Avenue, Solwezi", phone: "0963503232" },
  { code: "CHOMA", name: "Choma", address: "Kings Centre Mall, Town Centre, Room 2, Choma", phone: "0771275745" },
  { code: "KASAMA", name: "Kasama", address: "Plot 4594 Chester Building, off Lwingu Road, Kasama", phone: "0958235550" },
  { code: "KABWE", name: "Kabwe", address: "58B Independence Avenue, Town Centre, Kabwe", phone: "0965141613" },
  { code: "KITWE", name: "Kitwe", address: "Suite 13, Plot No 316, Lyness House, along Freedom Avenue, Kitwe", phone: "0767395048" },
  { code: "MONGU", name: "Mongu", address: "Nasser Complex Shop No. M6 & M7, Lusaka Road, Mongu", phone: "0761381438" },
  { code: "MANSA", name: "Mansa", address: "Society House, Mansa", phone: "0960183185" },
  { code: "CHINGOLA", name: "Chingola", address: "Stezim Building Room No. 4, corner of Kabundi and Kitwe Road, Chingola", phone: "0775769465" },
  { code: "CHINSALI", name: "Chinsali", address: "Shop No. 1, Chief Chewe Building, Lubwa, Chinsali", phone: "0972379412" },
];

// Default SMS templates (each fits one or two GSM-7 SMS parts with typical values).
const SMS_TEMPLATES: { code: string; name: string; category: "TRANSACTIONAL" | "REMINDER" | "MARKETING"; body: string }[] = [
  {
    code: "APPLICATION_RECEIVED",
    name: "Application received",
    category: "TRANSACTIONAL",
    body: "Dear {{first_name}}, MFZ has received your application ({{reference}}). Your officer {{officer}} will contact you shortly. Queries: {{branch_phone}}",
  },
  {
    code: "DOCUMENTS_NEEDED",
    name: "Documents needed",
    category: "TRANSACTIONAL",
    body: "Dear {{first_name}}, to continue your MFZ application please bring your NRC, 3 latest payslips and bank statements to our {{branch}} branch. Call {{branch_phone}}",
  },
  {
    code: "BRANCH_VISIT_CONFIRMATION",
    name: "Branch visit confirmation",
    category: "TRANSACTIONAL",
    body: "Dear {{first_name}}, thank you for booking a visit to MFZ {{branch}} branch. Ask for {{officer}}. Call {{branch_phone}} to reschedule.",
  },
  {
    code: "PAYMENT_REMINDER",
    name: "Payment reminder",
    category: "REMINDER",
    body: "Dear {{first_name}}, a friendly reminder that your MFZ loan repayment is due soon. Pay on time to keep a good record. Queries: {{branch_phone}}",
  },
  {
    code: "MARKETING_NEW_PRODUCT",
    name: "New product announcement",
    category: "MARKETING",
    body: "Hi {{first_name}}, MFZ now offers Vehicle Asset Financing for employees and SMEs. Visit our {{branch}} branch or call {{branch_phone}}. Reply STOP to opt out",
  },
];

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
  for (const b of MFZ_BRANCHES) {
    // Created once only: later edits made in the Branches screen are kept.
    await prisma.branch.upsert({
      where: { organizationId_code: { organizationId: org.id, code: b.code } },
      update: {},
      create: { organizationId: org.id, timezone: "Africa/Lusaka", ...b },
    });
  }

  const existingCodes = new Set((await prisma.permission.findMany({ select: { code: true } })).map((p) => p.code));
  for (const code of PERMISSIONS) {
    const description = PERMISSION_DESCRIPTIONS[code];
    await prisma.permission.upsert({ where: { code }, update: { description }, create: { code, description } });
  }
  const newCodes = PERMISSIONS.filter((c) => !existingCodes.has(c));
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

  const allPermissions = await prisma.permission.findMany();
  for (const [i, t] of EMPLOYEE_TYPES.entries()) {
    const existing = await prisma.employeeType.findUnique({ where: { organizationId_code: { organizationId: org.id, code: t.code } } });
    if (existing) continue; // never re-add permissions an admin has removed
    const codes = t.permissions === "ALL" ? allPermissions.map((p) => p.code) : t.permissions;
    await prisma.employeeType.create({
      data: {
        organizationId: org.id,
        code: t.code,
        name: t.name,
        description: t.description,
        sortOrder: i,
        permissions: { create: allPermissions.filter((p) => codes.includes(p.code)).map((p) => ({ permissionId: p.id })) },
      },
    });
  }
  // Permissions added since a role was created reach it here (only new codes, so admins' removals stick).
  if (newCodes.length > 0 && existingCodes.size > 0) {
    for (const t of EMPLOYEE_TYPES) {
      const type = await prisma.employeeType.findUnique({ where: { organizationId_code: { organizationId: org.id, code: t.code } } });
      if (!type) continue;
      const grant = allPermissions.filter((p) => newCodes.includes(p.code as (typeof PERMISSIONS)[number]) && (t.permissions === "ALL" || t.permissions.includes(p.code)));
      await prisma.employeeTypePermission.createMany({ data: grant.map((p) => ({ employeeTypeId: type.id, permissionId: p.id })), skipDuplicates: true });
    }
  }
  const hqAdmin = await prisma.employeeType.findUniqueOrThrow({ where: { organizationId_code: { organizationId: org.id, code: "HQ_ADMIN" } } });
  const loanOfficer = await prisma.employeeType.findUniqueOrThrow({ where: { organizationId_code: { organizationId: org.id, code: "LOAN_OFFICER" } } });
  // Give existing users a role: system admins become head office administrators, everyone else loan officers.
  await prisma.user.updateMany({
    where: { organizationId: org.id, employeeTypeId: null, roles: { some: { role: { code: "SYSTEM_ADMIN" } } } },
    data: { employeeTypeId: hqAdmin.id },
  });
  await prisma.user.updateMany({ where: { organizationId: org.id, employeeTypeId: null }, data: { employeeTypeId: loanOfficer.id } });

  for (const [i, s] of SERVICES.entries()) {
    // Created once only: never overwrite fields or requirements an admin has edited.
    await prisma.service.upsert({
      where: { organizationId_code: { organizationId: org.id, code: s.code } },
      update: {},
      create: { organizationId: org.id, currency: "ZMW", sortOrder: i, ...s },
    });
  }
  await prisma.service.updateMany({ where: { organizationId: org.id, code: { in: RETIRED_SERVICE_CODES } }, data: { isActive: false } });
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
      employeeTypeId: hqAdmin.id,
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

  for (const t of SMS_TEMPLATES) {
    // Created once only: admins' later edits in Omnichannel → Templates are kept.
    await prisma.messageTemplate.upsert({
      where: { organizationId_code: { organizationId: org.id, code: t.code } },
      update: {},
      create: { organizationId: org.id, createdById: user.id, channel: "SMS", ...t },
    });
  }

  console.log(`Seeded organization ${org.code}, branch ${branch.code}, admin ${normalizedEmail}`);
}

main().finally(() => prisma.$disconnect());

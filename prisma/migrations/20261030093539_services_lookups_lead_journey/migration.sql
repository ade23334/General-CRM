-- CreateEnum
CREATE TYPE "crm"."ServiceCategory" AS ENUM ('LOAN', 'SAVINGS', 'INSURANCE', 'OTHER');

-- CreateEnum
CREATE TYPE "crm"."LeadJourneyPhase" AS ENUM ('CAPTURE', 'FIRST_CONTACT', 'NEEDS_ASSESSMENT', 'QUALIFICATION', 'CONVERSION');

-- AlterTable
ALTER TABLE "crm"."Lead" ADD COLUMN     "existingLoansNotes" TEXT,
ADD COLUMN     "firstContactAt" TIMESTAMPTZ(6),
ADD COLUMN     "firstContactChannel" "crm"."ActivityType",
ADD COLUMN     "firstContactOutcome" TEXT,
ADD COLUMN     "hasExistingLoans" BOOLEAN,
ADD COLUMN     "journeyChecklist" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "journeyPhase" "crm"."LeadJourneyPhase" NOT NULL DEFAULT 'CAPTURE',
ADD COLUMN     "loanPurposeId" UUID,
ADD COLUMN     "monthlyIncome" DECIMAL(19,4),
ADD COLUMN     "requestedTermMonths" INTEGER,
ADD COLUMN     "serviceId" UUID;

-- AlterTable
ALTER TABLE "crm"."Opportunity" ADD COLUMN     "serviceId" UUID;

-- CreateTable
CREATE TABLE "crm"."Service" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "category" "crm"."ServiceCategory" NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "currency" CHAR(3),
    "minAmount" DECIMAL(19,4),
    "maxAmount" DECIMAL(19,4),
    "minTermMonths" INTEGER,
    "maxTermMonths" INTEGER,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "Service_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "core"."LookupValue" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "listKey" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "LookupValue_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Service_organizationId_isActive_category_idx" ON "crm"."Service"("organizationId", "isActive", "category");

-- CreateIndex
CREATE UNIQUE INDEX "Service_organizationId_id_key" ON "crm"."Service"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Service_organizationId_code_key" ON "crm"."Service"("organizationId", "code");

-- CreateIndex
CREATE INDEX "LookupValue_organizationId_listKey_isActive_sortOrder_idx" ON "core"."LookupValue"("organizationId", "listKey", "isActive", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "LookupValue_organizationId_listKey_code_key" ON "core"."LookupValue"("organizationId", "listKey", "code");

-- CreateIndex
CREATE INDEX "Lead_organizationId_journeyPhase_idx" ON "crm"."Lead"("organizationId", "journeyPhase");

-- AddForeignKey
ALTER TABLE "crm"."Lead" ADD CONSTRAINT "Lead_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "crm"."Service"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."Lead" ADD CONSTRAINT "Lead_loanPurposeId_fkey" FOREIGN KEY ("loanPurposeId") REFERENCES "core"."LookupValue"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."Opportunity" ADD CONSTRAINT "Opportunity_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "crm"."Service"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."Service" ADD CONSTRAINT "Service_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "core"."Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."LookupValue" ADD CONSTRAINT "LookupValue_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "core"."Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Backfill: place existing leads in the journey phase that matches their current status.
UPDATE "crm"."Lead" SET "journeyPhase" = CASE "status"
    WHEN 'CONTACTED' THEN 'NEEDS_ASSESSMENT'::"crm"."LeadJourneyPhase"
    WHEN 'INTERESTED' THEN 'NEEDS_ASSESSMENT'::"crm"."LeadJourneyPhase"
    WHEN 'QUALIFICATION' THEN 'QUALIFICATION'::"crm"."LeadJourneyPhase"
    WHEN 'QUALIFIED' THEN 'CONVERSION'::"crm"."LeadJourneyPhase"
    WHEN 'CONVERTED' THEN 'CONVERSION'::"crm"."LeadJourneyPhase"
    ELSE 'CAPTURE'::"crm"."LeadJourneyPhase"
  END;

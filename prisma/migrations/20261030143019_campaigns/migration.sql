-- CreateEnum
CREATE TYPE "crm"."CampaignObjective" AS ENUM ('LEAD_GENERATION', 'CROSS_SELL', 'REACTIVATION', 'AWARENESS', 'PAYMENT_REMINDER');

-- AlterTable
ALTER TABLE "crm"."Broadcast" ADD COLUMN     "campaignId" UUID;

-- AlterTable
ALTER TABLE "crm"."Campaign" ADD COLUMN     "actualSpend" DECIMAL(19,4),
ADD COLUMN     "attributionDays" INTEGER NOT NULL DEFAULT 30,
ADD COLUMN     "audience" JSONB,
ADD COLUMN     "completedAt" TIMESTAMPTZ(6),
ADD COLUMN     "medium" TEXT,
ADD COLUMN     "messageBody" TEXT,
ADD COLUMN     "objective" "crm"."CampaignObjective" NOT NULL DEFAULT 'LEAD_GENERATION',
ADD COLUMN     "ownerId" UUID,
ADD COLUMN     "reference" TEXT,
ADD COLUMN     "rejectedReason" TEXT,
ADD COLUMN     "serviceId" UUID,
ADD COLUMN     "submittedAt" TIMESTAMPTZ(6),
ADD COLUMN     "targetConversions" INTEGER,
ADD COLUMN     "targetLeads" INTEGER,
ADD COLUMN     "templateId" UUID;

-- AlterTable
ALTER TABLE "crm"."Lead" ADD COLUMN     "campaignId" UUID;

-- AlterTable
ALTER TABLE "crm"."Opportunity" ADD COLUMN     "campaignId" UUID;

-- CreateIndex
CREATE INDEX "Broadcast_campaignId_idx" ON "crm"."Broadcast"("campaignId");

-- CreateIndex
CREATE UNIQUE INDEX "Campaign_organizationId_reference_key" ON "crm"."Campaign"("organizationId", "reference");

-- CreateIndex
CREATE INDEX "Lead_organizationId_campaignId_idx" ON "crm"."Lead"("organizationId", "campaignId");

-- CreateIndex
CREATE INDEX "Opportunity_organizationId_campaignId_idx" ON "crm"."Opportunity"("organizationId", "campaignId");

-- AddForeignKey
ALTER TABLE "crm"."Lead" ADD CONSTRAINT "Lead_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "crm"."Campaign"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."Opportunity" ADD CONSTRAINT "Opportunity_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "crm"."Campaign"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."Campaign" ADD CONSTRAINT "Campaign_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "core"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."Campaign" ADD CONSTRAINT "Campaign_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "core"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."Campaign" ADD CONSTRAINT "Campaign_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "crm"."Service"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."Campaign" ADD CONSTRAINT "Campaign_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "crm"."MessageTemplate"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."Broadcast" ADD CONSTRAINT "Broadcast_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "crm"."Campaign"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


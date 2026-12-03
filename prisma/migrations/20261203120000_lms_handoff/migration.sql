-- CreateEnum
CREATE TYPE "crm"."LmsApplicationDelivery" AS ENUM ('QUEUED', 'SENDING', 'SUBMITTED', 'RETRYING', 'FAILED');

-- CreateTable
CREATE TABLE "crm"."LmsApplication" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "opportunityId" UUID NOT NULL,
    "customerId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "submittedById" UUID NOT NULL,
    "delivery" "crm"."LmsApplicationDelivery" NOT NULL DEFAULT 'QUEUED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMPTZ(6),
    "lastError" TEXT,
    "payloadRedacted" JSONB,
    "externalApplicationId" TEXT,
    "lmsStatus" TEXT,
    "lmsStatusReason" TEXT,
    "lmsStatusAt" TIMESTAMPTZ(6),
    "submittedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "LmsApplication_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LmsApplication_opportunityId_key" ON "crm"."LmsApplication"("opportunityId");

-- CreateIndex
CREATE INDEX "LmsApplication_delivery_nextAttemptAt_idx" ON "crm"."LmsApplication"("delivery", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "LmsApplication_organizationId_branchId_delivery_idx" ON "crm"."LmsApplication"("organizationId", "branchId", "delivery");

-- CreateIndex
CREATE UNIQUE INDEX "LmsApplication_organizationId_externalApplicationId_key" ON "crm"."LmsApplication"("organizationId", "externalApplicationId");

-- AddForeignKey
ALTER TABLE "crm"."LmsApplication" ADD CONSTRAINT "LmsApplication_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "core"."Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."LmsApplication" ADD CONSTRAINT "LmsApplication_opportunityId_fkey" FOREIGN KEY ("opportunityId") REFERENCES "crm"."Opportunity"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."LmsApplication" ADD CONSTRAINT "LmsApplication_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "crm"."Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."LmsApplication" ADD CONSTRAINT "LmsApplication_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "core"."Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."LmsApplication" ADD CONSTRAINT "LmsApplication_submittedById_fkey" FOREIGN KEY ("submittedById") REFERENCES "core"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


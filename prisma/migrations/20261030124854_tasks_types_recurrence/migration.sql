-- CreateEnum
CREATE TYPE "crm"."TaskRecurrence" AS ENUM ('NONE', 'DAILY', 'WEEKLY', 'MONTHLY');

-- AlterTable
ALTER TABLE "crm"."Activity" ADD COLUMN     "taskId" UUID;

-- AlterTable
ALTER TABLE "crm"."Task" ADD COLUMN     "recurrence" "crm"."TaskRecurrence" NOT NULL DEFAULT 'NONE',
ADD COLUMN     "type" "crm"."ActivityType" NOT NULL DEFAULT 'OTHER';

-- CreateIndex
CREATE INDEX "Activity_organizationId_opportunityId_occurredAt_idx" ON "crm"."Activity"("organizationId", "opportunityId", "occurredAt");

-- CreateIndex
CREATE INDEX "Activity_organizationId_createdById_occurredAt_idx" ON "crm"."Activity"("organizationId", "createdById", "occurredAt");

-- AddForeignKey
ALTER TABLE "crm"."Activity" ADD CONSTRAINT "Activity_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "crm"."Task"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

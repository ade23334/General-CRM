-- CreateEnum
CREATE TYPE "crm"."WorkflowStepStatus" AS ENUM ('PENDING', 'SUCCEEDED', 'FAILED', 'SKIPPED');

-- CreateEnum
CREATE TYPE "crm"."BusinessEventStatus" AS ENUM ('PENDING', 'PROCESSED', 'FAILED');

-- AlterEnum
ALTER TYPE "crm"."WorkflowStatus" ADD VALUE 'PENDING_APPROVAL';

-- AlterEnum
ALTER TYPE "crm"."WorkflowRunStatus" ADD VALUE 'SKIPPED';

-- DropIndex
DROP INDEX "crm"."WorkflowDefinition_organizationId_name_version_key";

-- AlterTable
ALTER TABLE "crm"."WorkflowDefinition" ADD COLUMN     "activatedAt" TIMESTAMPTZ(6),
ADD COLUMN     "approvedAt" TIMESTAMPTZ(6),
ADD COLUMN     "approvedById" UUID,
ADD COLUMN     "archivedAt" TIMESTAMPTZ(6),
ADD COLUMN     "editorIds" UUID[] DEFAULT ARRAY[]::UUID[],
ADD COLUMN     "familyId" UUID,
ADD COLUMN     "pausedAt" TIMESTAMPTZ(6),
ADD COLUMN     "rejectedAt" TIMESTAMPTZ(6),
ADD COLUMN     "rejectedById" UUID,
ADD COLUMN     "rejectionReason" TEXT,
ADD COLUMN     "submittedAt" TIMESTAMPTZ(6),
ADD COLUMN     "submittedById" UUID,
ADD COLUMN     "updatedById" UUID;

-- AlterTable
ALTER TABLE "crm"."WorkflowExecution" ADD COLUMN     "attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "eventId" UUID,
ADD COLUMN     "manualRetries" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "nextAttemptAt" TIMESTAMPTZ(6),
ADD COLUMN     "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateTable
CREATE TABLE "crm"."WorkflowStep" (
    "id" UUID NOT NULL,
    "executionId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "type" TEXT NOT NULL,
    "status" "crm"."WorkflowStepStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "output" JSONB,
    "startedAt" TIMESTAMPTZ(6),
    "finishedAt" TIMESTAMPTZ(6),
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "WorkflowStep_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm"."WorkflowStepAttempt" (
    "id" UUID NOT NULL,
    "stepId" UUID NOT NULL,
    "attemptNumber" INTEGER NOT NULL,
    "outcome" TEXT NOT NULL,
    "error" TEXT,
    "startedAt" TIMESTAMPTZ(6) NOT NULL,
    "finishedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkflowStepAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm"."BusinessEvent" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "actorUserId" UUID,
    "payload" JSONB NOT NULL,
    "status" "crm"."BusinessEventStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMPTZ(6) DEFAULT CURRENT_TIMESTAMP,
    "error" TEXT,
    "processedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BusinessEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "WorkflowStep_executionId_position_key" ON "crm"."WorkflowStep"("executionId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "WorkflowStepAttempt_stepId_attemptNumber_key" ON "crm"."WorkflowStepAttempt"("stepId", "attemptNumber");

-- CreateIndex
CREATE INDEX "BusinessEvent_status_nextAttemptAt_idx" ON "crm"."BusinessEvent"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "BusinessEvent_organizationId_entityType_entityId_idx" ON "crm"."BusinessEvent"("organizationId", "entityType", "entityId");

-- CreateIndex
CREATE UNIQUE INDEX "BusinessEvent_organizationId_dedupeKey_key" ON "crm"."BusinessEvent"("organizationId", "dedupeKey");

-- CreateIndex
CREATE INDEX "WorkflowDefinition_organizationId_familyId_idx" ON "crm"."WorkflowDefinition"("organizationId", "familyId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkflowDefinition_familyId_version_key" ON "crm"."WorkflowDefinition"("familyId", "version");

-- CreateIndex
CREATE INDEX "WorkflowExecution_status_nextAttemptAt_idx" ON "crm"."WorkflowExecution"("status", "nextAttemptAt");

-- CreateIndex
CREATE UNIQUE INDEX "WorkflowExecution_workflowId_eventId_key" ON "crm"."WorkflowExecution"("workflowId", "eventId");

-- AddForeignKey
ALTER TABLE "crm"."WorkflowExecution" ADD CONSTRAINT "WorkflowExecution_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "crm"."BusinessEvent"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."WorkflowStep" ADD CONSTRAINT "WorkflowStep_executionId_fkey" FOREIGN KEY ("executionId") REFERENCES "crm"."WorkflowExecution"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."WorkflowStepAttempt" ADD CONSTRAINT "WorkflowStepAttempt_stepId_fkey" FOREIGN KEY ("stepId") REFERENCES "crm"."WorkflowStep"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."BusinessEvent" ADD CONSTRAINT "BusinessEvent_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "core"."Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


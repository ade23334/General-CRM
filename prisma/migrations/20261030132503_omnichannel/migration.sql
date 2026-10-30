-- CreateEnum
CREATE TYPE "crm"."ConversationStatus" AS ENUM ('OPEN', 'CLOSED');

-- CreateEnum
CREATE TYPE "crm"."TemplateCategory" AS ENUM ('TRANSACTIONAL', 'REMINDER', 'MARKETING');

-- CreateEnum
CREATE TYPE "crm"."ConsentStatus" AS ENUM ('OPTED_IN', 'OPTED_OUT');

-- CreateEnum
CREATE TYPE "crm"."BroadcastStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'SCHEDULED', 'SENDING', 'COMPLETED', 'CANCELLED', 'FAILED');

-- AlterEnum
ALTER TYPE "crm"."MessageStatus" ADD VALUE 'CANCELLED';

-- AlterTable
ALTER TABLE "crm"."CommunicationMessage" ADD COLUMN     "attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "broadcastId" UUID,
ADD COLUMN     "conversationId" UUID,
ADD COLUMN     "errorMessage" TEXT,
ADD COLUMN     "metadata" JSONB,
ADD COLUMN     "nextAttemptAt" TIMESTAMPTZ(6),
ADD COLUMN     "readAt" TIMESTAMPTZ(6),
ADD COLUMN     "segments" INTEGER,
ADD COLUMN     "templateId" UUID;

-- CreateTable
CREATE TABLE "crm"."Conversation" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "branchId" UUID,
    "channel" "crm"."CommunicationChannel" NOT NULL,
    "address" TEXT NOT NULL,
    "displayName" TEXT,
    "customerId" UUID,
    "leadId" UUID,
    "assignedToId" UUID,
    "status" "crm"."ConversationStatus" NOT NULL DEFAULT 'OPEN',
    "lastMessageAt" TIMESTAMPTZ(6),
    "lastMessagePreview" TEXT,
    "lastInboundAt" TIMESTAMPTZ(6),
    "unreadCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "Conversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm"."MessageTemplate" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "channel" "crm"."CommunicationChannel" NOT NULL,
    "category" "crm"."TemplateCategory" NOT NULL DEFAULT 'TRANSACTIONAL',
    "body" TEXT NOT NULL,
    "whatsappTemplateName" TEXT,
    "whatsappLanguage" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "MessageTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm"."ChannelConsent" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "channel" "crm"."CommunicationChannel" NOT NULL,
    "address" TEXT NOT NULL,
    "status" "crm"."ConsentStatus" NOT NULL,
    "reason" TEXT,
    "source" TEXT NOT NULL,
    "changedById" UUID,
    "changedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChannelConsent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm"."Broadcast" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "branchId" UUID,
    "reference" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "channel" "crm"."CommunicationChannel" NOT NULL,
    "templateId" UUID,
    "body" TEXT NOT NULL,
    "audience" JSONB NOT NULL,
    "status" "crm"."BroadcastStatus" NOT NULL DEFAULT 'DRAFT',
    "scheduledAt" TIMESTAMPTZ(6),
    "approvalRequired" BOOLEAN NOT NULL DEFAULT false,
    "approvedById" UUID,
    "approvedAt" TIMESTAMPTZ(6),
    "rejectedReason" TEXT,
    "startedAt" TIMESTAMPTZ(6),
    "completedAt" TIMESTAMPTZ(6),
    "cancelledAt" TIMESTAMPTZ(6),
    "totalRecipients" INTEGER NOT NULL DEFAULT 0,
    "sentCount" INTEGER NOT NULL DEFAULT 0,
    "deliveredCount" INTEGER NOT NULL DEFAULT 0,
    "failedCount" INTEGER NOT NULL DEFAULT 0,
    "skippedCount" INTEGER NOT NULL DEFAULT 0,
    "estimatedSegments" INTEGER NOT NULL DEFAULT 0,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "Broadcast_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Conversation_organizationId_status_lastMessageAt_idx" ON "crm"."Conversation"("organizationId", "status", "lastMessageAt");

-- CreateIndex
CREATE INDEX "Conversation_organizationId_assignedToId_status_idx" ON "crm"."Conversation"("organizationId", "assignedToId", "status");

-- CreateIndex
CREATE INDEX "Conversation_organizationId_customerId_idx" ON "crm"."Conversation"("organizationId", "customerId");

-- CreateIndex
CREATE INDEX "Conversation_organizationId_leadId_idx" ON "crm"."Conversation"("organizationId", "leadId");

-- CreateIndex
CREATE UNIQUE INDEX "Conversation_organizationId_channel_address_key" ON "crm"."Conversation"("organizationId", "channel", "address");

-- CreateIndex
CREATE INDEX "MessageTemplate_organizationId_channel_isActive_idx" ON "crm"."MessageTemplate"("organizationId", "channel", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "MessageTemplate_organizationId_code_key" ON "crm"."MessageTemplate"("organizationId", "code");

-- CreateIndex
CREATE INDEX "ChannelConsent_organizationId_status_idx" ON "crm"."ChannelConsent"("organizationId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ChannelConsent_organizationId_channel_address_key" ON "crm"."ChannelConsent"("organizationId", "channel", "address");

-- CreateIndex
CREATE INDEX "Broadcast_organizationId_status_scheduledAt_idx" ON "crm"."Broadcast"("organizationId", "status", "scheduledAt");

-- CreateIndex
CREATE UNIQUE INDEX "Broadcast_organizationId_reference_key" ON "crm"."Broadcast"("organizationId", "reference");

-- CreateIndex
CREATE INDEX "CommunicationMessage_status_nextAttemptAt_idx" ON "crm"."CommunicationMessage"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "CommunicationMessage_conversationId_createdAt_idx" ON "crm"."CommunicationMessage"("conversationId", "createdAt");

-- CreateIndex
CREATE INDEX "CommunicationMessage_broadcastId_status_idx" ON "crm"."CommunicationMessage"("broadcastId", "status");

-- AddForeignKey
ALTER TABLE "crm"."CommunicationMessage" ADD CONSTRAINT "CommunicationMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "crm"."Conversation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."CommunicationMessage" ADD CONSTRAINT "CommunicationMessage_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "crm"."MessageTemplate"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."CommunicationMessage" ADD CONSTRAINT "CommunicationMessage_broadcastId_fkey" FOREIGN KEY ("broadcastId") REFERENCES "crm"."Broadcast"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."Conversation" ADD CONSTRAINT "Conversation_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "core"."Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."Conversation" ADD CONSTRAINT "Conversation_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "core"."Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."Conversation" ADD CONSTRAINT "Conversation_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "crm"."Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."Conversation" ADD CONSTRAINT "Conversation_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "crm"."Lead"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."Conversation" ADD CONSTRAINT "Conversation_assignedToId_fkey" FOREIGN KEY ("assignedToId") REFERENCES "core"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."MessageTemplate" ADD CONSTRAINT "MessageTemplate_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "core"."Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."MessageTemplate" ADD CONSTRAINT "MessageTemplate_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "core"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."ChannelConsent" ADD CONSTRAINT "ChannelConsent_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "core"."Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."ChannelConsent" ADD CONSTRAINT "ChannelConsent_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "core"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."Broadcast" ADD CONSTRAINT "Broadcast_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "core"."Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."Broadcast" ADD CONSTRAINT "Broadcast_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "core"."Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."Broadcast" ADD CONSTRAINT "Broadcast_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "crm"."MessageTemplate"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."Broadcast" ADD CONSTRAINT "Broadcast_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "core"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."Broadcast" ADD CONSTRAINT "Broadcast_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "core"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

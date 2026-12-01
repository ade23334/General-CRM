-- Documents module foundation: malware scan state, verification and rejection details, versioning,
-- retention and disposal, branch scoping. Additive only: every new column is nullable or has a default.

-- CreateEnum
CREATE TYPE "crm"."DocumentScanStatus" AS ENUM ('PENDING', 'CLEAN', 'INFECTED', 'FAILED');

-- AlterTable
ALTER TABLE "crm"."CustomerDocument" ADD COLUMN     "archivedAt" TIMESTAMPTZ(6),
ADD COLUMN     "branchId" UUID,
ADD COLUMN     "description" TEXT,
ADD COLUMN     "disposedAt" TIMESTAMPTZ(6),
ADD COLUMN     "disposedById" UUID,
ADD COLUMN     "rejectionReason" TEXT,
ADD COLUMN     "replacesId" UUID,
ADD COLUMN     "retainUntil" DATE,
ADD COLUMN     "scanDetail" TEXT,
ADD COLUMN     "scanStatus" "crm"."DocumentScanStatus" NOT NULL DEFAULT 'PENDING',
ADD COLUMN     "scannedAt" TIMESTAMPTZ(6);

-- CreateIndex
CREATE UNIQUE INDEX "CustomerDocument_replacesId_key" ON "crm"."CustomerDocument"("replacesId");

-- CreateIndex
CREATE INDEX "CustomerDocument_organizationId_branchId_status_idx" ON "crm"."CustomerDocument"("organizationId", "branchId", "status");

-- CreateIndex
CREATE INDEX "CustomerDocument_organizationId_leadId_idx" ON "crm"."CustomerDocument"("organizationId", "leadId");

-- CreateIndex
CREATE INDEX "CustomerDocument_organizationId_ticketId_idx" ON "crm"."CustomerDocument"("organizationId", "ticketId");

-- CreateIndex
CREATE INDEX "CustomerDocument_organizationId_scanStatus_idx" ON "crm"."CustomerDocument"("organizationId", "scanStatus");

-- CreateIndex
CREATE INDEX "CustomerDocument_organizationId_retainUntil_idx" ON "crm"."CustomerDocument"("organizationId", "retainUntil");

-- AddForeignKey
ALTER TABLE "crm"."CustomerDocument" ADD CONSTRAINT "CustomerDocument_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "core"."Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."CustomerDocument" ADD CONSTRAINT "CustomerDocument_verifiedById_fkey" FOREIGN KEY ("verifiedById") REFERENCES "core"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."CustomerDocument" ADD CONSTRAINT "CustomerDocument_disposedById_fkey" FOREIGN KEY ("disposedById") REFERENCES "core"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm"."CustomerDocument" ADD CONSTRAINT "CustomerDocument_replacesId_fkey" FOREIGN KEY ("replacesId") REFERENCES "crm"."CustomerDocument"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Note: "linked to a customer, lead or ticket" is enforced by the Documents API, not a CHECK constraint,
-- because documents attached to credit checks (CreditCheck.documentId, on another branch) may have no such link.

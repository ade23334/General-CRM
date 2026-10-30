-- CreateEnum
CREATE TYPE "core"."PermissionEffect" AS ENUM ('GRANT', 'DENY');

-- AlterTable
ALTER TABLE "core"."User" ADD COLUMN     "employeeTypeId" UUID;

-- CreateTable
CREATE TABLE "core"."EmployeeType" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "EmployeeType_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "core"."EmployeeTypePermission" (
    "id" UUID NOT NULL,
    "employeeTypeId" UUID NOT NULL,
    "permissionId" UUID NOT NULL,

    CONSTRAINT "EmployeeTypePermission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "core"."UserPermissionOverride" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "permissionId" UUID NOT NULL,
    "effect" "core"."PermissionEffect" NOT NULL,
    "reason" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ(6),
    "grantedById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserPermissionOverride_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "EmployeeType_organizationId_id_key" ON "core"."EmployeeType"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "EmployeeType_organizationId_code_key" ON "core"."EmployeeType"("organizationId", "code");

-- CreateIndex
CREATE INDEX "EmployeeTypePermission_permissionId_idx" ON "core"."EmployeeTypePermission"("permissionId");

-- CreateIndex
CREATE UNIQUE INDEX "EmployeeTypePermission_employeeTypeId_permissionId_key" ON "core"."EmployeeTypePermission"("employeeTypeId", "permissionId");

-- CreateIndex
CREATE INDEX "UserPermissionOverride_organizationId_permissionId_idx" ON "core"."UserPermissionOverride"("organizationId", "permissionId");

-- CreateIndex
CREATE UNIQUE INDEX "UserPermissionOverride_userId_permissionId_key" ON "core"."UserPermissionOverride"("userId", "permissionId");

-- AddForeignKey
ALTER TABLE "core"."User" ADD CONSTRAINT "User_employeeTypeId_fkey" FOREIGN KEY ("employeeTypeId") REFERENCES "core"."EmployeeType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."EmployeeType" ADD CONSTRAINT "EmployeeType_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "core"."Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."EmployeeTypePermission" ADD CONSTRAINT "EmployeeTypePermission_employeeTypeId_fkey" FOREIGN KEY ("employeeTypeId") REFERENCES "core"."EmployeeType"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."EmployeeTypePermission" ADD CONSTRAINT "EmployeeTypePermission_permissionId_fkey" FOREIGN KEY ("permissionId") REFERENCES "core"."Permission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."UserPermissionOverride" ADD CONSTRAINT "UserPermissionOverride_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "core"."Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."UserPermissionOverride" ADD CONSTRAINT "UserPermissionOverride_userId_fkey" FOREIGN KEY ("userId") REFERENCES "core"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."UserPermissionOverride" ADD CONSTRAINT "UserPermissionOverride_grantedById_fkey" FOREIGN KEY ("grantedById") REFERENCES "core"."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "core"."UserPermissionOverride" ADD CONSTRAINT "UserPermissionOverride_permissionId_fkey" FOREIGN KEY ("permissionId") REFERENCES "core"."Permission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

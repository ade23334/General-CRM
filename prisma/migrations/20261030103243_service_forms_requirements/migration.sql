-- AlterTable
ALTER TABLE "crm"."Lead" ADD COLUMN     "serviceDetails" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "serviceRequirements" JSONB NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "crm"."Service" ADD COLUMN     "formFields" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "requirements" JSONB NOT NULL DEFAULT '[]';

-- Two-factor sign-in is not part of the system; the unused flag goes.
ALTER TABLE "core"."User" DROP COLUMN "mfaEnabled";

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "mfaLastStep" BIGINT;

-- AlterTable
ALTER TABLE "UserToken" ADD COLUMN     "data" JSONB;

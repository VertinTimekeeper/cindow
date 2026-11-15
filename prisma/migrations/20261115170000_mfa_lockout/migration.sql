-- AlterTable
ALTER TABLE "User" ADD COLUMN     "mfa_failed_attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "mfa_locked_until" TIMESTAMPTZ(3);

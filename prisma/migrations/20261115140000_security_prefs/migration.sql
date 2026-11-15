-- AlterTable
ALTER TABLE "User" ADD COLUMN     "autoplay_next" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "danmaku_enabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "default_quality" TEXT NOT NULL DEFAULT 'auto',
ADD COLUMN     "history_enabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "recovery_code_hashes" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "User" ADD COLUMN "coin_balance" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Video" ADD COLUMN "deleted_by" TEXT,
ADD COLUMN "deleted_by_role" TEXT,
ADD COLUMN "delete_reason" TEXT;

-- AlterTable
ALTER TABLE "Comment" ADD COLUMN "deleted_by" TEXT,
ADD COLUMN "deleted_by_role" TEXT;

-- CreateIndex
CREATE INDEX "Video_is_deleted_deleted_at_idx" ON "Video"("is_deleted", "deleted_at");

-- CreateIndex
CREATE INDEX "Comment_parentId_createdAt_idx" ON "Comment"("parentId", "createdAt");

-- CreateIndex
CREATE INDEX "VideoLike_videoId_idx" ON "VideoLike"("videoId");

-- CreateIndex
CREATE INDEX "Coin_videoId_idx" ON "Coin"("videoId");

-- CreateIndex
CREATE INDEX "VideoTag_tagId_videoId_idx" ON "VideoTag"("tagId", "videoId");

-- 个人库列表与关注反查的索引
--
-- 1) 收藏 / 观看历史列表固定按「用户 + 动作时间倒序」翻页（见 src/app/api/library/
--    favorites、history）。两张表的主键都是 (userId, videoId)，前缀只能定位用户，
--    排序仍要把该用户的全部行取出再 Sort，首页延迟随用户数据量线性增长。
--    补 (userId, 时间) 复合索引后，ORDER BY ... DESC 走反向索引扫描，
--    LIMIT 21 只需读 21 行，不再看该用户的其余数据。
-- 2) 粉丝数 / 粉丝列表按 followingId 反查，主键 (followerId, followingId) 覆盖不到，
--    之前只能全表扫 Follow。补 followingId 单列索引。
--
-- 注意：本库还有一个 schema.prisma 表达不了的部分唯一索引
--   User_email_active_key ON "User"("email") WHERE "is_deleted" = false
-- 只能通过迁移维护，禁止用 prisma db push（会把它删掉）。

-- CreateIndex
CREATE INDEX "Favorite_userId_createdAt_idx" ON "Favorite"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "WatchHistory_userId_updatedAt_idx" ON "WatchHistory"("userId", "updatedAt");

-- CreateIndex
CREATE INDEX "Follow_followingId_idx" ON "Follow"("followingId");

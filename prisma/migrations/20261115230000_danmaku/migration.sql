-- 弹幕：作者必填 + 发送频率限制索引
--
-- 骨架期 Danmaku.userId 可空（曾设想允许游客弹幕），但当前产品口径是「全站登录后才可见、
-- 才可发」，无归属人的历史行无法追责也没有展示入口，先清理再收紧 NOT NULL。
-- 这是一次性数据清理，不涉及其他模型；其余语句由
--   npx prisma migrate diff --from-migrations prisma/migrations \
--     --to-schema-datamodel prisma/schema.prisma --script
-- 生成后原样保留。

-- 清理骨架期的游客弹幕（userId 为空）
DELETE FROM "Danmaku" WHERE "userId" IS NULL;

-- DropForeignKey
ALTER TABLE "Danmaku" DROP CONSTRAINT "Danmaku_userId_fkey";

-- AlterTable
ALTER TABLE "Danmaku" ALTER COLUMN "userId" SET NOT NULL;

-- CreateIndex
CREATE INDEX "Danmaku_userId_createdAt_idx" ON "Danmaku"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "Danmaku" ADD CONSTRAINT "Danmaku_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

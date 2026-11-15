-- 枚举最后一道防线（清单 B10）
--
-- 此前 videos.status / visibility 只有 Zod 校验，直接 SQL、导入脚本或以后新增的写入入口
-- 都能写出越界值，列表过滤会静默漏掉这些行。Prisma schema 不支持 CHECK，只能在迁移里加。
--
-- status 多放一个 'failed'：旧 scripts/sweeper.ts 会把超时转码写成 status='failed'，
-- 而 transcodeQueue 走的是 'rejected'。两个词的统一属于台账 A1 的待裁决项，
-- 在裁决前先允许两者并存，避免迁加上 CHECK 后 sweeper 一跑就报约束错误。
ALTER TABLE "Video"
  ADD CONSTRAINT "Video_status_check"
  CHECK ("status" IN ('processing', 'published', 'rejected', 'draft', 'failed'));

ALTER TABLE "Video"
  ADD CONSTRAINT "Video_visibility_check"
  CHECK ("visibility" IN ('public', 'unlisted', 'private'));

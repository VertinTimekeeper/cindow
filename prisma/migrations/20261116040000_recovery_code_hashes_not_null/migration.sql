-- 恢复码数组收紧为非空（docs/migration-review.md §3.3 第 1 条）
--
-- 20261115140000 建列时只给了 DEFAULT ARRAY[]::TEXT[]，列仍是 NULL 可空；
-- schema 里是 String[]（Prisma 视为必填），但 Prisma 不报漂移，两边语义一直不一致。
-- 先回填空值，再收紧 NOT NULL，让「没有恢复码」只由空数组表示，不再有两种写法。
UPDATE "User"
SET "recovery_code_hashes" = ARRAY[]::TEXT[]
WHERE "recovery_code_hashes" IS NULL;

ALTER TABLE "User" ALTER COLUMN "recovery_code_hashes" SET NOT NULL;

-- 未注销账号的邮箱唯一性改为大小写不敏感（docs/data-integrity.md §4）
--
-- 原索引 User_email_active_key 建在 email 上，只挡得住完全相同的字符串：
-- A@x.com 与 a@x.com 可以同时作为两个活跃账号存在。当前所有建号入口都会
-- trim().toLowerCase()，所以存量没有重复（实测大写 0 行），但数据库本身不兜底，
-- 以后 CSV 导入或迁移脚本漏掉归一化就会漏。
--
-- 先确认没有「仅大小写不同」的冲突，否则下面的唯一索引会以难以定位的方式失败。
DO $$
DECLARE dup text;
BEGIN
  SELECT lower("email") INTO dup
  FROM "User"
  WHERE "is_deleted" = false
  GROUP BY lower("email")
  HAVING count(*) > 1
  LIMIT 1;

  IF dup IS NOT NULL THEN
    RAISE EXCEPTION '存在仅大小写不同的重复邮箱：%，请先合并账号再迁移', dup;
  END IF;
END $$;

-- DropIndex
DROP INDEX "User_email_active_key";

-- CreateIndex
CREATE UNIQUE INDEX "User_email_active_key" ON "User"(lower("email")) WHERE "is_deleted" = false;

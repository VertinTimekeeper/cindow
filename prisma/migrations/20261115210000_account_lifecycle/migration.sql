-- DropIndex
DROP INDEX "User_email_key";

-- CreateIndex
-- 邮箱唯一性只约束未注销账号：注销后账号行软删保留原邮箱（用于追责与防止滥用），
-- 但同一邮箱可以被管理员再次用于建号。Prisma schema 无法表达部分索引，故用原生 SQL。
CREATE UNIQUE INDEX "User_email_active_key" ON "User"("email") WHERE "is_deleted" = false;

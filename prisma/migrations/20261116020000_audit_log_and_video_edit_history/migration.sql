-- 治理审计与视频编辑历史（清单 M4 / M5 的数据层）
--
-- AuditLog：建号 / 改密 / 重置 MFA / 下架等治理动作。此前只追加写
-- storage/audit/admin-actions.jsonl，无法按操作者、对象、动作检索，也没有行级约束。
-- targetId 刻意不设外键：被治理对象硬删后，审计记录仍要能读。
--
-- VideoEditHistory：每次编辑后的标题 / 简介 / 可见性快照，用于还原。
-- 「只保留最近 5 次」由写入侧在插入后删除更早的行，表本身不设上限，
-- 避免数据库触发器里硬编码业务留存策略。

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "actor_id" TEXT,
    "actor_label" TEXT NOT NULL,
    "target_type" TEXT NOT NULL,
    "target_id" TEXT NOT NULL,
    "target_label" TEXT,
    "reason" TEXT NOT NULL,
    "detail" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VideoEditHistory" (
    "id" TEXT NOT NULL,
    "video_id" TEXT NOT NULL,
    "editor_id" TEXT,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "visibility" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VideoEditHistory_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AuditLog_action_createdAt_idx" ON "AuditLog"("action", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_target_type_target_id_createdAt_idx" ON "AuditLog"("target_type", "target_id", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_actor_id_createdAt_idx" ON "AuditLog"("actor_id", "createdAt");

-- CreateIndex
CREATE INDEX "VideoEditHistory_video_id_createdAt_idx" ON "VideoEditHistory"("video_id", "createdAt");

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VideoEditHistory" ADD CONSTRAINT "VideoEditHistory_video_id_fkey" FOREIGN KEY ("video_id") REFERENCES "Video"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VideoEditHistory" ADD CONSTRAINT "VideoEditHistory_editor_id_fkey" FOREIGN KEY ("editor_id") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

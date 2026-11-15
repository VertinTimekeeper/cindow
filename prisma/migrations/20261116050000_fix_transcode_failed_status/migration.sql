-- 一次性数据订正：历史上「转码失败」被写成了 rejected
--
-- 裁决前 transcodeQueue 把转码故障写成 Video.status='rejected'，与「审核未通过」共用同一个值；
-- 裁决后语义固定为 failed = 转码失败（改文件后可重试）、rejected = 审核未通过（不允许绕过审核重转，
-- 见 src/app/api/videos/[id]/transcode/route.ts）。不订正的话，这些稿件会一直显示「未通过审核」且无法重试。
--
-- 判据：只改「该视频的转码任务状态为 failed」的 rejected 行 —— 这类行的 rejected 必然是转码失败留下的；
-- 没有失败转码任务的 rejected 行（人工审核结论）一律不动。
--
-- 演示库那条真「审核未通过」样本（prisma/seed-data.ts，slug=alan-rejected-01，id=seedvid-alan-rejected-01）
-- 本来就没有转码任务，天然不会被判据命中；这里再写死 id 排除一次，防止以后给它补种子任务时被误改。
UPDATE "Video" AS v
SET "status" = 'failed',
    -- 走原生 SQL 不会触发 Prisma 的 @updatedAt，这里显式刷新，便于按时间追溯这次订正
    "updatedAt" = now()
WHERE v."status" = 'rejected'
  AND v."id" <> 'seedvid-alan-rejected-01'
  AND EXISTS (
    SELECT 1
    FROM "TranscodeJob" j
    WHERE j."video_id" = v."id"
      AND j."status" = 'failed'
  );

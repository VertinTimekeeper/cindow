> 第 26 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer 26`，创建 2026-11-11 07:40:39，修改 07:40:46，id p274）。按正文对齐 `Ask twenty-six` 七问：媒体缓存头、备份频率、演练频率、sweeper 间隔、隐藏状态字段、封面文件名、搜索排序与游标。以下为正文忠实转录；被备忘录拍平的 TypeScript 与 SQL 已还原为代码块，文字逐行未改。

# Answer 26

1. Media 206 Cache-Control Header

- Single Value / Approach: Cache-Control: private, max-age=14400, no-transform

- Sentence Replaced: "Header Requirements: Cache-Control: private, max-age=21600" and "Cache-Control: private, max-age=18000, no-transform."

- Consequence of Getting It Wrong: Setting max-age higher than the minimum token validity floor (14,400 seconds) causes the browser to retain expired URLs in its cache; when a user attempts to seek into an unbuffered range, the browser sends an expired signature, encounters an unexpected 403 error, and halts playback.

2. Database Backup Cadence and Recovery Point

- Single Value / Approach: Hourly compressed pg_dump backups pushed to Backblaze B2 via Restic, yielding a Recovery Point Objective (RPO) of $\le 1\text{ hour}$.

- Sentence Replaced: "Daily pg_dump + media rsync/restic" and "restore media from the midnight daily media snapshot."

- Cost Impact: $0.00 additional per month. A compressed PostgreSQL dump for 3 users is under 1 MB; 24 hourly snapshots deduplicated and retained under standard rules add less than 30 MB to Backblaze B2 storage, which costs less than a tenth of a cent.

- Consequence of Getting It Wrong: Falling back to daily midnight snapshots results in up to 24 hours of lost metadata (comments, danmaku timestamps, watch history, and transcode states) after a sudden drive failure.

3. Disaster Recovery Drill Frequency

- Single Value / Approach: Quarterly (every 3 months).

- Sentence Replaced: "Test the restore process every 6 months by pulling a random video file back to your machine."

- What an Untested Drill Actually Proves: It proves nothing. An untested backup is merely an unverified assumption; it provides no evidence that repository passwords are correct, that snapshots are intact, or that database dumps can apply cleanly against a fresh container.

- Consequence of Getting It Wrong: Waiting six months (or skipping drills) guarantees that configuration drift, expired B2 keys, or corrupted dump scripts will remain unnoticed until an actual hardware failure occurs, turning routine recovery into permanent data loss.

4. Transcoding Sweeper Interval

- Single Value / Approach: Run the dead-job sweeper every 5 minutes, targeting jobs with last_heartbeat_at < NOW() - INTERVAL '3 minutes'.

- Sentence Replaced: "Run dead job sweeper every 10 minutes without overlap."

- Longest Acceptable Delay: 8 minutes. If a worker dies immediately after updating its heartbeat, it takes 3 minutes for the heartbeat to expire plus up to 5 minutes for the next sweeper cron to trigger.

- What the User Sees: The studio or watch page displays a "Processing video..." skeleton loader for up to 8 minutes before transitioning cleanly to a "Failed" status badge with a retry button.

- Consequence of Getting It Wrong: A 10-minute interval stretches the worst-case detection window to 13–15 minutes, leaving users staring at an uninformative loading spinner and delaying job queue recovery.

5. Video Moderation State Modeling

- Single Value / Approach: Use a dedicated boolean column is_hidden Boolean @default(false) decoupled from the video processing lifecycle status (PENDING, PROCESSING, COMPLETED, FAILED).

- Sentence Replaced: "Content takedown as an admin-only 'Hide' button on the watch page that sets status = 'HIDDEN'."

- Media Route Enforcing Condition:

```typescript
if (video.isHidden || video.status !== "COMPLETED") {
  return new Response(null, {
    status: 403,
    headers: {
      "X-Cindow-Auth": "INVALID",
      "Cache-Control": "no-store",
    },
  });
}
```

- What Happens During Active Playback: The viewer's browser continues playing whatever video segments are already buffered in local memory. The moment the player seeks or fetches the next byte range, the media route rejects the request with HTTP 403 (X-Cindow-Auth: INVALID), terminating playback immediately.

- Consequence of Getting It Wrong: Overwriting status = 'COMPLETED' with 'HIDDEN' destroys processing history; unhiding the video requires either re-transcoding from source or bypassing status integrity checks.

6. Cover Asset Filenames and Formats

- Single Value / Approach: poster.webp ($1280 \times 720$) and thumb.webp ($480 \times 270$). Drop all references to cover.jpg.

- Sentence Replaced: "Local disk /media/{videoId}/ (original.mp4 + 720p + 480p + cover.jpg)."

- Referenced Locations:

- Worker transcode pipeline (scripts/worker.ts ffmpeg generation).

- Prisma schema file-path resolvers (posterUrl and thumbUrl).

- Media serving endpoint (/api/media/[id]/poster.webp and /api/media/[id]/thumb.webp).

- Video feed card component (renders thumb.webp).

- Watch page player poster attribute (renders poster.webp).

- Post-restore reconciliation script (scripts/reconcile-media.ts verifying asset completeness).

- Restic backup verification script (--include "*/thumb.webp").

- Consequence of Getting It Wrong: Leaving a reference to cover.jpg inside the post-restore reconciliation script causes it to flag healthy WebP-only directories as corrupted, marking valid videos as FAILED.

7. Search Ranking and Stable Cursor Pagination

- Single Value / Approach: Drop substring match ranking; sort strictly by chronological recency using a composite cursor on (created_at DESC, id DESC). Filter matches via the WHERE clause.

- Sentence Replaced: "Rank by title substring match first, falling back to recency: ORDER BY (title ILIKE '%' || :q || '%') DESC, created_at DESC, id DESC."

- Exact Query:

```sql
SELECT id, title, duration, created_at, user_id
FROM videos
WHERE is_hidden = false
  AND status = 'COMPLETED'
  AND (title ILIKE '%' || :query || '%' OR description ILIKE '%' || :query || '%')
  AND (
    :cursor_created_at::timestamptz IS NULL
    OR (created_at, id) < (:cursor_created_at, :cursor_id)
  )
ORDER BY created_at DESC, id DESC
LIMIT :limit;
```

- Consequence of Getting It Wrong: Using an unindexed boolean match expression as the primary ORDER BY key breaks cursor pagination: results shift dynamically across page boundaries, leading to duplicate records, skipped videos, and unstable infinite scrolling.

## Key Terms

- **RPO (Recovery Point Objective):** The maximum targeted period of time in which data might be lost due to a major incident.

- **Composite Cursor:** A pagination cursor formed by combining two or more columns (such as a timestamp and a unique ID) to guarantee deterministic row ordering.

- **Fast-Start (moov atom relocation):** An encoding flag that shifts metadata to the beginning of an MP4 file so playback can start before the full file has downloaded.

- **Orthogonal State:** System properties designed to vary independently without side effects on one another, such as processing status and moderation visibility.

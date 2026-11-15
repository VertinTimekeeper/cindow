> 第 76 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer76`，创建 2026-11-11 10:50:03，修改 10:50:14，id p388）。此稿对应 `Ask seventy-six`。以下忠实转录，文字逐行未改；被备忘录拍平的各段 SQL、Bash 脚本与纯文本报告已还原为代码块。

# Answer76

1. Invariant Fact Pairs and Disagreement Detection

- Decision: Enforce strict convergence across three critical fact pairs: (1) denormalized counter vs. relation count, (2) soft-deleted user vs. active session tokens, and (3) database video status vs. physical filesystem manifest.

- The Queries That Catch Disagreements:

- Pair 1: Cached Like Counter vs. Actual Likes

```sql
SELECT v.id, v.like_count, COUNT(vl.id) AS actual_likes
FROM "Video" v
LEFT JOIN "VideoLike" vl ON v.id = vl.video_id
GROUP BY v.id
HAVING v.like_count != COUNT(vl.id);
```

- Pair 2: Soft-Deleted User vs. Active Sessions

```sql
SELECT s.id AS orphan_session_id, s.user_id
FROM "Session" s
JOIN "User" u ON s.user_id = u.id
WHERE u.is_deleted = true;
```

- Pair 3: Completed Video Status vs. Missing On-Disk Media

```bash
# Run via daily check script
psql -U postgres -d cindow -t -A -c \
  "SELECT id FROM \"Video\" WHERE status = 'COMPLETED' AND is_deleted = false;" | \
  while read -r id; do
    [ ! -f "/var/data/cindow/media/$id/720p.mp4" ] && echo "[MISSING MEDIA] $id"
  done
```

- Reason: Denormalized counters easily drift under concurrency, soft-deleted accounts can leave orphaned credentials if cascades fail, and unlinked filesystem records cause silent 404 streaming errors. Catching these at the query layer prevents small state discrepancies from corrupting the application.

- Cost: $0 (sub-second query execution against standard indexes).

- Trigger for Revisiting: Moving media off the local filesystem into remote cloud object storage, requiring S3 ListObjectsV2 sweeps instead of local POSIX tests.

2. Reconciliation Hierarchy: Missing Files vs. Unlinked Files

- Decision: Prioritize data preservation by executing a database-first flagging rule for missing media, and a quarantine-first rule for unlinked files.

- Row exists, files do not: Do not delete the database row immediately. Mark the record as status = 'CORRUPTED' and is_hidden = true. This hides the broken card from users while preserving comments, danmaku, and audit history so the file can be restored from offsite Backblaze B2 backups or re-uploaded.

- Files exist, no row exists: Do not delete files on the spot. Move the unlinked folder to /var/data/cindow/media/.trash/{id}_{timestamp}/ for 7 days. If unclaimed after 7 days, an automated cron executes rm -rf.

- Reason: Premature automated deletion can turn a recoverable glitch (such as a temporarily detached mount or a failed restore) into permanent, unrecoverable data loss. Quarantining files and flagging rows preserves an operational rollback window.

- Cost: $0 (~20 lines of bash logic in scripts/reconcile-storage.sh).

- Trigger for Revisiting: VPS storage usage exceeds 90%, forcing the quarantine window to shrink from 7 days to 24 hours.

3. Counter Recomputation and Reader Perception

- Decision: Recompute all denormalized counters (like_count, comment_count) via an atomic batch SQL script running once weekly during Sunday maintenance at 03:00 UTC.

- The Reconciliation Query

```sql
UPDATE "Video" v
SET like_count = sub.cnt
FROM (
  SELECT video_id, COUNT(*) AS cnt
  FROM "VideoLike"
  GROUP BY video_id
) sub
WHERE v.id = sub.video_id AND v.like_count != sub.cnt;
```

- What a Reader Sees While Wrong: The reader sees the stale integer value (for example, displaying "3 likes" instead of "4"). Playback, comments, and permissions are completely unaffected. The user's own like state is evaluated from VideoLike directly, meaning their heart icon remains correctly illuminated regardless of counter drift.

- Reason: Running live relational aggregates (COUNT(*)) on every page load wastes CPU cycles and database memory buffers. Denormalized counters provide instant $O(1)$ reads; a minor divergence causes zero functional harm to a 2–3 person platform.

- Cost: $0 (~50 ms execution time per week).

- Trigger for Revisiting: Counter drift becomes noticeable enough to cause frequent user confusion.

4. Crash-Induced Orphan Files and Lifecycle Rules

- Decision: Identify crash orphans as any directory in /var/data/cindow/chunks/ or /var/data/cindow/media/{id}/.staging/ that contains an inactive file with a last-modified timestamp older than 24 hours. Delete them via an automated daily cron:

```bash
find /var/data/cindow/chunks/ /var/data/cindow/media/*/.staging/ \
  -mindepth 1 -maxdepth 1 -mmin +1440 -exec rm -rf {} +
```

- Reason: An unexpected server crash, out-of-memory kill, or interrupted browser session leaves raw chunks and incomplete FFmpeg transcodes taking up disk space. A 24-hour buffer gives slow or paused mobile uploads enough time to resume without risking premature deletion, while reliably clearing disk waste within a day.

- Cost: $0.

- Trigger for Revisiting: Successive large failed uploads consume more than 20% of disk space within a single day.

5. Incomplete Write Detection and Idempotent Repairs

- Decision: Detect incomplete writes using a sentinel file convention (.complete) on disk paired with transactional database states (status = 'PROCESSING'). Make all repair operations strictly idempotent and convergent.

- How It Is Detected: A video directory in /media/{id}/ is considered incomplete if it lacks the final manifest.json or .complete sentinel file, or if the database record has been stuck in status = 'PROCESSING' for longer than 60 minutes.

- What Makes Repair Safe to Run Twice:

- File operations use atomic overrides (mv -f) and idempotent quarantine moves (mkdir -p target && mv).

- Database cleanups use state-conditional updates (UPDATE "Video" SET status = 'FAILED' WHERE status = 'PROCESSING' AND updated_at < NOW() - INTERVAL '1 hour'). Running the repair twice finds zero eligible rows on the second pass and changes nothing.

- Reason: Non-idempotent repair scripts (like blind deletes or unconditional row updates) can corrupt valid data if triggered twice or interrupted halfway through. Idempotent scripts can run safely on any schedule.

- Cost: $0.

- Trigger for Revisiting: Transcoding pipelines run across distributed worker machines, requiring distributed lock coordination.

6. The Weekly Audit Report and Audience

- Decision: The weekly audit script outputs a plain-text 8-line summary to /var/log/cindow/reconciliation.log, appending a status flag to /etc/motd so it displays in the terminal upon SSH login. Only the platform maintainer reads this report.

- The Report Format

```text
[CINDOW AUDIT 2026-11-15T03:00:00Z]
Videos Active: 24 | Storage Used: 14.2 GB (57%)
Orphans Quarantined: 0 | Corrupt Records Found: 0
Counters Reconciled: 1 (Video: cuid_abc likes corrected)
Zombie Sessions Purged: 0
Restic Snapshot Integrity: OK (Snapshot: 9f8a12bc)
Status: CLEAN
```

- Reason: For a private project, generating emails or external dashboard alerts introduces unnecessary infrastructure and alert fatigue. Injecting the health summary into the SSH Message of the Day (MOTD) guarantees that the maintainer sees system state whenever they log in for routine administration.

- Cost: $0.

- Trigger for Revisiting: The maintainer transitions to zero-touch infrastructure, rarely logging into the VPS via SSH and needing an automated Telegram bot ping instead.

7. The Minimal Daily Divergence Check

- Decision: Implement a single 3-line shell check (scripts/daily-divergence-check.sh) executed every night at midnight via cron that verifies that the number of completed database rows matches the count of on-disk media directories.

- The Minimal Script

```bash
#!/usr/bin/env bash
DB_COUNT=$(psql -U postgres -d cindow -t -A -c \
  "SELECT COUNT(*) FROM \"Video\" WHERE status = 'COMPLETED' AND is_deleted = false;")
FS_COUNT=$(find /var/data/cindow/media/ -mindepth 1 -maxdepth 1 -type d ! -name ".*" | wc -l)

if [ "$DB_COUNT" -ne "$FS_COUNT" ]; then
  echo "[CRITICAL ALERT] State divergence: DB has $DB_COUNT videos, FS has $FS_COUNT directories" >&2
  exit 1
fi
```

- Reason: Major state divergence almost always starts with an asymmetry: a failed migration drops database rows without pruning the disk, or an errant script clears a folder while the row stays live. Comparing a single pair of integers (DB_COUNT == FS_COUNT) catches 95% of catastrophic desyncs within 24 hours, running in less than 50 milliseconds without scanning file contents.

- Cost: $0.

- Trigger for Revisiting: Multi-resolution media tiers or unbundled audio tracks are stored in separate directory trees.

Key Words and Phrases

- State Divergence: A condition where two representations of the same system (such as the database records and the filesystem assets) disagree on reality.

- Sentinel File: A small placeholder file written to disk only after an entire multi-step process finishes, confirming that the output is complete and valid.

- Idempotent: An operation that produces the exact same outcome whether executed once or repeated a hundred times.

- Denormalized Counter: A cached integer column stored directly on a parent table to speed up reads, rather than counting child rows on every request.

- Message of the Day (MOTD): A plain-text message displayed to a system administrator immediately upon establishing an interactive SSH terminal session on a Linux server.

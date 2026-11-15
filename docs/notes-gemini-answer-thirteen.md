> 第 13 轮 Gemini 回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer13`），以下为正文忠实转录。

# Answer13

## Upload

**1. Resumable Upload Protocol**

*Assumed scale: 2–3 users, 100 MB–2 GB files, cross-border link (high latency, periodic TCP resets).*

- **Decision:** Custom chunked upload (5 MB chunks sent sequentially via standard POST /api/upload/chunk, assembled upon /api/upload/complete).
- **Reason:** You are optimizing for **transient connection drops and TCP resets over high-latency cross-border links**. If a 1.8 GB multipart upload drops at 95%, the browser must restart from 0 bytes. Running a full tus daemon inside Next.js App Router requires awkward workarounds or an extra process, whereas a custom chunker takes under 100 lines of client and server TypeScript without external dependencies.
- **Cost:** Low (half a day of development).
- **Trigger condition:** Uploads larger than 100 MB across cross-border connections.
- **Server State & Abandonment:**
  - *Plain multipart:* Zero server state. Mid-upload disconnect instantly terminates the HTTP stream; partial file descriptors are closed by Node.js.
  - *Custom chunked:* Server keeps a directory /media/staging/{uploadId}/ holding .part files, plus an upload session record tracking expected chunks.
  - *Tus:* Requires a persistent tus metadata store (file or Redis) tracking byte offsets.
  - *Orphan handling:* Chunks from closed browsers remain on disk until an automated daily janitor sweeps staging directories older than 24 hours.

**2. Limit Enforcement (Size, Duration, Codec)**

- **Decision:** Enforce limits across three distinct checkpoints in strict order: Browser → Route Handler → ffprobe. Discard failing uploads immediately; do not quarantine.
- **Reason:** Browser checks prevent wasted outbound bandwidth; route handler checks stop disk/memory exhaustion attacks before completion; ffprobe serves as the authoritative gatekeeper against spoofed MIME types and corrupted video streams. Quarantining malicious or broken files on a 50–100 GB VPS disk is a liability that risks Out-of-Disk crashes.
- **Cost:** Low (minimal boilerplate).
- **Trigger condition:** Any file selection, chunk reception, or upload finalization.
- **Check Order & Responses:**
  1. *Browser pre-flight (Client):* Reads file.size and file.type. If size > 2 GB or extension is not video, abort before sending bytes and render an inline toast error.
  2. *Route Handler (Streaming boundary):* Checks Content-Length and running byte sum during chunk reception. If total bytes exceed 2 GB, aborts stream, wipes staging chunks, and returns 413 Payload Too Large.
  3. *Post-upload ffprobe (Worker):* Inspects assembled raw file. If duration > 120 minutes or container is invalid, deletes the file, sets DB status to FAILED, and returns 422 Unprocessable Entity to the status poll/SSE stream.

**3. Authoritative ffprobe Gate**

- **Decision:** Run an explicit probe script before spawning ffmpeg transcoding, parsing JSON output for stream count, codecs, rotation, and frame rate metrics. If probing fails, delete the raw file and flag the database row.
- **Reason:** Handing an uninspected file to ffmpeg can cause silent audio desyncs, rotated outputs, or infinite transcoding loops that stall your single-core worker.
- **Cost:** Low ($0, one helper function).
- **Trigger condition:** Completion of chunk assembly in the worker.
- **Required Validations:**
  - *Non-mp4/invalid containers:* Verify format name matches expected wrappers (e.g., mov,mp4,m4a,3gp,3g2,mj2, matroska,webm).
  - *Audio-only files:* Ensure streams.some(s => s.codec_type === 'video'). If video stream count is zero, abort.
  - *Rotation metadata:* Read tags.rotate or side_data_list for matrix rotation. If rotated (90°, 180°, 270°), ensure ffmpeg applies -autorotate or transpose filters to prevent sideways videos.
  - *Variable Frame Rate (VFR):* Compare r_frame_rate against avg_frame_rate. If they diverge, enforce -vsync cfr (or -fps_mode cfr) and -r 30 in the transcode command to prevent video/audio drift and misaligned danmaku timestamps.
- **Failure Handling:** If probing fails, the worker immediately runs fs.unlinkSync(rawPath), updates the database to status = 'FAILED', and sets failure_reason = 'PROBE_FAILED: Invalid video stream'.

## Search

**4. Chinese Search Engine Architecture**

*Assumed scale: 2–3 users, 1,000 to 5,000 video records.*

- **Decision:** Use PostgreSQL pg_trgm with ILIKE '%query%' backed by a GIN index on (title, description). Do not install zhparser or pg_bigm.
- **Reason:** Postgres tsvector lacks native CJK word segmentation and treats Chinese sentences as single continuous tokens unless you compile and install zhparser (which requires external C libraries in your Dockerfile). For 3,000 records, an unindexed table scan takes ≤ 4 ms, and a standard pg_trgm GIN index handles multi-character Chinese substring queries instantly with zero external dependencies.
- **Cost:** Low ($0, built-in Postgres extension).
- **Trigger condition:** Initial database setup.
- **Index Size & Regret Query:**
  - *Expected Index Size:* Under 1 MB for 5,000 video titles and short descriptions.
  - *Regret Query Shape:* Single-character Chinese searches (e.g., "猫"). Trigram indices require at least 3 characters (or 3 trigram grams) to execute an index scan; 1-character and some 2-character queries bypass the index and force a sequential scan. (At 5,000 rows, this sequential scan still runs in under 10 ms).

**5. Ranking and Pagination**

- **Decision:** Rank by title substring match first, falling back to recency: SQL ORDER BY (title ILIKE '%' || :q || '%') DESC, created_at DESC, id DESC
- Paginate using a deterministic composite cursor: (created_at, id).
- **Reason:** For a personal library, users want exact matches first, followed by newest additions. Using ts_rank without a CJK parser yields meaningless relevance scores.
- **Cost:** Low (minimal query design).
- **Trigger condition:** Search endpoint implementation.
- **Cursor Stability on Non-Unique Keys:**
  - Cursor pagination **breaks completely** if the sort key is not strictly unique. If two videos share the exact same score or timestamp, rows shift across page boundaries depending on the query planner, causing duplicates or skipped results.
  - *Fix:* The cursor must be a strictly monotonic tuple combining the ranking key with the unique primary key: WHERE (created_at, id) < (:cursor_created_at, :cursor_id).

## Danmaku and Comments

**6. Danmaku Fetching Strategy**

*Assumed scale: 40-minute video (2,400s), 5,000 total danmaku rows, 2,000-row query cap.*

- **Decision:** Pre-bucketed 6-minute (360-second) segment requests (/api/danmaku?videoId=...&segment=N).
- **Reason:** Fetching all 5,000 comments in one request violates your 2,000-row cap. Streaming continuous micro-windows creates excessive HTTP churn. A 40-minute video splits cleanly into ~7 discrete 6-minute segments containing ~700 items each, fitting well within network and database thresholds.
- **Cost:** Low (~3 hours frontend/backend sync logic).
- **Trigger condition:** Danmaku density exceeding 1,500 items per video.
- **Request Pattern & Payload Budget:**
  - *Pattern:* Initial load fetches segment 0 (0–360s). When the video reaches t = 300s, the player prefetches segment 1 (360–720s). On seek, the player discards out-of-range timeline memory and fetches the segment corresponding to Math.floor(seekTime / 360).
  - *Payload Budget:* ~700 danmaku items × ~70 bytes of JSON ≈ **49 KB** uncompressed (≈ **10–12 KB** gzipped).

**7. Two-Level Comment Pagination, Deletion, and Counters**

- **Decision:** Paginate root comments by (created_at DESC, id DESC); paginate replies by (created_at ASC, id ASC). Use a tombstone pattern for deleted parent comments with active replies.
- **Reason:** Offsets drift when new comments arrive during pagination, whereas key-based cursors remain stable. Hard-deleting a parent with replies orphaned underneath it breaks two-level UI threading and causes missing context.
- **Cost:** Low.
- **Trigger condition:** Comment section implementation.
- **Mechanics:**
  - *Preventing Offset Drift:* Cursors use WHERE parent_id IS NULL AND (created_at, id) < (:cursor_created_at, :cursor_id) LIMIT 10.
  - *Reply Count on Deletion:* Compute reply counts via live indexed count (SELECT COUNT(*) FROM comments WHERE root_id = :id) rather than maintaining denormalized counter columns. At 2–3 users, this executes in sub-millisecond time and eliminates counter desync.
  - *Deleted Comment UI:* When a root comment is deleted, if it has children, update the row to is_deleted = true, wipe content = "[This comment has been deleted]", and unlink user identity. Render it in the UI as an italicized tombstone box while keeping its reply thread intact. If it has no children, delete the row entirely.

## Operations

**8. Periodic Job Placement**

*Assumed scale: Single overseas Linux VPS, single maintainer.*

- **Decision:** Run periodic jobs via **host crontab** using flock and docker compose exec -T.
- **Reason:** node-cron inside the app container restarts or duplicates whenever Next.js is rebuilt or redeployed, risking overlapping executions. Running a separate dedicated cron container adds container overhead on a small VPS. Host crontab combined with flock provides absolute process isolation and guarantees that a job never executes concurrently.
- **Cost:** Low ($0, 15 minutes of crontab setup).
- **Trigger condition:** Deployment of cleanup scripts, snapshot triggers, or sweeper routines.
- **Crontab Implementation:**

```bash
# Run dead job sweeper every 10 minutes without overlap
*/10 * * * * flock -n /var/lock/cindow_sweeper.lock docker compose -f /opt/cindow/docker-compose.yml exec -T app node dist/scripts/sweeper.js >> /var/log/cindow_sweeper.log 2>&1
```

**9. Deployment and Rollback with Migrations**

- **Decision:** Enforce the Expand/Contract database design pattern across independent Git commits. Never pair non-backward-compatible database changes with application code changes in the same deployment.
- **Reason:** If a newly deployed image crashes and you must roll back to the previous image, that older container will run against the updated database schema. If the migration was non-backward-compatible, the rollback will fail and take down production.
- **Cost:** Medium (requires code discipline).
- **Trigger condition:** Any schema migration modifying production tables.
- **The Expand/Contract Rule:**
  - *Commit 1 (Expand):* Additive schema only (new nullable columns, new tables). Deploy migration, then deploy code that writes to the new schema while still handling missing data gracefully.
  - *Rollback Procedure:* If the new container fails, revert docker-compose.yml to the previous image tag. **Do NOT revert the database migration.** The previous image safely runs on the expanded schema because all additions were non-breaking.
  - *Commit 2 (Contract - days later):* Once verified stable, ship a follow-up commit that drops obsolete columns or enforces strict NOT NULL constraints.

**10. Multi-Layer Rate Limiting**

*Assumed scale: 2 authorized users, public IP.*

- **Decision:** Layer controls across Caddy (L7 volumetric), Next.js Middleware (progressive delay on auth), and Fail2ban (L3/L4 OS drop).
- **Reason:** High-volume bots should be dropped at the web server and firewall level before reaching the Node runtime, while authorized roommates should encounter exponential slowdowns rather than account lockouts.
- **Cost:** Low ($0, simple configuration).
- **Trigger condition:** Opening ports 80/443 to the public internet.
- **Layer Division & Lockout Prevention:**
  - *Fail2ban:* Monitors host SSH logs and Caddy access logs. Any IP triggering 10 401 Unauthorized responses within 2 minutes is dropped via iptables for 1 hour.
  - *Caddy:* Global rate limiting of 120 req/min on /api/* to absorb naive scrapers.
  - *Next.js Middleware (Login Route):* Do not implement hard lockouts. Instead, apply **progressive delay** (e.g., attempt 1 = 0s, attempt 2 = 1s, attempt 3 = 2s, attempt 4+ = 5s sleep before returning response). This halts brute-force attacks while guaranteeing that a roommate who forgets their password can still log in without being blocked.
  - *Counter Storage:* Use an in-memory sliding window cache (lru-cache) inside the Next.js process. When the container restarts, counters reset to zero (fail-open). This is acceptable because bots must restart their attack count while legitimate users are never permanently blocked.

**11. Observability (Zero-Cost & Independent)**

- **Decision:** Write structured JSON logs to stdout, propagate X-Request-Id through Next.js middleware, write three discrete metrics to a flat CSV every 15 minutes, and monitor disk space via a bash cron sending free Telegram/Discord webhook alerts.
- **Reason:** Commercial monitoring (Datadog, Sentry) is unnecessary for 2–3 users. Standard Linux utilities provide sufficient alerting before resource exhaustion occurs.
- **Cost:** Low ($0, 20 lines of bash).
- **Trigger condition:** VPS provisioning.
- **Observability Implementation:**
  - *Structured Log Fields:* timestamp, level, requestId, method, path, status, durationMs, userId (null if guest), clientIp.
  - *Request ID:* Generated in Next.js middleware via crypto.randomUUID(), injected into request headers, and echoed in response headers (X-Request-Id).
  - *Three Numbers to Log Periodically:*
    1. Disk storage used on /media (in MB).
    2. Active PostgreSQL connection count (SELECT count(*) FROM pg_stat_activity).
    3. Pending/Processing transcode queue depth (SELECT count(*) FROM videos WHERE status IN ('PENDING', 'PROCESSING')).
  - *Early Disk Alert Script:*

```bash
#!/usr/bin/env bash
USAGE=$(df -P /media | tail -1 | awk '{print $5}' | sed 's/%//')
if [ "$USAGE" -gt 75 ]; then
  curl -s -X POST -H 'Content-Type: application/json' \
    -d "{\"content\":\"⚠️ WARNING: Cindow disk usage at ${USAGE}%!\"}" \
    "$DISCORD_OR_TELEGRAM_WEBHOOK_URL"
fi
```

**12. Authentication Hardening and Token Leak Protocol**

- **Decision:** Enforce scrypt parameters (N=16384, r=8, p=1), regenerate session IDs upon login, configure strict cookie attributes, and store TOTP recovery codes as hashes. In the event of a token leak, delete the database session record immediately.
- **Reason:** Adheres to standard cryptographic recommendations without overloading a 1-vCPU server.
- **Cost:** Low ($0, built-in Node crypto).
- **Trigger condition:** Auth module implementation and emergency incident response.
- **Auth Mechanics:**
  - *scrypt Parameters & Cost:* N=16384, r=8, p=1 with a 32-byte salt. On a typical 1-vCPU VPS (e.g., AMD EPYC / Intel Xeon @ 2.5 GHz), one hash evaluation consumes **~50 to 80 ms of CPU time**, making brute force expensive while keeping login latency imperceptible.
  - *Session Fixation:* Upon successful password verification, generate an entirely new session token in the database and issue a fresh cookie; invalidate and discard any temporary pre-auth cookies.
  - *Cookie Flags:* HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=2592000 (30 days).
  - *Recovery Codes:* Hash the 8 plain text recovery codes via scrypt or SHA-256 before writing to the database. When used, match the input hash, delete that specific row/code, and notify the user.
- **Emergency Protocol for Leaked Session Token:**
  1. *Immediate Revocation:* Run a direct query on Postgres to delete the compromised session:

```sql
DELETE FROM sessions WHERE token_hash = :computedHash;
-- Or terminate all active sessions for the user:
DELETE FROM sessions WHERE user_id = :targetUserId;
```

  2. *Password & TOTP Reset:* Invalidate the user's password hash and force TOTP re-enrollment.
  3. *Audit Log Inspection:* Filter structured access logs by the compromised userId and inspect all mutating HTTP requests (POST, PATCH, DELETE) within the leak window to identify and revert unauthorized modifications.

## Key Terms

- **VFR (Variable Frame Rate):** A video encoding mode where the frame rate changes dynamically throughout the stream, often causing audio-video desynchronization when converted or overlaid with timed text.
- **CFR (Constant Frame Rate):** A video encoding mode where frames are delivered at a fixed, consistent interval (e.g., 30.0 fps), required for reliable media seeking and subtitle/danmaku synchronization.
- **Tombstone (Data Pattern):** A marker placed on a record indicating that it has been deleted, preserving structural references (such as comment threads) without retaining the deleted content.
- **Session Fixation:** An attack where an adversary forces a victim to use a known session identifier, allowing the attacker to hijack the authenticated session once the user logs in.
- **Expand/Contract Pattern:** A phased deployment approach that splits schema updates across releases—first adding backward-compatible changes, then deploying code that uses them, and finally removing deprecated structures.

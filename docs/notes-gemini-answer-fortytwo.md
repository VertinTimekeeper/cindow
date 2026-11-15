> 第 42 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer42`，创建 2026-11-11 08:57:11，修改 08:57:21，id p314）。本条是对**第 33 轮**重发（`Ask forty-two`，原 `Ask thirty-three`）的作答：前端报错发现、上报路径、路由兜底与 request id、锁等待与重试、静默失败、复盘、立刻处理的边界。以下为正文忠实转录；被备忘录拍平的命令、JSON、SQL 与三列表格已还原，文字逐行未改。

# Answer42

## 1. Client-Side Error Visibility and the Honest Reality

- Decision: Implement a global error and unhandled rejection listener in the root layout (src/app/layout.tsx) that catches runtime errors and sends a small JSON payload via navigator.sendBeacon to POST /api/telemetry/errors, writing directly to the application container's stdout.

- The Honest Answer: If the JavaScript bundle fails to download across the cross-border link, if a fatal syntax error prevents parsing, or if the React runtime crashes before mounting, you will not know. In catastrophic white-screen events, no client-side JavaScript executes to fire the beacon. You only learn about the outage when your roommate tells you the page is blank or when you notice a complete drop in incoming route traffic in Caddy's access logs.

- Payload Contents:

- Error message and top three stack trace frames.

- Current URL pathname and query parameters.

- Server-rendered requestId read from <meta name="request-id">.

- Browser user-agent and timestamp.

- Where It Lands: It writes to Next.js container stdout as a structured JSON object ({"type": "client_error", ...}) and is stored in Docker's local log rotation (docker compose logs app | grep client_error).

- Reason: Captures 95% of post-hydration JavaScript failures without adding external tracking services, third-party cookies, or monthly SaaS costs.

- Cost: $0 (~25 lines of inline JavaScript in layout.tsx).

- Trigger for Revisiting: Client error reports exceed 50 noisy events per day or error bursts require automated webhook notifications.

## 2. User Problem Reporting Loop

- Decision: Place a "Report Issue" link in the global site footer and the video player dropdown, opening a native HTML <dialog> modal with a single text area. The submission routes to POST /api/reports/issue.

- Information That Travels With the Report:

- User-entered description.

- Current page URL and route parameters.

- Video playback timestamp (video.currentTime) if opened from /watch/[id].

- Client network type (navigator.connection.effectiveType).

- The requestId embedded in the document's <meta name="request-id"> during the initial SSR render.

- The last three client-side error strings stored in an in-memory ring buffer.

- Joining to Server Logs: The server logs the incoming report with the embedded requestId. The maintainer searches container logs using that ID:

```bash
docker compose logs | grep "<reported_request_id>"
```

- This immediately pulls the exact SSR request, database queries, and downstream errors associated with the page state where the user encountered the problem.

- Reason: Keeps bug reporting frictionless for 2–3 users while programmatically binding their subjective feedback directly to server-side logs.

- Cost: Low ($0, ~1 hour to build the modal and API route).

- Trigger for Revisiting: Users stop using the in-app modal and report issues exclusively through private chat channels.

## 3. Route Handler Exception Safety and Trace Sanitization

- Decision: Wrap every Route Handler and Server Action in a higher-order wrapper function (withApiHandler) that intercepts unhandled exceptions, logs the raw stack trace to stdout alongside an X-Request-Id, and returns a scrubbed HTTP 500 JSON response to the client.

- What the User Receives: A sanitized HTTP 500 JSON payload containing only a generic error string and the correlation ID:

```json
{
  "error": {
    "code": "INTERNAL_SERVER_ERROR",
    "message": "An unexpected server error occurred.",
    "requestId": "a2b3c4d5-e6f7-4890-abcd-1234567890ef"
  }
}
```

- What the Log Receives: A single-line structured JSON trace written directly to stdout:

```json
{
  "timestamp": "2026-11-11T08:30:00.123Z",
  "level": "error",
  "requestId": "a2b3c4d5-e6f7-4890-abcd-1234567890ef",
  "path": "/api/comments",
  "method": "POST",
  "userId": "usr_cuid123",
  "error": "PrismaClientKnownRequestError: ...",
  "stack": "Error: ...\n    at Object.create (/app/src/modules/comments/actions.ts:24:19)"
}
```

- How the Request ID Ties Them Together: Caddy assigns an X-Request-Id (or the wrapper generates one if missing). If a user reports an error code or an issue with that ID, running docker compose logs app | grep "<requestId>" prints the raw, un-redacted error and stack trace without exposing database schemas or filesystem paths to the browser.

- Reason: Next.js development defaults and raw Node.js handlers can leak internal file paths, environment context, and database query structures in error responses.

- Cost: $0 (~30 lines in src/lib/api-handler.ts).

- Trigger for Revisiting: Next.js provides framework-level global Route Handler error-masking boundaries natively.

## 4. Database Concurrency Collisions and Lock Timeouts

- Decision: Run PostgreSQL under the default Read Committed isolation level, set strict lock timeouts (lock_timeout = '3s', statement_timeout = '10s'), and handle unique constraint collisions idempotently with zero application retries.

- Operations That Collide:

- Like / Favorite Toggles: Rapid double-clicks from the same user on (user_id, video_id).

- Worker Job Acquisition: Polling for status = 'PENDING' transcode jobs.

- Watch History Sync: Concurrent progress updates sent from multiple tabs or during rapid seeking.

- Conflict & Retry Policies:

- Unique Constraint Races (P2002): Zero retries. Catch the error in the application layer and return success ({ success: true, duplicate: true }).

- Worker Pickup: Prevent lock contention entirely by querying with

```sql
SELECT id FROM "Video" WHERE status = 'PENDING' ORDER BY created_at ASC LIMIT 1 FOR UPDATE SKIP LOCKED
```

- If another transaction holds the row, the worker skips it immediately.

- How Lock Waits Become Visible: Default PostgreSQL configurations allow transactions to wait on locks indefinitely, creating hung requests that exhaust the Next.js connection pool. With lock_timeout = '3s', a blocked transaction aborts after 3,000 ms, raising: ERROR: canceling statement due to lock timeout. This surfaces in application logs with the associated requestId and triggers an immediate HTTP 500 response, preventing hung requests from choking the pool.

- Cost: $0 (database configuration change in postgresql.conf).

- Trigger for Revisiting: Introducing multi-step financial, billing, or inventory transactions that require Repeatable Read or Serializable isolation.

## 5. Silent Failures (Success Masks Failure)

- Decision: Enforce defensive post-condition assertions across four critical write boundaries, throwing immediate errors when underlying systems report success without applying changes.

- Reason: Standard library calls, bulk database operations, and external utilities frequently exit with code 0 or return generic success responses even when zero rows were updated or generated assets are corrupted.

| Operation | What Silent Failure Looks Like | Assertive Guard & Execution Location |
| --- | --- | --- |
| Prisma Record Update | `prisma.video.updateMany` finds no matching ID; returns `{ count: 0 }` with HTTP 200. | Check `if (result.count === 0) throw new NotFoundError();` inside the Server Action. |
| FFmpeg Transcoding | FFmpeg exits with code 0, but output file is 0 bytes or missing video bitstreams. | Assert `fs.existsSync(out) && fs.statSync(out).size > 1024` and verify streams via ffprobe in `scripts/worker.ts` before atomic rename. |
| Database Backup Job | pg_dump writes an empty or truncated file due to disk limits; Restic snapshots it cleanly. | Assert `grep -q "PostgreSQL database dump complete" /backup/postgres.sql` in `scripts/backup-db.sh` before invoking Restic. |
| Watch History Beacon | navigator.sendBeacon returns true (queued in browser), but server drops payload due to an expired session. | Server logs an explicit warning on unauthenticated beacon drops; client verifies session validity on the next hard navigation. |

- Cost: Low ($0, ~20 lines of assertion guards across worker and actions).

- Trigger for Revisiting: Migrating background jobs to an asynchronous framework that includes built-in output validation contracts.

## 6. Postmortem Discipline for a Two-Person Platform

- Decision: Write postmortems strictly for incidents involving permanent data loss or total downtime exceeding 2 hours. Record them using a five-line Markdown template in docs/INCIDENTS.md. Do not write postmortems for transient single-user bugs.

- Reason: Enterprise postmortem templates create unnecessary friction for a 2–3 user platform. However, failing to record major system failures guarantees that the root cause will be forgotten when the same infrastructure edge case recurs six months later.

- The 5-Line Format:

- Date & Duration: 2026-11-11 | 2 hours 15 minutes

- Symptoms: All video streams failed with HTTP 507 Insufficient Storage.

- Root Cause: Worker failed to clean up 1080p staging chunks after aborted upload; disk reached 90%.

- Immediate Fix: Manually purged /media/staging/* and restarted containers.

- Permanent Invariant Added: Added 2-hour staging directory age threshold to hourly host cron cleanup.

- Who Reads It: You (the maintainer) during quarterly drills or prior to performing major host upgrades.

- When It Is Written: Within 24 hours of incident recovery, before closing the terminal session.

- Cost: $0 (~10 minutes per major incident).

- Trigger for Revisiting: The team expands beyond a single maintainer.

## 7. Triage Boundaries: Immediate Action vs. Weekend Maintenance

- Decision: Formalize a two-tier operational triage boundary at the very top of docs/OPERATIONS.md. Incidents falling into Tier 2 are explicitly barred from interrupting weekday work or sleep.

- Reason: Without an explicit written policy, every minor error triggers decision fatigue. A single maintainer quickly burns out if every cosmetic bug, rate-limit edge case, or failed transcode is treated as an emergency.

- The Authoritative Triage Boundary

- Tier 1: Immediately Actionable (Fix within 1 hour / Drop current task):

- Condition: The core platform is completely down or data is actively being corrupted/lost.

- Triggers:

- Site returns 502/504 or connection refused for all incoming traffic (Caddy or Next.js down).

- PostgreSQL container crashed or trapped in a restart loop (WAL exhaustion).

- Host disk capacity alert fires at $\ge 85\%$.

- Credential leak or unauthorized user registration detected.

- Tier 2: Weekend Maintenance (Do not interrupt weekday work):

- Condition: Core playback functions; defect is localized, non-destructive, or affects only a single asset.

- Triggers:

- A single video upload failed transcoding (status = 'FAILED').

- Client-side error report regarding a minor layout glitch or unsupported browser version.

- Rate limiter false-positive blocking a single IP.

- Danmaku timestamp synchronization off by 1–2 seconds.

- Routine dependency security notices (pnpm audit) that do not represent active remote exploits.

- Where It Is Written: Locked at the very top of docs/OPERATIONS.md under ## Operational SLA & Incident Triage Thresholds.

- Cost: $0.

- Trigger for Revisiting: The active user base grows beyond personal acquaintances.

## Key Terms

- Beacon API (navigator.sendBeacon): An asynchronous browser interface that queues lightweight diagnostic data over HTTP POST, ensuring the request completes even if the user closes the tab or navigates away.

- Correlation ID (requestId): A unique identifier assigned to an incoming HTTP request at the reverse-proxy layer and passed across all downstream logs, database calls, and client responses to trace execution across components.

- lock_timeout: A PostgreSQL parameter specifying the maximum time a query waits to acquire a table or row lock before aborting and raising an error, preventing deadlocks from hanging the server.

- SKIP LOCKED: A PostgreSQL query clause that instructs the engine to bypass rows currently locked by other transactions, enabling reliable, high-performance job queues without contention.

- Defensive Assertion: A code-level validation check executed immediately after an operation to confirm that the expected state change actually took place on disk or in the database.

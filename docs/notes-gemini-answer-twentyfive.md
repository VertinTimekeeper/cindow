> 第 25 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer25`，创建 2026-11-11 07:17:31，正文于 08:03:37 补齐，id p272）。按正文对齐 `Ask twenty-five` 六问：restic 仓库密码、磁盘写满时 PostgreSQL 的行为、`pg_upgrade`、CSP 去掉 `'unsafe-inline'`、时区、容器重启后的状态恢复。以下为正文忠实转录；被备忘录拍平的代码、配置与日志已还原为代码块，文字逐行未改。

# Answer25

## 1. Restic Repository Password Management

- Decision: Store the Restic repository encryption password in your personal encrypted password manager (e.g., 1Password, Bitwarden) with biometric and hardware-key protection, mirrored onto a physical, printed emergency sheet stored in a secure home location. Provision a single headless copy on the VPS at /opt/cindow/.restic_password (chmod 600, owned by root) strictly for automated backup crons. Do not use third-party cloud escrow services.

- Reason: Restic uses client-side symmetric AES-256 encryption with no backdoor or recovery mechanism. If the password is lost, every snapshot in Backblaze B2 is cryptographically unrecoverable—having multiple snapshot copies is useless without the key. If the only copy lived on the failing VPS, a destroyed VPS volume would permanently lock you out of offsite recovery. A physical, offline paper backup protects against device loss and account lockouts without expanding network attack vectors.

- Cost: $0.

- Trigger for Revisiting: Adding an independent co-maintainer who needs disaster-recovery capabilities without sharing personal vault credentials.

## 2. PostgreSQL 100% Disk Exhaustion and Crash Recovery

- Decision: Enforce hard write-ahead log (WAL) caps in postgresql.conf, pair them with an hourly host-level disk monitoring cron that trips the upload-rejection circuit breaker at 90%, and mandate that recovery be performed strictly by deleting expendable application cache files rather than touching PostgreSQL data directories.

- Reason: When the filesystem reaches 100% capacity, PostgreSQL's WAL writer cannot flush dirty buffers to disk (ENOSPC). The postmaster process panics immediately: `PANIC: could not write to log file: No space left on device`

- The server halts all child backends with SIGQUIT without a clean checkpoint. On restart, the Docker container enters a CrashLoopBackOff: PostgreSQL attempts crash recovery (replaying WAL), which requires allocating temporary buffers and writing commit markers; because the volume is full, recovery fails and exits.

- Two Settings/Monitors That Prevent It:

- PostgreSQL WAL caps in postgresql.conf:

```ini
max_wal_size = 1GB
min_wal_size = 80MB
wal_keep_size = 128MB
temp_file_limit = 500MB
```

- Host-level monitoring cron (/etc/cron.hourly/disk-alert): Evaluates df -P /media; alerts at 85% disk usage, triggers an emergency cleanup of staging directories older than 2 hours, and rejects new uploads with HTTP 507 at 90%.

- Recovery Steps in Order:

- Do not touch /var/lib/postgresql/data or delete files inside pg_wal. Deleting active WAL files causes unrecoverable database corruption.

- Free disk space immediately from expendable host directories:

```bash
rm -rf /var/data/cindow/media/staging/*
docker system prune -f
truncate -s 0 /var/lib/docker/containers/*/*-json.log
```

- Once the filesystem has $\ge 5\%$ free headroom, start the database:

```bash
docker compose up -d postgres
```

- Inspect container logs to verify WAL replay completes cleanly:

```bash
docker compose logs -f postgres
```

- Confirm output displays: database system was not properly shut down; automatic recovery in progress, followed by database system is ready to accept connections.

- Run a test logical dump to confirm table integrity:

```bash
docker compose exec -T postgres pg_dump -U postgres cindow > /dev/null
```

- Cost: $0.

- Trigger for Revisiting: Database relational data size exceeding 10 GB or moving database storage to dynamic block storage volumes.

## 3. PostgreSQL Major Version Upgrades: pg_upgrade vs. Dump/Restore

- Decision: Refuse pg_upgrade entirely on this host. Execute all major PostgreSQL version upgrades (e.g., 16.x to 17.x) using a logical dump and restore (pg_dump -Fc | pg_restore).

- Reason: pg_upgrade is mandatory only when database size exceeds several hundred gigabytes, where logical export/import times would breach strict downtime limits. It does not work within a standard Docker volume without mounting a second data directory:

- The official postgres:17 container image lacks PostgreSQL 16 binaries.

- pg_upgrade requires simultaneous binary access to both the old and new engines, alongside both data directories (--old-datadir and --new-datadir). Running it in Docker requires building a custom multi-stage container housing both major versions. For 2–3 users and under 100 MB of relational data, a logical dump and restore completes in under 10 seconds. Introducing custom dual-engine Docker builds to save 8 seconds of downtime introduces unnecessary operational risk and potential volume corruption.

- Cost: $0 (~10 seconds of planned maintenance downtime).

- Trigger for Revisiting: Database relational data size exceeding 20 GB, where a logical dump/restore takes longer than 15 minutes.

## 4. Eliminating 'unsafe-inline' Under Next.js App Router

- Decision: Generate a cryptographically random nonce per request inside Next.js Middleware, attach it to script-src with 'strict-dynamic', and forward it via request headers to the root layout. Retain 'unsafe-inline' strictly for style-src.

- Reason: Script hashes ('sha256-...') do not work reliably in Next.js App Router because inline bootstrap scripts change dynamically across builds, page chunks, and SSR streaming flushes. A dynamic nonce blocks unauthorized inline injection while allowing Next.js runtime scripts to execute.

- Mechanism:

- Middleware (src/middleware.ts):

```typescript
import { NextResponse } from "next/server"

export function middleware(request: Request) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");

  const csp = `
    default-src 'self';
    script-src 'self' 'nonce-${nonce}' 'strict-dynamic';
    style-src 'self' 'unsafe-inline';
    media-src 'self' blob:;
    connect-src 'self';
    img-src 'self' data: blob:;
    object-src 'none';
    base-uri 'self';
    form-action 'self';
  `.replace(/\s{2,}/g, " ").trim();

  const reqHeaders = new Headers(request.headers);
  reqHeaders.set("x-nonce", nonce);

  const response = NextResponse.next({ request: { headers: reqHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}
```

- Root Layout (src/app/layout.tsx):

```typescript
import { headers } from "next/headers"

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const nonce = headers().get("x-nonce") ?? undefined;
  return (
    <html lang="zh-CN" nonce={nonce}>
      <body>{children}</body>
    </html>
  );
}
```

- Cost in Rendering and Caching: HTML documents can no longer be served as static cached files from Caddy; every page navigation must pass through Node.js SSR to inject a fresh nonce. This adds ~10–20 ms to edge Time to First Byte (TTFB).

- What Breaks First: Any inline script tag rendered without nonce={nonce} will be blocked by the browser. Note that 'unsafe-inline' must remain in style-src; removing it breaks dynamic Tailwind style injection and Next.js CSS chunk loading.

- Cost: Low (~2 hours of implementation and testing).

- Trigger for Revisiting: The application transitions to a static export (SSG) architecture backed by an external API.

## 5. Time Handling, Timezones, and Relative Offsets

- Decision: Store all database timestamps as TIMESTAMPTZ (DateTime in Prisma). Format API dates strictly as UTC ISO-8601 strings ending in Z. Let the browser format display dates locally using Intl.DateTimeFormat. Danmaku timestamps are stored and queried strictly as relative floating-point second offsets (time_sec Float), not wall-clock dates.

- Reason: PostgreSQL's TIMESTAMP WITHOUT TIME ZONE interprets incoming values using the container's local clock setting (TZ). If the server and client reside in different timezones, dates shift. Storing normalized UTC timestamps ensures consistency across backups, logs, and user sessions. Relative offsets decouple danmaku positioning from real-world time.

- Subsystem Specifications:

- Comments: Stored as TIMESTAMPTZ (createdAt). Ordered chronologically by wall-clock time: ORDER BY created_at DESC.

- Danmaku: Stored as a floating-point offset from video start (time_sec, e.g., 124.50). Ordered strictly by timeline position: ORDER BY time_sec ASC.

- Backup Filenames: UTC strings with trailing Z: backup_postgres_2026-11-11T000000Z.sql.

- Structured Log Lines: Emitted in UTC ISO-8601: {"timestamp": "2026-11-11T00:00:00.123Z", ...}.

- Where a Wrong Choice Shows Up First:

- Comment tree inversion: Using unzoned timestamps across machines with different system clocks can cause a reply to carry an earlier timestamp than its parent, breaking comment-thread ordering.

- Danmaku timeline breakage: Storing danmaku with a wall-clock timestamp instead of relative seconds makes playback synchronization impossible.

- Cost: $0.

- Trigger for Revisiting: Never. Absolute UTC transport and relative media offsets are permanent architectural rules.

## 6. Container Restart Interruption Matrix

- Decision: Prioritize automated testing of the transcoding worker recovery path. Rely on native client retry loops for uploads and automatic browser reconnections for Server-Sent Events.

- Reason: Uploads and SSE streams are stateless on the host: when a socket drops, client-side retry logic handles reconnection cleanly. Video transcoding is stateful: an interrupted transcode leaves an unmanaged process exit, orphaned temporary files on disk, and a locked database row that will stay stuck in PROCESSING forever without an automated sweeper.

- Cost: Low (~1 hour to write an automated process-kill integration test).

- Trigger for Revisiting: Replacing the database-backed job queue with an external worker framework (e.g., BullMQ or Temporal).

### Interruption Matrix

| Subsystem | Failure Behavior on Restart | Recovery Mechanism | Evidence Location (Column or File) |
|---|---|---|---|
| Transcoding | Process exits mid-run; 720p.tmp.mp4 is left incomplete; row stays in PROCESSING. | Recovers only with a sweep. Heartbeat stops updating. After 3 minutes, the 5-minute sweeper identifies stale last_heartbeat_at, deletes partial .tmp.mp4 files, and resets status to PENDING. | PostgreSQL videos.last_heartbeat_at ($\ge 3\text{ min}$ old) + /media/{videoId}/*.tmp.mp4 on disk. |
| Chunked Uploads | HTTP stream drops; partial chunk write aborts. | Recovers by itself on client retry. Client catches network drop and retries the failed chunk. If the user closes the tab, it recovers via a sweep (sweeper purges staging directory after 24h, or after 2h if disk $\ge 85\%$). | Filesystem: /media/staging/{uploadId}/*.part. |
| Event Streams (SSE) | TCP socket drops; client disconnects. | Recovers by itself immediately. Browser's native EventSource automatically reconnects after 3 seconds, establishing a fresh subscription once the container boots. | Caddy access logs: disconnected connection followed by new 200 OK on /api/videos/[id]/status/stream. |

### Why Test Transcoding First

If an upload drops, the browser UI alerts the user, who can click "Retry." If an SSE connection drops, the browser reconnects automatically. But if the background worker container restarts while transcoding a 1.5 GB file:

- The database record remains permanently locked at status = 'PROCESSING'.

- The user sees an infinite "Processing video..." loading state.

- The incomplete file 720p.tmp.mp4 stays stranded on disk. Verifying that the sweeper cleans up .tmp.mp4 files and resets dead jobs to PENDING is essential to keeping the video pipeline self-healing.

## Key Terms

- **WAL (Write-Ahead Logging):** A data integrity architecture where database modifications are logged and committed to persistent storage before changes are written to the actual data tables.

- **ENOSPC:** A standard operating system error code indicating that a write operation failed because no space remains on the storage device.

- **Crash Recovery:** The automated initialization phase where PostgreSQL replays WAL records from the last valid checkpoint to bring database tables into a consistent, uncorrupted state following an abnormal termination.

- **Dynamic Nonce:** A cryptographically random, single-use token generated per HTTP request, allowing inline <script> tags to run safely under Content Security Policies without using 'unsafe-inline'.

- **TIMESTAMPTZ:** A PostgreSQL column type storing a timestamp normalized internally to UTC, automatically converting to and from client session timezones on read and write.

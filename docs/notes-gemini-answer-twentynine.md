> 第 29 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer29`，创建 2026-11-11 08:11:14，正文于 08:18:16 重写为有效作答，id p283）。按正文对齐 `Ask twenty-nine` 六问：并发上传的队列纪律、部署后旧页面请求已删 chunk、冷启动首屏、索引是否真被使用、值得报警的少数指标、竖屏与超短超长视频。以下为正文忠实转录；被备忘录拆散的 Caddy 片段、TS 监听器、Bash 与 SQL 已还原为代码块，文字逐行未改。上一版「问题原文粘回」已被本版覆盖。

# Answer29

## 1. Queue Discipline and Concurrent Uploads

- Decision: Enforce a strict First-In, First-Out (FIFO) queue with a concurrency limit of exactly 1 (concurrency = 1), processed via PostgreSQL row locking (SELECT id FROM videos WHERE status = 'PENDING' ORDER BY created_at ASC LIMIT 1 FOR UPDATE SKIP LOCKED). Shorter jobs never overtake longer jobs; no priority preemption.

- Reason: On a 1-vCPU host, running two transcoding jobs concurrently splits CPU cycles, doubles memory overhead, and causes high I/O thrashing. This risks triggering the Linux Out-Of-Memory (OOM) killer or degrading active video playback. Because the platform serves only 2–3 trusted users, starvation from an adversarial flood does not exist; the maximum delay behind a 2-hour transcode is roughly 1.5 to 2 hours. Strict FIFO keeps queue mechanics completely transactional without needing a dedicated scheduler.

- What the Waiting Uploader Sees: The studio status for the second video displays QUEUED (e.g., "Queued behind 1 video"). The client polls the status or listens to the Server-Sent Events (SSE) channel; once the first job finishes, the status updates to PROCESSING with a progress indicator.

- Cost: $0 (native SQL transactional semantics).

- Trigger for Revisiting: Upload frequency increases to multiple concurrent videos daily, or users regularly upload long archive clips that block urgent short video shares.

## 2. Client Chunk Mismatches Across Deployments

- Decision: Retain static build artifacts across releases by bind-mounting .next/static to a persistent directory on the host (/var/data/cindow/static_cache), while serving static assets through Caddy with long-term immutable caching headers.

- Reason: Next.js names client-side JavaScript chunks using content hashes (e.g., 842-a1b2c3d4e5f6g7h8.js). If a deployment replaces the container and wipes previous build outputs, an open browser tab navigating to a new route will request old chunk hashes that no longer exist on the server. Without retained static files, Caddy returns HTTP 404, throwing an unhandled ChunkLoadError that freezes client-side navigation.

- Cache Headers for Static Chunks:

```
@static_chunks path /_next/static/*
header @static_chunks Cache-Control "public, max-age=31536000, immutable"
```

- Mitigation Without a Full Reload: Persisting static chunks on the host allows Caddy to serve the old chunk (200 OK) even after the new container is live. The existing client session continues navigating smoothly using its loaded runtime code. If a chunk is truly missing, an unhandled rejection handler intercepts the ChunkLoadError and triggers a fallback page transition:

```typescript
// src/app/providers.tsx
window.addEventListener('unhandledrejection', (event) => {
  if (event.reason?.name === 'ChunkLoadError') {
    event.preventDefault();
    window.location.assign(window.location.href); // Soft fallback navigation
  }
});
```

- Cost: $0 (~50–100 MB of retained disk space across recent builds).

- Trigger for Revisiting: Host disk capacity alerts indicate accumulated static assets require automated pruning.

## 3. Post-Restart Cold Start Mitigation

- Decision: Run an automated, blocking loopback warm-up script inside the deployment pipeline immediately after docker compose up -d, before marking the deployment complete or routing public traffic.

- Reason: A freshly booted container on a 1-vCPU server incurs significant initial latency: the Node.js V8 runtime must parse modules, compile server components, warm Prisma’s database connection pool, and establish Caddy upstream proxy sockets. The first visitor to a cold instance experiences a Time to First Byte (TTFB) spike of 2.5 to 4.5 seconds. Subsequent visits resolve in under 100 ms.

- Smallest Warm-Up Implementation: Append a dual-route warm-up query to the end of your local or remote deploy script:

```bash
# scripts/deploy.sh (tail end)
echo "Warming up application runtime..."
docker compose exec -T app curl -fsS -o /dev/null http://127.0.0.1:3000/
docker compose exec -T app curl -fsS -o /dev/null http://127.0.0.1:3000/api/auth/me
echo "Warm-up complete. Stack is live."
```

- Cost: $0 (~3 to 4 seconds added to deployment script runtime).

- Trigger for Revisiting: SSR route rendering times grow beyond 5 seconds due to heavy database queries or un-indexed joins.

## 4. Index Usage Verification and Silent De-Optimization

- Decision: Verify index usage using EXPLAIN (ANALYZE, BUFFERS) in staging or production with realistic row volumes, and detect silent index dropouts by monitoring cumulative query scan metrics in pg_stat_user_tables.

- Reason: PostgreSQL's query planner is cost-based: on small tables (< 500 rows), the planner deliberately ignores indexes and executes sequential scans (Seq Scan) because reading pages sequentially is faster than traversing an index B-tree. You cannot confirm an index functions as intended without seeding sufficient rows and checking query plan outputs.

- Exact Command:

```bash
docker compose exec -T postgres psql -U postgres -d cindow -c "
  EXPLAIN (ANALYZE, BUFFERS)
  SELECT id, title, created_at
  FROM \"Video\"
  WHERE is_hidden = false AND status = 'COMPLETED'
  ORDER BY created_at DESC, id DESC
  LIMIT 20;
"
```

- What Output Must Contain: Look for Index Scan or Bitmap Index Scan explicitly naming the index:

```
Index Scan using "Video_created_at_id_idx" on "Video" ... (actual time=0.042..0.085 rows=20 ...)
```

- It must not read Seq Scan on Video or contain a separate Sort node.

- Detecting Silent De-Optimization: If a schema change (such as altering a column collation or changing a data type) breaks index compatibility, PostgreSQL falls back to sequential scans without throwing an error. Monitor the index-to-sequential scan ratio using this query:

```sql
SELECT relname, seq_scan, idx_scan
FROM pg_stat_user_tables
WHERE relname = 'Video';
```

- If seq_scan starts climbing rapidly during normal browsing while idx_scan plateaus, the index has stopped matching your queries.

- Cost: $0.

- Trigger for Revisiting: Database table size passes 5,000 rows or query latency increases above 50 ms.

## 5. High-Signal Alerting for a Single Maintainer

- Decision: Configure alerts strictly for four critical, actionable failure states, delivered via a single incoming webhook to a private Telegram or Discord channel. Deliberately ignore all transient compute, memory, and application-level metrics.

- Reason: For a single maintainer running a 2-3 person site, alert fatigue leads to ignored notifications. Metrics like CPU spikes and memory usage are normal on a 1-vCPU box (ffmpeg intentionally uses 100% of the CPU during transcodes, and Linux naturally allocates free RAM to buffer cache). Only alert on issues that require direct human intervention to prevent outages or data loss.

- The Four Actionable Signals:

- Disk Capacity $\ge 85\%$: Filesystem approaching capacity; threatens PostgreSQL stability and in-flight uploads.

- Service Outage $> 2$ minutes: Caddy, Next.js, or PostgreSQL container exited or reporting unhealthy.

- Dead Transcode Worker $> 5$ minutes: A video remains in PROCESSING with no heartbeat updates for over 5 minutes.

- TLS Certificate Expiration $< 14$ days: Caddy automated ACME certificate renewal failed.

- Signals Deliberately Ignored (Noise):

- CPU utilization at 100%: ffmpeg transcoding should use all available cycles.

- RAM usage $> 85\%$: The Linux kernel uses available memory for the page cache.

- Single HTTP 4xx errors: Automated internet crawlers scan public ports continuously; alerting on raw 404s or 401s creates useless noise.

- Cost: $0 (a 20-line bash cron script using curl to a webhook).

- Trigger for Revisiting: Onboarding additional maintainers or opening the platform to public users.

## 6. Edge-Case Media Processing Pipeline

- Decision:

- Vertical Phone Video: Accept and transcode. Use dynamic scale and pad filters (scale='if(gt(a,16/9),720,-2)':'if(gt(a,16/9),-2,720)'). The player renders vertical video with native aspect ratio using CSS object-fit: contain, displaying clean pillarboxing on desktop and filling the screen in mobile portrait mode.

- Audio-Only / Silent Video: Accept and transcode. Detect missing audio streams during ffprobe. If audio is absent, generate a silent stereo AAC track using -f lavfi -i anullsrc=channel_layout=stereo:sample_rate=48000 -shortest. This ensures Safari's AVPlayer receives standard container audio descriptors and avoids playback crashes.

- Clip Shorter Than 1 Second: REFUSE at upload. Sub-second clips break thumbnail extraction at standard timestamps (-ss 00:00:01), skew frame-rate calculations, and cause division-by-zero errors in danmaku timeline mappers. Reject in the upload route with HTTP 422 Unprocessable Entity ("Video must be at least 1 second long").

- File Longer Than 2 Hours: REFUSE at upload. A 2-hour transcode on a 1-vCPU server monopolizes the single worker for 2 to 3 hours, blocking other users and creating high I/O load. Reject in the upload route with HTTP 422 Unprocessable Entity ("Video duration exceeds 2-hour limit").

- Reason: Vertical and silent clips are normal mobile recording formats that can be handled automatically in software. Sub-second and excessively long videos destabilize fixed compute budgets and media timecode logic.

- Cost: Low ($0, ~20 lines of validation and filter logic in scripts/worker.ts).

- Trigger for Revisiting: Upgrading host hardware to a dedicated multi-core server capable of handling long video archives.

## Key Terms

- FIFO (First-In, First-Out): A queue scheduling discipline where tasks are processed strictly in the order they arrive, ensuring fairness without preemption.

- ChunkLoadError: A client-side JavaScript runtime exception thrown by webpack or Next.js when an asynchronous script chunk fails to download from the origin server.

- Cold Start: The performance lag observed during the very first invocation of an application while runtimes boot, caches warm, and connections establish.

- Index De-optimization: When a database query planner stops utilizing an existing index because changes to data volume, collation, or query parameters make sequential table scans cheaper.

- Pillarboxing: The display technique of placing black bars on the left and right sides of an image or video to fit a tall vertical asset onto a wide 16:9 screen without distorting the picture.

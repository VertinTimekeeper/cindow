> 第 36 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer36`，创建 2026-11-11 08:37:42，修改 08:39:46，id p300）。按正文对齐 `Ask thirty-six` 七问：1 GB 机器的 PG 参数、四容器内存与 OOM 优先级、dump/备份/转码争抢、每小时 dump 成本、swap、监控自身开销、一年磁盘增长。以下为正文忠实转录；被备忘录拍平的命令与不等式已还原，文字逐行未改。

# Answer36

## 1. PostgreSQL Tuning for a 1 GB Host

- Decision: Explicitly configure PostgreSQL with shared_buffers = 128MB, work_mem = 4MB, maintenance_work_mem = 32MB, effective_cache_size = 256MB, and max_connections = 20.

- Reason: Default PostgreSQL settings assume either a dedicated server or a legacy desktop. The default max_connections = 100 allows connection overhead and per-query work buffers to exceed physical RAM under load. More critically, the default effective_cache_size = 4GB completely misleads the query planner: it assumes the Linux kernel has gigabytes of page cache available, making it favor memory-heavy index scans over sequential scans on small tables. Capping connections to 20 and shared buffers to 128 MB guarantees PostgreSQL leaves enough breathing room for Next.js, Caddy, and FFmpeg.

- Cost: $0 (~5 lines in docker/postgres/postgresql.conf).

- Trigger for Revisiting: Upgrading the VPS to 2 GB or more of physical RAM.

## 2. Multi-Container Memory Ceilings and OOM Priority

- Decision: Assign hard memory limits in docker-compose.yml across all four containers, set oom_score_adj: 1000 on the transcode worker so the kernel kills it first under memory pressure, and protect PostgreSQL by setting its oom_score_adj: -900.

- Container Allocation Matrix:

- postgres: Limit 256 MB (Reservation: 128 MB)

- caddy: Limit 64 MB (Reservation: 32 MB)

- app (Next.js): Limit 300 MB (Reservation: 150 MB)

- worker (FFmpeg): Limit 350 MB (Reservation: 150 MB)

- Host & Kernel Headroom: ~60–80 MB unallocated.

- Reason: By default, Linux treats all user-space processes equally under memory exhaustion. If Next.js spikes or FFmpeg allocates memory for a complex frame, the kernel's Out-Of-Memory (OOM) killer can kill the PostgreSQL process, causing an ungraceful crash and forcing WAL recovery on restart. Marking the worker as the sacrificial process ensures an interrupted transcode drops back to the job queue while keeping the database and web server online.

- Cost: $0.

- Trigger for Revisiting: The Next.js container hits its 300 MB limit and crashes during heavy page SSR or server action bursts.

## 3. Resource Contention: Dumps, Backups, and Transcoding

- Decision: Serialize heavy background tasks using an exclusive file lock (flock /var/lock/cindow-heavy.lock). The hourly database dump and Restic backup wrapper must check this lock; if FFmpeg is transcoding, the backup job waits up to 60 seconds or defers execution to the next interval.

- Reason: On 1 vCPU and a single shared VPS disk, running a transcode, a pg_dump, and a Restic snapshot simultaneously causes catastrophic disk I/O and CPU contention. FFmpeg saturates the single core, pg_dump reads database blocks sequentially, and Restic reads files while computing SHA-256 cryptographic hashes.

- What the User Sees During Unchecked Overlap: Active video streams stall or buffer because the disk cannot service HTTP 206 byte-range reads fast enough. Next.js API requests experience Time to First Byte (TTFB) spikes from 40 ms up to 4–6 seconds, and open Server-Sent Events (SSE) connections drop with gateway timeout errors.

- Cost: $0 (~10 lines of bash wrapping the cron commands with flock).

- Trigger for Revisiting: Moving compute off a single-core VPS to a multi-core instance with dedicated I/O channels.

## 4. Hourly Database Dump Overhead

- Decision: Retain hourly logical pg_dump backups pushed to local storage and Restic; do not implement physical WAL streaming or block-level replication.

- Reason: For 2–3 users, the entire database across all tables is under 5 MB. Running pg_dump -U postgres cindow | gzip consumes less than 1% CPU for roughly 150–250 milliseconds and writes a tiny file to disk. Introducing WAL continuous archiving tools (such as pgBackRest or WAL-G) requires keeping background daemons in memory and consuming disk space for WAL segment archives—costing more resources than the dump itself.

- Cost: Negligible (~0.2 seconds of CPU once per hour).

- Threshold Where the Answer Changes: 10 GB of data or ~5 million rows. At that scale, pg_dump takes over 2 minutes, locks memory pages, evicts the filesystem cache, and forces a transition to physical WAL archiving.

## 5. Host Swap Allocation

- Decision: Enable a 2 GB swapfile (/swapfile) on the VPS host with vm.swappiness = 10.

- Reason: The traditional database advice to disable swap assumes large dedicated servers where paging query memory destroys sub-millisecond latency SLAs. On a 1 GB shared host, running with zero swap is a critical vulnerability. Any momentary allocation spike—such as an un-indexed query joining comments alongside a concurrent image upload—instantly trips an uncatchable kernel SIGKILL. With a small, low-swappiness swapfile, the kernel pages out idle, cold processes (like Caddy idle buffers or sleeping shell sessions) to handle temporary memory bursts, gracefully degrading performance for a second rather than crashing the stack.

- Cost: 2 GB of VPS disk space.

- Trigger for Revisiting: The host experiences persistent swap thrashing (swap usage permanently > 500 MB with constant I/O wait).

## 6. Low-Overhead Observability

- Decision: Run a single zero-daemon, 20-line bash script via cron every 5 minutes (scripts/health-check.sh) that evaluates three local metrics and pings a webhook only upon failure. Deliberately refuse all external monitoring agents.

- Reason: Running a standard observability stack (Prometheus, Node Exporter, Grafana, or a Datadog/New Relic agent) consumes between 150 MB and 400 MB of RAM—taking anywhere from 15% to 40% of this machine's entire memory budget just to measure that it is running out of memory.

- The Smallest Set That Detects Failure:

- Disk Capacity Check:

```bash
df -P / | tail -1 | awk '{print $5}'
```

$\ge 85\%$.

- Available Memory Check:

```bash
free -m | awk '/Mem:/ {print $7}'
```

$< 60\text{ MB}$.

- Docker Container Status:

```bash
docker compose ps --filter "status=restarting" -q
```

or checking for exited core containers.

- Cost: $0 (~5 MB memory used during the 1-second cron execution).

- Trigger for Revisiting: Adding external servers or running multi-node clusters.

## 7. Disk Space Exhaustion Profile

- Decision: Cap Docker container logs first by enforcing a strict global logging policy in /etc/docker/daemon.json (max-size: 10m, max-file: 3), backed by an hourly staging directory sweep.

- Annual Growth by Source:

- Transcoded Video Library (/var/data/cindow/media): 15–30 GB/year (assuming 2–3 users upload 10–15 short-to-medium clips monthly).

- Unconstrained Docker Logs: 5–15 GB/year if unmanaged, easily filling the remaining disk.

- PostgreSQL Data & WAL Logs: 500 MB–1 GB/year (mostly indices, danmaku rows, and watch history).

- Dangling Docker Build Cache: 2–5 GB over multiple releases.

- Why Container Logs Are Capped First: Media growth is tied directly to deliberate user actions (uploading a video) and is naturally constrained by personal upload limits. Docker container stdout/stderr logs, by contrast, grow automatically and silently. A single chatty client polling an endpoint, an unhandled warning loop, or Caddy access traces can generate gigabytes of flat JSON log files inside /var/lib/docker/containers/, exhausting the disk without any user activity.

- Cost: $0.

- Trigger for Revisiting: Video library approaches 85% of total VPS disk capacity, initiating the planned migration to Backblaze B2 object storage.

## Key Terms

- shared_buffers: The PostgreSQL configuration setting determining how much dedicated physical memory the database uses to cache shared table data pages and indices.

- effective_cache_size: An advisory setting that tells the PostgreSQL query optimizer how much memory is available in the Linux kernel page cache, directly influencing whether it picks an index scan or a sequential scan.

- oom_score_adj: A Linux kernel parameter (-1000 to 1000) that adjusts a process's likelihood of being terminated by the Out-Of-Memory killer when physical memory runs out.

- flock: A Linux utility and system call used to acquire an advisory lock on a file, preventing two scripts or scheduled jobs from running concurrently.

- Swap Thrashing: A severe performance state where physical memory is completely exhausted, forcing the operating system to continuously move data back and forth between RAM and disk swap space, locking up CPU and I/O.

> 第 54 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `answer54`，创建 2026-11-11 09:23:23，修改 09:23:35，id p341；标题为小写 `answer54`）。以下忠实转录，仅把被备忘录拍平的 Bash 片段还原为代码块，文字逐行未改。

# answer54

### 1. Ordered Migration Sequence and Point of No Return

- Decision: Execute the move in seven strict sequential steps, establishing the moment the target database accepts its first write as the definitive point of no return.

- The Migration Steps:

- Prep Phase (T-48h): Lower DNS A/AAAA record TTL to 300 seconds (5 minutes).

- Provisioning: Spin up the new VPS, install Docker/Compose, pull application images, and copy .env.production.

- Initial Media Sync: Run an initial live rsync of /var/data/cindow/media/ to the new VPS while the old site remains active.

- Maintenance Window: Place the old host in read-only mode by swapping Caddy's configuration to return a lightweight maintenance page for writes (or stopping the app container).

- Final Delta Sync: Export PostgreSQL via pg_dump, copy the dump file to the target host, and run a final delta rsync of media files to capture any uploads made during step 3.

- Target Activation: Import the database dump, launch the target Docker stack, and verify playback on 127.0.0.1:3000.

- DNS Cutover: Point the domain's A/AAAA records to the new VPS IP address.

- The Point of No Return: Step 6/7, once the target database is set to read-write and users submit fresh data (a view count, danmaku comment, or upload). Prior to this moment, rolling back is trivial—you simply leave DNS pointed at the old server. Once new records commit to the new database, going back requires writing custom SQL delta reconcilers to backport data to the old server without overwriting IDs.

- Cost: $0.

- Trigger for Revisiting: Moving to a multi-region active-active database cluster where writes are replicated in real time across multiple cloud hosts.

### 2. Zero-Downtime DNS Cutover and Viewer Experience

- Decision: Lower DNS TTL to 300 seconds (5 minutes) 48 to 72 hours prior to migration. Once DNS is changed, keep the old VPS running Caddy as an HTTP reverse-proxy forwarding inbound traffic directly to the new VPS IP for 48 hours.

- Reason: Recursive DNS resolvers across global and domestic ISPs honor cached records arbitrarily, with some resolvers ignoring low TTLs for up to 24 hours. If the old VPS immediately shuts down, visitors with stale DNS caches hit connection timeouts. Leaving Caddy alive on the old host to proxy traffic to the new server guarantees zero downtime regardless of resolver lag.

- What Viewers Experience:

- Active Playback: Uninterrupted. Browsers hold 15–30 seconds of forward video buffer in memory; the sub-second proxy cutover is completely unnoticeable.

- Site Browsing: Loads seamlessly, routed through either the direct new IP or the old host's reverse proxy.

- Uploads/Writes: If attempted during the 60-second database dump window, the user sees an honest status notice: "System maintenance in progress. Writes resume in 1 minute."

- Cost: ~$0.30 (pro-rated cost of running the old VPS for an extra 48 hours).

- Trigger for Revisiting: The old VPS provider terminates service abruptly or experiences a physical hardware failure, preventing proxy pass-through.

### 3. Database Migration, Version Parity, and Completeness Checks

- Decision: Export the database as a plain-text logical SQL dump using pg_dump --clean --if-exists --no-owner --no-privileges -d cindow | gzip > db_migration.sql.gz. Pin the target PostgreSQL container to the identical Docker image tag (postgres:16-alpine).

- Version Mismatch Risk: Moving between major PostgreSQL versions (e.g., PG 16 to PG 17) or different underlying OS C-libraries (glibc on Debian vs. musl on Alpine) can corrupt binary dumps (-Fc) and alter collation orders on text search indexes. A plain-text SQL dump using --no-owner generates standard DDL and DML statements that execute cleanly across minor and major release boundaries without binary incompatibilities.

- The Check That Proves Completeness: Run scripts/verify-migration.sh to compare row counts table-by-table between both instances:

```bash
#!/usr/bin/env bash
set -eo pipefail

for table in User Video Comment Danmaku WatchHistory VideoLike; do
  OLD_COUNT=$(docker compose exec -T postgres psql -U postgres -d cindow -t -c "SELECT COUNT(*) FROM \"$table\"")
  NEW_COUNT=$(ssh target "docker compose exec -T postgres psql -U postgres -d cindow -t -c 'SELECT COUNT(*) FROM \"$table\"'")

  if [ "$OLD_COUNT" != "$NEW_COUNT" ]; then
    echo "[ERROR] Mismatch on table $table: Old=$OLD_COUNT, New=$NEW_COUNT"
    exit 1
  fi
done

ssh target "docker compose run --rm app npx prisma migrate status"

echo "[PASS] Database copy is complete and verified."
```

- Cost: $0 (takes ~3 seconds to execute).

- Trigger for Revisiting: Database size exceeds 10 GB, making logical plain-text dumps slower than physical block-level streaming tools (such as pgBackRest).

### 4. Media Migration Strategy: Copy vs. Re-upload

- Decision: Copy all pre-transcoded video and image assets server-to-server using rsync -avzP -e ssh /var/data/cindow/media/ target:/var/data/cindow/media/. Never re-upload or re-encode from original files.

- Volume and Duration on This Link:

- Volume: 20–40 GB across the entire platform.

- Duration: Direct datacenter-to-datacenter transfer over a standard 100–300 Mbps cloud link completes in 15 to 30 minutes for the initial pass. The final cutover delta pass transfers only newly written files and takes less than 30 seconds.

- Reason: Re-encoding 30 GB of raw H.264 video on a single-core VPS would pin the CPU at 100% for roughly 36 to 48 hours, blocking incoming traffic and risking Out-Of-Memory process crashes. The existing .mp4 and .webp files on disk are already validated, optimized, and ready for web delivery.

- Cost: $0 (included within standard VPS monthly bandwidth quotas).

- Trigger for Revisiting: Total media library exceeds 200 GB, making direct cloud object storage sync tools (rclone to Backblaze B2) more practical than direct server-to-server disk transfers.

### 5. Personal Content Export Specifications

- Decision: Package a user's data into a single, downloadable .zip archive containing their processed media files, subtitle tracks, and an open-standard metadata.json paired with a human-readable archive.md.

- Export Contents:

- Media: Highest-available web-ready MP4 files (720p.mp4) and original .vtt subtitle files.

- Metadata (archive.json & archive.md): An itemized list of all authored videos (title, description, upload date, view count, like count), all comments posted across the site with original context URLs, and a timestamped log of all authored danmaku.

- Who Can Request It: The authenticated account owner directly from /settings/export, or the platform administrator via CLI (scripts/export-user-data.ts --userId=<id>).

- Format That Opens in Five Years:

- Video: H.264 Baseline/Main Profile MP4 with AAC audio (yuv420p pixel format).

- Subtitles: WebVTT (.vtt) plain text.

- Metadata: UTF-8 Plain Text (.md) and JSON (.json).

- These are open, royalty-free, standardized formats supported natively by all operating systems without specialized software or custom runtimes.

- Cost: $0 (~60 lines of script using native Node.js stream-archiving tools).

- Trigger for Revisiting: An individual user's export archive exceeds 5 GB, requiring chunked downloads or temporary direct cloud download links.

### 6. System Portability and Inherent Lock-in

- Decision: Treat the Domain Name's network routing and IP reputation as the only sticky component; keep the storage layer, session storage, and media signing entirely vendor-agnostic and self-contained.

- Component Portability Analysis:

- Storage Layer (Fully Portable): Media files live in standard POSIX filesystem folders (/media/{videoId}/), and backups use standard S3-compatible APIs. Moving storage is a matter of running standard Unix rsync or S3 bucket cloning.

- Session Table (Fully Portable): Sessions are stored as simple relational rows in PostgreSQL. Copying the database preserves active user logins seamlessly. Even if wiped, users merely log in once on the new host.

- Signed URLs (Fully Portable): Cindow's HMAC-SHA256 signature scheme is implemented with ~20 lines of native Node.js crypto primitives. Copying MEDIA_SIGNING_SECRET into the new host's .env ensures all active signed links validate without modification.

- The Real Lock-in (Domain IP & Cross-Border Routing): Offshore VPS IP addresses routed to mainland China face unpredictable latency, packet loss, and firewall filtering. Finding a new VPS hosting provider with clean routing, low packet loss, and zero IP blacklisting is significantly harder than moving the software and database stack.

- Cost: $0.

- Trigger for Revisiting: Integrating proprietary platform services (like AWS KMS, Cloudflare Workers, or Google Firebase Auth) that replace open code with vendor-specific APIs.

### 7. The Operational Move Rehearsal

- Decision: Rehearse the entire migration process once every 90 days by spinning up an ephemeral cloud instance on an alternate hosting provider (e.g., a temporary Hetzner or DigitalOcean droplet), executing the disaster recovery restore script from the latest Backblaze B2 backup, verifying playback via loopback curl, and tearing the server down within 30 minutes.

- The Rehearsal Script Execution:

```bash
# Run from local workstation during quarterly drill
droplet_id=$(doctl compute droplet create drill-test --region sgp1 --size s-1vcpu-1gb --image docker-20-04 --format ID --no-header)
sleep 45
target_ip=$(doctl compute droplet get "$droplet_id" --format PublicIPv4 --no-header)

ssh root@"$target_ip" "git clone https://github.com/your-repo/cindow.git /opt/cindow && cd /opt/cindow && bash scripts/restore-from-b2.sh"
ssh root@"$target_ip" "curl -fsS -o /dev/null http://127.0.0.1:3000/api/auth/me && echo 'Drill Success!'"

doctl compute droplet delete "$droplet_id" --force
```

- Reason: An unexercised migration plan is an assumption, not a strategy. Testing the restore pipeline on an isolated, foreign server verifies that repository build scripts, Docker images, database restore commands, and offsite B2 credentials work under clean-slate conditions.

- Cost: ~$0.01 per rehearsal (roughly $0.04 per year in pro-rated cloud compute fees).

- Trigger for Revisiting: Total media archive size makes pulling the full dataset from Backblaze B2 during drills take longer than 45 minutes.

### Key Terms

- Delta Sync: A synchronization process that transfers only the specific bytes or files that were modified or created since the previous synchronization run, minimizing bandwidth and cutover time.

- Point of No Return: The specific threshold in an operational procedure after which rolling back to the original state creates more system friction and risk of data loss than continuing forward.

- Collation: The database rules determining how string characters are sorted and compared, which can cause index corruption if migrated between different operating system C-libraries.

- Ephemeral Server: A temporary virtual machine created on demand for a short-lived task (like a build, test, or rehearsal) and destroyed immediately upon completion to avoid recurring costs.

- Logical Dump: A database backup created by exporting human-readable SQL statements (CREATE TABLE, INSERT) rather than copying raw disk blocks, making it highly portable across different database architectures and operating systems.

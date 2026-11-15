> 第 51 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer51`，创建 2026-11-11 09:15:18，修改 09:15:33，id p334）。以下忠实转录，原文使用 `###` 小标题与 `*` 列表、`---` 分隔线，均按原样保留；LaTeX 记号与价格数字逐字未改。

# Answer51

### 1. Current Monthly Cost and Fastest Unattended Growth Line

* **Decision:** Maintain a fixed baseline cost of **$5.00 to $6.00/month**, broken down as:

* VPS (1 vCPU, 1 GB RAM, 25–40 GB NVMe): ~$4.00–$5.00/month.

* Domain Name: ~$1.00/month (amortized from a $10–$12/year registration).

* Backblaze B2 (Offsite Backup): ~$0.05/month (< 10 GB initial footprint).

* Bandwidth Egress: $0.00 (well within the VPS provider's included 1–20 TB monthly quota).

* **Fastest Unattended Growing Line:** **VPS Disk Upgrades.** Without anyone uploading a single new video, Docker container logs (if unrotated), stale build cache layers, and PostgreSQL write-ahead logs (WAL) will silently accumulate on the local disk. Crossing the 85% storage threshold forces an unexpected VPS plan upgrade ($5 $\to$ $10/month) simply to keep the server from halting.

* **Reason:** Compute and domain costs are fixed contracts, and cold B2 backup storage grows only when new data is explicitly backed up. Local disk capacity is the tightest physical constraint on a low-cost VPS and will exhaust itself if background log policies are neglected.

* **Cost:** $5.50/month baseline.

* **Trigger for Revisiting:** VPS provider increases baseline pricing or adds mandatory IPv4 surcharges.

---

### 2. 100 GB Media Footprint and Financial Bottlenecks

* **Decision:** Budget **$6.00 to $11.00/month** total when media hits 100 GB:

* Storage: $5.00–$10.00/month (either an upgraded VPS plan or an attached 100 GB NVMe block storage volume).

* Backup: $0.60/month (100 GB on Backblaze B2 @ $0.006/GB).

* Egress: $0.00 (internal VPS bandwidth quota covers streaming).

* **Which Becomes a Problem First:** **Local VPS Storage.** Cloud providers charge $0.08 to $0.10 per gigabyte per month for attached block storage—roughly 15 times more than cold object storage ($0.006/GB). Long before B2 backup fees or egress overages register on an invoice, expanding local VPS NVMe storage to hold 100 GB doubles or triples the baseline hosting bill.

* **Reason:** Bandwidth and cold object storage are cheap utilities, but low-latency local SSD block storage carries steep provider markups.

* **Cost:** ~$7.00–$11.00/month at 100 GB.

* **Trigger for Revisiting:** Total media library reaches 150 GB, triggering the planned architectural switch from local VPS storage to direct B2 presigned URL streaming.

---

### 3. Edge CDNs and Signed URL Incompatibilities

* **Decision:** **Do not put a CDN or third-party edge proxy in front of media delivery.**

* **Reason:**

1. *Terms of Service Violations:* Free proxy tiers (like Cloudflare's standard service) explicitly forbid heavy video streaming under Section 2.8 of their self-serve Terms of Service. Doing so risks account suspension or forced upgrades to commercial video streaming plans ($5/month per 1,000 minutes).

2. *Signed URL Breakage:* Cindow uses 1-hour quantized HMAC signatures on query parameters (`?expires=...&sig=...`). A caching edge proxy either ignores query parameters—caching the file globally and allowing unauthorized viewers to bypass access controls—or caches per query string, which fragments the cache and yields a 0% cache hit rate for 2–3 friends.

3. *Range Request Instability:* Caching partial HTTP 206 byte ranges over high-latency cross-border links frequently causes buffer drops and connection resets during video seeks.

* **Cost:** $0 avoided (commercial video CDNs cost $10–$50+/month).

* **Trigger for Revisiting:** Active concurrent viewers grow to 20+, saturating VPS network interfaces.

---

### 4. Bandwidth Anomalies and Rapid Detection

* **Decision:** Monitor host network egress locally via `vnstat` and Caddy transfer logs using a daily cron script (`scripts/audit-bandwidth.sh`), sending an immediate alert via Telegram/Signal webhook if daily egress exceeds **20 GB**.

* **Traffic Pattern That Makes Bandwidth the Largest Line:** **A client-side infinite loop or automated scraper.** Specifically, an automated bot hitting video endpoints or a broken mobile player trapped in an infinite retry loop requesting 720p chunks over an unstable cross-border connection. This can burn through hundreds of gigabytes in hours, quickly exhausting the VPS monthly allowance and triggering overage charges ($0.01–$0.02/GB).

* **Catching It Within a Day:** Normal viewing for 2–3 friends consumes roughly 1–2 GB per day (~30–60 GB/month). Alerting on a 20 GB daily spike detects runaway network consumption within 24 hours, preventing bill shock at month-end.

* **Cost:** $0 (~15 lines of bash).

* **Trigger for Revisiting:** Regular legitimate viewing habits exceed 20 GB/day due to daily multi-hour video sessions.

---

### 5. Provider Lock-in and Reversibility

* **Decision:** Treat the **Domain Name** as the hardest decision to reverse; keep the VPS, storage, and DNS fully interchangeable.

* **Lock-in Analysis:**

* *Domain (Hardest):* ICANN mandates a strict 60-day transfer lock following domain registration or contact updates. If your domain gets caught in cross-border SNI filtering, DNS poisoning, or registrar disputes, you cannot quickly move it. Recovering requires buying an entirely new domain, provisioning new TLS certificates, and manually re-distributing URLs to your users.

* *VPS (Trivial):* Zero lock-in. Everything is containerized in Docker Compose. You can `rsync` your data volume to a different cloud provider in 15 minutes, update DNS, and boot the stack with `docker compose up -d`.

* *Storage (Trivial):* Video files sit in standard POSIX folders locally and use standard S3 APIs on Backblaze B2. No vendor-specific SDKs or proprietary formats are used.

* *DNS (Trivial):* Changing DNS providers takes less than 30 minutes by updating nameservers at your registrar.

* **Reason:** Code, database dumps, and video binaries are physical assets under your direct control; a domain name is an external lease governed by registries and cross-border routing firewalls.

* **Cost:** $0.

* **Trigger for Revisiting:** Domain experiences active network interference or registrar policy shifts.

---

### 6. Hard Budget Ceiling and Enforcement Breakers

* **Decision:** Enforce a hard ceiling of **$15/month**. If monthly projected costs cross $15, the application automatically disables the upload route (returning HTTP 507 Insufficient Storage), pauses background worker transcoding, and alerts the maintainer via webhook.

* **Who Is Told and What They See:**

* *The Maintainer:* Receives an immediate high-priority alert via Telegram/Signal: `[ALERT] Monthly budget threshold reached ($15.00). Ingestion disabled.`

* *The Other User:* Sees a clear, non-technical banner in `/studio`: *"Uploads are temporarily paused because the platform reached its monthly storage/bandwidth ceiling. Existing videos remain playable."*

* **Reason:** For a private project among friends, self-hosting only makes sense if operating costs remain predictable. An automated circuit breaker stops runaway storage expansion or bandwidth leaks from hitting your personal credit card, keeping existing playback online while halting expensive write operations.

* **Cost:** $0 (~10 lines of quota-checking logic in the upload handler).

* **Trigger for Revisiting:** The users agree to chip in to fund a higher monthly infrastructure tier.

---

### 7. Emergency Cost Reductions and User Impact

* **Decision:** If the bill doubles, immediately **delete the master upload (`original.mp4`) as soon as transcoding finishes, and transcode only to 720p (disabling the 480p rendition entirely).**

* **Reason:** Keeping `original.mp4`, `720p.mp4`, and `480p.mp4` on disk means storing three separate copies of every single video. Deleting the uncompressed source file once the web-ready 720p stream is verified frees up **40% to 50% of total disk space immediately**, preventing the need to buy extra VPS block storage.

* **What It Costs the Two Users:**

* *Day-to-day playback:* Zero change. Both users continue streaming 720p videos without interruption.

* *Downside 1:* Without the raw master file, you cannot re-encode the video in the future if you change codecs or resolutions.

* *Downside 2:* Viewers on poor mobile connections lose the option to manually downgrade to 480p to conserve cellular data.

* **Cost:** $0 (instantly reclaims up to half of the media volume).

* **Trigger for Revisiting:** Users set up a home drive or local hard disk to archive original master files offline.

---

### Key Terms

* **ICANN 60-Day Lock:** A mandatory transfer restriction imposed by ICANN preventing domain transfers between different registrars within 60 days of registration or registrant information changes.

* **Block Storage:** Network-attached virtual disk space provided by cloud hosts, charged at a flat monthly rate per gigabyte and typically much more expensive than object storage.

* **Egress Over-Quota Fee:** Extra bandwidth charges billed by a hosting provider when outgoing data transfer exceeds the monthly limit included with the VPS plan.

* **Infrastructure Circuit Breaker:** An automated safeguard that temporarily halts expensive operations (such as file uploads or transcodes) when system or cost limits are crossed.

* **Quantized Caching:** A technique that rounds dynamic values (like signature timestamps) into discrete time intervals, allowing resources to be safely cached without bypassing access expiration rules.

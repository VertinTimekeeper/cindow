> 第 27 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer 27`，创建 2026-11-11 07:52:50，修改 07:52:59，id p276）。按正文对齐 `Ask twenty-seven` 六问：SIGTERM 优雅重启、B2 账号级故障、iPhone 全屏、依赖补丁节奏、时钟漂移、数据导出路径。以下为正文忠实转录，文字逐行未改。

# Answer 27

## 1. In-Flight Deploy Interruption and Graceful Shutdown

- Decision: Configure stop_grace_period: 30s in docker-compose.yml for the web app, trap SIGTERM in the Next.js process to close listening sockets and terminate Server-Sent Events (SSE) connections with an explicit retry payload, and give the background transcode worker an isolated stop_grace_period: 60s.

- Reason: By default, Docker sends SIGTERM and abruptly kills containers after 10 seconds with SIGKILL. This severs in-flight HTTP 206 range requests mid-chunk and drops SSE streams without closing frames, causing browser console errors. With a 30-second drain:

- Next.js finishes serving current range chunks.

- SSE endpoints push a final comment frame (retry: 3000\n\n) and close gracefully, signaling the browser to reconnect in 3 seconds without raising connection errors.

- The separate transcode worker traps SIGTERM, unlinks any .tmp.mp4 file currently being written, and exits cleanly so the job sweeper can re-queue it.

- What the User Sees: If watching a video, the user sees nothing—the browser's 15–30 second media buffer masks the restart completely. If scrubbing or loading a new page at the exact second of the restart, the user sees a 1–2 second spinner while Caddy holds the request and routes it to the newly booted container.

- Cost: $0 (~15 lines of code in Compose and shutdown hooks).

- Trigger for Revisiting: Moving to a zero-downtime rolling deployment architecture (such as blue-green containers behind Caddy).

## 2. Single Backblaze B2 Account and Secondary Backup Copies

- Decision: Keep Backblaze B2 as the primary automated cloud backup target, but pull an encrypted local replica to your MacBook once a month during your scheduled maintenance routine using restic copy or local sync. Do not pay for a second cloud provider.

- Reason: Relying entirely on a single cloud vendor creates a single point of failure: account suspension, billing failures, or credential lockouts freeze both your live backups and historical snapshots. At a scale of 50–100 GB, mirroring the deduplicated, encrypted Restic repository to your personal MacBook drive costs nothing, takes about 10–15 minutes, and completes the 3-2-1 backup rule (3 copies, 2 different media types, 1 offsite) without another monthly subscription.

- Cost: $0 (uses existing laptop disk space).

- Trigger for Revisiting: Total media archive volume exceeding 150 GB, where local MacBook storage headroom becomes constrained.

## 3. iOS Safari Fullscreen, Custom Controls, and Danmaku

- Decision: Implement a CSS-driven "pseudo-fullscreen" layout (forcing the player container to position: fixed; inset: 0; width: 100vw; height: 100dvh; z-index: 9999 with playsinline enabled on <video>), while offering a dedicated secondary button to enter native iOS fullscreen via <video>.webkitEnterFullscreen().

- Reason: iPhone Safari does not support the standard HTML5 Fullscreen API (element.requestFullscreen()) on arbitrary DOM elements (unlike iPadOS and macOS). The only way to trigger hardware fullscreen on an iPhone is calling webkitEnterFullscreen() directly on the <video> tag. Doing so hands rendering over to iOS's native AVPlayer interface, which completely strips away the DOM overlay and makes danmaku invisible. A CSS pseudo-fullscreen view keeps the video inline, allowing the HTML/CSS danmaku layer and custom controls to function normally in landscape orientation.

- Cost: Low (~2 hours of CSS styling and viewport orientation handling).

- Trigger for Revisiting: Apple adding support for the standard HTML5 Fullscreen API for arbitrary DOM elements in iOS Safari.

## 4. Dependency Lifecycle, Patching Cadence, and Supply Chain Auditing

- Decision: Apply patch and minor dependency updates manually once a month during maintenance using pnpm update --interactive. Pin exact package versions in package.json, commit lockfile changes, run pnpm audit before local pushes, and refuse all unattended automated upgrades.

- Reason: Next.js App Router and Prisma frequently introduce breaking behavioral changes in minor releases (such as altered caching defaults, server action serialization quirks, or modified query generation). An unattended automatic upgrade on a single-maintainer VPS risks breaking production silently while you sleep. Running pnpm audit locally and reviewing lockfile diffs catches known CVEs and malicious supply-chain package swaps without paying for commercial vulnerability scanners.

- Cost of Unattended Major Upgrade: A broken production deployment requiring 2–4 hours of emergency rollbacks, schema reconciliations, or code refactoring.

- Cost: $0 (~30 minutes of manual review per month).

- Trigger for Revisiting: A critical, actively exploited zero-day vulnerability disclosed in Next.js, Node.js, or the Linux kernel.

## 5. Clock Drift, Skew Tolerance, and Time Sync

- Decision: Run systemd-timesyncd on the VPS host synchronized to public NTP pools (pool.ntp.org), and enforce strict time checks without adding artificial backward skew tolerance to the HMAC validator.

- Reason:

- TOTP Sensitivity: RFC 6238 TOTP calculates tokens across 30-second steps and checks $\pm 1$ step, tolerating up to $\pm 30$ seconds of clock drift (a 90-second valid window).

- HMAC Sensitivity: Media URLs use a 1-hour bucket and a 5-hour TTL ($TTL = 18,000\text{ s}$). A few seconds or minutes of drift has zero impact on signature validity during active playback.

- VPS Suspend/Resume: If a VPS hypervisor migrates or suspends an instance, the system clock can jump. systemd-timesyncd detects the step change and snaps the clock back into sync via NTP within seconds.

- Cost: $0 (built into Ubuntu/Debian).

- Trigger for Revisiting: Running the VPS on a hypervisor with chronic clock drift issues or in an environment without outbound UDP port 123 (NTP) access.

## 6. Exit Path and Provider Migration

- Decision: Standardize the platform exit strategy on a single portable archive: database records export via PostgreSQL custom binary format (pg_dump -Fc), while media files transfer directly from the existing Backblaze B2 repository to the new host using restic restore. Write a one-click export script (scripts/export-all.sh).

- Reason: A pg_dump -Fc archive is compressed, self-contained, and version-flexible, allowing clean restores across different PostgreSQL versions and platforms. Pulling media directly from Backblaze B2 to the new VPS over a high-speed data center link avoids choking your home internet connection.

- What Makes It Harder Than It Looks:

- Network Transfer Duration: Transferring 50–100 GB between VPS hosts or from B2 still takes 30–60 minutes, during which writes must be frozen to prevent database drift.

- Filesystem Ownership Alignment: Moving to a different host OS or non-Docker environment requires matching UID/GID permissions (Node's 1000:1000), or uploads will fail with EACCES permission errors immediately after migration.

- DNS and TLS Propagation: Switching IP addresses requires waiting for DNS TTL expiration and Caddy ACME certificate issuance, resulting in a brief 1–5 minute HTTPS transition window.

- Cost: $0 (~30 minutes to write and test the export script).

- Trigger for Revisiting: Deciding to decommission the VPS or migrate to an alternate hosting provider.

## Key Terms

- **SIGTERM vs. SIGKILL:** SIGTERM is a polite operating system signal asking a process to clean up resources and shut down; SIGKILL is an immediate, uncatchable termination executed by the kernel that halts the process instantly.

- **3-2-1 Backup Rule:** A foundational disaster recovery principle requiring 3 total copies of your data on 2 different storage media types, with at least 1 copy kept offsite.

- **CSS Pseudo-Fullscreen:** A technique using absolute/fixed CSS positioning to expand an HTML element to cover the entire browser viewport without triggering the native browser or OS fullscreen interface.

- **Lockfile (pnpm-lock.yaml):** A cryptographically signed manifest pinning the exact versions, integrity hashes, and dependency trees of every installed package to prevent unexpected changes during builds.

- **NTP (Network Time Protocol):** A networking protocol used to synchronize computer clocks over packet-switched, variable-latency data networks to within milliseconds of UTC.

# Answer 8

## 1. Monthly Prune Without CI (MacBook + VPS)

**Concrete Mechanism:** Set up a persistent user job on your MacBook using macOS's built-in **launchd**. Unlike a plain cron job, **launchd** catches up and runs if your laptop was asleep at the scheduled time.

1. Store the full-access B2 credentials and Restic password in a secure .env file on your Mac (e.g., ~/.config/restic/b2-admin.env, set to chmod 600).
2. Write a minimal shell script (prune.sh) that sources those variables, runs the maintenance commands, and sends a native macOS notification:

```bash
#!/usr/bin/env bash
set -eo pipefail
source ~/.config/restic/b2-admin.env

restic forget --keep-daily 7 --keep-weekly 4 --prune
restic check --read-data-subset=5%

osascript -e 'display notification "Restic monthly prune succeeded" with title "Cindow Backup"'
```

3. Create a launchd plist at ~/Library/LaunchAgents/com.cindow.prune.plist configured with StartCalendarInterval (e.g., Day: 1, Hour: 12) so it executes on the first of every month whenever the laptop is open.

**The Forcing Function:** Automate the notification on failure: append an error trap that fires a persistent alert if the script exits with a non-zero code. If you prefer manual confirmation, place a recurring monthly event on your personal calendar with an alarm.

**Safety Property Lost vs. CI:**

- **Execution Guarantee:** A cloud runner runs on schedule 100% of the time. If your MacBook is powered off, out of battery, or without an internet connection for days, the maintenance job simply stalls.
- **Decoupled Credential Isolation:** If your personal MacBook is ever stolen, lost, or compromised with desktop malware, the delete-capable B2 master key stored on its disk is vulnerable. CI isolates that key inside an ephemeral container that only exists for two minutes each month.

## 2. Restic Command Semantics and Sequence

You are completely correct: **`--keep-*`** retention policies belong strictly to **`restic forget`**. Running **`restic prune --keep-daily 7`** is invalid syntax.

- forget evaluates your snapshot history, compares it against your retention rules, and removes old snapshot metadata objects.
- prune scans the repository's underlying data pack files, repacks partially used containers, and physically issues delete requests to B2 for unreferenced chunks.

| Step | Command | Key Required |
|------|---------|--------------|
| 1 | restic forget --keep-daily 7 --keep-weekly 4 | Deletable Key (DeleteObject) |
| 2 | restic prune | Deletable Key (DeleteObject) |
| 3 | restic check --read-data-subset=5% | Deletable or Read-Only Key |

*(Note: You can combine steps 1 and 2 by running **`restic forget --keep-daily 7 --keep-weekly 4 --prune`**, which does the exact same thing in a single pass).*

## 3. HTTP 206 Caching and Signed URLs

**Header Requirements:**

- Cache-Control: private, max-age=21600 (match your token TTL, e.g., 6 hours). You must use private because access is authenticated, preventing intermediate proxies from storing chunks. You must use max-age rather than no-store so the browser's internal disk/memory cache retains byte ranges, allowing the user to scrub backward or replay without downloading identical frames again.
- **Vary Header:** Drop Vary: Cookie entirely. Since the request is authorized by the query string signature, cookie headers do not alter the response. You do not need Vary: Range either; HTTP/1.1-compliant client caches index range requests natively using the URL and ETag.

**Query String Impact on Range Requests:** The query string does **not** interfere with range requests during an active viewing session. The browser treats the full request URI (path + query string) as the primary cache key. Every range request sent by the video player carries the exact same **`?expires=...&sig=...`**, so chunks resolve against the same cache entry.

**The Cache-Busting Trap:** If your backend generates a unique timestamp (**`Date.now() + TTL`**) on every single page render, reloading the page will yield a new signature. The browser will see a new URL and discard its cached chunks.

- **Fix:** **Quantize expiration timestamps.** Round the expires parameter up to the nearest 1-hour or 4-hour interval (e.g., Math.ceil(Date.now() / 3600000) * 3600000 + TTL). Every page load within that block yields the exact same signed URL, preserving the client cache across page navigations.

## 4. Transcoding Window and Fallback Video

**What the UI Should Do:** Do not mount an HTML5 **`<video>`** element if the media is not ready.

- If video.status === 'PROCESSING', render a designated placeholder state (e.g., an animated skeleton loader or "Video is currently processing" card).
- Use client-side polling (e.g., an SWR hook or a simple setInterval checking /api/videos/:id/status every 5 seconds).
- Only mount the player once the status flips to COMPLETED and valid signed URLs for the transcoded renditions are provided.

**Why Serving `original.mp4` as a Fallback is a Trap:**

1. **Container Metadata and Timeline Desync:** The browser initializes its playback engine and danmaku synchronization engine against the moov atom (duration, sample rate, timeline offsets) of original.mp4. When you swap the underlying source to 720p.mp4, the duration, keyframe placements, and audio sample timings drift.
2. **Byte-Range and ETag Corruption:** If the file swapped in place behind the same URL, the browser's cached byte ranges for original.mp4 would clash with the byte ranges of 720p.mp4. If a user scrubs backwards, the player requests bytes based on the new file but splices them against old cached chunks, causing immediate decoder stalls or visual artifacting.
3. **Client Incompatibility:** original.mp4 might be an arbitrary raw container (e.g., 4K HEVC with high bitrates) that mobile browsers or poor network connections cannot decode smoothly. Transcoding standardizes the codec profile specifically to prevent this.

## 5. Threat Model: Compromised VPS (Reverse Vector)

If an attacker gains root on your VPS, your append-only B2 key prevents them from wiping existing remote snapshots. However, they can delete local video files and drop the Postgres database.

- **RPO (Recovery Point Objective / Data Loss Window):** Up to **24 hours**. Any videos uploaded, comments posted, or danmaku sent between the last midnight backup and the breach are permanently gone.
- **RTO (Recovery Time Objective / Downtime):** Approximately **30 to 60 minutes**. This consists of provisioning a fresh VPS instance (10 min), pulling your Docker images (5 min), running restic restore latest for the 50GB media repository and database dump over a 100Mbps–1Gbps link (15–30 min), and running pg_restore (1 min).

**The Single Change to Reduce RPO: Decouple your Postgres backups from media backups and snapshot Postgres hourly.**

Media files change infrequently, but community metadata (comments, danmaku, watch history) is dynamic and impossible to reconstruct. Because a Postgres text dump for 3 users is tiny (a few hundred kilobytes), running an hourly **`pg_dump`** and pushing it to B2 with Restic takes seconds and consumes virtually zero bandwidth or storage.

This single adjustment slashes your metadata **RPO from 24 hours down to ≤ 1 hour** without needing a second machine.

## Key Terms

- **RPO (Recovery Point Objective):** The maximum acceptable age of data that can be lost when an unexpected disaster or system failure occurs (measures lost data).
- **RTO (Recovery Time Objective):** The maximum acceptable length of time that a system can remain offline while restoring operations (measures downtime).
- **moov atom:** The index block within an MP4 container that stores track metadata, duration, frame rates, and sample tables required by players to decode the stream.
- **launchd:** The native macOS daemon manager that handles services, user scripts, and scheduled calendar jobs, running missed jobs automatically once a machine wakes.

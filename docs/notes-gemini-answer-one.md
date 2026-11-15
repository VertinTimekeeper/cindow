## Answer one.

## 1. Evaluation of Concerns from project-brief.en.md

- **1. Single-machine Docker + local disk (Scale)**
  - **Conclusion:** Overthinking.
  - **Reasoning:** A standard VPS SSD is plenty for 2–3 people uploading 720p/480p videos. Network overhead from object storage isn't necessary right now.
  - **Cost:** $0.
  - **Trigger condition:** Disk hits 80% capacity. At that point, mount a block storage volume.
- **2. Synchronous ffmpeg inside Route Handler**
  - **Conclusion:** Real problem.
  - **Reasoning:** Node's event loop won't block if you use spawn, but the HTTP connection will hang open. Browsers (and reverse proxies like Caddy) typically time out at 60–120 seconds, causing uploads to silently fail on the client side while the server keeps churning.
  - **Cost:** Medium (~3 hours to implement a basic worker).
  - **Trigger condition:** Immediate. Fix this before deploying.
- **3. TOTP flow with registration closed**
  - **Conclusion:** Overthinking.
  - **Reasoning:** You don't need Redis. Issue a short-lived (5 min) signed JWT stored in an httpOnly cookie with totp_pending: true. For initial binding, render the secret on the frontend and persist it to the DB only after they successfully verify the first code.
  - **Cost:** Low.
  - **Trigger condition:** When building the auth module.
- **4. Session check on the media route**
  - **Conclusion:** Real problem.
  - **Reasoning:** Safari and iOS are notoriously buggy with cookies on `<video>` range requests. Cookies also ruin cacheability if you ever route through a basic CDN.
  - **Cost:** Low.
  - **Trigger condition:** Immediate. Switch to HMAC-signed URLs (e.g., `/media/{id}?expires=XXX&sig=YYY`) generated on the backend when rendering the watch page.
- **5. Backup for single-machine PG**
  - **Conclusion:** Real problem.
  - **Reasoning:** Local pg_dump is not a backup. If the VPS instance dies or the disk corrupts, you lose the database entirely.
  - **Cost:** ~$1–2/month (S3-compatible storage like Backblaze B2 or Cloudflare R2).
  - **Trigger condition:** Production deployment. Sync dumps off-site daily using a cron job.
- **6. Cross-border access speed**
  - **Conclusion:** Overthinking.
  - **Reasoning:** Video playback relies on throughput, not latency. A 300ms Time To First Byte (TTFB) just delays the video start by a fraction of a second; once the buffer fills, it plays smoothly.
  - **Cost:** $0.
  - **Trigger condition:** Raw throughput drops below ~3 Mbps and videos consistently stall.
- **7. Rate limiting and brute-force protection**
  - **Conclusion:** Real problem.
  - **Reasoning:** Bots will scan your VPS IP within minutes of boot. An in-memory Next.js middleware counter wipes on restart and provides zero OS-level protection.
  - **Cost:** Low (setup time).
  - **Trigger condition:** Exposing the VPS IP to the public internet. You need fail2ban for SSH and Caddy limits for auth endpoints.
- **8. Prisma migrating from SQLite to PG**
  - **Conclusion:** Real problem.
  - **Reasoning:** SQLite's lack of strict types and simulated enums will create friction. Do not carry over SQLite migration history.
  - **Cost:** Low.
  - **Trigger condition:** Initial production setup. Run `prisma migrate dev --name init` on a fresh PG database to create your baseline.

## 2. Top Priority Action

**Fix the synchronous ffmpeg processing.**

If your upload route times out, the media pipeline fails. If no videos get added, there are no media routes to protect, no database worth backing up, and the site fails its primary purpose. Decouple it: write the raw file, insert a status: pending row in Postgres, return a 200 OK to the client, and have a standalone lightweight Node script (worker.js) running on a loop in your Docker setup to execute ffmpeg asynchronously.

## 3. Missed Failure Modes

- **ffmpeg Resource Starvation:** If two users upload simultaneously, multiple ffmpeg processes will spawn and fight for the same CPU cores. This will max out a typical VPS, causing the database to stall and the web server to drop incoming requests. You must limit threads (-threads 1) and run the process with nice to lower its CPU priority.
- **Dirty Reads on Media:** If a user tries to stream a video while ffmpeg is still writing the 720p file, the Range request will read an incomplete file. The browser might throw a decode error and aggressively cache the broken state. Always write to a temporary filename (output.tmp.mp4) and run an atomic rename (mv) only when the transcode completes successfully.
- **OOM via Memory Buffering:** Next.js Route Handlers can default to consuming body streams entirely into memory. If someone uploads a 2GB raw video, the Node process will hit an Out of Memory (OOM) crash before writing to disk. Ensure the upload stream is piped directly to the file system.

## 4. Architecture Assessment

**Obviously Over-engineered:**

- **Redundant counts and root_id:** At a scale of 3 users, Postgres can execute a COUNT() or a recursive CTE on comments in less than a millisecond. Maintaining redundant counts introduces race conditions and requires scheduled fallback jobs. Drop the redundant columns and calculate on the fly.
- **Database Sessions:** For a 3-user app with no clustered servers, looking up a session in the database on every page load is unnecessary. Signed HTTP-only JWT cookies are entirely sufficient.

**Obviously Under-engineered:**

- **File Upload Pipeline:** As noted, handling uploads directly in the Next.js API route without streaming directly to disk and decoupling the heavy processing exposes the entire application to easy DOS (Denial of Service) through normal usage.

**Key Terms**

- **TTFB (Time To First Byte):** The time it takes for a browser to receive the very first piece of data from the server.
- **CTE (Common Table Expression):** A temporary result set in SQL (using the WITH clause) that allows for recursive queries, like fetching nested comment threads cleanly.
- **OOM (Out of Memory):** When a program consumes all available RAM, causing the operating system to forcefully kill the process.
- **nice:** A Linux command used to lower the scheduling priority of a process, preventing background tasks from choking out web servers or databases.

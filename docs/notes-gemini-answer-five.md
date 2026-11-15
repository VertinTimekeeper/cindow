# Answer five.

Here is the engineering breakdown for your video platform, addressing each of your technical questions based on first principles rather than generic preferences.

**1. Database Sessions vs. Signed JWTs**

**The Decision Rule:**

- **Use Database Sessions** when you require immediate, granular state invalidation (e.g., revoking a stolen device, banning a user, or logging out everywhere) and when database read latency/throughput is not a system bottleneck.
- **Use Signed Tokens (JWT)** when database read throughput is a severe bottleneck (e.g., microservices handling tens of thousands of requests per second), and you are willing to accept the security risk of a token remaining valid until its expiration window closes.

**Where your 2–3 user app falls:** You should use **Database Sessions**. At your scale, the database read overhead is zero. The operational simplicity of deleting a row in Postgres vastly outweighs the architectural complexity of implementing a stateless JWT flow correctly.

**What each choice makes hard later:**

- **Revocation & Logout-everywhere:** Trivial with DB sessions (delete the session row(s)). Hard with JWTs (requires deploying Redis to hold a token blacklist, defeating the purpose of being stateless).
- **TOTP Step-up:** Easy with DB sessions (add an is_totp_verified boolean column to the session table; update it once the user passes the challenge). Hard with JWTs (you must issue a short-lived "pre-auth" token, force the client to hold it, and exchange it for a fully authenticated token upon TOTP success).
- **Replay after a secret leak:** If a DB session ID is leaked, you delete the row and the attacker is immediately locked out. If a JWT signing secret is leaked, the attacker can forge administrative tokens forever, and the only fix is rotating the global secret, forcing a system-wide logout for everyone.

**2. Denormalized Counters vs. Live COUNT(*)**

**The Decision Rule:** A denormalized counter (e.g., videos.view_count) is only worth its architectural complexity when **write rate is low, read rate is extreme, read concurrency causes database locks/CPU spikes, and eventual consistency (staleness) is acceptable.** A live COUNT(*) or recursive CTE is strictly better when **strict consistency is required, and read concurrency is well within the database engine's capacity.**

**Application to your context:** For a 3-user app, your write rate is fractional, read rate is negligible, and concurrency is zero. Postgres can run a COUNT(*) on a million-row index in milliseconds. Using a denormalized counter here requires fallback crons and transactional locks, which is pure overhead. Drop the redundant counter columns; calculate counts dynamically at read time.

**3. Threat Model (Ranked by Risk)**

1. **Automated SSH Brute Force & Port Scanning**
   - *Attacker:* Global botnets indiscriminately scanning public IPv4 addresses.
   - *Control:* Configure fail2ban on the host OS and configure ufw to block all ports except 80, 443, and 22. (Cost: $0).
2. **Credential Stuffing / Application Brute Force**
   - *Attacker:* Script kiddies pointing automated tools at your /api/auth/login endpoint.
   - *Control:* Caddy-level rate limiting (e.g., rate_limit directive) on your Next.js auth routes. (Cost: $0).
3. **Application-level DOS via Uploads (Memory/Disk Exhaustion)**
   - *Attacker:* Authenticated users (accidentally) or bots (if the registration endpoint isn't successfully closed).
   - *Control:* Stream multipart uploads directly to the filesystem using fs.createWriteStream. Do not buffer uploads in Next.js memory, which will trigger an Out of Memory (OOM) crash on large files. (Cost: $0).
4. **Data Loss via Ransomware / Instance Deletion**
   - *Attacker:* Provider-level account compromise or automated ransomware.
   - *Control:* Push-only Restic backups to Backblaze B2, managed by a cron job with a dedicated API key that only has write/append permissions, not delete permissions. (Cost: ~$0.30/month).

**4. Media Endpoint Invariants**

To support seeking and caching correctly, your Route Handler returning HTTP 206 must satisfy these invariants:

- **Mandatory Headers:**
  - Accept-Ranges: bytes (tells the browser seeking is allowed)
  - Content-Range: bytes START-END/TOTAL_SIZE
  - Content-Length: (END - START) + 1
  - Content-Type: video/mp4
- **ETag / If-Range Interaction:** When a browser pauses and resumes, it sends an If-Range: <ETag> header. If the file hasn't changed (ETag matches), you return 206 Partial Content. If the file *has* changed, you **must** return 200 OK with the entire new file to prevent the browser from stitching incompatible byte chunks together.
- **What breaks with Cookies:** iOS Safari and Apple's native media daemon often drop cookies on <video> range requests, especially with cross-origin policies or SameSite=Strict. Playback will inexplicably fail on Apple devices. Cookies also completely prevent CDN caching if you ever route traffic through one.
- **Signed URL Safety Invariants:** The URL must contain a cryptographic signature (HMAC-SHA256) of the path, an expires timestamp (e.g., valid for 6 hours), and the specific videoId. The signing secret must live in .env and never touch the frontend.

**5. Transcoding State Machine**

**Legal States:** PENDING, PROCESSING, COMPLETED, FAILED.

**Legal Transitions:**

- PENDING -> PROCESSING
- PROCESSING -> COMPLETED
- PROCESSING -> FAILED
- FAILED -> PENDING (manual retry)

**Idempotency:** If a FAILED job is retried, the worker must explicitly delete any existing .tmp.mp4 files in the target directory before invoking ffmpeg. It must never append to a corrupted chunk.

**Crash Invariant:** A container crash mid-transcode leaves the database row as PROCESSING, but the OS process is dead. The invariant is: *No job can remain in PROCESSING indefinitely without an active worker.* You must implement a "dead job sweeper" (e.g., a script that runs on startup, or a cron running every 10 minutes) that looks for PROCESSING jobs older than X minutes and resets them to FAILED.

**Single Machine Testing:** Upload a large video. While ffmpeg is actively running, execute docker compose kill app (or whichever container runs the worker). Restart the container. Check your UI: if the video is permanently stuck as "Processing," your crash recovery failed. If it flips to "Failed" (via your sweeper), your state machine is robust.

**Key Terms**

- **JWT (JSON Web Token):** A stateless, cryptographically signed string used for authentication. Contains user data in the payload so the server doesn't need to query a database to verify identity.
- **CTE (Common Table Expression):** A temporary result set in SQL (using the WITH clause), useful for breaking down complex aggregations or recursive hierarchical queries like nested comments.
- **Credential Stuffing:** An automated cyberattack where stolen account credentials (lists of usernames and passwords) are injected into a login page to gain unauthorized access.
- **HMAC-SHA256:** A specific type of message authentication code involving a cryptographic hash function used to verify both the data integrity and the authenticity of a signed URL.
- **Idempotency:** A property of a system where applying an operation multiple times has the same final outcome as applying it exactly once.

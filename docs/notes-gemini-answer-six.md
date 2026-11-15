# Answer six.

Here is the breakdown of the operational and architectural mechanics for your platform.

## 1. Restic Keys and the Ransomware Gap

To safely prune space without exposing your backups to a compromised VPS, you need a **two-key architecture**.

- **Key 1 (VPS cron job):** Generated in Backblaze B2 with capabilities to Write and List only (no Delete). The VPS uses this to run restic backup daily. If the VPS is compromised, the attacker can upload encrypted garbage, but they cannot wipe your historical snapshots.
- **Key 2 (Maintenance):** Generated with full read/write/delete access. This key **never touches the VPS**. You keep it locally on your laptop (or an isolated admin machine).
- **The Workflow:** Once a month, you run restic prune manually from your local machine using Key 2.
- **Cost of never pruning:** If you never run prune, Restic's deduplication still handles unmodified files perfectly. However, if you delete a video from your server, or if ffmpeg creates massive temporary files that get backed up before being deleted, those orphaned chunks will remain in B2 forever. At $0.006/GB, leaving 20GB of deleted video chunks in the bucket indefinitely costs you an extra $0.12 a month. It won't bankrupt you, but it's bad hygiene.

## 2. Transcoding Job Sweeper and Invariants

A static timeout X is a trap because a 2GB video takes significantly longer to process than a 10MB clip. You must introduce a **heartbeat column** (e.g., last_heartbeat_at timestamp).

- **The Mechanism:** Your ffmpeg worker must update the last_heartbeat_at row in the database every 60 seconds. You can do this by tapping into the ffmpeg progress output stream in Node.
- **The Sweeper Rule:** A scheduled job runs every 5 minutes. It sets any PROCESSING job to FAILED only if last_heartbeat_at < NOW() - 3 minutes.
- **The Invariant:** To guarantee a slow-but-healthy transcode is never killed, the worker's heartbeat interval (60s) must be strictly and reliably shorter than the sweeper's grace period (180s).
- **Why not Advisory Locks?** Postgres advisory locks hold state tightly to the database connection. If the Node process OOM-crashes, the connection drops and the lock releases instantly, which is great. But it adds significant connection-handling complexity inside Next.js Route Handlers compared to a simple timestamp check.

## 3. Media Endpoint Correctness (HTTP 206)

To behave as a correct HTTP media server:

- **416 Range Not Satisfiable:** **Required.** If a client asks for bytes beyond the file size, you must return 416. Skipping this causes some players to hang indefinitely waiting for bytes that don't exist.
- **Cache-Control:** **Required.** Set Cache-Control: private, no-store. Since this is an auth-gated personal site, you do not want any intermediate proxy caching these bytes.
- **Vary: Cookie:** **Required** (since you are using cookies instead of signed URLs). This tells browsers and proxies that the response differs based on the user's session.
- **Multi-range requests & If-None-Match/304:** **Safely skip.** Modern HTML5 <video> tags issue sequential single-range requests. They don't typically ask for disjointed chunks. If you skip ETag/304 logic, the browser just re-downloads the chunk if you scrub backward. For 3 users, the bandwidth hit is zero.

## 4. CSRF Exposure with Database Sessions

Switching to httpOnly cookies makes you immune to XSS token theft but opens you to Cross-Site Request Forgery (CSRF).

- **The Minimal Correct Defense:** Combine SameSite=Lax on the session cookie with an explicit **Origin header check** in Next.js middleware for all mutating methods (POST/PUT/PATCH/DELETE). Reject the request if the Origin does not exactly match [https://cindow.yourdomain.com](https://cindow.yourdomain.com).
- **What this does not protect against:**
  - SameSite=Lax does not protect you if you ever host untrusted user content on a subdomain, as cookies can sometimes bleed across subdomains depending on configuration.
  - The Origin check does not protect against an attacker spoofing the header outside of a browser (e.g., via curl), but CSRF is specifically a browser-based attack vector.

## 5. Dropping Redundant Columns (Migration Path)

Do not drop columns blindly. Follow the **Expand/Contract Pattern**:

1. **Stop writing:** Update your Prisma codebase to stop incrementing the counter columns and stop passing root_id on new comments. Keep the columns in the schema. Deploy this.
2. **Verify:** Write an admin-only Route Handler that queries the top 50 videos. For each, run the live COUNT(*) and compare it to the denormalized column. If live_count === db_count, your real-time aggregation logic is sound.
3. **Contract:** Remove the columns from schema.prisma and run prisma migrate dev to generate the DROP COLUMN migration. Deploy it.

**What breaks in comment pagination without root_id:** If your schema supports replies-to-replies (deep threading), but your UI visually flattens them into two levels, you *need* root_id. Without it, you cannot fetch "a root comment and all its downstream replies" without writing a recursive CTE, which Prisma does not natively support. If your backend enforces strict 2-level structure (replies can *only* point to root comments, making parent_id identical to root_id), then root_id is purely redundant. Pagination simply becomes: fetch 10 roots ordered by date, then fetch children where parent_id IN (array_of_root_ids).

## Key Terms

- **Advisory Locks:** Application-defined locks in PostgreSQL that are not tied to standard table/row data, often used to control concurrency across distributed worker processes.

> 第 22 轮 Gemini 回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer22`，创建 2026-11-11 06:57:16，修改 06:57:22，id p266）。按正文内容对齐 `Ask twenty-two` 的 6 问（授权模型、账号恢复、ffmpeg 参数、pre-push 绕过、计数一致性、删除与回收）。以下为正文忠实转录；被备忘录拆散的代码已按原行还原为代码块，文字未改。

# Answer22

## 1. Minimal Authorization Model

- **Decision:** Add a role string column (`role String @default("USER")`) to the users table with application-level validation (USER vs. ADMIN). The initial seed script assigns `role: "ADMIN"` to the administrator account. A single admin may both file a report and act on it. Protect the hide endpoint by verifying `session.user.role === "ADMIN"` in the Server Action or Route Handler before executing the update.
- **Reason:** For 2–3 users, dedicated RBAC tables, permission matrices, or multi-party moderation workflows are unnecessary overhead. Enforcing authorization strictly on the server by inspecting the database-backed session token prevents authenticated non-admin users from triggering the hide action via crafted HTTP requests.
- **Cost:** Low ($0, ~15 lines of code in schema and action handlers).
- **Trigger for Revisiting:** Adding external community members or needing differentiated permissions (e.g., separating junior moderators from full administrators).

## 2. Closed-Registration Account Recovery Loops

- **Decision:** Keep all three recovery procedures 100% manual via host CLI scripts (`scripts/admin-recover-user.ts`) executed over SSH by the administrator. Do not build self-service email or token-based reset flows. Invalidate all active sessions for that user across every recovery scenario.
- **Reason:** Running a private site for 2–3 roommates means physical or direct messaging access is always available. Introducing email reset flows requires configuring external SMTP/transactional email services, opens public enumeration vectors, and adds unneeded code complexity.
- **Cost:** Low ($0, ~40 lines of script in `scripts/admin-recover-user.ts`).
- **Trigger for Revisiting:** User count grows beyond 5 people or users no longer share direct communication channels with the administrator.

### The Three Recovery Paths and Session Invalidation

- **Forgotten Password:**
  - Execution: Admin runs `docker compose exec app node dist/scripts/admin-recover-user.js --email user@cindow.local --action reset-password`.
  - Database State: Generates a random temporary password, writes the scrypt hash to `users.password_hash`, sets `users.must_change_password = true`, and runs `DELETE FROM sessions WHERE user_id = :id`.
  - User Experience: The user logs in with the temporary password and is immediately redirected to a forced `/auth/change-password` view before accessing any other page.
- **Lost TOTP Device:**
  - Execution: Admin runs `docker compose exec app node dist/scripts/admin-recover-user.js --email user@cindow.local --action reset-totp`.
  - Database State: Sets `users.totp_secret = NULL`, `users.totp_enabled = false`, clears hashed recovery codes, and runs `DELETE FROM sessions WHERE user_id = :id`.
  - User Experience: The user logs in with their password and is routed straight into the standard TOTP enrollment screen to scan a new QR code.
- **Lost Recovery Codes (Device Intact):**
  - Execution: Admin runs `docker compose exec app node dist/scripts/admin-recover-user.js --email user@cindow.local --action regen-recovery-codes`.
  - Database State: Generates 8 new plaintext codes, stores their scrypt hashes in the database, and runs `DELETE FROM sessions WHERE user_id = :id`.
  - User Experience: Admin securely copies the 8 newly generated plaintext codes to the user; user logs in normally using their existing TOTP app.

## 3. Authoritative ffmpeg Transcoding Settings and Omission Failures

- **Decision:** Encode both 720p and 480p streams using libx264 constrained to 8-bit yuv420p, strict H.264 profile/level limits, Constant Frame Rate (`-fps_mode cfr`), `-movflags +faststart`, and AAC stereo audio at 48 kHz.
- **Reason:** iOS Safari (AVPlayer) and Android Chrome have strict, hardware-enforced decoders that reject non-standard pixel formats, high profiles, or fragmented atom layouts.
- **Cost:** $0 (standardizing the flags inside `scripts/worker.ts`).
- **Trigger for Revisiting:** Introducing HLS/DASH adaptive bitrate chunking or adopting AV1/HEVC codecs.

### Exact ffmpeg Command Strings

- **720p Output:**

```bash
ffmpeg -y -i original.mp4 \
  -c:v libx264 -profile:v high -level:v 4.1 -pix_fmt yuv420p \
  -b:v 2500k -maxrate 3000k -bufsize 5000k \
  -vf "scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,fps=30" \
  -fps_mode cfr -c:a aac -b:a 128k -ar 48000 -ac 2 \
  -movflags +faststart 720p.tmp.mp4
```

- **480p Output:**

```bash
ffmpeg -y -i original.mp4 \
  -c:v libx264 -profile:v main -level:v 3.1 -pix_fmt yuv420p \
  -b:v 1000k -maxrate 1200k -bufsize 2000k \
  -vf "scale=854:480:force_original_aspect_ratio=decrease,pad=854:480:(ow-iw)/2:(oh-ih)/2,fps=30" \
  -fps_mode cfr -c:a aac -b:a 96k -ar 48000 -ac 2 \
  -movflags +faststart 480p.tmp.mp4
```

### What Breaks When Flags Are Omitted

- **Omit `-pix_fmt yuv420p`:** Defaulting to input pixel format (often yuv422p, yuv444p, or 10-bit color). Failure: iOS Safari and older Android chips cannot decode the stream; the user sees a black screen with audio only or an unplayable format error.
- **Omit `-movflags +faststart`:** The container's moov atom (file index) remains at the end of the file. Failure: Progressive download fails. The browser cannot decode or play frame 1 until the entire 500 MB–2 GB file finishes downloading across the network.
- **Omit `-profile:v` and `-level:v`:** ffmpeg defaults to whatever profile fits the input (frequently High Profile Level 5.1+). Failure: Mobile hardware decoders drop to software decoding, causing stuttering, battery drain, or playback failure on mid-range Android devices.
- **Omit `-fps_mode cfr -r 30`:** Variable Frame Rate (VFR) containers are preserved. Failure: Audio and video drift out of sync after 10–15 minutes, and danmaku comments placed at specific timestamps miss their visual cues.
- **Omit `-c:a aac -ar 48000 -ac 2`:** Audio retains source formats like AC3, DTS, or multi-channel surround. Failure: Safari native media layers fail to decode the audio track, resulting in silent playback.

## 4. Git Pre-Push Hook Bypasses and Agent Permissions

- **Decision:** Permit AI coding agents to create commits and branches locally, but forbid them from pushing to remote repositories or executing merge commands. The lone human maintainer must perform the final rebase and push from their workstation, backed by a local pre-deploy audit script (`scripts/audit-deploy.sh`).
- **Reason:** Client-side Git hooks are advisory: running `git push --no-verify`, pushing from an external GUI client, pushing an unhooked refspec (`git push origin HEAD:main`), or opening a PR on GitHub completely bypasses local hooks. Without server-side CI, the human workstation is your only real gate.
- **Cost:** $0.
- **Trigger for Revisiting:** GitHub Actions billing is resolved and automated server-side status checks are restored.

### Detection and Protection Without CI

- **How Bypasses Occur:**
  - Using `git push --no-verify`.
  - Merging via GitHub web interface without status checks.
  - Pushing a branch that did not have hooks installed in its `.git/hooks` path.
- **Post-Facto Detection:** Run an audit script on the maintainer's machine before issuing deployment commands:

```bash
# scripts/audit-deploy.sh
git fetch origin main --quiet
VIOLATIONS=$(git diff --name-only origin/main...HEAD | grep -E "^(prisma/migrations/|package\.json|docker-compose\.yml|Caddyfile)" || true)
if [ -n "$VIOLATIONS" ]; then
  echo "[SECURITY] Detected un-audited changes to protected files:"
  echo "$VIOLATIONS"
  exit 1
fi
node scripts/audit-schema.mjs
```

## 5. Denormalized Counter Concurrency and Cache Invalidation

- **Decision:** Update view counters via atomic SQL increment calls outside transactions. Enforce like/favorite uniqueness via composite database keys (`@@unique([userId, videoId])`) wrapped in a Prisma interactive transaction. Bust client-side router caches immediately after uploads using `revalidatePath('/')`.
- **Reason:** For view counts, dropped or loosely tracked views during simultaneous plays are harmless. For likes, duplicate clicks must be rejected atomically at the database constraint level. Since list pages are dynamically rendered Server Components (force-dynamic), they read the latest database state on every request; `revalidatePath('/')` clears Next.js's client-side Router Cache without adding custom caching layers.
- **Cost:** Low ($0, ~10 lines of code). Staleness is 0 seconds.
- **Trigger for Revisiting:** Database CPU reaches saturation due to feed query volume (requiring read-through caching).

### Mechanics

- **View Increment:** TypeScript

```typescript
await prisma.video.update({
  where: { id: videoId },
  data: { viewCount: { increment: 1 } },
});
```

- **Like Double-Submission Handling:** TypeScript

```typescript
try {
  await prisma.$transaction([
    prisma.videoLike.create({ data: { userId, videoId } }),
    prisma.video.update({
      where: { id: videoId },
      data: { likeCount: { increment: 1 } },
    }),
  ]);
} catch (err) {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
    // Unique constraint violation: user already liked the video; ignore safely
    return { success: true, duplicate: true };
  }
  throw err;
}
```

- **Feed Freshness After Upload:** When a video finishes transcoding and flips to COMPLETED, the background worker or completion handler calls `revalidatePath('/')` and `revalidatePath('/studio')`. Readers loading the homepage instantly receive the newly published video in the Server Component stream.

## 6. Video Deletion Lifecycle and Space Reclamation

- **Decision:** Immediately delete the physical `/media/{videoId}/` folder from the VPS disk upon deletion, while retaining a tombstone row (`is_deleted = true`, `deleted_at = NOW()`) in PostgreSQL for 30 days. Let Backblaze B2 reclaim backup space naturally during the monthly off-site `restic forget --prune` execution.
- **Reason:** VPS disk storage (25–40 GB) is your tightest resource bottleneck; lingering video files on the local drive risk Out-of-Disk errors. Backblaze B2 storage is cheap ($0.006/GB), so retaining media in historical snapshots for up to 30 days protects against accidental deletions while maintaining complete database audit history.
- **Cost:** $0.
- **Trigger for Revisiting:** Storage exhaustion on Backblaze B2 or regulatory requirements mandating immediate deletion across all backup archives.

### Deletion Sequence

- **User Action:** Admin or owner clicks "Delete Video".
- **Database Update:** The video record is updated: `is_deleted = true`, `status = "DELETED"`, `deletedAt = new Date()`. All feed, search, and user profile queries exclude it via `WHERE is_deleted = false`.
- **VPS Disk Clean (Immediate):** The application runs an asynchronous filesystem cleanup: TypeScript

```typescript
fs.rmSync(`/media/${videoId}`, { recursive: true, force: true });
```

- VPS disk space is freed immediately. Any in-flight range requests will receive an immediate 404 Not Found.
- **Database Tombstone Retention:** The row remains in PostgreSQL for 30 days to keep child comments, audit records, and report references structurally intact. After 30 days, a monthly cleanup script runs: SQL

```sql
DELETE FROM videos WHERE is_deleted = true AND deleted_at < NOW() - INTERVAL '30 days';
```

- **Backblaze B2 Space Reclamation:**
  - Daily VPS Backup: Restic runs its daily cron. It detects that `/media/{videoId}/` has been removed and creates a new snapshot that no longer includes those files. The old snapshots still contain the chunks.
  - Monthly Maintenance: The administrator runs the monthly prune script from their MacBook using the temporary delete key: Bash

```bash
restic forget --keep-daily 7 --keep-weekly 4 --prune
```

  - Once older snapshots age past the retention window, prune removes the unreferenced pack files from Backblaze B2, permanently reclaiming the remote storage.

## Key Terms

- **H.264 Profile & Level:** Standards defining the feature set (Profile) and performance/bitrate constraints (Level) used during video encoding, dictating whether mobile hardware decoders can process the stream.
- **moov atom:** The MP4 container atom containing the index table, timeline offsets, and duration of the media tracks; placing it at the start (+faststart) enables progressive HTTP playback without buffering the entire file.
- **P2002 (Prisma):** Prisma's specific error code for a database unique constraint violation (e.g., trying to insert a duplicate like from the same user).
- **Router Cache:** Next.js App Router's client-side, in-memory cache that stores rendered React Server Component payloads in the browser during active sessions.
- **Tombstone (Database):** A record marking an entity as deleted without immediately removing the underlying database row, preserving relational referential integrity.

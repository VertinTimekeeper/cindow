> 第 47 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer47`，创建 2026-11-11 09:10:36，修改 09:10:56，id p326）。以下忠实转录，仅把被备忘录拍平的 JSON 条目还原为代码块，文字逐行未改。

# Answer47

### 1. User-Supplied Filenames and Filesystem Storage

- Decision: Zero user-supplied filenames reach the filesystem. Every upload is assigned a machine-generated CUIDv2 upon ingestion, creating an isolated directory (/media/{cuid}/). Derived assets use strictly hardcoded, lowercase ASCII constants: original.mp4, 720p.mp4, 480p.mp4, poster.webp, thumb.webp, and subtitles.vtt.

- Reason: User-supplied filenames from smartphones frequently contain multibyte Chinese characters, emojis, trailing whitespace, or path traversal sequences (../../). Allowing untrusted strings into the filesystem breaks shell pipelines, causes URL-encoding mismatches in Caddy reverse-proxy rules, and introduces directory traversal vulnerabilities. Machine-generated alphanumeric IDs eliminate these risks entirely.

- Cost: $0.

- Trigger for Revisiting: Never. Decoupling user strings from physical storage paths is a permanent architectural invariant.

### 2. Filesystem Case Sensitivity and Cross-Platform Path Parity

- Decision: Enforce the invariant that all code imports, filesystem directories, and generated file names must be strictly lowercase ASCII with hyphens or underscores.

- Where It Differs: Development laptops running macOS use APFS, which is case-preserving but case-insensitive by default (referencing Poster.webp or poster.webp resolves to the same file). The production VPS running Linux ext4 is strictly case-sensitive; calling fs.readFileSync('poster.webp') when the file was written as Poster.webp immediately throws ENOENT.

- Reason: Strict lowercase naming stops subtle cross-platform path resolution bugs from passing local tests on macOS only to crash in Linux production.

- Cost: $0 (enforced via a Biome/ESLint rule checking import casing).

- Trigger for Revisiting: Never.

### 3. Sanitizing Malformed Names and Metadata Storage

- Decision: Run raw upload titles through a Zod schema that strips null bytes (\0), control characters, directory slashes (/, \), and leading dots (.), normalizes UTF-8 strings, and enforces a 100-character ceiling. Store the result exclusively in PostgreSQL's Video.title column; if the sanitized string is empty, fallback to "Untitled Video".

- Where It Is Stored: Exclusively in the title column of the Video table in PostgreSQL. It is treated purely as display metadata and is never referenced in file or path calculations.

- Reason: Keeping the original name in the database preserves the uploader's intended display text (including Chinese characters and spaces) for search and feed rendering, while isolating the filesystem from illegal characters, hidden file flags (leading dots), and shell escape hazards.

- Cost: $0 (~5 lines of Zod validation in the upload route).

- Trigger for Revisiting: Supporting user-defined custom series numbering or extended character sets requiring specialized parsing.

### 4. Account Deletion and Relational Lifecycle

- Decision: Hard-delete all private records (sessions, watch_history, favorites, notifications, totp_secret, video_likes—decrementing like_count). For public contributions (videos, comments, danmaku), do not offer ownership transfer; atomically reassign their foreign key user_id to a permanent system tombstone account ([Deleted User], ID usr_deleted).

- Reason: Deleting videos, comments, and danmaku outright leaves broken playback feeds, un-anchored reply threads, and empty timestamps in the danmaku track. Reassigning public content to a tombstone user preserves community discussions and site navigation while completely scrubbing the individual's credentials and private browsing data. Building ownership transfer UI adds unnecessary friction for a 2–3 person platform.

- Cost: $0 (executed inside a single Prisma transaction).

- Trigger for Revisiting: A departing member explicitly requests the complete physical removal of all raw video files they uploaded.

### 5. Retained Deletion Evidence and Access Boundaries

- Decision: Retain exactly one immutable audit entry inside the AuditLog table, kept indefinitely, accessible exclusively to the server administrator via direct SQL queries.

- Contents of the Entry:

```json
{
  "action": "USER_DELETE",
  "targetUserId": "usr_cly123456",
  "timestamp": "2026-11-11T09:00:00Z",
  "reassignedVideos": 5,
  "reassignedComments": 14,
  "purgedSessions": 2
}
```

- Who Can Read It: Only the instance administrator with shell access to PostgreSQL. No client UI or API endpoint exposes audit records.

- Reason: Keeping a minimal, anonymized audit log ensures the maintainer knows why specific assets suddenly changed authorship to [Deleted User] without retaining personally identifiable information (PII), password hashes, or session tokens.

- Cost: $0.

- Trigger for Revisiting: Regulatory compliance rules (such as GDPR) that require complete purging of audit logs referencing historical internal identifiers.

### 6. Physical Media Removal, Execution Order, and Partial Job Recovery

- Decision: When a video is deleted, unlink files in reverse dependency order: remove derived media first (thumb.webp, poster.webp, subtitles.vtt, 480p.mp4, 720p.mp4), then original.mp4, and finally the parent folder /media/{videoId}/. If the job fails halfway, let the hourly orphan-cleanup cron finish the purge.

- What Happens if It Dies Halfway: If the worker or server crashes mid-deletion, partial files remain on disk. The hourly cron sweep (scripts/cleanup-orphaned-media.sh) scans /media/*, checks each directory ID against the database (SELECT id FROM "Video" WHERE is_deleted = false), and runs rm -rf on any directory belonging to a deleted or non-existent record.

- Reason: Deleting derived assets before raw source files ensures no client can load half-broken renditions if an error occurs. Backing the process with an hourly orphan-cleanup cron guarantees that disk space is reclaimed even after unexpected container crashes or power cuts.

- Cost: $0 (~15 lines of bash in the maintenance cron).

- Trigger for Revisiting: Media storage moves to an S3-compatible bucket where bucket lifecycle rules handle automated object expiration natively.

### 7. Verifying Deletion Completeness

- Decision: Run an automated integration test script (tests/integration/deletion.test.ts) locally before pushing code, verifying relational cleanup and filesystem absence in a single pass.

- The Smallest Test: The test creates a temporary user, seeds a video with comments and danmaku, calls deleteAccountAction(userId), and asserts four conditions:

- prisma.session.findMany({ where: { userId } }) returns an empty array.

- prisma.video.findMany({ where: { id: testVideoId } })[0].userId equals "usr_deleted".

- fs.existsSync('/media/' + testVideoId) returns false (for video deletion).

- Querying /api/auth/me with the deleted user's cookie returns HTTP 401 Unauthorized.

- Where It Runs: On the local development laptop as part of scripts/audit-pr.sh and during quarterly disaster recovery drills.

- Reason: Running a programmatic assertion against database records and the filesystem catches broken Prisma cascading rules or unlinked storage cleanup paths before bad code hits production.

- Cost: $0 (~35 lines of TypeScript).

- Trigger for Revisiting: Introducing new user-linked tables or relational entities that must be factored into deletion cascades.

### Key Terms

- CUIDv2: A collision-resistant, cryptographically secure unique identifier optimized for horizontal scaling and database indexing, generating URL-safe lowercase alphanumeric strings.

- Path Traversal: An attack technique where an adversary uses characters like ../ within file inputs to access or overwrite directories outside the intended application boundary.

- Case-Preserving: A filesystem behavior (like macOS APFS by default) that remembers the exact capitalization used when creating a file, but treats uppercase and lowercase lookups as identical.

- Tombstone User: A dummy database record used to inherit ownership of orphan records (like comments or videos) when an active account is deleted, preserving relational structure without retaining personal data.

- Idempotent Cleanup: A maintenance routine that produces the same clean outcome regardless of how many times it is run or whether earlier attempts were interrupted.

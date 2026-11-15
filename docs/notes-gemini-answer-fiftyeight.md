> 第 58 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer58`，创建 2026-11-11 09:31:27，修改 09:31:36，id p348）。以下忠实转录，文字逐行未改；SQL 片段与 LaTeX 记号按原样保留。

# Answer58

### 1. Editable Metadata vs. Permanent Invariants

- Decision: Permit editing of title, description, poster (custom WebP frame), and visibility (is_unlisted, is_hidden). Declare the primary identifier (id / CUIDv2), author association (user_id), publication timestamp (created_at), and the physical storage root directory (/media/{id}/) strictly immutable.

- Reason: Modifying core relational keys or filesystem directories breaks foreign key cascades, orphan-cleanup scripts, and active client caches. Allowing metadata edits gives uploaders complete control over presentation and privacy while keeping the underlying relational architecture stable.

- Cost: $0 (standard Prisma update mutation).

- Trigger for Revisiting: Introducing co-authoring or transferring video ownership to another user.

### 2. Source File Replacement Mechanics

- Decision: Keep the canonical URL (/watch/[id]) unchanged, increment an integer media_version column on the Video table, clamp stored watch progress to the new duration, filter out danmaku beyond the new duration, and invalidate active media signatures by including media_version in the HMAC signature payload.

- Breakdown Across Vectors:

- URL: Retains the exact same /watch/[id] path.

- Danmaku Timeline: Retained in the database, but read queries filter by WHERE timecode <= :new_duration.

- Watch Positions: Executed via UPDATE "WatchHistory" SET progress_seconds = LEAST(progress_seconds, :new_duration) WHERE video_id = :id.

- Active Signatures: Bumping media_version invalidates all previously minted URLs immediately because the signature digest calculation incorporates media_version (hmac(secret, videoId + exp + mediaVersion)).

- Reason: Replacing a source file (e.g., fixing an audio sync issue or exporting a higher-quality master) shouldn't break shared links or corrupt downstream stats. Invaliding old signatures immediately prevents browsers from caching mismatched byte-range fragments across different encodes.

- Cost: $0 (~15 lines of logic in the replacement mutation).

- Trigger for Revisiting: Supporting versioned branching where viewers can explicitly toggle between an original cut and an updated edit.

### 3. Seamless Background Re-transcoding

- Decision: Transcode the replacement file into an isolated temporary directory (/media/{id}/.staging/), verify rendition integrity via ffprobe, execute an atomic POSIX directory rename/swap over the live assets (720p.mp4, 480p.mp4), and update the database record in a single transaction.

- What the Viewer Sees: Uninterrupted playback of the current version. Active viewers stream from the existing files until the transcode finishes. When the atomic swap commits, the viewer's next range request or token refresh seamlessly pulls byte ranges from the new rendition without any downtime.

- Reason: Transcoding takes several minutes on a 1-vCPU server. Taking a video offline during processing creates artificial downtime and throws 404s. An atomic filesystem swap ensures the reverse proxy never serves partially written or corrupted video streams.

- Cost: $0 (requires temporary disk headroom equal to $1.5\times$ the video asset size).

- Trigger for Revisiting: VPS disk capacity is too tight to hold old and new renditions simultaneously during re-transcodes.

### 4. Engagement Retention and Feed Positioning

- Decision: Retain 100% of existing likes, comment threads, and view counters; keep the video locked in its original chronological position in the feed (ORDER BY created_at DESC). Do not bump edited videos to the top of the feed.

- Reason: Resetting engagement metrics penalizes uploaders for fixing typos or minor audio issues. Bumping edited videos to the top of the feed creates an easy loophole for users to game visibility by repeatedly modifying a description, disrupting the chronological browsing experience for everyone else.

- Cost: $0.

- Trigger for Revisiting: Adding an explicit "Recently Updated" filter tab or formal support for major version re-releases.

### 5. Edit History Tracking and Retention

- Decision: Store previous versions of title and description as an append-only JSONB array (edit_history) directly on the Video table, capped at the last 5 revisions. Restrict access to the uploader and instance administrators in /studio, while rendering an (edited) badge to viewers on the watch page. Automatically prune entries older than 90 days during monthly database maintenance.

- Reason: Tracking text diffs prevents bait-and-switch edits (e.g., gathering likes on an educational video and swapping it to an ad) without the overhead of maintaining a separate audit table. Capping history at 5 entries and 90 days keeps database storage footprint minimal.

- Cost: $0 (~1–2 KB per edited video record).

- Trigger for Revisiting: Moderation disputes requiring public, community-wide revision histories.

### 6. Out-of-Bounds Danmaku and Comment Timestamps

- Decision: Retain all danmaku and comments in PostgreSQL without physical deletions. When a video is trimmed, danmaku past the new duration is excluded via read queries (WHERE timecode <= :duration). If a viewer clicks a timestamp in a comment that exceeds the new runtime (e.g., clicking 08:15 on a video cut to 5 minutes), clamp the player seek to video.duration and display an ephemeral UI toast: "Timestamp exceeds updated video length."

- Reason: Physically deleting comments or danmaku when a video is shortened causes irreversible data loss if the uploader later restores an extended cut. Clamping the seek target prevents player state errors while keeping historical discussions intact.

- Cost: Low ($0, ~10 lines of frontend player seek handling).

- Trigger for Revisiting: Uploaders frequently trim substantial portions of footage, cluttering discussions with dead, confusing timestamps.

### 7. Preventing Broken Shared Links

- Decision: Route all video views strictly through an immutable machine identifier: /watch/[id] (where id is a 24-character CUIDv2). Never include human-readable title slugs in canonical URLs.

- Reason: Embedding titles into URLs (e.g., /watch/my-summer-trip-cly123) causes link rot the moment an uploader fixes a spelling mistake or renames the video. Using an immutable CUIDv2 ensures every shared link, chat message, and bookmark remains valid for the lifetime of the database record.

- Cost: $0.

- Trigger for Revisiting: Expanding to a public discovery platform requiring keyword-rich URL slugs for search engine optimization (SEO).

### Key Terms

- Atomic Rename Swap: A POSIX filesystem operation (rename()) that replaces an existing file or directory with a new one instantaneously, ensuring reading processes never encounter a missing or partially written file.

- Link Rot: The gradual process by which shared hyperlinks become broken or lead to 404 errors due to altered URL structures, renamed slugs, or moved pages.

- JSONB: A decomposed, binary-format JSON storage type in PostgreSQL that supports fast indexing and query lookups without parsing raw text strings on every read.

- Clamped Seeking: Restricting a media player's requested seek position to valid minimum and maximum boundaries ($0 \le t \le \text{duration}$) to avoid playback failure on truncated files.

- Bait-and-Switch: A deceptive practice where a publisher builds up engagement and trust on a piece of content before secretly altering its title, description, or media to display something completely different.

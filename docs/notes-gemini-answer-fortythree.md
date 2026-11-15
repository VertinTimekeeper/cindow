> 第 43 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer43`，创建 2026-11-11 09:01:43，修改 09:01:52，id p318）。本条是对**第 34 轮重发**（`Ask forty-three`，原 `Ask thirty-four`）的首次有效作答：分片流、preload 与预取、首帧、分片并发与续传、文件名与大小写、删账号、出网费。首份 `Answer43`（p315）为 0 字符空壳，未导出。以下为正文忠实转录，TS 与 JSON 片段已还原，文字逐行未改。

# Answer43

## 1. Progressive MP4 Quality Switching vs. Segmented Streaming

- Decision: Stick with progressive MP4 using dual renditions (720p and 480p) delivered over standard HTTP 206 Range requests; do not introduce segmented streaming (HLS or MPEG-DASH). Preserve playback position across a quality switch in JavaScript by saving video.currentTime and the paused state, updating video.src, listening once for loadedmetadata, re-applying the saved timestamp, and resuming playback if the video was previously playing.

- Reason: Segmented streaming creates massive file bloat. A single 30-minute clip cut into 6-second chunks produces roughly 600 .ts or .m4s segments plus .m3u8 playlists for every resolution. That multiplies local inode usage, clutters filesystem maintenance, and slows down Restic backup snapshots. On top of that, Safari handles HLS natively via AVPlayer, but desktop Chrome and Firefox require an external JavaScript engine like hls.js (~85 KB gzipped). Progressive MP4 runs natively across every major browser engine with zero third-party player dependencies.

- Preserving Current Time in Code:

```ts
function switchQuality(videoEl: HTMLVideoElement, newSrc: string) {
  const savedTime = videoEl.currentTime;
  const wasPlaying = !videoEl.paused;

  videoEl.src = newSrc;
  videoEl.addEventListener(
    "loadedmetadata",
    () => {
      videoEl.currentTime = savedTime;
      if (wasPlaying) {
        videoEl.play().catch(() => {});
      }
    },
    { once: true }
  );
  videoEl.load();
}
```

- Cost: $0 (~15 lines of vanilla JavaScript).

- Trigger for Revisiting: The catalog shifts toward long-form videos (over 2 hours) where mobile network instability demands automatic adaptive bitrate adjustments.

## 2. Media Preload Settings and Feed Hover Strategies

- Decision: Set preload="metadata" on the watch page player. Use preload="none" (or avoid rendering <video> tags altogether in favor of pure static WebP thumbnails) on feed cards. Never prefetch media files on card hover; restrict hover prefetching strictly to Next.js page route data (fetch), debounced by 100 ms.

- Reason: Cross-border routes between an offshore VPS and mainland China deal with high latency (150–250 ms RTT) and random packet loss. Browsers also limit parallel TCP connections to 6 per origin. Setting preload="auto" or fetching video buffers when hovering over a feed card kicks off heavy byte-range downloads. That hogs connection slots, triggers head-of-line blocking against critical CSS/JS bundles, and wastes metered mobile data on videos the user never clicks. Using preload="metadata" pulls only the container header (moov atom, ~30–80 KB), resolving duration and dimensions without downloading actual video frames.

- Cost: $0.

- Trigger for Revisiting: Routing video delivery through an Anycast edge CDN with points of presence (POPs) right next to mainland networks.

## 3. Reducing Time to First Frame (TTFF)

- Decision:

- Change 1 (Implement): Force a 1-second fixed Group of Pictures (GOP) interval with closed IDR keyframes in FFmpeg. Set -g 30 -keyint_min 30 -sc_threshold 0 for 30 fps encodes.

- Change 2 (Refuse as Premature): Deploying an Anycast edge CDN or reverse-proxy caching layer to terminate TLS closer to the user.

- Reason: An MP4 decoder cannot paint an image until it decodes a clean Instantaneous Decoder Refresh (IDR) keyframe. Default FFmpeg settings allow GOP lengths up to 250 frames (~8.3 seconds). If a user starts playback or seeks between keyframes, the player has to download up to 8 seconds of bitstream before the hardware decoder can render frame 1. A strict 1-second GOP ensures an IDR frame is never more than 30 frames away. Conversely, setting up an Anycast CDN breaks the single-box, zero-cost operational model, adding monthly service bills, DNS overhead, and cross-border domain compliance headaches.

- Cost: Change 1 costs $0 (with a negligible 3–5% file size increase for the extra keyframes). Refusing Change 2 saves $10–$20/month.

- Trigger for Revisiting: Time to first frame regularly exceeds 3.5 seconds on stable 10 Mbps+ network connections.

## 4. Chunked Upload Concurrency, Resumes, and Abandoned Files

- Decision: Keep chunk uploads strictly serial (concurrency = 1). Track upload state in the browser's localStorage using a SHA-256 fingerprint generated from the file's first 64 KB, total byte count, and last-modified timestamp. When a browser tab closes mid-upload, partially uploaded chunks sit untouched on the VPS at /media/staging/{uploadId}/*.part. The hourly cleanup cron sweeps them clean if abandoned for more than 24 hours (or after 2 hours if disk usage hits 85%).

- Reason: Uploading chunks in parallel across a high-latency, lossy link forces multiple TCP streams to fight for the same narrow upstream pipe. That leads to retransmissions, out-of-order disk writes, and unnecessary CPU context switching on a 1-vCPU server. Serial uploads keep things predictable: chunk $N$ only transmits after chunk $N-1$ returns an explicit HTTP 200.

- Cost: $0.

- Trigger for Revisiting: Users get symmetric gigabit fiber where single-stream TCP cannot saturate available upstream bandwidth.

## 5. Filename Sanitization and Filesystem Case Sensitivity

- Decision: Never let user-supplied filenames touch the server filesystem. Discard the original filename during upload and assign the file a machine-generated random alphanumeric ID (CUID/UUID). Save all derived assets using strict lowercase ASCII constants: original.mp4, 720p.mp4, 480p.mp4, poster.webp, and thumb.webp. Store the user's original filename purely as an escaped UTF-8 string inside PostgreSQL's videos.title column.

- Reason: macOS APFS is case-preserving but case-insensitive by default, while production Linux ext4 is strictly case-sensitive. Code referencing Poster.webp or poster.WebP works on your MacBook but throws ENOENT errors on the Linux VPS. On top of that, multibyte Chinese UTF-8 characters easily break shell pipes, Caddy reverse-proxy URLs, and FFmpeg command arguments.

- The Invariant Rule: Filesystem paths are constructed strictly from machine-generated alphanumeric strings and static lowercase ASCII constants; user-supplied strings live exclusively in database columns.

- Cost: $0.

- Trigger for Revisiting: Never. Decoupling user strings from physical disk paths is an absolute security and operational invariant.

## 6. Account Deletion Lifecycle and Media Retention

- Decision: Immediately hard-delete all private relational records (sessions, watch_history, favorites, notifications, totp_secret). Remove rows from video_likes and atomically decrement the corresponding video.like_count counters. For public content (videos, comments, danmaku), do not offer ownership transfers; reassign their user_id foreign keys to a permanent system tombstone user ([Deleted User], ID usr_deleted). Leave an immutable record of the deletion inside audit_logs.

- Reason: In a 2–3 person shared platform, wiping an account along with its uploaded videos ruins shared viewing history, breaks comment threads, and leaves dead links. Reassigning public media to a tombstone user preserves platform stability while scrubbing all personal credentials and private watch data. Building an ownership transfer workflow requires complex multi-user approval UI that is not worth the effort for a small group.

- Evidence Remaining Afterwards:

- Public videos, comments, and danmaku display their author as [Deleted User].

- An immutable row in audit_logs:

```json
{
  "action": "ACCOUNT_DELETED",
  "userId": "usr_abc123",
  "deletedAt": "2026-11-11T00:00:00.000Z",
  "reassignedVideos": 4,
  "reassignedComments": 18
}
```

- Cost: Low ($0, ~45 lines of Prisma transaction logic in src/modules/users/actions.ts).

- Trigger for Revisiting: A departing user explicitly asks for complete physical deletion of their raw uploaded video files.

## 7. Storage Egress Monitoring and Cost Anomalies

- Decision: Monitor Backblaze B2 egress via an automated daily script checking account usage via the B2 API (b2_get_account_usage), alerting via webhook if daily egress tops 5 GB. Distinguish backup runs from video playback by architecture: video playback streams directly from the local VPS disk via Caddy, generating $0.00 in B2 egress.

- Reason: Because Cindow streams media straight from local VPS storage, Backblaze B2 acts strictly as a cold offsite backup vault. Legitimate B2 egress happens only during monthly offsite Restic prune runs or quarterly restore drills run from an admin laptop. Any sudden spike in B2 egress on a normal day points to an exfiltrated B2 API key, a runaway download loop in a backup script, or a compromised bucket.

- Cost Anomaly Breakdown:

- Normal Days: Daily B2 egress = 0 GB.

- Maintenance Days (Pruning/Drills): Expected egress = 5–15 GB on that specific day, originating from your admin IP.

- Anomalies (>5 GB on non-maintenance days): Immediate red flag indicating credential leakage or infinite sync loops.

- Cost: $0 (~20 lines of bash run via cron).

- Trigger for Revisiting: Moving media delivery off the VPS disk onto direct B2 presigned URLs or Cloudflare/Fastly caching pipelines.

## Key Terms

- GOP (Group of Pictures): A continuous sequence of video frames starting with an independent keyframe (IDR frame), setting how frequently a video stream can be decoded or sought without reading earlier data.

- IDR Frame (Instantaneous Decoder Refresh): A specialized H.264 keyframe that prevents later frames from referencing anything before it, letting video hardware decoders instantly clear their buffer and begin playback.

- TTFF (Time to First Frame): The total latency between a user clicking play and the browser painting the very first video frame onto the screen.

- Case-Preserving vs. Case-Sensitive: Filesystems like macOS APFS remember the exact uppercase/lowercase letters you used but treat file.txt and FILE.TXT as identical, while Linux ext4 treats them as two completely separate files.

- Head-of-Line Blocking: A network bottleneck where a stalled or heavy packet at the front of a shared queue blocks all subsequent requests behind it from finishing.

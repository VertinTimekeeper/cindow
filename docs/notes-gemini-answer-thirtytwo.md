> 第 32 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer 32`，创建 2026-11-11 08:27:13，修改 08:27:25，id p290）。按正文对齐 `Ask thirty-two` 七问：跨设备进度同步、播放器错误码矩阵、字幕、移动端手势、收藏、创作中心指标、乐观更新与幂等。以下为正文忠实转录；被备忘录拍平的错误码表与完成率公式已还原，文字逐行未改。

# Answer 32

## 1. Playback Progress and watch_history

- Decision: Sync playback progress to watch_history on video pause, seek, tab unload (via navigator.sendBeacon), and periodically throttled to every 15 seconds during active playback. Resolve device conflicts using a "last write wins" policy based on updated_at. Keep viewing history strictly private to the authenticated user.

- Reason: Throttling progress pings to 15 seconds caps write volume to 4 updates per minute per active stream, keeping PostgreSQL connection pool usage negligible. A last-write-wins model ensures that if a user pauses on their phone and opens their laptop moments later, the newer timestamp takes precedence without complex state-merging logic. Viewing history is scoped strictly to WHERE user_id = session.user.id, preserving personal browsing privacy even in a small group of roommates.

- Cost: Low ($0, ~35 lines of client timer logic and a single Server Action).

- Trigger for Revisiting: Users request a shared "watch party" or synchronized co-watching room where playback positions must be public and synchronized across sessions.

## 2. HTML5 Media Error Code Handling Matrix

- Decision: Trap the <video> element's error event and dispatch recoveries based strictly on video.error.code, reserving token refresh probes exclusively for Code 4.

- Reason: Blindly retrying on all errors causes infinite network loops against missing files, while displaying generic error toasts abandons playback on transient cross-border network blips that could easily self-heal.

- Cost: Low (~40 lines of error-boundary and event-handling code).

- Trigger for Revisiting: Transitioning from progressive MP4 range delivery to HLS/DASH streaming managed by an external player engine (such as hls.js).

- Error Handling Matrix:

| Error Code & Constant | Root Cause | Client Handling & Recovery Action | User-Facing State |
| --- | --- | --- | --- |
| Code 1 (MEDIA_ERR_ABORTED) | User aborted playback or source changed mid-fetch. | No-op / Ignore. Do not retry. Clean up internal buffers and reset the loading spinner. | None (transient normal state). |
| Code 2 (MEDIA_ERR_NETWORK) | Transient packet loss, cross-border TCP reset, or client Wi-Fi drop. | Retry as is. Retain current src and retry the range request up to 3 times with exponential backoff (1s, 2s, 4s) from video.currentTime. | Displays subtle inline spinner: "Reconnecting..." |
| Code 3 (MEDIA_ERR_DECODE) | Corrupted MP4 container, malformed frame, or mobile GPU decoder crash. | Format fallback. Do not retry as-is. If playing 720p, automatically downgrade src to the 480p rendition. If already on 480p, halt playback. | "Playback failed: hardware decoder error. Try reloading." |
| Code 4 (MEDIA_ERR_SRC_NOT_SUPPORTED) | Expired signature (403), revoked access (403), or deleted file (404). | Issue HEAD Probe. Inspect X-Cindow-Auth header. If EXPIRED, fetch fresh signed URL from /api/videos/[id]/token and resume. If INVALID or 404, file is gone; halt. | "Session expired: refreshing link..." or "Video no longer available." |

## 3. Subtitles Architecture

- Decision: Support external WebVTT (.vtt) files delivered via the native HTML5 <track> element; do not remux containers or burn in subtitles. Store files on disk at /media/{videoId}/subtitles.vtt. If no subtitle file exists on disk, omit the <track> element entirely.

- Reason: Re-encoding or remuxing MP4 files with ffmpeg to inject timed text tracks (mov_text) requires rewriting the entire file container, altering byte offsets and invalidating existing range caches. WebVTT is a lightweight, plain-text format that browsers parse natively over standard HTTP GET without third-party JavaScript libraries or CPU-heavy canvas rendering layers.

- Cost: Low ($0, ~15 lines in the video player component).

- Trigger for Revisiting: Users upload multi-language subtitle tracks or complex styled anime formats (.ass / .ssa) that require a WebAssembly renderer like subtitles-octopus.

## 4. Mobile Gestures vs. System Collisions

- Decision: Implement double-tap on the left/right screen halves to seek ($\pm 10\text{ s}$) and single-tap in the center to toggle the control HUD. Strictly refuse vertical edge-swipe gestures (volume/brightness) and horizontal swipe-to-scrub. Fall back to standard on-screen slider controls.

- Reason: On modern iOS and Android devices, vertical swipes along the edges trigger OS-level system gestures (iOS Control Center, Android notification pull-down, and browser pull-to-refresh). Horizontal swiping across the viewport collides directly with edge-swipe back/forward navigation. Double-tap and tap-to-reveal stay contained within the element boundary and never trigger conflicting operating system gestures.

- Cost: Low (~45 lines of touch/pointer event listeners).

- Trigger for Revisiting: Wrapping the application in a full-screen Progressive Web App (PWA) manifest or a native webview shell (e.g., Capacitor) where system browser navigation gestures are disabled.

## 5. The favorites Feature

- Decision: Ship favorites strictly as a private bookmarking collection, kept separate from likes. Surface the entry point as a bookmark icon on the watch page action bar, and display saved items as a dedicated "Favorites" tab inside /studio, not as a standalone top-level page.

- Reason: Likes act as public engagement signals that feed the homepage hot-list gravity score. Favorites serve as private bookmarks for videos a user wants to reference later. Mixing them degrades the homepage ranking algorithm with stale personal bookmarks. Nesting favorites as a tab inside /studio keeps the global navigation clean and locked to the approved 4-page hierarchy.

- Cost: Low (~1 hour: one database join query and a bookmark button component).

- Trigger for Revisiting: Users request custom playlist folders (e.g., "Tutorials", "Archive") rather than a single flat bookmark list.

## 6. Studio Metrics and Completion Rate Approximation

- Decision: Display three metrics per video in /studio: Total Views, Like Ratio (likes / views), and Approximate Completion Rate. Refuse to display impressions, click-through rates (CTR), or subscriber counts.

- Reason: For 2–3 trusted friends, impressions and subscriber counts are vanity metrics that offer no real utility. What a creator actually wants to know is whether their friends watched the full clip or clicked away early.

- Completion Rate Formula:

$$\text{Completion Rate} = \frac{\text{Count of unique users in } watch\_history \text{ where } progress \ge (0.85 \times duration)}{\text{Total unique viewers in } watch\_history}$$

The 85% threshold prevents users who skip end credits from being misclassified as drop-offs.

- Cost: Low ($0, one aggregated SQL query).

- Trigger for Revisiting: The watch_history table grows to tens of thousands of rows, requiring a nightly roll-up cron job to prevent slow page loads on /studio.

## 7. Optimistic Updates and Idempotency

- Decision: Optimistically update likes and favorites; never optimistically render danmaku. Roll back failed updates by reverting client state and rendering a brief inline alert. Guarantee double-tap idempotency using client-side action debouncing and composite database unique constraints (@@unique([userId, videoId])).

- Reason: Likes and favorites are binary toggles where instant UI feedback makes the app feel responsive. If the network drops, rolling back an active heart or bookmark icon is simple and visually clear. Danmaku, however, is a synchronized timeline event subject to server-side rate limits (1 per 3s), duplicate checks ($\pm 2\text{ s}$), and cross-client broadcast distribution. If a danmaku comment renders optimistically and the server rejects it, the author sees their text scroll across the screen while other viewers never receive it, resulting in a confusing out-of-sync ghost state.

- Cost: Low (~30 lines of optimistic React hook state).

- Trigger for Revisiting: Migrating danmaku delivery to WebSockets with local client-side prediction and server-reconciliation loops.

## Key Terms

- navigator.sendBeacon: A browser API that asynchronously transmits small analytical or state payloads to a web server over HTTP POST, guaranteed to complete even if the user closes the tab or navigates away.

- WebVTT (.vtt): Web Video Text Tracks; a standard W3C plain-text file format used to display timed text subtitles, captions, and chapter markers over HTML5 video.

- Ghost State: A user interface synchronization defect where a client optimistically displays an action as successful even though the server rejected or dropped the write, leaving local and remote states out of sync.

- Vanity Metric: A high-level data point (such as raw page impressions or follower counts) that looks impressive on paper but offers no actionable operational insight into true user engagement.

- Idempotency: A software design property where performing the same operation multiple times yields the exact same system state as executing it once (such as rapidly double-clicking a "Like" button).

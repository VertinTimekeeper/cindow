> 第 46 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer46`，创建 2026-11-11 09:06:33，修改 09:06:44，id p323）。原笔记本身带 Markdown 标记，以下忠实转录，仅把被拍平的 TS/JSON 片段还原为代码块，文字逐行未改。同批出现的 `Answer45`（p322）与上一轮 p319 尾段逐字相同，属重复，未另导出。

# Answer46

### 1. Progressive MP4 vs. Segmented Streaming

* **Decision:** Keep dual progressive MP4s (720p and 480p) as the delivery format across all devices; do not introduce segmented streaming (HLS or MPEG-DASH).

* **Reason:** Safari supports HLS natively via `AVPlayer` with hardware efficiency, but desktop Chrome and Firefox do not. Supporting HLS across non-Apple browsers requires bundling `hls.js` (~85 KB gzipped), which burns over 70% of the entire 120 KB client JavaScript budget. Furthermore, segmented streaming explodes file counts: a single 30-minute video produces roughly 600 individual `.ts` or `.m4s` segments plus playlist files for each quality tier. On a 1 GB VPS, this clutters the filesystem, consumes available inodes, and slows down Restic backup snapshots. Progressive MP4 plays natively across every major browser engine with zero third-party client dependencies.

* **What Must Change Before Segmented Streaming is Worth It:** The platform's library shifts toward long-form videos (>90 minutes) where mobile network volatility makes adaptive bitrate switching (ABR) essential to prevent constant stalling.

* **Cost:** $0.

* **Trigger for Revisiting:** Mobile playback stall rates exceed 15% of total watch sessions, or desktop browsers universally ship native HLS playback without client libraries.

---

### 2. Preload Strategies and Hover Costs on Cross-Border Links

* **Decision:** Set `preload="metadata"` on the watch page player. Use `preload="none"` (rendering purely static WebP poster thumbnails without a `<video>` tag) on feed cards. Never prefetch media on card hover; limit desktop hover prefetching strictly to Next.js route data (`fetch`), debounced by 100 ms.

* **Reason & Cross-Border Costs:**

* *Watch Page (`preload="metadata"`):* Downloads only the container index header (`moov` atom, ~30–80 KB). This takes 1 RTT (150–250 ms) to resolve dimensions, duration, and track formats without downloading unneeded audio/video frames.

* *Feed Cards (`preload="none"`):* Costs 0 bytes and 0 RTTs.

* *The Cost of Hover Prefetching on High-RTT Links:* Browsers allow a maximum of 6 concurrent TCP connections per origin. Hovering over a card to prefetch video ranges opens heavy byte-range downloads across a link with 150–250 ms of latency and frequent packet loss. This burns through metered data on clips the user may never click, saturates the TCP connection pool, and causes head-of-line blocking against critical application bundles (CSS and JavaScript).

* **Cost:** $0.

* **Trigger for Revisiting:** Deploying an edge CDN with local Points of Presence (POPs) adjacent to users, bringing RTT under 30 ms.

---

### 3. Reducing Time to First Frame (TTFF)

* **Decision:**

* *Change 1 (Implement):* **Force a 1-second fixed Group of Pictures (GOP) interval with closed IDR keyframes in FFmpeg.** Set `-g 30 -keyint_min 30 -sc_threshold 0` for 30 fps transcodes.

* *Change 2 (Refuse as Premature):* **Deploying an Anycast Edge CDN or multi-region reverse-proxy cache to terminate TLS closer to the user.**

* **Reason:** An MP4 decoder cannot paint the first frame until it receives an Instantaneous Decoder Refresh (IDR) keyframe. Default FFmpeg encoding allows GOP lengths of up to 250 frames (~8.3 seconds). If playback starts or seeks between keyframes, the player must download up to 8 seconds of bitstream before the hardware decoder can render frame 1. A strict 1-second GOP ensures an IDR frame is never more than 30 frames away from any start or seek point. Conversely, an Anycast edge CDN breaks the single-box, zero-cost operational model, adding monthly commercial bills, DNS overhead, and cross-border domain compliance hurdles.

* **Cost:** Implementing Change 1 costs $0 (with an acceptable 3–5% file size increase for the extra keyframes). Refusing Change 2 saves $10–$20/month.

* **Trigger for Revisiting:** Median TTFF consistently exceeds 3.5 seconds on stable 10 Mbps+ network connections due entirely to TCP/TLS handshake latency.

---

### 4. Preserving Playback Position Across Quality Switches

* **Decision:** Capture `video.currentTime` and the `paused` state in memory, update `video.src`, listen for the `loadedmetadata` event once, re-apply `video.currentTime = savedTime`, and call `video.play()` if playback was previously active.

* **What the Viewer Sees:** The player retains the last-rendered frame on screen (avoiding a black screen flash), displays an unobtrusive central spinner while buffering the new source, and keeps the scrubber timecode locked at the current timestamp rather than flashing 00:00.

* **Reason:** The native HTML5 `<video>` element resets playback state and seeks back to 0:00 whenever its `src` attribute changes. Capturing the timestamp and deferring the seek until `loadedmetadata` fires ensures the browser has parsed the new file's `moov` atom before seeking. Holding the previous frame avoids jarring visual flashes.

* **Cost:** $0 (~15 lines of JavaScript in `src/components/player/video-player.tsx`).

* **Trigger for Revisiting:** Migrating to Media Source Extensions (MSE) with multiple source buffers where track switching occurs in-stream without modifying `video.src`.

---

### 5. Serial Chunk Uploads, Resumability, and Abandoned Fragments

* **Decision:** Keep chunk uploads **strictly serial** (`concurrency = 1`). Track upload state in the browser's `localStorage` using a composite SHA-256 fingerprint generated from the file's first 64 KB, total byte count, and last-modified timestamp. When a browser closes mid-upload, partial chunks remain in `/media/staging/{uploadId}/*.part` on the VPS disk.

* **Reason:** Parallel chunk uploads across lossy cross-border links cause TCP retransmissions, saturate available upload bandwidth, trigger out-of-order disk writes, and spike CPU context switching on a 1-vCPU VPS. Serial uploads ensure deterministic resumption: chunk $N$ is transmitted only after chunk $N-1$ returns an explicit HTTP 200 acknowledgment. The hourly staging cleanup cron safely purges abandoned `.part` files after 24 hours (or after 2 hours if disk usage reaches $\ge 85\%$).

* **Cost:** $0.

* **Trigger for Revisiting:** Users obtain symmetric gigabit fiber where single-stream TCP cannot saturate available upstream capacity.

---

### 6. Measuring TTFF Degradation and Data Comparability

* **Decision:** Measure client TTFF as the millisecond delta between the user click (or autoplay trigger) and the native `playing` event where `video.currentTime > 0`. Transmit this metric via `navigator.sendBeacon` to `POST /api/telemetry/perf`, writing directly to application `stdout` JSON logs.

* **Smallest Measurement:**

```typescript
const ttffMs = Math.round(performance.now() - playRequestedTimestamp);
```

* **Where It Is Recorded:** Logged to Docker `stdout`:

```json
{"type":"perf","metric":"ttff","ms":1420,"videoId":"cly123","resolution":"720p","cached":false}
```

* **What Makes Two Runs Incomparable:**

1. *Cache State:* A warm run (where the `moov` atom or byte ranges are already cached in the browser disk cache or Caddy page cache) versus a cold run requiring an origin disk read.

2. *Network Variance:* Testing across different network environments (e.g., residential Wi-Fi versus fluctuating mobile 4G/5G).

3. *Client Hardware Decoders:* Mobile devices running low-power mobile GPUs that take longer to initialize hardware decoders compared to desktop workstations.

* **Cost:** $0 (~10 lines of client instrumentation).

* **Trigger for Revisiting:** Telemetry volume exceeds 1,000 events daily, requiring aggregation into structured percentile dashboards.

---

### 7. Slow-Connection Experience and Honest Feedback

* **Decision:** Render the high-resolution WebP poster frame immediately at the video's native aspect ratio, display a low-opacity pulse animation on the play icon, and provide transparent status updates if first frames are delayed.

* **The Honest Interface:**

* *Zero Layout Shift:* The container reserves the exact 16:9 or 9:16 aspect ratio using CSS `aspect-ratio`, preventing layout jumps when the stream initializes.

* *No Fake Progress Bars:* Never display artificial, estimated percentage counters (e.g., 20%... 60%... 90%... wait) that mislead the user.

* *Status Progression:*

* *0 to 1.5 seconds:* Display a clean, subtle center buffering spinner over the poster frame.

* *After 2.0 seconds:* Display an honest text badge beneath the spinner: *"Connecting across overseas network..."*

* *After 8.0 seconds:* Keep the spinner active and surface an actionable fallback button: *"Network is slow. Switch to 480p?"*

* **Reason:** Fabricated progress bars and generic spinning wheels leave users guessing whether the app crashed or the file is missing. An honest UI keeps the user anchored with the poster frame, acknowledges real-world cross-border network conditions, and offers an actionable downgrade path before they abandon the page.

* **Cost:** Low ($0, ~30 lines of React component state and Tailwind styling).

* **Trigger for Revisiting:** Implementing client-side network quality estimation (`navigator.connection.downlink`) that automatically defaults slow connections to 480p prior to playback initiation.

---

### Key Terms

* **Group of Pictures (GOP):** A continuous sequence of video frames that begins with an independent reference frame (an IDR frame), defining how frequently a video stream can be decoded or sought without reading earlier data.

* **IDR Frame (Instantaneous Decoder Refresh):** A specialized H.264 keyframe that prevents subsequent frames from referencing any frames preceding it, allowing video hardware decoders to immediately clear their buffers and begin playback.

* **`moov` Atom:** The metadata container index in an MP4 file that stores duration, display dimensions, codec configuration, and sample chunk offsets needed by the browser before decoding can start.

* **Time to First Frame (TTFF):** The exact elapsed time from when a user clicks play until the video decoder renders the very first visible frame onto the display.

* **Head-of-Line Blocking:** A networking bottleneck where a delayed or large packet at the front of a shared transmission queue delays all subsequent requests behind it.

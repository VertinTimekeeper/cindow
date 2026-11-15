> 第 67 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer67`，创建 2026-11-11 10:30:09，修改 10:30:16，id p366）。此稿对应 `Ask sixty-seven`（上传到播放的走查）。以下忠实转录，文字逐行未改。

# Answer67

1. Failure Points and User Feedback Along the Upload Path

- Decision: Map the ingestion flow into five distinct failure zones, each presenting an immediate, actionable UI state:

- Client Pre-check (File selection): If the file exceeds the 2 GB container ceiling or fails MIME/extension checks, the file picker rejects it immediately with an inline red badge: "Unsupported format or file exceeds 2 GB limit."

- Chunk Network Transit (In-flight bytes): If a chunk fetch times out or drops over an unstable connection, the progress bar pauses, turns amber, and displays: "Connection lost. Retrying chunk (attempt 2/5)..."

- Chunk Assembly & Storage (VPS ingestion): If the VPS NVMe disk hits $\ge 85\%$ capacity, the server returns HTTP 507, and the upload modal displays: "Server storage full. Upload halted. Contact admin."

- Media Probing (ffprobe validation): If the uploaded container is corrupt, truncated, or contains non-standard codecs, the studio card updates to: "Invalid media file. Video stream could not be decoded."

- Transcode Execution (FFmpeg OOM/Crash): If FFmpeg is killed by the Linux Out-Of-Memory (OOM) killer on the 1 GB VPS, the background job sets status = 'FAILED', and the studio card displays: "Processing failed (insufficient server memory). Try uploading a smaller file."

- Reason: Silent failures or generic "Upload Error" popups leave users confused about whether to wait, retry, or re-encode. Pinpointing the exact failure zone prevents blind retries from exhausting the VPS.

- Cost: $0 (~30 lines of error mapping across chunk-uploader.ts and the worker).

- Trigger for Revisiting: Users encounter edge-case codec failures that standard ffprobe checks miss.

2. Processing Feedback and the "Worrying Silence" Threshold

- Decision: Display a persistent processing card in /studio that steps through four deterministic stages (Queued $\to$ Analyzing $\to$ Optimizing (720p/480p) $\to$ Finalizing). Silence becomes worrying at $1.5\times$ the source video’s duration (or 10 minutes flat for short clips).

- Reason: On a single-thread 1-vCPU VPS without hardware acceleration, software transcoding (libx264 -preset slow) runs at roughly 0.6x to 0.9x real-time speed. A 10-minute video legitimately takes 11 to 15 minutes of continuous CPU encoding. Providing distinct stage badges confirms the server hasn't hung, while the $1.5\times$ threshold establishes an honest window before a user should suspect a stalled worker process.

- Cost: $0.

- Trigger for Revisiting: Moving transcode tasks off the main VPS to a burstable external worker node.

3. Completion Notification and Message Drop Vectors

- Decision: Notify the uploader directly via their active Server-Sent Events (SSE) notification connection (TRANSCODE_COMPLETE), while updating the database record to status = 'COMPLETED'.

- Where the Message Can Be Lost: The real-time notification is lost if the uploader closes the tab, switches to another app on mobile, or experiences a Wi-Fi/cellular handoff while the transcode is running. In that scenario, the SSE packet drops into the void. However, because the database row is durable, the user sees the completed state the moment they reopen or refresh /studio.

- Reason: Pushing updates over the existing SSE connection provides immediate feedback when the tab is open, while backing it with PostgreSQL ensures dropped packets never result in lost state.

- Cost: $0.

- Trigger for Revisiting: Multiple users demand background mobile lock-screen alerts when long uploads finish processing.

4. Closing the Browser Between Upload and Publish

- Decision: Make the pipeline fully asynchronous and server-authoritative. Once the final chunk is uploaded and the uploader submits the title, the browser's job is finished. If the user closes the tab immediately, the background worker continues processing, automatically flips status = 'COMPLETED', and publishes the video to the feed without further client interaction.

- Reason: Forcing a user to keep a browser window open for 15 minutes while a server transcodes video defeats the purpose of background processing and leads to failed uploads whenever a phone sleeps or a laptop lid closes.

- Cost: $0.

- Trigger for Revisiting: Introducing a mandatory pre-publish review step where the creator must preview generated thumbnails before the video goes live.

5. Playback Readiness When the Poster Image Fails

- Decision: Enforce a strict execution invariant in the worker: generate poster.webp and thumb.webp before starting the video transcodes. If poster extraction fails, the worker immediately falls back to a neutral, dark placeholder card displaying an SVG video camera icon and the video title.

- What the First Viewer Sees: The viewer sees the fallback dark card in the feed with zero layout shift. Clicking the card opens /watch/[id], where the video plays normally using the native video element.

- Reason: Extracting a frame at $t = 1.0\text{s}$ via ffmpeg -ss 00:00:01 -vframes 1 takes under 200 ms. Doing this first ensures the visual asset is ready long before the 15-minute video transcode finishes. If the frame extraction fails, falling back to a CSS placeholder ensures video playback is never blocked by a missing thumbnail.

- Cost: $0 (~5 lines of fallback CSS).

- Trigger for Revisiting: Viewers demand custom user-uploaded poster frames rather than automated extractions.

6. First Play Latency and Stalling Fallbacks

- Decision: Set the maximum acceptable Time to First Frame (TTFF) at 3.5 seconds on cross-border connections. If playback hasn't started within 2.0 seconds, show an honest status toast: "Connecting across network..."; at 8.0 seconds, display an inline action button: "Playback is slow. Switch to 480p?".

- Reason: On cross-border connections with 150–250 ms round-trip times (RTT), opening a connection, negotiating TLS, fetching the signed URL, and downloading the initial MP4 index atom easily takes 1.5 to 2.5 seconds. Surfacing transparent status messages prevents users from assuming the player crashed, and providing a 480p downgrade option gives them a way to recover when bandwidth drops.

- Cost: Low ($0, ~25 lines of player state tracking logic).

- Trigger for Revisiting: Deploying edge caching infrastructure that brings RTT under 50 ms.

7. The Untested Handoff and Verification Strategy

- Decision: The handoff with no test today is the isolated worker process notifying the Next.js application to revalidate paths and dispatch SSE events via the internal loopback API (POST /api/internal/transcode-complete).

- What Would Prove It Works: Write an automated integration test (tests/integration/upload-handoff.test.ts) that runs locally in scripts/audit-pr.sh. The test invokes the worker script with a synthetic 1-second sample video, waits for process exit code 0, and asserts that:

- The target database record has status = 'COMPLETED'.

- The internal loopback API endpoint received the request with a valid internal shared secret header.

- The / feed query returns the new video record at index 0.

- Reason: Today, unit tests verify Prisma models and bash scripts test container builds, but the boundary where an external shell/worker process calls back into Next.js relies on manual testing. A headless synthetic test proves the entire pipeline connects cleanly from end to end.

- Cost: $0 (~40 lines of test code using a 50 KB sample video fixture).

- Trigger for Revisiting: Splitting background workers onto separate physical hosts with independent network namespaces.

Key Words and Phrases

- OOM Killer (Out-Of-Memory Killer): A Linux kernel safety mechanism that forcibly terminates high-memory processes (like FFmpeg) when the system runs out of physical RAM and swap space.

- Loopback API: An internal network request made from a server back to itself (typically over 127.0.0.1 or Docker's internal network) to trigger events or clear caches securely.

- Synthetic Video Fixture: A tiny, machine-generated video file (often 1 second of black frames) used in test suites to verify encoding and parsing pipelines without bloating the repository.

- Time to First Frame (TTFF): The precise time elapsed from the moment a user clicks play until the first decoded video frame paints onto the display.

- Decoupled Job: An asynchronous background task that runs independently of client browser sessions, ensuring that network disconnections or tab closures cannot corrupt or halt the job.

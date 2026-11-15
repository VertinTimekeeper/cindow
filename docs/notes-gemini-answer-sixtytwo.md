> 第 62 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer62`，创建 2026-11-11 09:36:34，修改 09:36:46，id p355）。以下忠实转录，文字逐行未改；LaTeX 记号按原样保留。

# Answer62

1. Density Limits and Excess Handling

- Decision: Enforce a hard client-side ceiling of 5 danmaku comments per second across the entire player canvas. When incoming or stored comments exceed this threshold, drop the excess comments from the visual canvas entirely, while still listing them chronologically in the side drawer comment list.

- Reason: Slowing down excess comments destroys temporal synchronization between viewer reactions and on-screen events. Merging comments into dense clusters turns the video into an illegible wall of text and spikes canvas draw calls. Dropping excess comments from the animated overlay protects 60 fps rendering performance on mobile devices while keeping on-screen text readable. Viewers who want to read every single comment can still open the side drawer.

- Cost: $0 (~15 lines of track allocation and density throttling logic in src/lib/danmaku/scheduler.ts).

- Trigger for Revisiting: The user base grows, resulting in watch parties where viewers demand a configurable density slider (e.g., 25%, 50%, 100%, unlimited).

2. Overlapping Timestamps and Collision Placement

- Decision: Use a greedy top-down track allocation algorithm that calculates the trailing edge of preceding text to assign vertical lanes. When two comments share the exact same sub-second timecode, resolve placement deterministically by database sequence (created_at ASC, id ASC): the earlier row takes Track 0, and the second row drops down to Track 1. If all lanes are blocked, drop the newer comment to the next lower available track or discard it from the canvas.

- Reason: Calculating collision based on text length, scroll speed, and canvas width ensures that faster comments never pass through slower ones in the same horizontal lane. Deterministic ordering by (timecode, id) ensures that every viewer on every device sees the exact same visual layout without random layout drift.

- Cost: $0 (~30 lines of track reservation math in the 2D canvas manager).

- Trigger for Revisiting: Introducing rich danmaku types (such as fixed top, fixed bottom, or custom font sizes) that require a multi-tiered collision matrix.

3. Server-Side Spam Bursts and Rate Limiting

- Decision: A spam burst surfaces as an abrupt burst of POST /api/videos/[id]/danmaku calls from a single authenticated user session (e.g., $> 5$ requests within 2 seconds). Throttle submissions using an in-memory token bucket rate limiter in Next.js middleware: allow a burst of up to 3 comments, then strictly clamp to 1 comment every 3 seconds per user.

- Reason: In an exciting or hilarious video moment, an enthusiastic friend might send 2 or 3 rapid reactions in a row ("WHAT", "NO WAY", "???"). Punishing them with captchas or strict 1-comment-per-minute locks ruins the shared viewing vibe. A token bucket with a burst capacity of 3 absorbs natural excitement while stopping automated paste macros, script loops, and key-repeat spam from flooding PostgreSQL.

- Cost: $0 (~20 lines of in-memory rate limiting middleware).

- Trigger for Revisiting: Scaling out to multiple Node.js application containers requiring a shared distributed cache (e.g., Redis or Valkey) to synchronize rate-limit tokens.

4. Word Blocklists and False Positive Impact

- Decision: Do not implement an automated word blocklist.

- Reason: On a private platform built for two or three close friends, automated word filtering creates pointless operational friction. Static keyword regexes cannot parse inside jokes, playful sarcasm, or benign Chinese homophones, resulting in false positives that silently drop comments or reject form submissions. If content crosses a line, it is addressed through direct communication or administrative deletion.

- What a False Positive Costs: It creates immediate frustration: a user thinks the application is broken, gets locked out of an interaction, or is forced to bypass the filter with awkward phonetic substitutions.

- Cost: $0 (saves maintaining keyword dictionaries, regex rules, and filter endpoints).

- Trigger for Revisiting: The instance opens registration to untrusted public users or third-party guests.

5. Playback Transitions: Seek, Pause, and Quality Switches

- Decision:

- On Pause: Freeze the canvas animation loop immediately; hold all active danmaku strings in their current $X$-coordinate positions.

- On Seek: Clear the 2D canvas buffer instantly (ctx.clearRect), flush active lane timers, query the in-memory danmaku array for records matching the new target window $[t_{\text{seek}}, t_{\text{seek}} + \text{duration}]$, and repopulate tracks cleanly.

- Across Quality Switches: Maintain continuous playback without interruptions. Because danmaku runs on an independent HTML5 canvas overlaid on top of the <video> element, swapping video.src between 720p and 480p does not touch or reinitialize the danmaku state.

- Reason: Danmaku coordinates must be tied strictly to video playback time (video.currentTime). Freezing on pause allows viewers to read high-density comments during complex scenes. Clearing the canvas on seek prevents stale comments from previous scenes from lingering across the screen. Decoupling canvas rendering from video resolution ensures quality switches remain non-events.

- Cost: $0 (~25 lines of event listener hooks in DanmakuOverlay.tsx).

- Trigger for Revisiting: Migrating the danmaku rendering engine from an HTML5 2D canvas to a WebGL/WebGPU context.

6. Visual Accommodations and Display Controls

- Decision: Provide a Display Area / Lane Clamp selector with three options: Top 25% (quarter screen), Top 50% (half screen - default), and Off. Place this control directly inside the quick-access Danmaku Settings popover located on the main video control bar, right next to the danmaku toggle button.

- Reason: Full-screen bullet comments can cause cognitive fatigue, motion sensitivity, or reading difficulty. Restricting comments to the top 25% or 50% keeps text constrained to a predictable, tight lane while leaving the video's focal action and bottom subtitles completely unobstructed. Placing the control directly on the player toolbar ensures users can adjust it immediately without digging through multi-level account menus.

- Cost: Low ($0, ~35 lines of UI toggle logic in DanmakuSettings.tsx).

- Trigger for Revisiting: Users request fine-grained typography options (e.g., text opacity sliders, font scaling, or bolding).

7. Verifying Danmaku Alignment Post-Transcode

- Decision: Run an automated integration test that asserts that the video presentation timestamps (PTS) of the re-transcoded MP4 align with original timeline markers within a $\le 50\text{ ms}$ tolerance.

- The Minimal Test: The test inspects the newly transcoded file via ffprobe to verify three structural guarantees:

- start_time of both audio and video streams equals 0.000000 (no initial presentation delay).

- The first video frame is an IDR keyframe at $t = 0$.

- Total container duration matches the original file within $\pm 0.05\text{ seconds}$. It then asserts that a sample danmaku placed at $t = 5.0\text{s}$ continues to map within the valid timeline range without offset adjustments.

- Reason: When danmaku drifts out of sync after a re-transcode, the root cause is almost always an encoder container issue: a non-zero audio start delay, dropped initial B-frames, or variable framerate timestamp pacing. Asserting that the re-transcoded container starts at zero and preserves presentation timestamps guarantees that comments remain synchronized with on-screen action.

- Cost: $0 (~30 lines of TypeScript in tests/integration/transcode-alignment.test.ts).

- Trigger for Revisiting: Introducing server-side automated video clipping, intro splicing, or silence removal that alters source timeline offsets.

Key Terms

- Danmaku (Bullet Comments): A real-time commenting format where user messages scroll horizontally across the video frame, synchronized to the specific playback timecode at which they were submitted.

- Track Allocation: The algorithmic process of assigning scrolling text to non-overlapping horizontal lanes on a canvas to prevent visual collisions.

- Token Bucket: A rate-limiting algorithm that maintains a fixed accumulator of tokens, allowing small, natural bursts of actions while enforcing a strict steady-state rate limit over time.

- Presentation Timestamp (PTS): A metadata timestamp embedded in a media container that tells the video decoder exactly when to display a specific frame relative to the start of the file.

- Lane Clamping: Restricting dynamic on-screen text to a specific vertical percentage of the video display (e.g., the upper 25% or 50%), preserving visual clarity across the rest of the frame.

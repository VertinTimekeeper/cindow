> 第 68 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer68`，创建 2026-11-11 10:31:38，修改 10:31:46，id p367）。此稿对应 `Ask sixty-eight`（回给上传者的数字）。以下忠实转录，文字逐行未改；被备忘录拍平的 SQL 片段已按原始行还原。

# Answer68

1. Public Metrics vs. Deliberate Telemetry Omissions

- Decision: Display only three primary numbers on a video's page: view count, like count, and total comment/danmaku count. Deliberately collect zero audience retention curves, impressions, click-through rates (CTR), traffic referrers, device telemetry, or watch-duration drop-off graphs.

- Reason: In an intimate circle of two or three friends, commercial growth-hacking metrics serve no purpose. Tracking retention curves or CTR turns casual personal sharing into an optimization game. Simple counts give enough feedback to acknowledge interaction without turning the platform into a performance dashboard.

- Cost: $0 (saves client-side beacon tracking scripts and high-frequency analytical time-series storage).

- Trigger for Revisiting: An uploader encounters frequent video stuttering and requests diagnostic playback telemetry to troubleshoot connection issues.

2. View Counting Mechanics and Debounce Windows

- Decision: Increment a view only after an authenticated session logs 10 cumulative seconds of playback via an active heartbeat ping (POST /api/videos/[id]/heartbeat). Count a second view from the same user only after a 4-hour cooldown window. A page refresh or timeline scrubber jump resets the local heartbeat timer without incrementing the counter.

- Reason: Counting views on initial page load inflates numbers with accidental clicks or bot requests. Requiring 10 seconds of verified watch time guarantees genuine viewing intent, while the 4-hour cooldown prevents intentional or accidental refresh spam from skewing the count.

- Cost: $0 (~15 lines of logic in the heartbeat endpoint checking WatchHistory.last_viewed_at).

- Trigger for Revisiting: The platform opens to unauthenticated public visitors, requiring IP/cookie fingerprinting instead of user session IDs.

3. Measuring Completion Rates and Privacy Overhead

- Decision: Do not measure or display completion rates.

- Reason: In an audience of two people, an aggregate completion rate provides zero statistical value and completely destroys personal privacy. If a video shows a "40% completion rate," the uploader immediately knows their friend got bored and quit four minutes in. This introduces social friction and anxiety into what should be a low-pressure personal space.

- What It Costs to Measure Honestly Without Tracking: Accurately measuring completion without invasive session tracking requires pinging fine-grained playback beacons every few seconds, storing watched interval sets ([0-30s, 45-60s]) in PostgreSQL, and computing set unions on ingestion. This spikes database write traffic on a small 1-vCPU server for a metric that harms group dynamics.

- Cost: Saves $0 in hosting and avoids database write thrashing.

- Trigger for Revisiting: The user base expands beyond 20 active members where individual watch habits blend into true statistical anonymity.

4. Danmaku Density Charts on the Timeline Scrubber

- Decision: Do not build a danmaku density chart.

- What It Would Need: A time-bucket SQL aggregation query (SELECT FLOOR(timecode / 10) * 10 AS bucket, COUNT(*) FROM "Danmaku" WHERE video_id = :id GROUP BY bucket), an API response array, and a custom SVG or 2D Canvas histogram rendered along the scrubber bar.

- Reason: For two or three people, a video will typically accumulate 5 to 25 total comments across an entire 10-minute runtime. Displaying a density histogram for a handful of comments produces an empty flat line with two isolated 1-pixel blips. Building and maintaining a canvas rendering pipeline for empty data is wasteful engineering.

- Cost: Saves ~60 lines of SVG rendering and aggregation math.

- Trigger for Revisiting: Content consistently receives over 100 danmaku comments per video, making visual timeline hotspots useful for navigation.

5. Zero-State Feedback for Unwatched Videos

- Decision: When a video has not yet been watched, omit the view count metric entirely from the UI. Display only the relative timestamp (e.g., "Uploaded 2 hours ago"); render the view count only once views >= 1.

- Reason: The uploader already knows their friend hasn't opened the site yet. Displaying an explicit "0 views" badge mimics the cold, metrics-driven feedback loops of commercial social platforms. Omitting the zero keeps the interface clean and relaxed until someone actually engages.

- Cost: $0 (a simple conditional render: {video.views > 0 && <span>{video.views} views</span>}).

- Trigger for Revisiting: Uploaders report confusion over whether an unlisted or draft video published properly due to missing numbers.

6. Computation Timing and Counter Drift

- Decision: Compute and store counters on write via atomic database increments directly on the Video row, verified against actual relation rows during monthly maintenance.

- Execution:

```sql
UPDATE "Video" SET views = views + 1 WHERE id = :id;
```

- Reason: Computing counts on read (SELECT COUNT(*) FROM "WatchHistory" WHERE video_id = :id) causes CPU spikes and slow queries as database history grows. Computing nightly makes metrics perpetually stale and confuses users who expect immediate feedback. Updating an integer column atomically on write ensures instant, $O(1)$ reads with zero query overhead.

- What Drifts When That Choice Is Wrong: If numbers are computed in application memory or via non-atomic read-then-write code (video.views += 1; await video.save()), concurrent requests cause lost updates through race conditions. Over time, the cached counter on the Video table will drift downward and fall out of sync with the underlying audit logs.

- Cost: $0 (supported natively by PostgreSQL).

- Trigger for Revisiting: Concurrent playback events exceed 50 writes per second, requiring an in-memory accumulator (like Redis) to batch updates.

7. The First Metric to Remove

- Decision: Remove the View Count.

- Reason: In a small group, view counts quickly turn into a tool for social scorekeeping ("Why did they watch Alice's video three times, but skipped mine?"). Likes and comments represent active, deliberate communication. A passive view count provides no conversational value, but reliably introduces social anxiety. If metrics ever start degrading the group's dynamic, killing the view counter restores the site to a pure, low-stakes video canvas.

- Cost: $0 (removing one line of JSX).

- Trigger for Revisiting: Either user expresses reluctance to upload or checks view numbers obsessively after posting.

Key Words and Phrases

- Debounce Window: A forced waiting period that ignores repeated triggers (such as page reloads or frequent button clicks) until a set amount of time passes.

- Atomic Increment: A database operation that increases a numeric value directly in storage in a single transaction, preventing race conditions from dropping counts.

- Zero-Suppression: An interface pattern where values of zero are hidden entirely to keep screens clean and reduce visual pressure.

- Counter Drift: A state where a denormalized summary number falls out of sync with the actual number of individual records in the database.

- Audience Retention Curve: A graph showing the percentage of viewers still watching at each second of a video, commonly used by commercial platforms to optimize viewer engagement.

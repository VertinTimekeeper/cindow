> 第 65 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer65`，创建 2026-11-11 10:26:57，修改 10:27:07，id p364）。此稿承接第 59 轮（通知），系换问法重发后的首次作答。以下忠实转录，文字逐行未改；被备忘录拍平的 TypeScript 代码块已按原始行还原。

# Answer65

1. High-Priority Alerts vs. Silent Events

- Decision: Only three events produce an actionable notification: direct comment replies (COMMENT_REPLY), a new video published by another user (VIDEO_PUBLISHED), and transcoding/processing failures (TRANSCODE_FAILED). All other events—video views, likes, individual danmaku messages, background transcode progress percentages, and routine backup successes—remain strictly silent.

- Reason: For a private group of two or three people, interruptions are only justified when an action requires human attention or a response. Vanity metrics like likes or views generate visual clutter without utility. Emitting notifications for live danmaku would completely flood a user’s feed during playback.

- Cost: $0.

- Trigger for Revisiting: Users explicitly request real-time like alerts, or the platform introduces collaborative playlists where multiple users curate shared queues.

2. Event Storage and Cross-Device Synchronization

- Decision: The authoritative event record lives exclusively in the PostgreSQL Notification table (id, user_id, type, target_id, read_at, created_at). A second device reads directly from this table via server-side props during initial page load, and receives real-time delta updates over an authenticated Server-Sent Events (SSE) stream.

- Reason: The database provides durable, persistent ground truth. Ephemeral memory stores or client-side caches drop state when a mobile browser sleeps or switches network interfaces. By having every device hydrate from PostgreSQL on load and listen to the same SSE channel while active, state remains identical across a laptop and a phone without data drift.

- Cost: $0 (negligible storage footprint, $< 1\text{ KB}$ per record).

- Trigger for Revisiting: Active concurrent connected devices scale to the point where open SSE connections exhaust available file descriptors or memory on the 1-vCPU VPS.

3. Resolving Discrepancies Between Badges and Lists

- Decision: The database row list is always authoritative. Whenever the unread badge count differs from the actual count of unread rows returned by SELECT COUNT(*) FROM "Notification" WHERE user_id = :id AND read_at IS NULL, the client immediately overwrites the badge counter to match the query result.

- Reason: Badges are denormalized, fast-updating cache counters that easily drift when network requests fail, tabs background, or local state updates out of order. The row list represents concrete data. Snapping the counter to the actual unread row count whenever the notification menu opens eliminates phantom badges without confusing the user.

- Cost: $0 (computed automatically during the notification query).

- Trigger for Revisiting: The notification volume grows so large that calculating an unread row count requires dedicated caching tables.

4. Notifications Referencing Deleted Subjects

- Decision: The notification persists in the user’s timeline as an inactive, muted tombstone: "The referenced video or comment is no longer available." The item disables click navigation, removes thumbnail previews, and automatically sets read_at = NOW().

- Reason: Silently deleting a notification when its parent entity is removed causes confusing UI shifts (e.g., an unread badge counter drops from 1 to 0 with no explanation). Conversely, linking to a deleted entity produces dead clicks or 404 errors. Rendering an explicit tombstone tells the user what happened while cleanly closing the interaction loop.

- Cost: $0 (handled via a standard LEFT JOIN check at query time).

- Trigger for Revisiting: The notification database accumulates tens of thousands of orphaned entries, requiring an automated scheduled pruning sweep.

5. Lock-Screen Delivery and Maintenance Overhead

- Decision: Nothing reaches a phone's lock screen natively. The platform relies exclusively on in-app notification toasts and badges, paired with an optional server-side Telegram/Signal webhook reserved strictly for administrative infrastructure emergencies.

- What It Costs in Setup and Upkeep: Native Web Push requires implementing Service Workers, generating VAPID cryptographic keys, managing push subscription endpoints in the database, and renewing Apple Developer Push certificates if wrapped as an iOS PWA. In practice, push tokens frequently de-synchronize when mobile OS versions update or users clear site data, requiring 2 to 3 hours of ongoing maintenance per month to debug failed deliveries. Rejecting lock-screen push costs $0 in setup and $0 in upkeep.

- Reason: For two or three people who already communicate daily via personal messaging apps, maintaining complex web-push infrastructure on a $5 VPS adds operational headaches for marginal benefit.

- Cost: Saves $0–$10/month in push relay services and avoids roughly 200 lines of complex Service Worker boilerplate.

- Trigger for Revisiting: Both users stop using direct messaging apps and explicitly demand native mobile lock-screen alerts.

6. Mitigating Notification Clutter Between Frequent Uploaders

- Decision: Implement a 5-minute rolling coalescing window on comment threads, paired with a permanent self-action suppression rule and an inline "Mute Thread" toggle.

- Reason: If two active uploaders engage in a rapid discussion, posting five comments in two minutes would trigger five separate alerts, disrupting whatever else the other person is doing. Coalescing groups multiple rapid comments into a single notification ("Bob left 3 comments on your video"). Suppressing notifications for actions a user initiates themselves prevents feedback loops, and thread muting gives each user an immediate escape hatch for high-traffic videos.

- Cost: Low ($0, ~25 lines of aggregation logic in the notification dispatcher).

- Trigger for Revisiting: Content volume expands to multi-user collaborative channels where per-category notification filters become necessary.

7. Verifying Exactly-Once Notification Delivery

- Decision: Enforce a database-level UNIQUE constraint on an idempotency key (dedupe_key), verified by an automated integration test (tests/integration/notifications.test.ts) that fires three identical concurrent dispatch requests and asserts that exactly one database row is written.

- Where It Runs: On the local development machine inside scripts/audit-pr.sh before any code can be merged or pushed.

- The Minimal Test:

```typescript
test("guarantees exactly-once notification delivery under race conditions", async () => {
  const dedupeKey = `COMMENT_REPLY:usr_target:cmt_123`;

  // Dispatch three concurrent events with identical keys
  await Promise.allSettled([
    dispatchNotification({ userId: "usr_target", dedupeKey, type: "COMMENT_REPLY" }),
    dispatchNotification({ userId: "usr_target", dedupeKey, type: "COMMENT_REPLY" }),
    dispatchNotification({ userId: "usr_target", dedupeKey, type: "COMMENT_REPLY" }),
  ]);

  const count = await prisma.notification.count({ where: { dedupeKey } });
  expect(count).toBe(1);
});
```

- Reason: Duplicate notifications almost always stem from client double-submits, network retries, or concurrent worker execution. Relying on application-level checks alone leaves open race conditions. Enforcing uniqueness at the database engine level guarantees that duplicates are rejected, while running the test locally catches regressions before deployment.

- Cost: $0 (~20 lines of test code).

- Trigger for Revisiting: Moving notification dispatching to an external asynchronous message queue (e.g., RabbitMQ or Redis Streams) requiring distributed deduplication.

Key Words and Phrases

- Coalescing: Merging several related, rapid events (like multiple comments posted in a short window) into a single summarized notification to prevent alert fatigue.

- Idempotency Key (dedupe_key): A unique string generated for an event that ensures the system processes it only once, ignoring any subsequent duplicate requests.

- Tombstone: A placeholder record or UI element that indicates an original piece of content was removed, keeping relational threads intact without broken links.

- Phantom Badge: A cosmetic UI bug where an unread counter badge displays a number, but opening the inbox reveals no actual unread messages.

- VAPID (Voluntary Application Server Identification): A security protocol using cryptographic keys to authenticate web servers with browser push services without third-party accounts.

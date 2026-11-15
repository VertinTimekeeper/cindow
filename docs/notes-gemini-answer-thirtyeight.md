> 第 38 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer37`，创建 2026-11-11 08:40:11，修改 08:47:17，id p303）。**注意：标题与轮次错位**——本条正文答的是 `Ask thirty-eight`（可见性三旗收口、unlisted 链接、隐藏即时生效与缓存、软删/硬删、路由表、权限模型、观看中被隐藏），而标题写成了 `Answer37`。归属按正文判定。以下为正文忠实转录，SQL 与表格已还原，文字逐行未改。

# Answer37（实为第 38 轮答复）

## 1. Visibility State Architecture and Query Predicates

- Decision: Keep `status` strictly for the background transcoding lifecycle (`PENDING | PROCESSING | COMPLETED | FAILED`), and maintain three explicit boolean columns: `is_unlisted`, `is_hidden`, and `is_deleted`. Do not collapse them into a single status enum.

- Reason: These three flags represent orthogonal concerns driven by different actors at different moments: an uploader sets `is_unlisted` at will, an admin enforces `is_hidden` as a moderation takedown, and deleting a video sets `is_deleted` to start a 30-day tombstone timer. Collapsing them into a single enum causes a combinatorial explosion of states (e.g., `COMPLETED_UNLISTED_HIDDEN`) and creates race conditions if an admin unhides a video that the owner originally intended to be unlisted.

- Query Predicates Across Surfaces:

- Home Feed (`/`):

```sql
WHERE status = 'COMPLETED' AND NOT is_hidden AND NOT is_unlisted AND NOT is_deleted
```

- Search (`/search`):

```sql
WHERE status = 'COMPLETED' AND NOT is_hidden AND NOT is_unlisted AND NOT is_deleted
```

- Watch Page (`/watch/[id]`):

```sql
WHERE status = 'COMPLETED' AND NOT is_deleted AND (NOT is_hidden OR :currentUserRole = 'ADMIN')
```

(Unlisted videos load cleanly if the user has the link; hidden videos throw a 403 error page unless viewed by an admin).

- Media Route (`/api/media/[id]/...`):

```sql
WHERE status = 'COMPLETED' AND NOT is_hidden AND NOT is_deleted
```

(The media endpoint validates signatures and blocking states; unlisted is purely a feed discovery rule and does not block media delivery).

- Studio Feed (`/studio`):

```sql
WHERE user_id = :currentUserId AND NOT is_deleted
```

(Creators see their own videos regardless of unlisted or hidden status, with an alert banner rendered on hidden items).

- Cost: $0 (three indexed boolean columns on the `Video` table).

- Trigger for Revisiting: Introducing fine-grained, user-specific Access Control Lists (ACLs) (e.g., sharing an unlisted video only with specific user IDs).

## 2. Forwarded Unlisted Links and Signed URL Boundaries

- Decision: The forwarded link is strictly the high-level watch page URL (`/watch/[id]`), requiring an active, authenticated database session cookie to load. Media assets remain protected by quantized HMAC signatures (ADR-002) minted on demand with a 1-hour quantization bucket and a 5-hour TTL.

- Reason: "Unlisted" means hidden from discovery algorithms and search indexes—it does not mean public to the open web. Because registration is closed (ADR-005), an unauthenticated person who intercepts a forwarded `/watch/[id]` link is redirected immediately to `/login`. If the recipient is an authenticated member of the instance, the watch page fetches a fresh short-lived signed media token.

- What Leaked URLs Are Worth and How Bypasses Are Stopped:

- If a raw signed media URL (`/api/media/[id]/720p.mp4?expires=...&sig=...`) is leaked, it works without a cookie for at most 5 hours before the quantized signature window expires.

- It cannot become a permanent bypass because refreshing the token requires an active session cookie calling `POST /api/videos/[id]/token`.

- If an unlisted video must be revoked immediately, flipping `is_hidden = true` causes the media route to return `403 Forbidden` (`X-Cindow-Auth: INVALID`) on every subsequent chunk request, regardless of whether the signature has time remaining.

- Cost: $0.

- Trigger for Revisiting: A requirement to share unlisted links with external, unauthenticated guests without granting them platform accounts.

## 3. Immediate Takedowns and Media Route Cache Headers

- Decision: Change the media route cache header to `Cache-Control: private, no-cache, no-transform` on 206 Partial Content responses, and pair it with the watch page's 15-second progress heartbeat to terminate playback instantly on the client.

- Reason: Serving media chunks with `max-age=14400` allows browser disk caches to service seeks and byte ranges without contacting the server. Under `no-cache`, browsers can still store chunks locally, but they are forced to validate requests against Caddy and Next.js before playback. Because the media route verifies `NOT is_hidden` on every request, an admin takedown immediately returns `403 Forbidden` (`X-Cindow-Auth: INVALID`) on the very next unbuffered byte fetch.

- Cost: Negligible (adds a sub-millisecond database/memory lookup per range request; Caddy upstream latency is $<2\text{ ms}$).

- Trigger for Revisiting: VPS CPU saturation caused by thousands of concurrent range-validation requests.

## 4. Soft Delete vs. Hard Delete

- Decision: Enforce a two-stage deletion lifecycle: Soft Delete immediately unlinks video binaries from the VPS disk while preserving database rows for 30 days; Hard Delete purges all relational metadata via automated database cascades after 30 days.

- Reason: VPS NVMe storage (25–40 GB) is your tightest resource bottleneck, requiring immediate file cleanup to prevent Out-Of-Disk crashes. Relational database records take up minimal disk space (a few kilobytes), making it safe to retain comments, danmaku, and audit trails for 30 days to protect against accidental deletions.

- Lifecycle Breakdown:

```text
+-------------------+-----------------------------------------+-----------------------------------------+
| Dimension         | Stage 1: Soft Delete (User Clicks)      | Stage 2: Hard Delete (Day 30 Cron)      |
+-------------------+-----------------------------------------+-----------------------------------------+
| Watch Page        | Returns HTTP 404 Not Found.             | Returns HTTP 404 Not Found.             |
| Media Route       | Returns HTTP 404 Not Found.             | Returns HTTP 404 Not Found.             |
| Physical Disk     | Deleted immediately (`fs.rmSync`).       | No files remain on host disk.           |
| Danmaku & Chat    | Retained in DB (hidden from frontend).  | Cascaded hard delete (`onDelete: Cascade`)|
| Likes & History   | Retained in DB for relational integrity.| Cascaded hard delete.                   |
| Reports           | Preserved; `video_id` remains intact.   | Preserved; `video_id` set to `NULL`.    |
| B2 Remote Repo    | Retained in historical Restic snapshots.| Pruned during monthly admin `prune` run.|
+-------------------+-----------------------------------------+-----------------------------------------+
```

- Cost: $0.

- Trigger for Revisiting: Legal or compliance mandates requiring immediate, zero-delay physical purges of relational rows upon user request.

## 5. Final Authoritative Media Route Table

- Decision: Standardize media delivery, subtitle ingestion, and signature minting under a unified `/api/` routing structure with distinct authentication mechanisms.

- Reason: Isolates session-cookie-authenticated application routes from cookie-free, quantized HMAC media streams, keeping the player performant and preventing cross-site cookie leaks.

#### The Route Table

| Route Name | Final Canonical Address | Allowed Methods | Authenticated By | Credential Type |
| --- | --- | --- | --- | --- |
| Token Issuance | `/api/videos/[id]/token` | `POST` | Authenticated User | Session Cookie (`httpOnly`, `SameSite=Lax`) |
| Video Playback | `/api/media/[id]/[resolution].mp4` | `GET`, `HEAD` | Player Client | Quantized HMAC (`?expires=...&sig=...`) |
| Poster Asset | `/api/media/[id]/poster.webp` | `GET` | Player Client | Quantized HMAC (`?expires=...&sig=...`) |
| Thumbnail Asset | `/api/media/[id]/thumb.webp` | `GET` | Browser Client | Quantized HMAC (`?expires=...&sig=...`) |
| Subtitles | `/api/media/[id]/subtitles.vtt` | `GET` | HTML5 `<track>` | Quantized HMAC (`?expires=...&sig=...`) |

- Cost: $0.

- Trigger for Revisiting: Offloading static image assets (`poster.webp`, `thumb.webp`) to an external object storage bucket or CDN.

## 6. Authorization Model and Role Boundaries

- Decision: Implement a Discretionary Access Control (DAC) model with an Administrative Override, driven by a `role` field (`USER | ADMIN`) on the `User` table.

- Reason: This model keeps authorization simple and scales cleanly when a third or fourth user joins: each user has full control over their own content, while the platform administrator retains full moderation authority.

- Permission Matrix:

- Hide / Unhide Video: Admin only. An uploader cannot hide their video (they use `is_unlisted`), and an uploader cannot unhide a video that an admin flagged as hidden.

- Delete Video: Video Owner (`user_id = session.user.id`) OR Admin.

- Delete Another Person's Danmaku: Video Owner OR Admin. (The owner of the video moderates the comments on their own content; normal users can only delete their own danmaku).

- Account Recovery: Admin only via host CLI scripts.

- Cost: $0 (~20 lines of authorization logic in Server Actions).

- Trigger for Revisiting: Onboarding non-technical community managers who need moderation capabilities without shell access.

## 7. Mid-Stream Takedown Experience and Mechanism

- Decision: When a video is hidden during active playback, the viewer's playback halts within 15 seconds. The player unmounts the stream, clears the media buffer, and displays a full-frame black overlay: *"This video has been hidden by a moderator."*

- The Smallest Mechanism:

1. The client player already sends a watch progress heartbeat to `/api/history` every 15 seconds.

2. The server heartbeat action inspects `video.is_hidden`. If `true`, it responds with `{ status: "HALTED", reason: "VIDEO_HIDDEN" }`.

3. The client handler intercepts this response, runs `video.pause()`, clears `video.src = ""`, unlinks the media element, and renders the takedown UI.

4. If the user seeks or attempts to buffer ahead before the 15-second heartbeat fires, the media route immediately rejects the range request with HTTP 403 (`X-Cindow-Auth: INVALID`), halting playback through the player's native error pipeline.

- Cost: Low ($0, ~8 lines of TypeScript in the heartbeat action and player loop).

- Trigger for Revisiting: Requiring sub-second takedown latency, which would necessitate persistent bidirectional WebSocket connections.

## Key Terms

- Orthogonal State: System dimensions designed to operate completely independently without causing side effects in one another (e.g., whether a video is unlisted is independent of whether it is hidden by moderation).

- Quantized HMAC: A signature generated by rounding timestamps to fixed discrete time buckets (e.g., 1-hour intervals), allowing consistent caching across requests while enforcing strict maximum lifetimes.

- Cache Revalidation (`no-cache`): An HTTP caching directive instructing the browser that it may store a resource, but must validate it with the origin server via conditional headers before using it to satisfy a request.

- Tombstone Record: A database record retained with a deletion flag to preserve historical foreign key relationships and audit trails after an entity has been logically removed.

- Discretionary Access Control (DAC): A security model where the creator or owner of an object sets access policies, supplemented by a superuser or administrative override.

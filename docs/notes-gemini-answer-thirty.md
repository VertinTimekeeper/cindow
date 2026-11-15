> 第 30 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer30`，创建 2026-11-11 08:20:41，修改 08:20:50，id p286）。按正文对齐 `Ask thirty` 七问：无算法下的热门排序、标签用法、弹幕防刷、通知、搜索空态与容错、四页导航、上传表单。以下为正文忠实转录；被备忘录拆散的评分公式、SQL 与 Prisma 模型已还原为代码块，文字逐行未改。

# Answer30

## 1. Homepage Hot List Ranking and View Deduplication

- Decision: Rank videos using a gravity-based time-decay score evaluated directly in PostgreSQL:

$$\text{Score} = \frac{(\text{views} \times 1.0) + (\text{likes} \times 5.0) + (\text{comments} \times 3.0)}{((\text{Age in Hours}) + 2)^{1.5}}$$

Prevent view spam by crediting a view only after 30 seconds of continuous playback, debounced via an encrypted session cookie (v_view_{videoId}) with a 2-hour sliding window.

- Reason: For 2–3 users, machine learning recommendation systems are meaningless. A gravity formula naturally elevates fresh discussions and heavily liked videos while steadily decaying older popular uploads over 48–72 hours. Requiring a 30-second playback threshold paired with session debouncing prevents someone from repeatedly hitting refresh to artificially inflate view counts.

- Query Shape:

```sql
SELECT id, title, duration, created_at, user_id, view_count, like_count, comment_count
FROM "Video"
WHERE is_hidden = false AND status = 'COMPLETED'
ORDER BY (
  (view_count * 1.0 + like_count * 5.0 + comment_count * 3.0) /
  POW((EXTRACT(EPOCH FROM (NOW() - created_at)) / 3600.0) + 2.0, 1.5)
) DESC, id DESC
LIMIT 20;
```

- Cost: $0 (single PostgreSQL query).

- Trigger for Revisiting: Total video count exceeds 500 records where dynamic computation in ORDER BY causes sequential table scans without a pre-computed materialized view.

## 2. Tags as a Lightweight Browsing Dimension

- Decision: Treat tags strictly as clickable search shortcuts, capped at a maximum of 5 tags per video, set exclusively by the uploader during creation or editing. Clicking a tag chip navigates to /search?tag={tagName}. If a tag contains only one video, render that single video card normally with a header showing Tagged with #{tagName} (1 video).

- Reason: In a personal community, complex tag hierarchies or folksonomies create visual clutter. Tags function best as simple keyword filters for grouping related series (e.g., #gaming, #trip2026). Displaying a single video cleanly without placeholder warnings keeps the UI straightforward and avoids dead ends.

- Cost: Low ($0, ~20 lines of UI routing logic).

- Trigger for Revisiting: Users create inconsistent duplicate tags (e.g., #vlog, #Vlog, #vlogs) requiring tag merging or normalization tooling.

## 3. Danmaku Abuse Prevention and Minimal Moderation

- Decision: Enforce a hard client-side and server-side rate limit of 1 comment per 3 seconds per user, reject identical text submissions within $\pm 2$ seconds of the same media timestamp, allow authors and video owners to delete individual danmaku directly from the player timeline, and enable viewers to flag single comments to hide them locally.

- Reason: In a trusted 3-person group, spam is rarely automated; it is usually someone copy-pasting lines or holding down Enter. A 3-second throttle combined with temporal duplicate rejection eliminates 99% of accidental comment storms without requiring complex text filters.

- What is Deliberately NOT Built: No keyword blacklists, no sentiment analysis, no automated regex mutes, and no shadowbanning.

- Cost: Low ($0, ~30 lines of validation logic in route handler).

- Trigger for Revisiting: The site is shared with external users who actively vandalize the playback stream.

## 4. Minimal In-App Notification System

- Decision: Build a single in-app notification center backed by a lightweight notifications table, surfaced as an unread dot badge over the user's top-bar avatar.

- Reason: Without notifications, two-level comment conversations stall because users never realize a reply was posted. Out-of-band notifications (emails, SMS, web push) require external SMTP relays, Apple/Google push credentials, and background delivery workers. An in-app unread indicator keeps conversational loops active for zero monthly cost.

- The Smallest Implementation:

- Triggers:

- Another user replies to your comment.

- Your uploaded video finishes transcoding (COMPLETED).

- An administrator hides your video (is_hidden = true).

- Storage Schema:

```prisma
model Notification {
  id        String   @id @default(cuid())
  userId    String   @map("user_id") // Recipient
  actorId   String   @map("actor_id") // Who triggered it
  type      String   // "REPLY" | "READY" | "MODERATION"
  entityId  String   @map("entity_id") // Video ID or Comment ID
  isRead    Boolean  @default(false) @map("is_read")
  createdAt DateTime @default(now()) @map("created_at")

  @@index([userId, isRead])
}
```

- Clearing: Clicking the avatar opens a dropdown showing the latest 10 notifications and immediately issues an atomic update: UPDATE "Notification" SET is_read = true WHERE user_id = :currentUserId.

- Cost: Low (~2 hours of frontend and backend integration).

- Trigger for Revisiting: Users request mobile push alerts because they do not check the site daily.

## 5. Search Zero-States and Tag Prioritization

- Decision: When a query yields zero results, display: "No videos found matching '{query}'. Try searching by another keyword or explore recent uploads," accompanied by a button linking back to the home feed. Do not implement pinyin conversion or fuzzy typo-tolerance. When a query exactly matches an existing tag, elevate matching tag chips above the video list.

- Reason: For 2–3 users across a few hundred videos, titles and tags represent shared, understood terminology. Adding pinyin phonetic indexing or Levenshtein distance modules increases database dependencies and introduces false-positive matches for small datasets.

- UI on Tag Match: If a user searches for "tokyo", and a tag #tokyo exists:

- Top of results displays: Filter by tag: [#tokyo] (clickable chip).

- Video grid below renders all videos where title ILIKE '%tokyo%' OR description ILIKE '%tokyo%' OR tags.name = 'tokyo', ordered chronologically.

- Cost: Low ($0, standard SQL OR filter).

- Trigger for Revisiting: Search volume scales to hundreds of items where minor spelling errors or pinyin input mistakes frequently cause false zero-result pages.

## 6. Four-Page Navigation Hierarchy and Interface Boundaries

- Decision: Arrange the navigation in strict order: Home (/) $\to$ Search (/search) $\to$ Studio (/studio) $\to$ User Menu (Avatar). On mobile screens, collapse navigation into a fixed bottom tab bar (Home, Search, Studio).

- Reason: Four pages represent the entire functional footprint of the monolith. A fixed bottom tab bar on mobile keeps thumb reach instantaneous, eliminating hidden hamburger drawer menus.

- Where a New Visitor Lands:

- Unauthenticated Visitor: Redirected immediately to /login.

- Authenticated User: Lands directly on the Home Feed (/).

- What MUST NOT Appear in the Top Bar:

- Sign Up / Register Link: Registration is hard-disabled (returns 404); public entry links are deceptive.

- Breadcrumb Trails: Navigating a 4-page flat app requires zero hierarchical path tracing.

- Theme Toggle: Ship with a single, well-calibrated dark theme default; eliminating runtime theme toggles prevents hydration layout shifts.

- Language / Locale Selector: The site is built exclusively in a single shared language.

- Cost: Low ($0, clean Tailwind navigation).

- Trigger for Revisiting: Adding secondary sub-modules (e.g., a photo gallery or live-streaming tab) that overflow the 4-item navigation limit.

## 7. Upload Form Schema, Defaults, and Accidental Public Upload Safeguards

- Decision: Require only the video file and title upon upload, default visibility to Public with a visible option to set to Unlisted, permit metadata edits after upload, and provide an instant visibility toggle during processing to prevent accidental sharing.

- Reason: Mandatory long-form fields discourage casual sharing. Defaulting description and category to clean fallbacks allows a user to drop a file, name it, and submit in seconds.

- Field Specifications:

- Required Fields: Video File (binary stream), Title (text, max 100 characters).

- Defaulted Fields:

- category: Defaults to "General".

- description: Defaults to "" (empty string).

- tags: Defaults to [] (empty list).

- is_unlisted: Defaults to false (visible on site feed).

- Editable Afterwards: Title, Description, Category, Tags, and Thumbnail selection (switching between auto-generated frame captures). Video binary and duration are locked.

- Preventing Accidental Public Uploads:

- Pre-Upload Visibility Check: The upload modal highlights a segmented radio control above the upload button:

```
[●] Community (Visible to all members on home feed)
[○] Unlisted (Hidden from feed; accessible only via direct link)
```

- In-Flight Safeguard: While the video is uploading chunks or sitting in PROCESSING status, the upload card displays a live "Switch to Unlisted" button. If an uploader realizes they selected a private personal clip, clicking the button flips is_unlisted = true immediately before the video transcodes and appears on the home feed.

- Cost: Low (~1 hour of form state handling).

- Trigger for Revisiting: Introducing fine-grained access control lists (ACLs) or role-based upload folders.

## Key Terms

- Gravity (Ranking Algorithm): A ranking model (popularized by Hacker News) where engagement signals are divided by an exponential time factor, causing older content to decay naturally down the list regardless of raw score.

- Folksonomy: A user-generated taxonomy where community members categorize content using open, unstructured tags rather than a rigid top-down directory.

- Pillarboxing: Displaying vertical or 4:3 content inside a wider 16:9 viewport by adding black bars along the left and right edges to avoid stretching the image.

- Unlisted Content: Media accessible to anyone who possesses the direct URL or identifier, but hidden from public feeds, search results, and category pages.

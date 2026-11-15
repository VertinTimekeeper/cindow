> 第 66 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer66`，创建 2026-11-11 10:29:24，修改 10:29:36，id p365）。此稿对应 `Ask sixty-six`（标签与合集）。以下忠实转录，文字逐行未改；被备忘录拍平的 SQL 代码块已按原始行还原。

# Answer66

1. Tag Creation Authority and Spelling Normalization

- Decision: Only the uploader (during upload or metadata edit) and platform administrators can create and attach tags. Normalize all tags at ingestion by lowercasing, stripping leading/trailing whitespace, converting internal whitespace and punctuation to hyphens, and applying Unicode NFC normalization. When entering tags in /studio, an inline autocomplete dropdown surfaces existing canonical tags to encourage reuse.

- Reason: In a 2–3 person setup, tag sprawl does not come from malicious actors; it comes from careless typing variations (e.g., Anime, anime, anime , #anime). Enforcing programmatic slugification (slugify(tag)) directly in the validation schema ensures Sci-Fi and sci fi resolve to the exact same tag entity (sci-fi) without requiring active administrative curation.

- Cost: $0 (~10 lines of Zod transformation logic in the upload validation schema).

- Trigger for Revisiting: Semantic duplication across different words (e.g., vlog vs. daily) becomes frequent, requiring an explicit tag synonym/alias mapping table.

2. Relational Storage vs. Text Arrays and Failure Modes

- Decision: Store tags in a normalized relational schema: a dedicated Tag table (id, name, slug) paired with a VideoTag join table (video_id, tag_id), indexed on both foreign keys. Do not store tags as a comma-separated string or a PostgreSQL text[] array on the Video table.

- What Breaks First if Wrong: If stored as a text[] array on the Video row, tag renaming, tag cleanup, and tag aggregation queries break first. Renaming an existing tag would require scanning and updating every matching Video row, holding row locks and churning the database cache. Similarly, querying a list of all active tags with their counts (SELECT tag, count(*)) requires an expensive unnest() operation across the entire video table, spiking query latency on a 1-vCPU VPS.

- Reason: Normalized relational tables make tag lookups, global renames, and orphan tag pruning atomic $O(1)$ operations on the Tag record, keeping the Video table lean and fast to read.

- Cost: $0 (negligible storage overhead, ~15 KB for indexes).

- Trigger for Revisiting: Write concurrency reaches hundreds of simultaneous tag attachments per second (irrelevant for a private instance).

3. Series / Collections vs. Flat Tags

- Decision: Do not implement series or collections on Day One. When introduced later, only the video author or an administrator can build one.

- What It Gives That a Tag Does Not: Strict ordinal sequence and playback continuity. A tag is a loose, unordered classification (e.g., #gaming, #travel). A collection defines an explicit sequential order (position: 1, 2, 3), providing the player with deterministic "Next Up" navigation, auto-play progression across episodes, and aggregated collection metadata (e.g., series description and poster).

- Reason: With minimal initial content, collections add empty visual hierarchies and UI complexity without utility. Deferring the feature avoids building playlist state management until multi-part videos actually exist.

- Cost: $0.

- Trigger for Revisiting: An uploader publishes a multi-part series (e.g., a multi-day trip or structured tutorial) where manual browsing between parts frustrates viewers.

4. Tag Page Ordering and Distinction from Search

- Decision: A tag page (/tag/[slug]) is ordered strictly reverse-chronologically (ORDER BY created_at DESC) using an indexed join across VideoTag and Video.

- What Makes It Different from Search:

- Exact Binary Filter vs. Fuzzy Scoring: A tag page is a deterministic catalog filter: a video either has the tag or it does not. Search is a probabilistic text-matching query that ranks results by relevance using trigram similarity across titles and descriptions.

- Zero False Positives: A search for "cat" matches a video titled "Catching Up" or a description containing "scattered". A tag page for /tag/cat contains only videos deliberately labeled with that specific tag.

- Reason: Users navigating to a tag expect a reliable, comprehensive chronological record of that category. Search is an exploratory tool for finding a specific video when the exact classification is unknown.

- Cost: $0 (served directly by composite index VideoTag(tag_id, video_id)).

- Trigger for Revisiting: A single tag accumulates over 50 videos, creating demand for sub-sorting by view count or engagement.

5. Tag Page Behavior When All Videos Are Hidden

- Decision: If every video under a tag is soft-deleted (is_deleted = true), unlisted (is_unlisted = true), or moderated (is_hidden = true), the route /tag/[slug] returns an HTTP 404 Not Found, and the tag is excluded from navigation bars and autocomplete chips.

- Reason: Rendering an empty tag page with a header and no videos makes the application look broken. More importantly, serving an empty page confirms to an unprivileged viewer that a tag exists, potentially leaking the existence of moderated or private content. Returning 404 ensures clean page boundaries and avoids exposing hidden metadata.

- Cost: $0 (handled via a HAVING count(visible_videos) > 0 check in the loader query).

- Trigger for Revisiting: Authorized uploaders view tags in /studio, where their own hidden or unlisted videos must remain visible and manageable.

6. Tag Count Ceilings and Purpose

- Decision: Enforce a strict limit of 5 tags per video.

- Why a Limit Exists:

- Visual Clutter: Video cards on mobile have limited horizontal room. Displaying more than 3 to 5 tags causes badges to wrap onto multiple lines, pushing titles down and triggering layout instability.

- Taxonomy Dilution (Tag Stuffing): Without a limit, uploaders tend to attach dozens of broad, semi-relevant tags to maximize visibility. A tight ceiling forces the uploader to pick the most accurate descriptors.

- Database Guardrails: Capping tags at 5 guarantees that the VideoTag join table expands by at most $5 \times N$ rows, keeping join lookups small and predictable in PostgreSQL memory buffers.

- Cost: $0 (enforced via z.array(z.string()).max(5) in the upload schema).

- Trigger for Revisiting: Integrating specialized archival categorization (e.g., multi-tier metadata like location, equipment, year, and subject) requiring more tag slots.

7. Non-Destructive Future Migration for Collections

- Decision: Introduce collections as a standalone Collection entity paired with an ordered join table CollectionItem, leaving the existing Tag and VideoTag tables completely untouched.

- The Minimal Migration:

```sql
CREATE TABLE "Collection" (
  "id" TEXT PRIMARY KEY, -- CUIDv2
  "title" TEXT NOT NULL,
  "description" TEXT,
  "user_id" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "CollectionItem" (
  "collection_id" TEXT NOT NULL REFERENCES "Collection"("id") ON DELETE CASCADE,
  "video_id" TEXT NOT NULL REFERENCES "Video"("id") ON DELETE CASCADE,
  "position" INTEGER NOT NULL,
  PRIMARY KEY ("collection_id", "video_id"),
  UNIQUE ("collection_id", "position")
);

CREATE INDEX "idx_collection_item_video" ON "CollectionItem"("video_id");
```

- Reason: Tags and collections serve fundamentally different needs: tags are unordered categorical labels, while collections are sequential, curated playlists. Introducing collections as an independent schema module requires zero column changes on Video, zero data backfills, no table locks, and zero modifications to existing tag queries.

- Cost: $0 (an instantaneous, non-blocking DDL migration).

- Trigger for Revisiting: Adding nested sub-collections or collaborative playlists with shared editing permissions across users.

Key Words and Phrases

- Unicode NFC Normalization: A standard process that converts visually identical Unicode characters (like accented letters or composite Chinese characters) into a single, consistent binary representation.

- Slugification: The process of converting a display string into a clean, URL-safe, lowercase alphanumeric string with hyphens (e.g., "Web Dev!" $\to$ "web-dev").

- Join Table: A relational database table containing foreign keys linking two other tables together, used to implement clean many-to-many relationships.

- Tag Stuffing: The bad practice of overloading an asset with excessive or irrelevant tags to game search and recommendation algorithms.

- Ordinal Position: An integer value assigned to an item in a list that explicitly defines its sequence or ranking relative to other items (e.g., Episode 1, Episode 2).

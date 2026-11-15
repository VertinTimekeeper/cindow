> 第 40 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer40`，创建 2026-11-11 08:51:24，修改 08:51:36，id p310）。**注意：标题写成 `Answer41`**，正文答的是 `Ask forty`（中文搜索）。归属按正文判定。以下为正文忠实转录，SQL 与 TS 片段已还原，文字逐行未改。

# Answer41（实为第 40 轮答复）

## 1. Search Implementation Strategy for Chinese Text

- Decision: Implement search using plain ILIKE substring matching backed by a pg_trgm GIN index, deliberately rejecting to_tsvector('simple', ...) and custom Chinese parser extensions like pg_jieba or zhparser.

- Behavior on Chinese Titles:

- to_tsvector('simple', ...): Fails completely. It segments tokens strictly by whitespace. Because Chinese does not use spaces between words, an entire title like "我的东京旅行" becomes a single discrete token ('我的东京旅行'). A search for "东京" (Tokyo) produces zero matches unless the user types the entire string from the beginning with a prefix wildcard.

- Chinese parser extensions (pg_jieba / zhparser): Accurately segments sentences into semantic words ("我的", "东京", "旅行"). However, it requires compiling non-standard C-extensions into the PostgreSQL Docker image and managing external dictionary files that drift over time.

- pg_trgm: Breaks strings into 3-character trigrams. For Chinese queries of 3 or more characters, it indexes effectively. For 1- or 2-character queries (e.g., "东京" or "猫"), it cannot form standard trigrams and causes PostgreSQL to fall back to a sequential scan.

- ILIKE: Performs an exact byte- and character-level substring match. It reliably matches arbitrary 1-character, 2-character, or multi-word Chinese queries anywhere within a title without tokenization assumptions or external dictionaries.

- Reason: For a private platform with 2–3 users and a few hundred videos, ILIKE delivers 100% search recall for arbitrary Chinese words, works natively inside standard postgres:16-alpine Docker containers, and requires zero external C-dependencies or dictionary updates.

- Cost: $0.

- Trigger for Revisiting: Search latency on short 1- to 2-character queries exceeds 50 ms due to sequential scans across a large catalog.

## 2. Substring Indexing and Silent Index De-optimization

- Decision: Build a Generalized Inverted Index (GIN) using the gin_trgm_ops operator class from the native pg_trgm extension on title and description.

- Index Definition:

```sql
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX idx_videos_search_trgm ON "Video" USING gin (
  (title || ' ' || COALESCE(description, '')) gin_trgm_ops
);
```

- Usable Query Shape: The query must match the exact indexed expression directly using the ILIKE operator:

```sql
WHERE (title || ' ' || COALESCE(description, '')) ILIKE '%' || :query || '%'
```

- Silently Disabling Query Shape:

- Expression Mismatch: Querying WHERE title ILIKE '%...%' OR description ILIKE '%...%' when the index was built on the concatenated expression (title || ' ' || COALESCE(description, '')). PostgreSQL cannot split the concatenated GIN index to satisfy two separate OR conditions and defaults to a sequential scan.

- Function Wrapping: Wrapping columns in non-indexed transformations (e.g., WHERE LOWER(title) ILIKE ... or WHERE unaccent(title) ILIKE ...).

- Queries Under 3 Characters: While the query still executes and returns accurate results, queries with fewer than 3 characters (e.g., "日本", "猫") cannot extract standard trigrams, causing the query planner to bypass the GIN index and execute a sequential scan.

- Reason: A single composite functional index covers both title and description in one lookup without requiring separate index unions.

- Cost: $0 (~5 MB index overhead on disk).

- Trigger for Revisiting: Adding multi-attribute metadata searches (e.g., searching within user display names or comments simultaneously).

## 3. Result Ordering and Stable Cursor Pagination

- Decision: Order search results strictly by chronological recency (ORDER BY created_at DESC, id DESC), rejecting relevance- or similarity-based scoring.

- Reason: Calculating relevance (via similarity() or text-rank scoring) generates non-unique floating-point scores that produce pagination drift. If multiple videos share identical relevance scores, cursor pagination based on (score, id) breaks down when records update. Chronological ordering provides an immutable, monotonically decreasing composite cursor that guarantees zero duplicates and zero skipped records across page boundaries:

```sql
SELECT id, title, duration, created_at, user_id
FROM "Video"
WHERE status = 'COMPLETED'
  AND is_hidden = false
  AND is_unlisted = false
  AND is_deleted = false
  AND (title || ' ' || COALESCE(description, '')) ILIKE '%' || :query || '%'
  AND (
    :cursor_created_at::timestamptz IS NULL 
    OR (created_at, id) < (:cursor_created_at, :cursor_id)
  )
ORDER BY created_at DESC, id DESC
LIMIT :limit;
```

- Cost: $0.

- Trigger for Revisiting: Catalog scales past 1,000 videos where users demand keyword-density or match-location ranking over chronological sorting.

## 4. Dual Matching: Titles vs. Tags

- Decision: Enforce a single chronological ranking for the primary video grid, but elevate matching tags to a prominent filter chip component pinned above the results.

- Ranking Rule: Videos matching a tag carry the same chronological weight in the main feed as videos matching a title; no synthetic scoring arithmetic is applied.

- The Interface: When a user searches for "东京":

- Top Header: If an exact or partial tag match exists, render a dedicated clickable chip: Tag Match: [#东京] (12 videos) — Click to filter strictly by this tag

- Video Feed: Renders all videos where title ILIKE '%东京%' OR description ILIKE '%东京%' OR tags.name = '东京', sorted strictly by created_at DESC, id DESC.

- Reason: Blending title relevance scores and tag weights into a single formula creates unpredictable sorting that confuses users. Elevating matching tags as UI chips gives users an immediate, one-click path to narrow their search without compromising the predictability of chronological paging.

- Cost: Low ($0, ~25 lines of frontend UI and a lightweight Prisma tag query).

- Trigger for Revisiting: Tags outgrow simple grouping labels and become formal hierarchical categories.

## 5. Query Edge Case Handling

- Decision: Validate and sanitize search strings at the API layer using a Zod schema before queries reach PostgreSQL:

- Empty Query (""): Return an empty result array ([]) immediately with HTTP 200; execute 0 database queries.

- Single Character (e.g., "猫", "a"): Execute the standard query. PostgreSQL falls back to a sequential scan, which evaluates across small tables in under 3 ms.

- 200-Character Query: Truncate the input to a maximum of 50 characters at the schema validation boundary (z.string().trim().max(50)).

- Punctuation Only (e.g., ",,, ... ???"): Strip non-alphanumeric and non-CJK characters using a regular expression:

```ts
const sanitized = query.replace(/[^\p{L}\p{N}]/gu, "").trim();
```

- If sanitized.length === 0, return an empty result set immediately with an inline banner: "Please enter a valid search term."

- Reason: Pre-filtering protects the database from pathological regular expression scans, GIN index thrashing, and unnecessary connection allocations while preserving seamless single-character lookups for common Chinese terms.

- Cost: $0 (~10 lines of TypeScript in src/app/api/search/route.ts).

- Trigger for Revisiting: Adding support for advanced search syntax (e.g., boolean operators like + or -, and quoted exact-phrase matches).

## 6. Performance Ceilings and Scale Triggers

- Decision: Maintain the ILIKE + pg_trgm architecture up to 5,000 videos, monitoring execution duration via EXPLAIN (ANALYZE, BUFFERS). Replace it with a dedicated Chinese lexical search engine once p95 query latency crosses 50 ms.

- Metrics to Measure:

- Rows Scanned: Tracking pg_stat_user_tables.seq_scan vs. idx_scan.

- Query Latency: Average and p95 execution time logged via pg_stat_statements.

- Buffer Cache Hits: shared_blks_hit vs. shared_blks_read.

- The Ceiling Numbers:

- Up to 1,000 videos: ILIKE executes in $< 10\text{ ms}$ even on un-indexed sequential scans.

- 1,000 to 5,000 videos: GIN index handles 3+ character queries in $< 5\text{ ms}$; 1- to 2-character sequential scans take 15–35 ms.

- $> 5,000$ videos: Sequential scans on a 1-vCPU host begin exceeding 50 ms, competing with active video streams for CPU cycles.

- What Replaces It Then: Compile pg_jieba into the PostgreSQL Docker container image and transition search columns to formal tsvector generated columns using the jiebacfg dictionary.

- Cost: $0 now; ~4 hours of migration work when the 5,000-video threshold is reached.

- Trigger for Revisiting: Catalog hits 5,000 videos or p95 search latency consistently exceeds 50 ms.

## 7. Search Visibility and Discovery Isolation

- Decision: Search strictly enforces public discovery invariants:

```sql
WHERE status = 'COMPLETED'
  AND is_hidden = false
  AND is_unlisted = false
  AND is_deleted = false
```

- Exact Title Match Behavior:

- Unlisted Videos: Cannot be found via search, even if the user searches for the exact, full title. Unlisted videos are discoverable strictly via direct link (/watch/[id]).

- Hidden Videos: Cannot be found via search, even by the original uploader. Hidden videos are accessible only to administrators inside the dedicated /studio moderation interface.

- Reason: Allowing exact-title searches to reveal unlisted videos turns the search endpoint into an enumeration vector, allowing users to probe and discover private links. Enforcing strict non-discovery preserves the integrity of unlisted and moderated states across all client views.

- Cost: $0.

- Trigger for Revisiting: Introducing an admin-only global search toggle within an administrative dashboard.

## Key Terms

- CJK Characters: An acronym for Chinese, Japanese, and Korean character sets, which use logographic glyphs rather than whitespace-delimited alphabetic words.

- Trigram: A continuous sequence of three characters extracted from a string, used by pg_trgm to accelerate pattern-matching and fuzzy searches.

- Sequential Scan (Seq Scan): A database execution strategy where the engine reads every row in a table sequentially from disk, efficient for tiny tables but slow on large datasets.

- Enumeration Vector: A security loophole where an attacker can guess identifiers, titles, or filenames to discover hidden or unlisted resources that should not be publicly accessible.

- Functional Index: A database index built on the result of an expression or function (such as string concatenation) rather than a raw, direct column value.

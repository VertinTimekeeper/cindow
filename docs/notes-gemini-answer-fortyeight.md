> 第 48 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer48`，创建 2026-11-11 09:11:24，修改 09:11:46，id p327；首次扫描时标题显示为小写 `answer48`，同一笔记）。以下忠实转录，仅把被备忘录拍平的 SQL/Bash 片段还原为代码块，文字逐行未改；LaTeX 公式保留原样。

# Answer48

### 1. Counter Storage, Computation, and Drift

- Decision: Store view_count, like_count, and comment_count as denormalized integer columns directly on the Video table. Do not compute counts dynamically via COUNT(*) during read requests. Update them atomically within the corresponding mutation transactions (e.g., prisma.video.update({ where: { id }, data: { like_count: { increment: 1 } } })), and reconcile drift weekly via a background synchronization query.

- Reason: Running dynamic aggregate queries (COUNT(*)) across child tables on a 20-video feed card list forces repeated joins and index scans on every single page load. On a 1 GB VPS with a 20-connection database ceiling, reading pre-calculated integers directly from the video row takes less than 1 ms.

- What a Reader Sees When Drift Occurs: If a background transcode, failed transaction, or manual deletion causes the counter to drift (e.g., the row counter says "5 likes", but the user only sees 4 like entries in the drawer), the user sees a minor cosmetic mismatch. The interface does not crash or block playback. The weekly reconciliation script silently repairs the integer value:

```sql
UPDATE "Video" v
SET like_count = (SELECT COUNT(*) FROM "VideoLike" vl WHERE vl.video_id = v.id);
```

- Cost: $0 (~10 lines of SQL in a weekly cron script).

- Trigger for Revisiting: Concurrent write volume exceeds dozens of likes per second on a single video, creating row-lock contention on the Video table.

### 2. Unique Constraints Across Soft Deletions

- Decision: Enforce uniqueness using Partial Unique Indexes in PostgreSQL (CREATE UNIQUE INDEX idx_users_active_email ON "User"(email) WHERE is_deleted = false;). Reject tombstone mutation hacks and never drop uniqueness constraints.

- Reason: A standard UNIQUE(email) constraint treats soft-deleted rows as active collisions, permanently blocking a former user from re-registering with their original email address. Mutating the email during deletion (e.g., updating to alice@example.com.deleted.1731300000) corrupts historical audit trails. A partial unique index checks for collisions strictly among active accounts (is_deleted = false), ignoring soft-deleted rows entirely.

- What This Means for a Deleted Person's Email: The original email string remains intact in the soft-deleted record for administrative logs and dispute resolution, but the partial index ignores it. The user (or someone else) can register a brand-new account using that exact same email address immediately.

- Cost: $0 (native PostgreSQL feature, zero storage overhead over standard unique indexes).

- Trigger for Revisiting: Strict data-privacy regulations (e.g., GDPR right-to-be-forgotten) mandate that email strings must be cryptographically hashed or physically wiped upon account closure.

### 3. Foreign Key Indexing and Cascade Delete Costs

- Decision: Explicitly index foreign key columns on high-volume child tables: Comment(video_id), Danmaku(video_id), WatchHistory(user_id, video_id), and VideoLike(video_id). Deliberately avoid cascading hard deletes (ON DELETE CASCADE) from Video to high-volume time-series tables (Danmaku).

- Reason: PostgreSQL does not automatically index foreign key columns. When a row in the parent table (Video) is updated or locked, PostgreSQL must execute a sequential scan across un-indexed child tables to ensure referential integrity. In a high-traffic video with 20,000 danmaku entries, executing an ON DELETE CASCADE inside an interactive transaction attempts to delete all 20,000 child rows at once. This exhausts memory buffers, writes massive WAL logs, holds an exclusive table lock, and stalls the entire 1-vCPU server for seconds.

- Where Cascade Delete Costs Too Much: On Danmaku and WatchHistory. Instead of an interactive cascade, the application soft-deletes the parent video (is_deleted = true) and lets an asynchronous background maintenance job delete child rows in small, batched chunks (LIMIT 1000).

- Cost: $0 (~10 MB disk space for the foreign key B-tree indexes).

- Trigger for Revisiting: Transitioning to a distributed data layer or microservices architecture where foreign key constraints are enforced at the application layer.

### 4. Index Inventory, Feed Cursor Requirements, and Unused Index Pruning

- Decision: Maintain a strict, minimal inventory of six indexes:

1. Primary Keys on all tables (automatic B-trees).
2. Feed Discovery Composite Index:

```sql
CREATE INDEX idx_videos_feed_cursor ON "Video" (created_at DESC, id DESC)
WHERE status = 'COMPLETED' AND NOT is_hidden AND NOT is_unlisted AND NOT is_deleted;
```

3. Foreign Keys: Comment(video_id), Danmaku(video_id, timecode), WatchHistory(user_id, video_id), VideoLike(video_id).
4. Trigram Text Search: GIN index on (title || ' ' || COALESCE(description, '')).

- Feed and Cursor Needs: The feed requires <i>only</i> the partial composite index on (created_at DESC, id DESC). This single index resolves both the visibility filter and the stable cursor pagination in one pass, without touching rows that are unlisted, hidden, or processing.

- Rule for Dropping an Unused Index: Check index usage statistics via pg_stat_user_indexes. If idx_scan == 0 after 30 days of production traffic (excluding unique constraint indexes), drop it immediately:

```sql
SELECT indexrelname, idx_scan FROM pg_stat_user_indexes WHERE idx_scan = 0;
```

- Reason: Every index consumes valuable space in PostgreSQL's 128 MB shared_buffers and adds CPU overhead on every write. Unused indexes steal memory from the kernel page cache.

- Cost: $0.

- Trigger for Revisiting: Introducing complex multi-attribute feed filtering (e.g., combinations of tags, length, and date ranges) that cannot be serviced by the primary composite index.

### 5. Hot List Query Scaling at 5,000 Videos

- Decision: At 5,000 videos, the bottleneck is **the shape of the query, not an index issue**. Do not attempt to index the dynamic formula. Instead, change the query shape to pre-filter by a static temporal window (created_at > NOW() - INTERVAL '7 days') before applying the gravity math.

- Reason: The gravity ranking formula relies on dynamic time decay:

$$\text{Score} = \frac{(\text{views} \times 1.0) + (\text{likes} \times 5.0) + (\text{comments} \times 3.0)}{((\text{Age in Hours}) + 2)^{1.5}}$$

Because the denominator changes continuously with NOW(), the resulting value is volatile. A B-tree index cannot index expressions containing non-immutable functions like NOW(). Without a pre-filter, PostgreSQL must perform a sequential scan over all 5,000 rows, calculate floating-point exponential math for each one, and sort them in work_mem. On a 1-vCPU machine, this takes ~20–40 ms. Pre-filtering to the last 7 days uses the existing created_at index, shrinking the sorting pool to ~50–100 candidate rows and executing in under 2 ms.

- Cost: $0 (~1 line change in the Prisma/SQL query).

- Trigger for Revisiting: Total uploads within a 7-day window exceed 1,000 videos, requiring a pre-computed materialized view refreshed every 10 minutes.

### 6. Schema Migration Costs and Locking Boundaries

- Decision: Classify all schema migrations into three operational categories: Zero-Downtime Safe, Table-Locking, and Multi-Deploy Splits. Never run table-locking migrations during peak traffic.

- The Migration Boundaries:

- Safe While Serving Traffic (Zero-Downtime):

- Adding a nullable column.

- Adding a column with a static default value (in PostgreSQL 11+, DEFAULT values on new columns update metadata instantly without rewriting table rows).

- Creating an index using CREATE INDEX CONCURRENTLY (avoids table read/write locks).

- Locks the Table (Requires Scheduled Maintenance Window):

- Changing a column's data type (forces a full table rewrite with an ACCESS EXCLUSIVE lock).

- Adding a column with a volatile default (e.g., DEFAULT clock_timestamp()).

- Adding a foreign key constraint without NOT VALID.

- Must Be Split Across Two Deployments:

- Renaming or dropping an active column.

- Deploy 1: Add the new column, dual-write to both old and new columns in application code, and backfill legacy data.

- Deploy 2: Switch all read operations to the new column, stop writing to the old column, and drop the legacy column in a background cleanup migration.

- Reason: Table rewrites hold exclusive locks. On a single-core machine with a 20-connection pool, even a 2-second lock causes incoming HTTP requests to pile up, quickly exhausting database connections and throwing 502 errors to active viewers.

- Cost: $0 (enforced via development process).

- Trigger for Revisiting: Adopting an automated schema linting tool (e.g., atlas or squawk) to fail GitHub PRs that contain blocking migration patterns.

### 7. Catching Silent Index De-optimizations Post-Deploy

- Decision: Implement an automated post-deployment smoke check (scripts/audit-query-plans.sh) that runs EXPLAIN (FORMAT JSON) on the three critical production queries (Feed, Watch Page Metadata, and Search) against the newly migrated database and asserts that "Node Type" does not equal "Seq Scan" on tables with more than 100 rows.

- The Check:

```bash
#!/usr/bin/env bash
set -eo pipefail

PLAN=$(docker compose exec -T postgres psql -U postgres -d cindow -t -A -c \
  "EXPLAIN (FORMAT JSON) SELECT id FROM \"Video\" WHERE status = 'COMPLETED' AND NOT is_hidden AND NOT is_unlisted AND NOT is_deleted ORDER BY created_at DESC, id DESC LIMIT 20;")

if echo "$PLAN" | grep -q '"Node Type": "Seq Scan"'; then
  echo "[DEPLOY ERROR] Feed query regressed to Sequential Scan!"
  exit 1
fi
echo "[DEPLOY PASS] Query plan verified: Index Scan active."
```

- Reason: Minor code modifications—such as accidentally wrapping a column in an un-indexed function (e.g., LOWER(title)), subtle type mismatches between string and enum parameters, or missing statistics—can cause PostgreSQL's cost-based query optimizer to silently drop an index and fall back to a full table scan. Waiting for users to complain about sluggish playback or checking server load after an outage is too late. A fast, automated check during deployment verification catches index regressions before the deployment script completes.

- Cost: $0 (~15 lines of shell script, adds $< 1$ second to deployments).

- Trigger for Revisiting: Application queries expand to dynamic user-constructed filters where query plan shapes vary based on arbitrary runtime arguments.

### Key Terms

- Partial Index: An index built over a subset of a table defined by a conditional WHERE clause, drastically reducing index size and maintenance overhead by indexing only relevant rows.

- Denormalization: A database optimization technique where redundant copies of data (such as aggregate totals or counts) are stored directly within a record to avoid expensive join or aggregation queries at read time.

- Access Exclusive Lock: The most restrictive PostgreSQL lock mode, which conflicts with all other lock types (including read queries), completely blocking table access until the transaction commits.

- Volatile Function: A function in SQL (such as NOW() or random()) whose output can change across successive calls within a single query, preventing the query planner from using standard static index lookups.

- Sequential Scan (Seq Scan): A database access pattern where the storage engine reads every table block from disk sequentially, efficient for tiny tables but devastating to CPU and I/O performance as row counts scale.

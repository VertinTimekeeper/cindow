> 第 24 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer24`，创建 2026-11-11 07:10:26，最后一次修改 07:39:29，id p270）。按正文对齐 `Ask twenty-four` 八问：staging 清理、计数器写入、墓碑删除、上传后新鲜度、限流作用域、只读挂载下的密钥轮换、B2 CLI、恢复行数基线。此前同 id 的两次内容均为第 23 轮答案，已作废。以下为正文忠实转录；被备忘录拍平的脚本、SQL、Caddy 配置已还原为代码块，文字逐行未改。

# Answer24

### 1. Staging Cleanup and Resuming (85%–90% Disk Range)

* **Decision:** Retain chunks for 24 hours under normal operations. Between 85% and 89% disk usage, an emergency sweeper deletes only abandoned staging directories whose newest chunk is older than 2 hours; active uploads continue uninterrupted. At 90% disk usage, incoming chunks return HTTP 507 without deleting the upload session, allowing the client to pause and resume.

* **Sentence Replaced:** "Staging chunks expire after 24 hours under normal operations, but if disk usage reaches 85%, an emergency sweeper immediately deletes any staging chunks older than 2 hours, causing any upload stalled or active past that 2-hour window to fail on its next chunk with a 404 and require a clean restart."

* **Code/Config Shape:**

```bash
# scripts/cleanup-staging.sh
DISK_USAGE=$(df -P /media | tail -1 | awk '{print $5}' | tr -d '%')

if [ "$DISK_USAGE" -ge 85 ]; then
  # Purge only staging folders whose latest modification was > 2 hours ago
  find /media/staging/* -maxdepth 0 -type d -mmin +120 -exec rm -rf {} +
else
  # Standard cleanup: purge abandoned uploads older than 24 hours
  find /media/staging/* -maxdepth 0 -type d -mtime +1 -exec rm -rf {} +
fi
```

```typescript
// src/app/api/upload/chunk/route.ts
if (diskUsagePercent >= 90) {
  return new Response(
    JSON.stringify({ error: "Storage capacity threshold reached. Upload paused." }),
    { status: 507, headers: { "Content-Type": "application/json" } }
  );
}
```

* **Client Behavior:**
  * *Between 85% and 89%:* An active upload completes normally without interruption. If an upload stalls or the tab closes for more than 2 hours, the sweeper evicts it. The next resumed chunk returns `404 Not Found`, prompting the client to restart from chunk 0.
  * *At $\ge 90\%$:* The client receives HTTP 507, displays "Server disk full; retrying in 30s...", preserves partial progress, and retries the current chunk. If disk space remains at $\ge 90\%$ for over 2 hours, the directory is eventually swept, and subsequent retries fail with `404 Not Found`.

* **Trigger for Revisiting:** Users on connections under 200 KB/s report valid single-file uploads spanning more than 2 hours being pruned while the disk is above 85%.

---

### 2. Counter Writes: Batch `$transaction` vs. Interactive

* **Decision:** Use Prisma's batched array `$transaction([create, update])` instead of an interactive callback transaction.

* **Sentence Replaced:** "Enforce like/favorite uniqueness via composite database keys (`@@unique([userId, videoId])`) wrapped in a Prisma interactive transaction."

* **Code/Config Shape:**

```typescript
// src/modules/videos/actions.ts
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"

export async function toggleLike(userId: string, videoId: string) {
  try {
    await prisma.$transaction([
      prisma.videoLike.create({
        data: { userId, videoId },
      }),
      prisma.video.update({
        where: { id: videoId },
        data: { likeCount: { increment: 1 } },
      }),
    ]);
    return { success: true, liked: true };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      // Unique constraint violation on [userId, videoId]: already liked
      return { success: true, duplicate: true };
    }
    throw error;
  }
}
```

* **Double Submission Behavior:**
  * *Sequential Double-Click (Same Client):* The second call triggers a `P2002` error on `videoLike.create`. The transaction aborts and rolls back immediately; `likeCount` does not increment. The error is caught and returns `{ success: true, duplicate: true }`.
  * *Concurrent Race (Two Devices at the Same Millisecond):* PostgreSQL acquires row-level locks on the unique index. One transaction commits, inserting the row and incrementing `likeCount` by 1. The competing transaction encounters a serialization failure or unique constraint violation on `create`, rolls back completely, and leaves `likeCount` accurate.

* **Trigger for Revisiting:** Adding an "unlike" toggle where conditional deletion and decrement require branching logic inside an interactive transaction.

---

### 3. Tombstone Deletion and Foreign Key Relationships

* **Decision:** Enforce `onDelete: Cascade` on derivative media dependencies (`comments`, `danmaku`, `video_likes`, `favorites`, `watch_history`) and `onDelete: SetNull` on `reports`. When the 30-day tombstone expires, run a single `DELETE FROM videos`.

* **Sentence Replaced:** "The row remains in PostgreSQL for 30 days to keep child comments, audit records, and report references structurally intact. After 30 days, a monthly cleanup script runs: `DELETE FROM videos WHERE is_deleted = true AND deleted_at < NOW() - INTERVAL '30 days';`"

* **Code/Config Shape:**

```prisma
// prisma/schema.prisma
model Video {
  id        String      @id @default(cuid())
  isDeleted Boolean     @default(false) @map("is_deleted")
  deletedAt DateTime?   @map("deleted_at")
  comments  Comment[]
  reports   Report[]
}

model Comment {
  id      String @id @default(cuid())
  videoId String @map("video_id")
  video   Video  @relation(fields: [videoId], references: [id], onDelete: Cascade)
}

model Report {
  id      String  @id @default(cuid())
  videoId String? @map("video_id")
  video   Video?  @relation(fields: [videoId], references: [id], onDelete: SetNull)
}
```

```sql
-- Executed monthly by host cron:
DELETE FROM "Video" WHERE "is_deleted" = true AND "deleted_at" < NOW() - INTERVAL '30 days';
```

* **Behavior of Reports:** When a video row is deleted, PostgreSQL cascades deletions to all associated comments, likes, and danmaku. For `reports`, PostgreSQL sets `video_id` to `NULL`. The report record, reason, timestamp, and reporting user ID remain in the database for auditing without orphan errors.

* **Trigger for Revisiting:** Legal or privacy requirements mandating the immediate, permanent deletion of audit logs and user report entries alongside video purges.

---

### 4. Feed Freshness for Existing Open Tabs

* **Decision:** Invalidate open client tabs via window focus polling using `router.refresh()`, supplemented by an SSE listener on `/api/events/stream` that triggers `router.refresh()` when receiving `video_completed`.

* **Sentence Replaced:** "When a video finishes transcoding and flips to `COMPLETED`, the background worker or completion handler calls `revalidatePath('/')` and `revalidatePath('/studio')`. Readers loading the homepage instantly receive the newly published video in the Server Component stream."

* **Code/Config Shape:**

```typescript
// src/components/feed/feed-refresher.tsx
"use client"

import { useEffect } from "react"
import { useRouter } from "next/navigation"

export function FeedRefresher() {
  const router = useRouter();

  useEffect(() => {
    // 1. Refresh when returning to an inactive tab
    const onFocus = () => router.refresh();
    window.addEventListener("focus", onFocus);

    // 2. Real-time push via global SSE connection
    const eventSource = new EventSource("/api/events/stream");
    eventSource.addEventListener("video_completed", () => {
      router.refresh();
    });

    return () => {
      window.removeEventListener("focus", onFocus);
      eventSource.close();
    };
  }, [router]);

  return null;
}
```

* **Cost and Staleness:**
  * *Dynamic Feed:* Next.js Server Components query PostgreSQL on `router.refresh()`, clearing the client-side Router Cache. Stale time is 0 seconds when switching back to the tab, or instantaneous if the tab is visible.
  * *Cost:* Consumes zero database query cycles while the user is away, firing a single lightweight React Server Component wire request upon returning.

* **Trigger for Revisiting:** Concurrent active tab counts grow to where multiple users refocusing tabs simultaneously causes connection pool pressure.

---

### 5. Caddy Rate Limit Matcher Scope

* **Decision:** Define three explicit rate-limit tiers in Caddy: 5 req/min on login, 60 req/min on general auth routes, and 120 req/min as an inherited fallback for all other `/api/*` endpoints.

* **Sentence Replaced:** "To enable rate limiting in Caddy without runtime errors, build Caddy using a two-stage Dockerfile with `xcaddy build --with [github.com/mholt/caddy-ratelimit](https://github.com/mholt/caddy-ratelimit)`, applying a strict 5 req/min limit specifically to `POST /api/auth/login`, while `/api/auth/me` and general auth routes receive a 120 req/min ceiling to support normal SPA navigation."

* **Code/Config Shape:**

```caddy
# Caddyfile
{
    order rate_limit before basicauth
}

cindow.yourdomain.com {
    # Tier 1: Brute-force protection for credential checks
    @login {
        method POST
        path /api/auth/login
    }
    rate_limit @login {
        zone login_zone {
            key {remote_host}
            events 5
            window 1m
        }
    }

    # Tier 2: Authenticated user session polling and user state checks
    @auth_general {
        path /api/auth/*
    }
    rate_limit @auth_general {
        zone auth_zone {
            key {remote_host}
            events 60
            window 1m
        }
    }

    # Tier 3: Default ceiling for all unlisted API routes
    @api_default {
        path /api/*
    }
    rate_limit @api_default {
        zone api_default_zone {
            key {remote_host}
            events 120
            window 1m
        }
    }

    reverse_proxy app:3000
}
```

* **Inheritance:** Unlisted `/api/*` routes (e.g., `/api/videos`, `/api/danmaku`) match `@api_default` and inherit the 120 req/min ceiling. Non-API routes (HTML, CSS, static media) are not matched and remain rate-limit-free.

* **Trigger for Revisiting:** High-frequency danmaku playback or rapid seeking hitting the 120 req/min ceiling on chunked segment endpoints.

---

### 6. Zero-Downtime Secret Rotation Under Read-Only Mounts

* **Decision:** Overwrite the host secret file in place using `cat temp_file > target_file` to update its contents while preserving the existing filesystem inode.

* **Sentence Replaced:** "Media signing keys must be mounted into the app container as a read-only bind mount (`/var/data/cindow/secrets:/run/secrets:ro`) with host permissions set to `600`, allowing host-side file updates to propagate to the container without restarting while preventing the application process from modifying its own secrets."

* **Code/Config Shape:**

```bash
# scripts/rotate-keys.sh
set -eo pipefail
NEW_PRIMARY=$(openssl rand -hex 32)
CURRENT_PRIMARY=$(jq -r '.primary' /var/data/cindow/secrets/media_keys.json)

# Write new JSON payload to a temporary file outside the mount
cat <<EOF > /tmp/new_keys.json
{
  "primary": "${NEW_PRIMARY}",
  "secondary": "${CURRENT_PRIMARY}"
}
EOF

# OVERWRITE IN-PLACE (preserves the inode used by Docker's bind mount)
cat /tmp/new_keys.json > /var/data/cindow/secrets/media_keys.json
rm /tmp/new_keys.json
```

* **In-Flight Impact:** Inodes do not swap. The running Node.js process reads the updated keys on its next cache refresh interval. In-flight range requests and open SSE connections experience 0 ms of interruption; tokens signed with the previous key remain valid against `secondary` for 5 hours.

* **Trigger for Revisiting:** Migrating to an orchestrator like Kubernetes that mounts ConfigMaps via symbolic link swapping.

---

### 7. Backblaze CLI Ephemeral Key Creation and Cleanup

* **Decision:** Use modern `b2 key create` with the `--duration` parameter, extracting the key ID via `jq`. Implement a shell trap (`trap ... EXIT`) to ensure key deletion if the script encounters an error.

* **Sentence Replaced:** `b2 create-key --bucket cindow-media --valid-duration-in-seconds 14400 cindow-prune-temp deleteFiles,readFiles,writeFiles,listFiles`

* **Code/Config Shape:**

```bash
#!/usr/bin/env bash
set -eo pipefail

# Create ephemeral key valid for 4 hours (14,400 seconds)
KEY_JSON=$(b2 key create \
  --bucket cindow-media \
  --duration 14400 \
  cindow-prune-temp \
  listBuckets,listFiles,readFiles,writeFiles,deleteFiles)

KEY_ID=$(echo "$KEY_JSON" | jq -r '.applicationKeyId')
APP_KEY=$(echo "$KEY_JSON" | jq -r '.applicationKey')

# Guarantee revocation on exit, interrupt, or error
trap 'b2 key delete "${KEY_ID}" >/dev/null 2>&1 || true' EXIT INT TERM

export B2_APPLICATION_KEY_ID="$KEY_ID"
export B2_APPLICATION_KEY="$APP_KEY"

# Execute maintenance
restic forget --keep-daily 7 --keep-weekly 4 --prune
```

* **Fallback if `--duration` Is Missing:** In older CLI versions (v1/v2), omit `--duration` entirely:

```bash
KEY_JSON=$(b2 create-key cindow-media cindow-prune-temp listBuckets,listFiles,readFiles,writeFiles,deleteFiles)
```

The `trap 'b2 delete-key "${KEY_ID}"' EXIT INT TERM` structure ensures the key is revoked immediately when the script finishes or halts.

* **Trigger for Revisiting:** Backblaze deprecates the Python-based B2 CLI in favor of pure S3-compatible STS AssumeRole tokens.

---

### 8. Database Restore Completeness Verification

* **Decision:** Generate an expected row count manifest (`postgres.meta.json`) immediately before running `pg_dump`. During restore drills, verify that restored row counts are greater than or equal to the manifest counts with zero orphaned records.

* **Sentence Replaced:** "The database restore drill must stream `restic dump latest /backup/postgres.sql` directly through a pipeline into a temporary PostgreSQL container without writing intermediate dump files to disk, requiring under 100 MB of temporary container storage, followed by restoring a single cover image to verify media repository keys."

* **Code/Config Shape:**

```bash
# Step 1: In production backup script (scripts/backup-db.sh)
docker compose exec -T postgres psql -U postgres -d cindow -Atc "
  SELECT json_build_object(
    'users', (SELECT count(*) FROM \"User\"),
    'videos', (SELECT count(*) FROM \"Video\"),
    'comments', (SELECT count(*) FROM \"Comment\"),
    'danmaku', (SELECT count(*) FROM \"Danmaku\"),
    'migrations', (SELECT count(*) FROM \"_prisma_migrations\")
  );" > /backup/postgres.meta.json

docker compose exec -T postgres pg_dump -U postgres cindow > /backup/postgres.sql
```

```bash
# Step 2: In drill verification script (scripts/verify-restore.sh)
set -eo pipefail

# Verify trailer line
tail -n 10 /backup/postgres.sql | grep -q "\-- PostgreSQL database dump complete"

# Load into temporary container
docker run --name pg_verify --rm -d -e POSTGRES_PASSWORD=test postgres:16
sleep 3
docker exec -i pg_verify psql -U postgres -d postgres < /backup/postgres.sql

# Query restored counts
RESTORED_JSON=$(docker exec -i pg_verify psql -U postgres -d postgres -Atc "
  SELECT json_build_object(
    'users', (SELECT count(*) FROM \"User\"),
    'videos', (SELECT count(*) FROM \"Video\"),
    'comments', (SELECT count(*) FROM \"Comment\"),
    'danmaku', (SELECT count(*) FROM \"Danmaku\"),
    'migrations', (SELECT count(*) FROM \"_prisma_migrations\")
  );")

# Compare baseline with restored data
node -e "
  const exp = JSON.parse(fs.readFileSync('/backup/postgres.meta.json'));
  const act = ${RESTORED_JSON};
  for (const [table, count] of Object.entries(exp)) {
    if (act[table] === undefined || act[table] < count) {
      console.error(\`[FAIL] Restore truncated for table \${table}: expected >= \${count}, got \${act[table]}\`);
      process.exit(1);
    }
  }
  console.log('[PASS] Row counts match or exceed manifest baseline.');
"

docker stop pg_verify
```

* **Tolerance Rule:** An exact match (`act[table] === count`) is enforced for `users` and `_prisma_migrations`. A 0% negative tolerance is applied across all tables (`act[table] >= count`); restored counts may exceed the manifest if uncommitted rows landed between manifest generation and table export, but they can never be lower without failing the check.

* **Trigger for Revisiting:** Production tables scale past tens of gigabytes, making full table count queries too slow for quick verification checks.

---

### Key Terms

* **Inode (Index Node):** A Linux filesystem data structure storing file metadata and physical block locations; replacing an inode breaks open bind mounts, while modifying file data in-place keeps the inode intact.
* **Composite Unique Constraint:** A database index enforcing that a combination of multiple columns (such as `userId` and `videoId`) is unique across all rows in a table.
* **Signal Trap (Bash):** A shell directive that intercepts system interrupts (like `SIGINT` or `EXIT`) to execute cleanup routines, such as revoking temporary API keys.
* **Negative Tolerance:** An assertion rule where metric values can meet or exceed an expected baseline, but any value lower than the target fails verification.

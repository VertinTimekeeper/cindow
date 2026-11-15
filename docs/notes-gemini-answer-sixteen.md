> 第 16 轮 Gemini 回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer16`），以下为正文忠实转录。

# Answer16

**1. Next.js Caching, Dynamic Routes, and User Data Leaks**

- **Decision:** Mark all page routes reading authentication or user state as dynamically rendered (`export const dynamic = 'force-dynamic'`). Do not use `revalidate` at the route segment level for user-facing pages. Restrict `unstable_cache` strictly to public, non-personalized database queries (e.g., site metadata, public category trees).
- **Reason:** Reading `cookies()` in App Router opts that route into dynamic rendering automatically. If you attempt to override this with `revalidate` or wrap user-dependent queries in `unstable_cache` with static cache keys, Next.js will cache the evaluated output in the shared Data Cache.
- **The Specific Mistake:** Wrapping a query that reads user data or cookies inside `unstable_cache` using a static key without appending the user's ID:

```ts
// CATASTROPHIC: Serves User A's profile to User B
const getUserProfile = unstable_cache(
  async () => fetchProfileFromDb(cookies().get('session')?.value),
  ['user-profile'] // Shared static cache key!
);
```

- **Cost:** Low ($0).
- **Trigger condition:** Any page, layout, or query that reads session cookies or headers.

**2. Prisma Client Singleton and Connection Pool Sizing**

- **Decision:** Attach `PrismaClient` to `globalThis` in development. Explicitly configure PostgreSQL connection pooling in your database connection string by appending `?connection_limit=5`.
- **Reason:** Next.js development hot-reloads re-evaluate modules on every file change, creating a new `PrismaClient` instance each time while leaving old connection pools open. On a 1-vCPU VPS running PostgreSQL with the default `max_connections = 100`, 5 connections is the sweet spot: it prevents RAM starvation, keeps connection allocation lightweight, and leaves plenty of connections free for your background transcode worker and maintenance tasks.
- **Cost:** Low ($0, 10 lines of setup).
- **Trigger condition:** Initializing the database client module.

```ts
// src/lib/prisma.ts
import { PrismaClient } from "@prisma/client"

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    datasourceUrl: process.env.DATABASE_URL, // DATABASE_URL="postgresql://...?connection_limit=5"
  });

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;
```

- **First Symptom of Pool Exhaustion:** API requests hang for several seconds and then crash with: `PrismaClientKnownRequestError: Timed out fetching a connection from the pool.`

**3. Atomic Increments, Isolation Levels, and Lost Updates**

- **Decision:** Use atomic field updates: `prisma.video.update({ where: { id }, data: { viewCount: { increment: 1 } } })`.
- **Reason:** A single SQL `UPDATE videos SET view_count = view_count + 1 WHERE id = ...` is fully atomic under PostgreSQL's default Read Committed isolation level. The database engine secures an exclusive row-level lock on that specific tuple during the write, preventing race conditions without needing Repeatable Read or Serializable transactions.
- **Where Lost Updates Still Occur:** A lost update occurs if you read the record into Node memory first and then write back the calculated value:

```ts
// RACE CONDITION: Two concurrent requests read count = 10; both write count = 11
const video = await prisma.video.findUnique({ where: { id } });
await prisma.video.update({ where: { id }, data: { viewCount: video.viewCount + 1 } });
```

- Even wrapping this in `prisma.$transaction(async (tx) => ...)` will **still lose updates** under Read Committed unless you run a raw `SELECT ... FOR UPDATE` to lock the row upon reading.
- **Cost:** Low ($0).
- **Trigger condition:** Mutating counters (views, likes, coins, danmaku counts).

**4. Interactive Transaction Timeouts and Media Operations**

- **Decision:** Keep transactions strictly bounded to fast database operations. Never execute filesystem writes, chunk stitching, network requests, password hashing, or ffmpeg commands inside `prisma.$transaction()`.
- **Reason:** Prisma's interactive transactions default to a **5000 ms (5-second) timeout** (with a 2-second acquisition timeout). Transcoding a 100 MB clip takes tens of seconds; writing a 50 MB chunk to disk can take hundreds of milliseconds.
- **What Happens on Long Transactions:** The transaction timer expires in the background. When your code finally attempts its next database write, Prisma throws: `Transaction API error: Transaction already closed: Transaction is rolled back due to timeout.` Any database changes made earlier in that transaction are rolled back, while files already written to disk become orphaned.
- **Cost:** Low ($0).
- **Trigger condition:** Writing multi-table database operations.

**5. Feed Query Optimization and Stable Cursor Pagination**

- **Decision:** Use `select` to specify the exact fields required for the feed card instead of `include`. Define a composite index in `schema.prisma`: `@@index([createdAt(sort: Desc), id(sort: Desc)])`.
- **Reason:** `include` fetches every column on the joined relations (including heavy metadata, biographies, and unused timestamps). `select` minimizes data transfer between PostgreSQL and Node. For pagination, sorting by `createdAt DESC` alone causes unpredictable row skipping or duplicate entries when multiple videos share identical timestamps; a composite cursor on `(createdAt, id)` guarantees strict determinism.
- **Cost:** Low ($0).
- **Trigger condition:** Building the main feed and paginated category lists.

```prisma
// schema.prisma
model Video {
  id        String   @id @default(cuid())
  title     String
  createdAt DateTime @default(now())
  // ... other fields
  @@index([createdAt(sort: Desc), id(sort: Desc)])
}
```

```ts
// Query implementation
const videos = await prisma.video.findMany({
  take: limit + 1,
  skip: cursor ? 1 : 0,
  cursor: cursor ? { createdAt_id: { createdAt: cursor.createdAt, id: cursor.id } } : undefined,
  orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  select: {
    id: true,
    title: true,
    coverUrl: true,
    duration: true,
    viewCount: true,
    user: { select: { id: true, name: true, avatarUrl: true } },
    category: { select: { id: true, name: true } },
  },
});
```

**6. Server Actions vs. Route Handlers and CSRF Exposure**

- **Decision:**
  - **Like, Comment, Delete:** Use **Server Actions**.
  - **Upload:** Use **Route Handlers** (streaming chunk endpoints).
- **Reason:** Server Actions provide direct integration with React transitions, optimistic UI updates, and type safety for small JSON-like payloads. Route Handlers are required for file uploads because Server Actions buffer entire request bodies in memory before executing, which will crash your Node process on large video files.
- **CSRF Exposure Under `SameSite=Lax`:**
  - *Server Actions:* Next.js App Router automatically inspects the incoming Origin and Host headers for all Server Actions. If the Origin does not match the host, Next.js rejects the action outright, making them secure against cross-site exploitation by default.
  - *Route Handlers:* Next.js does **not** perform automatic Origin validation on custom Route Handlers (`/api/...`). Although SameSite=Lax cookies are not sent on cross-site fetch or POST requests, top-level navigations or misconfigured forms could still target them. You must assert the Origin header manually in your middleware or within the Route Handler.
- **Cost:** Low ($0).
- **Trigger condition:** Implementing any data-mutating endpoint.

**7. `next/image` with Local Media on 1-vCPU VPS**

- **Decision:** Do **not** use `next/image` optimization for video covers or posters. Serve covers directly via your web server or set `unoptimized: true` on the `<Image/>` component (or use plain `<img loading="lazy" />`).
- **Reason:** Next.js uses `sharp` to transcode, resize, and compress images on the fly. On a single-vCPU instance, opening a feed containing 20 video cards triggers 20 simultaneous image transformation jobs. This instantly pegs the CPU to 100%, starves the Node.js event loop, and introduces multi-second delays for active video playback.
- **Cost / Settings:** Setting `unoptimized: true` bypasses the Sharp pipeline entirely, costing $0 in CPU overhead while serving the static .jpg file directly.
- **Failure Mode:** Process starvation, dropped video streams, and intermittent 502/504 gateway errors.
- **Trigger condition:** Rendering video thumbnails and user avatars.

**8. ffmpeg Resource Contention and Process Scheduling**

- **Decision:** Configure ffmpeg inside the worker using `-threads 1`, wrap its process execution with `nice -n 19`, and constrain the worker container in `docker-compose.yml` to `cpus: "0.75"`.
- **Reason:**
  - `nice -n 19` is the primary lever: it tells the Linux kernel scheduler that ffmpeg has the lowest possible execution priority. Whenever Next.js or Caddy needs CPU cycles to handle a network request or stream video bytes, the kernel preempts ffmpeg immediately.
  - `-threads 1` prevents libx264 from spawning multiple worker threads that thrash CPU caches on a 1-core machine.
  - `cpus: "0.75"` in Docker Compose acts as a hard ceiling, guaranteeing that the background worker cannot consume more than 75% of available CPU time slices over any given window.
- **Cost:** Low ($0).
- **Trigger condition:** Spawning transcoding jobs in `scripts/worker.ts`.

**9. Disk Space Safeguards and Log Rotation**

- **Decision:**
  - Set up three monitoring thresholds: **75%** (Warning notification), **85%** (Aggressive cleanup of staging chunks older than 2 hours), and **90%** (Emergency circuit breaker: reject uploads).
  - Configure Docker and Caddy log rotations to a maximum file size of 10 MB with 3 retained backups.
  - At 90% disk capacity: Immediately return **507 Insufficient Storage** on upload initialization routes, pause background transcoding, and alert the maintainer.
- **Reason:** Running completely out of disk space on a single VPS causes PostgreSQL to halt abruptly (due to WAL write failures), which can lead to table corruption and container lockups.
- **Cost:** Low ($0).
- **Trigger condition:** Scheduled disk health check script.

```yaml
# docker-compose.yml (Logging setup for all containers)
logging:
  driver: "json-file"
  options:
    max-size: "10m"
    max-file: "3"
```

```text
# Caddyfile
log {
    output file /var/log/caddy/access.log {
        roll_size 10MiB
        roll_keep 3
    }
}
```

**10. Bind-Mount File Ownership and Container Rebuilds**

- **Decision:** Standardize the host storage path ownership to match the unprivileged container user UID/GID (Node official images use UID 1000:1000). Run `chown -R 1000:1000 /var/data/cindow/media` on the VPS host once during provisioning.
- **Reason:** When host paths are bind-mounted into Docker containers, Linux file permissions on the host are enforced directly. If the directory on the host is created by root (UID 0), an unprivileged Node container (`USER node`, UID 1000) will be denied write access. Running `chmod` inside a Dockerfile has zero effect on host folders mounted at runtime.
- **What Breaks First:** The first chunk write will immediately throw: `EACCES: permission denied, open '/media/staging/...'`.
- **Cost:** Low ($0, 1 shell command).
- **Trigger condition:** Host setup and container volume mounting.

**11. Error Taxonomy and Prisma Constraint Translation**

- **Decision:** Standardize API responses using a uniform error structure `{ error: { code: string, message: string } }`. Translate raw Prisma database errors into clean, user-friendly responses before sending them to the client.
- **Reason:** Exposing raw database exceptions reveals internal schema names, constraints, and table structures to the client, while confusing users with technical database terminology.
- **Cost:** Low ($0, one error handling utility).
- **Trigger condition:** Handling errors in Route Handlers and Server Actions.

**Taxonomy Mapping**

- **400 Bad Request:** Malformed payload, invalid JSON syntax. *(User visible)*
- **401 Unauthorized:** Missing, expired, or invalid session cookie. *(User visible: "Please sign in")*
- **403 Forbidden:** Valid session, but user does not own the target resource, or HMAC signature is expired/invalid. *(User visible: "Access denied")*
- **404 Not Found:** Video ID, comment ID, or user record does not exist. *(User visible: "Item not found")*
- **409 Conflict:** State collisions (e.g., trying to like an already liked video, unique constraint hit). *(User visible)*
- **422 Unprocessable Entity:** Zod validation failure, unreadable video stream from ffprobe. *(User visible: field-level error messages)*
- **500 Internal Server Error:** Unhandled code exceptions, connection pool dropouts. *(Generic user message: "Something went wrong on our end")*
- **503 Service Unavailable:** Emergency circuit breaker tripped (disk > 90%), database undergoing maintenance. *(User visible: "Service temporarily unavailable")*

**Prisma Unique Constraint Translation**

Catch `PrismaClientKnownRequestError` with code `P2002`:

```ts
if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
  const target = (error.meta?.target as string[]) || [];
  if (target.includes("email")) {
    return Response.json(
      { error: { code: "EMAIL_EXISTS", message: "That email is already registered." } },
      { status: 409 }
    );
  }
  return Response.json(
    { error: { code: "DUPLICATE_ENTRY", message: "This item already exists." } },
    { status: 409 }
  );
}
```

**12. Media Signing Key Rotation Without Playback Interruption**

- **Decision:** Implement dual-key verification using two environment variables: `MEDIA_SIGNING_KEY_PRIMARY` and `MEDIA_SIGNING_KEY_SECONDARY`.
- **Reason:** Rotating a single signing secret instantly breaks playback for anyone currently watching a video, as their next byte-range request will be rejected with a 403.
- **Rotation Procedure:**
  1. *Generation:* All new media URLs are signed strictly with `MEDIA_SIGNING_KEY_PRIMARY`.
  2. *Verification:* The media endpoint first validates the incoming signature against PRIMARY. If validation fails, it checks the signature against SECONDARY.
  3. *Rotation Step:*
     - Copy the current PRIMARY key into `MEDIA_SIGNING_KEY_SECONDARY`.
     - Generate a new random secret and assign it to `MEDIA_SIGNING_KEY_PRIMARY`.
     - Deploy the updated environment variables.
  4. *Decommissioning:* Keep both keys in place for the full validity window of your URLs (e.g., 5 hours). Once that window closes, clear `MEDIA_SIGNING_KEY_SECONDARY`.
- **What the Client Sees:** Zero disruption. In-flight playback requests succeed against the secondary key, while new page loads and token refreshes immediately use the primary key.
- **Cost:** Low ($0, ~15 lines of code).
- **Trigger condition:** Scheduled key rotation or periodic security updates.

**Key Terms**

- **Data Cache:** Next.js's server-side cache that stores the results of `fetch` requests and functions wrapped in `unstable_cache` across requests and deployments.
- **Read Committed:** The default transaction isolation level in PostgreSQL, where queries only see data committed before the query began, and write locks are held until the transaction finishes.
- **Lost Update:** A concurrency bug where two processes read the same state and write back conflicting changes, causing one of the updates to be silently overwritten and lost.
- **CPU Preemption:** The operating system temporarily interrupting a lower-priority running task (like video transcoding) to allocate compute power to a higher-priority task (like serving an HTTP request).
- **Circuit Breaker:** A design pattern that halts execution of specific operations (such as incoming file uploads) when a subsystem reaches a critical failure threshold (like 90% disk space) to protect overall system stability.

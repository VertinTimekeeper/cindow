> 第 20 轮 Gemini 回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer 20`，创建 2026-11-11 00:13:18，创建时名为 `New Note`，00:13:31 改名）。以下为正文忠实转录。

# Answer 20

## 1. First-Deploy Rate Limiting and Login Protection

- **Decision:** Enforce Caddy-level rate limiting on /api/auth/* and host-level fail2ban on first deploy; keep internal Next.js application-layer progressive delay deferred.
- **Replacement Sentence:** "Before exposing port 443, Caddy must enforce a strict rate limit of 5 requests per minute per IP on POST /api/auth/login, backed by a fail2ban jail scanning Caddy access logs for repeated 401 responses, while internal Next.js application-layer progressive delay remains deferred."
- **Cost:** $0 (~20 minutes of Caddyfile and fail2ban jail configuration).
- **Trigger for Revisiting:** A legitimate user is locked out due to forgotten credentials, or access logs indicate distributed credential stuffing bypassing single-IP thresholds.

## 2. Media Route 403 Status Carrier and Client Probe

- **Decision:** Use the custom HTTP response header X-Cindow-Auth (EXPIRED vs. INVALID) as the authoritative carrier for 403 responses on /api/media/[id]. The `<video>` element observes neither headers nor JSON bodies (it fires a generic error event with MEDIA_ERR_NETWORK); the client reads the carrier using a zero-body HEAD probe:

```ts
const res = await fetch(mediaUrl, { method: "HEAD" });
const reason = res.headers.get("X-Cindow-Auth"); // "EXPIRED" | "INVALID"
```

- **Replacement Sentence:** "HTTP 403 responses from the media endpoint must convey expiration versus invalidity via the X-Cindow-Auth header (EXPIRED or INVALID), which the client inspects via a zero-body HEAD request upon encountering a `<video>` DOM error event."
- **Cost:** $0 (5 lines of TypeScript in the route handler).
- **Trigger for Revisiting:** Placing the media route behind an intermediary reverse proxy or CDN that strips custom headers.

## 3. Database Connection Pool Arithmetic and Sixth Request Behavior

- **Decision:** Configure connection_limit=5 in the application's Prisma connection string alongside one dedicated, unpooled pg.Client for the singleton LISTEN connection (6 connections total against PostgreSQL).
- **Replacement Sentence:** "With connection_limit=5 in the Prisma connection string and a separate unpooled pg.Client for LISTEN, exactly 5 concurrent queries can execute; a sixth concurrent query waits in Prisma's client queue for up to 10 seconds before throwing a pool checkout timeout error."
- **Cost:** $0.
- **Trigger for Revisiting:** Production logs emit PrismaClientKnownRequestError: Timed out fetching a connection from the pool during regular concurrent usage.

## 4. Staging Chunk Retention and Emergency Eviction

- **Decision:** Retain chunks for 24 hours under normal conditions; trigger an aggressive purge of chunks older than 2 hours only when disk usage reaches or exceeds 85%.
- **Replacement Sentence:** "Staging chunks expire after 24 hours under normal operations, but if disk usage reaches 85%, an emergency sweeper immediately deletes any staging chunks older than 2 hours, causing any upload stalled or active past that 2-hour window to fail on its next chunk with a 404 and require a clean restart."
- **Cost:** $0 (~25 lines of script in the cleanup cron).
- **Trigger for Revisiting:** Regular uploads fail because cross-border network speeds legitimately require more than 2 hours to transmit large files during periods of elevated disk usage.

## 5. AST-Aware Schema Audit Gate

- **Decision:** Replace the line-level regex with an AST block parser that indexes models into oldModels and newModels, exempting entirely new model blocks while enforcing that any field added to an existing model has ? or @default(...).

```js
// scripts/audit-schema.mjs

import { execSync } from "child_process"

const baseSchema = execSync("git show origin/main:prisma/schema.prisma", { encoding: "utf8" });
const headSchema = execSync("git show HEAD:prisma/schema.prisma", { encoding: "utf8" });

function parseModels(schema) {
  const models = new Map();
  const modelRegex = /model\s+(\w+)\s+{([^}]+)}/g;
  let match;
  while ((match = modelRegex.exec(schema)) !== null) {
    const [, name, body] = match;
    const fields = new Set(
      body.split("\n")
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith("//") && !l.startsWith("@@"))
        .map((l) => l.split(/\s+/)[0])
    );
    models.set(name, { fields, raw: body });
  }
  return models;
}

const oldModels = parseModels(baseSchema);
const newModels = parseModels(headSchema);

for (const [name, { raw }] of newModels.entries()) {
  if (!oldModels.has(name)) continue; // New model: permitted
  const oldFields = oldModels.get(name).fields;
  for (const line of raw.split("\n").map((l) => l.trim()).filter(Boolean)) {
    if (line.startsWith("//") || line.startsWith("@@")) continue;
    const [field] = line.split(/\s+/);
    if (!oldFields.has(field)) {
      if (!line.includes("?") && !line.includes("@default")) {
        console.error(`Forbidden: Non-nullable field "${field}" added to existing model "${name}" without a default value.`);
        process.exit(1);
      }
    }
  }
}

console.log("Schema audit passed.");
```

- **Replacement Sentence:** "The pre-push schema audit must parse model blocks into distinct model-to-field maps between origin/main and HEAD, exempting any fields inside models that do not exist in the base schema while enforcing that new fields in existing models contain ? or @default."
- **Cost:** $0 (~45 lines of Node.js in scripts/audit-schema.mjs).
- **Trigger for Revisiting:** Introducing non-model Prisma block structures such as view or composite types.

## 6. Zero-Downtime Signing Key Rotation

- **Decision:** Read media signing keys from an in-memory object backed by a local JSON file (/run/secrets/media_keys.json) reloaded on a 30-second TTL cache, rather than using static environment variables that demand a process restart. In-flight range requests and open connections remain uninterrupted, validating against secondary until the rotation window closes.
- **Replacement Sentence:** "To achieve genuinely uninterrupted key rotation, read primary and secondary signing keys from an in-memory cached file on disk refreshed on a short TTL rather than static environment variables, allowing in-flight requests and subsequent range queries with older signatures to validate against the secondary key without container restarts."
- **Cost:** $0 (~25 lines of TypeScript).
- **Trigger for Revisiting:** Adopting a container orchestrator with native atomic secret-reloading capabilities.

## 7. Upload Capacity Checks and Storage Exhaustion

- **Decision:** Run the primary disk capacity check at POST /api/upload/init (which validates file size against available space before granting an uploadId), followed by a secondary check on POST /api/upload/chunk. If disk usage exceeds 90%, the server returns 507 Insufficient Storage and purges /media/staging/{uploadId}/ immediately.
- **Replacement Sentence:** "Disk space must be evaluated at POST /api/upload/init before chunks are sent, and re-verified on each POST /api/upload/chunk; if disk capacity exceeds 90%, the endpoint returns HTTP 507 Insufficient Storage and immediately purges the staging directory for that uploadId."
- **Cost:** $0 (~20 lines of route logic).
- **Trigger for Revisiting:** Moving media storage off the local VPS disk onto an object storage bucket.

## 8. Pre-DNS Deployment Health Verification

- **Decision:** Differentiate Caddy ingress from container readiness before public DNS migration by separating the public HTTP redirection check from an internal container loopback check.
- **Replacement Sentence:** "Before changing DNS, confirm Caddy is running by verifying curl -s -o /dev/null -w '%{http_code}' -H 'Host: yourdomain.com' `http://<VPS_IP>/` returns 308, and confirm the application stack is healthy by verifying docker compose exec app curl -s -o /dev/null -w '%{http_code}' [http://127.0.0.1:3000/api/auth/me](http://127.0.0.1:3000/api/auth/me) returns 307 or 401, treating 502, 500, or connection drops as deployment failure."
- **Cost:** $0.
- **Trigger for Revisiting:** Altering Caddy's default HTTP-to-HTTPS redirection behavior or adding custom local TLS certificates for pre-flight testing.

## 9. Zero-Staging Database Restore Drill

- **Decision:** Pipe the decompressed SQL dump from restic dump directly into a temporary PostgreSQL container over a Unix pipe, avoiding writing dump files to the host disk.

```bash
docker run --name pg_drill --rm -d -e POSTGRES_PASSWORD=test postgres:16
sleep 3
restic dump latest /backup/postgres.sql | docker exec -i pg_drill psql -U postgres -d postgres
docker exec -i pg_drill psql -U postgres -d postgres -c "SELECT count(*) FROM videos;"
docker stop pg_drill

restic restore latest --target /tmp/drill-media --include "*/cover.jpg"
rm -rf /tmp/drill-media
```

- **Replacement Sentence:** "The database restore drill must stream restic dump latest /backup/postgres.sql directly through a pipeline into a temporary PostgreSQL container without writing intermediate dump files to disk, requiring under 100 MB of temporary container storage, followed by restoring a single cover image to verify media repository keys."
- **Cost:** $0 (~5 minutes of execution time).
- **Trigger for Revisiting:** Database dump sizes exceeding available Docker container memory overhead.

## 10. Canonical Architecture Decision Records

- **Decision:** Freeze the ADR roster to five canonical records representing the non-negotiable architectural boundaries:
  - ADR-001 (Database Sessions): Authentication must rely strictly on PostgreSQL database-backed sessions validated via httpOnly, SameSite=Lax cookies; stateless JWTs and client-side token storage are strictly prohibited.
  - ADR-002 (Quantized HMAC Media Streaming): Media endpoints must authenticate access solely through short-lived, quantized HMAC-SHA256 query string signatures using a 1-hour bucket and 5-hour TTL, and must never read cookies or session tables.
  - ADR-003 (Decoupled Worker Transcoding): Video transcoding must run asynchronously via a database-backed job queue in a separate worker process using nice -n 19 and -threads 1, writing to atomic temporary files with a 30-second database heartbeat.
  - ADR-004 (Append-Only Backup Credentials): The production VPS must possess only an append-only Backblaze B2 application key with write and list permissions; all snapshot pruning and deletion operations must run from an administrative machine using temporary ephemeral keys.
  - ADR-005 (Closed Registration and Firewall Boundaries): Public registration is hard-disabled at the API level with all accounts created via administrative CLI, and the host firewall must expose strictly ports 80, 443, and an SSH port protected by fail2ban.
- **Replacement Sentence:** "The authoritative platform ADRs are ADR-001 (Database Sessions), ADR-002 (Quantized HMAC Media Streaming), ADR-003 (Decoupled Worker Transcoding), ADR-004 (Append-Only Backup Credentials), and ADR-005 (Closed Registration and Firewall Boundaries), superseding all earlier exploratory drafts."
- **Cost:** $0.
- **Trigger for Revisiting:** Fundamental architectural changes such as multi-region deployment or moving to external compute infrastructure.

## 11. Health Query Syntax and Shebang Formatting

- **Decision:** Add the missing semicolon between SQL queries in the weekly review command, properly escaping strings, and isolate the shebang on line 1 of the audit script.
- **Runnable Weekly Health Check Command:**

```bash
ssh vps "df -h /var/data/cindow/media | tail -1; docker compose -f /opt/cindow/docker-compose.yml exec -T postgres psql -U postgres -d cindow -c 'SELECT count(*) AS failed_videos FROM videos WHERE status = '\''FAILED'\''; SELECT count(*) AS active_sessions FROM sessions;'"
```

- **First Two Lines of scripts/audit-pr.sh:**

```bash
#!/usr/bin/env bash
# Pre-push audit gate: blocks PRs that modify protected single-owner files or introduce non-nullable schema columns.
```

- **Replacement Sentence:** "The weekly health check must execute as a single escaped command with semicolons terminating each SQL statement (...status = 'FAILED'; SELECT count(*) FROM sessions;'), and scripts/audit-pr.sh must place #!/usr/bin/env bash exclusively on line 1 with comments starting on line 2."
- **Cost:** $0.
- **Trigger for Revisiting:** Modifying shell environments or changing database credentials.

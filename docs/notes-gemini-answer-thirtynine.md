> 第 39 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer39`，创建 2026-11-11 08:43:17，修改 08:47:18，id p307）。按正文对齐 `Ask thirty-nine` 七问：部署命令序列、镜像标签与保留数、迁移与启动顺序、转码中被部署、观看与上传同时遭遇重启、静态 chunk 连续、回滚窗口。以下为正文忠实转录；被备忘录拍平的脚本已还原为代码块，文字逐行未改（含原件的 `ciondow-app` 拼写）。

# Answer39

## 1. The Deployment Command Sequence

- Decision: Execute a three-stage deploy: local verification on the laptop, code push, and an automated SSH script execution on the VPS that compiles the image, runs migrations, swaps containers, and warms the cache.

- Reason: Running the schema and bundle audits locally prevents broken code from ever reaching the Git remote. Building the image directly on the VPS eliminates the need for an external container registry or CI pipeline.

- Exact Command Sequence:

- On the Laptop (Workstation):

```bash
# 1. Run local audit gates
node scripts/audit-schema.mjs
bash scripts/audit-perf.sh

# 2. Commit and push to main
git add .
git commit -m "release: $(date +%Y%m%d%H%M)"
git push origin main

# 3. Trigger remote deploy via SSH
ssh vps "cd /opt/cindow && bash scripts/deploy.sh $(git rev-parse --short HEAD)"
```

- On the VPS (scripts/deploy.sh <COMMIT_SHA>):

```bash
#!/usr/bin/env bash
set -eo pipefail

TAG=$1

# 4. Pull source
git pull origin main

# 5. Build image tagged with current commit hash
docker compose build --build-arg COMMIT_SHA="${TAG}" app worker
docker tag ciondow-app:latest "ciondow-app:${TAG}"

# 6. Apply database migrations before booting new code
docker compose run --rm app npx prisma migrate deploy

# 7. Recreate containers with new image
docker compose up -d --no-deps --remove-orphans app worker

# 8. Warm up routes via loopback
docker compose exec -T app curl -fsS -o /dev/null http://127.0.0.1:3000/
docker compose exec -T app curl -fsS -o /dev/null http://127.0.0.1:3000/api/auth/me

# 9. Prune old untagged builder cache
docker image prune -f
```

- Cost: $0 (~3 to 5 minutes execution time).

- Trigger for Revisiting: VPS memory or CPU becomes too constrained during Next.js production builds, causing active video playback to stutter.

## 2. Image Tagging, Retention, and Rollback Naming

- Decision: Tag application images with the 7-character Git commit SHA (ciondow-app:<commit-sha>) alongside :latest, retain exactly two images on disk (current and previous), and execute rollbacks by passing the target commit hash to scripts/rollback.sh <target-sha>.

- Reason: Commit SHA tags provide deterministic traceability between running containers and Git history. Retaining only the current and immediately preceding image consumes roughly 600 MB of total disk space, staying well within VPS storage constraints while allowing an instantaneous rollback without rebuilding.

- Cost: $0 (~300 MB of disk storage per retained image).

- Trigger for Revisiting: Disk capacity alerts requiring immediate purging of all historical image layers.

## 3. Migration Sequencing and Boot Failure Recovery

- Decision: Run database migrations before the new application container starts (docker compose run --rm app npx prisma migrate deploy). If the migration succeeds but the new application container fails to boot, roll back the code deployment immediately; do not roll back the database schema.

- Reason: Architectural Rule #5 (Schema Audit Gate) guarantees that all schema changes to existing tables are strictly additive (new columns must be nullable or possess an @default). Because the migration is backward-compatible, the existing, running application container continues to operate normally against the updated schema. Attempting an automated down-migration on a failed boot introduces high risks of data loss.

- Recovery Procedure if App Fails to Boot:

- Detect failure via health check: loopback warm-up returns non-200 or container exits.

- Keep the newly migrated database intact.

- Re-point Docker Compose back to the previous image tag:

```bash
docker compose up -d --no-deps app worker
```

- Fix the application boot defect locally on the laptop, verify via test build, and redeploy.

- Cost: $0.

- Trigger for Revisiting: Introducing complex, multi-phase schema transformations (e.g., column renames or data-type conversions) that require structured maintenance windows.

## 4. In-Flight Transcodes During Deploy

- Decision: Configure stop_grace_period: 60s on the worker container. When a deploy triggers, the worker receives SIGTERM. If the transcode cannot finish within 60 seconds, the worker unlinks its .tmp.mp4 output file and exits cleanly; upon restarting, the worker picks up the job again from status = 'PENDING'.

- Reason: Blocking deployments indefinitely for a 45-minute transcode freezes operational maintenance. Halting the process, removing temporary files, and resetting the job state guarantees that video outputs are never left partially written or corrupted.

- What the Uploader Sees: The studio UI displays the video progress as temporarily paused or reset. It holds on the "Processing..." skeleton state for the duration of the restart plus the re-encoding time; the uploader never needs to re-upload the file.

- Cost: $0.

- Trigger for Revisiting: Average video lengths exceed 30 minutes, making full re-encodes after deploy interruptions too time-consuming.

## 5. Active Viewers and Uploaders During an In-Place Restart

- Decision: Provide seamless continuity by relying on browser buffer headroom for viewers and an automatic client retry loop for uploaders, backed by a 30-second container drain window.

- What the Viewer Experiences: Nothing. The browser maintains a 15–30 second forward buffer of video segments in memory. Caddy holds new incoming requests or routes them to the new container within 1–2 seconds. Unless the viewer seeks into an unbuffered range during the exact two-second restart cutover, playback never buffers or stutters.

- What the Uploader Experiences: The in-flight fetch call for the current chunk fails with a network disconnect. The client-side upload manager catches the error, pauses for 3 seconds, and retries the exact same chunk $N$. The user sees the progress bar pause briefly, then resume smoothly without restarting from chunk 0.

- Smallest Change That Makes This a Non-Event: Adding a 3-attempt exponential backoff retry loop around the chunk fetch call in src/lib/upload/chunk-uploader.ts.

- Cost: Low ($0, ~12 lines of TypeScript).

- Trigger for Revisiting: Replacing HTTP chunk uploads with raw, stateful WebSocket byte streams.

## 6. Static Asset Continuity Across Builds

- Decision: Persist Next.js static chunks across builds by mounting .next/static to a persistent host directory (/var/data/cindow/static_cache), while serving /_next/static/* through Caddy with immutable cache headers.

- Reason: Next.js generates unique content-hashed filenames for JavaScript chunks on every production build (e.g., framework-a1b2c3d4.js). If a deployment replaces the container and purges the previous build files, an open browser tab attempting to navigate to a new route will request old chunk hashes that no longer exist, throwing an unhandled ChunkLoadError. Persisting chunks on the host ensures Caddy can serve older assets to stale clients.

- Caddy Cache Headers:

```caddy
@static_chunks path /_next/static/*
header @static_chunks Cache-Control "public, max-age=31536000, immutable"
```

- Cost: $0 (~50–100 MB of host disk space to retain recent build assets).

- Trigger for Revisiting: Host disk alerts indicate that accumulated historical chunks require an automated 7-day TTL cleanup cron.

## 7. Rollback Boundaries and Trust Verification

- Decision: Restrict the supported rollback window to exactly one version back ($N-1$), identify un-migratable schema destruction as the sole condition that makes rollback impossible, and require a live rollback test during the quarterly disaster recovery drill.

- Reason: Multi-version rollbacks ($N-2$, $N-3$) are unreliable without running continuous dual-writing and automated down-migrations. Limiting the guaranteed rollback boundary to $N-1$ aligns with the backward-compatible schema invariant, ensuring the previous application code runs smoothly against the current database.

- What Makes a Rollback Impossible: A deployment that included a destructive schema operation (such as dropping a table, truncating a column, or executing a data-transform script that overwrites legacy values). Once an old column is removed or rewritten, the previous code cannot read its required fields.

- The Single Thing That Must Be Exercised: Running scripts/rollback.sh against the temporary container during the quarterly restore drill. Testing the rollback script under calm, controlled conditions verifies that tag references, volume bindings, and restart sequences work reliably before an actual production incident occurs.

- Cost: $0 (~10 minutes during quarterly drills).

- Trigger for Revisiting: Adopting a blue-green deployment topology where two full application environments remain live simultaneously.

## Key Terms

- Additive Schema Migration: A database migration pattern that only introduces non-breaking changes (such as new tables, nullable columns, or fields with default values), ensuring previous application versions continue to function.

- ChunkLoadError: A client-side JavaScript runtime failure occurring when a browser requests an on-demand code-split chunk that has been removed from the origin server following a new deployment.

- Immutable Cache Header: An HTTP response directive (Cache-Control: immutable) indicating that a resource's contents will never change during its valid lifetime, allowing browsers to skip conditional validation requests entirely.

- Container Drain: Giving an active container a grace period (e.g., 30 seconds) after SIGTERM to complete existing HTTP requests and close network sockets cleanly before forcing termination.

- Idempotent Chunking: An upload architecture where re-transmitting the same byte-range chunk multiple times results in the same clean file on disk without corrupting data or duplicating storage.

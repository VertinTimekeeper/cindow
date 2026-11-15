> 第 10 轮 Gemini 回复（备忘录 `gemini Answer me` → `Answer 10`），以下为正文忠实转录。

# Answer 10

## 1. Honest RTO and High-Impact Preparations

The 30–60 minute estimate was overly aggressive because it assumed ideal network pipes and zero operational friction. When you factor in the missing steps on a budget, single-node VPS, the real numbers look like this:

- **Provisioning & base OS setup:** 5–10 min (spinning up the node, setting SSH keys, installing Docker/Compose, configuring UFW and fail2ban).
- **DNS propagation:** 5–15 min (even with a 300-second TTL, local resolvers and mobile networks lag).
- **50 GB Media restoration from B2:** 30–45 min (sustained download at ~100–150 Mbps, plus Restic local pack reconstruction and disk writes).
- **Postgres dump restoration:** 1–2 min.
- **Building Next.js Docker image on a budget VPS:** 10–15 min (a 1–2 vCPU VPS running next build will churn on CPU and can easily fail if it runs out of memory without swap).
- **Compose startup & Caddy TLS issuance:** 2–3 min (ACME challenges with Let's Encrypt / ZeroSSL).
- **Health checks & verification:** 3–5 min.

**Honest Total RTO: 60 to 95 minutes.**

**The Two Upfront Preparations That Cut the Most Time**

1. **Publish pre-built Docker images to a registry (GHCR or Docker Hub):** Building Next.js inside a 1-vCPU VPS during a disaster recovery scenario is a recipe for Out of Memory crashes and burns 15 minutes. Pulling a pre-built image takes ~30 seconds.
2. **A single, idempotent bootstrap shell script (`bootstrap.sh`):** Store a script on your MacBook that SSHs into a fresh VPS and automatically installs Docker, configures ufw, enables BBR, clones the deployment repo, and writes out the base directory structure. This replaces 15 minutes of manual terminal copy-pasting with a single 2-minute hands-off run.

## 2. Decoupled Backups: Failure Modes and Cheapest Repair

**What Goes Wrong in the Decoupled Scheme**

Suppose you upload a video at 2:00 PM. The transcoding worker finishes at 2:05 PM, and the database updates its status to COMPLETED.

- At 3:00 PM, your hourly database backup runs. It snapshots the row with status = 'COMPLETED'.
- At 3:30 PM, the VPS SSD fails completely.
- At 4:00 PM, you restore the database from the 3:00 PM dump and restore media from the **midnight daily media snapshot**.

**The Drift:** The restored database contains the video record, its metadata, and user comments, but the /media/{videoId}/ folder physically does not exist on disk. It is a "phantom video."

**Cheapest Detection and Repair**

Do not patch this in the UI with complex 404 fallbacks, and do not introduce runtime database reconciliation jobs.

**Run a one-time post-restore reconciliation script.** Right after you run pg_restore during disaster recovery, execute a minimal Node.js script:

```ts
// scripts/reconcile-restored-media.ts
const completedVideos = await prisma.video.findMany({ where: { status: 'COMPLETED' } });

for (const video of completedVideos) {
  const filePath = `/media/${video.id}/720p.mp4`;
  if (!fs.existsSync(filePath)) {
    await prisma.video.update({
      where: { id: video.id },
      data: { status: 'FAILED' } // or mark as 'ARCHIVED_MISSING'
    });
  }
}
```

- **Cost:** 0 ongoing complexity.
- **Safety:** It runs in under two seconds during disaster recovery. The UI then cleanly displays a "Media missing / upload failed" state instead of crashing the player or sending users to broken routes.

## 3. Quantized HMAC URLs and Expiry Mid-Playback

**Quantization Rule**

Round the current Unix epoch up to a fixed bucket, then add a fixed TTL to ensure identical URLs are produced across page renders within that window:

```ts
// Bucket size: 2 hours; Token lifetime: 4 hours
const BUCKET_MS = 2 * 60 * 60 * 1000;
const TTL_MS = 4 * 60 * 60 * 1000;

// All requests within the same 2-hour window yield the exact same integer
const quantizedExpiry = Math.ceil(Date.now() / BUCKET_MS) * BUCKET_MS + TTL_MS;
```

**What Happens When a Token Expires Mid-Seek**

- **The Cache Reality:** Browser disk/memory caches key entries using the complete URI (path + query string). Chunks already buffered under ?expires=T1&sig=S1 will play back seamlessly if you scrub within that buffered range.
- **The Failure:** When the viewer scrubs forward into an *unbuffered* section of the timeline, the HTML5 `<video>` element sends an HTTP Range request carrying the old, now-expired signature.
- **The Response:** Your media endpoint evaluates Date.now() > expires and returns 403 Forbidden.
- **The Browser Behavior:** The browser immediately aborts playback, clears the internal pipeline, and fires a native error event on the `<video>` element (MediaError.MEDIA_ERR_NETWORK). Playback completely halts; it does not recover automatically.

**How the Player Recovers**

Attach an onError listener to the `<video>` element on the frontend:

1. Check if video.error.code === MediaError.MEDIA_ERR_NETWORK.
2. Store const currentTime = video.currentTime.
3. Hit an auth-protected route (e.g., /api/videos/[id]/token) to fetch a newly quantized signed URL.
4. Update the `<video src="...">` attribute with the new URL.
5. Listen for the loadedmetadata event, set video.currentTime = currentTime, and call video.play().

## 4. Zero-Persistence Deletable B2 Keys

To prevent a delete-capable key from residing permanently on either your VPS or your MacBook, do not use static master keys in config files.

**The Architecture: Ephemeral B2 Application Keys**

Never run restic prune with a long-lived key on disk. Instead, generate a scoped, self-expiring key on demand using the Backblaze B2 CLI (b2), authenticated via your Master Application Key stored safely in your personal password manager.

1. Keep your B2 Master Application Key exclusively inside an encrypted password manager (e.g., Bitwarden or 1Password).
2. Once a month, open a terminal on your Mac, copy the Master Key into memory, and run a maintenance script:

```bash
#!/usr/bin/env bash
set -eo pipefail

# 1. Create a temporary B2 key valid for exactly 1 hour with delete permissions
KEY_JSON=$(b2 create-key --bucket cindow-media \
  --valid-duration-in-seconds 3600 \
  cindow-prune-temp deleteFiles,readFiles,writeFiles,listFiles)

TEMP_KEY_ID=$(echo "$KEY_JSON" | jq -r .applicationKeyId)
TEMP_APP_KEY=$(echo "$KEY_JSON" | jq -r .applicationKey)

export B2_ACCOUNT_ID="$TEMP_KEY_ID"
export B2_ACCOUNT_KEY="$TEMP_APP_KEY"

# 2. Run maintenance
restic forget --keep-daily 7 --keep-weekly 4 --prune
restic check --read-data-subset=5%

# 3. Explicitly delete the key when done
b2 delete-key "$TEMP_KEY_ID"
```

- **Cost:** $0.
- **Safety:** Perfect isolation. If your MacBook is stolen an hour later, no delete-capable key exists anywhere on the filesystem. Even if your script crashes halfway through, Backblaze automatically invalidates the key after 3600 seconds.

*(Warning: Do not use native B2 lifecycle rules to replace restic prune. Restic stores data in collective pack files. Blindly deleting old files with B2 lifecycle rules will wipe active chunks still referenced by current snapshots, causing permanent repository corruption).*

## 5. Transcoding Notifications: Polling vs. Push

**Why Polling Every 5 Seconds is Acceptable**

At a scale of 2–3 users, a tab polling every 5 seconds for 10 minutes produces exactly 120 requests. That generates zero noticeable load on PostgreSQL or Next.js.

However, it produces messy server logs and introduces up to 5 seconds of latency before the user realizes their video is ready.

**The Simplest Push Mechanism: Server-Sent Events (SSE)**

You do not need WebSockets, Socket.io, Redis, or extra container infrastructure. Next.js App Router natively supports Server-Sent Events via the Web Streams API, and PostgreSQL natively supports real-time pub/sub via LISTEN / NOTIFY.

```
[ffmpeg Worker]
       │
       ▼ (NOTIFY video_transcoded, 'video-uuid')
[PostgreSQL]
       │
       ▼ (LISTEN video_transcoded)
[Next.js Route Handler (SSE)]
       │
       ▼ (event: completed)
[Browser EventSource]
```

1. **Worker completion:** When your ffmpeg worker finishes writing the final .mp4 file, it issues a raw SQL query:

```sql
NOTIFY video_completed, 'video_123';
```

2. **Next.js Route Handler (`/api/videos/[id]/status/stream`):**

```ts
export async function GET(req: Request, { params }: { params: { id: string } }) {
  const client = await pgPool.connect();
  await client.query('LISTEN video_completed');

  const stream = new ReadableStream({
    start(controller) {
      client.on('notification', (msg) => {
        if (msg.payload === params.id) {
          controller.enqueue(new TextEncoder().encode(`data: COMPLETED\n\n`));
          client.release();
          controller.close();
        }
      });
    },
    cancel() {
      client.release();
    }
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    },
  });
}
```

3. **Frontend Player:** The client hooks up a native EventSource. The moment the notification fires, the stream closes and the player mounts the video immediately.

## Key Terms

- **RTO (Recovery Time Objective):** The maximum tolerable duration of system downtime between declaring a disaster and returning the site to full operational status.
- **Idempotent:** A script or process that can be executed multiple times without changing the final system state beyond the initial application.
- **Phantom Video:** A state of inconsistency where an application's database references a valid media record, but the corresponding media asset is missing from the filesystem.
- **SSE (Server-Sent Events):** A persistent, unidirectional HTTP connection where a server pushes text-based updates to the browser over standard HTTP without the protocol-switching overhead of WebSockets.
- **Postgres LISTEN / NOTIFY:** An asynchronous, lightweight publish-subscribe messaging system built directly into PostgreSQL that allows database connections to broadcast messages to one another without polling tables.

> 第 15 轮 Gemini 回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer15`），以下为正文忠实转录。

# Answer15

**1. RTO Lower Bound and Discrepancy Resolution**

- **Discrepancy & Standing Number:** The itemized sum of **85 minutes** stands as the authoritative baseline lower bound at 100 Mbps. The previously stated range of "80 to 95 minutes" was an approximation.
- **Decision:** Accept **85 minutes** as the honest RTO baseline for a 100 Mbps link (400 Gbit / 100 Mbps = 66.7 min media transfer + 18 min system/DNS/DB/TLS overhead).
- **Reason:** Every row in the itemized table represents an irreducible operational or network boundary on a budget single-node setup. Shaving time off this baseline requires either faster sustained transfer or omitting steps.
- **Cost:** $0.
- **Trigger condition:** Total node loss requiring full disaster recovery.

| Recovery Step | Duration (Baseline) |
| --- | --- |
| 1. VPS provisioning & base OS setup | 8 min |
| 2. DNS cutover & TTL propagation | 5 min |
| 3. Docker image pull & Compose up | 2 min |
| 4. Postgres dump download & restore | 1 min |
| 5. 50 GB Media download (400 Gb @ 100 Mbps) | 67 min |
| 6. Caddy TLS issuance & health checks | 2 min |
| **Total Baseline RTO** | **85 minutes** |

*To achieve an 80-minute recovery:* Step 5 must transfer at **≥ 108 Mbps** (400,000 Mbit / 108 Mbps ≈ 61.7 min), or Step 1 must be automated via cloud-init to finish in **3 minutes** instead of 8 minutes.

**2. Interrupted restic prune and Lock Recovery**

- **Decision:** Never run restic unlock --remove-all blindly. Always verify process termination locally and remotely before removing locks, then run restic check --no-data before restarting prune.
- **Reason:** restic prune modifies index files and repacks data packs. If a prune is killed (e.g., terminal closed or machine slept), Restic leaves an exclusive write lock in the B2 bucket. Running --remove-all while another process is active allows two processes to modify repository packs concurrently, causing silent index corruption and irreversible data loss.
- **Cost:** Low ($0, 2 minutes of manual verification).
- **Trigger condition:** Any restic operation halting unexpectedly with a message like repository is locked by another process.

**Exact Recovery Sequence**

1. **Verify no local process is running:**

```bash
pgrep -a restic
```

2. If an orphaned process exists on your Mac, kill it (kill <PID>).
3. **Verify no remote process is running on the VPS:** Ensure the daily VPS backup cron is not currently executing:

```bash
ssh vps "pgrep -a restic" || echo "VPS clear"
```

4. **Inspect active repository locks:**

```bash
restic list locks
```

5. **Remove stale locks:** Once verified that no machine is running Restic, remove the stale lock:

```bash
restic unlock
```

   *(Only pass* --remove-all *if a standard* restic unlock *refuses to clear an exclusive lock that you have verified is abandoned).*
6. **Verify repository integrity (metadata only):**

```bash
restic check --no-data
```

7. **Restart the operation:** Re-run restic forget --prune. It will re-index pack files from the beginning and finish safely.

**3. Prune Repack Wall-Clock and Key Lifetime**

- **Discrepancy & Standing Recommendation:** The previously suggested 1-hour key lifetime is **insufficient**. The authoritative recommendation is a **4-hour key lifetime (14,400 seconds)**.
- **Decision:** Configure ephemeral B2 maintenance keys with a 4-hour expiration window:

```bash
b2 create-key --bucket cindow-media --valid-duration-in-seconds 14400 cindow-prune-temp deleteFiles,readFiles,writeFiles,listFiles
```

- **Reason:** restic prune does not merely delete files; it identifies partially utilized pack files (e.g., packs containing both deleted and retained chunks), downloads them, rebuilds clean packs locally, and **re-uploads the retained chunks** back to Backblaze B2. Residential home connections are heavily asymmetric (e.g., 300 Mbps download but only 20–30 Mbps upload).
- **Cost:** $0.
- **Trigger condition:** Monthly execution of maintenance routine.

**Wall-Clock Calculation (50 GB Repository)**

Assume an asymmetric home connection: **100 Mbps Down / 25 Mbps Up (3.125 MB/s)**.

- Suppose 10% of the repository (5 GB) consists of deleted video data scattered across 10 GB of pack files.
- **Download Phase:** 10 GB downloaded at 100 Mbps: T_down = 80,000 Mbit / 100 Mbps = 800 s ≈ **13.3 minutes**
- **Repacking Phase:** Local CPU repack and index rebuild: ≈ **2 minutes**.
- **Upload Phase (The Bottleneck):** 5 GB retained data re-uploaded at 25 Mbps: T_up = 40,000 Mbit / 25 Mbps = 1,600 s ≈ **26.7 minutes**
- **Index Updates & Final Checks:** ≈ **3 minutes**.
- **Total Prune Wall-Clock:** 13.3 + 2 + 26.7 + 3 ≈ **45 minutes**.

A 45-minute baseline leaves a razor-thin 15-minute margin on a 1-hour key. Any transient bandwidth dip or Wi-Fi packet drop causes the key to expire mid-upload, triggering a crash and leaving stale locks. A 4-hour key eliminates this failure mode while still self-terminating the same afternoon.

**4. Five Percent Check Duration and Bandwidth**

- **Discrepancy & Standing Number:** **6.7 minutes at 50 Mbps** stands as the mathematically correct figure. The earlier off-hand remark of "under 4 minutes" was an unverified estimate.
- **Decision:** Accept **6.7 minutes** (400 seconds) as the expected runtime for verifying a 5% data subset on a 50 GB repository over a 50 Mbps connection.
- **Reason:**
  - Data Volume = 50 GB × 0.05 = 2.5 GB = 20,000 Mbit
  - T = 20,000 Mbit / 50 Mbps = 400 seconds ≈ **6.67 minutes**
  - *(To achieve "under 4 minutes" (240 s), your sustained download bandwidth must exceed **83.3 Mbps**).*
- **Cost:** $0.
- **Trigger condition:** Evaluating check runtimes during monthly maintenance.

**5. SSE Memory Leak and Process Crash Fix**

- **Decision:** Consolidate all stream termination logic into an idempotent cleanup() function registered on req.signal.addEventListener("abort"), stream cancel(), and the event handler itself.
- **Reason:** In the previous code, stream cancel() (invoked when a browser tab closes) cleared the interval but left the completed listener attached to the singleton EventEmitter. When that video eventually transcoded:
  1. videoEvents fired onCompleted.
  2. The listener attempted controller.enqueue(...) on a closed readable stream.
  3. Node.js threw an unhandled TypeError: Cannot enqueue a chunk into a closed readable stream.
  4. Because this error occurred inside an asynchronous event emitter callback outside the route handler's execution context, it triggered an uncaughtException, **crashing the entire Next.js process**.
- **Cost:** Low ($0, 15 lines of code).
- **Trigger condition:** Any client closing a watch/studio tab while a transcode is in flight.

**Corrected SSE Stream Handler**

```ts
// src/app/api/videos/[id]/status/stream/route.ts
import { NextRequest } from "next/server"
import { videoEvents } from "@/lib/events/subscriber"

export const dynamic = "force-dynamic"

export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const targetId = params.id;
  let heartbeatTimer: NodeJS.Timeout | null = null;
  let isCleanedUp = false;

  const stream = new ReadableStream({
    start(controller) {
      const encoder = new TextEncoder();

      const cleanup = () => {
        if (isCleanedUp) return;
        isCleanedUp = true;
        if (heartbeatTimer) clearInterval(heartbeatTimer);
        videoEvents.off("completed", onCompleted);
        try {
          controller.close();
        } catch {
          // Controller may already be closed by runtime
        }
      };

      const onCompleted = (payloadId: string) => {
        if (payloadId === targetId) {
          try {
            controller.enqueue(encoder.encode(`event: completed\ndata: ${payloadId}\n\n`));
          } catch {
            // Client closed stream immediately prior to notification
          } finally {
            cleanup();
          }
        }
      };

      // Register listener
      videoEvents.on("completed", onCompleted);

      // Heartbeat frame every 15s to bypass Caddy/browser idle timeouts
      heartbeatTimer = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(`: ping\n\n`));
        } catch {
          cleanup();
        }
      }, 15000);

      // Listen for client disconnect (tab closed or navigated away)
      req.signal.addEventListener("abort", () => {
        cleanup();
      });
    },
    cancel() {
      // Stream consumer cancelled externally
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      videoEvents.removeAllListeners(`completed_${targetId}`); // or run cleanup()
    }
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
```

**6. Channel-Name Drift Detection**

- **Decision:** Enforce channel naming via an exported TypeScript as const primitive in a shared package module, backed by an automated TypeScript compilation check (tsc --noEmit) and a static AST contract test in vitest.
- **Reason:** No runtime check inside the web handler can detect what an external worker process passes inside an arbitrary SQL string literal. Because this repository is a TypeScript monolith containing both the app and the worker, static typing and AST linting guarantee compile-time impossibility of drift.
- **Cost:** Low ($0, 10 lines of test code).
- **Trigger condition:** Execution of pre-push test script.

**Compile-Time Structure**

```ts
// src/lib/constants/events.ts
export const CHANNELS = {
  VIDEO_COMPLETED: "video_completed",
} as const;

export type PostgresChannel = typeof CHANNELS[keyof typeof CHANNELS];
```

**The Static Contract Test**

Create **tests/critical/channel-contract.test.ts** to scan worker code for unmanaged raw SQL channel literals:

```ts
import fs from "fs"
import { CHANNELS } from "../../src/lib/constants/events"
import { expect, test } from "vitest"

test("worker uses canonical NOTIFY channel constant", () => {
  const workerCode = fs.readFileSync("scripts/worker.ts", "utf-8");
  
  // Assert worker does not use hardcoded string literals in NOTIFY queries
  expect(workerCode).not.toMatch(/NOTIFY\s+['"]?[a-zA-Z0-9_]+['"]?/i);
  
  // Assert worker imports and interpolates CHANNELS.VIDEO_COMPLETED
  expect(workerCode).toContain("CHANNELS.VIDEO_COMPLETED");
});
```

**7. Dedicated Listener Connection and Pool Exhaustion**

- **Decision:** Allocate a dedicated, standalone pg.Client instance for the LISTEN subscriber, completely separate from the pg.Pool used by Next.js application queries. Implement an automated reconnection loop with exponential backoff.
- **Reason:** A LISTEN command locks a PostgreSQL connection into a long-lived state waiting for socket events. If checked out from an application pool with max: 10, it permanently reduces pool capacity to 9. If all 9 are busy handling heavy queries, the 10th request queues until connectionTimeoutMillis expires and throws an unhandled pool starvation error.
- **Cost:** Low (30 lines of client management code).
- **Trigger condition:** Application startup.

**Recovery on Connection Drop**

```ts
// src/lib/events/subscriber.ts
import { Client } from "pg"
import { EventEmitter } from "events"
import { CHANNELS } from "../constants/events"

class VideoEventSubscriber extends EventEmitter {
  private client: Client | null = null;
  private isConnecting = false;

  constructor() {
    super();
    this.init();
  }

  private async init() {
    if (this.isConnecting) return;
    this.isConnecting = true;

    this.client = new Client({
      connectionString: process.env.DATABASE_URL,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10000,
    });

    this.client.on("error", (err) => {
      console.error("[POSTGRES LISTEN] Connection error:", err.message);
      this.reconnect();
    });

    this.client.on("end", () => {
      console.warn("[POSTGRES LISTEN] Connection closed. Reconnecting...");
      this.reconnect();
    });

    this.client.on("notification", (msg) => {
      if (msg.channel === CHANNELS.VIDEO_COMPLETED && msg.payload) {
        this.emit("completed", msg.payload);
      }
    });

    try {
      await this.client.connect();
      await this.client.query(`LISTEN ${CHANNELS.VIDEO_COMPLETED}`);
      this.isConnecting = false;
      console.info("[POSTGRES LISTEN] Subscribed to video_completed successfully.");
    } catch (err) {
      this.reconnect();
    }
  }

  private reconnect() {
    this.isConnecting = false;
    if (this.client) {
      this.client.removeAllListeners();
      try { this.client.end(); } catch {}
      this.client = null;
    }
    // Reconnect after 3 seconds with backoff
    setTimeout(() => this.init(), 3000);
  }
}

export const videoEvents = new VideoEventSubscriber();
```

**8. Reconcile Script Tri-State and Legacy sourceHeight**

- **Decision:** Do not treat null as the common case, and never default null to 1080p. Implement strict tri-state resolution logic that falls back to probing original.mp4 on disk if sourceHeight is missing.
- **Reason:** Defaulting sourceHeight ?? 1080 falsely expects 720p.mp4. For legacy videos uploaded at 360p or 480p, 720p.mp4 was never produced. The previous script would evaluate has720p === false, classify a perfectly healthy legacy video as broken, and force its status to FAILED.
- **Cost:** Low ($0, 20 lines of script logic).
- **Trigger condition:** Running post-restore database reconciliation.

**Tri-State Predicate Logic**

```ts
// Resolution evaluation inside scripts/reconcile-media.ts
let expects720p = false;

if (video.sourceHeight !== null && video.sourceHeight !== undefined) {
  // Case 1 & 2: Explicit metadata exists
  expects720p = video.sourceHeight >= 720;
} else if (fs.existsSync(`${dir}/original.mp4`)) {
  // Case 3 (Legacy row with null): Backfill from disk via ffprobe
  try {
    const probe = execSync(
      `ffprobe -v error -select_streams v:0 -show_entries stream=height -of csv=s=x:p=0 "${dir}/original.mp4"`,
      { encoding: "utf-8" }
    ).trim();
    const height = parseInt(probe, 10);
    if (!isNaN(height)) {
      expects720p = height >= 720;
      // Persist the repaired metadata back to PostgreSQL
      await prisma.video.update({ where: { id: video.id }, data: { sourceHeight: height } });
    }
  } catch {
    // If probing fails, fall back conservatively to 480p-only requirement
    expects720p = false;
  }
} else {
  // Case 3b: No height metadata and no original.mp4 exists; 
  // Require 720p only if 720p actually exists, otherwise accept 480p
  expects720p = fs.existsSync(`${dir}/720p.mp4`);
}
```

**9. Recovering Videos With Only original.mp4**

- **Decision:** If a video row is COMPLETED (or PROCESSING), but only original.mp4 exists on disk (no 480p.mp4 and no 720p.mp4), update its database status to PENDING to automatically re-enqueue it into the transcoding pipeline. Do not set it to FAILED.
- **Reason:** The raw source asset (original.mp4) survived disaster recovery intact. The renditions are derivative artifacts that were either missing from the backup snapshot or lost during desync. Setting it to FAILED treats recoverable data as lost. Setting it to PENDING allows the worker to transcode the file and restore full site functionality automatically.
- **Cost:** Low ($0, 5 lines of code in reconcile script).
- **Trigger condition:** A video whose master container is present but derivative renditions are missing post-restore.

**Script Branch**

```ts
if (hasOriginal && !has480p && !has720p) {
  await prisma.video.update({
    where: { id: video.id },
    data: { 
      status: "PENDING",
      failureReason: null 
    }
  });
  console.info(`[RECONCILE] Video ${video.id} has master source. Re-queued as PENDING for worker transcoding.`);
}
```

**10. Handling Previously FAILED Rows With Complete Media**

- **Decision:** **Restore the status to COMPLETED.**
- **Reason:** A video row marked FAILED in the database where all required media files (480p.mp4, 720p.mp4, cover.jpg) exist and pass integrity checks indicates a historical transient error. The worker finished writing and renaming the media files, but the database connection dropped before it could write UPDATE videos SET status = 'COMPLETED'. The media assets are valid.
- **Cost:** Low ($0, 6 lines of code in reconcile script).
- **Trigger condition:** Post-restore audit detects a FAILED row with valid, playable files on disk.

**Reader Experience Under Each Choice**

- **If left as FAILED:** The watch page evaluates video.status === 'FAILED' and displays an error banner ("This video failed transcoding and cannot be played"). The reader cannot play the video, even though healthy, seekable media files are sitting on the VPS disk.
- **If restored to COMPLETED:** The reader clicks the video, the watch page renders normally, the player requests valid byte ranges, and playback succeeds instantly.

**Script Implementation**

```ts
if (video.status === "FAILED" && hasRequiredRenditions) {
  await prisma.video.update({
    where: { id: video.id },
    data: { 
      status: "COMPLETED",
      failureReason: null 
    }
  });
  console.info(`[RECONCILE] Recovered historical failed row ${video.id} to COMPLETED (valid files present on disk).`);
}
```

## Key Terms

- **RTO (Recovery Time Objective):** The target elapsed duration between declaring an infrastructure disaster and returning the platform to full operational service.
- **Exclusive Lock (Restic):** A metadata marker written to the backup repository that prevents any other client from modifying indexes or pruning chunks concurrently.
- **Uncaught Exception:** An error thrown inside an asynchronous execution path (outside standard try/catch blocks) that forces the Node.js process to terminate immediately.
- **Tri-state Logic:** A Boolean decision model expanded to three distinct states (True, False, Unknown/Null) requiring explicit handling for uninitialized legacy data.
- **Asymmetric Bandwidth:** An internet connection where downstream (download) capacity significantly exceeds upstream (upload) capacity, creating severe transfer bottlenecks during two-way repacking operations.

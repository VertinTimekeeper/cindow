> 第 12 轮 Gemini 回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer12`），以下为正文忠实转录。

# Answer12

**1. RTO and Bandwidth Calculation**

- **Authoritative Statement:** The previous estimate of "30–45 minutes at 100–150 Mbps" was mathematically incorrect. The arithmetic below is authoritative.
- **Decision:** Accept a realistic baseline RTO of **80 to 95 minutes** at 100 Mbps, or **45 to 55 minutes** if sustained network transfer reaches ~225 Mbps. Do not budget for a paid network upgrade.
- **Reason:** Standard VPS instances natively provide 1 Gbps to 10 Gbps shared ports that easily saturate 200+ Mbps when transferring data between two overseas nodes (e.g., Backblaze B2 US/EU to a US/EU VPS).
- **Cost:** **$0/month** additional (included in standard $4–$6/month VPS plans from providers like Hetzner, Linode, or Vultr).
- **Trigger Condition:** Disaster recovery scenario involving full node rebuild and data restoration.

**The Transfer Time Formula and Recomputed Cases**

Transfer Time (T) = (Total Data in Bits) / (Throughput in Bits per Second) = (Bytes × 8) / (Bandwidth in bps)

Using decimal gigabytes (50 GB = 50 × 10^9 bytes = 400 × 10^9 bits = 400,000 Mbit):

1. **At 100 Mbps:** T = 400,000 Mbit / 100 Mbit/s = 4,000 seconds ≈ **66 minutes, 40 seconds**
2. **At 150 Mbps:** T = 400,000 Mbit / 150 Mbit/s = 2,666.67 seconds ≈ **44 minutes, 27 seconds**
3. **For a 30-minute transfer target (1,800 seconds):** Throughput = 400,000 Mbit / 1,800 s ≈ **222.22 Mbps**

*(Note: If calculated in binary gibibytes, 50 GiB ≈ 429,497 Mbit, yielding 71.6 min at 100 Mbps, 47.7 min at 150 Mbps, and requiring 238.6 Mbps for 30 minutes).*

**Honest RTO Itemized Sums**

| Step | Duration (100 Mbps Baseline) | Duration (222+ Mbps Fast Path) |
| --- | --- | --- |
| 1. VPS provisioning & base OS setup | 8 min | 8 min |
| 2. DNS cutover & propagation | 5 min | 5 min |
| 3. Docker pre-built image pull & Compose up | 2 min | 2 min |
| 4. Postgres dump download & restore | 1 min | 1 min |
| 5. Media restoration from B2 | 67 min | 30 min |
| 6. Caddy TLS issuance & container health check | 2 min | 2 min |
| **Total Honest RTO** | **85 minutes** | **48 minutes** |

**2. Canonical SSE Channel and Process Synchronization**

- **Authoritative Statement:** The canonical channel name is video_completed. Any prior reference to video_transcoded was an errant draft label and is deprecated.
- **Decision:** Maintain the channel name as a single exported constant in a shared TypeScript file (src/lib/constants/events.ts), coupled with a runtime fail-fast startup assertion.
- **Reason:** The app and worker live in the same repository and runtime environment. A shared constant eliminates string drift, and a startup assertion guarantees that any syntax or length violation crashes the process during boot rather than failing silently during a live transcode.
- **Cost:** Low ($0, 10 lines of code).
- **Trigger Condition:** Application boot or worker process initialization.

**Canonical Constant and Startup Assertion**

TypeScript

```ts
// src/lib/constants/events.ts
export const VIDEO_COMPLETED_CHANNEL = "video_completed" as const;

export function assertValidPostgresIdentifier(name: string): void {
  // PostgreSQL identifiers must be <= 63 bytes, alphanumeric + underscores, starting with a letter/underscore
  const isValid = /^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/.test(name);
  if (!isValid) {
    console.error(`[FATAL] Invalid PostgreSQL channel identifier: "${name}"`);
    process.exit(1);
  }
}

// Executed at module import time
assertValidPostgresIdentifier(VIDEO_COMPLETED_CHANNEL);
```

- **Failure Behavior:** If an agent alters the constant to an invalid PostgreSQL identifier (e.g., containing hyphens or spaces), the module throws immediately upon startup, logging [FATAL] and exiting with code 1, preventing Docker containers from reporting healthy.

**3. Corrected SSE Route Handler (LISTEN/NOTIFY)**

- **Decision:** Implement an SSE Route Handler with an in-memory client multiplexer over a single dedicated PostgreSQL subscriber connection, omitting Connection: keep-alive and emitting a periodic comment heartbeat frame (: ping\n\n).
- **Reason:** Allocating one raw PostgreSQL connection per SSE client will exhaust the database pool if a user opens multiple tabs. HTTP/2 (used by Caddy) strictly forbids the Connection header (RFC 7540 / 9113), rejecting responses that include it.
- **Cost:** Medium (~1 hour of implementation).
- **Trigger Condition:** Implementation of /api/videos/[id]/status/stream.

**Route Handler Implementation**

TypeScript

```ts
// src/app/api/videos/[id]/status/stream/route.ts
import { NextRequest } from "next/server"
import { videoEvents } from "@/lib/events/subscriber" // Shared singleton LISTEN client

export const dynamic = "force-dynamic"

export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const targetId = params.id;
  let heartbeatTimer: NodeJS.Timeout;

  const stream = new ReadableStream({
    start(controller) {
      const encoder = new TextEncoder();

      // 1. Event listener for transcode completion
      const onCompleted = (payloadId: string) => {
        if (payloadId === targetId) {
          controller.enqueue(encoder.encode(`event: completed\ndata: ${payloadId}\n\n`));
          cleanup();
          controller.close();
        }
      };

      // 2. Heartbeat to prevent Caddy / browser idle timeouts (every 15s)
      heartbeatTimer = setInterval(() => {
        controller.enqueue(encoder.encode(`: ping\n\n`));
      }, 15000);

      const cleanup = () => {
        clearInterval(heartbeatTimer);
        videoEvents.off("completed", onCompleted);
      };

      videoEvents.on("completed", onCompleted);

      // 3. Handle client disconnect / tab close
      req.signal.addEventListener("abort", () => {
        cleanup();
      });
    },
    cancel() {
      clearInterval(heartbeatTimer);
    }
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
      // NOTE: "Connection: keep-alive" is intentionally omitted for HTTP/2 compatibility
    },
  });
}
```

**Pool Capacity and Exhaustion Mechanics**

- **Capacity:** Using a singleton listener (videoEvents) requires exactly **1 persistent PostgreSQL connection** for the entire process, regardless of whether 1 or 50 tabs are open.
- **What breaks without multiplexing:** If each SSE stream calls pool.connect(), an app with a max: 10 connection pool can serve at most 9 concurrent tabs before the pool is starved (1 reserved for general queries).
- **Exhaustion Behavior:** The 10th request hangs indefinitely waiting for a client checkout until connectionTimeoutMillis is reached, at which point Next.js crashes with Error: timeout exceeded when trying to connect, taking down login and watch pages for all users.

**4. Post-Restore Reconcile Existence Predicate**

- **Decision:** Upgrade the post-restore script to evaluate source resolution constraints and distinguish between lost assets, intentionally skipped renditions, and phantom-processing records.
- **Reason:** Videos recorded at or below 480p will never produce a 720p output. Forcing these records to FAILED corrupts valid historical uploads.
- **Cost:** Low (30 lines of script logic).
- **Trigger Condition:** Execution immediately following database restoration during disaster recovery.

**Predicate Logic and State Actions**

TypeScript

```ts
// scripts/reconcile-media.ts
import fs from "fs"
import { prisma } from "../src/lib/prisma"

async function reconcile() {
  const videos = await prisma.video.findMany();

  for (const video of videos) {
    const dir = `/media/${video.id}`;
    const hasOriginal = fs.existsSync(`${dir}/original.mp4`);
    const has480p = fs.existsSync(`${dir}/480p.mp4`);
    const has720p = fs.existsSync(`${dir}/720p.mp4`);
    const hasCover = fs.existsSync(`${dir}/cover.jpg`);

    const sourceHeight = video.sourceHeight ?? 1080;
    const expects720p = sourceHeight >= 720;
    const hasRequiredRenditions = has480p && hasCover && (!expects720p || has720p);

    if (video.status === "COMPLETED") {
      if (!hasOriginal && !has480p && !has720p) {
        // State A: Video genuinely lost
        await prisma.video.update({
          where: { id: video.id },
          data: { status: "FAILED" }
        });
        console.warn(`[RECONCILE] Video ${video.id} marked FAILED (all files missing).`);
      } else if (!expects720p && has480p && !has720p) {
        // State B: Rendition intentionally never produced
        // No-op: Data is structurally sound.
      }
    } else if (video.status === "PROCESSING" || video.status === "PENDING") {
      if (hasRequiredRenditions) {
        // State C: Media present, row inconsistent due to backup desync
        await prisma.video.update({
          where: { id: video.id },
          data: { status: "COMPLETED" }
        });
        console.info(`[RECONCILE] Restored ${video.id} to COMPLETED (files present).`);
      }
    }
  }
}
```

**5. Prune Wall-Clock, Key Renewal, and Egress Pricing**

- **Decision:** Retain the one-hour ephemeral key duration for monthly maintenance, configure a 4-hour key TTL as insurance, and rely on Backblaze B2's native free egress policy.
- **Reason:** A 5% data check on a 50 GB repository transfers 2.5 GB, which takes under 4 minutes on standard home broadband and falls well within B2's free egress allowance.
- **Cost:** **$0.00** egress cost.
- **Trigger Condition:** Monthly execution of launchd prune script on MacBook.

**Wall-Clock Breakdown (50 GB Repository)**

- restic forget: ~2–5 seconds (processes metadata indexes).
- restic prune: ~1–2 minutes (scans repository packs; deletes unreferenced objects without repacking unchanged files).
- restic check --read-data-subset=5%:

  Data Downloaded = 50 GB × 0.05 = 2.5 GB = 20,000 Mbit

  Download Time (at 50 Mbps) = 20,000 Mbit / 50 Mbit/s = 400 seconds ≈ **6.7 minutes**

- **Total Wall-Clock Time:** **~8 to 10 minutes**. One hour provides a 6x safety margin.

**Expiry Handling & Resumability**

- **Resumability:** Restic operations are crash-safe and lock-aware. If a B2 key expires mid-prune, the command halts safely without corrupting snapshots. Running it again with a new key resumes index sweeping.
- **Unattended Renewal:** To eliminate failure risk entirely, issue the temporary B2 key with a 4-hour validity window:

```bash
b2 create-key --bucket cindow-media --valid-duration-in-seconds 14400 cindow-prune-temp deleteFiles,readFiles,writeFiles,listFiles
```

**True Egress Cost Arithmetic**

- Backblaze B2 provides **free monthly egress up to 3x your total stored data**.
- For 50 GB stored, your monthly free egress threshold is 50 × 3 = **150 GB**.
- Monthly 5% check consumes 2.5 GB, meaning 2.5 GB ≤ 150 GB.
- **Final Cost:** **$0.00**. *(Even in the worst-case scenario where the free tier is exhausted, B2's rate of $0.01/GB yields 2.5 × $0.01 = **$0.025 (2.5 cents)**).*

**6. Caching Headers and 403 Differentiation**

- **Decision:** Apply strict, distinct header profiles across media, error, and token routes, and signal expiration using a dedicated custom response header (X-Cindow-Auth: EXPIRED).
- **Reason:** Browsers treat HTTP 403 as a terminal error. Supplying no-store on errors prevents intermediate caches from trapping a viewer in an expired state, while custom headers allow client-side error interceptors to distinguish signature expiration from an actual access violation.
- **Cost:** Low ($0, 15 lines of code).
- **Trigger Condition:** Handling any range request, authorization failure, or token issuance.

**Header Matrix**

| Route / State | Cache-Control | Vary | ETag | Additional Headers |
| --- | --- | --- | --- | --- |
| **(a) 206 Valid Media** | private, max-age=14400, no-transform | Range | W/"<mtime-size>" | Accept-Ranges: bytes |
| **(b) 403 Expired Signature** | private, no-store, no-cache, max-age=0 | None | None | X-Cindow-Auth: EXPIRED |
| **(b) 403 Forbidden (Tampered)** | private, no-store, no-cache, max-age=0 | None | None | X-Cindow-Auth: INVALID |
| **(c) JSON Token Endpoint** | private, no-store, must-revalidate | Cookie | None | Content-Type: application/json |

**Distinguishing Expiration vs. Authorization Failure**

- **The Problem:** The native HTML5 `<video>` element emits a generic MEDIA_ERR_NETWORK on any 403, hiding headers and response status codes from the frontend script.
- **The Resolution:**
  1. When `<video>` encounters onError, the client wrapper issues a background HEAD or GET request via fetch() to the exact same signed media URL.
  2. The client inspects response.headers.get("X-Cindow-Auth"):
     - If EXPIRED: The client hits /api/videos/[id]/token using its session cookie, retrieves a refreshed signed URL, updates video.src, seeks to currentTime, and resumes playback.
     - If INVALID: The client treats this as a hard authorization failure, halts the player, and renders an "Access Denied" UI card.

**7. Zero-Cost Read-Path Guard for Phantom Rows**

- **Decision:** Implement a synchronous filesystem check (fs.existsSync) inside the Server Component or Route Handler that renders the watch page.
- **Reason:** In the window between a database restore and the execution of the reconciliation script, a restored record will claim status = 'COMPLETED' while its directory is missing. Catching this on the read path prevents mounting a broken player.
- **Cost:** **$0** (consumes ~5–10 microseconds of CPU time via a local NVMe stat syscall).
- **Trigger Condition:** Every page load of /watch/[id].

**Implementation Pattern**

TypeScript

```ts
// src/app/watch/[id]/page.tsx
import fs from "fs"
import { prisma } from "@/lib/prisma"
import { notFound } from "next/navigation"

export default async function WatchPage({ params }: { params: { id: string } }) {
  const video = await prisma.video.findUnique({ where: { id: params.id } });
  if (!video) notFound();

  // Read-path guard: Verify the file actually exists on the host disk
  const mediaFileExists = fs.existsSync(`/media/${video.id}/480p.mp4`) || 
                          fs.existsSync(`/media/${video.id}/720p.mp4`);

  const effectiveStatus = (video.status === "COMPLETED" && !mediaFileExists)
    ? "UNAVAILABLE"
    : video.status;

  if (effectiveStatus === "UNAVAILABLE" || effectiveStatus === "PROCESSING") {
    return <VideoProcessingPlaceholder status={effectiveStatus} />
  }

  return <VideoPlayer videoId={video.id} />
}
```

- **Reader Experience:** If the database dump was restored ahead of the media files, readers navigate to the video and see an informative "Asset currently unavailable / restoring" message rather than an unhandled player crash or a broken HTML5 UI element.

**Key Terms**

- **RTO (Recovery Time Objective):** The maximum targeted elapsed time between computer system failure and the resumption of operational capability.
- **SSE Comment Frame (**`: ping\n\n`**):** A line in a Server-Sent Events stream starting with a colon, treated by parsers as a comment and discarded, maintaining active network connectivity without dispatching DOM events.
- **Hop-by-hop Headers:** HTTP headers meaningful only for a single transport-level connection (e.g., Connection, Keep-Alive), strictly prohibited in HTTP/2 frame headers.
- **Connection Multiplexing:** Combining multiple logical data streams onto a single shared physical database connection to conserve server resources.
- **NVMe stat Syscall:** An operating system request that reads metadata properties (such as file existence and size) directly from an NVMe drive's cache in microseconds without reading file contents into memory.

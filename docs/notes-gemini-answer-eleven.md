> 第 11 轮 Gemini 回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer 11`），以下为正文忠实转录。

# Answer 11

**1. prisma/schema.prisma Locking and Agent Rules**

- **Authoritative Statement:** The previous answer's rule permitting agents to make additive schema proposals on feature branches is authoritative over the blanket "locked contract" statement. "Locked" designates strict immunity against breaking modifications, not an absolute ban on editing.
- **Decision:** Feature branches may introduce additive schema changes (new models, optional fields, indices) to prisma/schema.prisma, but they must never alter existing fields, delete models, or contain files inside prisma/migrations/.
- **Reason:** Additive changes allow parallel agent development on new features without blocking on database locks. Breaking changes require coordinated code updates across multiple branches that AI agents cannot reconcile without context.
- **Cost:** Low (30 seconds of reviewer diff inspection).
- **Trigger Condition:** Any pull request containing edits to prisma/schema.prisma.

| Allowed on Feature Branch (Additive) | Forbidden on Branch (Must Merge to Main First) |
| --- | --- |
| - Add entirely new model | - Rename existing model or field |
| - Add nullable field (`field Type?`) | - Change field type (e.g., `Int` to `String`) |
| - Add field with default (`@default(...)`) | - Change or remove `@default(...)` |
| - Add index (`@@index`) or composite key | - Drop a model or field |
|  | - Make an existing optional field non-nullable |

**Reviewer Check via Diff Alone**

Open the PR diff for **prisma/schema.prisma**:

1. Search for lines starting with - within existing models. Any - indicates a deletion, rename, or type change. **Reject immediately.**
2. Search for lines starting with + within existing models. If a + line introduces a field that does **not** contain ? or @default(...), it is a required column that breaks existing records. **Reject immediately.**
3. Verify that git status or the PR file list contains zero files matching prisma/migrations/**. If a migration file is present, **reject immediately**.

**2. Signed Media URL Quantization**

- **Authoritative Statement:** Math.floor is authoritative. The earlier mention of Math.ceil produced an unstable boundary jump at exact bucket edges.
- **Decision:** Implement fixed-interval bucketing using Math.floor with a 1-hour bucket window (B = 3600 s) and a 4-hour fixed TTL (TTL = 14400 s).
- **Reason:** Math.floor guarantees monotonic, deterministic bucketing across any arbitrary millisecond within the hour. Math.ceil creates an instantaneous edge anomaly at T ≡ 0 (mod B) where a 1-millisecond difference shifts the expiration timestamp by an entire hour.
- **Cost:** Low ($0, 10 lines of TypeScript).
- **Trigger Condition:** Implementation of signMediaUrl and the /api/media/[id] validation handler.

**Canonical Implementation**

TypeScript

```ts
import { createHmac } from "crypto"

export function getQuantizedExpiry(ttlSeconds = 14400, bucketSeconds = 3600): number {
  const now = Math.floor(Date.now() / 1000);
  return Math.floor(now / bucketSeconds) * bucketSeconds + ttlSeconds;
}

export function signMediaUrl(videoId: string, secret: string, expires: number): string {
  const stringToSign = `${videoId}:${expires}`;
  const sig = createHmac("sha256", secret).update(stringToSign).digest("hex");
  return `/api/media/${videoId}?expires=${expires}&sig=${sig}`;
}
```

- **Worst-Case Remaining Validity:**
  - *Chosen (Math.floor with TTL = 14400, B = 3600):* Issued at T = Bucket End − 1 ms. Minimum validity = TTL − B = **10,801 seconds** (3 hours, 1 second).
  - *Rejected (Math.ceil with TTL = 14400, B = 3600):* Issued at T = Bucket Start + 1 ms. URL receives (B − 1 s) + TTL = **17,999 seconds** (~5 hours), whereas an issue at T = Bucket Start yields **14,400 seconds**, creating a 3600-second discontinuity across a 1-millisecond delta.
- **Server Response & Browser Distinction:**
  - When the signature expires, the media route returns 403 Forbidden.
  - **Browser Capability:** The browser's HTML5 `<video>` engine **cannot** distinguish an expired signature from an unauthorized/forged request. Both result in an unadorned HTTP 403, and the media decoder halts with a generic MEDIA_ERR_NETWORK. Distinguishing the two requires your client-side wrapper to read a custom response header (e.g., X-Auth-Reason: expired).

**3. Review Checklist Additions for Silent Defects**

- **Decision:** Add cache header verification, object-level authorization, and date-boundary checks to the manual PR review checklist.
- **Reason:** AI coding agents frequently omit authorization checks in data mutations, apply caching headers intended for static assets to user-specific endpoints, and write date queries that shift with local timezones.
- **Cost:** Low (~3 minutes per PR review).
- **Trigger Condition:** Reviewing any PR touching Route Handlers, Server Actions, or queries using timestamps.

**(a) Invalid Cache Headers**

- **What it looks like in a diff:**
  - *On authenticated JSON:* Calling Response.json(data) without headers, or setting Cache-Control: public, max-age=... on personalized routes (/api/auth/me, /api/user/library), allowing CDNs or browser caches to leak user data.
  - *On media routes:* Returning Cache-Control: no-cache or no-store on HTTP 206 responses, destroying the browser's ability to seek, or adding Vary: Cookie when requests are HMAC-signed.
- **Lowest-Cost Check:** Run git diff on route files.
  - For JSON endpoints: Ensure Cache-Control: private, no-store is present on any route returning user-specific state.
  - For /api/media/[id]: Ensure Cache-Control: private, max-age=... is present and verify Vary: Cookie does **not** appear.

**(b) Missing Object-Level Authorization (IDOR)**

- **What it looks like in a diff:**

```ts
// Defective diff: Checks authentication, ignores ownership
const session = await getSession();
if (!session) return new Response(null, { status: 401 });
await prisma.video.delete({ where: { id: params.id } });
```

- **Lowest-Cost Check:** In mutating handlers (POST, PATCH, DELETE), inspect every Prisma call. The where clause of an update or delete must explicitly scope by user identity: `where: { id: params.id, userId: session.user.id }`
- If Prisma deletes by primary key alone, verify there is an explicit ownership assertion preceding the call.

**(c) Timezone and Date-Boundary Errors**

- **What it looks like in a diff:** Using new Date().setHours(0, 0, 0, 0) (uses host server local time), formatting dates with raw string concatenation (e.g., YYYY-MM-DD based on local getters), or querying SQL with raw CURRENT_DATE without timezone conversion.
- **Lowest-Cost Check:** Search the diff for .getDate(), .setHours(), CURRENT_DATE, or new Date() arithmetic. Confirm that all date representations are either raw Unix timestamps (Date.now()), serialized via .toISOString(), or evaluated using explicit UTC methods (getUTCDate()).

**4. Enforcement of Single-Ownership Rules (No CI)**

- **Decision:** Enforce single-ownership using GitHub native **CODEOWNERS** backed by Branch Protection, supplemented by a local pre-push git hook.
- **Reason:** Because your GitHub repository is public, branch protection with "Require review from Code Owners" is 100% free and fully functional without an active GitHub Actions billing plan.
- **Cost:** $0.
- **Trigger Condition:** Immediate repository configuration.

| Rule / Artifact | Enforcement Mechanism | Action on Violation |
| --- | --- | --- |
| 1. `prisma/migrations/**` | CODEOWNERS + Review | PR blocked; cannot merge without human approval |
| 2. `package.json` & lockfile | CODEOWNERS + Review | PR blocked; cannot merge without human approval |
| 3. `docker-compose.yml` & `Docker*` | CODEOWNERS + Review | PR blocked; cannot merge without human approval |
| 4. `Caddyfile` | CODEOWNERS + Review | PR blocked; cannot merge without human approval |
| 5. `src/middleware.ts` | CODEOWNERS + Review | PR blocked; cannot merge without human approval |

**The Fallback: Local Post-Merge / Pre-Push Audit Script**

If you merge from the command line without GitHub PR enforcement, use a local audit script (**scripts/audit-pr.sh**):

- **Inputs:** Git revision range comparing current HEAD against upstream target (e.g., git diff --name-only origin/main...HEAD).
- **Output:** Prints the list of forbidden files modified in the branch.
- **Exit Code:** Returns 1 and prints an error if any of the five artifacts are detected in the diff; returns 0 if clean.

Bash

```bash
#!/usr/bin/env bash
set -eo pipefail

TARGET_BRANCH="${1:-origin/main}"
RESTRICTED_PATTERN="^(prisma/migrations/|package\.json|pnpm-lock\.yaml|docker-compose\.yml|Dockerfile|Caddyfile|src/middleware\.ts)"

VIOLATIONS=$(git diff --name-only "$TARGET_BRANCH...HEAD" | grep -E "$RESTRICTED_PATTERN" || true)

if [ -n "$VIOLATIONS" ]; then
  echo "ERROR: Branch modifies protected single-owner files:"
  echo "$VIOLATIONS"
  exit 1
fi

echo "Single-owner audit passed."
exit 0
```

**5. Architecture Decision Record (ADR) Boundaries**

- **Decision:** Maintain exactly the five identified ADRs (ADR-001 through ADR-005). Place the signature quantization specification directly inside **ADR-002**.
- **Reason:** ADRs exist solely to lock **One-Way Doors**—architectural decisions that cause massive refactoring churn if reversed, and which AI agents will repeatedly attempt to alter. Deployment scripts and comment schemas are **Two-Way Doors**; they carry minimal refactoring penalty and do not justify governance documentation.
- **Cost:** Low ($0, 15 minutes of markdown documentation).
- **Trigger Condition:** Resuming feature development with AI coding agents.

**Why Other Decisions Were Excluded**

- **Deployment Flow (Manual vs. CI/Script):** It is an external operational mechanism. Modifying deployment from a shell script to Docker commands touches zero application code lines and requires zero database migrations.
- **Two-Level Comment Model:** This is an internal schema representation governed by TypeScript types. If you alter comment nesting later, it impacts only one localized UI component and a single API query; it does not cross system architectural boundaries.

**Quantization Placement**

Quantization belongs inside **ADR-002: Media Streaming Authentication**. Quantization is not an architectural concept; it is an algorithmic rule of the URL generation mechanism governed by ADR-002. Creating a standalone ADR for an arithmetic calculation inflates repository noise and dilutes ADR authority.

**6. Transcoder Decoupling Sequence (No Rewrite)**

- **Decision:** Decouple the existing synchronous transcoding routine into a standalone script executed in a loop, backed by a status-flagged database record.
- **Reason:** Running transcoding inside Route Handlers triggers connection drops, proxy timeouts, and memory leaks. Decoupling must reuse the exact existing ffmpeg spawn logic to avoid introducing new video pipeline bugs.
- **Cost:** Medium (~2 hours of refactoring).
- **Trigger Condition:** Pre-production deployment.

**Minimal Execution Steps**

1. **Schema Patch:** Add status (String, default "PENDING") and last_heartbeat_at (DateTime, optional) columns to the videos table in prisma/schema.prisma.
2. **Route Handler Truncation:** Inside your upload Route Handler, keep the code that streams original.mp4 to /media/{id}/original.mp4. Replace the subsequent ffmpeg invocation with a single Prisma query:

```ts
await prisma.video.update({ where: { id }, data: { status: "PENDING" } });
```

3. Return 201 Created to the client immediately.
4. **Extract to Standalone Script (**scripts/worker.ts**):** Move the exact, working ffmpeg spawn block out of the Route Handler and into a standalone Node script. Wrap it in a continuous loop:
   - Query for one video where status = "PENDING".
   - Update status = "PROCESSING".
   - Spawn a setInterval firing an update to last_heartbeat_at = NOW() every 30 seconds.
   - Execute the existing ffmpeg commands.
   - Clear the interval and set status = "COMPLETED" upon success, or "FAILED" on error.
5. **Process Management in Docker:** In docker-compose.yml, add a lightweight service running pnpm tsx scripts/worker.ts sharing the exact same code directory, /media volume, and database network as the app container.

**The Step That Must NOT Be Skipped**

**Writing transcoded video to a temporary file (**720p.tmp.mp4**) and executing an atomic filesystem rename (**fs.renameSync** or **mv**) only after **ffmpeg** exits with code 0.** If you transcode directly to **720p.mp4** and the process crashes halfway through, you leave a corrupted, unseekable video file on disk. A subsequent retry or viewer request will encounter invalid MP4 headers, corrupting playback and breaking client-side range caching.

**Key Terms**

- **One-Way Door:** A strategic decision that is difficult or impossible to reverse once executed (e.g., database storage engine, core auth model); requires rigorous review before commitment.
- **Two-Way Door:** A tactical decision that can be easily reversed or modified with negligible cost (e.g., UI layout, utility script syntax); should be executed quickly without administrative overhead.
- **CODEOWNERS:** A GitHub configuration file that automatically designates specific team members or maintainers as mandatory reviewers for changes to matching file paths.
- **Atomic Rename:** A filesystem operation where moving a file replaces the destination path instantaneously, ensuring no client or process ever observes a partially written file.
- **IDOR (Insecure Direct Object Reference):** A security vulnerability where an application accesses database records based on user-supplied IDs without verifying that the requesting user owns the resource.

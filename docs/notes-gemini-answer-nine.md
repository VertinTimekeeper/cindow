# Answer nine.

## 1. Frozen Contracts and Single-Owner Artifacts

When multiple AI agents generate code asynchronously across branches, they lack ambient awareness. Without rigid boundaries, they will invent duplicate types, break runtime interfaces, and create git merge conflicts.

**Artifacts to Freeze as Shared Contracts**

These files must be locked before any agent begins feature work. If a feature requires changing them, that change must be merged and pulled to all working branches first.

- **Database Schema (`prisma/schema.prisma`):**
  - *Failure mode:* Agent A adds User.avatarUrl while Agent B adds User.avatar_path. Both write frontend code assuming their field exists, resulting in broken builds and diverging database states upon merge.
- **Shared API Data Transfer Objects (DTOs) and Validation Schemas (`src/types/api.ts` or `src/lib/validations/*`):**
  - *Failure mode:* The backend agent shapes a response as { video: { id, signedUrl } } while the frontend agent expects { data: { videoId, stream_url } }. The page renders blank with runtime undefined errors.
- **Authentication & Session Interface (`src/lib/auth/session.ts`):**
  - *Failure mode:* One agent calls await getSession() expecting a user object with roles, another reads raw cookies, and a third creates a custom middleware wrapper.
- **Environment Variable Schema (`src/env.mjs` or `src/lib/env.ts` using `@t3-oss/env-nextjs` or Zod):**
  - *Failure mode:* Agents invent conflicting environment keys (HMAC_SECRET vs. MEDIA_SIGNING_KEY), leaving production without the required configuration.

**Single-Owner Files (Never Edited Concurrently by Agents)**

Only the human maintainer (or a single designated agent task) may modify these files:

- prisma/migrations/** (strict lock: automated scripts must never generate migrations on feature branches).
- package.json and lockfiles (pnpm-lock.yaml / package-lock.json) (agents frequently hallucinate npm packages or cause lockfile churn).
- docker-compose.yml, Dockerfile, and Caddyfile (infrastructure drift).
- src/middleware.ts (routing security rules).

## 2. Migration Ownership and Merge Discipline

**The Concrete Agent Rule**

**Agents are forbidden from running `prisma migrate dev` or creating folders inside `prisma/migrations/`.** An agent requiring a database change may **only** edit prisma/schema.prisma. Generating the actual migration SQL is the exclusive responsibility of the human maintainer during PR review.

**Reconciling Diverging Migrations**

When two branches need schema changes:

1. Merge Branch A's PR into main after reviewing its schema.prisma changes.
2. On your local machine, checkout main and run:

```bash
npx prisma migrate dev --name <feature_a_name>
```

3. Commit the generated migration folder and push directly to main.
4. Switch to Branch B and rebase it onto main (git rebase main).
5. Resolve any text conflicts inside schema.prisma.
6. Run:

```bash
npx prisma migrate dev --name <feature_b_name>
```

7. This generates a strictly chronological migration on top of Branch A's migration.

**CI-less Merge Checklist (Local Verification Before Push)**

Before merging any schema-modifying branch or deploying to production, execute this sequence:

1. **Check Migration Chronology:** Run `git log --oneline prisma/migrations/`. Ensure new migration directories have timestamps later than the latest migration on main.
2. **Inspect SQL Output:** Review the newly generated migration.sql file. Verify it does not contain unexpected DROP COLUMN or destructive table alterations.
3. **Verify Baseline State:** Run `npx prisma migrate status`.
   - *Required output:* Database schema is up to date. No missing or unapplied migrations.
4. **Dry Run on Docker Database:** Run the deployment migration against a local staging database instance:

```bash
docker compose run --rm app npx prisma migrate deploy
```

5. Verify the command exits with return code 0.

## 3. Minimal Architecture Decision Records (ADRs)

Document these five ADRs in /docs/adr/ as lightweight markdown files. The single binding sentence in each prevents AI agents from refactoring core decisions.

- **ADR-001: Session Management**
  - *Binding Rule:* "Authentication must rely strictly on PostgreSQL database-backed sessions validated via httpOnly, SameSite=Lax cookies; stateless JWT implementations and client-side token storage are strictly prohibited."
- **ADR-002: Media Streaming Authentication**
  - *Binding Rule:* "Media range endpoints must authenticate access solely through short-lived, quantized HMAC-SHA256 query string signatures and must never read cookies or session tables."
- **ADR-003: Video Transcoding Execution**
  - *Binding Rule:* "Video transcoding must run asynchronously via a database-backed job queue processed by a decoupled worker script, writing to temporary .tmp.mp4 files and reporting an interval-based database heartbeat."
- **ADR-004: Backup Key Privileges and Pruning**
  - *Binding Rule:* "The production VPS must only possess an append-only (no-delete) Backblaze B2 credential; all snapshot pruning and deletion operations must be executed off-server from an administrative machine."
- **ADR-005: Network Exposure and Threat Boundary**
  - *Binding Rule:* "Public account registration is hard-disabled at the API level, and the host firewall must expose only ports 80, 443, and an SSH port protected by fail2ban."

## 4. High-Probability Silent Defects and Targeted Review Checks

AI coding agents excel at functional syntax but frequently miss systemic edge cases.

| Defect Category | Real-World Manifestation | Lowest-Cost Concrete Review Check |
|---|---|---|
| **Missing Route Authorization** | An agent creates /api/videos/[id]/like or a Server Action and forgets auth checks, relying only on UI gating. | git diff: Search every new export async function POST/GET/DELETE or "use server" for `const session = await getSession(); if (!session) return new Response(null, { status: 401 });` within the first 5 lines. |
| **Range Arithmetic Off-by-One** | Agent writes Content-Length: end - start instead of (end - start) + 1, causing video decoders to hang on iOS. | git diff: Inspect src/app/api/media/[id]/route.ts. Verify formula matches (end - start) + 1 and `Content-Range: bytes ${start}-${end}/${fileSize}`. Run `curl -r 0-99 -I <url>` to verify Content-Length: 100. |
| **Unquantized Media Signatures** | Agent signs media URLs with Date.now() + TTL, generating a unique URL on every re-render and destroying browser caching. | git diff: Search signMediaUrl implementation. Verify the expiration timestamp uses floor/ceiling quantization (e.g., `Math.floor(Date.now() / 3600000) * 3600000 + TTL`). |
| **In-Memory Upload Buffering** | Agent handles video uploads via await request.formData() or .arrayBuffer(), causing Node.js to crash with OOM on 1GB+ files. | git diff: Search upload route handlers. Ensure request bodies are piped as raw streams directly to fs.createWriteStream using request.body.getReader() or busboy without calling .arrayBuffer() or .json(). |
| **Non-Nullable Column Injection** | Agent adds a required field (e.g., visibility String) without a default value to an existing table, breaking migrations. | git diff prisma/schema.prisma: Ensure every newly introduced column is either optional (?) or defines an explicit @default(...). |

## 5. Pragmatic Pre-Push Test Suite (No CI)

When operating as a single maintainer without CI, tests must run locally in **under 30 seconds**. If the test suite is slow or flaky, you will bypass it with --no-verify.

**The Pre-Push Hook (`.git/hooks/pre-push` or via `husky`)**

Create a single executable script:

```bash
#!/usr/bin/env bash
set -eo pipefail

echo "Running type check..."
pnpm tsc --noEmit

echo "Running schema validation..."
npx prisma validate

echo "Running critical path unit tests..."
pnpm vitest run tests/critical/
```

**High-ROI Tests Worth Maintaining (Inside `tests/critical/`)**

- **Media Range Parser Test (`tests/critical/range.test.ts`):**
  - Tests that bytes=0-499 yields start: 0, end: 499, length: 500.
  - Tests that out-of-bounds requests (bytes=5000-6000 on a 1000-byte file) return HTTP 416 with Content-Range: bytes \*/1000.
  - *Why:* Zero maintenance overhead, never changes, catches video playback failure before release.
- **HMAC Signature Verification Test (`tests/critical/hmac.test.ts`):**
  - Tests that a signed URL generates expected query params.
  - Tests that tampering with the expires parameter or file path returns HTTP 403.
  - Tests that expired timestamps return HTTP 403.
  - *Why:* Prevents subtle security regressions where an agent alters URL validation logic.
- **Transcoder State Machine Test (`tests/critical/transcode-state.test.ts`):**
  - Tests legal transitions: PENDING -> PROCESSING -> COMPLETED/FAILED.
  - Tests that duplicate event triggers are idempotent and do not create duplicate media rows.

**Tests to Explicitly Avoid (Waste of Resources at This Scale)**

- **Browser E2E Tests (Playwright / Cypress):** Constant upkeep; breaking changes in Tailwind CSS classes will produce false failures and waste your review time.
- **Component Snapshot Tests:** Low signal-to-noise ratio. AI agents routinely overwrite snapshots rather than diagnosing underlying issues.
- **Generic ORM CRUD Tests:** Do not write tests verifying that prisma.comment.create() stores a row in Postgres. You are testing Prisma's internals, not your application invariants.

## Key Terms

- **ADR (Architecture Decision Record):** A short, structured document capturing an important architectural choice, its context, and its consequences to preserve institutional memory.
- **Quantization (Timestamp):** The practice of rounding dynamic timestamps to fixed intervals (e.g., the nearest hour) to produce deterministic outputs for caching purposes.
- **OOM (Out of Memory):** An unrecoverable process crash triggered by the operating system when an application attempts to allocate more RAM than physically available.
- **DTO (Data Transfer Object):** An object or TypeScript type defining the exact shape of data sent across a network boundary (between client and API) without exposing internal domain logic.
- **Idempotency:** An engineering property where an operation produces the exact same system state regardless of whether it is executed once or multiple times.

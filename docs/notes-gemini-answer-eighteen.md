> 第 18 轮 Gemini 回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer18`，创建 2026-11-11 00:07:45），以下为正文忠实转录。

# Answer18

## 1. Route and Page Consolidation

- **Decision:** Delete /category/[id] and merge its logic into /search?category=.... Merge /profile into /studio to create a single authenticated workspace (/studio).
- **Reason:** For 2–3 users and a few dozen videos, separate category and profile pages are empty scaffolding that creates redundant maintenance overhead. Merging them cuts your surface area from 6 pages down to 4 (/, /search, /watch/[id], /studio), eliminating duplicate video card grids, redundant layout wrappers, and disparate auth redirects.
- **Cost:** Low (~1 hour of refactoring).
- **Trigger condition:** Immediate, before adding new UI features or running the initial deployment.

## 2. Minimum Admin Tooling

- **Decision:** Implement account creation and password resets strictly as CLI scripts (scripts/admin-create-user.ts, scripts/admin-reset-password.ts) executed on the host or inside the container via docker compose exec. Implement content takedown as an admin-only "Hide" button on the watch page that sets status = 'HIDDEN', backed by a CLI fallback. Do not build an admin web dashboard.
- **Reason:** An admin web UI for 3 users creates an unnecessary attack surface (privilege escalation, CSRF, IDOR). Account creation and password resets happen rarely, making CLI scripts run over SSH the safest zero-attack-surface approach.
- **Operation that must remain a local script:** Account creation and password reset. If user provisioning code never touches the web application runtime, bots cannot exploit broken authorization logic to create unauthorized accounts or reset administrative passwords.
- **Cost:** Low (~45 minutes to write the scripts).
- **Trigger condition:** Closing public registration prior to initial deployment.

## 3. Minimum Moderation Loop and Definition of "Hidden"

- **Decision:** Implement a single-click "Report" button on the watch page that writes a row to reports. A video receiving a report is immediately flagged as is_hidden = true pending admin review via CLI.
- **Reason:** In a closed community of roommates, moderation handles edge-case privacy issues or accidental uploads of sensitive material. Immediate hiding stops playback without requiring complex moderation queues.
- **Precise Meaning of "Hidden":**
  - *Database row:* Status updates to status = 'HIDDEN' (or is_hidden = true). All public feed and search queries filter it out via WHERE status = 'COMPLETED' AND is_hidden = false.
  - *Media directory:* Remains completely untouched on disk. Files are not deleted, allowing clean restoration if the report was accidental.
  - *Already cached signed URL:* The media route (/api/media/[id]) checks video.status === 'COMPLETED'. If hidden, it immediately returns 403 Forbidden with Cache-Control: no-store. While a browser can still play chunks already stored in its local memory buffer, the moment it scrubs or requests the next byte range, the request fails and halts the player.
- **Cost:** Low (~1 hour).
- **Trigger condition:** Implementing the report button on the watch page.

## 4. Synthetic Seed Data Specification

- **Decision:** Do not commit raw video files to Git. Write a shell script (scripts/generate-seeds.sh) that uses ffmpeg to synthesize test clips locally during setup.
- **Reason:** Video binaries permanently bloat Git history and slow down clone and push speeds across machines. Generating clips programmatically costs zero repository space and exercises the video pipeline predictably.
- **Cost:** Low (30 minutes to write the script).
- **Trigger condition:** Initial local development setup and database seeding.

**Synthetic Clip Specifications (2 Clips Total)**

- *Clip 1 (High-Res Ladder Test):*
  - Resolution: 1920 × 1080 (forces worker to produce both 720p and 480p).
  - Duration: 20 seconds.
  - Video Codec / Settings: libx264, yuv420p, Constant Frame Rate (30 fps), -b:v 1500k.
  - Video Pattern: testsrc=duration=20:size=1920x1080:rate=30 with drawtext overlay showing running timecodes.
  - Audio: Synthetic stereo tone (sine=frequency=440:duration=20), AAC codec, 96 kbps.
  - Size: ≈ 3.8 MB.
- *Clip 2 (Low-Res Bypass Test):*
  - Resolution: 640 × 480 (forces worker to produce 480p only and bypass 720p).
  - Duration: 10 seconds.
  - Video Codec / Settings: libx264, yuv420p, CFR (30 fps), -b:v 600k.
  - Audio: Synthetic tone (sine=frequency=880:duration=10), AAC, 64 kbps.
  - Size: ≈ 800 KB.
- *Total Git Repository Footprint:* 0 MB (script is < 2 KB of plain text).

## 5. Dead Weight Elimination

- **Decision:** Run an automated dead-code scan using knip, and immediately delete all unreferenced components, helper utilities, and stubbed routes.
- **Reason:** Scaffolded templates often leave behind unimported UI primitives (modals, accordions, tabs), duplicate HTTP helpers, and non-functional placeholder routes (/following, /history). Leaving dead code "for later" gives AI agents misleading patterns to imitate, resulting in hallucinated imports and tangled dependencies.
- **The Deletion Rule:** The Zero-Reference Purge. If a file, export, or component has zero active import paths originating from a currently functional page, delete it in the current commit. Never retain commented-out code or empty stub files; Git history is your archive if you need them later.
- **Cost:** Low (~30 minutes).
- **Trigger condition:** Prior to locking repository contracts and inviting additional AI coding agents.

## 6. TypeScript Discipline and Antipatterns

- **Decision:** Enable noUncheckedIndexedAccess: true and noImplicitOverride: true in tsconfig.json. Explicitly ban type casting (as Type) and unconstrained object dictionaries (Record<string, any>) in pull reviews.
- **Reason:** Default TypeScript allows unchecked array lookups (const item = array[0]), assuming the result is always defined. In pagination, cursor management, and chunk parsing, this assumption leads to runtime TypeError: Cannot read properties of undefined.
- **Cost:** Low ($0, 2 compiler flags).
- **Trigger condition:** Immediate configuration in tsconfig.json.

**Two Antipatterns Adjacent to any to Reject**

- *Unsafe Type Assertions (as SomeType):*
  - The Antipattern: Writing const data = await res.json() as VideoPayload or (req as any).user. It bypasses the compiler without proving runtime validity.
  - The Alternative: Enforce runtime parsing via Zod schemas: const data = VideoPayloadSchema.parse(await res.json()).
- *Permissive Dictionary Types (Record<string, any> or { [key: string]: any }):*
  - The Antipattern: Defining request bodies, metadata, or JSON payloads with untyped string maps.
  - The Alternative: Use Record<string, unknown> paired with narrowing type guards, or write an explicit interface.

## 7. Schema Pruning and the Additive Constraint

- **Decision:** Drop coins and follows from prisma/schema.prisma immediately. Keep favorites, watch_history, and reports.
- **Reason:** Coins are an artifact of public platform gamification that has zero purpose for 3 personal users. A following feed is meaningless when 2 people share a single chronological site feed. Retaining them clutters the schema and generates dead migrations.
- **Interaction with the Additive-Only Agent Rule:** The rule stating "agents may only make additive schema changes on feature branches" applies to active feature work against an established production baseline. Because this project has never been deployed and the initial baseline migration (prisma migrate dev --name init) has not been run, the human maintainer has complete authority to prune non-essential tables before generating that first migration.
- **Cost:** Low (~15 minutes to adjust schema).
- **Trigger condition:** Immediately prior to generating the baseline init migration.

## 8. Structural Layout and the Anti-Drift Rule

- **Decision:** Enforce a strict feature-slice structure using kebab-case for all filenames:
  - Route Handlers: src/app/api/**/route.ts
  - UI Components: src/components/{ui,domain}/**/*.tsx (e.g., src/components/player/video-player.tsx)
  - Domain Modules: src/modules/{auth,videos,comments}/**
  - Shared Libraries: src/lib/**
  - Critical Tests: tests/critical/**/*.test.ts
- **Reason:** Mixed casing conventions cause silent deployment failures because macOS filesystems are case-insensitive by default, while production Linux VPS filesystems are strictly case-sensitive.
- **The Single Rule Preventing Divergence:** The Public Interface Barrier. Every folder inside src/modules/<feature>/ must expose an index.ts file acting as its public gateway. Files outside that module are strictly forbidden from importing internal paths (e.g., importing @/modules/videos/internal-helper triggers an audit failure; only @/modules/videos is allowed).
- **Cost:** Low (~30 minutes of directory reorganization).
- **Trigger condition:** Repository baseline freeze.

## 9. ADR-000: Architecture Constitution

- **Decision:** Add docs/adr/000-principles-and-non-goals.md as the root architectural constitution that every agent must read before opening a pull request.
- **Reason:** AI agents default to enterprise tropes—suggesting microservices, Redis queues, external S3 storage, or public auth flows—unless an authoritative document explicitly defines those as anti-goals.
- **Cost:** Low (20 minutes to write).
- **Trigger condition:** Prior to onboarding parallel AI agents.

**Decisions That Must Appear in ADR-000**

- Target Scale: Strictly 2–3 trusted users; not built for public distribution, monetization, or high concurrency.
- Hardware Ceiling: Single Linux VPS, 1–2 vCPUs, local storage; no external cloud dependencies or paid managed services.
- Registration Constraint: Public registration is disabled; accounts are provisioned exclusively via local admin CLI.
- State Management: Monolithic architecture; PostgreSQL 16 is the sole source of truth for both data and job queuing; no Redis.
- Streaming Protocol: Progressive MP4 download over HTTP Range requests with HMAC query authentication; no HLS/DASH, no cookies on media routes.
- Transcoding Execution: Asynchronous background worker using nice -n 19 and -threads 1; never run inside web route handlers.
- Backup Boundary: Push-only append-only snapshots to Backblaze B2; delete-capable keys are forbidden on the VPS.

## 10. Recording Historical Decisions Without Documentation Rot

- **Decision:** Consolidate the 16 rounds of Q&A into six focused ADR files (ADR-000 through ADR-005) plus a single operational manual (docs/OPERATIONS.md). Do not commit raw Q&A chat transcripts to the repository.
- **Reason:** Raw Q&A transcripts contain superseded ideas, exploratory tangents, and mathematical corrections. Feeding raw transcripts to coding agents causes them to read outdated context, leading them to re-introduce previously discarded bugs.
- **Preventing Documentation Rot:**
  - Embed invariant checks directly into scripts/audit-pr.sh. If code violates a principle in an ADR, the commit is rejected automatically.
  - Include a mandatory checklist item in the PR template: "Does this PR alter an architectural boundary? If yes, update docs/OPERATIONS.md."
  - Who Is Allowed to Edit It: The human maintainer only. AI agents may propose additions to docs/ in a PR, but edits to docs/adr/** are protected by .github/CODEOWNERS and audited by audit-pr.sh.
- **Cost:** Low (~1.5 hours to assemble and commit).
- **Trigger condition:** Completion of the architecture planning phase.

## Key Terms

- **AST (Abstract Syntax Tree):** A structured hierarchical representation of source code that compilers and linters use to analyze language rules without relying on raw text matching.
- **Zero-Reference Purge:** An engineering cleanup discipline where files or exports lacking active inbound references are deleted immediately rather than kept as dead code.
- **Public Interface Barrier:** An architectural pattern requiring a module to expose its capabilities through a single designated entry point (index.ts), hiding private implementation details from the rest of the application.
- **Type Narrowing:** The process in TypeScript where a broad type (like unknown or a union) is refined into a more specific type through runtime conditional checks or schema validations.
- **Non-Goals (Anti-Goals):** An explicit list of features, scales, or patterns that a project intentionally decides not to support, preventing scope creep and over-engineering.

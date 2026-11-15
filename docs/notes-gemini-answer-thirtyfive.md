> 第 35 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer35`，创建 2026-11-11 08:36:41，修改 08:37:04，id p299）。按正文对齐 `Ask thirty-five` 七问：单/双 schema 与漂移检测、无版本 API 的破坏性变更、不跑 ffmpeg 的播放器夹具、seed 漂移、无 CI 的格式约束、文档腐化检测、Node 与依赖版本钉住。以下为正文忠实转录；被备忘录拍平的 shell、TypeScript、JSON 片段已还原为代码块，文字逐行未改。

# Answer35

## 1. Database Schema Divergence and Source of Truth

- Decision: Keep one schema file (prisma/schema.prisma) targeting PostgreSQL (provider = "postgresql"). Completely abandon local SQLite development and eliminate manual PostgreSQL DDL files; all contributors run local PostgreSQL via Docker Compose (docker compose up -d postgres).

- Reason: Maintaining SQLite locally while running PostgreSQL in production guarantees silent runtime divergence: SQLite lacks native enums, case-sensitive LIKE semantics, TIMESTAMPTZ normalization, and JSONB path queries. Hand-writing a separate PostgreSQL DDL file alongside Prisma doubles migration overhead and breaks automated type generation.

- The Check: Add a schema-to-migration drift check in your local audit script:

```bash
npx prisma migrate diff \
  --from-schema-datamodel prisma/schema.prisma \
  --to-schema-datasource prisma/schema.prisma \
  --exit-code
```

- If the Prisma schema diverges from the actual database state, this command exits with code 2 and prints the diff.

- Cost: $0 (one local Docker container consuming ~30 MB RAM).

- Trigger for Revisiting: A collaborator must develop on low-power hardware that cannot run Docker.

## 2. Monolithic API Contracts and Breaking Changes

- Decision: Enforce end-to-end type safety using shared TypeScript interfaces and Zod validation schemas co-located in src/types/api.ts, imported directly by both Route Handlers and React components.

- What Counts as a Breaking Change:

- Renaming or removing a field from a route's JSON response.

- Changing an optional request parameter into a required one.

- Narrowing a union type (e.g., removing a valid status code string).

- How an Isolated Contributor Knows: They run pnpm typecheck (tsc --noEmit). Because the frontend and backend live in the same repository and share identical type definitions, modifying a server response type immediately flags TypeScript errors across every client component consuming that field.

- Smallest Contract Artifact: A single Zod schema defining the input and output boundaries:

```ts
// src/types/api.ts
import { z } from "zod"

export const VideoResponseSchema = z.object({
  id: z.string(),
  title: z.string(),
  duration: z.number(),
  views: z.number(),
});

export type VideoResponse = z.infer<typeof VideoResponseSchema>
```

- Cost: $0 (~5 lines of Zod code per route).

- Trigger for Revisiting: Decoupling the frontend into an independent repository or deploying native mobile applications with asynchronous release cycles.

## 3. Player Development Fixtures Without FFmpeg

- Decision: Commit a static, pre-transcoded 5-second test video asset bundle directly to the Git repository under tests/fixtures/media/sample-clip/ (total size $\approx 1.2\text{ MB}$). Mount or symlink this directory to /media/test-fixture/ during local development.

- Contents of the Fixture:

- 720p.mp4 (5-second 1280x720 clip, 2.5 Mbps, baseline GOP).

- 480p.mp4 (5-second 854x480 clip, 1.0 Mbps).

- poster.webp (1280x720 cover frame).

- thumb.webp (480x270 thumbnail).

- subtitles.vtt (sample 2-line WebVTT timed text track).

- Reason: Requiring local FFmpeg execution burns laptop CPU cycles, demands local binary installations, and slows down purely UI-focused player or danmaku styling work. At 1.2 MB, the static fixture does not bloat Git repository history.

- Keeping It Representative: Maintain a generation script (scripts/generate-fixture.sh) that reads flags directly from scripts/worker.ts. Whenever encoding profiles, keyframe intervals, or pixel formats change in the worker, run this script once on a raw source clip to re-generate the committed fixture.

- Cost: $0 (~1.2 MB repository storage).

- Trigger for Revisiting: Introducing adaptive bitrate streaming (HLS/DASH) where directory trees and segment manifests make raw Git storage impractical.

## 4. Seed Data Integrity and Maintenance

- Decision: Maintain prisma/seed.ts strictly typed against generated Prisma Client inputs (Prisma.UserCreateInput, Prisma.VideoCreateInput), and wire seed execution into the initial repository bootstrap script (pnpm db:reset).

- What the Seed Must Contain:

- 1 Admin user (role = "ADMIN") with known local credentials.

- 1 Standard user (role = "USER").

- 1 Video record linked to the committed test fixture (id = "test-fixture", status = "COMPLETED").

- 5 Danmaku entries spread across the 5-second fixture timeline.

- 2 Comments (1 root comment, 1 threaded reply).

- How It Stays Valid: Because seed.ts imports generated Prisma types, running tsc --noEmit automatically validates seed data. If an engineer adds a required column to a model without a default value, compilation fails until seed.ts is updated with that field.

- Cost of a Broken Seed: 30–60 minutes of developer friction per contributor debugging broken local authentication, missing foreign keys, or empty UI states.

- Cost: $0 (~60 lines of TypeScript in prisma/seed.ts).

- Trigger for Revisiting: The database schema grows past 30 interrelated models, requiring automated mock generators (e.g., @faker-js/faker).

## 5. Multi-Contributor Linting and Formatting Baseline

- Decision: Enforce formatting mechanically using Biome via a lightweight Git pre-commit hook running on staged files (simple-git-hooks). Restrict checks strictly to formatting (indentation, quotes, whitespace) and fatal syntax errors.

- Reason: Different LLM code-generation models and IDEs produce wildly different code styles. Attempting to enforce complex, opinionated stylistic lint rules across AI agents causes hallucinated refactor loops. Biome formats code in under 50 ms and fixes spacing/semicolons deterministically without subjective friction.

- What Is Deliberately NOT Enforced:

- Import sorting order.

- Maximum line length / wrap limits.

- Unused variables warnings (handled by TypeScript compiler).

- Variable naming casing conventions.

- Pre-Commit Implementation:

```json
// package.json
{
  "simple-git-hooks": {
    "pre-commit": "npx @biomejs/biome format --write --staged"
  }
}
```

- Cost: $0.

- Trigger for Revisiting: Codebase complexity leads to logic bugs that static semantic analysis (e.g., eslint-plugin-react-hooks) would have prevented.

## 6. Automated Documentation Verification

- Decision: Restrict automated documentation testing to verifiable mechanical assertions: checking that file paths exist, CLI commands parse without syntax errors, and environment variables match .env.example.

- What Can Be Checked by a Script:

- File paths referenced inside Markdown backticks exist in the working directory.

- Shell snippets parse cleanly under bash -n.

- Environment variable names documented in docs/OPERATIONS.md exist in .env.example.

- Database table and column names in ADRs match prisma/schema.prisma.

- What Cannot Be Checked:

- Architectural rationales and system tradeoffs.

- Incident response narrative accuracy.

- Operational time estimates (e.g., "takes ~20 minutes").

- The Check That Catches Path Rot:

```bash
# scripts/audit-docs.sh
#!/usr/bin/env bash
set -eo pipefail

# Extract referenced paths (e.g. `scripts/worker.ts` or `docs/OPERATIONS.md`) and verify existence
grep -rohE '`[a-zA-Z0-9_\-\./]+\.[a-zA-Z0-9]+`' docs/ README.md | tr -d '`' | sort -u | while read -r file; do
  if [ ! -e "$file" ]; then
    echo "[DOCS ERROR] Referenced file does not exist: $file"
    exit 1
  fi
done

echo "[DOCS PASS] All referenced file paths are valid."
```

- Cost: $0 (~15 lines of bash).

- Trigger for Revisiting: Documentation library expands beyond 5 core markdown files.

## 7. Toolchain and Engine Pinning

- Decision: Pin Node.js to 20.x LTS in .nvmrc and lock the package manager to pnpm@9.x using the packageManager field in package.json, enforced via Node's native corepack. Add engine-strict=true inside .npmrc.

- The Configuration:

- .nvmrc: 20

- .npmrc: engine-strict=true

- package.json:

```json
{
  "packageManager": "pnpm@9.12.0",
  "engines": {
    "node": ">=20.0.0 <21.0.0",
    "pnpm": ">=9.0.0"
  }
}
```

- What Enforces It: Running corepack enable intercepts global pnpm invocations and runs the exact pinned binary hash. If a developer uses an incompatible Node.js version, engine-strict=true aborts pnpm install immediately before the dependency tree resolves.

- What Breaks First Without It:

- Lockfile Churn: Different pnpm minor versions reformat the YAML structure of pnpm-lock.yaml, creating merge conflicts across branches.

- Web Streams Incompatibilities: Node.js engine differences alter native ReadableStream controller cancellation handling, silently breaking SSE disconnections.

- Cost: $0.

- Trigger for Revisiting: Upgrading the application to Node.js 22 LTS during scheduled annual maintenance.

## Key Terms

- Schema Drift: The silent, unintended divergence over time between a database's actual running schema and the formal data model defined in code.

- Zod Schema: A TypeScript-first schema declaration and validation library used to enforce static type contracts and parse runtime data boundaries.

- Git LFS (Large File Storage): A Git extension that replaces large audio, video, or binary assets with lightweight text pointer files inside Git while storing the file contents on a remote server.

- Corepack: A built-in Node.js zero-install bridge tool that dynamically downloads and runs the exact package manager version specified in package.json.

- Engine Strict: An npm/pnpm configuration flag that refuses package installation if the current local Node.js or package manager version violates the project's specified engines field.

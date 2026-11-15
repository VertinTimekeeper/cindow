> 第 49 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer49`，创建 2026-11-11 09:12:34，修改 09:12:41，id p328）。以下忠实转录，仅把被备忘录拍平的 Bash 片段还原为代码块，文字逐行未改；LaTeX 记号保留原样。

# Answer49

### 1. Minimal Test Suite and Layer Allocation

- Decision: Maintain automated integration tests strictly for cryptographic boundaries, authentication flows, and state machines in tests/integration/; use shell audit scripts for static typing, linting, bundle budgets, and schema drift (scripts/audit-pr.sh); write zero tests for UI rendering, component layout, or CSS styling.

- Reason: In a monolith maintained by 1–2 people without a dedicated CI server, unit-testing React Server Components or visual layouts creates high maintenance churn for almost zero reliability return. Real outages on a constrained single-box deployment stem from broken auth gates, corrupted media signatures, un-migrated database schemas, or memory exhaustion. Shell scripts running native tools (tsc, prisma migrate diff, biome) execute in under 3 seconds locally and catch 90% of breaking regressions without test framework bloat.

- Cost: $0 (runs locally in $< 5\text{ seconds}$).

- Trigger for Revisiting: Logic regressions repeatedly slip into production that a dedicated unit test suite would have caught.

### 2. Asserting Silent Failures: Media Routes, Sessions, and Signed URLs

- Decision: Write automated integration tests asserting explicit negative security bounds and byte-range protocol contracts across all three failure-prone vectors:

- Media Route: Assert that requests without a token or with a forged signature return HTTP 403 Forbidden with X-Cindow-Auth: INVALID; assert that an expired signature returns HTTP 403 with X-Cindow-Auth: EXPIRED; assert that a valid signature returns HTTP 206 Partial Content with correct Content-Range and Accept-Ranges: bytes headers.

- Session Lifecycle: Assert that a forged or malformed session cookie returns HTTP 401 Unauthorized; assert that deleting a session row in PostgreSQL immediately invalidates subsequent requests without server restarts; assert that valid cookies inject expected user context.

- Signed URLs: Assert that altering the expiration timestamp or video ID query parameter breaks HMAC validation instantly; assert that a signature minted for Video A cannot be used to read Video B; assert that the 1-hour quantization bucket boundaries hold.

- Reason: When auth, signatures, or media streaming break, they rarely throw loud HTTP 500 errors. Instead, they fail silently: either failing open (allowing unauthorized bandwidth access or bypassing unlisted protections) or failing closed (silently halting video playback without clear error traces).

- Cost: $0 (~60 lines of TypeScript in tests/integration/security-contracts.test.ts).

- Trigger for Revisiting: Migrating media storage to an external object store or CDN where signature evaluation moves to an edge worker.

### 3. Schema and Migration Synchronization Verification

- Decision: Assert synchronization between the Prisma data model and the actual database catalog by running prisma migrate diff with the --exit-code flag against the local PostgreSQL Docker container inside scripts/audit-pr.sh before merging.

- The Check:

```bash
npx prisma migrate diff \
  --from-schema-datamodel prisma/schema.prisma \
  --to-schema-datasource prisma/schema.prisma \
  --exit-code
```

- How It Proves Agreement: prisma migrate diff compares the Abstract Syntax Tree (AST) of prisma/schema.prisma against the current database schema. If a model was modified without generating a migration, or if an unapplied SQL migration exists, the command detects the drift and exits with code 2, halting the pre-merge script immediately.

- Where It Runs: Locally on the developer's workstation inside the pre-push/pre-merge hook before code is pushed to main.

- Cost: $0 (executes in $< 1\text{ second}$).

- Trigger for Revisiting: Introducing branching workflows across multiple environments (e.g., staging vs. production databases).

### 4. Browser Automation Testing vs. Manual Smoke Testing

- Decision: Browser automation frameworks (Playwright, Cypress, Puppeteer) are worth zero on this project; ship zero browser tests. Replace them with a strict, 60-second manual smoke-test checklist before pushing a release.

- Reason: Browser automation suites introduce heavy dependencies (hundreds of megabytes for headless browser binaries), execute slowly, and suffer from high test flakiness when asserting HTML5 video playback, hardware decoding, and range requests over simulated network throttles. For a 4-page site with 2–3 users, maintaining browser test scripts costs more time than maintaining the application itself.

- The 60-Second Manual Checklist:

- Open /login in an incognito window $\to$ authenticate with credentials and TOTP.

- Load / $\to$ confirm top video cards render with poster images.

- Navigate to /watch/[id] $\to$ confirm playback starts within 2 seconds; seek $+10\text{ s}$ and verify timecode continuity.

- Post a test danmaku comment $\to$ confirm it scrolls across the stage without reloading.

- Open /studio $\to$ verify upload form mounts.

- Cost: Saves ~300 MB of dependencies and avoids hours of test debugging.

- Trigger for Revisiting: Core playback or mobile navigation controls break in production twice in a single month without maintainers noticing during manual verification.

### 5. Multi-Model Code Review and Human Oversight Invariants

- Decision: Use an automated prompt template for AI peer review that checks strictly for mechanical code invariants, while requiring a human maintainer to manually verify three non-delegable physical safety gates before merging any PR.

- What the Reviewing Model Checks:

- Did the proposed change modify any file in prisma/migrations/?

- Are new database columns strictly nullable or equipped with @default values?

- Does any client component ('use client') import server-only secrets or database clients?

- Were raw console.log statements introduced instead of structured JSON loggers?

- What the Human Must Personally Check:

- Secret Leakage: Verify that no .env values, API tokens, or HMAC secrets are staged in the diff.

- Destructive Migrations: Confirm that no SQL statements drop columns, alter data types in place, or execute table rewrites.

- Dependency Additions: Review package.json to ensure no heavy or untrusted npm packages were introduced.

- Reason: LLMs are effective at pattern matching, spotting missing type exports, and catching syntax mistakes. However, they can hallucinate security boundaries, miss subtle privilege escalations, and overlook destructive database changes. The human maintainer bears ultimate responsibility for data integrity and credentials.

- Cost: $0 (~2 minutes of focused human inspection per PR).

- Trigger for Revisiting: Onboarding non-technical contributors who cannot inspect raw Git diffs.

### 6. The Non-Negotiable Merge Gate

- Decision: The sole failing signal that stops a merge is a non-zero exit code (exit 1 or exit 2) from executing bash scripts/audit-pr.sh locally. Document this invariant at the top of .github/pull_request_template.md and docs/OPERATIONS.md.

- The Audit Script Suite (scripts/audit-pr.sh):

```bash
#!/usr/bin/env bash
set -eo pipefail

echo "==> 1. Checking formatting & syntax..."
npx @biomejs/biome check --staged

echo "==> 2. Verifying static types..."
pnpm typecheck

echo "==> 3. Auditing schema drift..."
npx prisma migrate diff --from-schema-datamodel prisma/schema.prisma --to-schema-datasource prisma/schema.prisma --exit-code

echo "==> 4. Running security & auth contract tests..."
pnpm test:integration

echo "==> 5. Verifying client bundle ceilings..."
bash scripts/audit-perf.sh

echo "==> ALL AUDIT GATES PASSED. Merge permitted."
```

- Reason: Without remote CI runners enforcing green checkmarks, verbal agreements about code quality erode over time. Codifying all required validation checks into a single local shell script establishes an unambiguous, binary standard: if scripts/audit-pr.sh exits non-zero, merging to main is strictly forbidden.

- Cost: $0 (~4–6 seconds local execution).

- Trigger for Revisiting: Setting up an automated remote GitHub Actions runner.

### 7. Deliberate Test Exclusions and Feedback Signals

- Decision: Deliberately refuse to write automated tests for CSS visual styling, responsive layout wrapping, exact button colors, danmaku canvas rendering performance, and page text copy.

- Reason: Styling and copy evolve constantly during UI iteration. Writing snapshot tests or CSS regression assertions generates excessive maintenance friction while testing the wrong failure domain. If a button is 4 pixels off or a line wraps awkwardly on an iPad, the system still functions safely.

- How You Notice the Decision Was Wrong: A layout regression completely obscures a primary control (e.g., a CSS z-index bug renders the danmaku overlay on top of the play/pause button, preventing clicks, or a mobile bottom bar clips the seek scrubber).

- Remediation: Fix the specific CSS rule directly in code; do not write an automated test for it.

- Cost: $0.

- Trigger for Revisiting: Visual CSS regressions break core media playback controls across mobile viewports on multiple occasions.

### Key Terms

- Schema Drift: A state where the running database catalog and the application's declared data model diverge, leading to unexpected runtime query failures.

- Fail Open: A failure mode where a security control or gate crashes or errors out in a way that accidentally grants access rather than blocking it.

- Fail Closed: A security design principle where any failure, timeout, or ambiguity immediately results in access being denied.

- AST (Abstract Syntax Tree): A structural tree representation of source code or schema declarations parsed by compilers to analyze syntax and detect structural modifications.

- Smoke Test: A brief, high-level manual or automated check designed to verify that core system paths (like logging in and starting playback) work before doing deeper testing.

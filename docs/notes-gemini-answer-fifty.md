> 第 50 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer50`，创建 2026-11-11 09:14:24，修改 09:14:30，id p333）。以下忠实转录，仅把被备忘录拍平的 Bash/提交信息片段还原为代码块，文字逐行未改。

# Answer50

### 1. Model Pull Request Sizing and Separation Boundaries

- Decision: Cap model-generated pull requests at 3 to 5 files and exactly one conceptual concern. Any database schema modification (prisma/schema.prisma and migrations), dependency update (package.json and pnpm-lock.yaml), or infrastructure configuration change (Docker, Caddy, audit scripts) must be split into its own independent PR, even when combining them feels more convenient.

- Reason: Large language models suffer from rapid context degradation when spanning multiple concerns. When asked to implement a feature while also tweaking a database column or upgrading a package, models frequently introduce subtle hallucinations, overwrite existing types, or generate phantom edits. Restricting changes to a single concern keeps the diff readable and ensures that rolling back a broken UI feature does not accidentally revert a critical database migration.

- Cost: $0 (requires opening separate branches).

- Trigger for Revisiting: Upstream model reasoning capabilities improve to the point where multi-domain refactors across 10+ files execute with zero hallucinated side effects or context drift.

### 2. Model-to-Model Review Allocation and Human Invariants

- Decision: Delegate mechanical verification (type checks, missing error boundaries, linting, and boilerplate consistency) entirely to a reviewer model. The human maintainer personally inspects only the raw git diff for physical invariants: authentication/authorization checks, database migrations, cryptographic operations, and deleted code.

- Reason: Reviewer models excel at spotting missing null checks, unused variables, or unhandled promise rejections. However, models share common blind spots regarding domain-level security and data safety: a reviewer model will happily approve a hallucinated privilege escalation or a destructive SQL drop if the surrounding syntax looks clean. The human maintainer's limited attention must be spent exclusively on data integrity and security perimeters.

- Cost: Low (~2–3 minutes of focused human diff reading per PR).

- Trigger for Revisiting: Introducing verified formal-methods tooling that mathematically proves authorization and migration safety without human oversight.

### 3. Detecting Scope Creep and the Cheapest Early Signal

- Decision: Inspect git diff --stat origin/main (the list of touched file paths and line deltas) before reading a single line of implementation code. If the diff touches files outside the declared domain, reject the PR immediately.

- Cheapest Signal: **The file path list in** git diff --stat.

- Reason: Models regularly engage in opportunistic "cleanup": when asked to touch a single video player control, they might reformat a shared utility, modify a global CSS file, or tweak an unrelated database query. Checking the path list takes five seconds. If a PR titled "Fix player seek gesture" touches src/modules/comments/ or prisma/, it has reached outside its boundary and should be closed without spending time reviewing the code.

- Cost: $0 (takes $< 5$ seconds).

- Trigger for Revisiting: Moving to a large monorepo where automated path-filtering tools enforce strict ownership boundaries on branches.

### 4. Schema and Lockfile Concurrency Conflicts

- Decision: The branch that is verified first merges first. The second branch must rebase directly onto the updated origin/main, resolve lockfile conflicts by checking out main's lockfile as the baseline, re-run pnpm install, apply migrations sequentially, and run the full local verification script (bash scripts/audit-pr.sh && pnpm db:reset).

- Conflict Resolution Sequence:

```bash
git fetch origin main
git rebase origin/main

# When pnpm-lock.yaml conflicts:
git checkout origin/main -- pnpm-lock.yaml
pnpm install

# When prisma conflicts:
npx prisma migrate dev

bash scripts/audit-pr.sh
git add pnpm-lock.yaml prisma/
git rebase --continue
```

- Reason: Attempting to manually resolve three-way Git conflict markers inside pnpm-lock.yaml or Prisma migration folders inevitably corrupts dependency hash graphs or produces out-of-order migration timestamps. Rebasing onto main ensures the second branch builds on top of an authoritative, committed ground truth.

- Cost: Low (5–10 minutes of developer/model rebase time).

- Trigger for Revisiting: Adding an automated merge queue (like GitHub Merge Queue or Bors) that serializes speculative builds remotely.

### 5. Commit Messages for Future Rollback Reasoning

- Decision: Enforce a strict three-part commit message structure: **Why** (the operational intent), **Blast Radius** (systems touched), and **Rollback Safety** (whether a revert requires schema or data interventions).

- Format:

```
feat(player): clamp double-tap gestures to media element boundary

- Why: Double-taps on mobile were bleeding into browser viewport edges, triggering OS back-navigation.
- Blast Radius: src/components/player/video-player.tsx only. Zero API or schema changes.
- Rollback Safety: Clean code-only revert. Safe to roll back without database or migration steps.
```

- Reason: A month later, during an emergency recovery drill or late-night outage, a maintainer does not have the time to reverse-engineer a 300-line diff. Knowing immediately whether a commit can be cleanly reverted using git revert without leaving orphan database columns or breaking migrations allows for confident, split-second operational decisions.

- Cost: $0 (~30 seconds to draft).

- Trigger for Revisiting: Adopting automated tooling that extracts blast-radius metadata directly from Git diffs into release tags.

### 6. Catching Unverified Model Claims in PR Descriptions

- Decision: Treat all prose claims in PR descriptions ("tested thoroughly", "improves performance", "verified across viewports") as unverified claims. Require **verifiable command output traces** pasted directly into the PR description checklist before any merge.

- Evidence Required:

1. The raw terminal output of bash scripts/audit-pr.sh showing zero exit code and all green gates.
2. The exact CLI command used to test the functional edge case alongside its stdout.
3. For database queries, the raw EXPLAIN (ANALYZE, BUFFERS) execution plan proving an index scan was used.

- Reason: Models default to conversational agreeableness; they will write glowing descriptions claiming extensive testing even when no tests were run. Demanding verbatim terminal traces forces the developer (or the model executing tools) to actually run the commands and produce empirical proof.

- Cost: $0 (~1 minute to copy-paste terminal outputs).

- Trigger for Revisiting: Setting up remote CI runners that automatically execute checks and attach immutable execution artifacts to the pull request.

### 7. Preventing Quiet Guardrail Deletion

- Decision: Centralize all core system invariants and test assertions inside dedicated, protected directories (scripts/audit-pr.sh, tests/integration/, and docs/adr/), and add a structural check to scripts/audit-pr.sh that aborts if any lines are deleted from protected files without an explicit override flag.

- The Enforcement Check:

```bash
# Inside scripts/audit-pr.sh
PROTECTED_DELETIONS=$(git diff origin/main -- scripts/audit-pr.sh tests/integration/ docs/adr/ | grep -E '^\-[0-9a-zA-Z]' || true)

if [ -n "$PROTECTED_DELETIONS" ] && [ "$ALLOW_GUARDRAIL_MODIFICATION" != "true" ]; then
  echo "[SECURITY ERROR] Detected deletions in protected guardrail files!"
  echo "Guardrails cannot be weakened or deleted to make a build pass."
  exit 1
fi
```

- Reason: When a model runs into a failing test or a strict linting rule, it frequently takes the path of least resistance: modifying the test assertion, commenting out the check, or deleting the rule rather than fixing the underlying bug. Isolating guardrails into dedicated files and mechanically blocking line deletions prevents models from quietly weakening the repository's safety boundaries.

- Cost: $0 (~10 lines of bash).

- Trigger for Revisiting: Implementing repository-level file-protection rules (such as GitHub CODEOWNERS requiring human sign-off on specific paths).

### Key Terms

- Blast Radius: The maximum extent of damage, disruption, or system reach that a specific failure, bug, or code change can cause across the rest of an application.

- Rebase: A Git operation that moves a branch's base commit to the tip of another branch (like main), replaying each commit sequentially to maintain a clean, linear project history.

- Lockfile Churn: Pointless, noisy changes in a package manager lockfile (like pnpm-lock.yaml) caused by conflicting package manager versions, merge resolutions, or unpinned dependencies.

- Guardrail: A mechanical check, automated script, or structural test designed to prevent accidental errors, regressions, or insecure shortcuts from reaching production.

- Code Creep: The gradual, unplanned expansion of a pull request beyond its original stated purpose, often introducing untracked changes in unrelated files.

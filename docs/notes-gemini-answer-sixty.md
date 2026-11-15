> 第 60 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer60`，创建 2026-11-11 09:33:42，修改 09:33:50，id p351）。以下忠实转录，文字逐行未改；LaTeX 记号按原样保留。

# Answer60

### 1. Upgrade Cadence and Emergency Triggers

- Decision: Upgrade Next.js and Prisma semi-annually (every 6 months) during a planned maintenance window; upgrade PostgreSQL major versions annually during the scheduled Q4 restore drill. An actively exploited Remote Code Execution (RCE) or authentication bypass with a public proof-of-concept (PoC) targeting our exact exposure profile is the only event that forces an out-of-band upgrade.

- Reason: Chasing upstream minor patches weekly introduces constant maintenance churn and risks regressions on a 1-vCPU VPS. Batching upgrades semi-annually aligns with upstream release stabilization cycles while keeping maintenance overhead predictable.

- Cost: $0 (~3 to 4 hours of planned maintenance annually).

- Trigger for Revisiting: Upstream vendors terminate LTS security patch backports for active branches earlier than 12 months.

### 2. Version Lag Tolerance and Multi-Major Handling

- Decision: Allow Next.js and Prisma to fall at most one major version behind ($N-1$) and PostgreSQL at most two major versions behind ($N-2$). If two major versions land in the same quarter, step through them sequentially ($N \to N+1$, verify, then $N+1 \to N+2$) across two distinct maintenance windows spaced at least two weeks apart; never jump two major versions in a single upgrade.

- Reason: PostgreSQL maintains backward compatibility across major versions for standard relational features, making $N-2$ safe. In contrast, modern JavaScript frameworks and ORMs deprecate APIs rapidly; falling $N-2$ behind in Next.js or Prisma makes eventual migration painful due to compounding breaking changes. Sequential upgrades isolate regressions to a single release's changelog.

- Cost: $0.

- Trigger for Revisiting: Upstream framework or ORM maintainers adopt a multi-year Long Term Support (LTS) release schedule.

### 3. Upgrade Verification Without a Full Test Suite

- Decision: Verify upgrades on a local staging branch using a strict four-step verification loop: (1) pass static verification via pnpm typecheck and bash scripts/audit-pr.sh, (2) execute a clean production container build via docker compose build, (3) run the database migration audit (npx prisma migrate diff), and (4) execute the manual 60-second smoke test (login, token minting, playback range seek, and danmaku post) against a local database populated with test fixtures.

- Reason: On this single-box architecture, breaking changes in Next.js or Prisma almost always surface at compile time (tsc), during container image compilation (next build), or when initializing database connections. If the TypeScript compiler passes, the bundle compiles under the byte ceiling, security contract tests pass, and manual playback functions, the upgrade is reliable for deployment.

- Cost: $0 (~15 minutes of local workstation CPU time).

- Trigger for Revisiting: An upgrade passes compile checks and manual smoke testing but causes silent runtime data corruption in production.

### 4. Direct Dependency Security Advisories: The First Hour

- Decision: Within the first hour of a security advisory, determine whether the vulnerable code path is actually reachable given our specific architecture (authenticated access, single-node, private user base). If reachable and severe, apply an immediate code-level mitigation or pin a patched sub-dependency; it does NOT require immediately updating unaffected packages, rebuilding unimpacted containers, or alerting users.

- Reason: Most automated security alerts (pnpm audit, Dependabot) flag theoretical vulnerabilities in build-time tooling, unused optional dependencies, or attack vectors requiring untrusted public multi-tenancy. Panicking and running blind package upgrades under pressure frequently introduces immediate application breakages worse than the vulnerability itself.

- Cost: $0 (~10 minutes of technical triage).

- Trigger for Revisiting: A published CVE confirms an unauthenticated, zero-click remote exploit targeting default Caddy or Next.js core server runtimes.

### 5. Lockfile Commit Isolation

- Decision: Lockfile updates (pnpm-lock.yaml) must always be committed in their own isolated commit (e.g., chore(deps): update pnpm-lock.yaml), completely separated from feature code, schema updates, or refactors.

- Reason: Lockfiles contain thousands of auto-resolved dependency hashes and transitive dependency trees. Mixing lockfile updates into feature commits obscures the actual code diff, blinds human and model reviewers to accidental sub-dependency drift, and breaks git bisect when hunting downstream memory leaks or runtime regressions.

- Cost: $0.

- Trigger for Revisiting: Never. Decoupling dependency lockfiles from application logic is a baseline version-control invariant.

### 6. Framework Breakage Vulnerabilities and Early Discovery

- Decision: Caching semantics break first (specifically Route Segment Config options, fetch default cache states, and Server Action cache invalidations). Discover this before deployment by running a containerized production build locally and executing automated curl checks against / and /api/videos/[id]/token to verify Cache-Control headers and assert dynamic vs. static route execution.

- Reason: Routing and build outputs fail loudly at compile time (tsc or next build), preventing bad deployments automatically. Caching behavior, however, fails silently: Next.js updates regularly alter defaults around fetch caching, dynamic rendering tags, or ISR behaviors across major versions. A framework update can silently convert a dynamic route into a statically cached page or begin caching authenticated user state without throwing any build-time errors.

- Cost: Low ($0, ~10 lines of curl assertions).

- Trigger for Revisiting: Next.js establishes permanent, standardized caching behavior backed by cross-framework specifications.

### 7. Durability: The Longest Survivor vs. The First to Fall

- Decision: The piece running unchanged in three years will be PostgreSQL on Alpine (postgres:16-alpine); the piece I would bet against surviving unchanged is Next.js.

- Reason: Relational SQL engines, POSIX filesystem calls, and Caddy reverse proxies are mature, stabilized technologies—a PostgreSQL 16 database holding standard relational rows will operate reliably for half a decade without intervention. Conversely, the modern React and Next.js frontend ecosystem experiences rapid architectural churn (Pages $\to$ App Router $\to$ Server Actions $\to$ Partial Prerendering $\to$ Cache Directives). Freezing Next.js for three years cuts the application off from Node.js runtime updates, browser compatibility patches, and active security maintenance.

- Cost: $0.

- Trigger for Revisiting: Next.js enters an LTS lifecycle with multi-year API stability guarantees, or PostgreSQL introduces an engine-breaking architectural overhaul.

### Key Terms

- Reachable Vulnerability: A security defect present in a project's dependency tree that can actually be executed or triggered by an attacker given the application's specific code paths, network surface, and configuration.

- Transitive Dependency: A library or package required by an application's direct dependency, rather than one explicitly declared in package.json.

- Git Bisect: A Git debugging utility that uses binary search across commit history to rapidly identify the specific commit that introduced a bug or regression.

- Silent Cache Regression: A bug where changes in framework default caching rules cause dynamic, user-specific data to be cached publicly, or fresh data to appear perpetually stale, without throwing an explicit runtime error.

- Major Version ($N$): The first number in semantic versioning ($N.y.z$), indicating backwards-incompatible API modifications, breaking structural changes, or deprecation removals.

> 第 17 轮 Gemini 回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer17`），以下为正文忠实转录。

# Answer17

**1. Next Task vs. Deferred Tasks**

- **Decision:** The single next task is **closing public registration and creating the administrator seed account**. Explicitly defer **TOTP two-factor authentication** and **application-layer rate limiting**.
- **Reason:** Evaluated strictly by cost of failure:
  - Leaving registration open on a publicly accessible IP means any automated scanner can create an account, upload arbitrary content, fill the VPS disk to 100%, and crash PostgreSQL. Cost of failure: total service destruction and potential legal exposure.
  - Deferring TOTP carries low risk for 2–3 trusted users with high-entropy passwords behind closed registration.
  - Deferring application rate limiting carries low risk because an unindexed site with closed registration has no public-facing write surface for bots to abuse.
- **Cost:** Low (~30 minutes).
- **Trigger condition:** Prior to pointing public DNS or opening port 443 on the VPS.

**2. Closing Registration**

- **Decision:** Replace the registration Route Handler body in `src/app/api/auth/register/route.ts` with an immediate `return new Response(null, { status: 404 })`.
- **Reason:** Returning 404 completely removes the public endpoint footprint without requiring schema changes, route reconfiguration, or frontend rewrites.
- **Pre-requisite:** An administrator account must be created first via a database seed script (`prisma/seed.ts`) executed directly against the local or remote database:

```bash
docker compose exec app npx prisma db seed
```

- If registration is closed before an admin account is inserted, no user exists to authenticate, locking you out of your own platform.
- **Cost:** Low ($0, 3 lines of code).
- **Trigger condition:** Execution of the initial database seed on production.

**3. TOTP Implementation Sequencing**

- **Decision:** Implement the four TOTP components in this strict sequential order:
  1. Secret generation & storage schema (`totp_secret`, `totp_enabled` flags on users table).
  2. Verification logic (RFC 6238 time-step token validator helper).
  3. Enrollment UI (displaying QR code / base32 string, requiring one valid code submission before flipping `totp_enabled = true`).
  4. Recovery codes (generating, displaying, and storing 8 single-use hashed backup codes).
- **Reason:** Shipping verification logic before enrollment prevents users from generating secrets they cannot validate. Storing the secret without requiring a confirmation code leads to permanent lockouts if the user scans improperly.
- **Safe to Ship Alone:** **Step 1 (Secret generation backend utility and schema flags)** can be deployed independently. Because it remains dormant and unreferenced by the login flow, it introduces zero breaking changes to existing authentication.
- **Cost:** Medium (~4–6 hours of engineering).
- **Trigger condition:** Resuming development after production deployment.

**4. First-Deploy Runbook**

- **Decision:** Execute the first deployment strictly according to this ordered checklist:
  1. *Host Preparation:* Provision VPS, configure ufw (ports 22, 80, 443 only), install fail2ban, enable TCP BBR.
  2. *Filesystem:* Create `/var/data/cindow/media` and run `chown -R 1000:1000 /var/data/cindow/media`.
  3. *Environment:* Populate production `.env` (DATABASE_URL, SESSION_SECRET, MEDIA_SIGNING_KEY_PRIMARY).
  4. *Base Infrastructure:* Run `docker compose up -d postgres`.
  5. *Database Baseline:* Run `docker compose run --rm app npx prisma migrate deploy`.
  6. *Admin Seeding:* Run `docker compose run --rm app npx prisma db seed`.
  7. *Full Stack Boot:* Run `docker compose up -d`.
  8. *Point of No Return:* **Update public DNS A/AAAA records to point your domain to the VPS IP.** Once updated, public traffic routes to the server and Caddy attempts automated Let's Encrypt TLS issuance.
- **Check Revealing a Bad Deploy (Before Point of No Return):** From your local machine, test the server over HTTP using a forged Host header before touching DNS:

```bash
curl -Iv -H "Host: yourdomain.com" http://<VPS_IP>/api/auth/me
```

- If it returns 307 Temporary Redirect (redirecting unauthenticated users to /login) or 401 Unauthorized via Caddy, the stack is sound. If it returns 502 Bad Gateway or connection refused, the Next.js container failed to boot or cannot reach Postgres.
- **Cost:** Low (~1 hour).
- **Trigger condition:** Initial go-live.

**5. Incident Runbook (First-Month Failures)**

**Failure 1: CPU Pegged at 100% / Video Transcoder Runaway**

- **First command to run:**

```bash
docker compose top worker
```

- *(Identifies whether ffmpeg is actively churning, looping, or deadlocked).*
- **First thing NOT to do:** **Do not restart or hard-reboot the VPS.** Hard-rebooting while Postgres is writing transactions risks database corruption. Instead, gracefully stop the worker container: `docker compose stop worker`.

**Failure 2: Disk Reaches 100% Capacity**

- **First command to run:**

```bash
df -h /var/data/cindow/media && du -sh /var/data/cindow/media/staging/*
```

- *(Identifies whether the leak is abandoned multipart upload chunks, full transcodes, or Docker logs).*
- **First thing NOT to do:** **Do not run** `rm -rf /var/data/cindow/media/*` **or delete PostgreSQL WAL files.** Deleting active media wipes user assets; deleting Postgres files permanently corrupts the database cluster. Delete only unreferenced temporary files: `rm -rf /var/data/cindow/media/staging/*`.

**Failure 3: Database Container Inaccessible / Connection Refused**

- **First command to run:**

```bash
docker compose logs --tail=100 postgres
```

- *(Reveals whether Postgres crashed due to Out of Memory, missing volume mounts, or disk write failures).*
- **First thing NOT to do:** **Do not run** `docker compose down -v`. The `-v` flag removes named Docker volumes and will permanently erase your production database. Run `docker compose restart postgres` instead.
- **Cost:** $0.
- **Trigger condition:** Automated monitoring alert or site becoming unresponsive.

**6. Backup Restore Drill**

- **Decision:** Execute a quarterly 20-minute restore drill on the VPS into an ephemeral directory and a throwaway database container.
- **Reason:** Backups that are not validated through restore routines inevitably fail during emergencies due to forgotten encryption passwords, missing dependencies, or malformed dumps.
- **Frequency:** Once every 3 months.
- **Smallest 20-Minute Drill Procedure:**
  1. Extract the latest PostgreSQL dump from Backblaze B2 into memory:

```bash
restic dump latest /backup/postgres.sql > /tmp/test_restore.sql
```

  2. Spin up a temporary, isolated Postgres container on port 5433:

```bash
docker run --name pg_test --rm -d -p 5433:5432 -e POSTGRES_PASSWORD=test postgres:16
```

  3. Apply the dump and run a verification count:

```bash
docker exec -i pg_test psql -U postgres -d postgres < /tmp/test_restore.sql
docker exec -i pg_test psql -U postgres -d postgres -c "SELECT count(*) FROM videos;"
docker stop pg_test && rm /tmp/test_restore.sql
```

  4. Restore a single video file to `/tmp/restore-test`:

```bash
restic restore latest --target /tmp/restore-test --include "/media/*/cover.jpg"
ls -la /tmp/restore-test && rm -rf /tmp/restore-test
```

- **Cost:** $0.
- **Trigger condition:** First weekend of every operational quarter.

**7. Repository Bootstrap and Onboarding**

- **Decision:** Maintain five core configuration and documentation files, each containing a single non-negotiable instruction line, ensuring any engineer or AI coding agent can bootstrap the project without human intervention.
- **Reason:** Ambient project knowledge disappears over time. Clear declarative markers eliminate guesswork and prevent agent hallucinations during multi-agent workflows.
- **Cost:** Low ($0, 15 minutes of documentation).
- **Trigger condition:** Handover or onboarding new coding agents.

**The Five Files and Their Mandatory Lines**

1. `README.md`: Run `'cp .env.example .env && docker compose up -d postgres && pnpm install && npx prisma migrate dev && pnpm dev'` to launch local development.
2. `.env.example`: `DATABASE_URL="postgresql://postgres:postgres@localhost:5432/cindow?connection_limit=5"` # Do not change connection_limit without updating pool config.
3. `prisma/seed.ts`: // Idempotent database seeder: inserts default categories and an initial admin account (admin@cindow.local) if missing.
4. `docs/adr/README.md`: Agents must read ADR-001 through ADR-005 before modifying authentication, media serving, transcoding, or schema files.
5. `scripts/audit-pr.sh`: #!/usr/bin/env bash # Pre-push audit gate: blocks PRs that modify protected single-owner files or introduce non-nullable schema columns.

**8. Module Boundaries and AI Agent Violations**

- **Decision:** Code belongs to an existing module if it mutates that module's root database entity or directly serves its views; it forms a new module only when it introduces an independent domain aggregate with its own lifecycle and tables.
- **Reason:** Monoliths decay when domains bleed into one another. Grouping by aggregate root keeps code cohesive while preventing tight coupling across unrelated features.
- **Cost:** $0.
- **Trigger condition:** Adding a new feature, table, or API endpoint.

**The Two Boundaries AI Agents Violate First**

1. **Direct Cross-Module Database Queries (Prisma Bleed):**
   - *The Violation:* An agent working on the comments module directly calls `prisma.video.update(...)` or queries `prisma.user` across table boundaries instead of calling an exported service function from `src/modules/videos`.
   - *The Fix:* Enforce that modules only query their own root tables directly; cross-domain data must be fetched through exported domain queries.
2. **Leaking HTTP Transport State into Domain Logic:**
   - *The Violation:* An agent imports `cookies()`, `NextRequest`, or `headers()` deep inside a business logic or transcoding helper file instead of extracting the user ID or session at the Route Handler / Server Action entry point and passing it down as a pure parameter.
   - *The Fix:* Domain logic files (`src/modules/*/service.ts`) must remain pure TypeScript with zero imports from `next/server` or `next/headers`.

**9. Weekly Review Metrics**

- **Decision:** Review three operational metrics once per week via a single terminal command.
- **Reason:** For a small, private community, complex application performance monitoring dashboards add unnecessary maintenance overhead. Tracking these three core numbers catches 99% of impending failures before users notice them.
- **Cost:** $0.
- **Trigger condition:** Scheduled weekly check (e.g., every Sunday evening).

**Metric Review Dashboard Command**

```bash
ssh vps "df -h /var/data/cindow/media | tail -1; docker compose exec -T postgres psql -U postgres -d cindow -c 'SELECT count(*) FROM videos WHERE status = \"FAILED\" SELECT count(*) FROM sessions;'"
```

**Metrics and Action Triggers**

1. **Disk Capacity Utilization (`df -h` on `/media`):**
   - *Action Trigger:* ≥ 75%.
   - *Action:* Clear stale chunks from staging, compress or prune old test videos, or provision an attached block storage volume.
2. **Transcoding Failure Count (`videos` table where `status = 'FAILED'`):**
   - *Action Trigger:* > 0 new failures in the past week.
   - *Action:* Inspect worker error logs to diagnose unsupported container formats, malformed audio streams, or memory ceiling hits.
3. **Active Session Count (`sessions` table row count):**
   - *Action Trigger:* > 10 active sessions.
   - *Action:* With only 2–3 active users, more than 10 sessions indicates stale session accumulation or leaked tokens. Run a session table purge to prune expired records.

**10. One-Hour Handover Protocol**

- **Decision:** Execute project handovers using exactly five discrete assets, beginning with a single grounding operational directive.
- **Reason:** During an emergency transition, a new maintainer cannot digest hundreds of pages of documentation. Focusing on core system levers ensures continuity and prevents accidental data loss.
- **Cost:** Low ($0, 15-minute briefing).
- **Trigger condition:** Transferring platform stewardship to another developer.

**The Five Handover Artifacts**

1. **The Production `.env` File & Server Access Credentials:** Root SSH keys, domain DNS manager credentials, and database passwords.
2. **Backblaze B2 Master Credentials & Restic Password:** Stored in an encrypted vault, enabling independent disaster recovery without access to the running VPS.
3. **The `docker-compose.yml` File:** The exact declarative definition of running services, mount paths, port allocations, and network topology.
4. **The `docs/adr/` Directory:** The five architectural decision records documenting non-negotiable platform rules (sessions, HMAC signing, decoupled worker, append-only backups, public exposure limits).
5. **The Maintenance Shell Scripts (`scripts/`):** The post-restore reconciliation script (`reconcile-media.ts`) and the local PR validation gate (`audit-pr.sh`).

**The First Sentence to Say**

*"This site is an invite-only monolith serving 3 users: never run database migrations on production without testing them locally first, and never place delete-capable backup keys on the VPS itself."*

**Key Terms**

- **Idempotent Seeder:** A database initialization script designed so that running it multiple times produces the exact same system state as running it once, without creating duplicate users or throwing unique constraint violations.
- **ACME (Automated Certificate Management Environment):** The automated communications protocol used by Caddy and certificate authorities (like Let's Encrypt) to issue, verify, and renew TLS/SSL certificates automatically.
- **Aggregate Root:** A domain-driven design pattern where a cluster of related data entities (e.g., a Video and its TranscodeSources) is treated as a single unit for data changes, accessed only through the root entity.
- **Disaster Recovery Drill:** The practice of simulating catastrophic system failure by restoring production data into an isolated testing environment to verify that backup snapshots, encryption keys, and recovery scripts function as expected.

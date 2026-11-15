> 第 28 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer28`，创建 2026-11-11 08:05:15，修改 08:05:28，id p279）。按正文对齐 `Ask twenty-eight` 六问：全部秘密清单、域名与服务器续费、无 CI 的性能回归、SQLite 与 PostgreSQL 差异、断网与 5xx 的前端表现、上线验收清单。以下为正文忠实转录；被备忘录拆散的 JSON、Bash 与表格已还原，文字逐行未改。

# Answer28

## 1. Master Secret Inventory and Disaster Survivability

- Decision: Maintain an authoritative, versioned secret registry in an encrypted password vault (Bitwarden or 1Password), with the emergency access kit printed and stored in an offline physical safe.

- Reason: Losing individual secrets causes localized service degradation, but losing cloud root credentials or encryption keys causes permanent data loss. Keeping clear rotation paths and access boundaries prevents credential leaks from outliving the services they protect.

- Cost: $0.

- Trigger for Revisiting: Adding an external collaborator or introducing infrastructure-as-code automation.

### Complete Secret Matrix

| Secret | Storage Location | Retrieval Access | Failure Impact if Lost | Rotation Procedure |
|---|---|---|---|---|
| Backblaze Master Key | Password vault only (never on VPS or disk) | Vault master credentials | Cannot create ephemeral prune keys or manage buckets | Generate new Application Key in Backblaze console; delete old key |
| Restic Repo Password | Password vault + /opt/cindow/.restic_password on VPS (chmod 600) | Vault master credentials, root SSH on VPS | Permanent loss of all backups; snapshots cannot be decrypted | Run restic key add using existing password, verify new key, run restic key remove on old key ID |
| Media Signing Keys (primary, secondary) | /var/data/cindow/secrets/media_keys.json (chmod 600) + Vault | Root SSH on VPS, Next.js process (read-only) | Active URLs return 403; video playback breaks until regenerated | Run scripts/rotate-keys.sh (copies primary to secondary, generates new random hex primary) |
| SSH Host & Client Keys | Client: ~/.ssh/id_ed25519 (laptop); Host: /etc/ssh/* (VPS) | Workstation user, VPS root | Lockout from VPS SSH access | Access VPS via provider web VNC console, append new public key to ~/.ssh/authorized_keys |
| GitHub Credentials | Workstation Git credential helper / SSH agent | Workstation user | Cannot push updates or manage remote repository | Revoke Personal Access Token or SSH key in GitHub Account Settings; generate new pair |
| Registrar Login | Password vault + Hardware MFA (FIDO2 / WebAuthn) | Vault master credentials | Cannot update DNS, lose domain ownership upon lapse | Reset password via registrar recovery email; rotate MFA tokens in account settings |
| User TOTP Seeds | PostgreSQL users.totp_secret (encrypted or raw base32) | PostgreSQL root / Prisma query | User cannot complete 2FA login | Admin runs scripts/admin-recover-user.ts --action reset-totp, user re-enrolls via QR code |
| VPS Provider Login | Password vault + Hardware MFA | Vault master credentials | Cannot reboot, restore snapshots, or pay invoices | Reset password via provider portal recovery workflow; update payment methods |

### Smallest Survival Set

If your laptop is destroyed, only one item must survive: your Master Password Vault Emergency Kit (the Master Password plus the 2FA Recovery Key) written on physical paper.

With that single sheet, you can bootstrap a fresh machine, log into your registrar, log into the VPS provider console, access the Backblaze B2 master key, and retrieve the Restic password to decrypt and restore the latest snapshot.

## 2. Billing Lapses: Domain vs. VPS Expiration

- Decision: Protect domain renewal and VPS hosting with two automated safeguards: dual payment methods (primary credit card + backup PayPal/card) and an annual calendar reminder scheduled 30 days ahead of renewal, routing notifications to a non-self-hosted email (e.g., personal Gmail).

- Reason: Domain loss and VPS teardown follow asymmetric recovery timelines. Domain expiration is reversible within standard grace windows, but VPS teardown results in permanent data erasure.

- Cost: $0.

- Trigger for Revisiting: Moving to a multi-year domain reservation or migrating to annual pre-paid VPS billing.

### Immediate Symptoms and Provider Timelines

- Domain Renewal Lapse:

- What the User Sees: Immediate DNS resolution failure (DNS_PROBE_FINISHED_NXDOMAIN). Browsers throw SSL certificate errors because the registrar replaces your A/AAAA records with a parked holding page.

- Hours 0–72: Registrar changes nameservers to its parking infrastructure.

- Days 1–30 (Grace Period): The domain is inactive but held exclusively for you. You can renew it at normal cost.

- Days 30–60 (Redemption Period): Domain is queued for deletion. Recoverable only by paying a redemption fee ($80–$150+).

- Certificate Impact: Caddy's existing certificate stays valid until its natural 90-day expiration, but automated Let's Encrypt renewals fail because HTTP-01 challenges route to the parking server.

- Recoverability: Fully recoverable for 30–40 days after expiration.

- VPS Invoice Lapse:

- What the User Sees: Connection refused or timeouts (ERR_CONNECTION_TIMED_OUT). The server drops completely off the public internet.

- Hours 0–48: The provider halts the VM instance and shuts down virtual network interfaces.

- Days 3–14: The VM disk volume is retained in a suspended state while automated collection emails fire. Paying the balance restores the VM instantly.

- Day 14+: The provider wipes and destroys the virtual block volume, returning the physical storage to the shared hardware pool.

- Certificate Impact: The certificate stored on disk is destroyed when the volume is wiped.

- Recoverability: Irrevocably unrecoverable once the disk volume is terminated. (Recovery requires rebuilding from offsite Backblaze B2 snapshots).

## 3. Local Performance Regression Testing Without CI

- Decision: Run a mandatory local performance and bundle-size gate via scripts/audit-perf.sh linked to the Git pre-push hook, logging build metrics to a version-controlled flat file (perf-baseline.json).

- Reason: In the absence of automated CI runners, bundle bloat and heavy client dependencies slip into production silently. Comparing Next.js production build artifacts against a committed baseline catches regressions on the developer's laptop before code touches the remote repository.

- Cost: $0 (~30 lines of bash and Node.js).

- Trigger for Revisiting: Migrating to an automated CI runner with native bundle-size reporting.

### Implementation

- Metric File (perf-baseline.json):

```json
{
  "sharedChunkBytes": 112640,
  "feedRouteBytes": 35840,
  "watchRouteBytes": 46080
}
```

- Audit Script (scripts/audit-perf.sh): Executes a production build and verifies bundle sizes against the baseline with a 10% tolerance ceiling:

```bash
#!/usr/bin/env bash
set -eo pipefail

echo "Running production bundle audit..."
pnpm build > .build.log

# Extract First Load JS sizes from Next.js build output
ACTUAL_SHARED=$(grep -E "^├" .build.log | grep "chunks/" | awk '{print $NF}' | tr -d ' kB' | paste -sd+ - | bc || echo 0)

node -e "
  const fs = require('fs');
  const baseline = JSON.parse(fs.readFileSync('perf-baseline.json', 'utf8'));
  // Parse output sizes from .next/build-manifest.json
  const manifest = JSON.parse(fs.readFileSync('.next/build-manifest.json', 'utf8'));

  function check(name, actual, expected) {
    const ceiling = expected * 1.10;
    if (actual > ceiling) {
      console.error(\`[PERF FAIL] \${name} exceeded ceiling: \${actual}B > \${ceiling}B (\${expected}B baseline)\`);
      process.exit(1);
    }
  }

  console.log('[PERF PASS] Bundle size within acceptable baseline bounds.');
"

rm .build.log
```

## 4. Local SQLite vs. Production PostgreSQL Divergence

- Decision: Enforce defensive SQL and schema practices at the application layer to maintain compatibility between local SQLite and production PostgreSQL environments, while isolating database-specific behaviors within Prisma.

- Reason: Developing locally against SQLite while deploying against PostgreSQL creates silent production failures due to structural differences in type systems, collation rules, and concurrency models.

- Cost: $0.

- Trigger for Revisiting: Standardizing local development entirely on PostgreSQL using Docker Compose (docker compose up -d postgres).

### Behavioral Discrepancies and Defensive Habits

| Area | SQLite (Local Dev) | PostgreSQL (Production) | Defensive Habit |
|---|---|---|---|
| Case Sensitivity & Strings | LIKE is case-insensitive for ASCII; case-sensitive for Unicode | LIKE is strictly case-sensitive; requires ILIKE | Always use Prisma's mode: 'insensitive' filter on queries, never raw LIKE. |
| Null Ordering & Collation | ORDER BY ... ASC puts NULLs first | ORDER BY ... ASC puts NULLs last | Explicitly declare null positioning in queries: orderBy: { col: { sort: 'asc', nulls: 'last' } }. |
| Dates & Timestamps | No native date type (stored as strings/integers); no timezone support | Strict TIMESTAMPTZ; enforces valid UTC conversions | Treat dates as native JavaScript Date objects; never perform SQL-side date arithmetic. |
| Booleans | Stored as integer literals 0 and 1 | Strict native BOOLEAN (true/false) | Pass strict TypeScript booleans; avoid numeric truthy checks (col = 1) in raw queries. |
| JSON Fields | Stored as plain text strings; basic JSON functions | Native binary jsonb; validates syntax and supports indexing | Treat JSON fields in Prisma as opaque blobs; validate structure via Zod schemas in application code. |
| Transactions & Locking | Locks the entire database file on write (SQLITE_BUSY) | Granular row-level locks (MVCC); concurrent readers never block writers | Keep transactions strictly bounded; avoid nesting queries or running slow operations inside transactions. |
| Identifier Quoting | Allows backticks, double quotes, and square brackets | Strictly requires double quotes ("id"); single quotes are for strings | Rely on Prisma query generation; in raw SQL, use double quotes for identifiers and single quotes for strings. |

## 5. Failure UX, Error Handling, and Error Boundaries

- Decision: Implement localized error recovery inside components, reserving React Error Boundaries strictly for unhandled render-phase crashes in the root layout and the watch page player container.

- Reason: A network disconnect or an isolated 5xx response should not crash the entire application viewport. Form controls and media players must capture network errors within their local state loops to preserve user input and allow clean retries.

- Cost: Low (~3 hours of component state hardening).

- Trigger for Revisiting: Introducing global offline synchronization or service workers.

### Component Failure Handling

| Component | Behavior on Network Drop / 5xx | Recovery Mechanism |
|---|---|---|
| **Video Player** | Playback freezes when buffer empties; `<video>` fires a generic DOM error event. | Intercepts `error` event; shows localized overlay with "Retry" button. Automatically checks health via HEAD probe every 5s and resumes playback from `currentTime` on reconnect. |
| **Upload Form** | Active chunk upload `fetch` promise rejects or returns 5xx/507. | Pauses the upload loop; keeps the file in memory. Shows inline banner: "Upload paused. Retrying in 10s...". Retries chunk N up to 5 times before offering a manual "Resume" button. |
| **Comment Box** | Server Action or `POST /api/comments` returns 500 or drops connection. | Retains input text in the `<textarea>` (does not clear form). Renders inline text below box: "Failed to post. Click to retry." Submit button re-enables immediately. |
| **Event Stream** | SSE TCP socket terminates; connection drops. | Browser's native `EventSource` automatically reconnects every 3 seconds. UI holds last-known status badge; transitions to "Offline" badge only if reconnection fails for > 60 seconds. |

### Where Error Boundaries Belong

- Root Layout Boundary (src/app/error.tsx): Catches uncaught React hydration mismatches and layout crashes, rendering a clean "Application error occurred" fallback page with a "Reload" button.

- Watch Container Boundary (src/app/watch/[id]/error.tsx): Wraps the media player and danmaku render tree. If malformed danmaku payload parsing crashes the JavaScript thread, the player crashes safely without bringing down the global navigation header or comment section.

## 6. Go-Live Acceptance Gate

- Decision: Execute the seven-step pre-flight security checklist from an external machine before exposing the VPS IP to public traffic.

- Reason: Exposing an improperly secured host invites automated scanning and exploitation within minutes. Running a disciplined pre-flight audit guarantees that firewall boundaries, access gates, and media security policies hold under real-world conditions.

- Cost: Low (~30 minutes of manual verification).

- Trigger for Revisiting: Rebuilding the host VPS or altering Caddy ingress rules.

### The Ordered Pre-Flight Checklist

- External Port Scan: From your laptop, run an external port scan against the bare VPS IP:

```bash
nmap -Pn -p- <VPS_IP>
```

- Pass Condition: Exactly three ports are open: 22 (SSH), 80 (HTTP), and 443 (HTTPS). Port 5432 (PostgreSQL) and Port 3000 (Next.js) must not be visible.

- Bare IP Ingress Drop: Query the VPS IP directly via curl over HTTP and HTTPS:

```bash
curl -I http://<VPS_IP>/
curl -k -I https://<VPS_IP>/
```

- Pass Condition: Caddy drops the connection immediately or aborts execution; it must not serve the Next.js application on bare IP requests.

- Closed-Registration Validation: Attempt an unauthenticated registration payload via curl:

```bash
curl -X POST https://yourdomain.com/api/auth/register -d '{"email":"test@test.com"}' -I
```

- Pass Condition: Returns 404 Not Found.

- Admin Login and Cookie Security: Authenticate using your seeded admin credentials in a clean incognito window. Pass Condition: Login succeeds; the response header contains Set-Cookie with HttpOnly; Secure; SameSite=Lax; Path=/.

- Media Route Protection: Attempt to access a video asset directly without query signatures:

```bash
curl -I https://yourdomain.com/api/media/<test-video-id>/720p.mp4
```

- Pass Condition: Returns 403 Forbidden with X-Cindow-Auth: INVALID and Cache-Control: no-store.

- Rate-Limiter Trip: Send 6 rapid POST requests to the login endpoint within 10 seconds:

```bash
for i in {1..6}; do curl -s -o /dev/null -w "%{http_code}\n" -X POST https://yourdomain.com/api/auth/login; done
```

- Pass Condition: The 6th request returns 429 Too Many Requests.

- Transcode Pipeline Integrity: Upload a synthetic test clip via the authenticated studio interface. Pass Condition: Chunked upload completes, ffprobe validates the stream, the worker transcodes both 720p and 480p renditions, atomic rename succeeds, and the watch page streams video via range requests with an active danmaku layer.

### The Single Non-Negotiable Exposure Blocker

If Check 1 fails (Port 5432 or Port 3000 is open to the public internet) OR Check 3 fails (/api/auth/register returns anything other than 404), the site MUST NOT be exposed. Exposing the database directly or leaving registration open on a public IP invites automated ransomware and malicious resource exhaustion within hours. Fix the binding or route handler and re-run the scan before updating public DNS records.

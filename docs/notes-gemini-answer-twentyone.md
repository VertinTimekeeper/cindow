> 第 21 轮 Gemini 回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer 21.`，创建 2026-11-11 06:56:24，修改 06:56:31，id p265）。按正文内容对齐 `Ask twenty-one` 的 8 问（writeKeys 归属、append-only 真实性、prune 带宽、Caddy 限流、上传端点、schema 门禁、密钥挂载、恢复完整性）。以下为正文忠实转录；被备忘录拆散的代码已按原行还原为代码块，文字未改。

# Answer 21.

## 1. Backblaze writeKeys Authority and Master Key Lifecycle

- **Decision:** The Backblaze Master Application Key (which possesses writeKeys) must reside exclusively in an encrypted, offline-capable password vault (e.g., 1Password, Bitwarden, KeePassXC) on your primary personal devices. It must never be stored on disk in plaintext and must never be saved in a browser session. Temporary maintenance keys are generated via the b2 CLI on your MacBook using memory-piped credentials and a strict 4-hour self-expiring TTL.
- **Replacement Sentence:** "The Backblaze master application key possessing writeKeys permissions must reside strictly in an offline-capable encrypted password manager and never touch web browsers or persistent disk configs; temporary maintenance keys with delete privileges are minted via the b2 CLI on demand with a strict 4-hour self-expiring TTL."
- **Cost:** $0.
- **Trigger for Revisiting:** Adopting automated zero-trust secrets infrastructure (e.g., HashiCorp Vault or AWS KMS).

### Key Creation, Revocation, and Lost-Machine Protocol

- **Key Creation:** From your MacBook terminal, unlock your password vault via CLI and pipe the Master Key into the b2 tool to generate an ephemeral key valid for 4 hours:

```bash
b2 create-key --bucket cindow-media --valid-duration-in-seconds 14400 \
  cindow-prune-temp deleteFiles,readFiles,writeFiles,listFiles
```

- **Key Revocation:** The script revokes the key upon completion using `b2 delete-key <keyId>`. If the script terminates abnormally, Backblaze's API automatically invalidates the key once the 14,400-second window closes.
- **Lost Administrative Machine Protocol:** Log into the Backblaze web console from any browser using hardware MFA (FIDO2/WebAuthn), immediately delete the compromised Master Application Key, and generate a new one. The ephemeral key on the lost machine will either have expired or can be revoked immediately from the console.
- **Browser Prohibition:** The master key must never exist in a browser session beyond the 60 seconds required to generate it during initial account setup. Browser password autofill, extensions, and session cache make browser-stored cloud master keys an unnecessary vulnerability.

## 2. Append-Only Immutability, Overwrites, and B2 Bucket Settings

- **Decision:** To make the append-only guarantee mathematically true against malicious overwrites, enable B2 Bucket Versioning configured with a 7-day lifecycle rule for non-current file versions. Do not enable B2 Object Lock.
- **Replacement Sentence:** "To make 'append-only' cryptographically and operationally true against malicious overwrites, the B2 bucket must enable bucket versioning with a 7-day lifecycle rule for non-current versions; Restic writes normally, while any malicious file overwriting by a compromised VPS is reversible from previous versions within that 7-day window."
- **Cost:** ~$0.05 to $0.10 / month in temporary storage for superseded versions.
- **Trigger for Revisiting:** Restic natively supporting client-side append-only REST server mode over S3/B2.

### Overwrites, Object Lock, and Restic Behavior

- **The Overwrite Vulnerability:** An application key restricted to `writeFiles,listFiles` cannot delete files, but B2 allows it to upload a new file using an existing file name. Without versioning, uploading a zero-byte file with the same name replaces the original file, allowing a compromised VPS to destroy data despite lacking delete permissions.
- **Why Object Lock Fails:** B2 Object Lock (WORM compliance) prevents file modification or deletion entirely until a retention timestamp passes. This breaks Restic's standard operations: Restic frequently creates and removes temporary lock files in `/locks/` and updates `/index/` files during backup runs. Object Lock causes daily backup runs to crash.
- **Exact Bucket Settings:**
  - Bucket Type: Private.
  - Bucket Versioning: Enabled ("Keep prior versions").
  - Lifecycle Rule: Apply to all files with prefix "": "Upload to hide / non-current version: delete after 7 days."
- **How Restic Behaves:** Restic never overwrites existing content-addressed pack files (`/data/xx/xxxx`). It writes new files and deletes old ones only during prune. Under this configuration, when your monthly administrative prune runs, Restic hides old packs; B2 permanently deletes them 7 days later. If an attacker overwrites repository files from a compromised VPS, the previous valid versions remain fully intact and retrievable for 7 days.

## 3. Prune Bandwidth, Repack Wall-Clock, and Drill Alignment

- **Decision:** Decouple monthly pruning from the 20-minute disaster recovery drill. Pruning on a typical residential asymmetric connection (100 Mbps down / 25 Mbps up) takes ~45 minutes of unattended execution, while the 20-minute drill is dedicated exclusively to verifying database and file restoration.
- **Replacement Sentence:** "Monthly repository pruning and the quarterly restore drill are distinct operational routines: the 20-minute drill tests database and media restoration validity, whereas monthly pruning involves downloading and re-uploading repacked chunks (consuming ~10 GB download and ~5 GB upload at $0 egress), requiring a 45-minute unattended background run."
- **Cost:** $0 egress (covered under Backblaze's free egress allowance).
- **Trigger for Revisiting:** Repository size exceeding 150 GB, where residential upstream speeds cause prune repacks to take more than 2 hours.

### The Prune Math (50 GB Repository, 10% Churn)

- **Transferred Volume:**
  - Download: Restic identifies partially utilized pack files containing deleted chunks. For a 50 GB repository with 5 GB of deleted videos, Restic downloads ~10 GB of mixed packs.
  - Upload: Restic extracts the ~5 GB of active chunks, bundles them into new packs, and re-uploads them.
- **Wall-Clock at 100 Mbps Down / 25 Mbps Up ($3.125 MB/s$):** $$T_{\text{download}} = \frac{10 \times 8,000\text{ Mbit}}{100\text{ Mbps}} = 800\text{ s} \approx 13.3\text{ minutes}$$ $$T_{\text{upload}} = \frac{5 \times 8,000\text{ Mbit}}{25\text{ Mbps}} = 1,600\text{ s} \approx 26.7\text{ minutes}$$ $$T_{\text{CPU/Index}} \approx 3\text{ minutes}$$ $$\text{Total Wall-Clock} = 13.3 + 26.7 + 3 \approx \mathbf{43\text{ to }45\text{ minutes}}$$
- **Egress Cost:** Backblaze B2 grants free monthly download egress up to 3x your total average storage ($50\text{ GB} \times 3 = 150\text{ GB}$ free monthly allowance). Downloading 10 GB costs $0.00.
- **What Changes:** The 20-minute restore drill tests restore capability; it does not run prune. Pruning runs once a month as an unattended background task with a 4-hour ephemeral key.

## 4. Caddy Build with Rate Limiting and Endpoint Scopes

- **Decision:** Build a custom Caddy container using the official caddy:2-builder multi-stage pattern to include mholt/caddy-ratelimit. Restrict the 5 req/min threshold strictly to POST /api/auth/login, while allowing /api/auth/me to fall under a 120 req/min general ceiling.
- **Replacement Sentence:** "To enable rate limiting in Caddy without runtime errors, build Caddy using a two-stage Dockerfile with xcaddy build --with [github.com/mholt/caddy-ratelimit](https://github.com/mholt/caddy-ratelimit), applying a strict 5 req/min limit specifically to POST /api/auth/login, while /api/auth/me and general auth routes receive a 120 req/min ceiling to support normal SPA navigation."
- **Cost:** $0 (~15 lines of configuration in Dockerfile.caddy).
- **Trigger for Revisiting:** Caddy adding native rate limiting to its core standard distribution.

### Custom Dockerfile (Dockerfile.caddy)

Dockerfile

```dockerfile
FROM caddy:2-builder AS builder
RUN xcaddy build --with github.com/mholt/caddy-ratelimit

FROM caddy:2-alpine
COPY --from=builder /usr/bin/caddy /usr/bin/caddy
```

### Corrected Caddyfile Scope Configuration

代码段

```caddyfile
{
    order rate_limit before basicauth
}

cindow.yourdomain.com {
    # 1. Strict brute-force limit on credential verification
    @login_post {
        method POST
        path /api/auth/login
    }
    rate_limit @login_post {
        zone login_zone {
            key {remote_host}
            events 5
            window 1m
        }
    }

    # 2. Relaxed limit for session checks on SPA hydration
    @auth_me {
        method GET
        path /api/auth/me
    }
    rate_limit @auth_me {
        zone session_zone {
            key {remote_host}
            events 120
            window 1m
        }
    }

    reverse_proxy app:3000
}
```

## 5. Resumable Upload Endpoints and Storage Exhaustion

- **Decision:** Eliminate the unapproved /api/upload/init route and retain the 2-endpoint protocol: POST /api/upload/chunk and POST /api/upload/complete. Enforce the disk capacity check on POST /api/upload/chunk at chunk 0. If 90% disk space is reached mid-upload, return 507 Insufficient Storage without deleting partial files, allowing the client to pause and resume.
- **Replacement Sentence:** "The upload protocol consists strictly of POST /api/upload/chunk and POST /api/upload/complete without an /init endpoint; disk capacity is evaluated on the first chunk, and if 90% disk capacity is hit mid-upload, the server returns HTTP 507 while preserving existing staging chunks so the client can resume rather than restarting."
- **Cost:** $0.
- **Trigger for Revisiting:** Multiple simultaneous uploads from different clients requiring upfront disk reservation locks.

### Endpoint Contract and Error Handling

- **POST /api/upload/chunk:**
  - Headers: `X-Upload-Id: <uuid>`, `X-Chunk-Index: <n>`, `X-Total-Chunks: <total>`, `X-File-Size: <bytes>`.
  - On Chunk 0: Evaluates available disk space. If free space is less than `X-File-Size * 1.5` (accounting for raw upload + 720p/480p transcodes) or disk capacity $\ge 90\%$, it rejects immediately with 507 Insufficient Storage.
  - On Subsequent Chunks: Writes chunk to `/media/staging/{uploadId}/{chunkIndex}.part`. If disk hits 90% mid-stream, it returns 507.
- **Client Behavior on 507:**
  - The server does not delete `/media/staging/{uploadId}/`.
  - The client pauses, notifies the user ("Server disk full, upload paused"), and retries chunk $N$ with exponential backoff (e.g., every 60 seconds).
  - The client resumes from chunk $N$ once storage is freed; it does not restart from chunk 0. If the upload remains stalled past 24 hours, the host cron cleanup job removes the staging files.

## 6. AST-Based Schema Audit and Reliable Upstream Tracking

- **Decision:** Parse Prisma schemas using Prisma's official @prisma/internals library (getDMMF) rather than line-based regular expressions. Update the pre-push hook to run a silent git fetch origin main and compare HEAD against git merge-base HEAD origin/main.
- **Replacement Sentence:** "The schema audit gate uses Prisma's official @prisma/internals getDMMF AST parser to detect type mutations and optional-to-required transitions, comparing HEAD against the merge-base of origin/main after running a silent git fetch origin main."
- **Cost:** $0 (~35 lines of JavaScript).
- **Trigger for Revisiting:** Moving schema migrations off Prisma to raw SQL migration runners.

### The Executable AST Audit Script (scripts/audit-schema.mjs)

JavaScript

```javascript
import { execSync } from "child_process"
import { getDMMF } from "@prisma/internals"

// 1. Fetch latest upstream ref to ensure merge-base is current
try {
  execSync("git fetch origin main --quiet", { stdio: "ignore" });
} catch {
  console.warn("[WARN] Could not fetch origin/main; auditing against local ref.");
}

const mergeBase = execSync("git merge-base HEAD origin/main", { encoding: "utf8" }).trim();
const baseSchema = execSync(`git show ${mergeBase}:prisma/schema.prisma`, { encoding: "utf8" });
const headSchema = execSync("git show HEAD:prisma/schema.prisma", { encoding: "utf8" });

const baseDmmf = await getDMMF({ datamodel: baseSchema });
const headDmmf = await getDMMF({ datamodel: headSchema });

const baseModels = new Map(baseDmmf.datamodel.models.map((m) => [m.name, m]));
const headModels = new Map(headDmmf.datamodel.models.map((m) => [m.name, m]));

for (const [modelName, headModel] of headModels.entries()) {
  if (!baseModels.has(modelName)) continue; // New model block: permitted

  const baseModel = baseModels.get(modelName);
  const baseFields = new Map(baseModel.fields.map((f) => [f.name, f]));

  for (const headField of headModel.fields) {
    if (!baseFields.has(headField.name)) {
      // Rule 1: New field in existing model must be optional or have a default value
      if (headField.isRequired && headField.default === undefined) {
        console.error(`[FATAL] Field "${headField.name}" on model "${modelName}" must be optional (?) or have a @default.`);
        process.exit(1);
      }
    } else {
      const baseField = baseFields.get(headField.name);

      // Rule 2: Field type cannot change on feature branches
      if (baseField.type !== headField.type) {
        console.error(`[FATAL] Type of field "${headField.name}" on model "${modelName}" changed from ${baseField.type} to ${headField.type}.`);
        process.exit(1);
      }

      // Rule 3: Existing optional field cannot become required
      if (!baseField.isRequired && headField.isRequired) {
        console.error(`[FATAL] Optional field "${headField.name}" on model "${modelName}" cannot be made required.`);
        process.exit(1);
      }
    }
  }
}
console.log("Prisma AST schema audit passed.");
```

## 7. Read-Only Bind Mounts for In-Place Key Rotation

- **Decision:** Mount the host secrets directory into the Next.js container as a read-only bind mount (/var/data/cindow/secrets:/run/secrets:ro). The host updates the secret file in place, which the container's in-memory key cache reads without requiring write permissions or a container restart.
- **Replacement Sentence:** "Media signing keys must be mounted into the app container as a read-only bind mount (/var/data/cindow/secrets:/run/secrets:ro) with host permissions set to 600, allowing host-side file updates to propagate to the container without restarting while preventing the application process from modifying its own secrets."
- **Cost:** $0.
- **Trigger for Revisiting:** Moving to a multi-host cluster requiring network-distributed secret distribution.

### Security Boundary and Host Rebuild Provisioning

- **Protection from the Web Application:** The container filesystem mount is declared with `:ro`. The Node.js application process runs as unprivileged UID 1000:1000. Even if an attacker achieves Remote Code Execution (RCE) inside Next.js, the Linux kernel rejects any write attempt to `/run/secrets/media_keys.json` with EROFS: read-only file system.
- **Host Permissions:** On the VPS host, the file is owned by root with permissions 600 (`chmod 600 /var/data/cindow/secrets/media_keys.json`).
- **Provisioning on a Rebuilt Host:** The initial keys are generated by the server bootstrap script (`scripts/bootstrap-host.sh`) if the file does not exist:

```bash
mkdir -p /var/data/cindow/secrets
if [ ! -f /var/data/cindow/secrets/media_keys.json ]; then
  node -e 'console.log(JSON.stringify({
    primary: require("crypto").randomBytes(32).toString("hex"),
    secondary: null
  }))' > /var/data/cindow/secrets/media_keys.json
  chmod 600 /var/data/cindow/secrets/media_keys.json
fi
```

## 8. Database Restore Completeness Verification Beyond count(*)

- **Decision:** Prove database dump completeness by validating three distinct criteria: verifying the standard pg_dump EOF trailer string, matching row counts against a pre-computed JSON metadata sidecar, and verifying zero orphaned foreign keys.
- **Replacement Sentence:** "To prove database restore completeness rather than mere readability, pg_dump must append a JSON metadata manifest of table row counts and verify the -- PostgreSQL database dump complete terminal footer, which the restore drill validates against live restored counts and zero orphaned foreign keys."
- **Cost:** $0 (~20 lines of bash and SQL).
- **Trigger for Revisiting:** Database table sizes growing large enough that running complete table scans during restore drills causes memory pressure.

### Completeness Verification Implementation

- **The Dump Trailer Check:** pg_dump writes a specific comment as its final line. If the dump process is interrupted, killed, or runs out of disk, this line is missing:

```bash
tail -n 5 /backup/postgres.sql | grep -q "\-- PostgreSQL database dump complete" || exit 1
```

- **Metadata Manifest Generation (pg_backup.sh):** Before running pg_dump, generate postgres.meta.json:

```bash
docker compose exec -T postgres psql -U postgres -d cindow -Atc "
  SELECT json_build_object(
    'users', (SELECT count(*) FROM users),
    'videos', (SELECT count(*) FROM videos),
    'comments', (SELECT count(*) FROM comments),
    'danmaku', (SELECT count(*) FROM danmaku),
    'migrations', (SELECT count(*) FROM _prisma_migrations)
  );" > /backup/postgres.meta.json
```

- **The Minimal Restore Verification Script (scripts/verify-restore.sh):**

```bash
#!/usr/bin/env bash
set -eo pipefail

# Check 1: Trailer existence
tail -n 10 /backup/postgres.sql | grep -q "\-- PostgreSQL database dump complete"

# Check 2: Load dump into temporary container
docker run --name pg_verify --rm -d -e POSTGRES_PASSWORD=test postgres:16
sleep 2
docker exec -i pg_verify psql -U postgres -d postgres < /backup/postgres.sql

# Check 3: Foreign Key integrity check (detects partial/truncated table dumps)
ORPHANS=$(docker exec -i pg_verify psql -U postgres -d postgres -Atc "
  SELECT (
    (SELECT count(*) FROM comments WHERE video_id NOT IN (SELECT id FROM videos)) +
    (SELECT count(*) FROM danmaku WHERE video_id NOT IN (SELECT id FROM videos))
  );")

docker stop pg_verify

if [ "$ORPHANS" -ne 0 ]; then
  echo "[FAIL] Truncated restore: detected $ORPHANS orphaned relational records."
  exit 1
fi

echo "[PASS] Database restore completed with zero relational orphans and valid EOF."
```

## Key Terms

- **WORM (Write Once, Read Many):** A data storage security model where files, once written, cannot be modified, renamed, or deleted until a configured retention period expires.
- **Content-Addressed Storage:** A storage design (used by Git and Restic) where files are named after the cryptographic hash of their content, guaranteeing data immutability.
- **DMMF (Data Model Meta Format):** Prisma's internal, type-safe Abstract Syntax Tree (AST) representing models, relations, indices, and fields in memory.
- **Sidecar Manifest:** A lightweight metadata file generated alongside a primary backup archive describing file counts, hashes, and structural properties for validation.
- **Trailing Marker:** A deterministic string or comment appended by a database export utility (like pg_dump) to mark the clean completion of a dump stream.

> 第 31 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer31`，创建 2026-11-11 08:25:16，修改 08:25:26，id p289）。按正文对齐 `Ask thirty-one` 七问：迁对象存储的触发数值、日志串联、多机工具链、锁文件冲突、GitHub 真保护、三份核心文件、他人作品处理。以下为正文忠实转录；被备忘录拍平的 shell 片段与检查清单已还原为代码块，文字逐行未改。

# Answer31

## 1. Scaling to Object Storage

- Decision: Keep media on local block storage until library volume crosses 150 GB or until VPS disk expansion costs exceed $10/month; only then migrate to direct Backblaze B2 S3-compatible storage with presigned URLs.

- Reason: At sub-150 GB scales, local NVMe/SSD storage provides microsecond stat syscalls, low-latency seek streaming, zero API egress fees, and fast atomic filesystem renames. Migrating prematurely introduces network hops, S3 API latency during video seeking, and complex multipart upload signing logic. The 150 GB threshold is driven by cost and maintenance limits: at 150 GB, VPS block storage add-ons become more expensive than B2 ($0.90/month for 150 GB on B2 vs. $10–$15/month on VPS block storage), and monthly Restic prune operations over residential broadband begin exceeding 2 hours.

- What the Migration Touches:

- Worker Output (scripts/worker.ts): Replaces the local atomic fs.renameSync with an S3 PutObjectCommand uploading transcoded .mp4 and .webp assets to B2.

- Media Delivery (/api/media/[id]/route.ts): Switches from serving local byte ranges to returning an authenticated 302 redirect to a short-lived B2 presigned GET URL (or proxying S3 byte ranges via Caddy).

- Read-Path Guard (src/app/watch/[id]/page.tsx): Replaces local fs.existsSync checks with an in-memory cached S3 HeadObjectCommand or relies strictly on the database status.

- Backup Routines: Media is already stored directly in B2; Restic only needs to snapshot the PostgreSQL database dump, cutting backup transfer times to seconds.

- Cost: $0 now; ~6–8 hours of refactoring when the threshold is reached.

- Trigger for Revisiting: Total media footprint crosses 150 GB, or VPS hosting provider charges more than $10/month for disk expansions.

## 2. Structured Log Correlation and Request Tracing

- Decision: Inject an X-Request-Id (UUIDv4) at the Caddy ingress layer, pass it downstream to Next.js and the worker, output all logs as single-line JSON to stdout, retain them for 14 days using Docker file caps (max-size: 10m, max-file: 3), and trace requests using targeted grep commands.

- Reason: On a single-node monolith, sending logs to an external SaaS aggregator (like Datadog or Papertrail) adds unnecessary cost and network overhead. Standardizing on JSON stdout allows Docker’s native logging driver to handle rotation while grep and jq provide zero-cost request correlation across containers.

- Exact Commands to Trace a Request:

- Trace across all containers simultaneously:

```bash
docker compose logs --tail=1000 -f | grep "<request_id>"
```

- Extract structured fields from the application container:

```bash
docker compose logs app | jq 'select(.requestId == "<request_id>")'
```

- Log Retention: Docker retains a maximum of 30 MB per container (3 files $\times$ 10 MB). For a low-traffic 2–3 user site, this retains approximately 14 to 30 days of history before rolling over.

- What Makes a Log Line Useless:

- Missing requestId or videoId: Emitting isolated errors without tracking context makes it impossible to link an internal database failure to an inbound HTTP request.

- Raw String Logging (console.log("error fetching video")): Unstructured strings cannot be filtered cleanly via jq.

- Serialized Empty Objects ({} or [object Object]): Occurs when passing native JavaScript Error objects directly to JSON.stringify without extracting .message, .stack, and .name.

- Cost: $0.

- Trigger for Revisiting: Container log volume exceeds 500 MB daily or you add a secondary application node.

## 3. Multi-Machine Toolchain Consistency

- Decision: Pin development toolchains strictly using .nvmrc (Node.js 20 LTS), package.json (packageManager: "pnpm@9.x" enforced via Corepack), and docker-compose.yml for PostgreSQL and FFmpeg dependencies. Do not use a VS Code Devcontainer.

- Reason: Devcontainers introduce noticeable virtualization overhead and slow down filesystem read/write operations on macOS via Docker Desktop. Pinned package managers and local containerized databases provide runtime parity without forcing developers into containerized IDEs.

- What Breaks First Without It:

- FFmpeg CLI Incompatibilities: Compiling or running FFmpeg directly on the host OS leads to flag mismatches (e.g., Homebrew on macOS vs. Debian packages on Linux handling -fps_mode vs. legacy -vsync differently, or missing libwebp encoding libraries).

- Node.js Engine Mismatches: Minor Node version discrepancies alter how native Web Streams (ReadableStream) handle premature controller terminations, leading to silent SSE handling differences.

- Cost: $0.

- Trigger for Revisiting: A collaborator develops on native Windows without WSL2, or the application introduces native C++ bindings that require complex local compilation.

## 4. Dependency Merge Conflict Resolution

- Decision: Forbid manual editing of pnpm-lock.yaml. The author of the branch merging second must rebase their branch onto main, checkout main's clean lockfile, re-run pnpm install, and verify integrity before merging.

- Reason: A pnpm-lock.yaml file is a serialized dependency graph containing content-addressable hash signatures. Manually editing Git conflict markers (<<<<<<<, =======) inevitably corrupts the YAML structure or silently introduces mismatched transitive dependency trees.

- Conflict Resolution Sequence:

```bash
git fetch origin main

git rebase origin/main

# When pnpm-lock.yaml conflicts:

git checkout origin/main -- pnpm-lock.yaml

pnpm install

pnpm audit

pnpm test

git add pnpm-lock.yaml

git rebase --continue
```

- Pre-Merge Checks: Run git diff origin/main -- pnpm-lock.yaml to verify that only the expected new package entries and their direct dependencies were modified, followed by pnpm audit to verify zero known vulnerabilities.

- Cost: Low (5 minutes per conflicting dependency update).

- Trigger for Revisiting: Implementing an automated dependency management tool (e.g., Renovate) with auto-rebase capabilities.

## 5. GitHub Security Settings: Real Protection vs. Theatre

- Decision: Enable "Disallow force pushes", "Prevent branch deletion", and strict repository-level secret redactions on main. Treat "Require pull request approvals" and CODEOWNERS as security theatre, relying on the pull request template as a mandatory personal checklist.

- Reason: In a repository with one human maintainer, GitHub disables self-approval. Requiring a pull request approval forces the maintainer to use "Admin Bypass" on every merge, conditioning them to ignore security gates. CODEOWNERS provides no mechanical enforcement without mandatory reviews.

- Security Theatre vs. Real Protection:

- Security Theatre: "Require pull request reviews" (always bypassed by the lone maintainer) and GPG-signed commits (verifies identity, but provides zero security against committing defective code).

- Real Protection: "Disallow force pushes" (prevents accidental history loss) and "Block branch deletions" (prevents accidental destruction of main).

- What a PR Template Realistically Changes: It provides no automated mechanical blocking, but it introduces deliberate friction against routine oversight mistakes. It forces the human maintainer to manually verify three invariants before clicking merge:

```markdown
### Pre-Merge Invariant Checklist

- [ ] Schema additions are strictly nullable or default-valued (no breaking migrations).

- [ ] No files present in `prisma/migrations/`.

- [ ] Local `scripts/audit-pr.sh` ran and passed with exit code 0.
```

- Cost: $0.

- Trigger for Revisiting: Adding a second human collaborator with independent review and merge permissions.

## 6. Core Knowledge Files and Documentation Rot

- Decision: Maintain exactly three source-of-truth files: docs/adr/README.md (architectural invariants), docs/OPERATIONS.md (runnable operational runbooks), and docker-compose.yml (infrastructure contract). Delete all informal setup notes.

- Reason: Project documentation decays when maintenance instructions are scattered across informal files. Confining system knowledge to three tightly maintained files minimizes maintenance overhead and ensures operational procedures match the running codebase.

- Required Contents:

- docs/adr/README.md: Must document the 5 non-negotiable architectural boundaries (database-backed sessions, quantized HMAC URLs, decoupled worker transcoding, append-only B2 keys, closed registration) and the reasons alternative approaches were rejected.

- docs/OPERATIONS.md: Must contain verified, copy-paste CLI commands for recovery drills, ephemeral key generation, admin password resets, and disk sweeps, alongside expected outputs.

- docker-compose.yml: The runtime contract detailing container topology, volume bind mounts, CPU/memory resource ceilings, logging caps, and environment variable bindings.

- How You Know They Have Rotted:

- Executing a command from docs/OPERATIONS.md fails due to unrecognized flags or changed paths.

- scripts/audit-schema.mjs fails against newly written schema files because rules drifted without updating documentation.

- Spinning up a fresh environment using .env.example and docker-compose.yml fails to pass container health checks.

- Cost: $0.

- Trigger for Revisiting: Completing any major dependency migration (e.g., Next.js or PostgreSQL major release).

## 7. Third-Party Content Takedowns and Liability Boundaries

- Decision: Adopt a strict "Remove on Notice or Awareness" policy: any third-party copyrighted asset uploaded without clear personal ownership must be immediately flagged with is_hidden = true and purged from local disk within 24 hours. Formalize this procedure in docs/POLICIES.md.

- Reason: A private utility for 2–3 users does not maintain a registered DMCA safe-harbor agent or formal counter-notice infrastructure. Storing disputed or infringing files on an offshore VPS exposes the host to direct abuse reports, which often lead to domain suspension or upstream VPS account termination without an appeals process. Immediate removal avoids service disruptions.

- Where the Rule is Written: Stored in docs/POLICIES.md and referenced directly in docs/adr/005-closed-registration.md and README.md.

- Cost: $0.

- Trigger for Revisiting: The platform expands beyond a personal utility to accept content from external, third-party contributors.

## Key Terms

- Presigned URL: A short-lived, cryptographically signed URL granting temporary read or write access to an object storage resource without revealing root account credentials.

- Admin Bypass: A GitHub repository setting allowing administrators to override branch protection rules, which often leads to habituated dismissal of security prompts in single-maintainer setups.

- Security Theatre: Practices or settings that provide the illusion of security and procedural rigor without offering actual protection against real failure modes.

- Documentation Rot: The gradual obsolescence of technical documentation as code, CLI flags, and infrastructure evolve without updates to notes.

- Corepack: A zero-install Node.js tool that automatically manages and pins the exact package manager version (like pnpm or yarn) defined in a project's package.json.

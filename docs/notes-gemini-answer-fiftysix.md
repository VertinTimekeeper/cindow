> 第 56 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer56`，创建 2026-11-11 09:27:08，修改 09:27:21，id p344）。以下忠实转录，仅把被备忘录拍平的 SQL / TypeScript 片段还原为代码块，并把末节被拍平的四条隐私声明还原为列表，文字逐行未改。

# Answer56

### 1. Request Field Logging and Deliberate Exclusions

- Decision: Log only five structured fields per request: ISO-8601 timestamp, HTTP method, URL pathname (excluding query strings), HTTP response status code, and upstream latency in milliseconds. Deliberately exclude all query parameters, Cookie request headers, Set-Cookie response headers, Authorization headers, request payload bodies, and raw client IP addresses.

- Reason: Sensitive credentials and security parameters travel in headers, bodies, and query strings. The media delivery route relies on HMAC signatures in the query string (?expires=...&sig=...), logins send plain-text passwords in the JSON body, and active requests pass session tokens via cookies. Writing any of these to disk creates an unencrypted credential store in plaintext log files. Logging solely the sanitized path and timing metrics provides complete visibility into performance anomalies and HTTP errors without exposing user credentials.

- Cost: $0 (configured via standard Caddy log directives and Next.js middleware).

- Trigger for Revisiting: Debugging an upstream integration or reverse-proxy bug that requires temporary, scoped trace-level header logging.

### 2. Persistent IP Storage and Viewer Attribution

- Decision: Never store client IP addresses in persistent database tables or application logs. Anonymize IP addresses in transient Caddy logs by truncating the last octet for IPv4 (e.g., 192.168.1.0/24) and zeroing out the last 80 bits for IPv6 before writing to disk.

- Cost to Answer "Who Watched This" Without an IP: $0 (zero loss of attribution).

- Reason: Because Cindow is a closed instance behind mandatory authentication, every legitimate read and write is bound to an authenticated session. The WatchHistory table records user_id, video_id, progress_seconds, and updated_at. Knowing that "User Bob watched Video X to minute 14" comes directly from cryptographic session validation, which is far more accurate than an IP address that changes whenever a user switches between home Wi-Fi and mobile data. Storing raw IP addresses creates unnecessary privacy liability with zero added diagnostic value.

- Cost: $0.

- Trigger for Revisiting: Facing automated brute-force credential stuffing attacks that require persistent IP reputation scoring and automated IP-based firewall blacklisting.

### 3. Log Retention Windows and Automated Purging

- Decision: Enforce a strict three-tier retention and automated deletion lifecycle:

- Caddy Access Logs: Retained for 7 days, capped at a maximum of three 10 MB files (roll_size 10mb, roll_keep 3). Deleted automatically by Caddy's built-in log rotation.

- Application stdout (Docker): Retained for 7 days, capped at three 10 MB files per container via /etc/docker/daemon.json (max-size: "10m", max-file: "3"). Deleted automatically by the Docker daemon engine.

- Relational Audit Log (AuditLog table): Retained for 365 days. Purged on the first day of each month via a scheduled database maintenance cron:

```sql
DELETE FROM "AuditLog" WHERE timestamp < NOW() - INTERVAL '365 days';
```

- Reason: On a 1 GB VPS with 25–40 GB of NVMe storage, unconstrained logs are the leading cause of silent disk exhaustion. Hard retention boundaries prevent log files from threatening server uptime while providing adequate forensic history to investigate any incident from the past week.

- Cost: $0.

- Trigger for Revisiting: VPS disk capacity alerts indicate log volumes require tightening the retention window to 3 days.

### 4. Audit Log Boundaries: Accountability vs. Surveillance

- Decision: Restrict the AuditLog table strictly to administrative actions and structural state modifications. Prohibit logging passive user consumption, content discovery, or navigation history.

- The Boundary Inventory:

- Allowed (System Accountability): ACCOUNT_CREATED, ACCOUNT_DELETED, PASSWORD_RESET, MODERATION_TAKEDOWN, ROLE_PROMOTION, UPLOAD_STRIKE_ISSUED, and MEDIA_PURGED. Every record records the actor's user_id, target entity_id, action type, timestamp, and high-level reason.

- Strictly Forbidden (Surveillance): Videos clicked, search queries entered, player seeks, hover events, failed form interactions, and browsing timelines.

- Where the Line Sits: The audit log tracks who modified system state, destroyed data, or exercised authority over another account. It never tracks how an individual browsed, watched, or spent their time.

- Cost: $0 (~500 bytes per administrative action in PostgreSQL).

- Trigger for Revisiting: A user explicitly requests an export or view of their private security events (e.g., historical login timestamps).

### 5. Redaction Mechanics for Sensitive Request Fields

- Decision: Strip sensitive values at the gateway and serialization boundaries before strings reach log buffers:

- Signed URLs: Configure Caddy's log block to record {path} rather than {uri}. In application-level logging, pass request URLs through a parser that strips all query parameters on /api/media/* routes:

```typescript
const sanitizedUrl = url.pathname; // Discards ?expires=...&sig=...
```

- Session Tokens: Exclude the Cookie and Set-Cookie headers from the Caddy access log format entirely. In Next.js middleware, scrub cookie values before dumping diagnostic objects:

```typescript
const sanitizedCookies = req.headers.get("cookie")?.replace(/(cindow_session=)[^;]+/g, "$1[REDACTED]");
```

- Password Fields: Wrap route logging in a recursive object sanitizer. Any JSON key matching /password|totp|secret|token/i has its value overwritten with "[REDACTED]" before passing into JSON.stringify() or console.error().

- Reason: Redaction must be programmatic and structural. Relying on developers to remember to omit passwords during routine debugging inevitably leads to secrets leaking into logs.

- Cost: Low ($0, ~15 lines of utility logic in src/lib/logger.ts).

- Trigger for Revisiting: Adding third-party OAuth callbacks or external webhooks where sensitive keys arrive under non-standard payload names.

### 6. Incident Response for Suspected Server Exfiltration

- Decision: If a credible indicator suggests the host filesystem or database was cloned, execute a five-step containment runbook immediately, followed by transparent, out-of-band disclosure to both users.

- The Containment Sequence:

- Rotate Platform Secrets (Immediate): Generate a new SESSION_SECRET and MEDIA_SIGNING_SECRET in .env.production and restart the stack. This immediately invalidates every active browser session and revokes all issued media links.

- Wipe Active Sessions: Execute TRUNCATE "Session" in PostgreSQL.

- Rotate Database & Infrastructure Credentials: Change the PostgreSQL master password, update the host SSH port, wipe ~/.ssh/authorized_keys, and issue fresh SSH keys from your local workstation.

- Assess Scope of Exposure: Inspect /var/log/auth.log, Caddy access archives, and Backblaze B2 access logs to determine whether the database dump was copied, the raw video files were accessed, or the underlying host OS was compromised. If root compromise is confirmed, rebuild the VPS from scratch from clean Git source and verified offsite backup data.

- What the Two Users Are Told (Direct Signal/Telegram message within 12 hours): "Our VPS server was potentially compromised or copied on [Date]. All existing sessions were wiped, and server signing keys have been regenerated. Your stored passwords were salted and hashed using Argon2id, but as a precaution, please log in with your credentials and set a new password."

- Reason: Trying to hide a breach from a two-person user base ruins trust. Fast key rotation neutralizes stolen session tokens and media URLs instantly, while Argon2id hashing protects resting passwords from rapid offline cracking.

- Cost: $0 (~1–2 hours of operational remediation).

- Trigger for Revisiting: Discovery of root-level kernel rootkits requiring total hardware or cloud provider abandonment.

### 7. The Minimal Privacy Statement

- Decision: Maintain a plain-text, 4-point privacy commitment published directly in the site footer via an accessible modal at /privacy.

- The Complete Text:

> ### Cindow Privacy Invariant
>
> 1. **What We Store:** Your username, email, salted and hashed password, videos you upload, comments/danmaku you post, and your personal watch history.
>
> 2. **What We Never Store:** Your raw password, unmasked IP addresses, third-party tracking identifiers, or off-site browsing behavior.
>
> 3. **Who Sees It:** Content you post is visible only to authenticated members of this instance. Administrators have access to operational logs for system health. We never share, sell, or federate your data.
>
> 4. **Your Data Rights:** You can export your uploaded media and comment history at any time. Deleting your account permanently erases your credentials and private watch history.

- Reason: A two-user private platform does not need a 10-page commercial legal waiver filled with corporate disclaimers. A concise, plain-English summary establishes a clear mutual contract between maintainer and user regarding data custody and boundaries.

- Cost: $0.

- Trigger for Revisiting: Opening user registration to the public or onboarding users located in jurisdictions with statutory privacy declaration requirements (e.g., GDPR).

### Key Terms

- IP Anonymization: The technique of stripping or zeroing out the trailing bits of an IP address before saving it to disk, preventing the address from identifying a specific household or device.

- Argon2id: A modern, memory-hard cryptographic password-hashing function designed to withstand brute-force attacks powered by GPUs and specialized ASIC hardware.

- Log Rotation: An automated process that archives, compresses, and eventually deletes older log files once they hit a specific size or age limit, preventing disk exhaustion.

- Sanitization Boundary: A designated structural layer in software where untrusted or sensitive data is stripped, escaped, or masked before being passed to down-stream systems like databases or logs.

- Forensic Scope: The process of inspecting system logs and access timestamps to determine exactly which files, databases, or processes an unauthorized party accessed during a security breach.

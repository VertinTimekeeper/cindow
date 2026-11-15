> 第 44 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer44`，创建 2026-11-11 09:02:44，修改 09:02:54，id p319）。按正文对齐 `Ask forty-four` 七问：改密吊销、TOTP 全失、会话寿命与清理、会话列表、cookie 与挑战超时、被盗 cookie、删账号留存。以下为正文忠实转录，SQL 片段保持原样，文字逐行未改。

# Answer44

## 1. Password Changes and Session Revocation

- Decision: Changing a user's password immediately invalidates all active sessions except the current one by executing DELETE FROM "Session" WHERE user_id = :userId AND id != :currentSessionId within the same database transaction that updates the password hash.

- Reason: Leaving sessions alive after a credential change defeats the purpose of updating a compromised password. Because Cindow uses database-backed sessions validated on incoming requests, a single SQL query instantly cuts off unauthorized access on every other browser, phone, or stale tab without requiring manual device-by-device logouts or complex JWT revocation blocklists.

- Cost: $0 (a single query inside the existing password update mutation).

- Trigger for Revisiting: Moving to stateless authentication tokens (such as signed JWTs) that require cryptographic revocation counters (token_version) rather than table row deletions.

## 2. Total TOTP Lockout Recovery Path

- Decision: Resolve complete MFA lockout via an administrative host CLI script (scripts/admin-recover-user.ts --user <username> --reset-totp) run directly on the VPS over SSH. Authorization between the two users requires direct, out-of-band verbal or verified Signal communication. If the server administrator is the one locked out, recovery is executed through the VPS provider's emergency web VNC console using root credentials.

- Reason: For a private two-person platform without an outbound mail relay or third-party identity provider, building complex multi-party escrow, biometric verification, or automated recovery flows is unnecessary overhead. The root of trust is physical control and host access. In-person or out-of-band verification between roommates stops social engineering, while direct database manipulation resets totp_secret and generates fresh recovery codes in seconds.

- Cost: $0 (~30 lines of TypeScript in scripts/admin-recover-user.ts).

- Trigger for Revisiting: The platform is opened to remote users who cannot be verified through trusted out-of-band channels.

## 3. Session Lifecycles and Expired Row Cleanup

- Decision: Assign every session a 30-day baseline lifetime (expires_at = NOW() + INTERVAL '30 days'). Extend the session by another 30 days only if it is actively used and more than 24 hours have passed since its last extension (last_active_at < NOW() - INTERVAL '1 day'). Terminate sessions early on explicit logout, password change, or account deletion. Purge dead sessions via an hourly database cron job running DELETE FROM "Session" WHERE expires_at < NOW().

- Reason: A 30-day sliding window prevents annoying periodic logouts on personal phones and laptops. Throttling the session refresh to once every 24 hours prevents high-frequency database writes on every page navigation. Running an hourly cron sweep prevents the Session table from accumulating dead rows over the course of a year.

- Cost: $0 (one indexed query in the existing hourly maintenance script).

- Trigger for Revisiting: Adding high-frequency audit compliance rules that require hard session expirations (e.g., mandatory re-authentication every 8 hours regardless of activity).

## 4. User-Facing Session Lists

- Decision: Do not build a user-facing session list.

- Reason: On a site with only two users, each person has at most two or three personal devices (a phone, a laptop, and maybe a desktop). If an account is suspected of being compromised, the user simply updates their password, which instantly terminates every other active session across all devices. Building a dedicated UI to display User-Agent strings, approximate IP geolocations, and individual revocation buttons creates ongoing frontend maintenance for a problem already solved by a password reset.

- Cost: $0 (saves ~150 lines of React components and device-parsing logic).

- Trigger for Revisiting: The platform grows to five or more users, or members regularly log into shared public computers.

## 5. Cookie Architecture and Incomplete Login Challenges

- Decision: Ship a single persistent session cookie (cindow_session) with a 30-day Max-Age, hardcoded with HttpOnly; Secure; SameSite=Lax; Path=/. Do not provide a "Remember Me" checkbox. Handle the two-factor authentication challenge using an ephemeral, encrypted cookie (cindow_mfa_challenge) with a strict 5-minute lifetime. When that five minutes runs out, the browser drops the challenge cookie, the server rejects subsequent TOTP attempts with HTTP 401 (CHALLENGE_EXPIRED), and the UI redirects back to the primary username/password screen.

- Reason: A "Remember Me" toggle is unnecessary on trusted personal devices—sessions should default to lasting 30 days. Separating the primary credential validation from the TOTP challenge using an isolated, short-lived cookie ensures an abandoned login attempt cannot be completed later, preventing partially authenticated states from lingering in the database.

- Cost: $0.

- Trigger for Revisiting: Users routinely access the service from shared library or office computers where non-persistent session cookies (Expires=Session) are necessary.

## 6. Session Hijacking Detection and Revocation

- Decision: Bind each session to the client's initial User-Agent hash and primary Autonomous System Number (ASN) at login. Immediately terminate the session and clear the cookie if a request arrives with a mismatched User-Agent or an impossible ASN jump within an active session window.

- The Smallest Signal: An abrupt change in the User-Agent string on an active session (e.g., an active token issued to Safari on macOS suddenly submitting requests as Chrome on Windows).

- Reason: Binding sessions strictly to individual IP addresses causes constant logouts on mobile phones as devices switch between Wi-Fi and mobile networks. A browser's User-Agent string, however, remains static throughout an active browsing session on a physical device. A sudden change in the User-Agent using the exact same session token is a reliable indicator of cookie exfiltration.

- Cost: Low ($0, ~15 lines of middleware validation in src/middleware.ts).

- Trigger for Revisiting: Operating system or browser auto-updates regularly alter User-Agent strings mid-session, causing false-positive logouts.

## 7. Account Deletion Lifecycle and Surviving Footprint

- Decision: Execute account deletion inside a single atomic database transaction: hard-delete all Session rows, wipe totp_secret, revoke all media token minting, and erase personal watch_history, favorites, and notifications. Reassign all authored videos, comments, and danmaku to the permanent system tombstone account ([Deleted User], ID usr_deleted).

- What the Other Person Still Sees:

- Previously uploaded videos remain playable in feeds and search, with the author displayed as [Deleted User].

- Danmaku comments stay anchored to their timeline timestamps, credited to [Deleted User].

- Existing comments remain in their respective threads to preserve conversational context, labeled as [Deleted User].

- The departed user's username, profile, and private viewing history vanish completely.

- Reason: Hard-deleting media and comments orphans discussion threads, breaks danmaku timeline context, and creates broken references in the video feed. Reassigning public media to a tombstone user preserves community continuity while fully purging the user's private credentials, sessions, and viewing history.

- Cost: $0 (single Prisma transaction).

- Trigger for Revisiting: A departing member explicitly requests the complete physical removal of all raw video files they uploaded.

## Key Terms

- Database-Backed Session: An authentication pattern where an opaque token in the user's cookie maps directly to a record in the database, allowing immediate server-side revocation on demand.

- Sliding Window Expiration: A session management strategy that extends a session's expiration timestamp each time the user interacts with the application, keeping active users continuously logged in.

- Autonomous System Number (ASN): A globally unique identifier for a connected group of IP networks managed by a single network operator (like an ISP or mobile carrier), useful for coarse network location tracking without pinning strict individual IPs.

- Tombstone User: A dummy database record used to reassign and preserve orphaned foreign keys (like comments or videos) after an active user account is deleted.

- User-Agent Fingerprint: A hash derived from the client browser's reported identity string (including browser engine, version, and operating system) used to verify request consistency across a session.

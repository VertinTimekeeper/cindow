> 第 80 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer`，创建 2026-11-11 10:53:19，修改 10:53:22，id p392）。此稿对应 `Ask eighty`。以下忠实转录，文字逐行未改。

# Answer

1. Promised Availability and Measurement

- Decision: Promise 99.0% monthly availability ("two nines"), measured strictly by an external synthetic health check issuing an HTTP GET to /api/health once every 5 minutes from an independent free monitoring service.

- Reason: Promising 99.9% ("three nines") or higher on a single-node, 1-vCPU unmanaged VPS with no failover cluster is dishonest. A single host node reboot, security kernel patch, or Docker daemon restart easily takes 5 to 10 minutes. A 99.0% target permits up to ~7.2 hours of downtime per month, which is realistic for a single-maintainer, single-server setup while still guaranteeing the site is almost always there when someone wants it.

- Cost: $0 (utilizes free-tier ping monitors like UptimeRobot or an external cron script).

- Trigger for Revisiting: The platform is backed by redundant high-availability hardware or automated multi-region failover.

2. Qualified Downtime vs. Excluded Events

- Decision: Count an incident as downtime only when the primary endpoints (/, /watch/[id], or /api/health) return HTTP 5xx errors, drop TCP connections, or fail TLS negotiation for more than 5 consecutive minutes.

- What Deliberately Does Not Count:

- Scheduled, pre-announced maintenance windows.

- Background video transcoding queue delays (a video taking 30 minutes to transcode is a delayed job, not platform downtime).

- Client-side network drops, local cellular handoffs, or degraded local ISP routing.

- Browser-level background tab execution throttling.

- Reason: Availability metrics should reflect the health of the core application, not background queue pacing or a friend's unstable subway Wi-Fi connection. Excluding background processing and client-side blips keeps operational focus on actual server availability.

- Cost: $0.

- Trigger for Revisiting: The platform adds live streaming or real-time synchronous watch parties where processing latency directly destroys the user experience.

3. Declaring Maintenance Windows and Audience Notification

- Decision: Declare maintenance windows at least 24 hours in advance via a direct message in the shared group chat (Signal/group text) stating the window and duration (e.g., "Sunday 03:00–04:00 UTC, system updates, ~15 mins offline"), paired with an automated client-side warning banner shown 2 hours before the window begins. Both members are notified directly.

- Reason: For two people who talk regularly, formal status pages, email subscriptions, and ticket notifications are unnecessary overhead. A direct chat message reaches the only people who care, prevents someone from starting a large upload right before a reboot, and requires zero maintenance.

- Cost: $0.

- Trigger for Revisiting: User membership expands beyond a single direct chat group.

4. Error Budget Allocation and Exhaustion Protocols

- Decision: Spend the monthly error budget (~7.2 hours) strictly on host OS upgrades, PostgreSQL upgrades, Docker container rebuilds, and routine network restarts. If an unexpected outage exhausts the budget in a given month, freeze all application dependency bumps, schema changes, and feature updates until the next calendar month; only critical security patches are permitted.

- Reason: Treating the error budget as a buffer for reckless deployments defeats its purpose. Allocating it to system maintenance keeps the server patched and secure. Freezing non-essential changes once the budget is depleted enforces operational discipline and prevents compounding stability issues.

- Cost: $0.

- Trigger for Revisiting: The VPS hosting provider transitions to zero-downtime live-migration virtualization where hypervisor updates require no VM reboot.

5. Acceptable Degradation Hierarchy

- Decision: If the platform suffers partial system failure, degrade functionality in this strict order (from most acceptable to lose to least acceptable to lose):

- No Upload (Most acceptable): Halt chunk ingestion and worker pipelines immediately; preserve all read traffic.

- No Login (Intermediate): Lock new session creation, but allow existing authenticated sessions to continue reading and streaming via cached cookies.

- No Playback (Least acceptable / Absolute highest priority): The ability to stream existing media must be defended above all else.

- Reason: The primary value of an archive is retrieval. If disk space is tight or FFmpeg crashes, pausing uploads causes minimal pain—users can always upload their files later. But if a user cannot stream an existing video, the application fails its core purpose. Sacrificing write paths to protect read paths keeps the platform useful during incidents.

- Cost: $0 (implemented via architectural decoupling: upload pipelines cannot block the video delivery path).

- Trigger for Revisiting: The site changes into a rapid-turnaround media drop box where ingestion speed is prioritized over historical playback.

6. Withdrawing the Promise and Setting New Expectations

- Decision: Withdraw the promise through an explicit, direct conversation in the group chat, replacing it with a clear "best-effort personal project" policy.

- What Is Said in Its Place:
"I can no longer commit to maintaining 99% uptime or responding quickly to outages. The site will remain online as-is, but if it goes down while I'm away, it may stay down for several days until I have time to fix it. All media remains safely backed up offsite, and you can export your data at any time via /settings/export."

- 

- Reason: Quietly letting reliability slide without saying anything creates frustration and damages personal relationships. Clearly stating that the project is shifting to best-effort eliminates maintainer guilt, resets expectations, and reassures members that their data is safe even if uptime guarantees are gone.

- Cost: $0.

- Trigger for Revisiting: The maintainer finds renewed bandwidth or transfers hosting administration to another member.

7. Verifying the Promise Over One Year

- Decision: A single plaintext summary exported from the external synthetic monitor showing 365 days of logged checks with cumulative unannounced downtime under 87.6 hours ($\ge 99.0\%$) and zero data-loss events.

- Reason: Elaborate service-level dashboards, MTBF (Mean Time Between Failures) charts, and incident post-mortem logs are unnecessary for two people. A simple, third-party log proving the health check responded consistently throughout the year provides clear, undeniable proof that the platform remained reliable.

- Cost: $0.

- Trigger for Revisiting: A third-party security or compliance audit requires cryptographically signed uptime verification.

Key Words and Phrases

- Two Nines (99.0%): An availability target that permits up to 7.2 hours of downtime per month (or 3.65 days per year), balancing stability with practical single-server maintenance.

- Synthetic Health Check: An automated, external request sent at regular intervals to a lightweight endpoint (/api/health) to confirm that the web server and database can handle traffic.

- Error Budget: The maximum allowable amount of downtime or failed requests permitted by an availability target (e.g., the 1% buffer in a 99% uptime goal), used to absorb maintenance and deployments.

- Graceful Degradation: An architectural pattern where a system deliberately shuts down secondary features (like uploads or comments) during high load or partial failure to keep core functions (like video playback) running.

- Best-Effort Service: An operational agreement where a system is maintained without hard uptime guarantees, response-time commitments, or on-call expectations.

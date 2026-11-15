> 第 77 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer77`，创建 2026-11-11 10:50:24，修改 10:50:32，id p389）。此稿对应 `Ask seventy-seven`。以下忠实转录，文字逐行未改；被备忘录拍平的 TypeScript 片段已还原为代码块。

# Answer77

1. First Diagnostic Metric and Data Origin

- Decision: Measure Time to First Byte (TTFB) before inspecting anything else, extracted directly from the upstream processing duration recorded in Caddy’s access log ({upstream_response_time}).

- Reason: TTFB immediately divides the performance problem in half. If Caddy reports an upstream duration of 450 ms, the bottleneck is inside the server (Node.js runtime, slow PostgreSQL query, or cold disk I/O). If Caddy reports 15 ms but the user complains of a 2-second hang, the server is innocent: the delay is caused by network transit latency, large uncompressed payload transfer, or client-side JavaScript execution blocking the browser main thread.

- Cost: $0 (built natively into Caddy’s structured log format).

- Trigger for Revisiting: Upstream server execution consistently clocks under 40 ms, shifting performance investigations entirely to client-side DOM rendering and bundle evaluation.

2. Identifying Slow Queries and Reading EXPLAIN Plans

- Decision: Identify slow queries via PostgreSQL’s log_min_duration_statement = 100ms directive. When running EXPLAIN (ANALYZE, BUFFERS) on the offender, read only two specific sections: the Scan Node Type on large tables, and the Actual Rows vs. Buffers line.

- What to Read in the Output:

- Scan Type: Look for Seq Scan (sequential table scan) instead of Index Scan or Bitmap Index Scan. On any table with more than a few hundred rows, a sequential scan indicates a missing or bypassed index.

- Buffer I/O: Check Buffers: shared read=N. If shared read is high relative to shared hit, PostgreSQL is actively reading pages from disk rather than memory cache (shared_buffers), indicating either unindexed filtering or memory pressure on the 1 GB host.

- Reason: A full query planner tree can run 50 lines of cost estimates, join heuristics, and memory bucket allocations. Over 90% of slow queries on small-to-mid architectures are caused simply by a missing index forcing a full sequential table scan, or an unconstrained sort pulling megabytes of data off disk.

- Cost: $0.

- Trigger for Revisiting: Queries involve complex recursive CTEs or analytical window functions where join strategies (Hash Join vs. Nested Loop) and memory spills (work_mem) become the primary bottlenecks.

3. Catching N+1 Queries Before Production

- Decision: Intercept queries locally in scripts/audit-pr.sh by attaching a query-counter listener to Prisma’s $on('query') event during automated route integration tests, failing the build if any single route triggers more than 4 database queries.

- The Minimal Guard

```typescript
let queryCount = 0;
prisma.$on("query", () => { queryCount++; });

await request(app).get("/watch/test-video-id");

if (queryCount > 4) {
  throw new Error(`[N+1 DETECTED] Route executed ${queryCount} queries (ceiling: 4)`);
}
```

- The Cheapest Place to Catch It: Locally on the developer's machine inside the pre-commit or pre-merge test gate.

- Reason: Modern ORMs and React Server Components make N+1 queries dangerously easy to write (e.g., fetching a list of 20 comments and executing a nested user.findUnique() query inside a .map() callback). A query counter catches loop-driven relational fetching before the code ever reaches the server.

- Cost: $0 (~15 lines of test middleware).

- Trigger for Revisiting: Adding complex administrative dashboard routes that legitimately require dynamic, multi-stage data aggregation across several relational tables.

4. Isolating Server Time from Network Latency

- Decision: Isolate server processing from network transit by comparing the Caddy upstream duration against the browser’s Resource Timing API measurements:

- $\text{Server Processing Time} = \text{Caddy } \texttt{upstream\_response\_time}$ (exact duration Node.js + PostgreSQL took to build the response).

- $\text{Network Round-Trip Latency (RTT)} = \text{Browser TTFB} - \text{Server Processing Time}$.

- $\text{Bandwidth Transfer Time} = \text{Browser Total Load Time} - \text{Browser TTFB}$.

- Reason: Guessing whether a delay is "the cloud provider's network" or "the backend code" wastes hours of debugging. If Server Processing is 20 ms and Browser TTFB is 220 ms, the 200 ms overhead is physical cross-border speed-of-light transit and TCP/TLS handshake latency, which no amount of database indexing can fix.

- Cost: $0 (utilizes standard HTTP headers and native browser performance APIs).

- Trigger for Revisiting: Introducing an intermediary CDN caching tier that terminates TLS edge-connections, requiring edge-to-origin tracing headers (Server-Timing).

5. The Optimization Threshold: When It Is Worth Doing

- Decision: Refuse all optimization unless a measurable metric crosses one of two hard thresholds: P95 Server TTFB > 300 ms on dynamic routes, or Time to First Frame (TTFF) > 2.5 s on video playback.

- Reason: Shaving 15 ms off an endpoint that already responds in 40 ms delivers zero human-perceptible benefit to an audience of 2–3 people, while burning developer time and introducing unnecessary caching complexity. 300 ms is the established cognitive threshold where an action stops feeling instantaneous to a human brain. Until that line is crossed, developer effort belongs on product stability and data integrity, not premature optimization.

- Cost: $0.

- Trigger for Revisiting: User volume expands to the point where cumulative server processing time saturates the single CPU core, creating queue backpressure even though individual requests remain fast.

6. Proving a Regression vs. Environmental Noise

- Decision: Prove a performance regression by running a 30-iteration automated benchmark using oha or k6 against a fixed, pre-seeded local SQLite/PostgreSQL test database fixture, comparing the new branch's median ($P_{50}$) and 95th percentile ($P_{95}$) against the main branch. A change is declared a true regression only if the drop in performance exceeds three standard deviations above the baseline variance ($\Delta > 3\sigma$).

- Reason: Single-request tests on a laptop or virtual server fluctuate constantly due to operating system scheduling, background disk writes, thermal throttling, and garbage collection pauses. A statistically grounded sample over 30 runs filters out system noise and proves the code itself is quantitatively slower.

- Cost: $0 (~2 minutes to execute the benchmark script).

- Trigger for Revisiting: Test suite execution time becomes a bottleneck for routine feature development.

7. The Least Trustworthy Measurement

- Decision: Composite Google Lighthouse / PageSpeed numerical scores (the 0–100 score).

- Reason: Composite web-vitals scores are synthetic, emulated approximations. They fluctuate significantly depending on current host machine CPU utilization, browser extension interference, and arbitrary heuristic weighting changes between audit releases. Worse, they frequently penalize intentional, secure design decisions (such as serving self-hosted assets without third-party CDNs or strict CSP headers) while completely failing to capture back-end database locks or high-latency network drops. Real, un-synthesized wall-clock durations (Server Timing, TTFB, and Transfer Size) are physical realities; a composite score is an arbitrary formula.

- Cost: $0.

- Trigger for Revisiting: Never. Concrete system wall-clock metrics always take precedence over composite scores.

Key Words and Phrases

- Time to First Byte (TTFB): The duration from the moment the browser sends an HTTP request to the moment it receives the very first byte of the response from the server.

- Sequential Scan (Seq Scan): A database operation where the engine reads every single row of a table from disk sequentially because no index was available to jump directly to the target rows.

- N+1 Query Problem: A database performance anti-pattern where an application executes one query to fetch parent records, followed by $N$ separate queries to fetch related child records inside a loop.

- Round-Trip Time (RTT): The time it takes for a data packet to travel from the client to the server and back again across the physical network.

- Noise Floor: The level of random, unavoidable background variance in a system (from CPU scheduling, thermal limits, or network jitter) that measurements must exceed to be considered meaningful.

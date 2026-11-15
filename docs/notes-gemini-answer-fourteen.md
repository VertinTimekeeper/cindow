> 第 14 轮 Gemini 回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer14`），以下为正文忠实转录。

# Answer14

**1. Prisma Diff Parser and AST Model Scoping**

- **Contradiction & Replacement:** Replaces the naive line-based regex rule from Round 11. That rule falsely flagged +model Foo { and +id String @id in newly created models.
- **Decision:** Evaluate schema changes using an AST or model-block state parser instead of raw diff lines. Allow unrestricted field definitions inside newly introduced models, while restricting additions to existing models to nullable types or fields with defaults.
- **Reason:** Unified diffs lose semantic hierarchy. A parser must track block context to differentiate between an initial column in a new table and a breaking column added to an existing production table.
- **Cost:** Low (~40 lines of Node.js script using Prisma's internals or a state-machine parser).
- **Trigger condition:** Execution of scripts/audit-pr.sh on any PR modifying prisma/schema.prisma.

```ts
// Pseudo-code for block-aware schema auditing
function auditSchemaDiff(oldSchemaText: string, newSchemaText: string): void {
  const oldModels = parseModelBlocks(oldSchemaText); // Map<ModelName, Set<FieldName>>
  const newModels = parseModelBlocks(newSchemaText);

  for (const [modelName, newFields] of newModels.entries()) {
    // Rule: Entirely new models are strictly allowed
    if (!oldModels.has(modelName)) continue;

    const oldFields = oldModels.get(modelName)!;
    for (const field of newFields.values()) {
      // Rule: Existing fields cannot be modified on feature branches
      if (oldFields.has(field.name)) continue;

      // Rule: New fields in existing models MUST be optional or have a default
      const isNullable = field.rawText.includes("?");
      const hasDefault = field.rawText.includes("@default");
      if (!isNullable && !hasDefault) {
        throw new Error(
          `Forbidden migration: Field "${field.name}" in existing model "${modelName}" must be nullable (?) or define a @default.`
        );
      }
    }
  }
}
```

**2. .github/CODEOWNERS Protection and Agent Modification**

- **Contradiction & Replacement:** Replaces the omission in Round 11 where .github/CODEOWNERS was missing from the protected file roster.
- **Decision:** Add .github/** explicitly to scripts/audit-pr.sh, and define .github/CODEOWNERS @maintainer within the file itself.
- **Reason:** GitHub's merge engine parses CODEOWNERS rules from the **base branch** (target), not the incoming PR branch. If an agent modifies .github/CODEOWNERS inside a PR, GitHub still requires your review based on the pre-existing CODEOWNERS rules on main.
- **Cost:** $0.
- **Trigger condition:** Initial repository configuration.

**3. Enforceability with One Maintainer and Self-Approval Limits**

- **Contradiction & Replacement:** Replaces the claim from Round 11 that GitHub Branch Protection with CODEOWNERS alone provides an ironclad automated barrier.
- **Decision:** Rely on a **local pre-push / merge gate script** (scripts/audit-pr.sh) run on your MacBook as the authoritative enforcement boundary, rather than GitHub branch protection alone.
- **Reason:** In a single-maintainer repository, GitHub branch protection requiring approvals blocks the lone maintainer from approving their own PRs unless they create a secondary bot account or use Admin Bypass. If you use Admin Bypass, GitHub provides zero automated protection against merging non-compliant agent code.
- **Cost:** $0.
- **Trigger condition:** Merging any agent PR into main.

**4. Quantization Parameters and Validity Floor**

- **Contradiction & Replacement:** Replaces the B = 3600 s, TTL = 14400 s parameter set from Round 11, which failed to guarantee a 4-hour floor.
- **Decision:** Set **B = 3600 s (1 hour)** and **TTL = 18000 s (5 hours)** using Math.floor.
- **Reason:** You are optimizing for **URL cache stability across scrubbing and page reloads while guaranteeing an absolute minimum session lifespan**. Under Math.floor, the worst-case remaining validity occurs at T = Bucket End − 1 ms, where validity equals TTL − B. Setting TTL = 18000 guarantees that 18000 − 3600 = **14400 seconds** (exactly 4 hours) is the mathematical minimum validity floor without boundary jumps.
- **Cost:** $0.
- **Trigger condition:** Implementing media signing logic.

**5. Bucket Size Selection and Shared Configuration**

- **Contradiction & Replacement:** Replaces the ad-hoc alternation between 1-hour and 2-hour buckets across earlier rounds.
- **Decision:** Fix the bucket size to B = 3600 s (1 hour) and export a single configuration object MEDIA_SIGNING_CONFIG from src/lib/constants/media.ts.
- **Reason:** The bucket size must be **at least as long as the platform's longest expected single playback session** to prevent in-flight signature rotations during normal playback, but short enough to restrict stale link reuse. One hour strikes the right balance between cache grouping efficiency and exposure limits.
- **Cost:** Low ($0, 10 lines of code).
- **Trigger condition:** Media URL generation and verification.

```ts
// src/lib/constants/media.ts
export const MEDIA_SIGNING_CONFIG = {
  BUCKET_SECONDS: 3600,   // 1 hour
  TTL_SECONDS: 18000,     // 5 hours (Guarantees >= 4 hours valid life)
} as const;
```

**6. Vary: Range Cache Fragmentation and Browser Behavior**

- **Contradiction & Replacement:** Replaces Round 12's header table, which reintroduced Vary: Range. The instruction from Round 10 to **omit** Vary: Range is authoritative.
- **Decision:** Do not include Vary: Range in 206 responses. Return only Accept-Ranges: bytes.
- **Reason:** In HTTP/1.1 (RFC 9110), range requests operate on the representation identified by the URL and strong ETag, not content negotiation. Adding Vary: Range instructs caches (including the browser's disk and memory cache) that a cached response is valid *only* if the incoming request has the exact same byte boundaries.
- **Browser Behavior:**
  - *With Vary: Range:* If the player requests bytes=0-1000000, and the user scrubs back requesting bytes=500000-1500000, the browser cache checks the Vary header. Because the range request differs, it treats the entry as a cache miss, discards previously buffered segments, and forces a full network round-trip. This results in heavy cache fragmentation and redundant bandwidth consumption.
  - *Without Vary: Range:* The browser cache indexes the representation by URL and ETag, allowing its media engine to assemble overlapping slices smoothly from local storage.
- **Cost:** $0.
- **Trigger condition:** Constructing HTTP 206 responses in /api/media/[id]/route.ts.

**7. Minimal Header Set for HTTP 403 Responses**

- **Contradiction & Replacement:** Replaces the redundant Cache-Control: private, no-store, no-cache, max-age=0 from Round 12.
- **Decision:** Return strictly Cache-Control: no-store.
- **Reason:** RFC 9111 specifies that no-store explicitly forbids any cache (browser or intermediate) from retaining the request or response. Stacking no-cache, private, and max-age=0 adds zero security value and introduces syntax bloat.
- **Can a 403 be cached?** **No.** An expiry 403 must never be stored. If a browser caches a 403 response, subsequent playback requests could serve the cached 403 even after the application retrieves a refreshed signed URL.
- **Cost:** $0.
- **Trigger condition:** Emitting 403 error responses from the media endpoint.

**8. Strong ETag Computation and If-Range Degradation**

- **Contradiction & Replacement:** Replaces the weak placeholder ETag: W/"<mtime-size>" from Round 12.
- **Decision:** Compute a **strong ETag** based on hex-encoded file size and modification time: `${size.toString(16)}-${mtimeMs.toString(16)}`.
- **Reason:** RFC 9110 §8.8.3 explicitly forbids returning 206 Partial Content if the validator sent in If-Range is weak (W/"..."). A weak validator only guarantees semantic equivalence, not byte-for-byte fidelity.
- **The If-Range Silent Downgrade:**
  - If your server emits a weak ETag (or if the file's modification time changes mid-session), the browser's subsequent resume request sends If-Range: W/"...".
  - Because the server cannot validate a weak ETag for a byte-range request, the validator fails.
  - The server must then return 200 OK **with the complete file body** rather than 206 Partial Content.
  - *The Consequence:* A 500 KB scrub request silently degrades into a full 2 GB download, choking bandwidth and freezing playback on high-latency links.
- **Cost:** Low ($0, 5 lines of code).
- **Trigger condition:** File system reads in /api/media/[id]/route.ts.

**9. 403 Differentiation and the Probe Request**

- **Contradiction & Replacement:** Clarifies the client-side probe mechanism left ambiguous in Round 12.
- **Decision:** Export an explicit HEAD **method** on /api/media/[id]/route.ts that shares the exact same signature validation logic as GET.
- **Reason:** If a route handler exports only GET, an incoming HEAD request triggers Next.js's default behavior, which runs the full GET handler and discards the body, wasting server CPU. Probing with a plain GET without range headers pulls the entire video file. Exporting a native HEAD handler validates the signature and returns headers instantly with zero body transfer.
- **Cost:** Low (~10 lines of code).
- **Trigger condition:** Client-side <video> element encountering onError.
- **The Probe Mechanics:**
  1. The client executes: fetch(videoUrl, { method: "HEAD" }).
  2. Expected transfer: 0 body bytes.
  3. The client inspects response.headers.get("X-Cindow-Auth"):
     - If "EXPIRED": Calls /api/videos/[id]/token to refresh the URL, seeks to currentTime, and resumes.
     - If "INVALID": Displays an access-denied UI alert.

**10. ADR-002 Boundaries and Parameter Storage**

- **Contradiction & Replacement:** Resolves the architectural contradiction of placing volatile configuration numbers inside immutable ADR documents.
- **Decision:** Strip hardcoded constants (B = 3600, TTL = 18000) from ADR-002. Define the architectural invariants in the ADR, and store the specific numeric values in src/lib/constants/media.ts.
- **Reason:** ADRs capture one-way doors (e.g., "Media endpoints must authenticate via quantized HMAC query signatures rather than session cookies"). Numeric limits and bucket durations are two-way doors that will be tuned as video lengths change. Embedding raw numbers inside an ADR causes the document to become stale or encourages agents to alter historical governance records.
- **Who Updates What:**
  - *The Numeric Constants:* Updated by any developer or AI agent directly in src/lib/constants/media.ts via standard pull request.
  - *ADR-002:* Remains frozen; updated by the human maintainer only if the core authentication paradigm changes.
- **Cost:** $0.
- **Trigger condition:** Writing ADR-002 and setting media signing constants.

## Key Terms

- **AST (Abstract Syntax Tree):** A tree representation of source code structure that enables programmatic analysis of language blocks (like Prisma models) without relying on text patterns.
- **Strong Validator:** An ETag that guarantees byte-for-byte identity between representations, strictly required by HTTP specifications to serve partial byte ranges.
- **Weak Validator (W/"..."):** An ETag indicating that two representations are semantically equivalent but may not be byte-identical; invalid for partial range requests.
- **Representation (HTTP):** The specific wire format and byte content of a resource returned by an origin server at a given instant, indexed by URI and strong validators.
- **Admin Bypass:** A GitHub repository setting allowing administrators to force-merge pull requests that fail branch protection rules or lack required approvals.

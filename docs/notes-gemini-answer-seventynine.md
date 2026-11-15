> 第 79 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer79`，创建 2026-11-11 10:51:20，修改 10:51:59，id p390）。此稿对应 `Ask seventy-nine`。以下忠实转录，文字逐行未改。

# Answer79

1. Schema Location and Sharing

- Decision: Keep all validation schemas in src/types/schemas/<domain>.ts using Zod, imported and shared literally and directly by both React client components and server route handlers.

- Reason: Writing duplicate validation logic across frontend forms and backend APIs guarantees rule drift over time. A single isomorphic Zod schema compiled by TypeScript runs identically in the browser and on the server, guaranteeing complete parity without duplicate code.

- Cost: $0 (Zod is tree-shaken and runs cleanly within the 120 KB bundle budget).

- Trigger for Revisiting: Migrating the backend to a non-JavaScript/TypeScript runtime (such as Go or Rust) or moving to zero-JavaScript native forms.

2. Client Pass, Server Failure Handling

- Decision: The server returns an HTTP 422 Unprocessable Entity with an RFC 7807/Zod error payload ({ field, message }). The client form handler intercepts this response, highlights the offending field with an error ring, moves keyboard focus to that input, and leaves all user-typed inputs completely intact.

- Reason: When input passes client checks but fails on the server (typically due to a database uniqueness conflict or stale client bundle), clearing the form or throwing a generic 500 toast forces the user to retype everything. Retaining their text and highlighting the specific field makes fixing the issue immediate and low-friction.

- Cost: $0 (~15 lines of field-mapping logic in the shared form hook).

- Trigger for Revisiting: Introducing complex multi-step wizards where an error requires programmatically navigating the user back to an earlier step.

3. Partial Save Failure Presentation

- Decision: Atomic rejection (all-or-nothing). Execute all updates inside a single database transaction ($transaction). If any field fails validation or database constraints, roll back the entire operation, highlight the failing field, show an inline toast ("Changes could not be saved"), and retain all current draft inputs.

- Reason: Partial saves leave users in an ambiguous state where they cannot tell which edits persisted and which were dropped. An all-or-nothing transactional boundary guarantees database integrity and provides a clear next step: correct the flagged error and submit again.

- Cost: $0 (supported natively by PostgreSQL transactions).

- Trigger for Revisiting: Adding background auto-save to large settings pages where individual fields save independently on blur.

4. Handling Legacy Invalid Database Rows

- Decision: Apply read-time schema coercion with safe fallback defaults (.catch() or .default() in Zod parsers). Never crash a page or throw an unhandled 500 when loading older records that violate newer validation rules. Leave the underlying database row untouched until a user explicitly edits and saves it, at which point the current mutation schema enforces compliance.

- Reason: Application rules evolve over time (e.g., tightening title lengths or restricting characters). Crashing read queries on historical data turns older videos or comments into unviewable dead ends. Coercing safe values on read keeps the UI functional without risking accidental data loss from global backfill scripts.

- Cost: $0.

- Trigger for Revisiting: Corrupted historical data breaks relational foreign key integrity or causes query index degradation, requiring a dedicated one-off migration script.

5. Double-Submit Prevention and Duplicate Requests

- Decision: Disable the submit button, display an inline spinner, and lock inputs immediately on the first click. Back this on the server with an idempotency token or database unique constraint; any duplicate concurrent request is rejected with HTTP 409 Conflict or safely dropped.

- Reason: Network latency and rapid double-clicking often cause users to click submit repeatedly, risking duplicate records or redundant video processing jobs. Disabling the UI button catches accidental clicks locally, while server-side idempotency ensures network replays or automated loops cannot create duplicate resources.

- Cost: $0 (~10 lines of client state tracking).

- Trigger for Revisiting: Scaling out to a multi-node infrastructure requiring distributed lock coordination across Redis or Valkey.

6. Validation Message Wording and Banned Patterns

- Decision: The validation message must state the specific constraint that failed and the allowed format or range (e.g., "Title must be between 1 and 100 characters"). It must never echo back the user's raw input, include unescaped text, or rely on vague, unhelpful phrasing like "Invalid value".

- Reason: Echoing user-typed input wastes screen space, adds visual noise, and can introduce Cross-Site Scripting (XSS) risks if rendered unsafely. Clearly stating the boundary tells the user exactly what to do to resolve the error.

- Cost: $0.

- Trigger for Revisiting: Adding multi-language localization (i18n) requiring translated message bundles.

7. The Minimal Parity Test

- Decision: A single parameterized unit test (tests/unit/schema-parity.test.ts) that feeds an edge-case matrix (empty strings, boundary lengths, invalid characters, Unicode strings) through the shared Zod schema, asserting that validation outcomes and error paths match across both the client form resolver and the server route parser.

- Reason: Because the frontend form adapter and the backend route handler import the exact same TypeScript schema file, testing that single schema against edge cases guarantees 100% agreement between environments in under 5 milliseconds.

- Cost: $0 (~20 lines of standard test code).

- Trigger for Revisiting: Splitting the client and server into separate code repositories or adopting different programming languages.

Key Words and Phrases

- Isomorphic Validation: Running the exact same validation rules and schemas across both the browser environment and the backend runtime.

- HTTP 422 Unprocessable Entity: The standard HTTP response indicating that the server understands the payload format, but specific fields fail business or validation rules.

- Atomic Mutation: A database write pattern where all field updates either commit together successfully or roll back completely, preventing half-saved data.

- Read-Time Coercion: Providing safe fallback values for malformed or legacy database fields when reading data, preventing runtime crashes without modifying storage.

- Idempotency Token: A unique request identifier that allows the server to recognize and safely ignore duplicate submissions of the exact same action.

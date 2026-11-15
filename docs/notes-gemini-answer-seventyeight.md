> 第 78 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer78`，创建 2026-11-11 10:49:15，修改 10:49:24，id p386）。此稿对应 `Ask seventy-eight`。以下忠实转录，文字逐行未改。

# Answer78

1. Directory Architecture and Import Boundaries

- Decision: Structure the application under src/ into four strict, layered tiers: types/, lib/, components/, and app/. Enforce a strict unidirectional Directed Acyclic Graph (DAG) for imports:

- src/types/: Imports nothing outside itself (pure TypeScript interfaces and schemas).

- src/lib/: Imports only from src/types/ and external npm dependencies; never from src/components/ or src/app/.

- src/components/: Imports from src/lib/, src/types/, and sibling components; never from src/app/.

- src/app/: The composition root; imports freely from components/, lib/, and types/. Sibling route segments cannot import from each other.

- Reason: A unidirectional DAG prevents dependency cycles, ensures core domain logic (lib/) remains completely decoupled from React rendering trees, and allows an unfamiliar developer or AI model to read and reason about the system top-down without tracing circular references.

- Cost: $0 (enforced mechanically via import/no-restricted-paths in scripts/audit-pr.sh).

- Trigger for Revisiting: Moving to a multi-package monorepo (e.g., sharing a core package between the web app and a dedicated mobile client).

2. Shared Helpers and the "Junk-Drawer" Guardrail

- Decision: Place all shared helpers strictly in domain-scoped files under src/lib/<domain>.ts (such as src/lib/format.ts, src/lib/media.ts, src/lib/crypto.ts). Completely ban generic files named utils.ts, helpers.ts, common.ts, or shared.ts.

- The Rule That Stops Dumping Grounds: A helper function must have at least two distinct call sites across different features to exist in src/lib/, and must be named after the explicit data type or operation it performs (e.g., formatDuration, signMediaUrl). If a helper is used by only one component or route, it must stay co-located inside that specific file or directory.

- Reason: Generic "utils" files act as lazy dumping grounds for unrelated code. This breaks tree-shaking, entangles unrelated features, and forces readers to wade through hundreds of lines of random functions to understand a single data transformation.

- Cost: $0 (enforced by a linter rule that blocks banned filenames).

- Trigger for Revisiting: A single domain utility module exceeds 400 lines, requiring extraction into an explicit sub-folder (e.g., src/lib/media/transcode.ts).

3. Circular Dependency Detection and Diagnosis

- Decision: Detect circular dependencies statically during pre-merge verification by running madge --circular src/ inside scripts/audit-pr.sh.

- What It Signals Here: In this codebase, a cycle almost always signals an accidental entanglement of type definitions and runtime execution (e.g., a data model importing a route's Zod schema while the route imports the model), or a lower-level component reaching upward into page-level route state. It means two modules have blurred responsibilities and must be untangled by extracting a shared leaf interface or separating data transformation from transport handling.

- Cost: $0 (~1 second execution time in local audits).

- Trigger for Revisiting: The build toolchain natively integrates zero-overhead circular graph rejection.

4. Module Splitting Thresholds vs. Fragmentation

- Decision: Split a module only when it crosses two independent axes of change (e.g., business rules vs. wire serialization) or exceeds 300 lines of cohesive logic. Keep code co-located if functions are tightly bound to a single workflow.

- When Splitting Makes Things Worse: Splitting prematurely into tiny 15-line files, one-off hooks, or single-function abstractions fragments context. It forces an unfamiliar reader or AI model to juggle six open files across four folders just to understand how one button submission works, creating severe cognitive friction and burning context window tokens.

- Reason: Co-location optimizes for readability. Code that changes together should live together until verified reuse or structural complexity demands separation.

- Cost: $0.

- Trigger for Revisiting: Multiple developers work on the same feature file simultaneously, resulting in frequent Git merge conflicts.

5. Page Component Constraints and Banned Elements

- Decision: A page component (src/app/**/page.tsx) must contain strictly route metadata, data-fetching orchestration (async React Server Component calls), and high-level component layout composition.

- What Must Never Appear:

- Raw database queries (prisma.$queryRaw or direct ORM mutations).

- Direct child process execution (e.g., calling FFmpeg via child_process).

- Inline custom CSS or raw layout math.

- Direct client event listeners (onClick, onChange, useEffect—these belong inside isolated client leaf components).

- Reason: Pages are routing boundaries and composition roots, not business logic engines. Keeping them purely declarative ensures data flow is readable at a glance, allows layout components to be tested independently, and prevents server runtime details from leaking into the presentation layer.

- Cost: $0.

- Trigger for Revisiting: Purely static informational routes (like /privacy) where a single self-contained page file with static text is simpler than multiple modular layers.

6. Preventing Server Code Leaks into Client Bundles

- Decision: Import the server-only package at the top of every file handling database connections, filesystem access, or authentication secrets (import 'server-only' in src/lib/db.ts, src/lib/auth.ts, src/lib/media.ts).

- Reason: If a client component ("use client") or client-side dependency tree accidentally imports a server file, the Next.js compiler catches the server-only token and immediately aborts the build with an explicit error. This provides a hard compile-time safety net that prevents environment secrets, private keys, and heavy Node.js runtimes from leaking into the 120 KB client JavaScript bundle.

- Cost: $0 (zero runtime overhead, instant compile-time enforcement).

- Trigger for Revisiting: Migrating away from Next.js to an alternative meta-framework with different module boundary primitives.

7. The Golden Structural Invariant

- Decision: "Dependencies flow downward only (app $\to$ components $\to$ lib $\to$ types); never upward and never across peer modules in lib."

- Reason: A single, clear directional rule is easy for any newcomer or code-review model to understand. Contributors do not need to memorize a complex architectural guide; they only need to verify that their imports point downward in the hierarchy. If a file in src/lib/ tries to import a React component or an app route, the pull request is rejected immediately.

- Cost: $0.

- Trigger for Revisiting: Introducing an inverted dependency injection container or event bus pattern that requires inverted control flow.

Key Words and Phrases

- Directed Acyclic Graph (DAG): A structural relationship where dependencies flow strictly in one direction without any loops or circular paths, ensuring modules never depend on each other cyclically.

- Composition Root: The entry-point location in an application (like a page or layout) where distinct modules, dependencies, and UI components are wired together to form a running screen.

- Co-location: The practice of placing related code, styles, and tests close together in the same file or directory, keeping the full context visible without hopping across folders.

- Tree-Shaking: A build optimization process that analyzes import trees and removes dead or unused code, keeping final production bundles lean.

- Leaf Component: A UI component located at the bottom of the render tree that does not manage child components, ideal for encapsulating client-side interactivity ("use client").

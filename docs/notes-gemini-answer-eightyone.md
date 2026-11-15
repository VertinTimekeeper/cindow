> 第 81 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer81`，创建 2026-11-11 10:52:13，修改 10:52:31，id p391）。此稿对应 `Ask eighty-one`。以下忠实转录，文字逐行未改。

# Answer81

1. Decision Authority, Overturn Rights, and Audit Logging

- Decision: Anyone with repository write access may propose an Architectural Decision Record (ADR) via a pull request; only the primary system maintainer may merge or overturn one. An overturn must explicitly record the ID of the superseded decision, the specific operational assumption that proved false, the date, and the Git commit hash retiring the original rule.

- Reason: Clear, single-person authority prevents consensus gridlock on a tiny project. Documenting the specific broken assumption—rather than just recording a new preference—ensures the team learns from structural miscalculations rather than mindlessly rewriting history.

- Cost: $0 (~5 lines of Markdown added to the repository).

- Trigger for Revisiting: Project ownership transfers to a multi-maintainer steering model with formal voting quorum requirements.

2. Ledger Review Cadence and Reader Identity

- Decision: The ledger is re-read by the human maintainer semi-annually during scheduled infrastructure restore drills, and ingested automatically by the AI collaborator at the start of every architectural reasoning session via an injected context document (docs/architecture/ledger.md).

- Reason: Humans forget edge-case constraints every few months, while language models default to generic industry conventions (like AWS, Redis, or heavy third-party SaaS) unless continuously anchored. Pairing a 6-month human check with continuous AI ingestion keeps both parties aligned with the project's actual rules.

- Cost: $0 (~30 minutes of human review time every six months).

- Trigger for Revisiting: The decision ledger exceeds standard model context budgets or takes longer than 45 minutes for a human to read end-to-end.

3. Deprecation Mechanics and Deletion Bans

- Decision: Mark obsolete decisions with Status: Superseded by ADR-[ID] (or Status: Deprecated), add a struck-through header, and append a post-mortem note explaining why it was retired. Never delete a settled decision from the repository.

- Reason: Erasing obsolete decisions creates institutional amnesia. When a failed design choice is purged from the records, someone will inevitably re-propose the exact same discarded architecture or problematic library three years later. An append-only ledger preserves the hard-earned lessons behind every change.

- Cost: $0.

- Trigger for Revisiting: Never. An architectural decision log must remain an immutable, append-only history.

4. Resolving Simultaneous Unranked Contradictions

- Decision: When two settled decisions directly conflict and neither has chronological priority, the decision that enforces narrower scope, fewer runtime dependencies, and zero third-party cloud reliance automatically wins. File an immediate hotfix commit to update the conflicting documents.

- Reason: When guidelines disagree, defaulting to the most conservative, self-contained rule prevents accidental infrastructure bloat and keeps the 1-vCPU VPS operational while the maintainer resolves the contradiction.

- Cost: $0 (~10 minutes to draft an ADR clarification patch).

- Trigger for Revisiting: Conflicting decisions occur more than twice in a single quarter, signaling that decision boundaries are poorly defined.

5. Preventing Silent Architectural Re-Decisions by Models

- Decision: Enforce an immutable negative-constraint prompt rule: "If a generated solution or code pattern contradicts a numbered ADR in the ledger, the model must flag the violation first and demand an explicit user override before generating code."

- Reason: AI models naturally slip into generic recommendations—suggesting Redis caches, background workers, microservices, or complex UI libraries—because those patterns dominate public training data. Forcing a hard constraint check stops the model from quietly swapping established architectural decisions for generic cloud patterns.

- Cost: Low ($0, consumes ~1,200 tokens of context prompt space).

- Trigger for Revisiting: Prompt caching architectures or inference token costs change significantly.

6. Actionable ADR Structure vs. Permissible Omissions

- Decision: An actionable decision must strictly contain four core fields: Context, Decision, Invariant Rule, and Negative Constraint (what is explicitly banned). It may omit pros-and-cons tables, alternative vendor comparisons, meeting transcripts, and code implementation snippets.

- Reason: Overly complex templates turn decision-making into tedious paperwork. What matters for long-term execution is the rule itself and the boundary line of what is forbidden. Keeping decisions lean and direct ensures humans actually read them and AI models can parse them efficiently.

- Cost: $0.

- Trigger for Revisiting: The platform takes on external regulatory or commercial compliance obligations that require exhaustive audit documentation.

7. The Smallest Sign of Ledger Rot

- Decision: A pull request is merged into main containing code that violates a ledger invariant without an ADR reference or an update to the ledger itself.

- Reason: Ledger rot does not start with dramatic failures; it starts with tiny compromises—like someone using a banned utility library, adding an unindexed relational query, or introducing a loose timeout. The moment the production code diverges from the written ledger and nobody notices or updates the docs, the ledger stops being an authoritative guide and becomes fiction.

- Cost: $0 (detected during the routine Git diff review).

- Trigger for Revisiting: Automated linting and CI scripts catch 100% of ledger boundary violations mechanically, making human review for invariant drift redundant.

Key Words and Phrases

- Architectural Decision Record (ADR): A lightweight document that captures a key architectural choice, along with its context, rationale, and consequences.

- Append-Only Ledger: A data structure or record-keeping method where existing entries can never be modified or deleted; new events or updates can only be added to the end.

- Institutional Amnesia: The loss of organizational memory, historical context, and past technical lessons over time as people move on or forget.

- Negative Constraint: A rule that explicitly defines what is forbidden (e.g., "no external caching servers"), which is often more effective at preventing scope creep than describing what is allowed.

- Ledger Rot: The gradual process by which documentation falls out of sync with actual code, rendering written guidelines untrustworthy.

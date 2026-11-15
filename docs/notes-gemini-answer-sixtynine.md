> 第 69 轮有效回复（正文归属第 69 轮「界面语言与文案」；备忘录中该笔记**标题写作 `Answer70`**，创建 2026-11-11 10:37:36，修改 10:37:48，id p377）。标题与正文不符，按正文判为第 69 轮作答；第 70 轮（日常运维）因此仍无答复。以下忠实转录，文字逐行未改；被备忘录拍平的命令块已还原。

# Answer70

1. Writing Rules: Punctuation, Capitalization, Tone, and Surface Languages

- Decision: Enforce sentence case across all buttons, navigation items, headings, and labels (e.g., "Upload video", "Watch history", not "Upload Video"); use no trailing periods on fragments, buttons, tooltips, or table cells; use full punctuation on complete sentences and error descriptions. Tone is calm, factual, and direct—no exclamation points, no faux-cheerful filler ("Awesome!", "Oops!"), and no passive-aggressive phrasing. UI chrome and system messages are strictly US English; user-generated content (titles, comments, danmaku) supports unconstrained UTF-8 (primarily Simplified Chinese and English).

- Reason: Sentence case is faster to scan and reads naturally without visual shouting. Eliminating cheeriness and exclamation points prevents the software from sounding patronizing during failures. Keeping UI chrome in concise American English avoids awkward translations and layout breaks, while full UTF-8 support ensures native text and danmaku render properly.

- Cost: $0.

- Trigger for Revisiting: A member of the group struggles with English interface terms and requests a complete Simplified Chinese UI toggle.

2. Error Message Construction and Banned Elements

- Decision: Format error messages in two concise sentences: what happened followed by how to fix it or what to do next (e.g., "Upload failed because server storage is full. Contact the administrator to clear space.").

- What It Must Never Contain:

- Raw database error strings, SQL snippets, or ORM model names (e.g., PrismaClientKnownRequestError).

- Internal server file paths, IP addresses, or stack traces.

- Polite apologies or filler words ("Sorry", "Oops", "Please note").

- User-blaming vocabulary ("You entered an invalid...", "You failed to...").

- Reason: Internal traces leak infrastructure details and look unpolished. Apologies waste reading time, and blaming the user creates frustration. Clear statements describing the problem and immediate next steps resolve issues faster.

- Cost: $0 (standardized in an error-handling utility).

- Trigger for Revisiting: Complex transcode failures emerge that require a unique, public error reference code for administrative troubleshooting.

3. Destructive Confirmation Dialogs and the Anti-"OK" Rule

- Decision: Frame destructive confirmations with an explicit question naming the target entity, followed by a sentence detailing the permanent fallout. The confirmation button must use an explicit, colored verb phrase (e.g., "Delete Video" in red), paired with a neutral "Cancel".

- Example Dialog:

> **Permanently delete "Summer Trip 2026"?**
> This removes the video file, comments, and danmaku immediately from the server and cannot be undone.
> [ Cancel ] [ Delete Video ]

- Why the Button Must Not Read "OK": Users scan modal prompts rapidly and click "OK" on muscle memory without reading the text. A button reading "Delete Video" forces cognitive processing of the actual consequence, preventing accidental clicks from wiping out media.

- Cost: $0.

- Trigger for Revisiting: Adding high-risk administrative operations (such as wiping all watch history) that warrant a typed-confirmation safeguard (e.g., typing the video title to confirm).

4. Empty State Messaging: "Nothing Here" vs. "Nothing Matched"

- Decision: Strictly separate structural emptiness from query filtering misses:

- Nothing Here Yet (Catalog / Feed Zero-State): Indicates that the underlying collection has zero entries. Message: "No videos uploaded yet." paired with an actionable shortcut: "Upload your first video to get started."

- Nothing Matched (Search / Tag Filter Zero-State): Indicates that content exists, but the active filter query returned zero records. Message: "No videos match '[query]'." paired with a reset link: "Clear filter to see all videos."

- Reason: Blurring these two states creates user panic: telling a user searching for an obscure keyword that "There are no videos" leads them to think the platform was wiped or their account lost access. Distinguishing between them clarifies whether the library is empty or the search simply missed.

- Cost: $0 (two distinct branch conditions in the feed view).

- Trigger for Revisiting: Adding search autocomplete suggestions or fuzzy typo correction (e.g., "Did you mean...?").

5. Progressive Loading Copy and Timeout Thresholds

- Decision: Display a concise, present-continuous action verb (e.g., "Loading video...", "Preparing upload..."). If the operation takes longer than 4 seconds, transition the copy to an informative, reassuring status: "Still working: processing large media file..."; at 10 seconds, surface an actionable escape hatch: "This is taking longer than expected. [Retry] or check network."

- Reason: A static "Loading..." label that sits unchanged for several seconds looks like a frozen script, prompting users to hammer refresh or abandon the page. Progressing the wording after 4 seconds reassures them that the connection is active, and providing a retry button at 10 seconds resolves dead hangs.

- Cost: Low ($0, ~12 lines of timeout state logic in shared loading skeletons).

- Trigger for Revisiting: Core API responses and player handshakes run consistently under 500 ms, making secondary loading copy unnecessary.

6. String Storage Architecture and the Cost of Scattering

- Decision: Centralize all UI copy, modal text, validation errors, and empty-state messages in a single typed dictionary file: src/lib/copy.ts. Components reference copy via typed object keys (e.g., COPY.studio.deleteConfirmTitle).

- What Breaks When Scattered:

- Terminology Drift: One page uses "Sign in", another says "Log in" one modal says "Remove", another says "Delete".

- Refactoring Friction: Tweaking a recurring term requires regex hunting through dozens of JSX files, frequently missing dynamic instances.

- Broken Localization Path: If bilingual support is needed later, extracting raw strings scattered across template markup requires hours of manual code surgery.

- Reason: A single copy file enforces consistent vocabulary, makes copy changes reviewable in a single place, and keeps presentation logic decoupled from phrasing.

- Cost: $0.

- Trigger for Revisiting: Integrating an internationalization library (such as next-intl) with split JSON locale files.

7. The Minimal Copy Review Pass

- Decision: Audit copy changes exclusively by reviewing the Git diff of src/lib/copy.ts during the local pre-merge check:

```bash
git diff origin/main -- src/lib/copy.ts
```

- Reason: Scanning for grammar, punctuation, and terminology consistency across complex JSX files is distracting because text is surrounded by markup and styling attributes. Forcing all UI copy into src/lib/copy.ts means the reviewer can read the text as a clean, plain document in under 30 seconds. If an ad-hoc string appears in a component diff instead of the copy file, the PR is rejected immediately.

- Cost: 30 seconds per PR.

- Trigger for Revisiting: Introducing an automated linter rule (e.g., eslint-plugin-react no-raw-text) to mechanically fail builds with un-extracted JSX strings.

Key Words and Phrases

- Sentence Case: A capitalization style where only the first word and proper nouns are capitalized (e.g., "Account settings"), which is easier to read than title case (e.g., "Account Settings").

- Actionable Error: An error message that tells the user what went wrong and provides an immediate next step to fix it, rather than just stating a failure.

- Cognitive Friction: The mental effort required to understand or navigate an interface; well-designed copy reduces this by using clear, predictable words.

- Terminology Drift: The accidental use of different words for the exact same action or concept across an app (such as mixing "Delete" and "Remove").

- Zero-State Copy: The text shown when a page or section has no content yet, designed to reassure the user and guide them on what to do next.

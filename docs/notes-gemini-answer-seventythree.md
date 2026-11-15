> 第 73 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer73`，创建 2026-11-11 10:39:31，修改 10:39:39，id p379）。此稿对应 `Ask seventy-three`（评论）。以下忠实转录，文字逐行未改。

# Answer73

1. Reply Nesting Depth and Overflow Handling

- Decision: Enforce a strict two-level nesting limit (Root Comment $\to$ Reply). If a user replies to an existing reply, the new comment flattens into the existing thread as a sibling reply at Level 2, with an @username handle prepended automatically to the comment text.

- Reason: Recursive, multi-tier comment trees (such as Reddit or Hacker News threads indented 5+ levels) break completely on mobile screens (320px–390px), squeezing text into unreadable 40-pixel columns. A flat, two-level hierarchy keeps layouts clean on phones and simplifies the database schema into a single nullable parent_id foreign key without requiring complex recursive Common Table Expressions (CTEs).

- Cost: $0 (~10 lines of frontend flattening logic and one self-referencing foreign key column in PostgreSQL).

- Trigger for Revisiting: Discussions frequently branch into complex, multi-topic debates that become impossible to follow without deeper indentation.

2. Comment Ordering and Temporal Stability

- Decision: Order root comments chronologically by publication time (ORDER BY created_at ASC); order nested replies identically (created_at ASC). This order remains 100% stable and immutable for returning readers.

- Reason: For a small group of friends or collaborators, the comment section functions like a persistent discussion board or chat log. Sorting by "Top" or "Popular" shifts comment positions whenever someone likes an entry, disorienting returning readers who want to follow up where they left off. Chronological ASC guarantees permanent temporal stability.

- Cost: $0 (supported directly by the composite index (video_id, created_at ASC)).

- Trigger for Revisiting: A video accumulates over 100 comments, making scrolling to the bottom of the page to post or read new replies tedious without a reverse-chronological toggle.

3. Comment Editing Windows and Revision Retention

- Decision: Permit comment editing strictly within a 15-minute grace window following publication. Once edited, display a subtle (edited) timestamp badge next to the author's name. Store zero historical revision diffs in the database.

- Reason: A 15-minute window gives authors enough time to fix typos, formatting slips, or broken links without enabling retroactive revisionism (such as altering an argument after someone has already replied to it). In a low-volume private setup, storing historical revision diffs in separate tables creates unnecessary relational overhead for conversational text.

- Cost: $0 (~5 lines of timestamp validation: NOW() - created_at < INTERVAL '15 minutes').

- Trigger for Revisiting: Disagreements arise over altered statements where historical verification of the original text is necessary to resolve disputes.

4. Deletion Permissions, Tombstones, and Reply Preservation

- Decision: Only the comment author and instance administrators can delete a comment. If a deleted comment has zero replies, delete the database row immediately; if it has existing replies, soft-delete it into a tombstone (is_deleted = true), replacing the text with "[Comment deleted]" and decoupling the user reference. Replies remain fully intact as children of the tombstone.

- Reason: Cascading a hard deletion down an entire reply branch destroys other people's contributions and breaks conversational continuity. Converting a parent comment to a neutral tombstone preserves the branch structure for existing replies while honoring the author's intent to remove their words and identity.

- Cost: $0 (handled by a single boolean flag is_deleted on the Comment model).

- Trigger for Revisiting: Authors demand an explicit option to wipe an entire thread they initiated, including downstream replies.

5. Mention Architecture and Deleted Account Resilience

- Decision: Implement mentions as un-persisted plain-text syntactic tokens (@username) parsed via client-side regex at render time and linked to /user/[username]. If a mentioned account is deleted or renamed, the token fails gracefully to static, unlinked plain text (@username).

- Reason: Storing hard database foreign keys or relational join tables for mentions creates schema locks, migration complexity, and cascade headaches whenever users change display names or delete accounts. Regex parsing at render time keeps the database layer simple: if an account disappears, the text remains readable as historical context without producing a broken link or 404 error.

- Cost: $0 (~8 lines of regex parsing in the Markdown comment renderer).

- Trigger for Revisiting: Mentions become a primary interaction method requiring interactive user autocomplete dropdowns and guaranteed delivery notifications.

6. Pagination Architecture and Deep-Linking URL Anchors

- Decision: Load root comments in pages of 20 via cursor pagination (?cursor=<created_at_cuid>), fetching only the first 3 replies per thread inline with an expandable "Show [N] more replies" button. The URL anchors to specific comments using a fragment identifier: /watch/[id]#comment-[cuid].

- What the URL Reveals: The URL reveals the target video ID and the machine-generated CUIDv2 of the specific comment. On initial page mount, a client hook detects the hash, expands the enclosing thread if collapsed, scrolls the target card into view, and highlights it with a temporary blue outline pulse (outline: 2px solid #3b82f6).

- Reason: Loading hundreds of comments and nested trees in a single payload balloons HTML size and harms page load performance. Paginating roots in chunks of 20 keeps payloads under 10 KB. Using standard HTML hash anchors allows users to copy and share direct links to specific remarks without custom URL routing schemes.

- Cost: Low ($0, ~30 lines of cursor fetching and DOM scroll-into-view logic).

- Trigger for Revisiting: Total comment count on single videos regularly exceeds 200, requiring virtualized windowing to avoid DOM node bloat.

7. Minimal Abuse Protections for Small Groups

- Decision: Restrict commenting to authenticated accounts, enforce a cooldown rate limit of 1 comment per 10 seconds per session, and clamp the comment body to a maximum of 2,000 characters.

- Reason: With two writers and ten readers, abuse does not come from bot syndicates or commercial spam rings; it comes from double-clicks, copy-paste accidents, client-side script loops, or emotional message flooding. A 10-second cooldown and a 2,000-character ceiling prevent accidental duplicates and database bloat without getting in the way of thoughtful conversation.

- Cost: $0 (~10 lines of validation logic in the route handler).

- Trigger for Revisiting: Account credentials leak or the platform introduces public, unauthenticated read-write access.

Key Words and Phrases

- Tombstone: A placeholder record that replaces deleted content to preserve the structure of a thread or database relationship without keeping the original text or author details.

- Cursor Pagination: A database pagination method that retrieves the next set of rows based on the specific timestamp or ID of the last item seen, avoiding the performance penalties of OFFSET queries.

- Grace Window: A short, designated period immediately following an action during which a user can modify or undo their submission before it becomes permanent.

- Fragment Identifier: The trailing part of a URL beginning with # (e.g., #comment-123) that targets a specific element within a web page without triggering a server reload.

- Nesting Flattening: The technique of collapsing deeply threaded replies into a single indentation level to preserve readability and layout stability on narrow mobile viewports.

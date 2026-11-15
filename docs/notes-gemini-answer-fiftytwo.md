> 第 52 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer52`，创建 2026-11-11 09:18:07，修改 09:18:19，id p337）。以下忠实转录，仅把被备忘录拍平的 JSON 条目还原为代码块，文字逐行未改。

# Answer52

### 1. Reporting Entry Points and Payload Requirements

- Decision: Expose reporting via a dedicated three-dot menu (...) on video cards and the watch page action bar, a hover/long-press action on comments, and a flag icon in the danmaku list drawer. The reporter must select one mandatory category from a preset list (Copyright / Third-Party, Personal Privacy / PII, Harassment / Abusive) and may include an optional text note capped at 200 characters.

- Reason: For 2–3 trusted users, reporting is an exception, not a routine task. A standardized modal with predefined categories eliminates free-text ambiguity and prevents frivolous reports, while keeping submission friction low enough that someone will actually report an issue rather than ignoring it.

- Cost: Low ($0, ~35 lines of UI modal code and one route handler).

- Trigger for Revisiting: Users report edge-case content that doesn't fit the three preset categories, requiring an expanded taxonomy or URL/timestamp attachment fields.

### 2. Report Routing, Visibility, and Response SLA

- Decision: Insert the report directly into the Report table in PostgreSQL and fire an immediate webhook payload to the administrator's private Telegram or Signal channel. The instance administrator is the first and only person who sees it. The committed response SLA is 24 hours.

- Reason: In a 2–3 person setup, nobody is running a 24/7 moderation desk. Polling an in-app moderation inbox guarantees missed reports. Pushing an immediate webhook to the admin's phone ensures awareness within minutes, while a 24-hour SLA keeps expectations honest around work, school, and sleep.

- Cost: $0 (~15 lines of webhook notification logic).

- Trigger for Revisiting: The platform expands beyond trusted friends, requiring a dedicated multi-user review queue and a sub-4-hour SLA.

### 3. Content State During an Open Report

- Decision: The content remains visible globally while the report is open, but is hidden immediately on the reporter's personal client using client-side local storage filtering. Only the platform administrator can flip is_hidden = true to hide it globally.

- Reason: Automated, instant global takedowns upon report creation introduce an easy trolling mechanism: one disgruntled user could instantly knock down another user's video without review. Local client-side hiding protects the offended viewer immediately from having to see the content, while leaving the public asset intact until the administrator reviews the claim.

- Cost: $0 (~10 lines of client-side filtering logic).

- Trigger for Revisiting: The host receives an upstream DMCA notice or abuse warning directly from the VPS provider, which mandates immediate global removal prior to review.

### 4. Retained Evidence and Reporter Anonymity

- Decision: Store the report record (id, reporter_id, target_type, target_id, category, notes, created_at, status, resolved_at) indefinitely in the Report table. The reporter's identity is strictly hidden from the uploader and is visible only to the administrator via direct database access.

- Reason: In a small group of friends or roommates, revealing who flagged a video leads to personal friction and social retaliation. Keeping the report permanently in the database costs negligible disk space (<1 KB per record) and preserves an unalterable operational paper trail if disputes arise later.

- Cost: $0.

- Trigger for Revisiting: Legal actions or formal discovery requiring official disclosure of the complaining party's identity.

### 5. Appeal Workflow and the Cost of Wrongful Takedowns

- Decision: When a video is hidden by an administrator, the uploader sees an "Appeal Takedown" button on that item inside /studio. Submitting an appeal updates Report.appeal_notes and fires an alert webhook to the administrator. If the takedown was a mistake, the administrator sets is_hidden = false. The only cost to the uploader is temporary loss of video availability during the review window.

- Reason: In a private setup, complex arbitration boards or formal legal counter-notices are unnecessary overhead. A single appeal button gives the uploader a direct channel to explain context without leaving the app, while the non-destructive nature of is_hidden = true ensures no files are lost if the admin reverses the decision.

- Cost: Low ($0, ~25 lines of UI and database logic).

- Trigger for Revisiting: Content disagreements become contentious enough to require a neutral third-party arbiter.

### 6. Repeat Offender Policy and Strike Accounting

- Decision: Enforce a "Three Strikes and Upload Access Revoked" policy. Track strikes via an integer column upload_strikes (default 0) and a boolean can_upload (default true) directly on the User table. When an administrator confirms a malicious or infringing upload, they increment upload_strikes. At 3 strikes, the system automatically sets can_upload = false.

- Reason: Completely banning or deleting a repeat offender's account deletes their viewing history, breaks active comment discussions, and orphans danmaku. Revoking upload access specifically eliminates the risk of future bad content while allowing them to continue watching existing videos.

- Cost: $0 (two columns on the User table).

- Trigger for Revisiting: The repeat offender shifts from bad uploads to spamming comments or danmaku streams, requiring a full account ban.

### 7. Historical Audit Log Record

- Decision: Record every confirmed moderation action as an immutable single-row JSON entry in the AuditLog table.

- The Minimal Record Structure:

```json
{
  "event": "MODERATION_TAKEDOWN",
  "targetType": "VIDEO",
  "targetId": "cly123456",
  "targetTitle": "Trip_Footage_2026.mp4",
  "uploaderId": "usr_bob",
  "category": "COPYRIGHT",
  "adminId": "usr_alice",
  "timestamp": "2026-11-11T12:00:00Z"
}
```

- Reason: This record is completely decoupled from the Video table. Even if the video is later soft-deleted or its physical files are purged from disk, running SELECT * FROM "AuditLog" WHERE event = 'MODERATION_TAKEDOWN' AND timestamp >= NOW() - INTERVAL '1 year' returns an exact, unambiguous breakdown of what was removed, who uploaded it, and why.

- Cost: $0 (~500 bytes of PostgreSQL storage per event).

- Trigger for Revisiting: Institutional compliance or legal audits requiring formal data exports (e.g., CSV or signed PDF summaries).

### Key Terms

- Client-Side Mute: Hiding an item (such as a video or comment) strictly in the local browser state or local storage of the user who requested it, without altering its global visibility for other users.

- Upstream Abuse Notice: A formal complaint sent by an internet hosting provider or data center to a VPS owner warning that an IP address or domain is hosting infringing, illegal, or abusive material.

- Immutable Audit Trail: An append-only log of system and administrative actions that cannot be edited or deleted, ensuring a tamper-proof historical record of decisions.

- Privilege Revocation: Selectively disabling specific user capabilities (like uploading or commenting) while leaving the core account active, avoiding the disruption of an outright account deletion.

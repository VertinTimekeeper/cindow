# Project Brief

## 1. One-sentence goal

Build a self-hosted, original video community site for personal use: it can upload, transcode, play, post danmaku and comments; it is for personal practice, not for public distribution, not for profit.

## 2. Immutable hard constraints

- Site name `Cindow`; the domain has been purchased, but the domain is not the same as the site name.
- No ICP filing, no app store listing, therefore the server must be located outside mainland China.
- Access scope is only me and my roommate(s), 2–3 people. All site content is visible only after login.
- Do not scrape or reverse-engineer any third-party private API; do not copy any existing product's icons, color schemes, layouts, or assets.
- All visuals are original; sample videos are synthesized locally with ffmpeg.
- Not pursuing scale: no recommendation algorithm, no live streaming, no membership payments.

## 3. Confirmed technical decisions (please advise within this premise)

| Item | Decision |
| --- | --- |
| Server | Overseas Linux VPS (Debian/Ubuntu family), single machine |
| Deployment | Docker Compose: app + PostgreSQL 16 + Caddy (automatic HTTPS) |
| Frontend and backend | Next.js (App Router) + TypeScript + Tailwind CSS, Route Handlers as the backend, modular monolith, no microservices |
| ORM | Prisma |
| Session | Database Session table + httpOnly Cookie (30 days) |
| Password | Node built-in `crypto.scrypt` (`scrypt$salt$hash`), no third-party dependency |
| Two-factor authentication | TOTP (RFC 6238), mandatory binding on first login, 8 one-time recovery codes (stored hashed), not yet implemented |
| Registration | Public registration disabled, accounts created by the administrator |
| Database (local) | SQLite, development only |
| Database (production) | PostgreSQL 16 |
| Media | Local disk `/media/{videoId}/` (original.mp4 + 720p + 480p + poster.webp + thumb.webp), self-built `Range` route returning 206 |
| Transcoding | ffmpeg, executed synchronously within the request (known temporary solution) |

## 4. Current progress

Verified working

- 6 pages: home (latest only with infinite scroll; popular/hot ranking is decided not to build, see `docs/decisions.md`「热榜的存废」), category page, search page, watch page, profile page, studio.
- Login, logout, `/api/auth/me`; visiting `/studio` while logged out correctly 307-redirects.
- Upload → write to disk → create draft (processing) → ffmpeg generates cover + 720p/480p → switch to published.
- Watch page: quality switching, localStorage progress memory, danmaku layer (dispatched along the timeline every 150ms, freezes on pause, cleared and resynced on seek), two-level comments.
- Media route supports Range and directory-traversal protection (`bytes 0-99/570262` verified).
- `npm run build` passes; all routes are dynamically rendered.

Explicitly not done

- TOTP two-factor authentication (spec written, zero lines of code).
- Disabling public registration (the registration endpoint is still open).
- Like/coin/favorite (counts are displayed only).
- Server-side playback progress, following feed, notifications, admin review UI.
- Deployment (plan only, not executed).

## 5. Data model (14 tables; the PostgreSQL version is the source of truth)

`users`, `sessions`, `categories`, `tags`, `videos`, `video_sources`, `video_tags`, `comments` (two levels: `parent_id` + redundant `root_id`), `danmaku`, `video_likes`, `coins`, `favorites`, `follows`, `watch_history`, `reports`.

Three deliberate design choices:

1. Play/like/danmaku counts are stored redundantly on the `videos` table, incremented or decremented by 1 on write, with a scheduled job as a fallback recount.
2. Comments are two levels only; `root_id` is redundant so that "aggregate by thread" does not require recursion.
3. Danmaku is fetched by time window, indexed on `(video_id, time_sec)`; the current skeleton fetching everything at once (capped at 2000) is a temporary implementation.

## 6. Key interaction thresholds (already written into the acceptance spec)

- Breakpoints: 640 / 768 / 1024 / 1280 / 1536; feed 1/2/3/4 columns; watch page ≥1280 two columns `[1fr, 340px]`.
- Infinite scroll: `IntersectionObserver` + `rootMargin: 400px`, cursor pagination (`cursor` + `skip:1` + `take: limit+1`).
- Danmaku: 110px/s, 5 tracks, 34px line height, top 70% overlay.
- Progress memory: restored only if >5 seconds and < duration−8 seconds.

## 7. Points I suspect are problematic (I want an objective evaluation, no need to accommodate my plan)

1. Single-machine Docker Compose + videos on local disk: is this really enough for 2–3 people? Is the disk-60% threshold for switching to object storage reasonable?
2. Synchronous ffmpeg inside the request: running ffmpeg for tens of seconds to minutes inside a Next.js Route Handler — will it drag the Node process down (the event loop is in fact not blocked, but connection timeouts, deploy restarts, and browser timeouts are all still there)? What is the lowest-cost way to make it asynchronous?
3. Complete TOTP flow with registration closed: password verified → one-time `challenge` (5 minutes) → second step. Where should this challenge live (DB table / signed token / Redis)? On first binding, the secret has not been persisted yet — how do we avoid "refresh halfway through binding and lose it"?
4. Session check on the media route: it is fine for `<video>` Range requests to carry a Cookie, but will this affect seeking, caching, and future CDN adoption? Is it necessary to give media its own signed URL?
5. Backup for single-machine PG: daily `pg_dump` + media `rsync/restic` — with "only one machine, no second machine", where should backups go to be truly safe?
6. Cross-border access: without ICP filing, for 2–3 personal users, how slow can the first frame get before it counts as abnormal? Are there extremely low-cost (≤$5/month) improvements, or should I just accept it?
7. Rate limiting and brute-force protection: should it live in Next.js middleware, Caddy, or fail2ban? Is an in-memory counter enough under a single process?
8. Prisma migrating from SQLite to PG: `schema.prisma` currently uses `String` to simulate enums — should production switch directly to native `enum`? Should migrations use `migrate dev` to generate history, or `migrate deploy` to align directly?

## 8. What I want you to answer

In this order, and for each item give "conclusion + reasoning + cost + trigger condition":

1. Among the 8 questions above, which are real problems and which am I overthinking.
2. The single thing you think should be done first (pick only one), and why not the others.
3. Any failure modes I missed (especially: data loss, being scanned, account theft, migration corrupting the database).
4. At the scale of "one maintainer, 2–3 users", does my tech stack have anything obviously over-engineered or obviously under-engineered.

## 9. Boundaries when answering

- Do not suggest "managed cloud hosting, buying a CDN, splitting into microservices, or going Kubernetes" — schemes mismatched to the scale — unless you can quantify the specific problem they solve.
- Do not suggest ICP filing, app store listing, commercialization, or opening registration.
- Where uncertain, say "depends on X" directly; do not fabricate performance numbers; if you give numbers, state the source or the basis for the estimate.

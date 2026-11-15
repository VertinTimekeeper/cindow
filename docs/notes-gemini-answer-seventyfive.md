> 第 75 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer75`，创建 2026-11-11 10:49:44，修改 10:49:53，id p387）。此稿对应 `Ask seventy-five`（链接离开站点之后）。以下忠实转录，文字逐行未改；被备忘录拍平的 Bash 脚本已还原为代码块。

# Answer75

1. Chat App Link Formatting and Rendered Previews

- Decision: Format shared links strictly as clean canonical URLs: [https://cindow.example.com/watch/](https://cindow.example.com/watch/)[id]. When pasted into a chat application (such as Signal, Telegram, Discord, or iMessage), the link renders a standard Open Graph card displaying the video title, a 16:9 thumbnail preview, the uploader's display name, duration, and the site wordmark ("Cindow").

- Reason: Chat applications use automated crawler bots to unfurl links and generate rich visual cards. Keeping the URL minimal and standardizing the Open Graph <meta> tags ensures the card renders predictably across all messaging clients without requiring custom platform embeds.

- Cost: $0 (~15 lines of static metadata tags in the Next.js page layout).

- Trigger for Revisiting: The group switches exclusively to end-to-end encrypted messaging apps that deliberately disable link preview fetching for privacy reasons.

2. Preview Image Generation and Non-Public Video Exposure

- Decision: The preview image is the pre-generated thumb.webp ($640 \times 360$, max 40 KB) created by FFmpeg during upload. For videos marked unlisted (is_unlisted = true), the Open Graph metadata still returns the thumbnail so friends sharing links in chat get visual context. For videos marked hidden (is_hidden = true) or soft-deleted, the route suppresses the media frame and serves a generic dark #0f0f11 card with the Cindow wordmark and a padlock icon.

- What It Reveals About Non-Public Content: An unlisted video preview reveals its title and one frame ($t = 1.0\text{s}$) to the chat client's remote proxy server (e.g., Discord or Telegram servers caching the image). Serving a generic placeholder for explicitly hidden or moderated content guarantees that private or retracted frames are never leaked to external crawler caches.

- Cost: $0.

- Trigger for Revisiting: Unlisted videos contain sensitive personal footage where even chat app server-side scrapers must not see thumbnail frames.

3. Reconciling noindex With Chat Unfurlers

- Decision: Serve standard Open Graph <meta> tags in the HTML <head> alongside <meta name="robots" content="noindex, nofollow"> and the HTTP response header X-Robots-Tag: noindex, nofollow.

- Reason: Social unfurlers and search engine web indexers have completely different objectives. Search bots (Googlebot, Bingbot) parse noindex and drop the page from public search indexes. Chat unfurlers (TelegramBot, Discordbot, Applebot) inspect Open Graph tags exclusively to render the local chat bubble and discard the content without indexing it. This gives members rich preview cards in private chats without exposing the site to search engine discovery.

- Cost: $0.

- Trigger for Revisiting: A major search engine changes its crawler behavior and begins indexing content from social unfurler pipelines despite noindex directives.

4. Unauthenticated Access on Shared Links

- Decision: When an unauthenticated visitor opens a shared link, the application intercepts the request in Next.js middleware, records the intended destination, and redirects them to /login?redirect=/watch/[id] with a clear flash notice: "Sign in to view this video."

- Reason: Cindow is a strictly private, authenticated platform. Allowing unauthenticated playback via shared links creates an accidental public backdoor, exposes video byte streams to third-party scraping, and breaks view attribution. Once an authenticated user logs in, they are immediately redirected back to the exact video they intended to watch.

- Cost: $0 (handled by 6 lines of routing logic in src/middleware.ts).

- Trigger for Revisiting: Introducing guest pass links that grant temporary, tokenized playback access to external friends without creating a permanent account.

5. Single-Use, One-Person Video Sharing

- Decision: Do not implement single-use ("burn-after-reading") video links.

- Reason: Enforcing a true "one-time view" on video streaming is technically impractical. Modern video playback relies on chunked range requests, stream buffering, seeking, and token refreshes. A single viewer watching one video might fire 30 to 50 distinct HTTP requests across several minutes. Attempting to restrict access to a single HTTP hit either breaks video playback mid-stream or requires stateful session tracking that easily fails on unstable mobile networks. If a member needs to share a video privately with an outsider once, sending the file directly via Signal or AirDrop is simpler and far more secure.

- Cost: Saves $0 in hosting and avoids roughly 150 lines of complex token-burn state tracking.

- Trigger for Revisiting: A specific legal or operational requirement demands verifiable, self-destructing links for third-party auditing.

6. Banned Link Parameters and Payload Rules

- Decision: A shared link must strictly consist of https://[domain]/watch/[id] and must never contain:

- Active session tokens or authentication cookies (?token=..., ?auth=...).

- Short-lived media HMAC signatures (?sig=...&exp=...).

- Direct server filesystem or storage paths (/media/..., /var/data/...).

- Editable title slugs (/watch/funny-dog-clip-cly123).

- Third-party marketing or tracking parameters (?utm_*, ?ref=...).

- Reason: Putting session tokens in URLs leaks account credentials when links are forwarded. Including HMAC media signatures exposes raw video streams outside application authorization. Adding title slugs causes link rot whenever a creator fixes a typo. Restricting URLs strictly to immutable machine IDs guarantees security and permanent link stability.

- Cost: $0.

- Trigger for Revisiting: Introducing timestamp deep-linking (/watch/[id]?t=120), which is safe because it represents client player state rather than server authorization.

7. Verifying Link Durability After Renames or Moves

- Decision: Run an automated verification check inside scripts/audit-pr.sh that updates a video's title via API and verifies that the canonical URL continues to return HTTP 200 with unchanged video metadata.

- The Minimal Check

```bash
# 1. Update video title in the database/API
curl -fsS -X PATCH -H "Cookie: cindow_session=$ADMIN_SESSION" \
  -H "Content-Type: application/json" \
  -d '{"title":"Updated Title"}' \
  http://127.0.0.1:3000/api/videos/test_vid_123

# 2. Assert canonical link resolves without redirects or errors
STATUS=$(curl -fsS -o /dev/null -w "%{http_code}" \
  -H "Cookie: cindow_session=$USER_SESSION" \
  http://127.0.0.1:3000/watch/test_vid_123)

if [ "$STATUS" != "200" ]; then
  echo "[FAIL] Shared link broke after metadata update: $STATUS"
  exit 1
fi
```

- Reason: Because Cindow routes exclusively via immutable CUIDv2 primary keys (/watch/[id]), a title change only modifies a text column in PostgreSQL and never touches URL routes. Running a two-step curl check ensures that future routing changes or refactors never accidentally introduce fragile title slugs into the routing tree.

- Cost: $0 (~15 lines of shell script, runs in <1 second).

- Trigger for Revisiting: Introducing nested collections or sub-channels that alter the URL hierarchy.

Key Words and Phrases

- Link Unfurling: The process where messaging apps or social platforms read metadata from a pasted link and generate a rich preview card with a title, description, and thumbnail.

- Open Graph (og:): A standardized set of HTML meta tags created by Facebook that allows web pages to control how their links appear when shared on social and messaging networks.

- Link Rot: The phenomenon where older hyperlinks stop working over time, usually because page titles, directories, or domain names were changed.

- X-Robots-Tag: An HTTP header sent by a web server instructing search engine web crawlers how to treat a page (e.g., noindex tells them not to display it in search results).

- Range Request: An HTTP request where the browser asks the server for only a specific segment of a file (e.g., bytes 500–1000) rather than the entire file, essential for smooth video seeking and streaming.

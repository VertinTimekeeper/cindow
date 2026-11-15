> 第 23 轮 Gemini 回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer23`，创建 2026-11-11 07:08:33，修改 07:08:39，id p268）。按正文内容对齐 `Ask twenty-three` 的 7 问（CSP、弹幕注入、签名泄漏、ACME、PostgreSQL 16 升级、倍速与弹幕时钟、未注册站可见性）。同一正文另存为 `Answer24`（p270，07:10:26），见 `notes-gemini-answer-twentyfour.md`。以下为正文忠实转录；被拍平的 CSP 串、Caddy 配置、CSP 头、正则、SQL 与脚本已还原为代码块，文字逐行未改。

# Answer23

## 1. Content Security Policy (CSP)

- **Decision:** Emit a static CSP header directly from Caddy for all responses, using `'unsafe-inline'` for scripts and styles initially rather than nonces. Wire strict nonces into Next.js middleware only if you later introduce third-party analytics or external embeds.
- **Reason:** Next.js App Router dynamic inline bootstrap scripts and Tailwind inject inline style chunks and scripts during hydration. Implementing per-request nonces requires wrapping every request in Next.js middleware, reading `x-nonce` across layout components, and disabling Caddy-level response caching. In a closed 2–3 user monolith with zero third-party scripts, nonces add complexity for negligible gain.
- **Directives That Break First:**
  - `media-src`: Omitting `blob:` breaks custom video player buffer pipelines (`URL.createObjectURL`).
  - `connect-src`: Omitting `'self'` breaks the Server-Sent Events stream (`/api/videos/[id]/status/stream`) and `fetch` range/token probes.
  - `style-src`: Omitting `'unsafe-inline'` instantly strips Tailwind styling and UI skeletons during SSR.
- **Smallest Production Policy (Caddyfile):**

```caddy
header Content-Security-Policy "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self';"
```

- **Line to Add Only After Testing:**

`upgrade-insecure-requests;` (Leave this commented out until you verify your local development and staging environments do not throw mixed-content errors when testing over raw HTTP).

- **Cost:** $0 (1 header line in `Caddyfile`).
- **Trigger for Revisiting:** Adding external script dependencies, third-party embeds, or public user-submitted rich media.

## 2. Injection Paths in Plain-Text Comments and Danmaku

- **Decision:** Treat comments and danmaku strictly as plain text strings rendered exclusively as native React text children (`<span>{comment.text}</span>`). Ban SVG uploads entirely, and validate user avatar URLs against a strict whitelist regex.
- **Reason:** React automatically HTML-entity-encodes dynamic values inside JSX text nodes, eliminating standard `<script>alert(1)</script>` HTML injection. However, dynamic property evaluation inside attributes bypasses this escaping.
- **Remaining Injection Paths Outside React Escaping:**
  1. *URI Pseudo-Protocols in Links:* Rendering dynamic URLs in anchors (`<a href={userLink}>`) allows `javascript:alert(1)` execution when clicked.
  2. *SVG Uploads as Active Documents:* If an avatar or thumbnail upload accepts `.svg`, an attacker can embed `<script>` or `<svg onload="...">` directly inside the XML payload. When loaded directly in a browser tab, it executes within your origin.
  3. *Reflected Query Parameters in DOM APIs:* Reading search parameters (e.g., `new URLSearchParams(window.location.search).get('q')`) and manually assigning them to `document.title`, `window.location.href`, or an unescaped DOM sink.
  4. *Unsanitized `dangerouslySetInnerHTML`:* Attempting to highlight search keywords by splicing raw HTML tags around matching text.
- **The Single High-ROI Check:**

**Enforce strict image format validation and URL protocol assertions.**

1. Reject all image uploads that are not binary raster files (magic-byte check for JPEG, PNG, or WebP; reject SVG at upload time).
2. Run every user-supplied URL (e.g., profile links) through this regex:

```typescript
const isSafeUrl = /^(https?:\/\/|\/)[^\s/$.?#].[^\s]*$/i.test(inputUrl);
```

- **Cost:** Low ($0, ~10 lines of validation logic).
- **Trigger for Revisiting:** Introducing Markdown support or rich-text comment formatting.

## 3. Media URL Signature Exposure and Log Redaction

- **Decision:** Strip query parameters from Caddy access logs, set `Referrer-Policy: no-referrer` on the watch page, and avoid logging full request URIs in internal application error handlers.
- **Reason:** Media URLs carry `?expires=...&sig=...`. While these signatures naturally expire within 4–5 hours due to quantization, leaking them to third parties or writing them to plain-text server disks exposes an authorized access window.
- **Where Signatures End Up:**
  - *Caddy Access Logs:* Caddy logs the raw request URI (`/api/media/{id}?expires=...&sig=...`) to `/var/log/caddy/access.log`.
  - *Outgoing `Referer` Headers:* If a watch page embeds an external image, script, or outbound link, the browser sends the current URL including query strings to the external host.
  - *Application Traces:* Node.js unhandled promise rejections or Axios/fetch errors printing full request URLs to `stdout`.
  - *Browser History / Local Storage:* Browser navigation bars and DevTools network logs.
- **Caddy Log Redaction Rule:**

Configure Caddy's logger to use the `transform` filter to strip query parameters from access logs:

```caddy
log {
    output file /var/log/caddy/access.log {
        roll_size 10MiB
        roll_keep 3
    }
    format filter {
        wrap json
        fields {
            uri query replace [a-zA-Z0-9_=-]+ [REDACTED]
        }
    }
}
```

- **Header Rule (Watch Page Layout):**

Add `Referrer-Policy: no-referrer` to ensure outgoing navigations or asset loads never transmit query signatures.

- **Cost:** $0.
- **Trigger for Revisiting:** Ingesting access logs into external log analysis platforms.

## 4. ACME Certificate Failures

- **Decision:** Rely on Caddy's automated Let's Encrypt renewal while monitoring certificate expiration externally via a weekly curl check. Use standard HTTP-01 challenges, switching to DNS-01 only if port 80 is blocked by your hosting provider.
- **Reason:** Caddy initiates renewal attempts 30 days before a 90-day certificate expires. If renewals fail repeatedly due to rate limits or network issues, the site remains fully operational until the certificate hits its actual expiration date.
- **What an ACME Failure Looks Like from the Outside:**
  - *During the 30-day renewal retry window:* Completely invisible to users. The site serves the existing, valid certificate.
  - *Once expired:* Browsers immediately halt page loads with `NET::ERR_CERT_DATE_INVALID` or `SSL_ERROR_INTERNAL_ERROR_ALERT`. HSTS prevents users from clicking through the warning.
- **Cheapest Reliable External Check:**

Run a single-line cron job once a week from your MacBook that alerts if the certificate has fewer than 14 days of remaining validity:

```bash
echo | openssl s_client -servername cindow.yourdomain.com -connect cindow.yourdomain.com:443 2>/dev/null | openssl x509 -noout -checkend 1209600 || osascript -e 'display alert "TLS Certificate Expiring in <14 days!"'
```

- **HTTP-01 vs. DNS-01 Failure Modes:**
  - *HTTP-01:* Requires port 80 to remain open and route directly to Caddy. If you accidentally misconfigure `ufw`, remove port 80 from `docker-compose.yml`, or if an upstream ISP throttles port 80, ACME validation fails silently.
  - *DNS-01:* Operates entirely through DNS TXT records via provider APIs (e.g., Cloudflare API). It works even if ports 80 and 443 are firewalled, but failure occurs if your API token expires or changes.
- **Cost:** $0.
- **Trigger for Revisiting:** Switching to a hosting provider that firewalls incoming port 80 traffic.

## 5. PostgreSQL Upgrades in Docker Volumes

- **Decision:** Apply minor PostgreSQL releases (e.g., 16.1 to 16.5) by updating the Docker image tag directly. Treat major releases (e.g., 16.x to 17.x) as migrations requiring `pg_dump` and a clean restore.
- **Reason:** PostgreSQL maintains strict on-disk data format compatibility across minor versions within the same major release. Upgrading from 16.1 to 16.5 requires only pulling the new container image. Major version bumps alter the on-disk storage layout.
- **What a Wrong Assumption Does to the Volume:**

If you change `image: postgres:16` to `image: postgres:17` in `docker-compose.yml` and start the container, PostgreSQL detects the version mismatch and exits immediately:

`FATAL: database files are incompatible with server... The data directory was initialized by PostgreSQL version 16, which is not compatible with this version 17.`

The container enters an unrecoverable restart loop. While the underlying files are generally not destroyed immediately, forcing an initdb over that directory will corrupt the volume.

- **Exact Pre-Upgrade Backup Step:**

Before modifying the container tag, create a standalone compressed binary dump:

```bash
docker compose exec -T postgres pg_dump -U postgres -d cindow -Fc > /var/data/cindow/backup/pre_upgrade_$(date +%F).dump
```

- **Cost:** $0.
- **Trigger for Revisiting:** Upgrading across major PostgreSQL releases.

## 6. Playback Speed and the Danmaku Timeline

- **Decision:** Sync danmaku appearance to media time (`video.currentTime`), scale animation scroll duration inversely by `playbackRate`, and store watch progress strictly in unscaled media seconds.
- **Reason:** Danmaku comments are contextually bound to specific video frames (e.g., reacting to a joke delivered at `01:30`). If a video plays at 2x speed, dialogue occurs twice as fast; danmaku must traverse the screen twice as fast to match the pacing and prevent visual clustering.
- **Playback Rate Mechanics:**
  - *Appearance Timing:* Danmaku dispatching checks `video.currentTime`. A comment with `time_sec = 90` renders when `video.currentTime >= 90`, regardless of whether the user reached that second at 1x, 1.5x, or 2x speed.
  - *Scroll Velocity:* Scale the CSS animation duration by the current playback rate:

$$\text{Animation Duration} = \frac{\text{Base Duration (e.g., 5s)}}{\text{video.playbackRate}}$$

At 2x speed, a comment takes 2.5 seconds to cross the screen; at 0.5x speed, it takes 10 seconds.

  - *Safari Event Support:* Safari’s `<video>` implementation reliably fires the standard HTML5 `ratechange` event whenever the playback speed is adjusted.
  - *Stored Progress:* **Never scale stored watch progress.** Store raw `video.currentTime` in `localStorage`. If a user pauses at 05:00 while watching at 2x speed, they are at the 5-minute mark of the video, not the 10-minute mark.
- **Minimal Implementation:**

```typescript
// Listen for speed changes to update danmaku layer CSS variable
videoElement.addEventListener('ratechange', () => {
  const rate = videoElement.playbackRate || 1;
  danmakuContainer.style.setProperty('--scroll-duration', `${5 / rate}s`);
});
```

- **Cost:** Low ($0, ~10 lines of JavaScript).
- **Trigger for Revisiting:** Switching the danmaku rendering engine from DOM nodes to `<canvas>`.

## 7. Unregistered Site Visibility and Scanning Realities

- **Decision:** Emit `X-Robots-Tag: noindex, nofollow`, drop connections to the bare VPS IP address in Caddy, and accept that the domain name is publicly discoverable via Certificate Transparency logs.
- **Reason:** Security through obscurity does not stop automated scanners. Automated bots continuously scan the public IPv4 space and monitor Certificate Transparency logs.
- **Measurable Reduction vs. Illusion:**
  - *Dropping Bare IP Traffic:* **Measurably reduces automated attacks by 95%+.** The vast majority of internet noise consists of automated port scanners hitting raw IPs without SNI headers. Dropping them in Caddy before Next.js processes the request protects server resources:

```caddy
# Caddyfile: Drop bare IP requests
:80, :443 {
    abort
}
```

  - *`noindex` Headers:* **Measurably prevents search engine indexing.** Adding `header X-Robots-Tag "noindex, nofollow"` keeps search engine crawlers from indexing your login page or domain name.
  - *Domain Secrecy via Custom Hostnames:* **An illusion of privacy.** The instant Caddy requests an automated certificate from Let's Encrypt or ZeroSSL, the Certificate Authority publishes your exact domain to public Certificate Transparency (CT) logs. Scanners monitor streams like `certstream` in real time. Within minutes of TLS issuance, bots will issue automated scans against your domain. Closed registration and strong authentication are your only genuine line of defense.
- **Cost:** $0.
- **Trigger for Revisiting:** Purchasing a custom wildcard certificate to obscure specific subdomains within CT logs.

## Key Terms

- **Content Security Policy (CSP):** An HTTP response header that restricts the resources (scripts, styles, media) a browser is allowed to load for a given page, mitigating cross-site scripting (XSS).
- **Certificate Transparency (CT) Logs:** An append-only, publicly auditable ledger of all issued TLS certificates, designed to detect fraudulent certificates but commonly monitored by automated scrapers to discover new domains.
- **HSTS (HTTP Strict Transport Security):** A web security policy mechanism that forces browsers to communicate with a server exclusively over secure HTTPS connections, preventing downgrade attacks.
- **ratechange Event:** A native HTML5 media event fired by `<video>` and `<audio>` elements whenever the `playbackRate` property is modified.
- **Magic Bytes:** The first few bytes of a file's binary header used to reliably identify the true file format regardless of its file extension.

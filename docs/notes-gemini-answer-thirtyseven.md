> 第 37 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer38`，创建 2026-11-11 08:42:46，修改 08:47:17，id p306）。**注意：标题与轮次错位**——本条正文答的是 `Ask thirty-seven`（HSTS/CAA/外部探测/出站邮件/媒体子域/404 与 410/域名兜底），而标题写成了 `Answer38`。归属按正文判定。以下为正文忠实转录，代码块已还原，文字逐行未改（含原件的拼写）。

# Answer38（实为第 37 轮答复）

## 1. HSTS and Preload Policy

- Decision: Send HSTS with a six-month duration (Strict-Transport-Security: max-age=15552000; includeSubDomains), but never submit the domain to the Chrome HSTS Preload list.

- Reason: HSTS protects against protocol downgrade and cookie-hijacking attacks. However, HSTS Preloading is hardcoded directly into the browser engines of Chrome, Safari, and Firefox. If your Let's Encrypt certificate renewal fails, your VPS IP changes, or you need to test local endpoints, a preloaded domain cannot be accessed over plain HTTP under any circumstances. Removing a domain from the global preload list requires submitting a formal removal request and waiting three to six months for downstream browser updates to reach end users. During that window, any certificate mistake renders your site completely dead to all visitors.

- Cost: $0 (one line in Caddyfile).

- Trigger for Revisiting: The platform transitions into a public service subject to strict regulatory compliance standards.

## 2. DNS CAA Records and Authority Lock-in

- Decision: Publish explicit DNS CAA records restricting issuance strictly to Let's Encrypt (letsencrypt.org) and ZeroSSL (zerossl.com).

- Reason: Certificate Authority Authorization (CAA) records prevent rogue or misconfigured CAs from minting fraudulent TLS certificates for your domain. Because Caddy uses Let's Encrypt as its primary ACME provider and automatically falls back to ZeroSSL if Let's Encrypt hits rate limits, whitelisting both guarantees seamless automated issuance while blocking all other commercial CAs.

- Failure Mode When CA Changes: If Caddy is reconfigured to use another ACME endpoint (or if ZeroSSL fails and Caddy attempts an unlisted CA), the target CA is legally required to check your DNS CAA records. It will reject the request with CAA record forbids issuance. Caddy will log ACME renewal errors, and the certificate will expire silently after 90 days.

- Cost: $0 (two DNS resource records at your registrar).

- Trigger for Revisiting: Configuring an internal private ACME server or switching Caddy's default upstream directory.

## 3. External Uptime Monitoring

- Decision: Monitor availability via an external synthetic uptime checker (e.g., Better Stack or UptimeRobot free tier) polling GET [https://cindow.yourdomain.com/api/auth/me](https://cindow.yourdomain.com/api/auth/me) every 5 minutes from multiple geographic regions.

- Reason: A health check running locally on the VPS cannot observe what matters: cross-border routing blackholes, upstream ISP peering cuts, DNS cache poisoning, or edge TLS handshake timeouts. Polling /api/auth/me exercises Caddy, TLS termination, container routing, and the Next.js runtime in a single lightweight probe.

- What Constitutes Failure: Two consecutive non-2xx/3xx/401 responses (e.g., TCP connection timeout $>10\text{ s}$, SSL handshake error, HTTP 502 Bad Gateway, or HTTP 500) from distinct global probe nodes. An HTTP 401 Unauthorized counts as a pass (the application stack is alive and enforcing authentication).

- Cost: $0 (standard free monitoring tier).

- Trigger for Revisiting: Needing inside-out telemetry from mainland China to measure cross-border packet loss and latency directly.

## 4. Outbound Transactional Email

- Decision: Do not add outbound email; keep account recovery 100% manual via the host admin CLI.

- Reason: For two or three people, password resets happen once every few months at most. Integrating transactional email (e.g., Resend, Postmark, or AWS SES) introduces external API keys to manage, billing risks, and account enumeration surfaces.

- What Breaks Without Domain Authentication: If you try to bypass an email API by running a local SMTP daemon (like Postfix) without strict DNS SPF, DKIM, and DMARC alignment, modern receiving mail servers (Gmail, iCloud, QQ Mail) will drop your messages straight into spam or reject them entirely at the SMTP handshake with 550 5.7.1 Unauthenticated email is not accepted.

- Cost: $0.

- Trigger for Revisiting: User count grows beyond personal acquaintances where direct, secure communication channels are unavailable.

## 5. Media Host Topology: Subdomain vs. Path

- Decision: Serve media directly from a sub-path on the primary domain (/api/media/[id]), not from an isolated subdomain (e.g., media.yourdomain.com).

- Reason:

- Signed URLs & CORS: Serving media on the same origin eliminates CORS preflight (OPTIONS) round-trips. On a cross-border connection with 200 ms of latency, an extra preflight request adds 400 ms of pure delay to every video start and range seek.

- Cookie Isolation: Even though the media route ignores cookies and relies exclusively on quantized HMAC tokens (ADR-002), sharing the origin keeps your Content Security Policy clean (media-src 'self') and avoids managing wildcard or multi-SAN TLS certificates.

- Future Caching: Reverse proxies (like Caddy or a future CDN) can route the path /api/media/* to an object storage bucket or local disk cache without requiring cross-domain DNS coordination.

- Cost: $0.

- Trigger for Revisiting: Offloading media delivery to a dedicated third-party CDN or object storage domain (like Cloudflare R2 or Backblaze B2 public buckets).

## 6. Deleted Video HTTP Status: 404 vs. 410

- Decision: Return HTTP 404 Not Found across all client and media endpoints when a video is deleted; do not return HTTP 410 Gone, and never redirect.

- Reason:

- Client vs. Crawler: HTTP 410 informs search engine crawlers that a resource is permanently deleted and should be removed from their index immediately. Because Cindow is closed and emits X-Robots-Tag: noindex, nofollow, public search crawlers are irrelevant.

- Client Handling: The HTML5 <video> element and client fetch calls treat 404 and 410 identically—both trigger an error state. Standardizing on 404 avoids custom route branching and aligns with Next.js's built-in notFound() handler.

- Why Redirects Are Harmful: Redirecting a deleted video URL to the home feed breaks the video player: the <video> element attempts to parse the HTML homepage as an MP4 byte stream, throwing a confusing decode error (MEDIA_ERR_DECODE) instead of signaling that the resource is gone.

- Cost: $0.

- Trigger for Revisiting: Opening the platform to public web indexing where search engine index hygiene becomes a priority.

## 7. Emergency Unreachable Domain Fallback

- Decision: Maintain no automated failover. The honest preparation for two people is holding a secondary spare domain on a different registrar, pointed at the VPS IP address, that can be activated in Caddy within 15 minutes.

- Reason: If the primary domain becomes unreachable due to DNS poisoning or SNI filtering on cross-border routes, automated in-browser failover does not work: the client cannot connect to the server to receive redirect instructions. Building client-side multi-domain retry logic adds unnecessary complexity for two trusted users.

- The Honest Manual Protocol:

- Maintain a $10/year fallback domain (e.g., cindow-backup.com) with its A/AAAA records already pointed at the VPS.

- If the primary domain is blocked, SSH into the VPS (via bare IP or alternative port) and add the fallback domain to Caddyfile:

```caddy
ciondow.yourdomain.com, cindow-backup.com {
    ...
}
```

- Run caddy reload (Caddy provisions a new TLS certificate in seconds).

- Share the updated link with your roommate over a private chat channel (Signal or Telegram).

- Cost: ~$10/year for the reserve domain.

- Trigger for Revisiting: Active network interference targeting the VPS IP address itself rather than just the domain name.

## Key Terms

- HSTS Preload: A mechanism where a domain is permanently hardcoded into major browser source code distributions to enforce HTTPS-only access before the first connection is ever made.

- CAA (Certification Authority Authorization): A DNS record that allows domain owners to specify which Certificate Authorities are authorized to issue certificates for their hostnames.

- Synthetic Monitoring: An external testing approach that simulates real-world client requests from remote probe servers to verify availability, latency, and response status codes.

- SPF / DKIM / DMARC: Email authentication standards that verify sending server identity (SPF), protect message integrity with cryptographic signatures (DKIM), and specify delivery handling rules (DMARC).

- SNI Filtering: A network inspection technique used by firewalls to read the Server Name Indication header during the TLS handshake, allowing them to block access to specific domain names even when the underlying traffic is encrypted.

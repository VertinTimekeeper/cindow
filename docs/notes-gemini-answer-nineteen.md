> 第 19 轮 Gemini 回复（备忘录文件夹 `gemini Answer me` → 笔记标题仅作 `Answer`，创建 2026-11-11 00:09:24；正文内容对应 `Ask nineteen`）。以下为正文忠实转录。
>
> 注：笔记正文第 2 行为用户批注「不知道是哪里复制错了。」，不属于 Gemini 的回答内容。

# Answer

## 1. Performance Budget

- **Decision:** Enforce the following thresholds:
  - *Feed:* TTFB ≤ 350 ms, LCP ≤ 1.8 s, Initial JS ≤ 120 KB (gzipped).
  - *Watch Page:* TTFB ≤ 350 ms, LCP ≤ 2.2 s, Initial JS ≤ 160 KB (gzipped).
- **Measurement:** Run Chrome DevTools with simulated Fast 3G/4G throttling directly against the live VPS IP from an overseas terminal or mainland client, complemented by curl -w "@curl-format.txt" -o /dev/null -s https://... tracking time_starttransfer and time_total.
- **Sacrifice First:** LCP. Physical latency across the border (150–250 ms round-trip time plus TLS negotiation) places a hard physical floor on first paint. TTFB and transferred JavaScript are within your engineering control; do not compromise on them to chase a synthetic LCP score over lossy links.
- **Reason:** Keeping initial JavaScript under 160 KB prevents low-end mobile devices and laptops from stalling during hydration, while a 350 ms TTFB ensures the 1-vCPU server spends no more than 100 ms on server-side rendering before emitting bytes.
- **Cost:** $0.
- **Trigger condition:** Pre-push bundle audit via @next/bundle-analyzer or initial production deploy.

## 2. Player Controls: Custom vs. Native

- **Decision:** Build a 100% custom HTML/CSS player interface. Keep native browser controls disabled (controls={false}) across both desktop and mobile.
- **Reason:** When a custom danmaku layer overlays a <video> tag with native controls enabled, you hit an interaction deadlock:
  - *Click Interception:* If the danmaku layer accepts pointer events, users cannot click the native play bar or scrub the timeline. If you apply pointer-events: none to the danmaku layer, you cannot pause comments on hover, report offensive danmaku, or click danmaku to like them.
  - *Fullscreen Detachment:* On iOS Safari, triggering native fullscreen pulls the raw <video> element into an isolated system-level AVPlayer view, discarding all custom HTML overlays and rendering danmaku invisible.
- **Required Controls & Shortcuts:**
  - *Custom Controls to Build:* Play/pause, seek scrubber, volume/mute, fullscreen toggle, playback speed selector (0.75x–2x), danmaku visibility toggle.
  - *Keyboard Shortcuts:* Space/K (play/pause), J/L (± 5 s seek), Up/Down (± 5% volume), F (fullscreen), M (mute), D (toggle danmaku).
  - *Input Guard (Crucial):*

```ts
if (['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName ?? '')) return;
```

  - This prevents seek shortcuts from firing when typing comments or danmaku.
- **Mobile Behavior:** Double-tap left/right halves to seek (± 10 s), single-tap to toggle control overlay with a 3-second auto-hide timer.
- **Cost:** Medium (~2 days of UI component work).
- **Trigger condition:** Implementing the watch page media player.

## 3. Danmaku Rendering: DOM vs. Canvas

- **Decision:** Render danmaku using DOM elements (<div> with CSS transform: translate3d(...)) up to 100 concurrent on-screen comments. Switch to <canvas> only if concurrent comments consistently exceed 150.
- **Reason:** With 5 tracks and standard 4–5 second roll speeds, 2–3 users will rarely generate more than 15–30 concurrent comments at any given second. Modern browsers GPU-accelerate translate3d transforms smoothly. DOM nodes give you free text stroke styling, crisp scaling across device pixel ratios, and simple click event listeners. Canvas eliminates DOM nodes, but requires implementing custom font metrics, manual hit-testing algorithms for clicks, and high-DPI scaling boilerplate (window.devicePixelRatio).
- **Threshold Where DOM Fails:** > 120 simultaneous moving DOM elements on low-end hardware.
- **Measurement Showing Failure:** Chrome DevTools Performance panel showing frame rates dropping below 50 fps, with "Recalculate Style" and "Layout" phases consuming more than 10 ms of the 16.6 ms frame budget.
- **Cost:** $0.
- **Trigger condition:** Sustained dropped frames or visual stuttering reported on the watch page.

## 4. Largest Kilobyte Contributors and High-ROI Reductions

- **Decision:**
  - *Primary Contributor:* The Next.js client runtime and React DOM framework chunk (~85–110 KB gzipped), followed by barrel-file imports from UI icon libraries and formatting packages.
  - *Change 1 (Best ROI):* Direct path imports for icon libraries. Replace import { Play, Pause } from 'lucide-react' with specific paths or configure experimental.optimizePackageImports: ['lucide-react'] in next.config.js. Slashes 40–80 KB in 5 minutes of work.
  - *Change 2 (Second-Best ROI):* Eliminate external date libraries. Replace packages like moment or dayjs with native browser APIs (Intl.RelativeTimeFormat and Intl.DateTimeFormat). Slashes 20–35 KB in 30 minutes of work.
- **Reason:** Cross-border connections suffer high packet-loss rates. Trimming 70 KB removes multiple TCP round trips during the initial window expansion, accelerating time-to-interactive significantly.
- **Cost:** Low (~40 minutes of refactoring).
- **Trigger condition:** Initial bundle size audit showing first-load JavaScript exceeding 150 KB.

## 5. Route-Level Splitting and Prefetching

- **Decision:** Set prefetch={false} globally on all Next.js <Link> components. Implement prefetching strictly on desktop mouse hover (onMouseEnter) with a 100 ms debounce. Never prefetch video media files or watch page route segments.
- **Reason:** Next.js App Router aggressively prefetches page code whenever a <Link> enters the browser viewport. On a 20-card video feed, default prefetching initiates 20 concurrent HTTP requests for route chunks over a lossy cross-border connection. This saturates the TCP window, spikes server load on your 1-vCPU box, and burns metered mobile data for routes the user may never click. Hover prefetching gives near-instant page transitions without wasted bandwidth.
- **Cost:** Low (~30 minutes to wrap <Link>).
- **Trigger condition:** Implementing navigation links and feed cards.

## 6. Covers and Posters Without a CDN

- **Decision:** Generate WebP images during the ffmpeg transcode pipeline: poster.webp (1280 × 720, quality 80) and thumb.webp (480 × 270, quality 75). Do not generate AVIF.
- **Reason:** ffmpeg has built-in, hardware-efficient libwebp support that generates thumbnails in under 200 ms on a 1-vCPU server. AVIF encoding via libaom-av1 or librav1e is extremely CPU intensive, taking 10 to 30 times longer to compress a single frame, which will peg your single CPU core and starve active video streams. WebP is supported across all modern browsers and cuts file sizes by 35% compared to standard JPEGs.
- **Cost:** $0 (one command inside scripts/worker.ts):

```bash
ffmpeg -ss 00:00:01 -i input.mp4 -vf "scale=480:-1" -vcodec libwebp -quality 75 thumb.webp
```

- **Trigger condition:** Transcoding worker implementation.

## 7. Loading States and Static Shells

- **Decision:** Use React Suspense streaming with CSS-only skeleton layouts (loading.tsx). Do not build an unauthenticated static shell.
- **Reason:** Because your site is entirely login-gated via httpOnly session cookies, serving a static shell from edge storage or Caddy forces a jarring client-side layout flash while client-side JavaScript checks whether the user is logged in. Streaming SSR returns an authentic, session-validated HTML skeleton in the very first TCP packet, painting feed cards and player boundaries immediately while database queries resolve.
- **Cost:** Low (~2 hours of UI skeleton styling).
- **Trigger condition:** Implementing route layouts.

## 8. Monthly Cost Itemization and Growth Projections

- **Decision:** Accept a baseline monthly operational expenditure of ~$5.00 to $6.50 / month.
- **Reason:** Designed for personal scale using lean infrastructure without commercial platform markups.
- **Baseline Itemization (50 GB Media):**
  - VPS (1 vCPU, 1–2 GB RAM, 25 GB SSD - e.g., Hetzner, RackNerd, Linode): $3.50 – $5.00 / month.
  - Domain Name (.com / .net amortized): $1.00 / month ($12/year).
  - Backblaze B2 Storage (50 GB @ $0.006/GB): $0.30 / month.
  - Backblaze B2 Egress (within 3x stored data free allowance): $0.00 / month.
  - Caddy TLS / Certificates: $0.00 / month.
  - Total Baseline: ~$4.80 – $6.30 / month.
- **Growth at 100 GB of Media:**
  - *Line That Grows First:* Local VPS Storage. At 100 GB of media, the default 25–40 GB VPS disk is exhausted. You must attach a 100 GB block storage volume (~$5.00–$10.00/month) or upgrade VPS tiers ($10.00/month). In contrast, Backblaze B2 storage increases by only $0.30/month (to $0.60/month).
  - Total at 100 GB Media: ~$10.50 – $16.50 / month.
- **Cost:** Quantified above.
- **Trigger condition:** Local disk usage crossing 75% capacity.

## 9. Latency Budget and Budget Optimization

- **Decision:**
  - *Budget Allocation (1.00s Total Latency Target):*
    - Network Time: 75% to 85% (750–850 ms: cross-border RTT × 3 for TCP handshake, TLS setup, and packet retransmission over public internet hops).
    - Server Time: 15% to 25% (150–250 ms: Caddy proxying, Next.js page generation, PostgreSQL queries).
  - *Single ≤ $5/Month Improvement:* Provision your VPS with direct AS4837 / AS9929 optimized return routing (e.g., US West Coast San Jose/Los Angeles nodes from specialized providers like BandwagonHost or RackNerd promos), paired with TCP BBR enabled on the host.
- **Reason:** Physical distance and Great Firewall filtering make network hops the dominant bottleneck. Optimizing a database query saves 15 ms; selecting a node with clean China Unicom/Telecom peering saves 200–300 ms and cuts packet drop rates from 15% down to under 3%.
- **Cost:** $0 to $3.00/month (often available at zero extra cost by selecting the optimal data center location during initial VPS checkout).
- **Trigger condition:** Ping latency consistently exceeding 350 ms or video buffering stalls.

## 10. Accessibility and Internationalization

- **Decision:**
  - *Accessibility (a11y):* Implement basic keyboard accessibility (tabindex="0", focus rings via focus-visible:ring, explicit aria-label attributes on icon-only player buttons) and native semantic HTML (<main>, <nav>, <article>). Skip screen-reader live regions (aria-live) for rolling danmaku comments.
  - *Internationalization (i18n):* Build i18n NEVER. Hardcode all UI strings directly in your primary language (e.g., Simplified Chinese).
- **Reason:** This is a private tool built exclusively for you and your roommates. Adding an i18n routing layer (like next-intl) introduces URL prefixes (/[locale]/...), dynamic dictionary fetching, bundle bloat, and maintenance overhead for zero real-world utility. If all active users share the same language, hardcoding text eliminates an entire class of routing and state complexity.
- **Cost:** $0.
- **Trigger condition:** Permanent architecture rule.

## Key Terms

- **Device Pixel Ratio (DPR):** The ratio of physical screen pixels to CSS logical pixels (e.g., Retina displays with DPR 2 or 3), which requires Canvas elements to scale their internal width and height to prevent blurry text rendering.
- **Tree-shaking:** A dead-code elimination technique used by modern bundlers to exclude exported functions or components that are never imported by the application.
- **Anycast DNS:** A networking technique where multiple geographically distributed servers share the same IP address, routing DNS lookups to the closest physical server to minimize query latency.
- **AS4837 / AS9929:** High-performance transit backbone routes operated by China Unicom that offer lower congestion and fewer dropped packets for cross-border traffic compared to standard China Telecom 163 networks.
- **React Suspense Streaming:** A rendering feature where a server sends an initial HTML shell immediately and streams downstream HTML components as asynchronous database queries resolve, avoiding blocking the whole page.

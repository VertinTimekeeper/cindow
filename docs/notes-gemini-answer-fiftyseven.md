> 第 57 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer57`，创建 2026-11-11 09:30:37，修改 09:30:48，id p347）。以下忠实转录，文字逐行未改；色值、字号与 FFmpeg 名词按原样保留。

# Answer57

### 1. Typography Stack, Sizing, and Font Payload

- Decision: Rely 100% on a native system font stack; do not ship custom web fonts.

- Font Stack: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "WenQuanYi Micro Hei", sans-serif

- Sizes & Line Heights:

- Micro / Timestamp / Badge: 12px (line-height: 16px / 1.33)

- Body / Metadata / Comments: 14px (line-height: 20px / 1.43)

- Subheadings / Card Titles: 16px (line-height: 22px / 1.375)

- Section Headers / Studio Headings: 20px (line-height: 26px / 1.3)

- Video Watch Title: 24px (line-height: 30px / 1.25)

- How Many Kilobytes of Font Shipped: 0 KB.

- Reason: Chinese (CJK) web fonts are massive—typically 15 to 30 MB uncompressed due to thousands of ideographs. Dynamic subsetting requires external API dependencies or complex build-time chunking that degrades over dynamic user content. Native OS Chinese fonts (PingFang on Apple, Microsoft YaHei on Windows) are locally rendered, razor-sharp, and eliminate layout shift and font download latency entirely.

- Cost: $0, 0 KB transferred over the wire.

- Trigger for Revisiting: A specific target operating system renders Chinese characters using an illegible or mismatched fallback bitmap font.

### 2. Spacing Scale, Corner Radii, and Enforcement

- Decision: Enforce a strict 4-pixel spacing scale (4px, 8px, 12px, 16px, 24px, 32px, 48px corresponding to Tailwind tokens 1, 2, 3, 4, 6, 8, 12) and a 3-tier radius scale: rounded-sm (4px, badges/tags), rounded-md (8px, cards/inputs/dialogs/player controls), and rounded-full (9999px, avatars/pill toggles). Hold components strictly to this system by banning arbitrary utility values (e.g., p-[7px], rounded-[5px]) in the linter.

- Reason: Ad-hoc margins and random border radii create visual noise and alignment regressions across responsive breakpoints. Locking spacing to standard multiples of 4 removes decision fatigue and keeps visual rhythm consistent across screens.

- Cost: $0 (enforced via a Biome/ESLint rule in scripts/audit-pr.sh).

- Trigger for Revisiting: Layout constraints on compact screens (<320px) require a micro-spacing token (2px) to prevent container clipping.

### 3. Media Asset Dimensions, Formats, and Layout Stability

- Decision: Generate all visual assets exclusively in WebP format via FFmpeg:

- Poster: 1280x720 (max 150 KB, quality 80)

- Thumbnail (Feed Card): 640x360 (max 40 KB, quality 75)

- Avatar: 80x80 (max 5 KB, quality 80)

- The Rule That Prevents Layout Shift: Every image container must specify an explicit CSS aspect-ratio (aspect-video for 16:9 thumbnails, aspect-square for avatars), paired with explicit HTML width and height attributes and a placeholder skeleton background (bg-[#1a1a1e]).

- Reason: Pre-allocating container layout dimensions in CSS reserves space in the browser's render tree before image bytes arrive over the network, guaranteeing a Cumulative Layout Shift (CLS) score of 0.00. WebP delivers 30–40% smaller files than JPEG with universal browser support.

- Cost: $0 (~10 lines of FFmpeg parameters in the transcode worker).

- Trigger for Revisiting: AVIF encoder performance improves enough that 1-vCPU VPS encoding times match WebP without burning excess CPU cycles.

### 4. Icon Architecture and Avoiding Library Bloat

- Decision: Maintain a single handcrafted icon file (src/components/ui/icons.tsx) containing inline, tree-shakeable SVG components for the 14 specific icons needed across the site (Play, Pause, VolumeHigh, VolumeMute, Fullscreen, FullscreenExit, Subtitles, Danmaku, Settings, Upload, Search, Heart, Comment, Close).

- What It Costs to Avoid an Icon Library: Saves 40 to 150 KB of JavaScript bundle weight, at the cost of ~30 minutes of manual SVG cleanup during initial setup.

- Reason: Commercial icon libraries (Lucide, Heroicons, FontAwesome) introduce barrel files, sub-dependency bloat, and tree-shaking leaks that easily consume 30–50% of the platform’s strict 120 KB First Load JS budget. 14 inlined SVG paths compile down to under 2.5 KB of minified code, require zero external dependencies, and allow direct color control via CSS currentColor.

- Cost: $0 (~2.5 KB total uncompressed code).

- Trigger for Revisiting: Total unique icons across the application exceed 40, making manual SVG file maintenance inefficient.

### 5. Dark Theme Architecture and Retrofit Costs

- Decision: Build the platform as Dark-Theme-Only from Day One. Do not implement light mode styles, theme toggles, or runtime color-scheme listeners.

- What It Costs to Add One Later: Roughly 8 to 12 hours of refactoring work: auditing every hardcoded color, abstracting them into semantic CSS variables (--bg-canvas, --text-primary), resolving contrast ratios for both states, storing preferences in cookies to prevent Flash of Unstyled Content (FOUC), and doubling UI regression testing overhead.

- Reason: A video platform is an entertainment consumption environment where a dark palette maximizes contrast for video frames, limits eye strain in low-light rooms, and reduces power draw on OLED displays. Launching dark-mode-only eliminates theme-switching complexity, avoids FOUC entirely, and keeps CSS payloads small.

- Cost: $0 now; saves ~12 hours of dual-theme maintenance.

- Trigger for Revisiting: A regular user with visual impairments (such as astigmatism) explicitly requests light mode to reduce halation effects while reading comments.

### 6. Color System, Neutral Greys, and Accent Restraints

- Decision: Restrict the color palette to exactly four neutral greys and one accent color (#3b82f6, Blue-500):

- Canvas / Deep Background: #0f0f11

- Surface / Card / Input Fill: #1a1a1e

- Border / Subtle Dividers: #2e2e34

- Text Secondary / Muted Metadata: #94949e (passes WCAG 2.1 AA 4.5:1 contrast against #0f0f11)

- Text Primary: #f4f4f6 (Off-white)

- Single Accent: #3b82f6 (Electric Blue)

- Where the Accent Color Is Permitted: Strictly restricted to active interactive states: the video scrubber played-range bar, keyboard focus rings (outline), active tab/filter chips, and the primary form submit button. It is strictly forbidden on static card surfaces, plain text, headers, or decorative borders.

- Reason: Uncontrolled color palettes create visual muddiness and distract from video content. Restricting the accent color solely to actionable elements establishes an intuitive UI contract: if an element is blue, it is either actively focused, playing, or interactive.

- Cost: $0.

- Trigger for Revisiting: Introducing destructive states (e.g., an account deletion button or strike warning) that require an accessible red alert token (#ef4444).

### 7. Core Component Primitives and Extensibility Rules

- Decision: Build the entire platform from a foundational kit of six primitive components:

- Button (variants: primary, ghost, icon)

- Input / Textarea (with accessible focus and error rings)

- Card (standard container for feed items and upload panes)

- Badge (compact container for timestamps, tags, and status pills)

- Modal (accessible wrapper over native HTML <dialog>)

- Skeleton (aspect-ratio-locked placeholder box)

- What Happens When a Page Needs One More: The developer or model is strictly barred from styling one-off ad-hoc primitives inline or installing third-party UI libraries. The new component must be extracted into src/components/ui/, pass keyboard focus and contrast audits in scripts/audit-pr.sh, and be merged into the shared component directory before the dependent page can merge.

- Reason: Ad-hoc inline implementations lead to mismatched focus styles, inconsistent padding, and duplicate code across pages. Enforcing centralized component extraction keeps the design system coherent and accessible across the entire application.

- Cost: $0.

- Trigger for Revisiting: Feature additions demand advanced composite UI widgets (such as a multi-tiered dropdown menu or a split-pane layout).

### Key Terms

- System Font Stack: A CSS font-family declaration that references pre-installed operating system fonts instead of downloading external font files, eliminating network latency and font payload bloat.

- Cumulative Layout Shift (CLS): A performance metric that measures unexpected layout movements of visual elements during page load, prevented by pre-allocating exact container dimensions in CSS.

- Barrel File: A code file (often index.ts) that re-exports multiple modules from a single entry point, which can accidentally defeat tree-shaking and bloat JavaScript bundles if misconfigured.

- Flash of Unstyled Content (FOUC): An awkward visual artifact where a web page briefly renders in default browser styles or the wrong theme before custom stylesheets or theme scripts finish executing.

- Semantic Color Token: A design token named according to its functional role (e.g., --bg-surface, --focus-ring) rather than its literal color (e.g., dark-grey, blue), making design updates structured and maintainable.

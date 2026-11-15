> 第 53 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer53`，创建 2026-11-11 09:19:07，修改 09:19:15，id p338）。以下忠实转录，文字逐行未改；LaTeX 记号与 CSS 片段按原样保留。

# Answer53

### 1. Baseline Device and Browser Support Boundaries

- Decision: Support iOS Safari 15+ (down to iPhone SE 1st gen, 320px viewport width) and desktop Chrome 100+, Firefox 100+, and Safari 15+ (targeting the ES2020 JavaScript baseline).

- What a Visitor Below That Line Sees: Browsers lacking ES2020 or modern CSS flexbox/grid support fail gracefully to a server-rendered static HTML shell. A native <noscript> and CSS feature-query banner (@supports not (display: grid)) renders at the very top of the page: "Your browser is out of date and cannot stream video. Please update your browser to continue." Client hydration does not execute, avoiding broken runtime scripts.

- Reason: Polyfilling older JavaScript runtimes (pre-ES2020 syntax, legacy WebCrypto, or legacy Streams APIs) balloons client bundles well beyond the strict 120 KB gzip ceiling. Setting the hardware floor at 320px covers compact mobile viewports without requiring fluid typography libraries.

- Cost: $0.

- Trigger for Revisiting: A member of your small group is forced to use an older legacy operating system that cannot install modern browser updates.

### 2. Keyboard Navigation and Focus Management

- Decision: Map standard media hotkeys directly to the player container (Space/k for play/pause, j/l for $-10\text{s}/+10\text{s}$, Left/Right for $-5\text{s}/+5\text{s}$, Up/Down for volume $\pm 10\%$, m for mute, f for fullscreen, c for subtitles, d for danmaku). Tabbing into the player lands focus on the root container, keeps player controls visible via :focus-within, and applies a high-contrast focus ring: outline: 2px solid #3b82f6; outline-offset: 2px;.

- Reason: Custom video players often trap focus or hide controls on mouse idle, making playback impossible for keyboard-only users. Aligning hotkeys with YouTube standards respects established muscle memory, and using an offset blue outline ensures interactive elements remain visible against dark video frames.

- Cost: $0 (~40 lines of event listener logic in src/components/player/video-player.tsx).

- Trigger for Revisiting: Adding complex timeline chapter markers or frame-by-frame scrubbing that requires an expanded keyboard shortcut scheme.

### 3. Screen Reader Experience and Landmark Labeling

- Decision: Structure the watch page using native semantic HTML5 landmark tags (<main>, <header>, <nav>, <aside>), label every icon button with dynamic, state-aware aria-label attributes (e.g., aria-label="Play video (k)" toggling to aria-label="Pause video (k)"), and hide the floating danmaku canvas completely from assistive technologies using aria-hidden="true".

- Minimum Labeling Inventory:

- Video Element: aria-label={video.title}

- Timeline Scrubber: role="slider", aria-valuenow={currentTime}, aria-valuemin="0", aria-valuemax={duration}, aria-valuetext={formattedTime}

- Icon Buttons: Explicit aria-label strings on play/pause, mute, quality selector, caption toggle, and fullscreen buttons.

- Reason: Icon-only SVG buttons read as unlabelled clicks to assistive tools unless explicitly assigned names. Floating danmaku comments moving across the screen produce overwhelming audio clutter if exposed to screen readers; marking the canvas with aria-hidden="true" prevents visual novelty from destroying auditory navigation.

- Cost: $0 (~15 aria attributes across player controls).

- Trigger for Revisiting: A user relies primarily on a screen reader and requests live spoken danmaku announcements or real-time audio descriptions.

### 4. Subtitle and Danmaku Visual Separation

- Decision: Anchor WebVTT subtitles strictly to the bottom third of the video frame rendered inside a high-contrast container (background: rgba(0, 0, 0, 0.85); color: #ffffff;), and clamp scrolling danmaku bullet tracks strictly to the top 50% of the video canvas.

- Reason: Danmaku flies across the screen at variable speeds. When comments scroll across the bottom of the frame, they collide with subtitles, making text illegible for viewers with low vision, slow reading speeds, or cognitive processing constraints. Reserving the bottom half exclusively for subtitles guarantees a clear reading lane.

- Cost: $0 (one coordinate-clamping boundary in DanmakuOverlay.ts).

- Trigger for Revisiting: Users request customizable danmaku display lanes (e.g., full-screen overlay mode vs. top-half mode).

### 5. Contrast Ratios and Typography Floors

- Decision: Enforce WCAG 2.1 AA standards: minimum 4.5:1 contrast ratio for normal text, 3:1 for large headings and active interactive borders, and an absolute minimum font size of 12px (0.75rem) for timestamps/tags, with 14px (0.875rem) for standard body text.

- Where It Is Checked: Enforced statically during the build pipeline via a Tailwind lint plugin and audited locally before deployment using Lighthouse CLI inside scripts/audit-perf.sh.

- Reason: Dark-mode video platforms often slip into low-contrast grey-on-black color choices (#666666 text on #121212 backgrounds), which causes severe eye strain and becomes unreadable under bright ambient light. Restricting color tokens in tailwind.config.ts prevents low-contrast combinations from entering the codebase.

- Cost: $0.

- Trigger for Revisiting: Introducing user-customizable color themes or a high-contrast light mode.

### 6. Reduced Motion Preferences and Autoplay Policies

- Decision:

- Reduced Motion (prefers-reduced-motion: reduce): Detect the system flag via CSS and JavaScript. When enabled, disable the scrolling danmaku canvas entirely and display incoming danmaku as a static, chronological text log in a side drawer. Disable smooth view transitions and animated modal scale-ups.

- Autoplay Restrictions: Never attempt unmuted autoplay. Default to muted = true if autoplay is triggered, or leave the player paused on the WebP poster image with a prominent play button if the browser rejects programmatic playback.

- Reason: Rapid lateral text animations induce vestibular dizziness, motion sickness, and cognitive fatigue in users sensitive to motion. Browsers routinely reject unmuted autoplay with unhandled NotAllowedError exceptions; handling playback states defensively prevents broken media player state machines.

- Cost: Low ($0, ~25 lines of CSS and hook logic).

- Trigger for Revisiting: Adding an in-app toggle that allows users to override system motion preferences specifically for video playback.

### 7. The Minimal Accessibility Verification Pass

- Decision: Run a 3-minute, mouse-free keyboard navigation check on the Watch page before every production deployment.

- The Routine:

- Unplug or disable the mouse/trackpad.

- Tab into the browser window and navigate from the navigation bar to the video player.

- Confirm the blue focus ring is visible on every focused element.

- Press Space to play, Right Arrow to seek forward, c to toggle captions, and m to toggle mute.

- Tab down to the comment box, type a test comment, and submit using keyboard controls alone.

- Verify that focus is never lost to a hidden background container.

- When It Runs: Locally on the developer workstation during the manual pre-deploy smoke test.

- Reason: Automated accessibility scanners catch missing HTML attributes, but completely miss logical keyboard traps, tab order regressions, and invisible focus rings. A three-minute manual tab pass catches the vast majority of real-world operational blockers.

- Cost: 3 minutes per release.

- Trigger for Revisiting: Introducing complex multi-step modal dialogs or nested drawer navigation menus.

### Key Terms

- Landmark Elements: Semantic HTML5 tags (such as <main>, <nav>, <aside>, and <header>) used by screen readers to navigate directly between major structural sections of a web page.

- :focus-within: A CSS pseudo-class that applies styles to an element when either that element itself or any of its child elements receives keyboard focus.

- aria-hidden="true": An accessibility attribute that completely hides an element and its children from the assistive technology tree while keeping it visually visible on screen.

- Vestibular Disorder: A sensory balance condition where rapid, unexpected visual motion or parallax animations on screen can trigger physical dizziness, nausea, or disorientation.

- Keyboard Trap: A software bug where a user tabbing through elements gets stuck inside an input or container without any way to tab out using keyboard keys alone.

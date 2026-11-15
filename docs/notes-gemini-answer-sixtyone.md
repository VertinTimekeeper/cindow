> 第 61 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer61`，创建 2026-11-11 09:34:26，修改 09:34:32，id p352）。以下忠实转录，文字逐行未改；第 7 问原文中的 `[http://192.168.](http://192.168.)x.x:3000` 系答复本身如此，未作修正。

# Answer61

### 1. The Screen Widths That Matter

- Decision: Optimize explicitly for three viewport widths: 320px (iPhone SE 1st Gen, absolute floor), 390px (iPhone 12–15 standard portrait), and 768px (iPad portrait / desktop breakpoint). Implemented via native Tailwind breakpoint utilities: sm: for tablet enhancements and md: for desktop split-column layouts.

- What the Layout Does Between Them:

- 320px–389px: Single-column layout. Feed cards span full width with 12px horizontal margins. Touch targets enforce a minimum 44x44px hit area, and the player controls collapse into a streamlined single row with a large center play button.

- 390px–767px: Single-column layout. Meta tags and controls expand to accommodate comfortable thumb reach, maintaining identical grid structures while supplying additional text density.

- $\ge$ 768px: Two-column desktop layout: persistent 240px navigation sidebar alongside a main feed, utilizing hover states for scrubber previews and enlarged control hit areas.

- Reason: Mobile traffic spans standard screen widths but suffers most at the 320px floor and the 390px default. Treating 320px as a hard constraint prevents horizontal overflow, clipped text, or squeezed player controls on compact devices.

- Cost: $0.

- Trigger for Revisiting: Analytics show major traffic segments using foldable devices (Galaxy Fold / Pixel Fold) requiring dynamic viewport responsiveness ($<320px$ cover screens).

### 2. Player Behavior in Portrait vs. Landscape

- Decision: In portrait mode, the player is rendered inline within the layout stream at a fixed 16:9 aspect ratio using aspect-video. In landscape mode, the player enters an edge-to-edge fullscreen theater mode using the browser's Fullscreen API (video.requestFullscreen()).

- What Rotates vs. What Does Not:

- Rotates: The video rendering surface, which expands to fill the entire physical viewport.

- Does Not Rotate: The header navigation, comment threads, and page layout—they remain locked in portrait document flow, ensuring comments do not disappear when viewing horizontally.

- Reason: Portrait consumes moderate vertical space while allowing comments and metadata to remain visible. Landscape requires maximum horizontal pixel density for cinematic viewing. Locking the document layout in portrait while expanding the video surface prevents jarring layout shifts and preserves the scroll position when rotating the device back.

- Cost: $0 (~25 lines of CSS media query and viewport listener logic).

- Trigger for Revisiting: Safari omits hardware fullscreen support for embedded video on mobile, making a custom CSS-only theater mode necessary.

### 3. Video Surface Gestures

- Decision: Bind two native touch gestures directly to the video surface: a single tap to toggle play/pause, and a double tap on the left $\text{1/3}$ or right $\text{1/3}$ boundary to seek backward or forward by 10 seconds. Enforce CSS touch-action: manipulation on the player container and restrict gesture handling to the central video area (leaving a 24px padding on left and right edges to allow native browser back-swipe gestures).

- Reason: Competing vertical swipe gestures for volume or brightness require complex custom event interception, often causing accidental page scrolling or breaking text selection. Adopting the exact two-gesture vocabulary native to modern mobile video (tap to pause, double tap sides to seek) respects established muscle memory while guaranteeing browser-native gestures (back-swipe, pull-to-refresh) operate unimpeded.

- Cost: $0 (~20 lines of touch event handling logic).

- Trigger for Revisiting: Users explicitly request pinch-to-zoom on video frames or vertical brightness controls.

### 4. Background Playback and Device Locking

- Decision: Pause playback automatically when the page becomes hidden or the device locks (via document.visibilitychange), unless the user has activated Picture-in-Picture (PiP).

- Reason: A private 2–3 user application is not an audio-only streaming app like Spotify; keeping video running in background state drains battery, consumes mobile data, and violates browser energy efficiency constraints. PiP provides the exact visual context needed for genuine multitasking without background aura drain.

- Cost: $0 (~10 lines of visibility event listener).

- Trigger for Revisiting: The platform introduces audio-only playlists or podcast export features requiring genuine background audio continuity.

### 5. Data Consumption and Metered Networks

- Decision: Encode video at exactly two bitrates: 720p at 1.6 Mbps and 480p at 600 kbps. One minute of playback consumes 12 MB at 720p and 4.5 MB at 480p. On metered connections (detected via navigator.connection.saveData or effectiveType === '3g' or '2g'), default to the 480p stream, set preload="none", and display a datasaver badge.

- Reason: At 600 kbps, one minute costs under 5 MB, making extended viewing feasible on a limited cellular plan. Dropping to 480p on metered links protects mobile plans from rapid exhaustion while maintaining continuous playback.

- Cost: $0.

- Trigger for Revisiting: Mobile carriers introduce traffic-triggered throttling below 480p sustaining bitrates.

### 6. Mobile Upload Flow and Background Interruption

- Decision: Upload via native HTML <input type="file" accept="video/mp4,video/quicktime">, process in serial 5 MB chunks to /api/upload/chunk, persist chunk progress and a resume token in localStorage, and resume automatically on page load by querying /api/upload/status.

- Reason: Mobile Safari terminates execution context (or suspends the network socket) the moment the tab backgrounds or the screen locks. Chunked 5 MB uploads ensure that no more than 5 MB is in-flight when the OS suspends the network layer. Persisting chunk counts in localStorage allows resumption without forcing a 200 MB re-upload.

- Cost: $0.

- Trigger for Revisiting: Native iOS/Android background upload APIs become universally available in mobile browsers.

### 7. The Real Device Verification Check

- Decision: Run a 3-minute physical iPhone Safari smoke test before deploying any changes to the player component, touch event handlers, or upload pipeline.

- The Checklist:

- Open the local development IP ([http://192.168.](http://192.168.)x.x:3000) on an iPhone running mobile Safari.

- Tap the video to confirm play/pause toggles without a 300ms delay.

- Double tap the right screen edge to confirm forward seeking works.

- Rotate to landscape and verify edge-to-fullscreen engagement.

- Background Safari (swipe home), then return and verify playback pauses and resumes correctly.

- Reason: Desktop browser DevTools mobile emulation cannot reproduce iOS Safari's WebKit-specific quirks: dynamic viewport toolbar sizing, rubber-band scrolling, and strict touch event interception. A 3-minute physical device pass catches 90% of real-world mobile regressions before they are discovered on the production site.

- Cost: 3 minutes per deployment.

- Trigger for Revisiting: The number of supported mobile platforms expands to multiple Android vendor browsers requiring equivalent device checks.

### Key Terms

- Viewport Floor: The smallest supported screen width (320px) that must render without horizontal overflow, text clipping, or unclickable controls.

- Edge-to-Edge Fullscreen: A viewing mode where the video element expands to occupy the entire physical screen, masking browser chrome and system status bars.

- Touch Action: A CSS property (touch-action) that instructs the browser which default touch behaviors (scrolling, pinch-zoom) to permit or disable on an element.

- Metered Connection: A mobile network or data plan where data consumption carries a direct cost or quota, detected via the Network Information API.

- Resume Token: A persistent identifier stored on the client that allows an interrupted multi-chunk upload to resume from the last successfully committed byte offset.

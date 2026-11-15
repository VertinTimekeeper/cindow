> 第 64 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer64`，创建 2026-11-11 09:38:24，修改 09:38:32，id p359）。此稿承接第 55 轮（首页与冷启动），系换问法重发后的首次作答。以下忠实转录，文字逐行未改。

# Answer64

1. Above-the-Fold Layout and the Carousel Replacement

- Decision: Keep the above-the-fold layout stripped to a minimal top navigation bar (site wordmark, upload shortcut button, and user avatar), followed immediately by a single, balanced 3-column card grid containing the three videos. Nothing replaces the carousel—the space is reclaimed entirely by moving the actual video grid directly to the top of the viewport.

- Reason: Carousels on a private site with three items are pure visual filler. They introduce unnecessary client JavaScript, increase Layout Shift, and force the viewer to click through slides just to discover content that fits cleanly on a single screen. Placing the cards directly under the navigation bar lets the viewer see the entire catalog the millisecond the page renders.

- Cost: $0.

- Trigger for Revisiting: The catalog grows to include featured seasonal compilations or curated series requiring a dedicated hero banner.

2. Ranked Lists vs. Chronological Reality

- Decision: No ranked list exists. In its place stands a flat chronological feed sorted strictly by publication date (ORDER BY created_at DESC).

- Reason: Ranking algorithms (view counts, time-decay gravity formulas, engagement weights) produce absurd results on a tiny dataset. If two people watch one video twice, an algorithm crowns it "Trending," while the other two look abandoned. A reverse-chronological list is honest, predictable, and communicates what actually matters among friends: what was uploaded most recently.

- Cost: $0 (served directly by the primary composite index).

- Trigger for Revisiting: The active catalog exceeds 30 videos and older content needs algorithmic rediscovery.

3. Section Architecture and Justification

- Decision: Limit the homepage to two structured sections:

- "Continue Watching" (Top Shelf, Conditional): Resumes an in-progress video immediately without forcing the viewer to hunt through the catalog or remember their timestamp.

- "Latest Uploads" (Primary Grid): Displays all published videos in reverse-chronological order so returning users immediately see new additions.

- Reason: With three videos, dividing content into multiple shelves (e.g., "Trending," "Popular," "Recommended") creates duplicate entries and empty containers. Two functional shelves address the only two user intents that exist on visit: continuing an unfinished watch or checking out new footage.

- Cost: $0.

- Trigger for Revisiting: Users begin grouping videos into explicit multi-part series or thematic playlists.

4. Zero-State Handling for Empty Sections

- Decision: If a section has no eligible records to display, it returns null and renders zero HTML markup. Only if the entire database contains zero videos does the page render a single, centered utility card: "No videos yet. Ready to upload?" paired with an upload button leading to /studio.

- Reason: Rendering section headers with empty gray boxes or placeholder labels like "Nothing here yet" makes the platform feel broken or neglected. Omitting empty shelves entirely keeps the interface dense and functional. When the site is completely bare, a simple centered prompt confirms the application is running normally and points to the next action.

- Cost: $0 (a basic conditional check in the React Server Component).

- Trigger for Revisiting: Opening registration to external guests who require an introductory onboarding guide.

5. Visibility Lifecycles Without Algorithms

- Decision: A new video becomes visible instantly by claiming index 0 (top-left slot) of the primary grid the moment its transcode status flips to COMPLETED. It stops being visible on the initial screen only when enough newer uploads push it past the bottom viewport boundary, or if an administrator marks it as soft-deleted (is_deleted = true), unlisted (is_unlisted = true), or hidden (is_hidden = true).

- Reason: A pure Last-In, First-Out (LIFO) model requires no background scoring cron jobs, introduces no caching invalidation lag, and gives the uploader immediate visual confirmation that their file is live.

- Cost: $0.

- Trigger for Revisiting: Upload velocity increases to where unwatched videos slide below the fold before the other user gets a chance to see them.

6. The "Watched Everything" State

- Decision: When a user has watched all three videos, the "Continue Watching" shelf omits itself, while the primary grid displays all three cards with a subtle, solid blue progress bar along the bottom of the thumbnail indicating 100% completion (or a discrete "Watched" badge).

- Reason: Hiding watched videos would wipe the homepage clean and make the site look empty. Showing the completed cards with a finished progress indicator acknowledges the user's progress while keeping the library accessible for re-watching or reading new comments.

- Cost: $0 (~5 lines of CSS and metadata comparison).

- Trigger for Revisiting: A user explicitly requests an account-level toggle to "Hide Watched Content" from their main feed.

7. Layout Breakdown Threshold and the Forcing Function

- Decision: Eight to twelve (8–12) videos.

- The Forced Change: At 8–12 videos, the library exceeds a single desktop viewport ($2 \times 4$ or $3 \times 4$ card grid) and creates significant vertical scroll on mobile phones. Reaching this threshold forces two architectural changes:

- Activating Cursor Pagination: Splitting the feed query into 12-item chunks via nextCursor to preserve fast initial page loads.

- Mounting a Tag/Filter Bar: Adding a horizontal row of topic pills above the grid so users can narrow the list without scanning the entire page.

- Reason: Below 12 items, search bars and filter tags clutter an interface whose contents can be scanned visually in three seconds. Once content spills past two full scroll lengths, browsing becomes inefficient without filtering tools.

- Cost: Low ($0, ~40 lines of frontend filtering and cursor logic).

- Trigger for Revisiting: The database crosses 12 total published videos.

Key Words and Phrases

- Above-the-Fold: The portion of a web page that is immediately visible on the screen without scrolling down.

- Zero-State: The UI layout displayed when an application has no data to show (e.g., an empty inbox, no search results, or zero uploads).

- LIFO (Last-In, First-Out): A data ordering strategy where the most recently added item appears first in line.

- Progressive Disclosure: An interface design technique that keeps the UI simple by only revealing complex tools (like filters or pagination) when the volume of data actually requires them.

- Conditional Shelf: A dynamic UI row that mounts on screen only when specific prerequisite data exists, staying completely invisible otherwise.

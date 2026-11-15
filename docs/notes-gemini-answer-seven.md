# Answer seven.

1. **Media Authentication: HMAC-Signed URLs** Choose **HMAC-signed URLs** and discard cookie authentication for the media endpoint. I provided the Vary/Cache-Control rules earlier because you asked what was necessary *if* cookies were used, but for video streaming, cookies are fundamentally fragile.

2. **The Safari Failure Mode:** iOS and iPadOS hand <video> element requests over to a native OS-level media daemon (AVPlayer). Because this daemon operates outside the browser's direct context, it frequently strips httpOnly cookies—even on same-origin requests with SameSite=Lax—due to Apple's aggressive Intelligent Tracking Prevention (ITP). The browser successfully loads the page, but the video player spins endlessly or displays a crossed-out play button.

3. **How to detect it:** Check your Next.js or Caddy access logs. You will see a 200 OK for the HTML page load with a standard Mozilla/5.0 (iPhone; CPU iPhone OS...) Safari User-Agent, immediately followed by 401 Unauthorized or 403 Forbidden requests to your /media/... route where the User-Agent is AppleCoreMedia.

4. **Double-Submit CSRF Token** For your specific architecture (same-origin, single VPS, no subdomains), a double-submit token is **not worth adding**.

5. **What it protects against:** It prevents CSRF in scenarios where an attacker can force a cookie onto your domain. This happens if you have a compromised subdomain (e.g., blog.cindow.com is hacked and sets a malicious session cookie for .cindow.com), or via a Man-in-the-Middle (MitM) attack over HTTP.

6. **Why you can skip it:** You have no subdomains, and Caddy enforces HTTPS globally. SameSite=Lax prevents cross-site POST requests, and a strict Next.js middleware Origin check ensures the request physically originated from your exact domain. Adding a double-submit token just introduces unnecessary state management and validation overhead for zero practical security gain in a monolith.

7. **HTTP 416 and Transcoding States**

8. **The 416 Content-Range:** When returning a 416, the header must explicitly state the current total size of the file using a wildcard for the requested range: Content-Range: bytes \*/TOTAL_SIZE (e.g., bytes \*/570262).

9. **The 416 Body:** Keep it empty. Browsers strictly parse the headers on a 416 and ignore the body payload entirely.

10. **Requested while transcoding:** Return **404 Not Found**. Do not return a 206 with an empty body, as the browser will aggressively cache this response, assume the video is 0 seconds long, and permanently break playback for that user until they clear their browser cache. A 404 cleanly tells the browser the resource isn't ready yet without poisoning the media cache.

11. **Automating Restic Prune Safely** The least fragile method is a **scheduled GitHub Actions workflow**.

12. **The Setup:** Create a private GitHub repository with no application code. Add your B2 Full Access Application Key and your Restic repository password as GitHub Secrets. Write a basic .yml workflow that installs Restic, pulls the secrets into environment variables, and runs restic prune --keep-daily 7 --keep-weekly 4. Set the trigger to schedule: - cron: '0 0 1 \* \*' (runs on the 1st of every month).

13. **Why this wins:** The VPS remains completely blind to the delete-capable key, preserving your ransomware protection. You never have to remember to open your laptop, and if the action fails, GitHub automatically sends you an email alert.

14. **Heartbeat Sweeper and ffmpeg Silence** Relying on ffmpeg's stdout/stderr for a heartbeat is a trap, as two-pass encoding or complex filters can result in minutes of silence before a frame is yielded.

15. **The Correct Fallback:** The heartbeat write must come from the **Node.js event loop**, completely decoupled from ffmpeg's output.

16. **Implementation:** When your worker spawns the ffmpeg child_process, start a standard setInterval timer in Node.js that fires every 60 seconds. Inside this interval, run the Postgres UPDATE videos SET last_heartbeat_at = NOW().

17. **The Safety Guarantee:** As long as the Node process is alive and the ffmpeg child process reference hasn't emitted an exit or error event, the interval keeps ticking. If ffmpeg hangs silently, the job stays alive. If the Node container OOM-crashes or the VPS restarts, the setInterval ceases to exist in memory, the heartbeats stop, and the database sweeper correctly marks the job as FAILED 3 minutes later.

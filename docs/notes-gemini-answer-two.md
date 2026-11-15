# Answer two

For backing up your media files to Backblaze B2, **Restic is the clear winner over rclone**. Restic handles deduplicated, encrypted, point-in-time snapshots natively. Rclone is primarily a sync tool, meaning if you accidentally delete a video directory on your server, a standard rclone cron job will happily mirror that deletion straight to your bucket. Because video files are large and rarely modified after the initial transcode, you can keep the retention window tight to minimize storage costs: **keep daily snapshots for 7 days, and one weekly snapshot for a month**. Test the restore process **every 6 months** by pulling a random video file back to your machine to verify the encryption password and file integrity.

For cross-border streaming on a strict budget, **doing nothing but enabling TCP BBR on your VPS is the optimal path**. BBR is a TCP congestion control algorithm built into modern Linux kernels, and flipping it on costs exactly $0. It drastically improves sustained throughput over the high-latency, packet-loss-prone links typical of cross-border traffic, allowing the video buffer to fill much faster than the default Cubic algorithm. Don't bother cobbling together cheap proxy servers; they add points of failure without guaranteed stability, and Cloudflare's free tier strictly bans video proxying.

Stick with **String columns and application-level validation** (like Zod) instead of native Postgres enums. While native enums are technically stricter, adding or modifying an enum value in Prisma requires generating and running a full database migration. For a fast-evolving 3-user app, the friction of running a migration just to add a new video category or a "private" visibility state isn't worth it. A standard String column keeps your database schema flexible while your backend route handlers enforce the logic.

To keep your environments perfectly aligned, the workflow is strictly **migrate dev locally, and migrate deploy in production**. When you change **schema.prisma**, run **npx prisma migrate dev** on your local machine. This applies the change locally and generates a permanent SQL file in your **prisma/migrations** folder. Commit that entire folder to Git. On your VPS, your deployment script or Docker **entrypoint.sh** should execute **npx prisma migrate deploy** right before starting the Next.js server. This command checks the production database's migration history table and only applies the new SQL files. As long as you never manually edit the production schema and always commit your local migration files, your histories will never diverge.

Are you planning to run these deployment steps and database migrations through an automated pipeline like GitHub Actions, or will you handle them via a shell script directly on the VPS?

**Key Terms**

- **Restic:** A fast, secure, command-line backup program that creates encrypted, deduplicated snapshots rather than just syncing files.
- **TCP BBR:** Bottleneck Bandwidth and Round-trip propagation time; a network congestion algorithm developed by Google to optimize throughput and reduce latency on lossy connections.
- **Zod:** A TypeScript-first schema declaration and validation library used to strictly define and enforce data structures in application code before they reach the database.

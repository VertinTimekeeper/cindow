# Answer four

Here is the breakdown for securing your data, deployments, and infrastructure.

1. **Backup Sequence and State Drift** Run pg_dump first to export the database to a file inside a directory that Restic watches. Then, run restic backup to snapshot both the dump file and the media directory in one atomic commit.

   - **The inconsistency:** If a video finishes transcoding *after* the pg_dump completes but *before* Restic scans the media directory, your database will record the video's status as "processing," but the actual 720p/480p files will be captured in the backup.
   - **Why this is acceptable:** This is a safe failure mode. Upon restoration, the database thinks the video is still processing. You either manually trigger a retry or delete/re-upload it. If you reversed the order (media first, then DB), the database might mark a video as "published" while the backup is missing the video files entirely, which breaks the frontend playback.

2. **Backblaze B2 and Restic Prune** Do **not** use B2 bucket versioning or Object Lock with Restic. Restic handles versioning internally through its own snapshot metadata. If you enable B2's native versioning, every time restic prune tries to delete old unreferenced data chunks to free up space, B2 will simply hide them as "old versions" rather than deleting them. Your storage bill will continuously inflate.

   - **Correct B2 Configuration:** Create a standard, private B2 bucket and set the Lifecycle Rule strictly to **"Keep only the last version of the file."**

3. **Verifying Prisma Migrations** The migrate deploy command returns a non-zero exit code if it fails, meaning a standard bash script running && will naturally halt. However, to explicitly verify the state against the container's schema:

   - Run: docker compose run --rm app npx prisma migrate status
   - **Verification:** The CLI will output exactly how many migrations are applied and confirm if the database schema is in sync with the Prisma schema file. If it outputs Database schema is up to date, the deployment is safe to proceed.

4. **Restic Password Management** Infrastructure secrets do not belong on the server alone or in Git. Generate a strong, random passphrase (e.g., 40+ characters) and store it immediately in a personal offline-capable password manager (like Bitwarden, 1Password, or Apple Passwords).

   - On the VPS, store this password in a .env file (e.g., /opt/cindow/.restic_env) that is strictly .gitignored and has file permissions set to 600 (readable only by the owner). Configure your cron job to read from this file using the RESTIC_PASSWORD_FILE environment variable. If the VPS burns down, you just copy the password from your password manager to the new server.

5. **Docker Volume Permissions** If you are using the official Node.js Docker image, the non-root node user is assigned UID 1000 and GID 1000. When Docker binds a host directory to a container, it preserves the host's exact UID/GID ownership. If root created the folder on the host, the container's node user will be denied write access.

   - **The Fix:** On the VPS host machine, run chown -R 1000:1000 /path/to/host/media.
   - **Verification:** Before attempting a real upload in the browser, run docker compose exec app touch /media/test_write.txt. If the command completes silently without throwing a Permission denied error, your ownership is correct and the application can safely write incoming files.

**Key Terms**

- **Atomic commit:** An operation that applies a set of changes completely or not at all. In backups, it means capturing the state of multiple systems (DB and files) as close to the exact same millisecond as possible.
- **UID/GID:** User Identifier and Group Identifier. The numerical values Linux uses under the hood to track who owns a file and who is allowed to modify it.
- **State drift:** The unavoidable slight desynchronization between a database and a file system when they are backed up sequentially rather than paused and locked simultaneously.

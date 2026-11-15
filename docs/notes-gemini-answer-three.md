# Answer 3

1. **Adding CHECK constraints in Prisma** Yes, adding CHECK constraints is highly recommended. If you skip them, your app won't immediately break as long as your Zod validation is flawless. However, if you ever manually edit the database, write a raw SQL query, or attach a different backend in the future, you could insert an invalid string (like visibility = 'super_secret'). When your Next.js app reads that row, Zod will throw a runtime parsing error, effectively breaking the page for that video.

To add CHECK constraints when Prisma doesn't natively support them, you use a hand-written migration:

- Run npx prisma migrate dev --create-only --name add_visibility_check.
- Prisma will generate an empty .sql file in your prisma/migrations folder.
- Open that file and write your raw SQL: ALTER TABLE "videos" ADD CONSTRAINT "videos_visibility_check" CHECK (visibility IN ('public', 'unlisted', 'private'));
- Run npx prisma migrate dev again to apply it. Prisma will track this perfectly.

2. **Restic costs and snapshot deduplication** You have a slight misconception about how Restic deduplicates. It doesn't just look for duplicate data *within* a file; it does content-defined chunking across time. If you take a snapshot on Monday, and take another on Tuesday without modifying the video file, Tuesday's snapshot uploads exactly 0 bytes of video data. It just uploads a tiny metadata file pointing to Monday's chunks.

Because of this, 7 daily + 4 weekly snapshots of 50 GB of static video files will consume roughly ~50.1 GB of storage, not 550 GB.

- **Cost:** Backblaze B2 charges $0.006 per GB/month. 50 GB will cost you exactly **$0.30 per month**.
- **Keeping the bill down:** You must run restic forget --keep-daily 7 --keep-weekly 4 --prune. The --prune flag is the critical part—forget only deletes the metadata snapshot, while --prune actually sweeps the bucket and deletes the underlying data chunks that are no longer referenced by any snapshot.

3. **Enabling TCP BBR on a single VPS** BBR must be enabled on the **host OS**, not inside the Docker container. Docker uses the host's kernel network stack, so setting it on the host automatically applies it to all outgoing traffic from your containers. It requires Linux kernel 4.9 or newer (standard on any Debian/Ubuntu release from the last 5 years).

To enable it, append these two lines to /etc/sysctl.conf:

```
net.core.default_qdisc=fq
net.ipv4.tcp_congestion_control=bbr
```

Then apply with sysctl -p.

To genuinely verify it is in effect, run sysctl net.ipv4.tcp_congestion_control (it should return bbr) and run lsmod | grep bbr to ensure the kernel module is actively loaded.

4. **Safest manual deployment sequence (No CI)** Since PostgreSQL wraps DDL migrations (schema changes) in transactions, a failed migration automatically rolls back the database. The safest sequence is to run the migration *before* the new app container restarts.

- **Step 1:** git pull
- **Step 2:** Backup the database (docker exec postgres pg_dump -U user dbname > dump.sql)
- **Step 3:** docker compose build app (Builds the new image but does not restart the running container).
- **Step 4:** docker compose run --rm app npx prisma migrate deploy (Spins up a temporary, isolated container just to run the migration against the running DB).
- **Step 5:** docker compose up -d app (Recreates the app container with the new image).

**If Step 4 fails:** The database rolls back automatically. Your running app container hasn't been touched yet, so the site stays up, running the old code on the old schema.

**If you need to roll back after Step 5:** Run git checkout <previous_commit>, then run Steps 3 and 5 again. If the migration was destructive (e.g., you dropped a column), you will need to restore the dump.sql from Step 2 before rolling back the code.

5. **Testing Restic restores on a single machine** Yes, restoring into a temporary directory on the exact same VPS is a perfectly valid test. You can run restic restore latest --target /tmp/restic-restore-test --include /path/to/media/sample.mp4.

This proves three critical things: you have the correct B2 credentials, you haven't lost your encryption password, and the remote repository data isn't corrupted. Just remember to rm -rf /tmp/restic-restore-test immediately afterward so you don't accidentally double your disk usage. Alternatively, if you just want to test repository integrity without touching your disk, you can run restic check --read-data-subset=10%, which pulls random chunks from B2 into memory to verify their checksums.

**Key Terms**

- **DDL (Data Definition Language):** SQL commands like CREATE, ALTER, or DROP that define or modify the database structure. Postgres allows these to be wrapped in transactions, meaning if an ALTER fails halfway, it undoes the entire operation.
- **Content-defined chunking:** An algorithm Restic uses to split files into variable-sized blocks based on their actual byte content rather than strict file boundaries. This allows it to recognize identical data across different files or modified versions of a file.
- **fq (Fair Queueing):** A network packet scheduler used in conjunction with BBR. It paces outgoing packets to prevent network buffers from overflowing, which is critical for BBR's latency calculations.

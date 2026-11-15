> 第 63 轮有效回复（备忘录文件夹 `gemini Answer me` → 笔记 `Answer63`，创建 2026-11-11 09:37:51，修改 09:38:07，id p358）。以下忠实转录，文字逐行未改；第 3 问被备忘录拍平的三条命令已还原为代码块，命令文本未改。

# Answer63

1. Lost Restic Repository Password

- Decision: Treat the existing offsite Backblaze B2 backup repository as permanently unrecoverable cryptographically; immediately initialize a fresh Restic repository with a newly generated password, storing that passphrase in a shared offline password vault.

- Why This Outcome Is Acceptable (or Not): It is acceptable if the live VPS is healthy, because all source data, media files, and PostgreSQL records remain intact on the local NVMe disk, allowing an immediate fresh backup to be seeded. It is completely catastrophic if the password loss coincides with a VPS hardware failure, because Restic utilizes authenticated encryption (AES-256 or ChaCha20-Poly1305); without the key, recovery is mathematically impossible.

- Reason: Encryption without backdoors is the entire purpose of offsite zero-trust backups. Attempting to implement password recovery mechanisms or escrow services on a $5/month private stack introduces security holes that defeat offsite encryption.

- Cost: $0.

- Trigger for Revisiting: Storing the password in a formal split-secret scheme (such as Shamir’s Secret Sharing) across both users' password managers.

2. Suspended Storage Account or Revoked Credentials

- Decision: Keep the site running in production locally without changes; allow the offsite backup cron to fail silently to its error log while the maintainer resolves the billing or credential issue.

- What Remains Locally: 100% of the platform remains online and fully operational. The PostgreSQL database, user accounts, sessions, video files in /var/data/cindow/media/, comments, and danmaku streams live entirely on the VPS local NVMe drive. Caddy serves video byte ranges directly from local storage without contacting Backblaze B2.

- Reason: Backblaze B2 functions strictly as a cold, secondary backup target, never as an active CDN or hot storage origin. A storage account suspension halts offsite disaster recovery snapshots, but has zero impact on active video playback or user uploads.

- Cost: $0.

- Trigger for Revisiting: Local media storage is migrated directly to cloud object storage (e.g., streaming directly via S3 presigned URLs).

3. Compromised VPS: Symptoms and First Three Commands

- Decision: Treat the virtual machine as permanently hostile and contaminated; sever its network connection, extract a raw forensic database dump if possible, and destroy the instance from the cloud provider console.

- What It Looks Like: Sudden sustained 100% CPU utilization (cryptominer activity), unauthorized outbound TCP connections on unfamiliar ports visible via ss -tulpn, modified files in /etc/ssh/authorized_keys, unfamiliar processes executing out of /tmp or /dev/shm, or unexpected docker containers injected into the bridge network.

- The First Three Commands:

```bash
# 1. Stop application ingress and media processing immediately
systemctl stop docker caddy

# 2. Sever all network traffic to stop data exfiltration and C2 channels
iptables -P INPUT DROP && iptables -P OUTPUT DROP && iptables -P FORWARD DROP

# 3. Snapshot forensic logs to an isolated archive before terminating the VM
tar -czf /root/compromise_evidence.tar.gz /var/log/auth.log /var/log/syslog /root/.bash_history
```

- Reason: Once an attacker achieves root access on a Linux host, kernel modules, binaries, and system libraries can be backdoored. Attempting to "clean" an infected machine is an operational anti-pattern; destroying the instance and redeploying from clean Git source and verified backups is the only secure recovery path.

- Cost: $0 (~45 minutes to destroy and reprovision a clean server).

- Trigger for Revisiting: Legal or regulatory requirements mandate keeping the compromised instance frozen in memory for formal law enforcement forensics.

4. Loss of Domain Name (Billing Failure or Registrar Dispute)

- Decision: Switch the application immediately to a reserve backup domain or a dynamic DNS hostname already pre-configured as an alternate server name in the Caddyfile.

- What Happens & What Survives: The public domain name stops resolving, causing DNS lookups to fail and invalidating the active Let's Encrypt certificate for that hostname. However, the entire application and all underlying data survive completely intact. Because Cindow uses absolute path routes and machine-generated CUIDv2 identifiers rather than hardcoded domain names in the database, changing the domain requires only pointing the new domain's A/AAAA records to the VPS IP and restarting Caddy. Caddy automatically issues a fresh TLS certificate within 60 seconds.

- Reason: Separating domain identity from data models prevents domain loss from cascading into data loss.

- Cost: ~$1.00/year (for an inexpensive secondary reserve domain name).

- Trigger for Revisiting: Moving to a decentralized naming protocol (e.g., ENS or Handshake) that operates outside ICANN registrar control.

5. Primary Maintainer Unreachable for a Week

- Decision: Provide the second user with emergency application-level superuser rights and a plain-text "Break-Glass Runbook" stored in their password manager, but intentionally withhold root server SSH credentials.

- What They CAN Do:

- Log into the web application and upload, watch, and comment on videos normally.

- Access /studio and manage or delete their own videos.

- Access /settings/export to download a full .zip export of their media and comments.

- Review reported content and toggle is_hidden = true on abusive or accidental uploads.

- What They CANNOT Do:

- Resolve a VPS crash, reboot a hung Docker daemon, or clear a full disk.

- Renew an expired domain name or pay an overdue cloud hosting invoice.

- Access the Backblaze B2 backup bucket or restore a corrupted database.

- Reason: Operating Linux systems via terminal carries significant risk of accidental data destruction. Restricting the second user to application administrative tools maintains day-to-day usability without exposing the underlying infrastructure to accidental breakage.

- Cost: $0.

- Trigger for Revisiting: The second user acquires Linux system administration proficiency and takes on co-maintainer responsibilities.

6. The Most Destructive Single Human Action and Its Guard

- Decision: The single most destructive action is a fatigued maintainer running docker compose down -v (which destroys the named database volume containing PostgreSQL data) or executing rm -rf /var/data/cindow late at night.

- The Guard That Makes It Survivable: Enable Backblaze B2 Object Lock (Default Retention / Immutability) set to a 30-day compliance window on the offsite backup bucket.

- Reason: A tired operator with root shell access can bypass shell aliases, confirm prompts, and file permissions. When local storage and database volumes are wiped locally, the remote B2 bucket cannot be deleted or pruned—even if the compromised or mismanaged root account executes restic forget --prune. The snapshots remain locked in the cloud, allowing a full bare-metal restore.

- Cost: $0 (Object Lock is a standard API feature; storage costs remain ~$0.006/GB).

- Trigger for Revisiting: Backup repository size exceeds storage budgets, requiring shorter immutability windows.

7. Distinguishing Between "Merely Down" and "Permanently Gone"

- Decision: Determine site status through a two-step verification rule: Port Check followed by Hypervisor Disk Inspection.

- The Diagnostic Rule:

- Step 1 (The Network Layer): Run curl -Iv [https://example.com](https://example.com) and ssh root@vps_ip. If HTTP returns a 502/503 status or SSH connects successfully, the site is merely down (e.g., Caddy crashed, Node.js ran Out of Memory, or PostgreSQL hit a connection limit).

- Step 2 (The Infrastructure Layer): Log into the VPS hosting control panel. If SSH is completely unresponsive, check the web hypervisor console:

- Merely Down: The virtual machine is running, the virtual disk is attached, and the kernel can boot, meaning local data is sitting safely on disk.

- Permanently Gone: The hosting console shows the VPS was deleted, the server status is marked as unrecoverable hardware failure (dead NVMe host node), or booting into rescue mode reveals that the storage block device is zeroed out or unmountable.

- Reason: Network timeouts and HTTP 500 errors often cause panic, but they almost always indicate a crashed user-space process. Checking hypervisor disk state confirms whether physical bytes still exist before initiating disaster recovery procedures.

- Cost: $0 (takes less than 2 minutes).

- Trigger for Revisiting: Setting up an external multi-region monitoring agent that automatically differentiates between HTTP timeouts and host ping failures.

Key Terms

- Object Lock (Immutability): A cloud storage security feature that prevents uploaded files or backup snapshots from being deleted, overwritten, or shortened by anyone—including the account owner—for a specified retention duration.

- Command and Control (C2): An external server infrastructure operated by an attacker to send commands to compromised machines and receive exfiltrated data.

- Break-Glass Runbook: A simplified emergency instruction document stored alongside contingency credentials, designed to allow a secondary user to access critical systems when the primary maintainer is unavailable.

- Rescue Mode: A temporary, minimal Linux operating system environment loaded into a server's RAM from the cloud provider's network, used to repair filesystems or retrieve data when the primary OS cannot boot.

- Forensic Snapshot: An exact copy of memory, system logs, and system states captured immediately following an intrusion to preserve evidence for analysis before the system is taken offline.

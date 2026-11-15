# 运维定时任务与数据库参数

生产编排就是仓库里的 `deploy/docker-compose.prod.yml`（本地开发用的 `docker-compose.yml` 只起一个 PostgreSQL）。下面所有命令默认在服务器 `/opt/cindow` 执行，宿主为 Ubuntu 24.04。

定时任务分两层：**备份与健康检查用 systemd timer**（错过会补跑、退出码进 journald），**清理与告警用 cron**（短周期、失败只需看日志）。两层都需要在服务器上安装，仓库只提供配置。

## systemd timer（备份线）

unit 与 timer 在 `deploy/systemd/`，环境变量模板是 `deploy/systemd/backup.env.example`。

| timer | 频率 | 作用 |
| --- | --- | --- |
| `cindow-backup.timer` | 每小时（随机延迟 ≤5 分钟） | `scripts/backup.sh`：容器内 `pg_dump -Fc` + 媒体目录 → restic，随后 `restic check --read-data-subset=5%` |
| `cindow-cleanup.timer` | 每月 1 日 04:30 | `scripts/backup.sh --cleanup-only`：执行保留策略；`RESTIC_ALLOW_DELETE=1` 才会真正 `forget --prune` |
| `cindow-healthcheck.timer` | 每天 | `scripts/backup-healthcheck.sh`：快照新鲜度 <26h、仓库结构、磁盘 <90%、容器存活 |

安装步骤（只在服务器执行一次）见 `deploy/README.md`「备份与恢复（restic）→ 安装」，核心是：

```sh
sudo install -d -m 700 /etc/cindow
sudo install -m 600 deploy/systemd/backup.env.example /etc/cindow/backup.env
sudo install -m 600 /dev/null /etc/cindow/restic.pass
sudo nano /etc/cindow/backup.env
sudo nano /etc/cindow/restic.pass
sudo install -m 644 deploy/systemd/cindow-*.service deploy/systemd/cindow-*.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now cindow-backup.timer cindow-cleanup.timer cindow-healthcheck.timer
```

检查是否装上、上次结果如何：

```sh
systemctl list-timers 'cindow-*'
sudo systemctl start cindow-backup.service
sudo journalctl -u cindow-backup -n 50 --no-pager
sudo systemctl --failed
```

> `cindow-cleanup` 默认只打印将保留什么：`backup.env` 里 `RESTIC_ALLOW_DELETE=0`。VPS 侧的 B2 密钥按设计没有删除权限，真正的 prune 在管理机执行；在服务器上把它改成 1 之前，先确认密钥具备删除权限，否则每月都会失败。

## cron（清理与告警）

`crontab -e` 加以下四条。日志目录先建一次：`sudo install -d -m 755 /var/log/cindow`。

```cron
# 每 10 分钟按水位清理 staging（<85% 清 1 天前，>=85% 只清 2 小时前）
*/10 * * * * cd /srv/cindow && MEDIA_ROOT=/var/data/cindow/media scripts/cleanup-staging.sh >> /var/log/cindow/staging.log 2>&1

# 每 10 分钟磁盘水位（>=85% 告警并清 staging，>=90% 写拒收标记，上传接口返回 507）
*/10 * * * * cd /srv/cindow && MEDIA_ROOT=/var/data/cindow/media WEBHOOK_URL="" scripts/disk-alert.sh >> /var/log/cindow/disk.log 2>&1

# 每周日 04:10 按批清理 90 天前的原片：只有磁盘 >=85% 才真正删除，单次默认 30 条
10 4 * * 0 cd /srv/cindow && MEDIA_ROOT=/var/data/cindow/media npx tsx scripts/cleanup-originals.ts --apply >> /var/log/cindow/originals.log 2>&1

# 每 5 分钟本机兜底巡检（容器、/healthz、磁盘、备份新鲜度）；失败退出码非零
*/5 * * * * cd /srv/cindow && scripts/watchdog.sh >> /var/log/cindow/watchdog.log 2>&1
```

- 路径按实际部署目录改（手册里是 `/opt/cindow`，`/srv/cindow` 只是示例）。
- `cleanup-originals.ts` 不加 `--apply` 时只打印计划，可以先用它确认会删哪些文件；它还会跳过非 `published` 的稿件，并同步删除 `VideoSource(label=original)` 行。
- 站外可达性与证书到期不靠本机 cron：`scripts/probe.sh` 交给外部 uptime 服务，或临时手工跑 `PROBE_URL=https://<域名>/healthz scripts/probe.sh`。
- 转码卡死任务的回收由常驻的 `scripts/transcode-worker.ts` 在每轮领取任务前完成（心跳超时判死），**不再单独挂 sweeper 的 cron**。

检查任务是否存在及上次退出码：

```sh
crontab -l
grep -c "cleanup-originals.ts" <(crontab -l)   # 期望 >= 1
tail -n 20 /var/log/cindow/originals.log
```

## PostgreSQL 参数

生产 compose 的 `postgres.command` 已经带了一组 1 GB 机型的参数（`shared_buffers/work_mem/maintenance_work_mem/effective_cache_size/max_connections`）。下面这组是 WAL 与临时文件侧的补充，按机器规格二选一：写进 compose 的 `command:`，或挂一份 `postgresql.conf` 到 `PGDATA`。

```conf
max_wal_size = 1GB
min_wal_size = 80MB
wal_keep_size = 128MB
temp_file_limit = 500MB
```

生效方式（二选一）：

- compose 的 `command:` 传参，例如
  `command: ["postgres", "-c", "max_wal_size=1GB", "-c", "min_wal_size=80MB", "-c", "wal_keep_size=128MB", "-c", "temp_file_limit=500MB"]`
- 或把 `postgresql.conf` 挂载到容器的 `PGDATA` 目录（如 `/var/lib/postgresql/data/postgresql.conf`）。

注意：直接 `docker exec` 进容器改 `postgresql.conf` 不会持久化，容器重建即丢；必须通过 compose 的 `command:`、挂载配置，或 `ALTER SYSTEM SET ...`（写入 PGDATA）。

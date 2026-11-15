# 应急手册（一页版）

> 只写命令，不写「检查一下」。每条命令都能直接复制执行。
> 部署路径在文档里有两个口径（deploy/README 用 `/opt/cindow`，ops-schedule 用 `/srv/cindow`），
> 下文统一用 `$REPO`，先 `cd` 到你机器上的真实目录。

```bash
REPO=/srv/cindow                 # 改成你的实际路径（/opt/cindow 或 /srv/cindow）
cd "$REPO"
C="docker compose -f deploy/docker-compose.prod.yml"
SITE_HOST="<域名或公网IP>"         # 与 deploy/.env 的 SITE_ADDRESS 主机部分一致
SITE_URL="https://$SITE_HOST"      # IP 直连阶段改成 http://$SITE_HOST
```

先分清「谁挂了」：Caddy 返回 502 说明请求到了 Caddy、app 没给出响应；`000` 说明 Caddy 没起来
或端口没通；本机自测正常但外网打不开，问题在网络/证书/被封，不在应用。

## 0. 三条一眼定位

```bash
$C ps                                              # 四个服务谁不在 Up
curl -s -o /dev/null -w 'caddy=%{http_code}\n' -H "Host: $SITE_HOST" http://127.0.0.1/healthz
# 绑了域名时这里通常是 308（HTTP→HTTPS 跳转正常），不是故障
$C exec -T app node -e 'fetch("http://127.0.0.1:3000/healthz").then(async r=>{console.log(r.status); console.log(await r.text())})'
df -h /var/data; free -h
```

`/healthz` 的 JSON 里 `checks.database / disk / transcodeQueue` 哪一项 `status=fail`，直接跳到对应小节。
`bash scripts/watchdog.sh` 一次把容器、`/healthz`、磁盘、备份全过一遍。

## 1. 站点 502

**先确认**

```bash
$C ps
$C logs --tail=100 app
$C logs --tail=100 caddy
docker inspect -f 'status={{.State.Status}} restarts={{.RestartCount}} oom={{.State.OOMKilled}}' cindow-app-1
free -h
dmesg -T | tail -50 | grep -i -E 'oom|killed'
```

- `app` 不在 Up / 反复重启 → 看 `logs app` 的最后 50 行。
- `OOMKilled=true` 或 `dmesg` 有 `Out of memory` → 先停 worker（它最先被杀）：
  `$C stop worker`，再 `$C restart app`。
- app 是 Up、Caddy 仍 502 → `$C restart caddy`。

**立刻做**

```bash
$C restart app                                    # 先只重启 app，不动数据库
$C logs --tail=200 app                            # 仍失败就看真实报错
$C stop worker                                    # 内存/数据库连接紧张时先让 worker 让路
```

**怎么恢复**

```bash
# 镜像坏了：回滚到上一个可用 tag（只回镜像，不回数据库）
APP_TAG=<上一个可用tag> $C up -d --no-deps app

# 或重新构建当前代码
$C build app && $C up -d --no-deps app

# 验活
$C exec -T app node -e 'fetch("http://127.0.0.1:3000/healthz").then(async r=>{console.log(r.status); console.log(await r.text())})'
$C start worker
```

禁止：`docker compose down -v`、删 `pgdata`、删 media。

## 2. 数据库连不上（healthz.database=fail，日志 P1001）

**先确认**

```bash
$C ps postgres
$C exec -T postgres pg_isready -U cindow -d cindow
$C exec -T postgres psql -U cindow -d cindow -c 'SELECT 1;'
$C logs --tail=100 postgres
df -h /var/data; df -i /var/data
$C exec -T postgres psql -U cindow -d cindow -c "SELECT count(*) AS conns FROM pg_stat_activity;"
$C exec -T postgres psql -U cindow -d cindow -c "SELECT state, count(*) FROM pg_stat_activity GROUP BY 1 ORDER BY 2 DESC;"
```

连接数口径：`max_connections=20`；app 与 worker 各 `connection_limit=5`，app 另加 1 条 LISTEN。
`conns` 逼近 20、状态里大量 `idle in transaction` 就是连接被占满。

**立刻做**

```bash
$C stop worker                                    # 先释放 5 条连接
$C exec -T postgres psql -U cindow -d cindow -c \
  "SELECT pg_terminate_backend(pid) FROM pg_stat_activity
   WHERE datname='cindow' AND state='idle in transaction'
     AND state_change < now() - interval '5 minutes';"
$C restart postgres
$C logs --tail=100 postgres
```

权限问题（容器反复 Restarting、日志报 data 目录不可写）：

```bash
sudo chown -R 999:999 /var/data/cindow/pgdata
$C restart postgres
```

不要把 5432 映射到公网来「方便排查」。

**怎么恢复（从备份恢复）**

```bash
$C stop app worker
ls -lht /var/backups/cindow/*.dump | head
$C exec -T postgres pg_restore --clean --if-exists --no-owner \
  -U cindow -d cindow < /var/backups/cindow/<最新>.dump
$C exec -T app npx tsx scripts/reconcile-media.ts   # 修媒体状态
$C start app worker
```

恢复点之后的数据会丢，RPO 见第 6 节。恢复后必须验行数（`scripts/verify-restore.sh`，用法见
`docs/go-live-checklist.md`），再对外放流量。

## 3. 磁盘写满（healthz.disk=fail 或上传返回 507）

**先确认**

```bash
df -h /var/data /var/backups /var/log
df -i /var/data                                    # inode 用尽也会「写不进去」
du -sh /var/data/cindow/media/* 2>/dev/null | sort -h | tail -20
du -sh /var/data/cindow/media/staging /var/backups/cindow
docker system df
cat /var/data/cindow/media/UPLOADS_REJECTED 2>/dev/null || echo 'no reject marker'
```

**立刻做**

```bash
MEDIA_ROOT=/var/data/cindow/media bash scripts/cleanup-staging.sh
docker builder prune -f                            # 只清构建缓存
docker image prune -f                              # 只清悬空镜像，不动正在用的 tag
sudo journalctl --vacuum-size=200M
```

本地旧备份只有在**确认异地副本可用**后才能删：

```bash
restic snapshots --last 3                          # 若启用了 restic/B2
find /var/backups/cindow -name '*.dump' -mtime +7 -printf '%TY-%Tm-%Td %s %p\n' | sort | head
```

原片只在磁盘紧张时按 90 天清理，先打印、确认后再删：

```bash
find /var/data/cindow/media -name original.mp4 -type f -mtime +90 -printf '%s\t%p\n' | sort -n | tail -20
```

**怎么恢复**

```bash
df -h /var/data                                    # 降到 85% 以下
ls -l /var/data/cindow/media/UPLOADS_REJECTED     # 确认拒收标记是否已消失
# disk-alert.sh 会在低于 85% 时自动删标记；若 cron 没跑，人工确认后再删：
rm -f /var/data/cindow/media/UPLOADS_REJECTED
```

禁止：删 `pgdata`、删 `media/{videoId}`、对 `/var/data` 做 `chmod 777`。

## 4. 转码队列堆积（healthz.transcodeQueue=fail）

**先确认**

```bash
curl -s -H "Host: $SITE_HOST" http://127.0.0.1/healthz | jq '.checks.transcodeQueue'
$C ps worker
$C logs --tail=100 worker
docker top cindow-worker-1
$C exec -T postgres psql -U cindow -d cindow -c \
  "SELECT status, count(*), min(created_at) AS oldest FROM \"TranscodeJob\" GROUP BY 1 ORDER BY 2 DESC;"
$C exec -T postgres psql -U cindow -d cindow -c \
  "SELECT id, video_id, attempts, heartbeat_at, now()-heartbeat_at AS lag
   FROM \"TranscodeJob\" WHERE status='processing' ORDER BY heartbeat_at NULLS FIRST;"
$C exec -T postgres psql -U cindow -d cindow -c \
  "SELECT id, video_id, attempts, left(last_error,200) FROM \"TranscodeJob\"
   WHERE status='failed' ORDER BY updated_at DESC LIMIT 20;"
```

**立刻做**

```bash
$C up -d worker
$C restart worker                                  # 启动即触发一次卡死回收（10 分钟心跳 / 120 分钟总时长）
$C logs --tail=100 worker
```

如果 `docker top cindow-worker-1` 看到的是 `scripts/sweeper.ts` 而不是
`scripts/transcode-worker.ts`，说明编排没跟上代码：队列不会被消费。临时补一个消费者：

```bash
$C exec -d worker npx tsx scripts/transcode-worker.ts
```

（长期要让维护者把 compose 的 worker `command` 改成 `npm run worker:transcode`；不要起多个 worker，
每个都会占 5 条数据库连接。）

**怎么恢复**

```bash
# 让积压自然排空；观察 pending 是否下降
watch -n 10 'curl -s -H "Host: $SITE_HOST" http://127.0.0.1/healthz | jq -c ".checks.transcodeQueue"'
```

`attempts >= 3` 的任务已被判 failed，不能无限重试。修好源文件/磁盘后，最后手段才是重置单条任务：

```bash
$C exec -T postgres psql -U cindow -d cindow -c \
  "UPDATE \"TranscodeJob\"
   SET status='pending', attempts=0, last_error=NULL, heartbeat_at=NULL, next_attempt_at=now()
   WHERE video_id='<videoId>';"
$C restart worker
```

## 5. 证书到期 / HTTPS 打不开

当前若是 IP 直连（`SITE_ADDRESS=http://<IP>`），本节不适用；绑定域名后再看。

**先确认**

```bash
echo | openssl s_client -servername "$SITE_HOST" -connect "$SITE_HOST:443" 2>/dev/null \
  | openssl x509 -noout -subject -dates
curl -sS -o /dev/null -w '%{http_code}\n' "$SITE_URL/healthz" | head -n 1
dig +short "$SITE_HOST"
$C logs --tail=200 caddy | grep -i -E 'acme|certificate|error'
curl -s -o /dev/null -w '%{http_code}\n' "http://$SITE_HOST/.well-known/acme-challenge/health-check"
```

最后一条应快速返回 `404`（说明 80 端口可达）；超时 = 80 被防火墙/安全列表挡住，HTTP-01 必然失败。

**立刻做**

```bash
$C exec caddy caddy reload --config /etc/caddy/Caddyfile
$C restart caddy
$C logs --tail=200 caddy | grep -i -E 'acme|certificate|error'
```

确认云安全列表与主机防火墙放行 80/443；确认 `caddy_data` 卷还在（证书存在里面，别删卷）。
Let's Encrypt 有失败频率限制，不要连续重启碰运气。

**怎么恢复**

- 80 端口只是被临时挡住：放行后 `caddy reload`，等下一轮自动续期。
- 80 永久被封：需要改用 DNS-01。当前镜像用 xcaddy 只编了 ratelimit 插件，**没有 DNS provider**，
  要重建镜像；临时方案是把已有证书挂进容器并写 `tls /path/cert.pem /path/key.pem`。这属于变更，
  先按 `docs/open-questions-ops.md` 找维护者裁决。
- 证书已过期且无法立即续：浏览器会整站不可用；优先恢复 80 验证或换证书文件，别关 HTTPS 跳转。

## 6. 备份失败

**先确认**

```bash
tail -n 30 /var/log/cindow/backup.log
ls -lht /var/backups/cindow | head
df -h /var/backups /var/data
crontab -l | grep backup-db

# 若走 systemd（scripts/backup.sh + scripts/backup-healthcheck.sh），日志在 journald：
systemctl list-timers 'cindow-*' --no-pager
journalctl -u cindow-backup.service -n 30 --no-pager
journalctl -u cindow-healthcheck.service -n 30 --no-pager
```

注意：cron 版 `scripts/backup-db.sh` 写 `/var/log/cindow/backup.log`；systemd 版 `scripts/backup.sh`
默认只进 journald，没有同名文件，`watchdog.sh` 的备份检查需要 `BACKUP_LOG` 指到实际文件。

生产 compose 没有把 5432 映射到宿主机，cron 里的 `127.0.0.1:5432` 连接串在纯 compose 部署下
连不上（见 open questions）。手工验证 dump 用容器内客户端：

```bash
$C exec -T postgres pg_dump -U cindow -d cindow -Fc --no-owner > /tmp/backup-test.dump
ls -lh /tmp/backup-test.dump && rm -f /tmp/backup-test.dump
```

若启用了 restic/B2，再查异地：

```bash
restic snapshots --last 3
```

**立刻做**

```bash
# 磁盘满先按第 3 节清空间；PG 不通先按第 2 节恢复
# systemd 部署：直接重跑一次备份并看结果
sudo systemctl start cindow-backup.service
journalctl -u cindow-backup.service -n 50 --no-pager

# 手工补一份本地 dump（无论 cron 还是 systemd，都用 compose exec 绕开未发布的端口）：
$C exec -T postgres pg_dump -U cindow -d cindow -Fc --no-owner \
  > "/var/backups/cindow/manual-$(date -u +%Y%m%dT%H%M%SZ).dump"
ls -lh /var/backups/cindow | tail -3
```

修好 cron 的连接方式后再跑原脚本。仅当宿主机确实能连到 5432（例如 SSH 隧道或只监听回环的端口映射）时：

```bash
BACKUP_DIR=/var/backups/cindow DATABASE_URL="postgresql://cindow:<密码>@127.0.0.1:5432/cindow" \
  bash scripts/backup-db.sh
```

否则继续用上面的 `compose exec pg_dump` 手工补备份，并让维护者改 cron（不要为备份把 5432 暴露到公网）。

**怎么恢复（验证备份可用）**

```bash
$C exec -T postgres createdb -U cindow cindow_restore_tmp 2>/dev/null || true
$C exec -T postgres pg_restore --clean --if-exists --no-owner \
  -U cindow -d cindow_restore_tmp < /var/backups/cindow/<最新>.dump
$C exec -T postgres psql -U cindow -d cindow_restore_tmp -c 'SELECT count(*) FROM "Video";'
$C exec -T postgres dropdb -U cindow cindow_restore_tmp
```

RPO：数据库 ≤1 小时、媒体 ≤24 小时（按备份配置）。没有可用备份时，先冻结写入（`$C stop app worker`），
再决定是否接受数据丢失，不要直接重建空库。

## 7. 被 DDoS 或被墙

**先确认：是资源被打满，还是网络层不可达**

```bash
# 本机视角
curl -s -o /dev/null -w '%{http_code} %{time_total}\n' -H "Host: $SITE_HOST" http://127.0.0.1/healthz
$C exec -T app node -e 'fetch("http://127.0.0.1:3000/healthz").then(async r=>{console.log(r.status)})'
free -h; uptime
ss -s
ss -tan | awk '$1=="ESTAB"' | wc -l

# 谁在打（Caddy 结构化日志）
$C logs --tail=5000 caddy | jq -r 'select(.request!=null) | .request.remote_ip' | sort | uniq -c | sort -rn | head
$C logs --tail=5000 caddy | jq -r 'select(.status==429) | .request.remote_ip' | sort | uniq -c | sort -rn | head

# fail2ban 现状（装了才查；jail 名以 fail2ban-client status 列出的为准）
command -v fail2ban-client >/dev/null && sudo fail2ban-client status || echo 'fail2ban 未安装'
```

- 本机 200、外部超时/连接重置，且多个境外探测点正常、国内探测全挂 → 优先按「被墙」处理。
- 本机 502、连接数暴涨、大量 429/401 → 按「被打」处理。

**立刻做（被打）**

```bash
sudo ufw insert 1 deny from <攻击IP> to any        # 单 IP 封禁，先封再观察
sudo ufw status numbered
sudo fail2ban-client status || echo 'fail2ban 未安装，跳过'   # 装了才查
$C logs --tail=5000 caddy | jq -r 'select(.status==429) | .request.remote_ip' | sort -u | wc -l
```

- 保留 Caddy 的三档限流（login 5/分钟、auth 60/分钟、其它 API 120/分钟），不要为了「先恢复」把限流关掉。
- 在云控制台的安全列表/防火墙加限速或开启 DDoS 基础防护；不要在攻击中重启 app。
- 只封确认在打的 IP，别整段封运营商。

**立刻做（被墙）**

```bash
mtr -rwzbc 20 "$SITE_HOST"                          # 未安装先 sudo apt-get install -y mtr-tiny
curl -sS -o /dev/null -w '%{http_code}\n' --max-time 8 "$SITE_URL/healthz"
```

服务器侧无法「解开」封锁。可选：换 IP、在前置 CDN/反代（注意备案与合规要求）、通知使用者。
反复换 IP 可能继续被封，先确认是 IP 级还是域名级。

**怎么恢复**

- 攻击停止后逐条撤销封禁：`sudo ufw status numbered` → `sudo ufw delete <编号>`。
- 确认服务与数据：`$C ps`、`/healthz` 200、`bash scripts/probe.sh "$SITE_URL/healthz"`、`bash scripts/watchdog.sh`。
- IP 被长期黑洞：按 RTO 基线（约 85 分钟）在新机器拉起镜像、恢复最新 dump 与媒体、切 DNS；
  没有 DNS 时只能换 IP 通知使用者。恢复顺序与禁止动作见 `docs/decisions.md` 的 RTO/RPO 行。

## 8. 所有恢复动作结束后

```bash
$C ps
curl -s -H "Host: $SITE_HOST" http://127.0.0.1/healthz | jq
bash scripts/probe.sh "$SITE_URL/healthz"
bash scripts/watchdog.sh
```

三条都正常再算恢复完成；把「先确认什么、改了什么、恢复点在哪」写进值班记录。

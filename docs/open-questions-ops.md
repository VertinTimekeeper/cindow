# 运维待裁决问题（probe / watchdog）

> 本线程只新增 `scripts/probe.sh`、`scripts/watchdog.sh` 与 `docs/` 下三份文档，未改业务代码、
> 未动迁移、未执行任何 git 写操作、未向外部服务发过告警、未扫描公网。
> 下面每一条都写明「当前按什么最保守方案实现」，维护者裁决后直接改对应变量或脚本一行即可。

## 1. 阈值与频率：当前取值与依据

| 项 | 当前值 | 取值依据 | 再保守一点的代价 |
| --- | --- | --- | --- |
| `PROBE_MAX_MS` | 3000 ms | `/healthz` 内部数据库查询超时是 `HEALTHZ_DB_TIMEOUT_MS=2500`；正常响应必须在这条线内完成，留 500 ms 给网络与序列化。超过 3 s 说明已经在排队或接近内部超时。 | 降到 1500 ms 会更容易误报（冷启动、慢 TLS）。 |
| `PROBE_CERT_MIN_DAYS` | 14 天 | 沿用第 23 轮「证书剩余 <14 天告警」的口径；Caddy 通常在剩余约 30 天时续期，剩 14 天说明续期已经连续失败。 | 提到 21/30 天更早发现，但会与「Caddy 还没开始续期」的正常状态混淆。 |
| `WATCHDOG_DISK_MAX_PCT` | 85% | 与上传侧拒收线、`/healthz` 的 `HEALTHZ_DISK_MIN_FREE_RATIO=0.15`（即已用 85%）完全对齐；两处口径必须一致。 | 降到 80% 会先于上传拒收告警，属于提前预警，不是错误。 |
| `WATCHDOG_BACKUP_MAX_AGE_HOURS` | 26 h | 任务要求 26 小时内成功过；按每小时备份 + 2 小时余量理解。 | 数据库 RPO 是 ≤1 小时，26 h 意味着最坏要过一天才发现备份全挂，见 Q3。 |
| `WATCHDOG_HEALTH_TIMEOUT_SEC` | 10 s | `/healthz` 最坏约 2.5 s（数据库与队列并行、各自 2.5 s 超时），10 s 只用于覆盖建连/容器 exec 抖动。 | 降到 5 s 仍够用，但容器冷启动时可能误报。 |
| 探测频率 | 脚本不内置 | 单次执行，频率交给 cron / uptime 服务。决策台账写的是外部探针 3 分钟、连续 2 次失败；本机 watchdog 建议 5 分钟。 | 加密到 1 分钟只增加请求与告警量，不改变发现能力。 |
| 转码队列阈值 | 不在本线程 | 沿用 `/healthz`：待处理 >50、最老 >1800 s、processing 心跳 >10 分钟。`probe` 只读这些结果，不另设阈值。 | 改这些值要改业务代码里的 env，不属于本线程。 |

固定不变的保守判定：

- `probe.sh`：HTTP 非 200、任一项 `checks.*.status != ok`、JSON 解析失败、TLS 剩余天数低于阈值，
  任一成立即 `result=fail`、退出码 1。**没有**「只告警不失败」的降级路径。
- `watchdog.sh`：媒体目录不存在、备份日志不存在或读不到，一律按失败处理，不当作「跳过」；
  只有明确「这不是生产机」时才应手工覆盖路径。
- 两个脚本默认只读：`probe` 只发 GET；`watchdog` 只做 `docker inspect/exec`、`curl GET`、`df`、读日志。
  `--dry-run` 不发起任何请求。

## 2. 需要维护者裁决的问题

### Q1. 告警渠道选哪个？

- 选项：邮件 / 飞书群机器人 / 外部 uptime 服务（可组合）。
- 当前实现：三个都没启用。`ALERT_WEBHOOK_URL` 为空时失败只打印跳过原因，退出码仍非零；
  即使配置了地址，不加 `--notify` 也不发送。
- 建议：外部 uptime 管可达性与证书 + 本机 cron 管容器/磁盘/备份 + 飞书 webhook 收本机告警，邮件备用。
- 需要裁决：是否允许把 webhook 地址放到 VPS 的 `/etc/cindow/alert.env`；是否接受飞书群机器人
  （若开启签名校验，当前脚本不支持加签，需要改代码）。

### Q2. 探测频率与告警去重

- 决策台账：外部探针 3 分钟一次、连续 2 次失败告警。脚本本身无状态，每次运行独立判断。
- 当前实现：不内置去重、不写状态文件（写文件会破坏「只读默认」）。失败时每次运行都会输出并
  （若启用）发送一次告警。
- 风险：cron 每 5 分钟失败一次，飞书群会被刷屏，且可能触发机器人限流。
- 选项：a) 只让外部 uptime 发告警，cron 只写日志；b) 增加「告警冷却 30 分钟」的状态文件（会写本地状态）；
  c) 由外部服务做重试/去重。需要裁决 a/b/c。

### Q3. 备份 26 小时窗口是否过宽？

- 现状：数据库每小时备份，RPO ≤1 小时；`watchdog` 按任务要求用 26 小时。
- 后果：连续 25 小时备份失败也不会告警，与 RPO 承诺不匹配。
- 建议：改成 3 小时（允许两次连续失败 + 一次长备份）；但本线程按任务要求实现 26 小时，未擅自收紧。
- 需要裁决：`WATCHDOG_BACKUP_MAX_AGE_HOURS` 最终取值。

### Q4. `/healthz` 查数据库，与「外部探针探测不查数据库」的决策冲突

- `docs/decisions.md` 的「可用性监控的分工」写：外部探针探测「不查数据库的 `/healthz`」，
  只负责整机可达性与证书；数据库由本地 cron 负责。
- 实际实现：`src/app/healthz/route.ts` 会查数据库、磁盘和转码队列，任何一项失败都返 503。
- 当前实现：`probe.sh` 按实际行为判定，数据库挂了也会失败。这更保守，但会让外部监控与本地
  watchdog 同时告警，也会让「数据库短暂抖动」被外部服务判成整站不可用。
- 选项：a) 保持现状（双重告警）；b) 另加一个不查数据库的轻量端点（需要改业务代码，超出本线程）；
  c) 外部探针改探测首页而不是 `/healthz`（首页也依赖数据库，问题依旧）。
- 需要裁决：接受双重告警，还是排期做轻量端点。

### Q5. 证书检查没有真实环境可验证

- 当前部署是 IP 直连、`SITE_ADDRESS=http://<IP>`，没有证书；`probe.sh` 对 http 目标输出
  `tls_days=na` 并跳过证书检查。
- https 分支只做了逻辑实现：用 `openssl s_client` 取 `notAfter`，GNU/BSD 两种 `date` 解析都写了，
  但没有对真实域名跑过；如果解析失败会判 `tls_probe_failed`（保守失败）。
- 需要裁决/确认：绑定域名后，证书检查是否作为发布门槛（建议先在测试域名上跑一周再启用）。

### Q6. watchdog 的 `/healthz` 探测路径

- 生产 compose 没有把 app 的 3000 端口映射到宿主机；Caddy 在 80/443。因此：
  - 默认：`docker exec cindow-app-1 node -e 'fetch(127.0.0.1:3000/healthz)'`，绕过 Caddy 与证书；
  - 可选：设置 `WATCHDOG_HEALTH_URL` 后改用 curl，需要同时设置 `WATCHDOG_HEALTH_HOST`（Caddy 按 Host 匹配站点）。
- 未验证：默认的容器内 exec 路径没有真实 app 容器可测（本机只有别的线程临时起的 postgres）；
  已实跑的是 curl 模式。
- 需要裁决：生产上以哪种为准；若允许映射 `127.0.0.1:3000:3000`，curl 模式会更简单（但改 compose 不属于本线程）。

### Q7. 备份日志没有逐行时间戳，且两套备份脚本日志去向不同

- `scripts/backup-db.sh`（cron 版）只输出 `[backup] 完成`，cron 直接追加到 `/var/log/cindow/backup.log`，
  日志行本身不带时间；另一线程新增的 `scripts/backup.sh`（restic 版）走 systemd，默认只进 journald，
  没有同名文件；`scripts/backup-healthcheck.sh` 则直接查 restic 最新快照年龄（同样 26h）。
- 当前实现：用日志文件的 mtime 判断「多久没更新」，用最后一条非空行是否含「完成」判断最后一次是否成功。
  这能覆盖「脚本跑失败」和「cron 没跑」，但无法定位「具体哪一小时成功」。
- 风险：若生产切到 systemd 版而没把输出落文件，`watchdog` 会报「备份日志不存在」；两套检查也重复。
- 需要裁决：a) 固定用哪套备份（cron 版 / systemd 版）；b) 若用 systemd，是否给 unit 加
  `StandardOutput=append:/var/log/cindow/backup.log`，或让 `watchdog` 的 `BACKUP_LOG` 指向该文件；
  c) 是否让备份脚本每行带 UTC 时间戳（本线程按约束未改别的线程脚本）。

### Q8. 仓库/部署路径在文档里不一致

- `deploy/README.md` 用 `/opt/cindow`；`docs/ops-schedule.md` 的 cron 用 `/srv/cindow`。
- 当前实现：脚本用自身位置推导仓库根（`dirname $0/..`），不依赖绝对路径；文档统一用 `$REPO` 占位。
- 需要裁决：生产实际路径到底是哪一个，统一文档与 cron。

### Q9. 备份 cron 的连接串与「5432 未发布」矛盾

- `docs/ops-schedule.md` 的 cron 用 `postgresql://cindow@127.0.0.1:5432/cindow`；
  但 `deploy/docker-compose.prod.yml` 的 postgres 没有 `ports`，宿主机连不上 127.0.0.1:5432。
- 另一线程新增的 `scripts/backup.sh` 默认 `PG_DUMP_MODE=compose`，在 postgres 容器内执行 `pg_dump`，
  已经绕开这个问题；只有旧的 cron 版 `backup-db.sh` 仍按 localhost 连接。
- 当前实现：`watchdog` 只读日志，不受影响；`runbook` 里手工备份改用 `docker compose exec pg_dump`。
- 需要裁决：a) 给 postgres 加 `127.0.0.1:5432:5432` 映射；b) 备份统一用 `compose exec` 模式；
  c) 备份容器化。不要为了备份把 5432 暴露到公网。

### Q10. worker 实际消费的命令与代码不一致

- `deploy/docker-compose.prod.yml` 的 worker 跑 `npx tsx scripts/sweeper.ts`（旧脚本，只回收 Video 状态）；
  队列消费脚本是 `scripts/transcode-worker.ts`（`npm run worker:transcode`）。
- 后果：按当前编排，`TranscodeJob` 的 pending 不会被消费，`/healthz` 的 transcodeQueue 会持续 fail。
- 当前实现：`watchdog` 不判断这件事（超出「存活性」范围），`runbook` 第 4 节给了临时 `compose exec` 补消费者的命令。
- 需要裁决：把 compose 的 worker command 改成 `npm run worker:transcode`（单归属文件，需维护者改）。

### Q11. 容器名/项目名耦合

- 默认按 compose 的 `name: cindow` + 服务名拼容器名（`cindow-app-1` 等）。
- 若生产用 `-p` 改了项目名，`watchdog` 会全部报「容器不存在」；可设 `COMPOSE_PROJECT` 或 `WATCHDOG_CONTAINERS` 覆盖。
- 需要裁决：是否固定项目名，或改为 `docker compose ps` 动态发现（会多依赖 compose 插件）。

### Q12. 是否要短信/电话告警

- 当前只讨论邮件、飞书、uptime 服务；三者都依赖网络与第三方可用性。
- 若要求「半夜也必须叫醒」，需要电话/短信通道（有成本），且要单独裁决供应商与费用。

## 3. 没有真实环境验证的部分

| 部分 | 情况 |
| --- | --- |
| TLS 到期天数 | 当前站点没有域名/证书，https 分支没有真实证书可跑；只验证了 http 分支输出 `tls_days=na` |
| 容器内 `/healthz` exec 路径 | 本机没有生产的 app 容器，未实跑；实跑的是 `WATCHDOG_HEALTH_URL` 的 curl 路径 |
| 生产路径 | `/var/data/cindow/media`、`/var/log/cindow/backup.log` 在本机不存在；测试用 `/tmp` 临时目录替代 |
| 备份日志真实格式 | 依据 `scripts/backup-db.sh` 的 `[backup] 完成` 与 `docs/ops-schedule.md` 的重定向路径；测试用同格式的合成日志 |
| webhook 实际发送 | 按约束没有向任何外部服务发消息；发送代码只做了语法检查 |
| DDoS / 被墙判断命令 | 只写进 runbook，未执行；`fail2ban`、`mtr`、`ufw` 是否安装取决于机器 |
| 真实证书续期流程 | 未触发 ACME，未验证 80 端口可达性与 DNS-01 方案 |

## 4. 本地实跑结论（详见交付说明）

- `probe.sh` 正常：`http=200 healthz=ok result=ok`、退出 0。
- `probe.sh` 故障：模拟 503 + database fail，输出 `reasons=http_503,healthz_fail,db_fail`、退出 1。
- `probe.sh` 慢响应：阈值 100 ms 时 3742 ms 响应判 `reasons=slow`、退出 1。
- `probe.sh` 缺依赖：空 `PATH` 下明确提示缺 `curl jq`、退出 3。
- `watchdog.sh` 正常：容器、200、磁盘 73%、备份 0 h 全部通过、退出 0。
- `watchdog.sh` 故障：缺容器 + 503 + 磁盘超阈值 + 备份旧且最后一行失败，全部列出、退出 1。

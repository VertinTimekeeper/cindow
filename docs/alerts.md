# 告警路径：邮件 / 飞书 webhook / 外部 uptime 服务

本文件只说明「怎么配置、能覆盖什么、有什么限制」。仓库里的 `scripts/probe.sh` 与
`scripts/watchdog.sh` **默认不向任何外部服务发送消息**：它们把结果写到 stdout / stderr，
用退出码表达成败；只有同时满足「配置了 `ALERT_WEBHOOK_URL`」和「命令行加了 `--notify`」
才会 POST。未配置时的行为见文末「默认行为」。

先分清两条线（与 `docs/decisions.md` 的「可用性监控的分工」一致）：

| 线 | 谁来看 | 覆盖 |
| --- | --- | --- |
| 站外可达性 + 证书到期 | 外部 uptime 服务 | 整机是否可达、TLS 是否快过期 |
| 容器、`/healthz`、磁盘、备份 | 本机 cron 跑 `watchdog.sh` | 只有登录机器才看得到的指标 |

> 整机宕机时，跑在整机上的 cron 发不出任何告警；反之，外部服务看不到磁盘和备份。
> 两条线都配才算补齐。

## 方案 A：邮件（cron + msmtp）

适合「只想要一个免费兜底」的场景。脚本本身不调用 `mail`：让 cron 的 `MAILTO`
把非零退出时打印的内容寄出去，避免把 SMTP 配置硬编码进脚本、也避免 SMTP 失败污染退出码。

### 配置步骤（Ubuntu 24.04）

```bash
sudo apt-get install -y msmtp msmtp-mta
sudo install -o "$USER" -m 600 /dev/null /etc/msmtprc
```

`/etc/msmtprc`（把示例值换成你自己的 SMTP 提供商参数）：

```conf
defaults
auth on
tls on
tls_trust_file /etc/ssl/certs/ca-certificates.crt

account default
host smtp.example.com
port 587
user alert@example.com
password <应用专用密码，不要用登录密码>
from alert@example.com
```

先手工验证一次（这一步会真的发信，确认后再接进 cron）：

```bash
printf 'Subject: cindow smtp test\n\nif you can read this, msmtp works\n' | msmtp you@example.com
```

crontab 顶部加 `MAILTO`，然后挂上巡检：

```cron
SHELL=/bin/bash
MAILTO=you@example.com
*/5 * * * * cd /srv/cindow && scripts/watchdog.sh >> /var/log/cindow/watchdog.log 2>&1
*/3 * * * * cd /srv/cindow && PROBE_URL=https://example.com/healthz scripts/probe.sh >> /var/log/cindow/probe.log 2>&1
```

> 站外探针通常交给外部 uptime 服务执行；在 VPS 上跑 `probe.sh` 只能验证「从本机出去再回来」，
> 测不到本地网络故障，也测不到整机宕机。

### 限制

- 很多 VPS 主机商封 25 端口；587/465 通常可用，但要看 SMTP 提供商是否允许。
- 退信、进垃圾箱、发信频率限制都要自己盯；邮件不是「必达」通道。
- 整机宕机时没有邮件（cron 在宕机的机器上）。
- 每次失败都会寄一封，没有去重；见 `docs/open-questions-ops.md` 的去重问题。
- `MAILTO` 只在 cron 有输出时发信；脚本失败会打印原因，所以能触发。

## 方案 B：飞书群自定义机器人 webhook

适合「手机能立刻看到」且不想自建服务。只发文本，不建卡片、不 @ 人。

### 配置步骤

1. 飞书群 → 设置 → 群机器人 → 添加机器人 → 自定义机器人 → 起名并复制 Webhook 地址。
2. 安全设置：优先用 **IP 白名单**（填 VPS 出口 IP）。
   若启用 **签名校验**，当前 `probe.sh` / `watchdog.sh` **没有实现加签**，请求会被拒；
   要么关闭签名校验，要么先改脚本实现 `timestamp + "\n" + secret` 的 HMAC-SHA256 签名。
3. 把变量放到仓库外的环境文件（不要提交到 git）：

```bash
sudo install -o "$USER" -m 600 /dev/null /etc/cindow/alert.env
```

```sh
# /etc/cindow/alert.env
ALERT_WEBHOOK_URL=https://open.feishu.cn/open-apis/bot/v2/hook/xxxxxxxx
ALERT_WEBHOOK_FORMAT=feishu
```

4. cron 里显式加 `--notify`，并把环境文件读进来：

```cron
SHELL=/bin/bash
*/5 * * * * cd /srv/cindow && set -a && . /etc/cindow/alert.env && set +a && scripts/watchdog.sh --notify >> /var/log/cindow/watchdog.log 2>&1
*/3 * * * * cd /srv/cindow && set -a && . /etc/cindow/alert.env && set +a && PROBE_URL=https://example.com/healthz scripts/probe.sh --notify >> /var/log/cindow/probe.log 2>&1
```

5. 验证（会真的发一条消息，只在配置完成后执行一次）：

```bash
set -a; . /etc/cindow/alert.env; set +a
curl -fsS -X POST -H 'Content-Type: application/json' \
  -d '{"msg_type":"text","content":{"text":"cindow webhook test"}}' \
  "$ALERT_WEBHOOK_URL"
```

### 限制

- 机器人有频率限制，失败风暴时会被限流（具体额度以飞书官方文档为准），告警可能丢。
- Webhook 地址等同于写权限，泄漏后任何人都能往群里发消息；只放 `chmod 600` 的环境文件。
- 群必须存在、机器人未被移除；换群要同步换地址。
- 整机宕机时脚本发不出消息；仍需外部 uptime 服务。
- 脚本没有重试队列，发送失败只打印一行到 stderr；cron 日志里能查到。
- 默认文本消息不含 @；要 @ 人需改成 `post`/`interactive` 卡片并加 `at` 字段，当前未实现。

## 方案 C：Uptime Kuma / UptimeRobot / Better Stack 等外部合成监控

适合「整机不可达」和「证书到期」。按决策台账，探测间隔 3 分钟、连续 2 次失败才告警。

### 配置步骤（以 Uptime Kuma 为例）

自建请放在**另一台机器或另一家云**上，不要和站点同机：

```bash
docker run -d --restart=always --name uptime-kuma \
  -p 3001:3001 -v uptime-kuma:/app/data louislam/uptime-kuma:1
```

在 Kuma 里新建 HTTP(s) 监控：

| 项 | 值 |
| --- | --- |
| URL | `https://<你的域名>/healthz`（IP 直连阶段用 `http://<公网IP>/healthz`，此时没有证书监控） |
| 心跳间隔 | `180` 秒（3 分钟） |
| 重试次数 | `2`（连续两次失败才告警） |
| 超时 | `10` 秒 |
| 接受的状态码 | `200` |
| 关键字 | `"status":"ok"`（`/healthz` 的 JSON 是紧凑输出，无空格） |
| 证书到期提醒 | 开启（绑定域名后才有意义） |

通知渠道填飞书/邮件/Telegram 等；Kuma 自带重试与去重，比脚本直接刷屏更合适。

SaaS 版本（UptimeRobot / Better Stack）把同样的 URL、180 秒、2 次重试、证书提醒填进去即可；
免费额度和最短探测间隔以各家官网为准。

### 限制

- 只能看到「HTTP 是否可达、返回什么、证书剩多久」，看不到磁盘、备份、容器。
- 自建 Kuma 与站点同机时，整机宕机它一起宕，等于没有。
- 免费套餐通常限制监控数量与最短间隔，且可能要求信用卡。
- 探测来自公网，可能被 WAF / 防火墙 / 地域策略误伤；需要放行探测源或改用多地域。
- `/healthz` 目前会查数据库：数据库挂掉时外部监控也会报「站点不可用」。这是保守口径，
  但与决策台账里「外部探针探测不查数据库的 `/healthz`」不一致，见 open questions。

## 三种方案对比

| 能力 | 邮件 | 飞书 webhook | 外部 uptime |
| --- | --- | --- | --- |
| 整机宕机可发现 | 否 | 否 | 是 |
| 证书到期可发现 | 需自己解析证书 | 否（脚本可查，但依赖整机活着） | 是（Kuma/Better Stack 自带） |
| 磁盘/备份/容器 | 是（watchdog） | 是（watchdog） | 否 |
| 去重/重试 | 否 | 否 | 是 |
| 额外成本 | SMTP 账号 | 免费 | 免费档有额度限制 |
| 主要风险 | 进垃圾箱、25 端口被封 | 限流、webhook 泄漏 | 服务依赖、地域误判 |

最省心的组合：**外部 uptime 管可达性与证书 + 本机 cron 管容器/磁盘/备份 + 飞书 webhook 收本机告警**，
邮件只作为备用。三项都不配置时，故障只体现在退出码和日志里，不会有人收到通知。

## 默认行为（未配置时）

- `ALERT_WEBHOOK_URL` 为空：失败时 stderr 打印
  `告警跳过：ALERT_WEBHOOK_URL 未配置（失败只体现在退出码与本行输出）`，退出码仍为 1。
- 配置了 URL 但没加 `--notify`：stderr 打印
  `告警跳过：已配置 ALERT_WEBHOOK_URL，但未加 --notify（默认只读）`，不发送。
- 发送失败：stderr 打印 `告警发送失败（不影响退出码；检查 ALERT_WEBHOOK_URL 与网络）`。
- 退出码：`0` 正常；`1` 有异常；`2` 用法/配置错误；`3` 缺少依赖。
  外部 uptime 或 cron 只认「非零即告警」也能工作。

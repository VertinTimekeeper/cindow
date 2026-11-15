# 部署前人工确认清单

本清单是**上线前必须由人逐项确认**的检查点，脚本不会替你做判断。按顺序执行，前一项不通过不要进入下一项。

约定：`<域名>` 换成正式域名，`<IP>` 换成服务器公网 IP；命令默认在服务器上 `/opt/cindow/deploy` 目录执行（标了「本机」的在你的 Mac 上执行）。

先做一次零成本自检，确认 compose 文件本身没问题：

```sh
docker compose -f docker-compose.prod.yml config >/dev/null && echo "compose config OK"
```

- 通过：输出 `compose config OK`
- 不通过：会打印缺哪个变量或哪一行语法错，先修 `.env` / compose 再继续

---

## 1. DNS 与证书

**怎么确认**

```sh
# 本机
dig +short <域名>
# 服务器上，caddy 启动后
docker compose -f docker-compose.prod.yml logs --tail=50 caddy | grep -i "certificate obtained"
```

- 通过：`dig` 输出的 IP 与 `<IP>` 完全一致；日志出现 `certificate obtained successfully`
- 不通过：`dig` 无输出或 IP 不对；日志反复出现 `challenge failed`

**不满足会怎样**

Caddy 签不下证书，HTTPS 打不开；浏览器报证书错误，`http://<域名>` 会一直跳到一个打不开的 `https://`。DNS 未生效时不要反复重启容器，等 TTL 过后再重试。

## 2. 防火墙（云安全列表 + 宿主 iptables 两层）

**怎么确认**

```sh
sudo iptables -S INPUT | grep -- '--dport'
# 本机
nc -vz <IP> 443
```

- 通过：iptables 里能看到 `--dport 80 -j ACCEPT` 与 `--dport 443 -j ACCEPT`；`nc` 输出 `succeeded`
- 也必须在云控制台的安全列表里放行 80/443（来源 `0.0.0.0/0`），这一层 `iptables` 看不到
- 不通过：`nc` 超时，或 iptables 里只有 22

**不满足会怎样**

外部完全连不上站点；更隐蔽的是 80 被拦导致 ACME HTTP-01 校验失败，表现为「域名解析对、证书就是签不下来」。不要为了排查把默认策略改成 DROP。

## 3. AUTH_SECRET

**怎么确认**

还没有这个值就先生成一个（32 字节随机数，base64 编码）：

```sh
openssl rand -base64 32
```

把输出整行写进 `.env`（`AUTH_SECRET=<生成的值>`），再核对：

```sh
grep -c '^AUTH_SECRET=.\+' .env        # 期望 1
grep '^AUTH_SECRET=' .env | awk -F= '{print length($2)}'   # 期望 >= 32
```

- 通过：上面两条分别为 `1` 和 `>=32`
- 不通过：`0`，或长度只有几位

**不满足会怎样**

缺失或为空时，进程会在启动后立刻退出（`src/instrumentation.ts` 的启动自检，退出码 1），不会带病提供服务；日志里会有一句说明：

```text
[startup] 启动自检失败，进程退出：AUTH_SECRET 未配置。生产环境必须设置该变量（openssl rand -base64 32），否则 MFA 登录与恢复码无法工作，已拒绝启动。
```

compose 的 restart 策略会让容器反复重启，`docker compose -f docker-compose.prod.yml ps` 里 `app` 表现为 `Restarting`，健康检查也不会通过。会话签名强度不足或直接为空导致启动报错；换机时若 `AUTH_SECRET` 与数据库不一起迁移，所有已登录会话立即失效（用户被动重新登录）。空值不要指望「先跑起来再说」。

## 4. 数据库口令

**怎么确认**

```sh
grep -c '^POSTGRES_PASSWORD=.\+' .env   # 期望 1
grep '^POSTGRES_PASSWORD=' .env | grep -c '[/+=$]'   # 期望 0，不能含这些字符
docker compose -f docker-compose.prod.yml ps postgres   # 期望 Up (healthy)
ss -lntp | grep 5432                    # 期望没有 0.0.0.0:5432
```

- 通过：口令非空、只含字母数字、postgres 为 `healthy`、5432 未监听在公网地址
- 不通过：口令为空 / 含 `/ + =`（会破坏 `DATABASE_URL` 拼接）/ postgres 反复 `Restarting`

**不满足会怎样**

口令空或含特殊字符时 app 连不上库（`P1001` / 认证失败），整站不可用；5432 对公网可见等于把数据库暴露给扫描器，这是本项目唯一的一票否决项。

## 5. 备份口令（restic）

**怎么确认**

```sh
sudo ls -l /etc/cindow/restic.pass     # 期望 -r-------- 且大小 > 0
sudo grep -c '^RESTIC_PASSWORD=' /etc/cindow/backup.env   # 期望 0（只在文件里，不用明文变量）
sudo systemctl start cindow-backup.service && sudo journalctl -u cindow-backup -n 30 --no-pager
```

- 通过：口令文件权限 600 且非空；`backup.env` 里没有明文 `RESTIC_PASSWORD=`；备份日志里出现 `restic check` 且没有 `password is incorrect`
- 同时确认口令在密码管理器里另存了一份
- 不通过：口令文件为空 / 日志出现 `wrong password` / 只有你能在 shell history 里找到口令

**不满足会怎样**

口令丢失 = 备份永久打不开（restic 没有后门），等于没有备份；口令写进 `backup.env` 或命令行会被 `systemctl show`、`ps`、日志采集带走。本仓库脚本只从 `RESTIC_PASSWORD_FILE` 或 `RESTIC_PASSWORD` 读取，且不打印。

## 6. 磁盘水位

**怎么确认**

```sh
df -h /var/data /var/backups
du -sh /var/data/cindow/media
```

- 通过：两个分区使用率都 `< 80%`；剩余空间至少是媒体体量的 3 倍（一份 dump 临时文件 + 一份演练恢复副本 + 日常增长）
- 不通过：已用 ≥ 80%，或剩余空间不足媒体体量的 3 倍

**不满足会怎样**

备份中途写满磁盘：`pg_dump` 截断、postgres 写 WAL 失败（严重时库不可写）、恢复演练无法完成。磁盘 ≥ 90% 时上传接口会返回 507（`scripts/disk-alert.sh` 的拒收线），站点表现成「能打开但传不了视频」。

## 7. REALITY 端口不冲突

**怎么确认**

```sh
sudo ss -lntp '( sport = :80 or sport = :443 )'   # 期望只有 docker-proxy / caddy
sudo iptables -S INPUT | grep -E -- '--dport (80|443)'
```

- 通过：80/443 上没有 xray、sing-box 之类的进程；REALITY 使用的端口（如 8443、2053）与本站占用的 80/443 不重叠，也没有被 compose 映射
- 不通过：443 已被 REALITY 监听，或 REALITY 与 Caddy 抢同一个端口

**不满足会怎样**

Caddy 起不来（`bind: address already in use`），站点不可用；如果为了腾端口去改 REALITY 配置，可能把既有的代理入站弄断，这属于宿主运维事故。两边端口必须事先分工，不要在生产机上试错。

## 8. 首次迁移先于启动

**怎么确认**

`up -d` 之前先跑迁移（每次拉新代码后同理）：

```sh
docker compose --profile tools run --rm --build migrate
```

- 通过：最后一行 `All migrations have been successfully applied.`
- 不通过：`P1001` 表示连不上库（先 `up -d postgres`）；`P3009` 表示有失败迁移，按报错处理，不要带病启动

**不满足会怎样**

app 会连上一个没有表或结构落后的库：首页 500、登录 500，`/healthz` 的 database 项可能仍为 ok（`SELECT 1` 不需要表），排障时容易误判成代码问题。

## 9. 反代封禁与裸 IP

**怎么确认**

```sh
# fail2ban 两条 jail 都在
sudo fail2ban-client status
sudo fail2ban-client status cindow-caddy
sudo iptables -S DOCKER-USER

# 裸 IP 不返回应用页面
curl -sS -o /dev/null -w '%{http_code}\n' http://<IP>/
```

- 通过：`fail2ban-client status` 列出 `sshd` 与 `cindow-caddy`（文件名里是 `cindow-caddy`）；`curl` 返回 `000`（连接被断开）或非 200，且响应体不含站名
- 不通过：`fail2ban-client status` 报 `NOK: Failure`；`curl` 正常返回首页 HTML

**不满足会怎样**

401 爆破没有封禁层，只能靠 Caddy 限流（每 IP 每分钟 5 次登录），换 IP 即可绕过；裸 IP 能直接打开站点时，攻击者可以先打 IP 再慢慢试域名，也会绕过只按域名的证书与 Host 策略。

---

## 签收

| 项 | 确认人 | 日期 | 结果 |
| --- | --- | --- | --- |
| 1 DNS 与证书 | | | |
| 2 防火墙（云 + iptables） | | | |
| 3 AUTH_SECRET | | | |
| 4 数据库口令 | | | |
| 5 备份口令 | | | |
| 6 磁盘水位 | | | |
| 7 REALITY 端口 | | | |
| 8 首次迁移 | | | |
| 9 反代封禁与裸 IP | | | |

九项全部通过，才执行 `docker compose -f docker-compose.prod.yml up -d --build`。

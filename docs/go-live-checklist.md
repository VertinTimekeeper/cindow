# 上线验收清单

按顺序执行，前一项不通过不要进入下一项。**唯一的一票否决项是第 1 项**：5432 或 3000 对公网可见即不得上线。

约定：`<域名>` 替换为正式域名，`<IP>` 替换为服务器公网 IP，`<videoId>` 用一条已发布视频的 id。

## 1. 数据库与应用端口不对公网开放（阻断项）

```sh
nmap -Pn -p 22,80,443,3000,5432 <IP>
ss -lntp | grep -E ':(3000|5432)\b'
```

通过标准：nmap 只有 22/80/443 是 open，3000 与 5432 为 closed/filtered；`ss` 中 3000、5432 只监听 `127.0.0.1` 或 Docker 内网地址。任一对外可见即停止上线。

## 2. 裸 IP 不返回应用页面

```sh
curl -sS -o /tmp/ip.html -w '%{http_code}\n' http://<IP>/
curl -sS -o /tmp/ip-https.html -w '%{http_code}\n' -k https://<IP>/
grep -c "Cindow" /tmp/ip.html /tmp/ip-https.html
```

通过标准：状态码不是 200，或返回体不含站点标题/导航（`grep -c` 为 0）；不能出现可用的应用首页。

## 3. 注册接口返回 404

```sh
curl -sS -o /dev/null -w '%{http_code} %{size_download}\n' \
  -X POST https://<域名>/api/auth/register \
  -H 'Content-Type: application/json' -d '{"username":"x","password":"x"}'
```

通过标准：输出 `404 0`，即状态码 404 且响应体为空。

## 4. 登录 Cookie 四个标志齐全

```sh
curl -si -X POST https://<域名>/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"demo","password":"<demo 密码>"}' | grep -i '^set-cookie'
```

通过标准：`Set-Cookie` 同时包含 `HttpOnly`、`Secure`、`SameSite=Lax`（或 `Strict`）、`Path=/`。

## 5. 无签名访问媒体返回 403 且带 X-Cindow-Auth

```sh
curl -sSI https://<域名>/media/<videoId>/poster.webp | grep -Ei '^(HTTP|X-Cindow-Auth)'
```

通过标准：`403`，响应体为空，响应头含 `X-Cindow-Auth: INVALID`（签名有效但已过期时为 `EXPIRED`），且带 `Cache-Control: no-store`。有效签名链接应返回 `206`（Range）或 `200`，不应出现无签名仍返回 `200` 的情况。签名校验必须覆盖媒体版本号，换源后旧签名应返回 `403` 且带 `X-Cindow-Auth: INVALID`。

## 6. 连续登录触发 429

```sh
for i in $(seq 1 6); do
  curl -sS -o /dev/null -w "%{http_code}\n" -X POST https://<域名>/api/auth/login \
    -H 'Content-Type: application/json' -d '{"username":"nobody","password":"wrong"}'
done
```

通过标准：前 5 次为 401 或 400，第 6 次为 429（Caddy 登录档 5 次/分）。

## 7. 整链转码与播放

```sh
# 在 studio 上传一个示例文件后，观察 worker 与数据库状态
sqlite3 /path/to/dev.db "select id,status from Video order by createdAt desc limit 3;"   # 本地
# 生产：psql "$DATABASE_URL" -c "select id,status from videos order by created_at desc limit 3;"
curl -sSI -H 'Range: bytes=0-1023' https://<域名>/media/<videoId>/clip-720p.mp4 | head -n 5
```

通过标准：视频状态从 `processing` 变为 `published`；`poster.webp` 与 `thumb.webp` 均存在；Range 请求返回 `206` 且 `Content-Range` 正确；浏览器可播放并拖动进度条，弹幕按时间轴出现。

## 8. 响应头包含 CSP 与 X-Robots-Tag

```sh
curl -sSI https://<域名>/ | grep -Ei '^(content-security-policy|x-robots-tag)'
```

通过标准：CSP 含 `nonce-` 与 `strict-dynamic`，且不含 `script-src 'self' 'unsafe-inline'`；`X-Robots-Tag` 含 `noindex`。两次请求的 nonce 必须不同。

## 9. SSH 口令登录已关闭

```sh
sudo sshd -T | grep -i '^passwordauthentication'
sudo sshd -T | grep -i '^permitrootlogin'
```

通过标准：`passwordauthentication no`；`permitrootlogin` 为 `no` 或 `prohibit-password`。

## 10. 裸 IP 的 80 端口仍能完成 ACME 校验

```sh
curl -sSI http://<IP>/.well-known/acme-challenge/probe | head -n 1
openssl s_client -connect <域名>:443 -servername <域名> </dev/null 2>/dev/null | grep -E 'subject=|issuer='
```

通过标准：80 端口由 Caddy 响应而不是连接被拒；证书由 Let's Encrypt 签发且未过期；Caddy 日志中最近一次 ACME 校验成功。

## 11. verify-restore.sh 三项全过

```sh
DATABASE_URL="postgresql://..." TARGET_DATABASE_URL="postgresql://.../cindow_restore" \
  BACKUP_DIR=/var/backups/cindow bash scripts/verify-restore.sh
```

通过标准：dump 文件读取成功、manifest 读取成功、逐表 `restored >= baseline` 全部通过，脚本退出码 0。

## 12. 备份与 sweeper 定时任务存在且上次退出码为 0

```sh
crontab -l | grep -E 'backup-db\.sh|sweeper\.ts'
tail -n 20 /var/log/cindow/backup.log /var/log/cindow/sweeper.log
```

通过标准：两条 cron 均存在；最近一次执行日志无 `error`/`failed`，且备份目录里有新的 `cindow-<UTC 时间戳>.dump` 与同名 `.manifest.json`。

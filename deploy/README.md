# Cindow 部署手册（甲骨文云 · 手把手版）

面向第一次配云端服务器的人。全程只用 macOS 自带的「终端」，不需要装 PuTTY、FinalShell、宝塔之类的额外工具，也不需要付费面板。

> 文中所有 `<>` 包起来的地方都要换成你自己的值。三个必换项先列在这里：
> 1. `<私钥路径>`：下载到的 SSH 私钥，例如 `~/Downloads/ssh-key-2026-11-13.key`
> 2. `<公网IP>`：甲骨文云控制台里这台机器的 Public IP
> 3. `<你的域名>`：可选；没有域名也能先跑起来，只是没有 HTTPS

---

## 第 1 步：拿到公网 IP 和私钥

在甲骨文云控制台进入「计算 → 实例 → 你的实例」，记下 **Public IP address**。
创建实例时下载的私钥文件（`.key`）如果还在「下载」文件夹，先把它挪到 `~/.ssh/`。

验证（在 Mac 终端执行）：

```bash
ls -l ~/Downloads/*.key
```

- 成功：能看到你那个 `.key` 文件，形如 `-rw-r--r--@ 1 you staff 1675 ... ssh-key-2026-11-13.key`
- 失败：`No such file or directory` —— 说明文件没下载或路径不对，回控制台重新下载

## 第 2 步：把私钥权限改成 600

SSH 拒绝使用权限过松的私钥，这是新手最常踩的第一个坑。

```bash
mkdir -p ~/.ssh
mv ~/Downloads/ssh-key-2026-11-13.key ~/.ssh/oracle.key
chmod 600 ~/.ssh/oracle.key
```

验证：

```bash
ls -l ~/.ssh/oracle.key
```

- 成功：权限位是 `-rw-------`
- 失败：还是 `-rw-r--r--` —— `chmod` 没生效，或文件在别处，重跑上面两条命令

## 第 3 步：先在云控制台放行 80 / 443

甲骨文云除了系统里的防火墙，还有一层「安全列表」，两层都放行才通。

控制台路径：实例详情 → 「主要 VNIC」→ 子网 → 安全列表 → 添加入站规则。
需要两条：来源 `0.0.0.0/0`、协议 `TCP`、端口 `80`；再来一条端口 `443`。

验证（在 Mac 终端，换成本机 IP）：

```bash
nc -vz <公网IP> 443
```

- 成功：`Connection to <公网IP> port 443 [tcp/https] succeeded!`
- 失败：`Operation timed out` —— 安全列表没加对，或实例没运行

## 第 4 步：用 SSH 登录服务器

```bash
ssh -i ~/.ssh/oracle.key ubuntu@<公网IP>
```

- 成功：提示符变成 `ubuntu@instance-...:~$`
- 失败：`Permission denied (publickey)` —— 私钥不对或用户名不是 `ubuntu`（甲骨文 Ubuntu 镜像默认用户是 `ubuntu`，不是 `root`）
- 失败：`WARNING: UNPROTECTED PRIVATE KEY FILE` —— 回到第 2 步改权限

## 第 5 步：把代码放到服务器上

```bash
sudo mkdir -p /opt/cindow && sudo chown -R ubuntu:ubuntu /opt/cindow
git clone <仓库地址> /opt/cindow
cd /opt/cindow
```

验证：

```bash
ls /opt/cindow/deploy
```

- 成功：列出 `bootstrap.sh`、`docker-compose.prod.yml`、`Caddyfile`、`.env.example`、`README.md`
- 失败：`No such file or directory` —— 克隆没成功，或克隆到了别的目录

## 第 6 步：跑一次首装脚本

```bash
sudo bash /opt/cindow/deploy/bootstrap.sh
```

脚本做六件事：建普通用户 `ciondow` 并给 sudo、装 Docker 与 compose 插件、建 2 GB swap 并把 `vm.swappiness` 设为 10、时区改成 `Asia/Shanghai`、修正甲骨文镜像「只放行 22」的 iptables 规则（追加 22/80/443 并持久化）、装 fail2ban 并开 Docker 日志轮转。

重复执行是安全的：已存在的用户、swap、规则都会跳过。

验证：

```bash
swapon --show && timedatectl | grep "Time zone" && docker compose version
```

- 成功：能看到 `/swapfile` 一行且大小 2G、`Time zone: Asia/Shanghai (CST, +0800)`、`Docker Compose version v2.x`
- 失败：`docker compose` 报 `'compose' is not a docker command` —— 装的是旧版 `docker-compose`，执行 `sudo apt-get install -y docker-compose-v2` 后重试

## 第 7 步：确认端口真的放行了

```bash
sudo iptables -S INPUT | grep -- '--dport'
```

- 成功：至少能看到 `--dport 22`、`--dport 80`、`--dport 443` 三条 `-j ACCEPT`
- 失败：没有 80/443 —— 脚本没跑完，重跑第 6 步；此时**不要**自己改 `iptables -P`，那会把 SSH 断掉

## 第 8 步：重新登录，让 docker 组生效

```bash
exit
ssh -i ~/.ssh/oracle.key ubuntu@<公网IP>
docker ps
```

- 成功：`docker ps` 输出表头（`CONTAINER ID  IMAGE ...`），没有 `permission denied`
- 失败：`permission denied while trying to connect to the Docker daemon` —— 组权限还没生效，注销重登一次

## 第 9 步：填环境变量

```bash
cd /opt/cindow/deploy
cp .env.example .env
chmod 600 .env
```

用 `nano .env` 打开，至少改这四项：

| 变量 | 改成什么 |
| --- | --- |
| `SITE_ADDRESS` | `https://<你的域名>`；没域名就写 `http://<公网IP>` |
| `NEXT_PUBLIC_SITE_URL` | 与上一行一致 |
| `POSTGRES_PASSWORD` | 用 `openssl rand -base64 24 \| tr -d '/+=' \| cut -c1-24` 生成 |
| `APP_TAG` | 保持 `prod` 即可 |

验证：

```bash
grep -E '^(SITE_ADDRESS|POSTGRES_PASSWORD)=' .env
```

- 成功：两行都有值，`POSTGRES_PASSWORD` 不是空的
- 失败：`POSTGRES_PASSWORD=` 后面空的 —— 容器会起不来，回填后重来

## 第 10 步：生成媒体签名密钥

```bash
openssl rand -base64 32
```

把输出填进 `.env` 的 `MEDIA_SIGNING_KEY_PRIMARY=`，然后：

```bash
sudo mkdir -p /var/data/cindow/secrets
sudo sh -c 'printf "{\"primary\":\"%s\"}\n" "$(grep ^MEDIA_SIGNING_KEY_PRIMARY= /opt/cindow/deploy/.env | cut -d= -f2-)" > /var/data/cindow/secrets/media_keys.json'
sudo chmod 600 /var/data/cindow/secrets/media_keys.json
```

验证：

```bash
sudo cat /var/data/cindow/secrets/media_keys.json
```

- 成功：`{"primary":"<一长串字符>"}`，且密码位那一行不为空
- 失败：打印出 `{"primary":""}` —— 第 9 步的 `MEDIA_SIGNING_KEY_PRIMARY` 还是空的

## 第 11 步：确认域名已经指到这台机器

没有域名可跳过本步，直接用 IP 访问。

```bash
dig +short <你的域名>
```

- 成功：输出与 `<公网IP>` 相同
- 失败：没有输出或输出别的 IP —— A 记录没生效，等几分钟；证书申请会失败

## 第 12 步：构建镜像

> **前置条件（当前仓库的唯一阻塞项）**：仓库根目录需要有 `Dockerfile` 才能构建 `app` 与 `worker`。
> 现在仓库里只有 `Dockerfile.caddy`，所以这一步会因为找不到 `Dockerfile` 而失败。
> 补上根目录 `Dockerfile` 后再执行；`deploy/` 里的配置本身不需要改。

```bash
cd /opt/cindow/deploy
sudo docker compose -f docker-compose.prod.yml build
```

- 成功：最后一行是 `naming to docker.io/library/cindow-app:prod done` 之类，退出码 0
- 失败：`failed to read dockerfile: open Dockerfile: no such file or directory` —— 就是上面说的缺 `Dockerfile`

## 第 13 步：拉起容器

```bash
sudo docker compose -f docker-compose.prod.yml up -d
```

验证：

```bash
sudo docker compose -f docker-compose.prod.yml ps
```

- 成功：四个服务 `app`、`worker`、`postgres`、`caddy` 都是 `Up`，`postgres` 后面还带 `(healthy)`
- 失败：`postgres` 显示 `Restarting` —— 多半是宿主目录权限问题，执行 `sudo chown -R 999:999 /var/data/cindow/pgdata` 再 `up -d`

## 第 14 步：看应用日志

```bash
sudo docker compose -f docker-compose.prod.yml logs -f --tail=50 app
```

- 成功：看到 `▲ Next.js` 和 `Ready in ...`，或 `Listening on 3000`，没有连续报错
- 失败：反复打印 `Error: P1001: Can't reach database server` —— 数据库没起来，先看 `logs postgres`
- 退出日志：按 `Ctrl + C`（不会停容器）

## 第 15 步：从服务器本机自测

```bash
curl -s -o /dev/null -w '%{http_code}\n' -H 'Host: <你的域名>' http://127.0.0.1/
```

- 成功：`308`（HTTP 跳 HTTPS）或 `200`
- 失败：`502` —— app 没起来，回第 14 步看日志；`000` —— caddy 没起来

## 第 16 步：浏览器打开首页

在 Mac 上打开浏览器访问 `https://<你的域名>`（没域名就用 `http://<公网IP>`）。

- 成功：看到 Cindow 首页，地址栏有锁形图标（HTTPS 生效）
- 失败：`ERR_CONNECTION_REFUSED` —— 回第 3 步查安全列表
- 失败：`ERR_SSL_PROTOCOL_ERROR` 或证书告警 —— 域名没指对（第 11 步），或 80 端口没放行导致 ACME 验证失败
- 失败：页面能开但白屏 —— 多半是 CSP 或资源路径问题，看 `sudo docker compose -f docker-compose.prod.yml logs --tail=100 caddy`

---

## 日常运维（三条命令够用）

```bash
# 看状态
sudo docker compose -f docker-compose.prod.yml ps

# 重启某个服务（例如改了 Caddyfile 之后）
sudo docker compose -f docker-compose.prod.yml exec caddy caddy reload --config /etc/caddy/Caddyfile

# 拉新代码后重建并滚动替换
cd /opt/cindow && git pull
cd deploy && sudo docker compose -f docker-compose.prod.yml up -d --build
```

## 需要你自己替换的位置

| 位置 | 文件 | 替换成 |
| --- | --- | --- |
| `SITE_ADDRESS` / `NEXT_PUBLIC_SITE_URL` | `deploy/.env` | 你的域名；无域名则 `http://<公网IP>` |
| `POSTGRES_PASSWORD` | `deploy/.env` | 随机密码（第 9 步命令生成） |
| `MEDIA_SIGNING_KEY_PRIMARY` | `deploy/.env` + `/var/data/cindow/secrets/media_keys.json` | 随机 32 字节密钥（第 10 步） |
| `AUTH_SECRET` | `deploy/.env` | 随机 32 字节；换机时必须与数据库一起迁移 |
| 根目录 `Dockerfile` | 仓库根 | **缺失，构建 app/worker 的前置条件** |
| `<仓库地址>`、`<公网IP>`、`<私钥路径>` | 本文档 | 你的实际值 |

## 出问题时先看这三处

1. `sudo docker compose -f docker-compose.prod.yml ps` —— 谁没起来
2. `sudo docker compose -f docker-compose.prod.yml logs --tail=100 <服务名>` —— 为什么没起来
3. `df -h /var/data` 和 `free -h` —— 磁盘满了或内存被 OOM 杀掉

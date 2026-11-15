#!/usr/bin/env bash
#
# Cindow 新机首装（甲骨文云 Ubuntu 24.04 LTS）
#
# 用法（在服务器上，root 或带 sudo 的账号执行）：
#   sudo bash /opt/cindow/deploy/bootstrap.sh
#
# 设计要点：
#   1. 幂等：重复执行不报错、不重复追加规则/配置。
#   2. 不锁门：只做「插入放行规则」，从不把默认策略改成 DROP/REJECT，
#      也不删除 SSH 已在用的 22 端口规则。
#   3. 只装免费组件：Docker、fail2ban、iptables 持久化，不装面板、不装监控代理。
#
set -euo pipefail

APP_USER="${APP_USER:-cindow}"
SWAP_SIZE="${SWAP_SIZE:-2G}"
SWAPFILE="${SWAPFILE:-/swapfile}"
TIMEZONE="${TIMEZONE:-Asia/Shanghai}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

log() { printf '\n\033[1;32m[bootstrap]\033[0m %s\n' "$*"; }
warn() { printf '\n\033[1;33m[bootstrap]\033[0m %s\n' "$*"; }

if [ "$(id -u)" -ne 0 ]; then
  echo "请用 root 或 sudo 运行：sudo bash $0" >&2
  exit 1
fi

# ---------------------------------------------------------------- 0. 基础包
log "更新 apt 索引并安装基础包"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq ca-certificates curl gnupg iptables fail2ban >/dev/null

# ---------------------------------------------------------------- 1. 时区
log "设置时区为 ${TIMEZONE}"
timedatectl set-timezone "$TIMEZONE"

# ---------------------------------------------------------------- 2. swap
log "配置 ${SWAP_SIZE} swap（${SWAPFILE}）"
if swapon --show=NAME --noheadings | grep -qx "$SWAPFILE"; then
  log "swap 已启用，跳过创建"
elif [ -f "$SWAPFILE" ]; then
  chmod 600 "$SWAPFILE"
  swapon "$SWAPFILE"
  log "已存在的 ${SWAPFILE} 已启用"
else
  # 甲骨文云的 ext4 支持 fallocate；个别文件系统不支持时退回 dd
  fallocate -l "$SWAP_SIZE" "$SWAPFILE" 2>/dev/null \
    || dd if=/dev/zero of="$SWAPFILE" bs=1M count=2048 status=none
  chmod 600 "$SWAPFILE"
  mkswap "$SWAPFILE" >/dev/null
  swapon "$SWAPFILE"
fi
if ! grep -qs "^${SWAPFILE}[[:space:]]" /etc/fstab; then
  printf '%s none swap sw 0 0\n' "$SWAPFILE" >> /etc/fstab
fi

log "设置 vm.swappiness=10"
SYSCTL_FILE=/etc/sysctl.d/99-cindow.conf
touch "$SYSCTL_FILE"
if grep -qs '^vm\.swappiness' "$SYSCTL_FILE"; then
  sed -i 's/^vm\.swappiness.*/vm.swappiness=10/' "$SYSCTL_FILE"
else
  echo 'vm.swappiness=10' >> "$SYSCTL_FILE"
fi
sysctl -q --system >/dev/null

# ---------------------------------------------------------------- 3. 用户
log "创建普通用户 ${APP_USER} 并授予 sudo"
if id -u "$APP_USER" >/dev/null 2>&1; then
  log "用户 ${APP_USER} 已存在，跳过创建"
else
  adduser --disabled-password --gecos "" "$APP_USER" >/dev/null
fi
usermod -aG sudo "$APP_USER"

SUDOERS_FILE=/etc/sudoers.d/90-cindow
if [ ! -f "$SUDOERS_FILE" ]; then
  printf '%s ALL=(ALL) NOPASSWD:ALL\n' "$APP_USER" > "$SUDOERS_FILE"
  chmod 440 "$SUDOERS_FILE"
  log "已写入免密 sudo（${SUDOERS_FILE}）"
else
  log "免密 sudo 规则已存在，跳过"
fi

# 把甲骨文云镜像自带的登录公钥复制过去，否则新用户无法用同一把私钥登录
log "为 ${APP_USER} 准备 SSH 公钥"
for SRC_KEY in /home/ubuntu/.ssh/authorized_keys /root/.ssh/authorized_keys; do
  if [ -f "$SRC_KEY" ]; then
    install -d -m 700 -o "$APP_USER" -g "$APP_USER" "/home/${APP_USER}/.ssh"
    cp "$SRC_KEY" "/home/${APP_USER}/.ssh/authorized_keys"
    chown "$APP_USER:$APP_USER" "/home/${APP_USER}/.ssh/authorized_keys"
    chmod 600 "/home/${APP_USER}/.ssh/authorized_keys"
    log "已复制 ${SRC_KEY}"
    break
  fi
done

# ---------------------------------------------------------------- 4. Docker
log "安装 Docker 与 compose 插件"
if command -v docker >/dev/null 2>&1; then
  log "docker 已安装：$(docker --version)"
else
  apt-get install -y -qq docker.io docker-compose-v2 >/dev/null
fi
systemctl enable --now docker >/dev/null 2>&1 || true
usermod -aG docker "$APP_USER"

log "配置 Docker 日志轮转（10m × 3）"
DAEMON_JSON=/etc/docker/daemon.json
if [ ! -f "$DAEMON_JSON" ]; then
  install -d /etc/docker
  cat > "$DAEMON_JSON" <<'JSON'
{
  "log-driver": "json-file",
  "log-opts": {
    "max-size": "10m",
    "max-file": "3"
  }
}
JSON
  systemctl restart docker
  log "已写入 ${DAEMON_JSON} 并重启 docker"
else
  warn "${DAEMON_JSON} 已存在，未覆盖。请人工确认其中含 log-opts.max-size / max-file"
fi

# ---------------------------------------------------------------- 5. 防火墙
# 甲骨文云 Ubuntu 镜像自带「只放行 22、末尾整段 REJECT」的 iptables 规则，
# 而且规则被 netfilter-persistent 持久化。这里只做插入放行，不动默认策略。
log "放行 22 / 80 / 443（插入到 INPUT 链最前，先于镜像自带的 REJECT）"
ensure_accept() {
  local port="$1"
  if iptables -S INPUT | grep -q -- "--dport ${port} -j ACCEPT"; then
    log "端口 ${port} 已放行，跳过"
  else
    iptables -I INPUT 1 -p tcp --dport "$port" -j ACCEPT
    log "已放行端口 ${port}"
  fi
}
if iptables -S INPUT | grep -q "conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT"; then
  log "已建立连接放行规则存在，跳过"
else
  iptables -I INPUT 1 -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT
  log "已放行已建立连接（保护当前 SSH 会话）"
fi
ensure_accept 22
ensure_accept 80
ensure_accept 443

log "持久化 iptables 规则"
if dpkg -s iptables-persistent >/dev/null 2>&1; then
  log "iptables-persistent 已安装，跳过"
else
  echo "iptables-persistent iptables-persistent/autosave_v4 boolean true" | debconf-set-selections
  echo "iptables-persistent iptables-persistent/autosave_v6 boolean true" | debconf-set-selections
  apt-get install -y -qq iptables-persistent >/dev/null
fi
mkdir -p /etc/iptables
netfilter-persistent save >/dev/null

# ---------------------------------------------------------------- 6. fail2ban
# 两条线：SSH 5 次/10 分钟、反代 401 10 次/2 分钟，都封 1 小时。
# 规则正文在 deploy/fail2ban/，这里只负责安装，避免配置散落在 heredoc 里。
log "配置 fail2ban（SSH + 反代 401 两条 jail）"
install -d -m 755 /etc/fail2ban/filter.d /etc/fail2ban/action.d /etc/fail2ban/jail.d
install -m 644 "$SCRIPT_DIR/fail2ban/filter.d/cindow-caddy.conf" /etc/fail2ban/filter.d/cindow-caddy.conf
install -m 644 "$SCRIPT_DIR/fail2ban/action.d/cindow-docker.conf" /etc/fail2ban/action.d/cindow-docker.conf
install -m 644 "$SCRIPT_DIR/fail2ban/jail.d/cindow.local" /etc/fail2ban/jail.d/cindow.local
# 旧版本由本脚本写入的 sshd.local 已并入 cindow.local，留着会让同一 jail 出现两份配置
rm -f /etc/fail2ban/jail.d/sshd.local
systemctl enable fail2ban >/dev/null 2>&1 || true
systemctl restart fail2ban
if fail2ban-client status cindow-caddy >/dev/null 2>&1; then
  log "fail2ban 已启动：$(fail2ban-client status cindow-caddy | tr '\n' ' ')"
else
  warn "fail2ban 的 cindow-caddy jail 未生效，检查 /var/log/caddy/access.log 与 journalctl -u fail2ban"
fi

# ---------------------------------------------------------------- 7. 目录
log "创建数据目录 /var/data/cindow"
install -d -m 755 /var/data/cindow/media
install -d -m 755 /var/data/cindow/secrets
install -d -m 700 /var/data/cindow/pgdata
# Caddy 访问日志落这里，fail2ban 按 401 计数；先建空文件，避免 fail2ban 启动时找不到 logpath
install -d -m 755 /var/log/caddy
touch /var/log/caddy/access.log
chmod 644 /var/log/caddy/access.log
chown -R 999:999 /var/data/cindow/pgdata
# app/worker 容器以非 root（uid 1000）运行，媒体目录必须归它写
chown -R 1000:1000 /var/data/cindow/media

# ---------------------------------------------------------------- 8. 汇总
log "完成。当前状态："
printf '  时区      : %s\n' "$(timedatectl show -p Timezone --value)"
printf '  swap      : %s\n' "$(swapon --show=NAME,SIZE --noheadings | tr '\n' ' ')"
printf '  swappiness: %s\n' "$(sysctl -n vm.swappiness)"
printf '  docker    : %s\n' "$(docker --version 2>/dev/null || echo '未安装')"
printf '  compose   : %s\n' "$(docker compose version 2>/dev/null || echo '未安装')"
printf '  fail2ban  : %s\n' "$(systemctl is-active fail2ban)"
printf '  放行端口  : %s\n' "$(iptables -S INPUT | grep -- '--dport' | sed 's/.*--dport \([0-9]*\).*/\1/' | sort -un | tr '\n' ' ')"
warn "请退出 SSH 后重新登录，docker 组权限才会生效。"

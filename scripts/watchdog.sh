#!/usr/bin/env bash
set -euo pipefail

# 本地兜底巡检：在 VPS 本机判断「容器、/healthz、磁盘、备份」四件事，只读。
#
# 检查项：
#   1. 容器是否在跑（app / worker / postgres / caddy；postgres 额外看健康检查）
#   2. /healthz 是否 503（默认进 app 容器用 node fetch，绕开 Caddy 与证书）
#   3. 媒体目录磁盘使用率是否超过阈值（默认 85%）
#   4. 备份日志是否在 26 小时内更新且最后一次是成功标记（默认读 /var/log/cindow/backup.log）
#      该路径来自 cron 版 scripts/backup-db.sh 的重定向；若改用 systemd 的 scripts/backup.sh，
#      日志默认进 journald，需要把 unit 输出落到同一文件，或把 BACKUP_LOG 指到实际日志文件。
#
# 用法：
#   scripts/watchdog.sh
#   scripts/watchdog.sh --dry-run     # 只打印检查目标与阈值，不执行检查
#   scripts/watchdog.sh --notify      # 失败时按 ALERT_WEBHOOK_URL 发送（默认不发）
#
# 环境变量：
#   COMPOSE_FILE                  默认 <仓库>/deploy/docker-compose.prod.yml（只用于推断项目名与 .env）
#   COMPOSE_PROJECT               覆盖 compose 项目名；默认读 COMPOSE_FILE 的 name:
#   WATCHDOG_SERVICES             默认 "app worker postgres caddy"
#   WATCHDOG_CONTAINERS           直接给容器名列表（空格分隔），给定时忽略 WATCHDOG_SERVICES
#   WATCHDOG_APP_CONTAINER        默认 <项目>-app-1
#   WATCHDOG_HEALTH_URL           设置后改用 curl 探测该地址；留空则进 app 容器 fetch 127.0.0.1:3000/healthz
#   WATCHDOG_HEALTH_HOST          curl 模式下的 Host 头（Caddy 按 Host 匹配站点，通常要填 SITE_ADDRESS 的主机名）
#   WATCHDOG_HEALTH_TIMEOUT_SEC   默认 10
#   MEDIA_ROOT                    默认 /var/data/cindow/media
#   WATCHDOG_DISK_MAX_PCT         默认 85
#   BACKUP_LOG                    默认 /var/log/cindow/backup.log
#   WATCHDOG_BACKUP_MAX_AGE_HOURS 默认 26
#   ALERT_WEBHOOK_URL             失败时的 webhook 地址；留空则只打印跳过原因
#   ALERT_WEBHOOK_FORMAT          text（默认）或 feishu
#
# 退出码：0 全部正常 / 1 有异常 / 2 用法错误 / 3 缺少依赖

COMPOSE_FILE="${COMPOSE_FILE:-$(cd "$(dirname "$0")/.." && pwd)/deploy/docker-compose.prod.yml}"
COMPOSE_PROJECT="${COMPOSE_PROJECT:-$(awk '/^name:/{print $2; exit}' "$COMPOSE_FILE" 2>/dev/null || true)}"
PROJECT="${COMPOSE_PROJECT:-cindow}"
SERVICES="${WATCHDOG_SERVICES:-app worker postgres caddy}"
HEALTH_URL="${WATCHDOG_HEALTH_URL:-}"
HEALTH_TIMEOUT="${WATCHDOG_HEALTH_TIMEOUT_SEC:-10}"
APP_CONTAINER="${WATCHDOG_APP_CONTAINER:-${PROJECT}-app-1}"
MEDIA_ROOT="${MEDIA_ROOT:-/var/data/cindow/media}"
DISK_MAX_PCT="${WATCHDOG_DISK_MAX_PCT:-85}"
BACKUP_LOG="${BACKUP_LOG:-/var/log/cindow/backup.log}"
BACKUP_MAX_AGE_HOURS="${WATCHDOG_BACKUP_MAX_AGE_HOURS:-26}"

usage() {
  sed -n '4,38p' "$0"
}

DRY_RUN=0
NOTIFY=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --dry-run) DRY_RUN=1 ;;
    --notify) NOTIFY=1 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "[watchdog] 未知参数：$1（--help 查看用法）" >&2; exit 2 ;;
  esac
  shift
done

# 依赖检查
MISSING=()
command -v docker >/dev/null 2>&1 || MISSING+=("docker")
command -v curl >/dev/null 2>&1 || MISSING+=("curl")
command -v jq >/dev/null 2>&1 || MISSING+=("jq")
if [ "${#MISSING[@]}" -gt 0 ]; then
  echo "[watchdog] 缺少依赖：${MISSING[*]}（Ubuntu: apt-get install -y docker.io curl jq）" >&2
  exit 3
fi

# 容器清单
CONTAINERS="${WATCHDOG_CONTAINERS:-}"
if [ -z "$CONTAINERS" ]; then
  for svc in $SERVICES; do
    CONTAINERS="${CONTAINERS} ${PROJECT}-${svc}-1"
  done
  CONTAINERS="${CONTAINERS# }"
fi

# 由 deploy/.env 的 SITE_ADDRESS 推断 curl 模式的 Host 头
ENV_FILE="${ENV_FILE:-$(dirname "$COMPOSE_FILE")/.env}"
HEALTH_HOST="${WATCHDOG_HEALTH_HOST:-}"
if [ -z "$HEALTH_HOST" ] && [ -f "$ENV_FILE" ]; then
  SITE_ADDRESS_VALUE="$(awk -F= '/^SITE_ADDRESS=/{sub(/^[^=]*=/,""); gsub(/^"|"$/,""); print; exit}' "$ENV_FILE" 2>/dev/null || true)"
  case "$SITE_ADDRESS_VALUE" in
    *://*) SITE_ADDRESS_VALUE="${SITE_ADDRESS_VALUE#*://}" ;;
  esac
  SITE_ADDRESS_VALUE="${SITE_ADDRESS_VALUE%%/*}"
  HEALTH_HOST="${SITE_ADDRESS_VALUE%%:*}"
fi

if [ "$DRY_RUN" -eq 1 ]; then
  echo "[watchdog] dry-run：不执行任何检查"
  echo "  compose_file=$COMPOSE_FILE"
  echo "  containers=$CONTAINERS"
  if [ -n "$HEALTH_URL" ]; then
    echo "  health=curl url=$HEALTH_URL host=${HEALTH_HOST:-<无>} timeout_s=$HEALTH_TIMEOUT"
  else
    echo "  health=docker exec $APP_CONTAINER node fetch http://127.0.0.1:3000/healthz timeout_s=$HEALTH_TIMEOUT"
  fi
  echo "  disk=$MEDIA_ROOT max_pct=$DISK_MAX_PCT"
  echo "  backup_log=$BACKUP_LOG max_age_h=${BACKUP_MAX_AGE_HOURS}h"
  if [ -z "${ALERT_WEBHOOK_URL:-}" ]; then
    echo "  alert=disabled（ALERT_WEBHOOK_URL 未配置）"
  elif [ "$NOTIFY" -eq 1 ]; then
    echo "  alert=enabled format=${ALERT_WEBHOOK_FORMAT:-text}"
  else
    echo "  alert=configured-but-skipped（未加 --notify）"
  fi
  exit 0
fi

TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/cindow-watchdog.XXXXXX")"
trap 'rm -rf "$TMP_DIR"' EXIT

FAIL_REASONS=()
pass() { printf '[watchdog] ok   %s\n' "$*"; }
warn() { printf '[watchdog] warn %s\n' "$*"; }
bad() {
  FAIL_REASONS+=("$1")
  printf '[watchdog] FAIL %s\n' "$2" >&2
}

check_containers() {
  if ! docker info >/dev/null 2>&1; then
    bad "docker_unreachable" "docker daemon 不可达（检查 dockerd 是否运行、当前用户是否在 docker 组）"
    return
  fi
  local name out running health
  for name in $CONTAINERS; do
    if ! out="$(docker inspect -f '{{.State.Running}}|{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$name" 2>/dev/null)"; then
      bad "container_missing" "容器 $name 不存在（确认 COMPOSE_PROJECT 与部署目录；docker ps -a 查看）"
      continue
    fi
    running=""
    health="none"
    IFS='|' read -r running health <<<"$out"
    if [ "$running" != "true" ]; then
      bad "container_down" "容器 $name 未运行（Running=${running}）；docker logs --tail=50 $name"
    elif [ "$health" = "unhealthy" ]; then
      bad "container_unhealthy" "容器 $name 健康检查 unhealthy；docker logs --tail=50 $name"
    elif [ "$health" = "starting" ]; then
      warn "容器 $name 健康检查 starting（刚重启时正常，持续超过 2 分钟按异常处理）"
    else
      pass "容器 $name 运行中（health=${health}）"
    fi
  done
}

health_detail() {
  local body="$1" detail=""
  detail="$(jq -r '.checks | to_entries | map(select(.value.status != "ok") | "\(.key)=\(.value.reason)") | join("；")' "$body" 2>/dev/null || true)"
  if [ -z "$detail" ]; then
    detail="$(head -c 200 "$body" 2>/dev/null || true)"
  fi
  if [ -z "$detail" ]; then
    detail="响应体为空"
  fi
  printf '%s' "$detail"
}

check_health() {
  local body="$TMP_DIR/healthz.json" err="$TMP_DIR/healthz.err" rc=0 code="" detail=""
  if [ -n "$HEALTH_URL" ]; then
    local args=(-sS --max-time "$HEALTH_TIMEOUT" -o "$body" -w '%{http_code}')
    if [ -n "$HEALTH_HOST" ]; then
      args+=(-H "Host: $HEALTH_HOST")
    fi
    if code="$(curl "${args[@]}" "$HEALTH_URL" 2>"$err")"; then
      rc=0
    else
      rc=$?
    fi
    if [ "$rc" -ne 0 ]; then
      bad "healthz_unreachable" "GET $HEALTH_URL 失败（curl 退出码 ${rc}）：$(head -n 1 "$err" 2>/dev/null || true)"
      return
    fi
    case "$code" in
      200) pass "/healthz 200（${HEALTH_URL}）" ;;
      503) bad "healthz_503" "/healthz 503：$(health_detail "$body")" ;;
      *) bad "healthz_http_${code}" "/healthz 返回 ${code}（期望 200；${HEALTH_URL}）" ;;
    esac
    return
  fi

  # 默认：进 app 容器直接取 127.0.0.1:3000，避开 Caddy 的 308 跳转与证书
  local js
  js='fetch("http://127.0.0.1:3000/healthz").then(async (r) => { const body = await r.text(); process.stdout.write(body); process.exit(r.status === 200 ? 0 : 1); }).catch((e) => { process.stderr.write(String(e && e.message ? e.message : e)); process.exit(2); });'
  if docker exec "$APP_CONTAINER" node -e "$js" >"$body" 2>"$err"; then
    rc=0
  else
    rc=$?
  fi
  case "$rc" in
    0) pass "/healthz 200（容器 $APP_CONTAINER 内取 127.0.0.1:3000）" ;;
    1) bad "healthz_503" "/healthz 非 200（容器 ${APP_CONTAINER}）：$(health_detail "$body")" ;;
    2) bad "healthz_unreachable" "容器内 fetch 失败（${APP_CONTAINER}）：$(head -n 1 "$err" 2>/dev/null || true)" ;;
    *) bad "healthz_exec_failed" "docker exec $APP_CONTAINER 失败（退出码 ${rc}）：$(head -n 1 "$err" 2>/dev/null || true)" ;;
  esac
}

check_disk() {
  if [ ! -d "$MEDIA_ROOT" ]; then
    bad "disk_path_missing" "媒体目录不存在：${MEDIA_ROOT}（无法核对磁盘；确认 bind mount 与路径）"
    return
  fi
  local used=""
  used="$(df -P "$MEDIA_ROOT" | awk 'NR==2 {gsub(/%/, "", $5); print $5}')" || used=""
  if ! printf '%s' "$used" | grep -Eq '^[0-9]+$'; then
    bad "disk_unreadable" "无法读取磁盘使用率：${MEDIA_ROOT}（df 输出异常）"
    return
  fi
  if [ "$used" -ge "$DISK_MAX_PCT" ]; then
    bad "disk_high" "磁盘已用 ${used}% >= 阈值 ${DISK_MAX_PCT}%（${MEDIA_ROOT}）；先看 df -h /var/data 与 du -sh 子目录"
  else
    pass "磁盘已用 ${used}%（< ${DISK_MAX_PCT}%，${MEDIA_ROOT}）"
  fi
}

check_backup() {
  if [ ! -f "$BACKUP_LOG" ]; then
    bad "backup_log_missing" "备份日志不存在：${BACKUP_LOG}（确认 cron 与 BACKUP_DIR；先手动跑一次 scripts/backup-db.sh）"
    return
  fi
  local mtime="" now age_h last_line="" last_ok=0
  if mtime="$(date -r "$BACKUP_LOG" +%s 2>/dev/null)"; then
    :
  elif mtime="$(stat -c %Y "$BACKUP_LOG" 2>/dev/null)"; then
    :
  else
    bad "backup_log_unreadable" "无法读取备份日志修改时间：$BACKUP_LOG"
    return
  fi
  now="$(date +%s)"
  age_h=$(( (now - mtime) / 3600 ))
  if [ "$age_h" -lt 0 ]; then age_h=0; fi
  last_line="$(awk 'NF { line=$0 } END { print line }' "$BACKUP_LOG" 2>/dev/null || true)"
  case "$last_line" in
    *完成*) last_ok=1 ;;
  esac
  if [ "$last_ok" -ne 1 ]; then
    bad "backup_last_run_failed" "备份日志最后一行不是成功标记：${last_line:-<空>}（${BACKUP_LOG}）"
  fi
  if [ "$age_h" -gt "$BACKUP_MAX_AGE_HOURS" ]; then
    bad "backup_stale" "备份日志 ${age_h} 小时未更新（阈值 ${BACKUP_MAX_AGE_HOURS}h）：$BACKUP_LOG"
  elif [ "$last_ok" -eq 1 ]; then
    pass "备份日志 ${age_h}h 前更新，最后一行含「完成」（${BACKUP_LOG}）"
  fi
}

notify_failure() {
  local msg="$1"
  if [ -z "${ALERT_WEBHOOK_URL:-}" ]; then
    echo "[watchdog] 告警跳过：ALERT_WEBHOOK_URL 未配置（失败只体现在退出码与日志）" >&2
    return 0
  fi
  if [ "$NOTIFY" -ne 1 ]; then
    echo "[watchdog] 告警跳过：已配置 ALERT_WEBHOOK_URL，但未加 --notify（默认只读）" >&2
    return 0
  fi
  local format="${ALERT_WEBHOOK_FORMAT:-text}"
  local payload
  payload="$(jq -nc --arg text "$msg" --arg format "$format" \
    'if $format == "feishu" then {msg_type: "text", content: {text: $text}} else {text: $text} end')"
  if curl -fsS -m 10 -H 'Content-Type: application/json' -d "$payload" "$ALERT_WEBHOOK_URL" >/dev/null 2>&1; then
    echo "[watchdog] 告警已发送（format=${format}）" >&2
  else
    echo "[watchdog] 告警发送失败（不影响退出码；检查 ALERT_WEBHOOK_URL 与网络）" >&2
  fi
}

check_containers
check_health
check_disk
check_backup

TS="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
if [ "${#FAIL_REASONS[@]}" -gt 0 ]; then
  JOINED="$(IFS=,; printf '%s' "${FAIL_REASONS[*]}")"
  printf '[watchdog] result=fail ts=%s reasons=%s\n' "$TS" "$JOINED"
  notify_failure "[cindow watchdog] $(hostname 2>/dev/null || echo vps) 异常：${JOINED}"
  exit 1
fi
printf '[watchdog] result=ok ts=%s\n' "$TS"
exit 0

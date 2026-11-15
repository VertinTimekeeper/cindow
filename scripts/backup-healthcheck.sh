#!/usr/bin/env bash
#
# Cindow 备份健康检查（systemd timer 每日一次；也可手动执行）
#
# 检查四件事，任何一项不满足即非零退出，便于 systemd 记录失败与外部探针抓取：
#   1. 仓库可打开，且最新快照年龄 < MAX_AGE_HOURS（默认 26 小时，容忍一次漏跑）
#   2. restic check 通过（只校验结构/索引，不做全量读数据）
#   3. 媒体所在分区使用率 < DISK_MAX_PCT（默认 90%，比 disk-alert.sh 的拒收线一致）
#   4. 指定容器都在运行（CONTAINER_SERVICES，留空可关闭）
#
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

RESTIC_REPOSITORY="${RESTIC_REPOSITORY:-}"
MEDIA_ROOT="${MEDIA_ROOT:-/var/data/cindow/media}"
COMPOSE_FILE="${COMPOSE_FILE:-$REPO_DIR/deploy/docker-compose.prod.yml}"
MAX_AGE_HOURS="${MAX_AGE_HOURS:-26}"
DISK_MAX_PCT="${DISK_MAX_PCT:-90}"
CONTAINER_SERVICES="${CONTAINER_SERVICES-app postgres caddy}"

FAILED=0
log() { printf '[healthcheck] %s\n' "$*"; }
bad() { printf '[healthcheck] 失败: %s\n' "$*" >&2; FAILED=1; }

to_epoch() {
  local ts="$1" off="+0000" base
  # 只去掉小数秒，保留时区偏移（restic 的时间形如 2026-11-15T14:18:24.841+08:00）
  ts="$(printf '%s' "$ts" | sed 's/\.[0-9]*//')"
  ts="${ts%Z}"     # UTC 的 Z 换成 +0000 偏移
  case "$ts" in
    *[+-][0-9][0-9]:[0-9][0-9])
      off="${ts: -6}"
      off="${off/:/}"
      ts="${ts%[+-]*}"
      ;;
  esac
  base="$ts"
  # GNU date 能直接吃偏移；BSD date（macOS）改用 %z
  if date -u -d "${base}${off}" +%s >/dev/null 2>&1; then
    date -u -d "${base}${off}" +%s
  else
    date -u -j -f "%Y-%m-%dT%H:%M:%S%z" "${base}${off}" +%s
  fi
}

# ---------------------------------------------------------------- 0. 配置
if [ -z "$RESTIC_REPOSITORY" ]; then
  bad "未设置 RESTIC_REPOSITORY"
fi
if [ -n "${RESTIC_PASSWORD_FILE:-}" ]; then
  [ -r "$RESTIC_PASSWORD_FILE" ] || bad "RESTIC_PASSWORD_FILE 不可读：$RESTIC_PASSWORD_FILE"
elif [ -z "${RESTIC_PASSWORD:-}" ]; then
  bad "必须提供 RESTIC_PASSWORD 或 RESTIC_PASSWORD_FILE"
fi
command -v restic >/dev/null 2>&1 || bad "尚未安装 restic"

if [ "$FAILED" -ne 0 ]; then
  exit 1
fi

# ---------------------------------------------------------------- 1. 快照新鲜度
SNAPSHOT_JSON="$(restic snapshots --latest 1 --json 2>/dev/null || true)"
SNAPSHOT_TIME="$(printf '%s\n' "$SNAPSHOT_JSON" | sed -n 's/.*"time":"\([^"]*\)".*/\1/p' | head -n 1)"
SNAPSHOT_ID="$(printf '%s\n' "$SNAPSHOT_JSON" | sed -n 's/.*"short_id":"\([^"]*\)".*/\1/p' | head -n 1)"

if [ -z "$SNAPSHOT_TIME" ]; then
  bad "仓库里读不到任何快照（${RESTIC_REPOSITORY}）"
else
  SNAP_EPOCH="$(to_epoch "$SNAPSHOT_TIME" 2>/dev/null || true)"
  NOW_EPOCH="$(date +%s)"
  if [ -z "$SNAP_EPOCH" ]; then
    bad "无法解析快照时间：$SNAPSHOT_TIME"
  else
    AGE_HOURS=$(( (NOW_EPOCH - SNAP_EPOCH) / 3600 ))
    if [ "$AGE_HOURS" -gt "$MAX_AGE_HOURS" ]; then
      bad "最新快照 ${SNAPSHOT_ID:-?} 已 ${AGE_HOURS} 小时未更新（阈值 ${MAX_AGE_HOURS}h）"
    else
      log "最新快照 ${SNAPSHOT_ID:-?}：${AGE_HOURS} 小时前（阈值 ${MAX_AGE_HOURS}h）"
    fi
  fi
fi

# ---------------------------------------------------------------- 2. 仓库结构
if restic check >/dev/null 2>&1; then
  log "restic check 通过"
else
  bad "restic check 未通过：仓库结构/索引可能损坏"
fi

# ---------------------------------------------------------------- 3. 磁盘水位
if [ -d "$MEDIA_ROOT" ]; then
  USED_PCT="$(df -P "$MEDIA_ROOT" | awk 'NR==2 {gsub(/%/, "", $5); print $5}')"
  case "$USED_PCT" in
    ''|*[!0-9]*) bad "读不到磁盘使用率：$MEDIA_ROOT" ;;
    *)
      if [ "$USED_PCT" -ge "$DISK_MAX_PCT" ]; then
        bad "媒体分区已用 ${USED_PCT}%（阈值 ${DISK_MAX_PCT}%）"
      else
        log "媒体分区已用 ${USED_PCT}%（阈值 ${DISK_MAX_PCT}%）"
      fi
      ;;
  esac
else
  bad "媒体目录不存在：$MEDIA_ROOT"
fi

# ---------------------------------------------------------------- 4. 容器
for svc in $CONTAINER_SERVICES; do
  if [ -n "$(docker compose -f "$COMPOSE_FILE" ps -q "$svc" 2>/dev/null || true)" ]; then
    log "容器 $svc 在运行"
  else
    bad "容器 $svc 未运行"
  fi
done

if [ "$FAILED" -ne 0 ]; then
  log "结论：失败"
  exit 1
fi
log "结论：通过"

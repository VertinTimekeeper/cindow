#!/usr/bin/env bash
set -euo pipefail

# 磁盘水位巡检（cron 每 10 分钟一次）。
# - >=85%：告警，并只清理 120 分钟前的 staging 目录
# - >=90%：额外写拒收标记（上传接口自身在 >=90% 时返回 507 + Retry-After）
# - WEBHOOK_URL 未配置时告警只写 stderr；配置后以 {"text": "..."} POST 出去

MEDIA_ROOT="${MEDIA_ROOT:-/var/data/cindow/media}"
STAGING_DIR="${STAGING_DIR:-$MEDIA_ROOT/staging}"
WEBHOOK_URL="${WEBHOOK_URL:-}"
REJECT_MARKER="$MEDIA_ROOT/UPLOADS_REJECTED"
WARN_PCT="${WARN_PCT:-85}"
REJECT_PCT="${REJECT_PCT:-90}"

alert() {
  local message="$1"
  echo "[disk-alert] $message" >&2
  if [[ -n "$WEBHOOK_URL" ]]; then
    if ! curl -fsS -m 10 -H 'Content-Type: application/json' \
      -d "{\"text\":\"$message\"}" "$WEBHOOK_URL" >/dev/null; then
      echo "[disk-alert] webhook 发送失败" >&2
    fi
  fi
}

clean_staging() {
  if [[ -d "$STAGING_DIR" ]]; then
    find "$STAGING_DIR" -mindepth 1 -maxdepth 1 -type d -mmin +120 -print -exec rm -rf {} +
  fi
}

if [[ ! -d "$MEDIA_ROOT" ]]; then
  echo "[disk-alert] 媒体目录不存在: $MEDIA_ROOT" >&2
  exit 1
fi

USED_PCT="$(df -P "$MEDIA_ROOT" | awk 'NR==2 {gsub(/%/, "", $5); print $5}')"
if [[ ! "$USED_PCT" =~ ^[0-9]+$ ]]; then
  echo "[disk-alert] 无法读取磁盘使用率: $MEDIA_ROOT" >&2
  exit 1
fi

if (( USED_PCT >= REJECT_PCT )); then
  clean_staging
  {
    printf 'uploads rejected at %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    printf 'disk usage: %s%% on %s\n' "$USED_PCT" "$MEDIA_ROOT"
  } > "$REJECT_MARKER"
  alert "磁盘 ${USED_PCT}% >= ${REJECT_PCT}%：已写拒收标记，上传接口返回 507（${MEDIA_ROOT}）"
elif (( USED_PCT >= WARN_PCT )); then
  clean_staging
  alert "磁盘 ${USED_PCT}% >= ${WARN_PCT}%：已清理 120 分钟前的 staging（${MEDIA_ROOT}）"
else
  rm -f "$REJECT_MARKER"
  echo "[disk-alert] 磁盘 ${USED_PCT}%，正常（${MEDIA_ROOT}）"
fi

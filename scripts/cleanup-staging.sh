#!/usr/bin/env bash
set -euo pipefail

# 清理 chunk 上传的 staging 临时目录。
# 磁盘 >=85% 时只清 120 分钟前的 abandoned 目录；否则清 1 天前的目录。
# 建议 cron 每 10 分钟执行一次。

MEDIA_ROOT="${MEDIA_ROOT:-./storage/media}"
STAGING_DIR="${STAGING_DIR:-$MEDIA_ROOT/staging}"

if [[ ! -d "$STAGING_DIR" ]]; then
  echo "[cleanup-staging] 跳过：$STAGING_DIR 不存在"
  exit 0
fi

USED_PCT="$(df -Pk "$STAGING_DIR" | awk 'NR==2 {gsub(/%/, "", $5); print $5}')"
if [[ -z "$USED_PCT" ]]; then
  echo "[cleanup-staging] 无法读取磁盘使用率" >&2
  exit 1
fi

if (( USED_PCT >= 85 )); then
  echo "[cleanup-staging] 磁盘 ${USED_PCT}% >= 85%，清理 120 分钟前的 abandoned 上传"
  # 目录结构是 staging/<userId>/<uploadId>，只删第三层，别误删用户目录
  find "$STAGING_DIR" -mindepth 2 -maxdepth 2 -type d -mmin +120 -print -exec rm -rf {} +
else
  echo "[cleanup-staging] 磁盘 ${USED_PCT}% < 85%，清理 1 天前的 abandoned 上传"
  find "$STAGING_DIR" -mindepth 2 -maxdepth 2 -type d -mtime +1 -print -exec rm -rf {} +
fi

# 清掉清空后的用户目录，避免用户数增长后留下一堆空壳
find "$STAGING_DIR" -mindepth 1 -maxdepth 1 -type d -empty -delete

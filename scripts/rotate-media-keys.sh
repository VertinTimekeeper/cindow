#!/usr/bin/env bash
#
# 媒体签名密钥热轮换。
#
# 依据 docs/decisions.md「媒体签名密钥载体与热轮换」：
#   1. 新主密钥写临时文件；
#   2. 原地覆盖 media_keys.json（保留 inode，bind mount 仍指向同一文件）；
#   3. 旧主密钥降为 secondary，继续验签 5 小时，之后可再跑一次清掉 secondary。
#
# 运行中的 app 按 60 秒缓存重读密钥文件，不需要重启、不会中断播放。
#
# 用法：
#   bash scripts/rotate-media-keys.sh                 # 生成新主密钥，旧主密钥转为备用
#   bash scripts/rotate-media-keys.sh --drop-secondary  # 只清掉备用密钥（确认旧签名已全部过期后）
#
set -euo pipefail

KEYS_FILE="${MEDIA_KEYS_FILE:-/var/data/cindow/secrets/media_keys.json}"
DROP_SECONDARY=0
for arg in "$@"; do
  case "$arg" in
    --drop-secondary) DROP_SECONDARY=1 ;;
    -h|--help) sed -n '2,16p' "$0"; exit 0 ;;
    *) echo "未知参数：$arg（可用：--drop-secondary）" >&2; exit 2 ;;
  esac
done

command -v openssl >/dev/null 2>&1 || { echo "缺少 openssl，无法生成安全随机密钥" >&2; exit 1; }
command -v jq >/dev/null 2>&1 || { echo "缺少 jq，无法读写密钥 JSON" >&2; exit 1; }

KEY_DIR="$(dirname "$KEYS_FILE")"
if [ ! -d "$KEY_DIR" ]; then
  echo "密钥目录不存在：$KEY_DIR" >&2
  exit 1
fi

# 只取文件第一段作为旧主密钥；文件不存在或为空时按首次初始化处理
OLD_PRIMARY=""
OLD_SECONDARY=""
if [ -s "$KEYS_FILE" ]; then
  OLD_PRIMARY="$(jq -r '.primary // empty' "$KEYS_FILE")"
  OLD_SECONDARY="$(jq -r '.secondary // empty' "$KEYS_FILE")"
fi

# 32 字节随机量转 base64url，去掉 padding，与运行时 HMAC 密钥格式一致
generate_key() {
  openssl rand -base64 32 | tr '+/' '-_' | tr -d '=\n'
}

if [ "$DROP_SECONDARY" = "1" ]; then
  if [ -z "$OLD_PRIMARY" ]; then
    echo "现有密钥文件没有 primary，无法只清备用密钥" >&2
    exit 1
  fi
  NEW_JSON="$(jq -n --arg p "$OLD_PRIMARY" '{primary: $p, secondary: null}')"
else
  NEW_PRIMARY="$(generate_key)"
  if [ -z "$NEW_PRIMARY" ]; then
    echo "生成新密钥失败" >&2
    exit 1
  fi
  # 旧主密钥降为备用；没有旧密钥时 secondary 为 null
  NEW_JSON="$(jq -n --arg p "$NEW_PRIMARY" --arg s "$OLD_PRIMARY" \
    '{primary: $p, secondary: (if $s == "" then null else $s end)}')"
fi

TMP_FILE="$(mktemp "${TMPDIR:-/tmp}/cindow-media-keys.XXXXXX")"
cleanup() { rm -f "$TMP_FILE"; }
trap cleanup EXIT INT TERM

umask 077
printf '%s\n' "$NEW_JSON" >"$TMP_FILE"

# 原地覆盖：> 会截断并写回同一 inode，容器里的只读 bind mount 继续有效
cat "$TMP_FILE" >"$KEYS_FILE"
chmod 600 "$KEYS_FILE"

NEW_FINGERPRINT="$(jq -r '.primary' "$KEYS_FILE" | sha256sum | cut -c1-12)"
SECONDARY_STATE="$(jq -r 'if .secondary == null then "无" else "已保留（旧主密钥）" end' "$KEYS_FILE")"
echo "已更新 $KEYS_FILE"
echo "主密钥指纹：$NEW_FINGERPRINT（不输出密钥本身）"
echo "备用密钥：$SECONDARY_STATE"
echo "app 会在 60 秒内自动重读；5 小时后可执行 --drop-secondary 清掉旧密钥。"

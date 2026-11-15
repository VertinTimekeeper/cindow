#!/usr/bin/env bash
set -euo pipefail

# 站外合成探针：单次执行、只读，由 cron 或外部 uptime 服务决定运行频率。
#
# 检查项：
#   - HTTP 状态码（期望 200）
#   - 响应时间（超过 PROBE_MAX_MS 判失败）
#   - TLS 证书剩余天数（仅 https；低于 PROBE_CERT_MIN_DAYS 判失败）
#   - /healthz 响应体：status 与 database / disk / transcodeQueue 三项
#
# 用法：
#   PROBE_URL=https://example.com/healthz scripts/probe.sh
#   SITE_ADDRESS=https://example.com scripts/probe.sh          # 自动拼 /healthz
#   scripts/probe.sh https://example.com/healthz
#   scripts/probe.sh --dry-run                                 # 只打印配置，不发请求
#   scripts/probe.sh --notify                                  # 失败时按 ALERT_WEBHOOK_URL 发送（默认不发）
#
# 环境变量：
#   PROBE_URL                     完整探测地址；与 SITE_ADDRESS 二选一
#   SITE_ADDRESS                  站点根地址，脚本会追加 /healthz
#   PROBE_MAX_MS                  响应时间上限，默认 3000
#   PROBE_CONNECT_TIMEOUT_SEC     建连超时，默认 5
#   PROBE_TIMEOUT_SEC             总超时，默认 10
#   PROBE_CERT_MIN_DAYS           证书剩余天数下限，默认 14（仅 https）
#   ALERT_WEBHOOK_URL             失败时的 webhook 地址；留空则只打印跳过原因
#   ALERT_WEBHOOK_FORMAT          text（默认，{"text":"..."}）或 feishu（{"msg_type":"text",...}）
#
# 输出：stdout 恰好一行 key=value，便于 cron / uptime 服务解析：
#   probe ts=2026-11-15T06:00:00Z target=example.com http=200 time_ms=412 tls_days=67 \
#         healthz=ok db=ok disk=ok queue=ok result=ok
# 失败时追加 reasons=...（逗号分隔），并把逐项原因写到 stderr。
#
# 退出码：0 正常 / 1 检查失败 / 2 用法或配置错误 / 3 缺少依赖

PROBE_MAX_MS="${PROBE_MAX_MS:-3000}"
PROBE_CONNECT_TIMEOUT_SEC="${PROBE_CONNECT_TIMEOUT_SEC:-5}"
PROBE_TIMEOUT_SEC="${PROBE_TIMEOUT_SEC:-10}"
PROBE_CERT_MIN_DAYS="${PROBE_CERT_MIN_DAYS:-14}"

usage() {
  sed -n '4,42p' "$0"
}

DRY_RUN=0
NOTIFY=0
ARG_URL=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --dry-run) DRY_RUN=1 ;;
    --notify) NOTIFY=1 ;;
    --url)
      shift
      [ "$#" -gt 0 ] || { echo "[probe] --url 缺少参数" >&2; exit 2; }
      ARG_URL="$1"
      ;;
    -h|--help) usage; exit 0 ;;
    *)
      case "$1" in
        -*) echo "[probe] 未知参数：$1（--help 查看用法）" >&2; exit 2 ;;
        *) ARG_URL="$1" ;;
      esac
      ;;
  esac
  shift
done

URL="${ARG_URL:-${PROBE_URL:-}}"
if [ -z "$URL" ] && [ -n "${SITE_ADDRESS:-}" ]; then
  URL="${SITE_ADDRESS%/}/healthz"
fi
if [ -z "$URL" ]; then
  echo "[probe] 未配置目标：请设置 PROBE_URL 或 SITE_ADDRESS，或把 URL 作为第一个参数" >&2
  exit 2
fi

case "$URL" in
  http://*|https://*) ;;
  *) echo "[probe] 目标必须以 http:// 或 https:// 开头：$URL" >&2; exit 2 ;;
esac

SCHEME="${URL%%://*}"
AUTHORITY="${URL#*://}"
AUTHORITY="${AUTHORITY%%/*}"
TARGET="${AUTHORITY}"
TLS_HOST="${AUTHORITY%%:*}"
if [ "$AUTHORITY" = "$TLS_HOST" ]; then
  TLS_PORT=443
else
  TLS_PORT="${AUTHORITY##*:}"
fi

# 依赖检查
MISSING=()
command -v curl >/dev/null 2>&1 || MISSING+=("curl")
command -v jq >/dev/null 2>&1 || MISSING+=("jq")
if [ "$SCHEME" = "https" ]; then
  command -v openssl >/dev/null 2>&1 || MISSING+=("openssl")
fi
if [ "${#MISSING[@]}" -gt 0 ]; then
  echo "[probe] 缺少依赖：${MISSING[*]}（Ubuntu: apt-get install -y curl jq openssl；macOS: brew install curl jq openssl）" >&2
  exit 3
fi

if [ "$DRY_RUN" -eq 1 ]; then
  echo "[probe] dry-run：不发任何请求"
  echo "  url=$URL"
  echo "  max_ms=$PROBE_MAX_MS connect_timeout_s=$PROBE_CONNECT_TIMEOUT_SEC total_timeout_s=$PROBE_TIMEOUT_SEC"
  if [ "$SCHEME" = "https" ]; then
    echo "  tls_host=$TLS_HOST tls_port=$TLS_PORT cert_min_days=$PROBE_CERT_MIN_DAYS"
  else
    echo "  tls=skip（目标是 http，没有证书可查）"
  fi
  if [ -z "${ALERT_WEBHOOK_URL:-}" ]; then
    echo "  alert=disabled（ALERT_WEBHOOK_URL 未配置）"
  elif [ "$NOTIFY" -eq 1 ]; then
    echo "  alert=enabled format=${ALERT_WEBHOOK_FORMAT:-text}"
  else
    echo "  alert=configured-but-skipped（未加 --notify）"
  fi
  exit 0
fi

BODY="$(mktemp "${TMPDIR:-/tmp}/cindow-probe-body.XXXXXX")"
ERR="$(mktemp "${TMPDIR:-/tmp}/cindow-probe-err.XXXXXX")"
trap 'rm -f "$BODY" "$ERR"' EXIT

REASONS=()
add_reason() { REASONS+=("$1"); }

HTTP_CODE="000"
TIME_TOTAL="0"
CURL_RC=0
if META="$(curl -sS \
  --connect-timeout "$PROBE_CONNECT_TIMEOUT_SEC" \
  --max-time "$PROBE_TIMEOUT_SEC" \
  -o "$BODY" \
  -w '%{http_code} %{time_total}' \
  "$URL" 2>"$ERR")"; then
  CURL_RC=0
else
  CURL_RC=$?
fi
if [ -n "${META:-}" ]; then
  read -r HTTP_CODE TIME_TOTAL <<<"$META"
fi

if [ "$CURL_RC" -ne 0 ]; then
  add_reason "curl_${CURL_RC}"
fi
if [ "$HTTP_CODE" != "200" ]; then
  add_reason "http_${HTTP_CODE}"
fi

TIME_MS=-1
if printf '%s' "$TIME_TOTAL" | grep -Eq '^[0-9]+([.][0-9]+)?$'; then
  TIME_MS="$(jq -n --argjson t "$TIME_TOTAL" '($t * 1000 | floor)')"
  if [ "$TIME_MS" -gt "$PROBE_MAX_MS" ]; then
    add_reason "slow"
  fi
else
  add_reason "time_unparsed"
fi

HEALTHZ="unparsed"
DB="missing"
DISK="missing"
QUEUE="missing"
JSON_LINE=""
if JSON_LINE="$(jq -r '[.status // "missing", .checks.database.status // "missing", .checks.disk.status // "missing", .checks.transcodeQueue.status // "missing"] | @tsv' "$BODY" 2>/dev/null)"; then
  read -r HEALTHZ DB DISK QUEUE <<<"$JSON_LINE"
  [ "$HEALTHZ" = "ok" ] || add_reason "healthz_${HEALTHZ}"
  [ "$DB" = "ok" ] || add_reason "db_${DB}"
  [ "$DISK" = "ok" ] || add_reason "disk_${DISK}"
  [ "$QUEUE" = "ok" ] || add_reason "queue_${QUEUE}"
else
  add_reason "json_unparsed"
fi

TLS_DAYS="na"
if [ "$SCHEME" = "https" ]; then
  TLS_DAYS="error"
  CERT_ENDDATE="$(printf '' | openssl s_client -connect "$TLS_HOST:$TLS_PORT" -servername "$TLS_HOST" 2>/dev/null \
    | openssl x509 -noout -enddate 2>/dev/null \
    | sed -n 's/^notAfter=//p' \
    | head -n 1)" || CERT_ENDDATE=""
  CERT_EPOCH=""
  if [ -n "$CERT_ENDDATE" ]; then
    if CERT_EPOCH="$(date -u -d "$CERT_ENDDATE" +%s 2>/dev/null)"; then
      :
    elif CERT_EPOCH="$(date -u -j -f "%b %d %H:%M:%S %Y" "${CERT_ENDDATE% GMT}" +%s 2>/dev/null)"; then
      :
    else
      CERT_EPOCH=""
    fi
  fi
  if [ -n "$CERT_EPOCH" ]; then
    TLS_DAYS=$(( (CERT_EPOCH - $(date -u +%s)) / 86400 ))
    if [ "$TLS_DAYS" -lt "$PROBE_CERT_MIN_DAYS" ]; then
      if [ "$TLS_DAYS" -lt 0 ]; then
        add_reason "tls_expired"
      else
        add_reason "tls_expiring"
      fi
    fi
  else
    add_reason "tls_probe_failed"
  fi
fi

RESULT="ok"
REASONS_JOINED=""
if [ "${#REASONS[@]}" -gt 0 ]; then
  RESULT="fail"
  REASONS_JOINED="$(IFS=,; printf '%s' "${REASONS[*]}")"
fi

LINE="probe ts=$(date -u +%Y-%m-%dT%H:%M:%SZ) target=${TARGET} http=${HTTP_CODE} time_ms=${TIME_MS} tls_days=${TLS_DAYS} healthz=${HEALTHZ} db=${DB} disk=${DISK} queue=${QUEUE} result=${RESULT}"
if [ "$RESULT" = "fail" ]; then
  LINE="${LINE} reasons=${REASONS_JOINED}"
fi
printf '%s\n' "$LINE"

if [ "$RESULT" = "fail" ]; then
  {
    echo "[probe] 检查失败：${REASONS_JOINED}"
    echo "[probe] 目标：$URL"
    if [ -s "$ERR" ]; then
      echo "[probe] curl：$(head -n 1 "$ERR")"
    fi
    if jq -e '.checks' "$BODY" >/dev/null 2>&1; then
      jq -r '.checks | to_entries[] | select(.value.status != "ok") | "  \(.key): \(.value.reason)"' "$BODY" 2>/dev/null || true
    fi
  } >&2
fi

notify_failure() {
  local msg="$1"
  if [ -z "${ALERT_WEBHOOK_URL:-}" ]; then
    echo "[probe] 告警跳过：ALERT_WEBHOOK_URL 未配置（失败只体现在退出码与本行输出）" >&2
    return 0
  fi
  if [ "$NOTIFY" -ne 1 ]; then
    echo "[probe] 告警跳过：已配置 ALERT_WEBHOOK_URL，但未加 --notify（默认只读）" >&2
    return 0
  fi
  local format="${ALERT_WEBHOOK_FORMAT:-text}"
  local payload
  payload="$(jq -nc --arg text "$msg" --arg format "$format" \
    'if $format == "feishu" then {msg_type: "text", content: {text: $text}} else {text: $text} end')"
  if curl -fsS -m 10 -H 'Content-Type: application/json' -d "$payload" "$ALERT_WEBHOOK_URL" >/dev/null 2>&1; then
    echo "[probe] 告警已发送（format=${format}）" >&2
  else
    echo "[probe] 告警发送失败（不影响退出码；检查 ALERT_WEBHOOK_URL 与网络）" >&2
  fi
}

if [ "$RESULT" = "fail" ]; then
  notify_failure "[cindow probe] 失败：${REASONS_JOINED}；目标 ${URL}；时间 $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  exit 1
fi
exit 0

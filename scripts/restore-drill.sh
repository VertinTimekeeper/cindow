#!/usr/bin/env bash
#
# Cindow 恢复演练（restic 快照 -> 临时库 + 临时媒体目录）
#
# 用法：
#   scripts/restore-drill.sh             # 恢复最新快照并校验
#   SNAPSHOT=<snapshot-id> scripts/restore-drill.sh
#
# 做什么：
#   1. restic restore 到独立目录（不会覆盖线上媒体目录）
#   2. 在 compose 的 postgres 容器里建临时库，把 dump 恢复进去
#   3. 三项最小校验：表数量、最新视频可查、媒体文件可读
#   4. 无论成败都删掉临时库；失败退出码非零，成功打印「演练通过 + 耗时」
#
# 注意：
#   - 演练会完整落一份媒体副本，先确认 DRILL_BASE 所在分区有空余空间（≈ 媒体体量）。
#   - 只读线上库（建库/删库都在临时库里），不改任何线上数据。
#
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

RESTIC_REPOSITORY="${RESTIC_REPOSITORY:-}"
MEDIA_ROOT="${MEDIA_ROOT:-/var/data/cindow/media}"
DRILL_BASE="${DRILL_BASE:-/var/backups/cindow/drill}"
COMPOSE_FILE="${COMPOSE_FILE:-$REPO_DIR/deploy/docker-compose.prod.yml}"
POSTGRES_SERVICE="${POSTGRES_SERVICE:-postgres}"
POSTGRES_USER="${POSTGRES_USER:-cindow}"
SNAPSHOT="${SNAPSHOT:-latest}"
KEEP_DRILL="${KEEP_DRILL:-0}"

START_EPOCH="$(date +%s)"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
RUN_DIR="$DRILL_BASE/$STAMP"
TMP_DB="cindow_drill_$(date -u +%Y%m%d%H%M%S)"
CREATED_DB=0

log() { printf '[drill] %s\n' "$*"; }
err() { printf '[drill] 错误: %s\n' "$*" >&2; }
fail() { err "$*"; exit 1; }

cleanup() {
  local code=$?
  if [ "$CREATED_DB" -eq 1 ]; then
    if ! pg_exec psql -U "$POSTGRES_USER" -d postgres -At \
      -c "DROP DATABASE IF EXISTS \"$TMP_DB\";" >/dev/null 2>&1; then
      err "临时库 $TMP_DB 删除失败，请手工执行 DROP DATABASE"
    fi
  fi
  if [ "$KEEP_DRILL" != "1" ] && [ -d "$RUN_DIR" ]; then
    case "$RUN_DIR" in
      /|"") err "拒绝删除 $RUN_DIR" ;;
      *) rm -rf -- "$RUN_DIR" ;;
    esac
  fi
  exit "$code"
}
trap cleanup EXIT

pg_exec() {
  docker compose -f "$COMPOSE_FILE" exec -T "$POSTGRES_SERVICE" "$@"
}

# ---------------------------------------------------------------- 前置检查
[ -n "$RESTIC_REPOSITORY" ] || fail "未设置 RESTIC_REPOSITORY"

if [ -n "${RESTIC_PASSWORD_FILE:-}" ]; then
  [ -r "$RESTIC_PASSWORD_FILE" ] || fail "RESTIC_PASSWORD_FILE 不可读：$RESTIC_PASSWORD_FILE"
elif [ -z "${RESTIC_PASSWORD:-}" ]; then
  fail "必须提供 RESTIC_PASSWORD 或 RESTIC_PASSWORD_FILE"
fi

command -v restic >/dev/null 2>&1 || fail "尚未安装 restic"

[ -n "$(docker compose -f "$COMPOSE_FILE" ps -q "$POSTGRES_SERVICE" 2>/dev/null || true)" ] \
  || fail "compose 里的 $POSTGRES_SERVICE 容器未运行，无法建临时库"

mkdir -p "$RUN_DIR" 2>/dev/null || fail "无法创建演练目录 ${RUN_DIR}（确认 DRILL_BASE 存在且当前用户可写）"
log "快照: ${SNAPSHOT}；恢复目录: ${RUN_DIR}"

# ---------------------------------------------------------------- 1. 恢复快照
log "restic restore $SNAPSHOT -> $RUN_DIR"
restic restore "$SNAPSHOT" --target "$RUN_DIR" --tag cindow || fail "restic restore 失败"

DUMP="$(find "$RUN_DIR" -type f -name '*.dump' -print 2>/dev/null | head -n 1)"
MANIFEST="$(find "$RUN_DIR" -type f -name '*.manifest.json' -print 2>/dev/null | head -n 1)"
[ -n "$DUMP" ] && [ -s "$DUMP" ] || fail "快照里找不到可读的 dump 文件"
[ -n "$MANIFEST" ] && [ -s "$MANIFEST" ] || fail "快照里找不到 manifest.json"
log "dump: ${DUMP#"$RUN_DIR"}"
log "manifest: ${MANIFEST#"$RUN_DIR"}"

MAGIC="$(head -c 5 "$DUMP" 2>/dev/null || true)"
[ "$MAGIC" = "PGDMP" ] || fail "dump 文件头不是 PGDMP，备份文件不可用"

# ---------------------------------------------------------------- 2. 临时库
log "创建临时库 $TMP_DB"
pg_exec psql -U "$POSTGRES_USER" -d postgres -At -v ON_ERROR_STOP=1 \
  -c "CREATE DATABASE \"$TMP_DB\";" >/dev/null || fail "创建临时库失败"
CREATED_DB=1

log "pg_restore -> $TMP_DB"
pg_exec pg_restore -U "$POSTGRES_USER" -d "$TMP_DB" \
  --no-owner --no-privileges --exit-on-error < "$DUMP" \
  || fail "pg_restore 失败（--exit-on-error 模式下任何一条语句出错都会中止）"

# ---------------------------------------------------------------- 3. 最小校验
# 3.1 表数量：期望值直接来自 dump 自身的目录（TABLE DATA 条目），不依赖线上库
LISTING="$(pg_exec pg_restore --list < "$DUMP")" || fail "读不出 dump 目录"
EXPECTED_TABLES="$(printf '%s\n' "$LISTING" | grep -c 'TABLE DATA' || true)"
[ "$EXPECTED_TABLES" -gt 0 ] || fail "dump 目录里没有 TABLE DATA 条目"

ACTUAL_TABLES="$(pg_exec psql -U "$POSTGRES_USER" -d "$TMP_DB" -At -v ON_ERROR_STOP=1 \
  -c "SELECT count(*) FROM pg_tables WHERE schemaname = 'public';")"
case "$ACTUAL_TABLES" in
  ''|*[!0-9]*) fail "读不到恢复后的表数量" ;;
esac
[ "$ACTUAL_TABLES" -ge "$EXPECTED_TABLES" ] \
  || fail "表数量不足：恢复出 $ACTUAL_TABLES 张，dump 里有 $EXPECTED_TABLES 张"
log "校验 1/3 表数量：恢复 $ACTUAL_TABLES 张 >= dump 内 $EXPECTED_TABLES 张"

# 3.2 最新视频可查
LATEST_ID="$(pg_exec psql -U "$POSTGRES_USER" -d "$TMP_DB" -At -v ON_ERROR_STOP=1 \
  -c "SELECT \"id\" FROM \"Video\" ORDER BY \"createdAt\" DESC LIMIT 1;")" \
  || fail "查询最新视频失败"
[ -n "$LATEST_ID" ] || fail "恢复后的库里没有视频记录"

LATEST_ROW="$(pg_exec psql -U "$POSTGRES_USER" -d "$TMP_DB" -At -F ' ' -v ON_ERROR_STOP=1 \
  -c "SELECT \"status\", \"title\" FROM \"Video\" WHERE \"id\" = '$LATEST_ID';")"
[ -n "$LATEST_ROW" ] || fail "最新视频 $LATEST_ID 在恢复后查不到"
log "校验 2/3 最新视频：${LATEST_ID}（${LATEST_ROW}）"

# manifest 里记的是备份那一刻的最新视频；用它交叉验证，避免「能查但查到的不是同一批数据」
MANIFEST_VIDEO_ID="$(sed -n 's/.*"latestVideo":{[^}]*"id":"\([^"]*\)".*/\1/p' "$MANIFEST" 2>/dev/null || true)"
if [ -n "$MANIFEST_VIDEO_ID" ]; then
  FOUND="$(pg_exec psql -U "$POSTGRES_USER" -d "$TMP_DB" -At -v ON_ERROR_STOP=1 \
    -c "SELECT count(*) FROM \"Video\" WHERE \"id\" = '$MANIFEST_VIDEO_ID';")"
  [ "$FOUND" = "1" ] || fail "manifest 记录的最新视频 $MANIFEST_VIDEO_ID 在恢复后不存在"
  log "校验 2/3 交叉验证：manifest 最新视频 $MANIFEST_VIDEO_ID 存在"
fi

# 3.3 媒体文件可读
RESTORED_MEDIA="$RUN_DIR$MEDIA_ROOT"
[ -d "$RESTORED_MEDIA" ] || fail "快照里没有恢复出媒体目录（期望 ${MEDIA_ROOT}）"

MEDIA_FILES="$(find "$RESTORED_MEDIA" -type f | wc -l | tr -d ' ')"
[ "$MEDIA_FILES" -gt 0 ] || fail "恢复出的媒体目录里没有文件"
SAMPLE_FILE="$(find "$RESTORED_MEDIA" -type f -size +0 -print 2>/dev/null | head -n 1)"
[ -n "$SAMPLE_FILE" ] || fail "恢复出的媒体目录里没有非空文件"
head -c 64 "$SAMPLE_FILE" >/dev/null 2>&1 || fail "媒体文件读不出来：${SAMPLE_FILE#"$RUN_DIR"}"
log "校验 3/3 媒体可读：${MEDIA_FILES} 个文件，抽样 ${SAMPLE_FILE#"$RUN_DIR"}"

# ---------------------------------------------------------------- 4. 结果
ELAPSED=$(( $(date +%s) - START_EPOCH ))
printf '[drill] 演练通过：耗时 %d 秒（%d 分 %d 秒）\n' "$ELAPSED" $((ELAPSED / 60)) $((ELAPSED % 60))
exit 0

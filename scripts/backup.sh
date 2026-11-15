#!/usr/bin/env bash
#
# Cindow 加密增量备份（restic）
#
# 用法：
#   scripts/backup.sh                # 正常备份
#   scripts/backup.sh --dry-run      # 只演示将写入哪些数据，不落库、不删除
#   scripts/backup.sh --cleanup-only # 只跑保留策略（清理）
#
# 覆盖内容：
#   1. PostgreSQL 逻辑备份（pg_dump 自定义格式 -Fc，可被 pg_restore 直接读取）
#   2. 媒体目录（默认 /var/data/cindow/media）
#
# 口令：
#   只从 RESTIC_PASSWORD 或 RESTIC_PASSWORD_FILE 读取，restic 自己消费这两个变量；
#   本脚本不把口令拼进任何命令行参数，也不打印口令或含口令的连接串。
#
# 退出码：
#   0 成功  2 用法错误  3 配置/前置条件不满足
#   4 pg_dump 或元数据失败  5 restic backup 失败  6 restic check 失败  7 保留策略失败
#
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

DRY_RUN=0
CLEANUP_ONLY=0

usage() {
  cat <<'EOF'
用法: scripts/backup.sh [--dry-run] [--cleanup-only]

  --dry-run       只打印 restic 将要做的动作（backup/forget 均加 --dry-run），不写仓库、不删快照
  --cleanup-only  跳过 dump 与备份，只执行保留策略
  -h, --help      显示本帮助
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY_RUN=1 ;;
    --cleanup-only) CLEANUP_ONLY=1 ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
  shift
done

# ---------------------------------------------------------------- 配置
RESTIC_REPOSITORY="${RESTIC_REPOSITORY:-}"
MEDIA_ROOT="${MEDIA_ROOT:-/var/data/cindow/media}"
BACKUP_TMP_DIR="${BACKUP_TMP_DIR:-/var/backups/cindow/tmp}"

# pg_dump 默认在 compose 的 postgres 容器内执行：容器内走 unix socket 本地信任认证，
# 数据库口令既不进宿主命令行、也不进日志。PG_DUMP_MODE=direct 才回退到宿主 pg_dump。
PG_DUMP_MODE="${PG_DUMP_MODE:-compose}"
COMPOSE_FILE="${COMPOSE_FILE:-$REPO_DIR/deploy/docker-compose.prod.yml}"
POSTGRES_SERVICE="${POSTGRES_SERVICE:-postgres}"
POSTGRES_USER="${POSTGRES_USER:-cindow}"
POSTGRES_DB="${POSTGRES_DB:-cindow}"

# 保留策略（默认值来自 docs/decisions.md：keep-daily 7 + keep-weekly 4）
KEEP_DAILY="${KEEP_DAILY:-7}"
KEEP_WEEKLY="${KEEP_WEEKLY:-4}"
KEEP_MONTHLY="${KEEP_MONTHLY:-0}"

# 备份后校验读取的数据比例
CHECK_SUBSET="${CHECK_SUBSET:-5%}"

# 只有显式置 1 才允许 restic forget --prune 删除旧快照：
# VPS 侧的 B2 应用密钥按设计只有写/列权限，prune 在管理机上执行。
RESTIC_ALLOW_DELETE="${RESTIC_ALLOW_DELETE:-0}"

# 媒体目录里这三类是可重建的临时数据，不进备份
MEDIA_EXCLUDES="${MEDIA_EXCLUDES:-staging .upload-tmp .transcode-tmp}"

# dump / manifest 用固定文件名：restic 靠「同一 host + 相同路径」认父子快照，
# 文件名每次都变会导致它找不到父快照、每小时全量重读媒体。时间戳记在 manifest 与快照本身。
DUMP="$BACKUP_TMP_DIR/postgres.dump"
MANIFEST="$BACKUP_TMP_DIR/postgres.manifest.json"

log() { printf '[backup] %s\n' "$*"; }
err() { printf '[backup] 错误: %s\n' "$*" >&2; }
fail() { local code="$1"; shift; err "$*"; exit "$code"; }

# ---------------------------------------------------------------- 前置检查
[ -n "$RESTIC_REPOSITORY" ] || fail 3 "未设置 RESTIC_REPOSITORY（本地路径或 B2/S3 仓库 URL）"

if [ -n "${RESTIC_PASSWORD_FILE:-}" ]; then
  [ -r "$RESTIC_PASSWORD_FILE" ] || fail 3 "RESTIC_PASSWORD_FILE 不可读：$RESTIC_PASSWORD_FILE"
elif [ -z "${RESTIC_PASSWORD:-}" ]; then
  fail 3 "必须提供 RESTIC_PASSWORD 或 RESTIC_PASSWORD_FILE（脚本不会把口令写进参数或日志）"
fi

command -v restic >/dev/null 2>&1 || fail 3 "尚未安装 restic（Ubuntu: apt-get install restic）"

case "$RESTIC_REPOSITORY" in
  /*)
    if [ ! -d "$RESTIC_REPOSITORY" ]; then
      fail 3 "本地仓库目录不存在：${RESTIC_REPOSITORY}（首次使用先执行 restic init，再重跑本脚本）"
    fi
    ;;
esac

umask 077

# 失败时清掉半成品，避免每小时失败一次把磁盘堆满；
# 需要保留现场排查时置 BACKUP_KEEP_FAILED=1。
cleanup_on_failure() {
  local code=$?
  if [ "$code" -ne 0 ] && [ "$DRY_RUN" -eq 0 ]; then
    if [ "${BACKUP_KEEP_FAILED:-0}" = "1" ]; then
      log "失败现场已保留：$DUMP $MANIFEST"
    else
      rm -f "$DUMP" "$MANIFEST"
    fi
  fi
}

if [ "$CLEANUP_ONLY" -eq 0 ]; then
  mkdir -p "$BACKUP_TMP_DIR" 2>/dev/null \
    || fail 3 "无法创建临时目录 ${BACKUP_TMP_DIR}（确认父目录存在且当前用户可写）"
  trap cleanup_on_failure EXIT
fi

log "仓库: $RESTIC_REPOSITORY"
if [ "$CLEANUP_ONLY" -eq 0 ]; then
  log "临时目录: $BACKUP_TMP_DIR"
fi
[ "$DRY_RUN" -eq 1 ] && log "模式: --dry-run（不写入仓库、不删除任何快照）"

# ---------------------------------------------------------------- PostgreSQL
pg_exec() {
  # 在 compose 的 postgres 容器内执行，stdin/stdout 透传
  docker compose -f "$COMPOSE_FILE" exec -T "$POSTGRES_SERVICE" "$@"
}

dump_postgres() {
  local rc=0
  if [ "$PG_DUMP_MODE" = "compose" ]; then
    log "pg_dump: 在 ${POSTGRES_SERVICE} 容器内执行（本地 socket 认证，口令不出现在宿主命令行）"
    pg_exec pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
      --format=custom --no-owner --no-privileges > "$DUMP" || rc=$?
  elif [ "$PG_DUMP_MODE" = "direct" ]; then
    [ -n "${DATABASE_URL:-}" ] || fail 3 "PG_DUMP_MODE=direct 需要 DATABASE_URL"
    log "pg_dump: direct 模式（注意：连接串是命令行参数，口令可能出现在宿主 ps 输出里）"
    pg_dump "$DATABASE_URL" --format=custom --no-owner --no-privileges > "$DUMP" || rc=$?
  else
    fail 3 "PG_DUMP_MODE 只能是 compose 或 direct，当前为：$PG_DUMP_MODE"
  fi

  # 成功判定只看两件事：pg_dump 退出码为 0；输出文件可读且是自定义格式。
  # 不解析任何英文提示，避免 locale / 版本差异导致误判。
  if [ "$rc" -ne 0 ]; then
    rm -f "$DUMP"
    fail 4 "pg_dump 退出码 $rc"
  fi
  [ -s "$DUMP" ] || fail 4 "pg_dump 退出码 0 但输出文件为空：$DUMP"

  local magic size
  magic="$(head -c 5 "$DUMP" 2>/dev/null || true)"
  [ "$magic" = "PGDMP" ] || fail 4 "输出文件头不是 PGDMP，不是可读的自定义格式 dump：$DUMP"
  size="$(wc -c < "$DUMP" | tr -d ' ')"
  [ "$size" -ge 1024 ] || fail 4 "dump 只有 ${size} 字节，明显不完整：$DUMP"
  log "pg_dump 完成：${DUMP}（${size} 字节，文件头校验通过）"
}

write_manifest() {
  local sql rc=0
  sql="SELECT json_build_object(
         'createdAt', to_char((now() AT TIME ZONE 'UTC'), 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'),
         'database', current_database(),
         'tableCount', (SELECT count(*) FROM pg_tables WHERE schemaname = 'public'),
         'latestVideo', (SELECT json_build_object('id', v.\"id\", 'createdAt', v.\"createdAt\")
                         FROM \"Video\" v ORDER BY v.\"createdAt\" DESC LIMIT 1)
       );"
  pg_exec psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -v ON_ERROR_STOP=1 -c "$sql" \
    > "$MANIFEST" || rc=$?
  if [ "$rc" -ne 0 ] || [ ! -s "$MANIFEST" ]; then
    rm -f "$MANIFEST"
    fail 4 "写 manifest 失败（表数量 / 最新视频元数据读不到）"
  fi
  log "manifest 完成：$MANIFEST"
}

# ---------------------------------------------------------------- restic
restic_backup() {
  local args=(backup --tag cindow --tag postgres --tag media)
  local excl
  [ "$DRY_RUN" -eq 1 ] && args+=(--dry-run)
  for excl in $MEDIA_EXCLUDES; do
    args+=(--exclude "$MEDIA_ROOT/$excl")
  done
  args+=("$DUMP" "$MANIFEST" "$MEDIA_ROOT")

  log "restic backup: dump + manifest + $MEDIA_ROOT"
  restic "${args[@]}" || fail 5 "restic backup 失败"
}

restic_check() {
  if [ "$DRY_RUN" -eq 1 ]; then
    log "跳过 restic check（dry-run 不产生新数据，也没有可校验的新快照）"
    return 0
  fi
  log "restic check --read-data-subset=$CHECK_SUBSET"
  restic check --read-data-subset="$CHECK_SUBSET" || fail 6 "restic check 失败：仓库可能已损坏，先停止备份并排查"
}

run_retention() {
  local args=(forget --keep-daily "$KEEP_DAILY" --keep-weekly "$KEEP_WEEKLY")
  [ "$KEEP_MONTHLY" -gt 0 ] && args+=(--keep-monthly "$KEEP_MONTHLY")

  if [ "$DRY_RUN" -eq 1 ]; then
    log "保留策略（dry-run）：keep-daily $KEEP_DAILY / keep-weekly $KEEP_WEEKLY / keep-monthly $KEEP_MONTHLY"
    restic "${args[@]}" --dry-run || fail 7 "restic forget --dry-run 失败"
    return 0
  fi

  if [ "$RESTIC_ALLOW_DELETE" != "1" ]; then
    log "跳过清理：RESTIC_ALLOW_DELETE != 1（VPS 侧密钥只有写/列权限，prune 在管理机执行）"
    return 0
  fi

  log "保留策略：keep-daily ${KEEP_DAILY} / keep-weekly ${KEEP_WEEKLY} / keep-monthly ${KEEP_MONTHLY}，并 prune"
  restic "${args[@]}" --prune || fail 7 "restic forget --prune 失败"
}

# ---------------------------------------------------------------- 主流程
if [ "$CLEANUP_ONLY" -eq 1 ]; then
  run_retention
  log "清理流程结束"
  exit 0
fi

[ -d "$MEDIA_ROOT" ] || fail 3 "媒体目录不存在：$MEDIA_ROOT"

dump_postgres
write_manifest
restic_backup
restic_check
run_retention

if [ "$DRY_RUN" -eq 1 ]; then
  log "dry-run 结束：临时 dump 与 manifest 保留在 ${BACKUP_TMP_DIR}，便于人工比对"
else
  rm -f "$DUMP" "$MANIFEST"
  log "完成：dump 与 manifest 已进仓库，本地临时文件已删除"
fi

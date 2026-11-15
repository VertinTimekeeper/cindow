#!/usr/bin/env bash
set -euo pipefail

# 每小时执行一次（cron: 0 * * * * /path/to/scripts/backup-db.sh）。
# 默认在 compose 的 postgres 容器内执行 pg_dump / psql：生产 compose 不把 5432 映射到宿主机，
# 容器内走 unix socket 的 trust 认证，数据库口令既不进宿主命令行也不进日志。
# PG_DUMP_MODE=direct 才回退到宿主客户端，此时才需要 DATABASE_URL。
# 顺序很重要：先 dump 固定备份点，再统计行数，避免备份后正常删除导致恢复校验误报。
# 文件名使用 UTC 时间戳（如 cindow-20261111T073000Z.dump），跨时区排障不会混淆。

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

PG_DUMP_MODE="${PG_DUMP_MODE:-compose}"
COMPOSE_FILE="${COMPOSE_FILE:-$REPO_DIR/deploy/docker-compose.prod.yml}"
POSTGRES_SERVICE="${POSTGRES_SERVICE:-postgres}"
POSTGRES_USER="${POSTGRES_USER:-cindow}"
POSTGRES_DB="${POSTGRES_DB:-cindow}"

BACKUP_DIR="${BACKUP_DIR:-./backups}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
DUMP="$BACKUP_DIR/cindow-$STAMP.dump"
MANIFEST="$BACKUP_DIR/cindow-$STAMP.manifest.json"

mkdir -p "$BACKUP_DIR"
umask 077

pg_exec() {
  docker compose -f "$COMPOSE_FILE" exec -T "$POSTGRES_SERVICE" "$@"
}

psql_scalar() {
  if [ "$PG_DUMP_MODE" = "compose" ]; then
    pg_exec psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "$1"
  else
    psql "$DATABASE_URL" -Atc "$1"
  fi
}

case "$PG_DUMP_MODE" in
  compose|direct) ;;
  *)
    echo "[backup] PG_DUMP_MODE 只能是 compose 或 direct，当前为：$PG_DUMP_MODE" >&2
    exit 1
    ;;
esac
if [ "$PG_DUMP_MODE" = "direct" ]; then
  : "${DATABASE_URL:?PG_DUMP_MODE=direct 需要设置 DATABASE_URL}"
fi

echo "[backup] dump -> $DUMP"
if [ "$PG_DUMP_MODE" = "compose" ]; then
  pg_exec pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
    --format=custom --no-owner > "$DUMP"
else
  pg_dump "$DATABASE_URL" --format=custom --no-owner --file "$DUMP"
fi

# 表名在 dump 完成后再取，保证 manifest 描述的是备份那一刻的库
TABLES=()
while IFS= read -r table; do
  [[ -n "$table" ]] && TABLES+=("$table")
done < <(
  psql_scalar "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename"
)
if [[ ${#TABLES[@]} -eq 0 ]]; then
  echo "[backup] 没有读到 public schema 的表" >&2
  exit 1
fi

echo "[backup] 统计各表行数 -> $MANIFEST"
COUNTS="{"
FIRST=1
for table in "${TABLES[@]}"; do
  count="$(psql_scalar "SELECT count(*) FROM \"$table\"" 2>/dev/null || echo 0)"
  [[ "$count" =~ ^[0-9]+$ ]] || count=0
  if [[ $FIRST -eq 0 ]]; then COUNTS+=","; fi
  COUNTS+="\"$table\":$count"
  FIRST=0
done
COUNTS+="}"

printf '{"createdAt":"%s","tables":%s}\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$COUNTS" > "$MANIFEST"
echo "[backup] 完成"

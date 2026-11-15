#!/usr/bin/env bash
set -euo pipefail

# 用法：scripts/verify-restore.sh <dump> <manifest.json> [目标库 URL]
# 目标库通常是临时起的一个空 Postgres；本脚本只负责恢复与行数比对。

DUMP="${1:?用法: verify-restore.sh <dump> <manifest.json> [目标库 URL]}"
MANIFEST="${2:?缺少 manifest.json}"
TARGET="${3:-${RESTORE_DATABASE_URL:-}}"
: "${TARGET:?请提供目标库 URL（第三个参数或 RESTORE_DATABASE_URL）}"

[[ -s "$DUMP" ]] || { echo "[verify] dump 不存在或为空: $DUMP" >&2; exit 1; }
[[ -s "$MANIFEST" ]] || { echo "[verify] manifest 不存在或为空: $MANIFEST" >&2; exit 1; }

# 用 pg_isready 轮询目标库，替代固定 sleep
READY=0
for _ in $(seq 1 60); do
  if pg_isready -d "$TARGET" -q; then
    READY=1
    break
  fi
  sleep 1
done
if [[ $READY -ne 1 ]]; then
  echo "[verify] 目标库 60 秒内未就绪" >&2
  exit 1
fi

echo "[verify] 恢复 $DUMP -> $TARGET"
pg_restore --clean --if-exists --no-owner -d "$TARGET" "$DUMP"

echo "[verify] 逐表比对行数（恢复值 >= 基线即通过）"
FAIL=0
while IFS=$'\t' read -r table baseline; do
  [[ -z "$table" ]] && continue
  restored="$(psql "$TARGET" -Atc "SELECT count(*) FROM \"$table\"" 2>/dev/null || echo -1)"
  if ! [[ "$restored" =~ ^[0-9]+$ ]]; then
    echo "[verify] $table: 查询失败" >&2
    FAIL=1
    continue
  fi
  if (( restored < baseline )); then
    echo "[verify] $table: 恢复 $restored < 基线 $baseline" >&2
    FAIL=1
  else
    echo "[verify] $table: 恢复 $restored >= 基线 $baseline"
  fi
done < <(
  node -e '
    const fs = require("fs");
    const m = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    for (const [table, count] of Object.entries(m.tables ?? {})) {
      console.log(`${table}\t${count}`);
    }
  ' "$MANIFEST"
)

if [[ $FAIL -ne 0 ]]; then
  echo "[verify] 校验失败" >&2
  exit 1
fi
echo "[verify] 校验通过"

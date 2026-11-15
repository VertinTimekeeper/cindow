#!/usr/bin/env bash
set -euo pipefail

# 首屏 JS 体积门禁：直接读 .next 构建产物里每个路由真实引用到的 chunk 文件大小，
# 与 perf-baseline.json 比较，任一指标超过基线 10% 以退出码 1 失败。
# 用法：
#   bash scripts/audit-perf.sh            校验（需先 npm run build）
#   bash scripts/audit-perf.sh --update   用当前构建结果重写基线

cd "$(dirname "$0")/.."

if [[ ! -f .next/build-manifest.json ]]; then
  echo "[audit-perf] 找不到 .next/build-manifest.json，请先运行 npm run build" >&2
  exit 2
fi

node - "$@" <<'NODE'
const fs = require("fs");
const path = require("path");

const root = process.cwd();
const nextDir = path.join(root, ".next");
const baselinePath = path.join(root, "perf-baseline.json");
const update = process.argv.slice(2).includes("--update");

function fail(message) {
  console.error(`[audit-perf] ${message}`);
  process.exit(2);
}

function fileSize(relativePath) {
  const absolute = path.join(nextDir, relativePath);
  try {
    return fs.statSync(absolute).size;
  } catch {
    fail(`构建产物缺失：${path.relative(root, absolute)}`);
  }
}

const buildManifest = JSON.parse(
  fs.readFileSync(path.join(nextDir, "build-manifest.json"), "utf8"),
);

// Next 的共享运行时与 polyfill（build-manifest 里的路径不带前导斜杠）
const sharedFiles = new Set(
  [...(buildManifest.rootMainFiles ?? []), ...(buildManifest.polyfillFiles ?? [])].map((file) =>
    file.replace(/^\/_next\//, ""),
  ),
);
const sharedChunkBytes = [...sharedFiles].reduce((sum, file) => sum + fileSize(file), 0);

// 路由首屏 JS = 共享运行时 + 该路由 client-reference-manifest 中额外引用的 chunk，
// 用 Set 去重，避免共享部分被重复累加。
function routeBytes(route) {
  const manifestPath = path.join(
    nextDir,
    "server",
    "app",
    `${route.replace(/^\//, "")}_client-reference-manifest.js`,
  );
  if (!fs.existsSync(manifestPath)) {
    fail(`找不到路由清单：${path.relative(root, manifestPath)}`);
  }
  const source = fs.readFileSync(manifestPath, "utf8");
  const matches = source.match(/\/_next\/static\/chunks\/[^"']+\.js/g) ?? [];
  const files = new Set([
    ...sharedFiles,
    ...matches.map((url) => url.replace(/^\/_next\//, "")),
  ]);
  return [...files].reduce((sum, file) => sum + fileSize(file), 0);
}

const current = {
  sharedChunkBytes,
  feedRouteBytes: routeBytes("/page"),
  watchRouteBytes: routeBytes("/watch/[id]/page"),
};

if (update) {
  fs.writeFileSync(baselinePath, `${JSON.stringify(current, null, 2)}\n`);
  console.log(`[audit-perf] 已写入基线 ${path.relative(root, baselinePath)}`);
  console.log(JSON.stringify(current, null, 2));
  process.exit(0);
}

if (!fs.existsSync(baselinePath)) {
  fail("缺少 perf-baseline.json，先运行 bash scripts/audit-perf.sh --update");
}

const baseline = JSON.parse(fs.readFileSync(baselinePath, "utf8"));
const labels = {
  sharedChunkBytes: "共享 chunk",
  feedRouteBytes: "首页首屏 JS",
  watchRouteBytes: "播放页首屏 JS",
};

let failed = false;
for (const key of Object.keys(current)) {
  const base = Number(baseline[key]);
  const now = current[key];
  if (!Number.isFinite(base) || base <= 0) {
    fail(`基线字段 ${key} 无效，请重新 --update`);
  }
  const ratio = now / base;
  const delta = ((ratio - 1) * 100).toFixed(1);
  const status = ratio > 1.1 ? "FAIL" : "PASS";
  console.log(
    `[audit-perf] ${status} ${labels[key]}: ${now} B（基线 ${base} B，${delta >= 0 ? "+" : ""}${delta}%）`,
  );
  if (ratio > 1.1) failed = true;
}

process.exit(failed ? 1 : 0);
NODE

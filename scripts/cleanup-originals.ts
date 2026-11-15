import { readdir, rm, stat, statfs } from "node:fs/promises";
import path from "node:path";
import { prisma } from "../src/lib/db";
import { MEDIA_ROOT } from "../src/lib/media";

/**
 * 原片（original.*）保留与 90 天清理。
 *
 * 口径：转码成功不删原片，原片一直可用；只有磁盘使用率达到阈值时，才按「最旧优先、单次批量」
 * 清理超过 90 天的原片，并同步删除对应的 VideoSource(label=original) 行。
 * 未发布（processing / rejected）的稿件跳过：原片是重新入队转码的唯一输入。
 *
 * 用法：
 *   npx tsx scripts/cleanup-originals.ts                 # 只打印计划，不删文件（默认）
 *   npx tsx scripts/cleanup-originals.ts --apply         # 真正执行
 *   npx tsx scripts/cleanup-originals.ts --days=120 --threshold=90 --batch=10
 *
 * 建议 cron：每周一次，磁盘告警触发时手动跑一次 --apply。
 */

const MIN_DAYS = 90;
const DEFAULT_DAYS = 90;
const DEFAULT_THRESHOLD = 85;
const DEFAULT_BATCH = 30;

function argNumber(name: string, fallback: number): number {
  const prefix = `--${name}=`;
  const found = process.argv.find((value) => value.startsWith(prefix));
  if (!found) return fallback;
  const parsed = Number(found.slice(prefix.length));
  return Number.isFinite(parsed) ? parsed : fallback;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${bytes} B`;
}

async function diskUsedPercent(): Promise<number> {
  const stats = await statfs(MEDIA_ROOT);
  const blockSize = Number(stats.bsize);
  const total = Number(stats.blocks) * blockSize;
  const free = Number(stats.bavail) * blockSize;
  return total > 0 ? ((total - free) / total) * 100 : 0;
}

type Candidate = {
  videoId: string;
  file: string;
  size: number;
  mtimeMs: number;
};

/** 扫描媒体目录下的 original.*；staging、avatars 与临时目录不参与 */
async function findOriginals(): Promise<Candidate[]> {
  const entries = await readdir(MEDIA_ROOT, { withFileTypes: true });
  const candidates: Candidate[] = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name.startsWith(".") || entry.name === "staging" || entry.name === "avatars") continue;

    const dir = path.join(MEDIA_ROOT, entry.name);
    const files = await readdir(dir).catch(() => [] as string[]);
    const original = files.find((name) => /^original\.[a-z0-9]{1,5}$/i.test(name));
    if (!original) continue;

    const file = path.join(dir, original);
    const info = await stat(file).catch(() => null);
    if (!info?.isFile()) continue;

    candidates.push({ videoId: entry.name, file, size: info.size, mtimeMs: info.mtimeMs });
  }

  return candidates;
}

async function main() {
  const apply = process.argv.includes("--apply");
  const days = Math.max(MIN_DAYS, argNumber("days", DEFAULT_DAYS));
  const threshold = argNumber("threshold", DEFAULT_THRESHOLD);
  const batch = Math.max(1, argNumber("batch", DEFAULT_BATCH));

  const usedPercent = await diskUsedPercent();
  console.log(
    `[cleanup-originals] 模式=${apply ? "apply" : "dry-run"} 磁盘=${usedPercent.toFixed(1)}% ` +
      `阈值=${threshold}% 保留=${days} 天 批量=${batch}`,
  );

  if (usedPercent < threshold) {
    console.log(`[cleanup-originals] 磁盘未到 ${threshold}%，保留全部原片，退出`);
    await prisma.$disconnect();
    return;
  }

  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  const originals = await findOriginals();
  const aged = originals.filter((item) => item.mtimeMs <= cutoff).sort((a, b) => a.mtimeMs - b.mtimeMs);

  if (aged.length === 0) {
    console.log(`[cleanup-originals] 没有超过 ${days} 天的原片，退出`);
    await prisma.$disconnect();
    return;
  }

  // 只清已发布且仍有 original 来源行的稿件；转码未完成的原片不能动
  const videos = await prisma.video.findMany({
    where: { id: { in: aged.map((item) => item.videoId) } },
    select: {
      id: true,
      status: true,
      sources: { where: { label: "original" }, select: { id: true } },
    },
  });
  const eligible = new Set(
    videos.filter((video) => video.status === "published" && video.sources.length > 0).map((video) => video.id),
  );

  const plan = aged.filter((item) => eligible.has(item.videoId)).slice(0, batch);
  const plannedBytes = plan.reduce((sum, item) => sum + item.size, 0);
  console.log(
    `[cleanup-originals] 候选 ${aged.length} 条，可清理 ${eligible.size} 条，本次计划 ${plan.length} 条 / ${formatBytes(plannedBytes)}`,
  );

  for (const item of plan) {
    const ageDays = Math.floor((Date.now() - item.mtimeMs) / (24 * 60 * 60 * 1000));
    if (!apply) {
      console.log(`[cleanup-originals] 计划删除 ${item.videoId}/${path.basename(item.file)}（${formatBytes(item.size)}，${ageDays} 天）`);
      continue;
    }

    await rm(item.file, { force: true });
    await prisma.videoSource.deleteMany({ where: { videoId: item.videoId, label: "original" } });
    console.log(`[cleanup-originals] 已删除 ${item.videoId}/${path.basename(item.file)}（${formatBytes(item.size)}，${ageDays} 天）`);
  }

  if (!apply && plan.length > 0) {
    console.log("[cleanup-originals] dry-run 结束；加 --apply 才会真正删除");
  }

  await prisma.$disconnect();
}

void main().catch(async (error) => {
  console.error("[cleanup-originals] 执行失败", error);
  await prisma.$disconnect().catch(() => {});
  process.exit(1);
});

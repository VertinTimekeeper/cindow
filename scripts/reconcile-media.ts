import { access } from "node:fs/promises";
import path from "node:path";
import { prisma } from "../src/lib/db";
import { MEDIA_ROOT } from "../src/lib/media";

/**
 * 媒体文件与数据库记录对账。
 * 校验清单（videos 目录下）：poster.webp、thumb.webp、各清晰度 source、original.*。
 * cover.jpg 已废弃，出现即报错。
 */

function mediaDirOf(url: string | null): string | null {
  if (!url) return null;
  const pathname = url.split("?")[0];
  const marker = "/media/";
  const at = pathname.indexOf(marker);
  if (at < 0) return null;
  const dir = pathname.slice(at + marker.length).split("/")[0];
  return dir || null;
}

function fileOf(url: string): string {
  return path.basename(url.split("?")[0]);
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  const videos = await prisma.video.findMany({
    select: {
      id: true,
      coverUrl: true,
      sources: { select: { label: true, url: true } },
    },
  });

  let checked = 0;
  let issues = 0;

  for (const video of videos) {
    const dirName = mediaDirOf(video.coverUrl) ?? mediaDirOf(video.sources[0]?.url ?? null);
    if (!dirName) {
      console.warn(`[reconcile] ${video.id} 没有可解析的媒体目录，跳过`);
      continue;
    }

    checked += 1;
    const dir = path.join(MEDIA_ROOT, dirName);
    const required = new Set<string>(video.sources.map((source) => fileOf(source.url)));

    if (video.coverUrl) {
      required.add(fileOf(video.coverUrl));
      required.add("thumb.webp");
    }

    for (const name of required) {
      if (name === "cover.jpg") {
        console.error(`[reconcile] ${video.id} 仍引用已废弃的 cover.jpg`);
        issues += 1;
        continue;
      }
      if (!(await exists(path.join(dir, name)))) {
        console.error(`[reconcile] ${video.id} 缺少文件 ${dirName}/${name}`);
        issues += 1;
      }
    }
  }

  console.log(`[reconcile] 检查 ${checked} 个视频，发现 ${issues} 个问题`);
  await prisma.$disconnect();
  if (issues > 0) process.exit(1);
}

void main().catch((error) => {
  console.error("[reconcile] 执行失败", error);
  process.exit(1);
});

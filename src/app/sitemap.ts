import type { MetadataRoute } from "next";
import { prisma } from "@/lib/db";
import { absoluteUrl } from "@/lib/seo";

/**
 * 站点地图。
 *
 * 只列「不登录也能拿到 200」的静态页与已发布视频：
 * - 首页、分区、个人主页、搜索、RSS、设置、创作中心、通知、管理页都要登录（或按角色），
 *   按本轮要求一律排除；
 * - 视频只取 published + public + 未隐藏 + 未软删；
 * - 草稿（draft）、处理中、私密（private）、不公开（unlisted）都不进地图。
 *
 * 本站当前全站 noindex（见 docs/decisions.md），robots.txt 也整体 Disallow；
 * 这份 sitemap 先备好，等产品方决定是否开放收录时可直接启用。
 */
export const dynamic = "force-dynamic";

/** 单份 sitemap 的条目上限，避免一次把全站视频都读进内存 */
const MAX_VIDEOS = 5000;

const PUBLIC_PAGES: MetadataRoute.Sitemap = [
  { url: absoluteUrl("/legal/privacy"), changeFrequency: "yearly", priority: 0.3 },
  { url: absoluteUrl("/legal/terms"), changeFrequency: "yearly", priority: 0.3 },
  { url: absoluteUrl("/legal/compliance"), changeFrequency: "yearly", priority: 0.3 },
];

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  try {
    const videos = await prisma.video.findMany({
      where: {
        status: "published",
        visibility: "public",
        isHidden: false,
        isDeleted: false,
      },
      select: { id: true, updatedAt: true },
      orderBy: [{ publishedAt: "desc" }, { id: "desc" }],
      take: MAX_VIDEOS,
    });

    return [
      ...PUBLIC_PAGES,
      ...videos.map((video) => ({
        url: absoluteUrl(`/watch/${video.id}`),
        lastModified: video.updatedAt,
        changeFrequency: "weekly" as const,
        priority: 0.6,
      })),
    ];
  } catch (error) {
    // 构建镜像时没有数据库（Dockerfile 的 builder 阶段不接 DB），这里降级为静态页，
    // 运行时再按实际数据生成，避免 sitemap 把整个构建打挂。
    console.error("sitemap.query_failed", error);
    return PUBLIC_PAGES;
  }
}

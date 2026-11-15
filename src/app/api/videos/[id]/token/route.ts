import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { apiError } from "@/lib/errors";
import { mediaExpiresAt, signMediaUrl } from "@/lib/media-sign";
import { withRouteLog } from "@/lib/route-log";

/**
 * 播放凭证：这条路允许读 cookie/session（媒体流端点本身不读 cookie）。
 * 登录后换取短时签名 URL，播放器不再接触未签名的 /media 地址。
 */
async function handleGET(
  _request: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const user = await getCurrentUser();
  if (!user) return apiError(401, "UNAUTHORIZED", "请先登录");

  const { id } = await ctx.params;
  const video = await prisma.video.findFirst({
    where: { id, isHidden: false, isDeleted: false },
    select: {
      id: true,
      status: true,
      visibility: true,
      authorId: true,
      coverUrl: true,
      sources: {
        orderBy: { height: "desc" },
        select: { id: true, label: true, url: true, height: true },
      },
    },
  });

  if (!video) return apiError(404, "NOT_FOUND", "视频不存在");
  // 转码未完成的稿件不签发媒体凭证；作者在工作室能看到状态，但播放器无可播地址
  if (video.status !== "published") {
    return apiError(404, "NOT_FOUND", "视频还没有可播放的转码产物");
  }
  // private 只允许作者与管理员换取凭证；unlisted 凭直链可播放
  if (video.visibility === "private" && video.authorId !== user.id && user.role !== "ADMIN") {
    return apiError(404, "NOT_FOUND", "视频不存在");
  }

  try {
    const expires = mediaExpiresAt();
    const sources = await Promise.all(
      video.sources.map(async (source) => ({
        ...source,
        url: source.url.startsWith("/media/") ? await signMediaUrl(source.url, expires) : source.url,
      })),
    );
    const coverUrl =
      video.coverUrl && video.coverUrl.startsWith("/media/")
        ? await signMediaUrl(video.coverUrl, expires)
        : video.coverUrl;

    return NextResponse.json(
      {
        videoId: video.id,
        expiresAt: new Date(expires * 1000).toISOString(),
        sources,
        coverUrl,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return apiError(500, "MEDIA_SIGNING_KEY_MISSING", "媒体签名密钥未配置");
  }
}

export const GET = withRouteLog("/api/videos/[id]/token", handleGET);

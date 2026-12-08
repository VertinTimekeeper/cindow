import { prisma } from "@/lib/db";
import { UnauthorizedError, requireUser } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { ok } from "@/lib/http";
import {
  VIDEO_CARD_SELECT,
  decodeActionCursor,
  encodeActionCursor,
  pageLimit,
  toVideoCard,
  visibleVideoWhere,
} from "@/lib/personal";
import { withRouteLog } from "@/lib/route-log";

export const runtime = "nodejs";

/**
 * 我的收藏。排序按「收藏时间」倒序 —— 这是设计稿 3.7 明确的例外，
 * 个人库按用户动作时间排，不按视频发布时间。
 */
async function handleGET(req: Request) {
  let viewer;
  try {
    viewer = await requireUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    throw error;
  }

  const url = new URL(req.url);
  const limit = pageLimit(url.searchParams.get("limit"));
  const cursor = decodeActionCursor(url.searchParams.get("cursor"));

  const where = { userId: viewer.id, video: visibleVideoWhere(viewer) };

  const [total, rows] = await Promise.all([
    prisma.favorite.count({ where }),
    prisma.favorite.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { videoId: "desc" }],
      take: limit + 1,
      ...(cursor
        ? { cursor: { userId_videoId: { userId: viewer.id, videoId: cursor.id } }, skip: 1 }
        : {}),
      select: { createdAt: true, video: { select: VIDEO_CARD_SELECT } },
    }),
  ]);

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];

  return ok(
    {
      total,
      items: await Promise.all(
        page.map(async (row) => ({ ...(await toVideoCard(row.video)), favoritedAt: row.createdAt })),
      ),
      nextCursor: hasMore && last ? encodeActionCursor(last.createdAt, last.video.id) : null,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export const GET = withRouteLog("/api/library/favorites", handleGET);

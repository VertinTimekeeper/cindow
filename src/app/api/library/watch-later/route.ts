import { prisma } from "@/lib/db";
import { UnauthorizedError, requireUser } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { ok, readJson, str } from "@/lib/http";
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

/** 稍后再看列表：按加入时间倒序（设计稿 3.7 的个人库例外） */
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
    prisma.watchLater.count({ where }),
    prisma.watchLater.findMany({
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
        page.map(async (row) => ({ ...(await toVideoCard(row.video)), savedAt: row.createdAt })),
      ),
      nextCursor: hasMore && last ? encodeActionCursor(last.createdAt, last.video.id) : null,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

/** 加入稍后再看：body { videoId }，重复加入保持幂等 */
async function handlePOST(req: Request) {
  let viewer;
  try {
    viewer = await requireUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    throw error;
  }

  const body = await readJson(req);
  if (!body) return apiError(400, "INVALID_INPUT", "请求体需要是 JSON");

  const videoId = str(body.videoId, 40);
  if (!videoId) return apiError(400, "INVALID_INPUT", "缺少 videoId");

  const video = await prisma.video.findFirst({
    where: { id: videoId, ...visibleVideoWhere(viewer) },
    select: { id: true },
  });
  if (!video) return apiError(404, "NOT_FOUND", "视频不存在");

  await prisma.watchLater.createMany({
    data: [{ userId: viewer.id, videoId }],
    skipDuplicates: true,
  });

  return ok({ saved: true }, { headers: { "Cache-Control": "no-store" } });
}

/** 移除：?videoId= 移除单条；不传 videoId 视为参数错误（清空只用于历史） */
async function handleDELETE(req: Request) {
  let viewer;
  try {
    viewer = await requireUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    throw error;
  }

  const videoId = new URL(req.url).searchParams.get("videoId");
  if (!videoId) return apiError(400, "INVALID_INPUT", "缺少 videoId");

  await prisma.watchLater.deleteMany({ where: { userId: viewer.id, videoId } });

  return ok({ saved: false }, { headers: { "Cache-Control": "no-store" } });
}

export const GET = withRouteLog("/api/library/watch-later", handleGET);
export const POST = withRouteLog("/api/library/watch-later", handlePOST);
export const DELETE = withRouteLog("/api/library/watch-later", handleDELETE);

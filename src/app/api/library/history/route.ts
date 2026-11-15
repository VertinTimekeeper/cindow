import { prisma } from "@/lib/db";
import { UnauthorizedError, requireUser } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { ok } from "@/lib/http";
import {
  VISIBLE_VIDEO,
  VIDEO_CARD_SELECT,
  decodeActionCursor,
  encodeActionCursor,
  pageLimit,
  toVideoCard,
} from "@/lib/personal";

export const runtime = "nodejs";

/**
 * 观看历史。排序按进度写入时间（updatedAt）倒序 —— 个人库按用户动作时间的例外。
 * 台账口径：跨设备冲突取 updated_at 较新者，后写覆盖；这里不做最大值合并。
 */
export async function GET(req: Request) {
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
  const where = { userId: viewer.id, video: VISIBLE_VIDEO } as const;

  const [total, rows] = await Promise.all([
    prisma.watchHistory.count({ where }),
    prisma.watchHistory.findMany({
      where,
      orderBy: [{ updatedAt: "desc" }, { videoId: "desc" }],
      take: limit + 1,
      ...(cursor
        ? { cursor: { userId_videoId: { userId: viewer.id, videoId: cursor.id } }, skip: 1 }
        : {}),
      select: { progressSec: true, updatedAt: true, video: { select: VIDEO_CARD_SELECT } },
    }),
  ]);

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];

  return ok(
    {
      total,
      items: page.map((row) => ({
        ...toVideoCard(row.video),
        progressSec: row.progressSec,
        watchedAt: row.updatedAt,
      })),
      nextCursor: hasMore && last ? encodeActionCursor(last.updatedAt, last.video.id) : null,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

/**
 * 移除单条（?videoId=）或清空（?all=1）。
 * 清空必须显式带 all=1：避免前端漏参数时把整份历史误删。
 */
export async function DELETE(req: Request) {
  let viewer;
  try {
    viewer = await requireUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    throw error;
  }

  const params = new URL(req.url).searchParams;
  const videoId = params.get("videoId");
  const all = params.get("all") === "1";

  if (!videoId && !all) return apiError(400, "INVALID_INPUT", "需要 videoId，或 all=1 清空全部");

  if (all) {
    await prisma.watchHistory.deleteMany({ where: { userId: viewer.id } });
    return ok({ cleared: true }, { headers: { "Cache-Control": "no-store" } });
  }

  await prisma.watchHistory.deleteMany({ where: { userId: viewer.id, videoId: videoId! } });
  return ok({ cleared: false }, { headers: { "Cache-Control": "no-store" } });
}

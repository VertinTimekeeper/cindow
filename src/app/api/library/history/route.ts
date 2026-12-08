import { Prisma } from "@prisma/client";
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

/** 看到 95% 以上算看完；这个阈值只服务于「未看完」筛选，不写回进度 */
const FINISHED_RATIO = 0.95;

type HistoryRow = { videoId: string; progressSec: number; updatedAt: Date };

/**
 * 观看历史。排序按进度写入时间（updatedAt）倒序 —— 个人库按用户动作时间的例外。
 * 台账口径：跨设备冲突取 updated_at 较新者，后写覆盖；这里不做最大值合并。
 */
async function handleGET(req: Request) {
  let viewer;
  try {
    viewer = await requireUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    throw error;
  }

  // 关掉观看历史后表现为「历史为空」：旧记录保留在库里，只是不再对外展示，
  // 也不返回 nextCursor，避免前端以为还能继续翻页
  const prefs = await prisma.user.findUniqueOrThrow({
    where: { id: viewer.id },
    select: { historyEnabled: true },
  });
  if (!prefs.historyEnabled) {
    return ok({ total: 0, items: [], nextCursor: null }, { headers: { "Cache-Control": "no-store" } });
  }

  const url = new URL(req.url);
  const limit = pageLimit(url.searchParams.get("limit"));
  const cursor = decodeActionCursor(url.searchParams.get("cursor"));
  const unfinished = url.searchParams.get("filter") === "unfinished";

  if (unfinished) {
    const page = await listUnfinished(viewer, limit, cursor);
    return ok(page, { headers: { "Cache-Control": "no-store" } });
  }

  const where = { userId: viewer.id, video: visibleVideoWhere(viewer) };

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
      items: await Promise.all(
        page.map(async (row) => ({
          ...(await toVideoCard(row.video)),
          progressSec: row.progressSec,
          watchedAt: row.updatedAt,
        })),
      ),
      nextCursor: hasMore && last ? encodeActionCursor(last.updatedAt, last.video.id) : null,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

/**
 * 「未看完」= 进度 < 视频时长的 95%。这个条件要跨 WatchHistory.progressSec 与 Video.durationSec
 * 比较，Prisma 的 where 表达不了，只能走原生 SQL。
 *
 * 与游标共存的方式：游标仍解析成 (t, id)，在 SQL 里展开成
 *   updatedAt < t OR (updatedAt = t AND videoId < id)
 * 与 orderBy(updatedAt desc, videoId desc) 完全对应，不依赖 OFFSET，所以翻页不会漏行。
 * LIMIT 也走参数占位（$n），不是字符串拼接。
 */
async function listUnfinished(
  viewer: { id: string; role: string },
  limit: number,
  cursor: { t: Date; id: string } | null,
) {
  const cursorSql = cursor
    ? Prisma.sql`AND (h."updatedAt" < ${cursor.t} OR (h."updatedAt" = ${cursor.t} AND h."videoId" < ${cursor.id}))`
    : Prisma.empty;

  const baseWhere = Prisma.sql`
    FROM "WatchHistory" h
    JOIN "Video" v ON v.id = h."videoId"
    JOIN "User" u ON u.id = v."authorId"
    WHERE h."userId" = ${viewer.id}
      AND v.status = 'published'
      AND v.is_hidden = false
      AND v.is_deleted = false
      AND u.is_deleted = false
      AND (v.visibility <> 'private' OR v."authorId" = ${viewer.id} OR ${viewer.role} = 'ADMIN')
      AND v."durationSec" > 0
      AND h."progressSec" < v."durationSec" * ${FINISHED_RATIO}
  `;

  const [countRows, rows] = await Promise.all([
    prisma.$queryRaw<{ count: number }[]>(Prisma.sql`SELECT count(*)::int AS count ${baseWhere}`),
    prisma.$queryRaw<HistoryRow[]>(Prisma.sql`
      SELECT h."videoId", h."progressSec", h."updatedAt"
      ${baseWhere}
      ${cursorSql}
      ORDER BY h."updatedAt" DESC, h."videoId" DESC
      LIMIT ${limit + 1}
    `),
  ]);

  const hasMore = rows.length > limit;
  const slice = hasMore ? rows.slice(0, limit) : rows;
  const last = slice[slice.length - 1];

  // 卡片信息仍用 Prisma 取，保证与其它列表的字段形状一致
  const videos = slice.length
    ? await prisma.video.findMany({
        where: { id: { in: slice.map((row) => row.videoId) }, ...visibleVideoWhere(viewer) },
        select: VIDEO_CARD_SELECT,
      })
    : [];
  const byId = new Map(videos.map((video) => [video.id, video]));

  return {
    total: countRows[0]?.count ?? 0,
    items: await Promise.all(
      slice.flatMap((row) => {
        const video = byId.get(row.videoId);
        return video
          ? [toVideoCard(video).then((card) => ({ ...card, progressSec: row.progressSec, watchedAt: row.updatedAt }))]
          : [];
      }),
    ),
    nextCursor: hasMore && last ? encodeActionCursor(last.updatedAt, last.videoId) : null,
  };
}

/**
 * 移除单条（?videoId=）或清空（?all=1）。
 * 清空必须显式带 all=1：避免前端漏参数时把整份历史误删。
 */
async function handleDELETE(req: Request) {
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

export const GET = withRouteLog("/api/library/history", handleGET);
export const DELETE = withRouteLog("/api/library/history", handleDELETE);

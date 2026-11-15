import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { ok, readJson } from "@/lib/http";
import { withRouteLog } from "@/lib/route-log";
import {
  DANMAKU_MAX_LENGTH,
  DANMAKU_MAX_PER_MINUTE,
  DANMAKU_MAX_WINDOW_SEC,
  DANMAKU_MIN_INTERVAL_MS,
  DANMAKU_SEGMENT_SEC,
  DANMAKU_SEGMENT_TAKE,
  danmakuTextLength,
  normalizeDanmakuColor,
  normalizeDanmakuMode,
} from "@/lib/danmaku";

/**
 * 弹幕接口。
 *
 * - GET 按时间窗分段拉取，单次最多 60 秒 / 500 条；不带 from/to 时返回开头一段，
 *   绝不一次拉全片（播放器按 30 秒一段滚动预取）。
 * - POST 发送：登录才可发，校验长度、时间点、色板与模式，并按人做频率限制。
 *   频率限制不建计数表，直接数 Danmaku 行：多进程部署下也不会各算各的。
 * - 删除自己的弹幕在 /api/danmaku/[id]。
 *
 * 游客（未登录）既不能看也不能发：与播放页本身要求登录保持一致，
 * 取舍记录在 docs/open-questions-danmaku.md。
 */

const SELECT_ITEM = {
  id: true,
  content: true,
  timeSec: true,
  color: true,
  mode: true,
  fontSize: true,
  userId: true,
} as const;

/** 弹幕只允许挂在已发布且未被隐藏/软删的视频上 */
async function findPlayableVideo(videoId: string) {
  return prisma.video.findFirst({
    where: { id: videoId, status: "published", isHidden: false, isDeleted: false },
    select: { id: true, durationSec: true, authorId: true, visibility: true },
  });
}

/** 与 /watch/[id] 同口径：private 仅作者与管理员可见，其他人按「不存在」处理 */
function isVisibleTo(
  video: { visibility: string; authorId: string },
  user: { id: string; role: string },
) {
  return video.visibility !== "private" || video.authorId === user.id || user.role === "ADMIN";
}

function readWindow(searchParams: URLSearchParams) {
  const fromRaw = Number(searchParams.get("from"));
  const toRaw = Number(searchParams.get("to"));
  const from = Number.isFinite(fromRaw) && fromRaw >= 0 ? fromRaw : 0;
  const requestedTo =
    Number.isFinite(toRaw) && toRaw > from ? toRaw : from + DANMAKU_SEGMENT_SEC;
  // 单次窗口上限 60 秒：请求方要更长就自己分段，服务端不做全片聚合
  const to = Math.min(requestedTo, from + DANMAKU_MAX_WINDOW_SEC);
  return { from, to };
}

async function handleGET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return apiError(401, "UNAUTHORIZED", "请先登录");

  const { searchParams } = new URL(req.url);
  const videoId = searchParams.get("videoId");
  if (!videoId) return apiError(400, "INVALID_INPUT", "缺少 videoId");

  const video = await findPlayableVideo(videoId);
  if (!video) return apiError(404, "NOT_FOUND", "视频不存在");
  if (!isVisibleTo(video, user)) return apiError(404, "NOT_FOUND", "视频不存在");

  const { from, to } = readWindow(searchParams);

  const items = await prisma.danmaku.findMany({
    where: { videoId, timeSec: { gte: from, lte: to } },
    orderBy: [{ timeSec: "asc" }, { id: "asc" }],
    take: DANMAKU_SEGMENT_TAKE,
    select: SELECT_ITEM,
  });

  return ok(
    { items, from, to, hasMore: items.length === DANMAKU_SEGMENT_TAKE },
    { headers: { "Cache-Control": "no-store" } },
  );
}

async function handlePOST(req: Request) {
  const user = await getCurrentUser();
  if (!user) return apiError(401, "UNAUTHORIZED", "登录后才能发送弹幕");

  const body = await readJson(req);
  if (!body) return apiError(400, "INVALID_INPUT", "请求体需要是 JSON");

  const videoId = typeof body.videoId === "string" ? body.videoId.trim().slice(0, 40) : "";
  const content = typeof body.content === "string" ? body.content.trim() : "";
  const timeSec = Number(body.timeSec);

  if (!videoId) return apiError(400, "INVALID_INPUT", "缺少 videoId");
  if (!content) return apiError(400, "INVALID_INPUT", "弹幕内容不能为空");
  if (danmakuTextLength(content) > DANMAKU_MAX_LENGTH) {
    return apiError(400, "INVALID_INPUT", `弹幕最多 ${DANMAKU_MAX_LENGTH} 个字`);
  }
  if (!Number.isFinite(timeSec) || timeSec < 0 || timeSec > 86_400) {
    return apiError(400, "INVALID_INPUT", "弹幕时间点不合法");
  }

  // 色板外的颜色回落默认白，不整条拒绝；模式同理回落 scroll
  const color = normalizeDanmakuColor(body.color) ?? "#ffffff";
  const mode = normalizeDanmakuMode(body.mode);

  const video = await findPlayableVideo(videoId);
  if (!video) return apiError(404, "NOT_FOUND", "视频不存在");
  if (!isVisibleTo(video, user)) return apiError(404, "NOT_FOUND", "视频不存在");
  if (video.durationSec > 0 && timeSec > video.durationSec + 0.5) {
    return apiError(400, "INVALID_INPUT", "弹幕时间点超出视频时长");
  }

  // 频率限制：先数最近 2 秒，再数最近 1 分钟。两条查询都走 (userId, createdAt) 索引。
  const now = Date.now();
  const [burstCount, minuteCount] = await Promise.all([
    prisma.danmaku.count({
      where: { userId: user.id, createdAt: { gte: new Date(now - DANMAKU_MIN_INTERVAL_MS) } },
    }),
    prisma.danmaku.count({
      where: { userId: user.id, createdAt: { gte: new Date(now - 60_000) } },
    }),
  ]);

  if (burstCount > 0) {
    return apiError(429, "RATE_LIMITED", "发送太快了，请 2 秒后再试", { "Retry-After": "2" });
  }
  if (minuteCount >= DANMAKU_MAX_PER_MINUTE) {
    return apiError(429, "RATE_LIMITED", "本分钟弹幕已达上限，请稍后再试", {
      "Retry-After": "30",
    });
  }

  // 弹幕写入与计数自增放在同一笔批量事务里
  const [created] = await prisma.$transaction([
    prisma.danmaku.create({
      data: { videoId, userId: user.id, content, timeSec, color, mode },
      select: SELECT_ITEM,
    }),
    prisma.video.update({ where: { id: videoId }, data: { danmakuCount: { increment: 1 } } }),
  ]);

  return ok({ item: created }, { status: 201, headers: { "Cache-Control": "no-store" } });
}

export const GET = withRouteLog("/api/danmaku", handleGET);
export const POST = withRouteLog("/api/danmaku", handlePOST);

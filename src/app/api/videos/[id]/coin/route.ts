import { prisma } from "@/lib/db";
import { UnauthorizedError, requireUser } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { ok, readJson } from "@/lib/http";
import {
  COIN_PER_VIDEO_LIMIT,
  CoinLimitError,
  InsufficientCoinsError,
  addCoins,
  getEngagementState,
} from "@/lib/engagement";
import { VISIBLE_VIDEO } from "@/lib/personal";
import { withRouteLog } from "@/lib/route-log";

export const runtime = "nodejs";

async function resolveVideo(videoId: string) {
  return prisma.video.findFirst({
    where: { id: videoId, ...VISIBLE_VIDEO },
    select: { id: true, authorId: true, visibility: true },
  });
}

/** 与 /watch/[id] 同口径：private 仅作者与管理员可见，其他人按「不存在」处理 */
function isVisibleTo(
  video: { visibility: string; authorId: string },
  viewer: { id: string; role: string },
) {
  return video.visibility !== "private" || video.authorId === viewer.id || viewer.role === "ADMIN";
}

/**
 * 投币。请求体 { amount?: 1 | 2 }，默认 1；同一用户对同一视频累计最多 2 枚。
 * 409 COIN_LIMIT 表示已投满，400 INSUFFICIENT_COINS 表示余额不够，前端据此分别提示。
 */
async function handlePOST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  let viewer;
  try {
    viewer = await requireUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    throw error;
  }

  const { id } = await ctx.params;
  const video = await resolveVideo(id);
  if (!video) return apiError(404, "NOT_FOUND", "视频不存在");
  if (!isVisibleTo(video, viewer)) return apiError(404, "NOT_FOUND", "视频不存在");

  const body = await readJson(req);
  const raw = body?.amount ?? 1;
  const amount = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isInteger(amount) || amount < 1 || amount > COIN_PER_VIDEO_LIMIT) {
    return apiError(400, "INVALID_INPUT", `amount 只能是 1 或 ${COIN_PER_VIDEO_LIMIT}`);
  }

  try {
    const result = await addCoins({ userId: viewer.id, videoId: id, amount });
    return ok(
      {
        videoId: id,
        added: result.added,
        amount: result.amount,
        remaining: COIN_PER_VIDEO_LIMIT - result.amount,
        coinCount: result.coinCount,
        coinBalance: result.coinBalance,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    if (error instanceof CoinLimitError) {
      return apiError(409, "COIN_LIMIT", `每条视频最多投 ${COIN_PER_VIDEO_LIMIT} 枚硬币`);
    }
    if (error instanceof InsufficientCoinsError) {
      return apiError(400, "INSUFFICIENT_COINS", "硬币余额不足");
    }
    throw error;
  }
}

async function handleGET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  let viewer;
  try {
    viewer = await requireUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    throw error;
  }

  const { id } = await ctx.params;
  const video = await resolveVideo(id);
  if (!video) return apiError(404, "NOT_FOUND", "视频不存在");
  if (!isVisibleTo(video, viewer)) return apiError(404, "NOT_FOUND", "视频不存在");

  const state = await getEngagementState(viewer.id, id);
  return ok(
    {
      videoId: id,
      amount: state.coinAmount,
      remaining: COIN_PER_VIDEO_LIMIT - state.coinAmount,
      coinCount: state.coinCount,
      coinBalance: state.coinBalance,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export const POST = withRouteLog("/api/videos/[id]/coin", handlePOST);
export const GET = withRouteLog("/api/videos/[id]/coin", handleGET);

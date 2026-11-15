import { prisma } from "@/lib/db";
import { UnauthorizedError, requireUser } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { ok, readJson } from "@/lib/http";
import { VISIBLE_VIDEO } from "@/lib/personal";

export const runtime = "nodejs";

/**
 * 写入播放进度。台账口径：跨设备冲突取 updated_at 较新者，后写覆盖旧值，
 * 因此这里直接 upsert，不比较大小；video.currentTime 由前端带上来。
 */
export async function PUT(req: Request, ctx: { params: Promise<{ id: string }> }) {
  let viewer;
  try {
    viewer = await requireUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    throw error;
  }

  const { id } = await ctx.params;
  const body = await readJson(req);
  if (!body) return apiError(400, "INVALID_INPUT", "请求体需要是 JSON");

  const raw = typeof body.progressSec === "number" ? body.progressSec : Number(body.progressSec);
  if (!Number.isFinite(raw) || raw < 0) return apiError(400, "INVALID_INPUT", "progressSec 需要是非负数");

  const video = await prisma.video.findFirst({
    where: { id, ...VISIBLE_VIDEO },
    select: { id: true, durationSec: true },
  });
  if (!video) return apiError(404, "NOT_FOUND", "视频不存在");

  // 关掉观看历史后不再写入新记录；已有记录保留（不主动清空），重新打开后从旧进度继续
  const prefs = await prisma.user.findUniqueOrThrow({
    where: { id: viewer.id },
    select: { historyEnabled: true },
  });
  if (!prefs.historyEnabled) {
    return ok({ videoId: id, recorded: false }, { headers: { "Cache-Control": "no-store" } });
  }

  // 进度不超过视频时长；durationSec 为 0（未探测到）时不设上限
  const progressSec = video.durationSec > 0 ? Math.min(Math.floor(raw), video.durationSec) : Math.floor(raw);

  const row = await prisma.watchHistory.upsert({
    where: { userId_videoId: { userId: viewer.id, videoId: id } },
    create: { userId: viewer.id, videoId: id, progressSec },
    update: { progressSec },
    select: { progressSec: true, updatedAt: true },
  });

  return ok(
    { videoId: id, progressSec: row.progressSec, updatedAt: row.updatedAt, recorded: true },
    { headers: { "Cache-Control": "no-store" } },
  );
}

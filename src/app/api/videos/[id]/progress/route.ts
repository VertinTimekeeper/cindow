import { prisma } from "@/lib/db";
import { UnauthorizedError, requireUser } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { ok, readJson } from "@/lib/http";
import { visibleVideoWhere } from "@/lib/personal";
import { readWatchProgress, writeWatchProgress } from "@/lib/watch";
import { withRouteLog } from "@/lib/route-log";

export const runtime = "nodejs";

/** 看到 95% 以上视为看完；只用于读侧的 finished 标记，不写回进度 */
const FINISHED_RATIO = 0.95;

async function resolveVideo(videoId: string, viewer: { id: string; role: string }) {
  return prisma.video.findFirst({
    where: { id: videoId, ...visibleVideoWhere(viewer) },
    select: { id: true, durationSec: true },
  });
}

/**
 * 读侧：换设备进详情页时用这个接口拿续播点。
 * historyEnabled=false 时返回空进度（旧记录保留在库里，只是不再用于续播）。
 */
async function handleGET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  let viewer;
  try {
    viewer = await requireUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    throw error;
  }

  const { id } = await ctx.params;
  const video = await resolveVideo(id, viewer);
  if (!video) return apiError(404, "NOT_FOUND", "视频不存在");

  const prefs = await prisma.user.findUniqueOrThrow({
    where: { id: viewer.id },
    select: { historyEnabled: true },
  });

  if (!prefs.historyEnabled) {
    return ok(
      { videoId: id, progressSec: 0, updatedAt: null, finished: false, historyEnabled: false },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const row = await readWatchProgress(viewer.id, id);
  const progressSec = row?.progressSec ?? 0;
  const finished = video.durationSec > 0 && progressSec >= video.durationSec * FINISHED_RATIO;

  return ok(
    {
      videoId: id,
      progressSec,
      updatedAt: row?.updatedAt ?? null,
      finished,
      historyEnabled: true,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

/**
 * 写入播放进度。
 *
 * 冲突规则：以进度产生时间较新的一方为准（台账 docs/decisions.md 第 51 行），
 * 不取「最大进度」。客户端可带 clientUpdatedAt（播放器侧时间，ISO 字符串）；
 * 比库里 updatedAt 更旧或同一毫秒的写入会被忽略，返回 applied=false 与库里的真实进度。
 * 取舍与边界见 src/lib/watch.ts 顶部注释。
 */
async function handlePUT(req: Request, ctx: { params: Promise<{ id: string }> }) {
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

  const video = await resolveVideo(id, viewer);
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

  let clientUpdatedAt: Date | null = null;
  if (typeof body.clientUpdatedAt === "string") {
    const parsed = new Date(body.clientUpdatedAt);
    if (!Number.isNaN(parsed.getTime())) clientUpdatedAt = parsed;
  }

  const row = await writeWatchProgress({
    userId: viewer.id,
    videoId: id,
    progressSec,
    clientUpdatedAt,
  });

  return ok(
    {
      videoId: id,
      progressSec: row.progressSec,
      updatedAt: row.updatedAt,
      applied: row.applied,
      recorded: true,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export const GET = withRouteLog("/api/videos/[id]/progress", handleGET);
export const PUT = withRouteLog("/api/videos/[id]/progress", handlePUT);

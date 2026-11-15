import { prisma } from "@/lib/db";
import { UnauthorizedError, requireUser } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { ok } from "@/lib/http";
import { withRouteLog } from "@/lib/route-log";
import { enqueueTranscode } from "@/server/media/transcodeQueue";

/**
 * 转码进度查询，供前端轮询。
 * 只返回状态机字段，不暴露服务器路径；只有作者本人与 ADMIN 可读。
 */
async function handleGET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  let user;
  try {
    user = await requireUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    throw error;
  }

  const { id } = await ctx.params;
  const video = await prisma.video.findFirst({
    where: { id, isDeleted: false },
    select: { id: true, authorId: true, status: true },
  });
  if (!video) return apiError(404, "NOT_FOUND", "视频不存在");

  if (video.authorId !== user.id && user.role !== "ADMIN") {
    return apiError(403, "FORBIDDEN", "只能查看自己的转码任务");
  }

  const job = await prisma.transcodeJob.findUnique({
    where: { videoId: video.id },
    select: {
      status: true,
      progress: true,
      attempts: true,
      lastError: true,
      nextAttemptAt: true,
      startedAt: true,
      finishedAt: true,
      updatedAt: true,
    },
  });
  if (!job) return apiError(404, "JOB_NOT_FOUND", "该视频没有转码任务");

  return ok({
    job: {
      status: job.status,
      progress: job.progress,
      attempts: job.attempts,
      error: job.lastError,
      nextAttemptAt: job.nextAttemptAt,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
      updatedAt: job.updatedAt,
    },
    // 视频状态与任务状态一起给，前端不用再打一次接口
    video: { id: video.id, status: video.status },
  });
}

export const GET = withRouteLog("/api/videos/[id]/transcode", handleGET);

/**
 * 转码失败（Video.status = failed）后的手动重试：队列任务重置回 pending，稿件回到 processing。
 * 具体重试上限仍由 worker 的自动重试控制；前端不自造重试次数。
 * 已发布、审核未通过（rejected）或仍在队列中的任务不允许重复入队。
 */
async function handlePOST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  let user;
  try {
    user = await requireUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    throw error;
  }

  const { id } = await ctx.params;
  const video = await prisma.video.findFirst({
    where: { id, isDeleted: false },
    select: { id: true, authorId: true, status: true },
  });
  if (!video) return apiError(404, "NOT_FOUND", "视频不存在");

  if (video.authorId !== user.id && user.role !== "ADMIN") {
    return apiError(403, "FORBIDDEN", "只能重试自己的转码任务");
  }
  if (video.status === "published") {
    return apiError(409, "ALREADY_PUBLISHED", "视频已发布，无需重新转码");
  }
  // rejected 是审核结论，不是转码故障：重转成功会直接发布，等于绕过审核，这里不允许
  if (video.status === "rejected") {
    return apiError(
      409,
      "VIDEO_REJECTED",
      "该稿件未通过审核，重新转码不会改变审核结论；如有异议请联系管理员",
    );
  }

  const existing = await prisma.transcodeJob.findUnique({
    where: { videoId: video.id },
    select: { status: true },
  });
  // pending / processing 说明任务还在队列里，重复入队只会把进度清零
  if (existing && (existing.status === "pending" || existing.status === "processing")) {
    return apiError(409, "JOB_RUNNING", "转码任务仍在队列中，请等待结果");
  }

  const job = await enqueueTranscode(video.id);
  await prisma.video.updateMany({
    where: { id: video.id, status: "failed" },
    data: { status: "processing" },
  });

  return ok({ video: { id: video.id, status: "processing" }, job: { status: job.status } });
}

export const POST = withRouteLog("/api/videos/[id]/transcode", handlePOST);

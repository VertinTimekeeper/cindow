import { prisma } from "@/lib/db";
import { UnauthorizedError, requireUser } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { ok } from "@/lib/http";
import { notifySafely } from "@/lib/notifications";
import { withRouteLog } from "@/lib/route-log";

export const runtime = "nodejs";

/** 关注 / 取关都只动自己的 Follow 行；目标必须存在且未注销 */
async function resolveTarget(
  username: string,
  followerId: string,
): Promise<{ error: Response } | { target: { id: string } }> {
  const target = await prisma.user.findFirst({
    where: { username, isDeleted: false },
    select: { id: true },
  });
  if (!target) return { error: apiError(404, "NOT_FOUND", "用户不存在") };
  if (target.id === followerId) return { error: apiError(400, "SELF_FOLLOW", "不能关注自己") };
  return { target };
}

async function handlePOST(_req: Request, ctx: { params: Promise<{ username: string }> }) {
  let viewer;
  try {
    viewer = await requireUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    throw error;
  }

  const { username } = await ctx.params;
  const resolved = await resolveTarget(username, viewer.id);
  if ("error" in resolved) return resolved.error;

  // 重复关注不报错也不重复计数：createMany + skipDuplicates 天然幂等
  const created = await prisma.follow.createMany({
    data: [{ followerId: viewer.id, followingId: resolved.target.id }],
    skipDuplicates: true,
  });

  // 只有真正新增关注关系时才发通知；重复关注 count=0，不会重复刷
  if (created.count > 0) {
    await notifySafely({
      recipientId: resolved.target.id,
      actorId: viewer.id,
      type: "FOLLOW",
    });
  }

  const followerCount = await prisma.follow.count({
    where: { followingId: resolved.target.id, follower: { isDeleted: false } },
  });

  return ok({ following: true, followerCount }, { headers: { "Cache-Control": "no-store" } });
}

async function handleDELETE(_req: Request, ctx: { params: Promise<{ username: string }> }) {
  let viewer;
  try {
    viewer = await requireUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    throw error;
  }

  const { username } = await ctx.params;
  const target = await prisma.user.findFirst({
    where: { username, isDeleted: false },
    select: { id: true },
  });
  if (!target) return apiError(404, "NOT_FOUND", "用户不存在");

  await prisma.follow.deleteMany({ where: { followerId: viewer.id, followingId: target.id } });

  const followerCount = await prisma.follow.count({
    where: { followingId: target.id, follower: { isDeleted: false } },
  });

  return ok({ following: false, followerCount }, { headers: { "Cache-Control": "no-store" } });
}

export const POST = withRouteLog("/api/users/[username]/follow", handlePOST);
export const DELETE = withRouteLog("/api/users/[username]/follow", handleDELETE);

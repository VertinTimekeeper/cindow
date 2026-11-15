import { prisma } from "@/lib/db";
import { UnauthorizedError, requireUser } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { ok } from "@/lib/http";
import { signedAvatarUrl } from "@/lib/personal";
import { withRouteLog } from "@/lib/route-log";

export const runtime = "nodejs";

const PUBLIC_USER_SELECT = {
  id: true,
  username: true,
  displayName: true,
  avatarUrl: true,
  bio: true,
  createdAt: true,
} as const;

/** 个人主页读取：身份区 + 数据条（作品 / 粉丝 / 关注）+ 是否已关注 */
async function handleGET(_req: Request, ctx: { params: Promise<{ username: string }> }) {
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
    select: PUBLIC_USER_SELECT,
  });
  if (!target) return apiError(404, "NOT_FOUND", "用户不存在");

  const [videoCount, followerCount, followingCount, follow] = await Promise.all([
    // 作品只统计公开、已发布、未下架、未软删的
    prisma.video.count({
      where: {
        authorId: target.id,
        status: "published",
        visibility: "public",
        isHidden: false,
        isDeleted: false,
      },
    }),
    prisma.follow.count({ where: { followingId: target.id, follower: { isDeleted: false } } }),
    prisma.follow.count({ where: { followerId: target.id, following: { isDeleted: false } } }),
    viewer.id === target.id
      ? Promise.resolve(null)
      : prisma.follow.findUnique({
          where: { followerId_followingId: { followerId: viewer.id, followingId: target.id } },
          select: { createdAt: true },
        }),
  ]);

  return ok(
    {
      user: {
        username: target.username,
        displayName: target.displayName,
        avatarUrl: signedAvatarUrl(target.avatarUrl),
        bio: target.bio,
        createdAt: target.createdAt,
        isSelf: viewer.id === target.id,
        isFollowing: Boolean(follow),
        counts: { videos: videoCount, followers: followerCount, following: followingCount },
      },
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export const GET = withRouteLog("/api/users/[username]", handleGET);

import { prisma } from "./db";

/**
 * 视频软删除（tombstone）。
 *
 * 台账口径：作者主动删片与管理员下架是两条链路，权限与审计字段都分开：
 * - 作者入口 DELETE /api/videos/[id]：只能删自己的稿件，deletedByRole = SELF，不要求原因。
 * - 管理员入口 DELETE /api/admin/videos/[id]：仅 ADMIN，deletedByRole = ADMIN，必须带原因。
 * 两种入口都只把行标记为 tombstone（isDeleted/deletedAt/deletedBy/deleteReason），
 * 不做物理删除：30 天硬删由 scripts/purge-deleted.ts（purgeDeleted）负责，原片过期清理由
 * scripts/cleanup-originals.ts 负责。
 */

export type DeleteVideoOutcome =
  | { status: "deleted"; videoId: string; authorUsername: string }
  | { status: "not_found" }
  | { status: "forbidden" }
  | { status: "already_deleted"; videoId: string; authorUsername: string };

export async function softDeleteVideo(opts: {
  videoId: string;
  actorId: string;
  actorRole: string;
  via: "self" | "admin";
  reason?: string;
}): Promise<DeleteVideoOutcome> {
  if (opts.via === "admin" && opts.actorRole !== "ADMIN") return { status: "forbidden" };

  const video = await prisma.video.findUnique({
    where: { id: opts.videoId },
    select: {
      id: true,
      authorId: true,
      isDeleted: true,
      author: { select: { username: true } },
    },
  });
  if (!video) return { status: "not_found" };
  if (opts.via === "self" && video.authorId !== opts.actorId) return { status: "forbidden" };

  const authorUsername = video.author.username;
  if (video.isDeleted) return { status: "already_deleted", videoId: video.id, authorUsername };

  // 条件更新：并发重复删除时只有第一笔生效，不会把 deletedAt 反复刷新
  const updated = await prisma.video.updateMany({
    where: { id: video.id, isDeleted: false },
    data: {
      isDeleted: true,
      deletedAt: new Date(),
      deletedBy: opts.actorId,
      deletedByRole: opts.via === "admin" ? "ADMIN" : "SELF",
      deleteReason: opts.via === "admin" ? (opts.reason ?? null) : null,
    },
  });
  if (updated.count === 0) {
    return { status: "already_deleted", videoId: video.id, authorUsername };
  }

  return { status: "deleted", videoId: video.id, authorUsername };
}

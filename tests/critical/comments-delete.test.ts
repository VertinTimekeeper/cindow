import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { seedUser, seedVideo, startTempDatabase, type TempDb } from "./helpers/temp-db";

/**
 * 评论删除的接口契约：hard / tombstone / already 三种 mode、有子回复必须保留占位、非作者 403。
 *
 * 防的回归：
 * - 无子回复仍走软删（或反过来对有回复硬删）→ 子回复变孤儿 / 列表出现「已删除」占位却没内容；
 * - 有子回复时把整行删掉 → 回复挂在 null 父节点上，列表直接丢回复；
 * - 重复删除再减一次 commentCount → 视频评论数比真实条数少；
 * - 非作者也能删 → 越权（self 入口只认作者本人，管理员走独立入口）。
 *
 * 跑在真实 PostgreSQL 临时库上；两个删除入口的鉴权用 mock 注入。
 */

const auth = vi.hoisted(() => {
  class UnauthorizedError extends Error {}
  class ForbiddenError extends Error {}
  return {
    current: null as null | { id: string; username: string; displayName: string; avatarUrl: null; role: string },
    UnauthorizedError,
    ForbiddenError,
  };
});

vi.mock("@/lib/auth", () => ({
  UnauthorizedError: auth.UnauthorizedError,
  ForbiddenError: auth.ForbiddenError,
  getCurrentUser: async () => auth.current,
  requireUser: async () => {
    if (!auth.current) throw new auth.UnauthorizedError("unauthorized");
    return auth.current;
  },
  requireAdmin: async () => {
    if (!auth.current) throw new auth.UnauthorizedError("unauthorized");
    if (auth.current.role !== "ADMIN") throw new auth.ForbiddenError("forbidden");
    return auth.current;
  },
}));

// 管理员入口会写审计 JSONL，测试不落盘
vi.mock("@/lib/audit", () => ({ writeAudit: async () => {} }));

const started = await startTempDatabase("cindow_comment_delete");
if (!started.ok) console.warn(`[comments] 跳过数据库用例：${started.reason}`);

const db: TempDb | null = started.ok ? started.db : null;
const prisma = db?.prisma;

const selfRoute = db ? await import("@/app/api/comments/[id]/route") : null;
const adminRoute = db ? await import("@/app/api/admin/comments/[id]/route") : null;
const listRoute = db ? await import("@/app/api/comments/route") : null;

afterAll(async () => {
  await db?.drop();
});

function deleteCtx(id: string) {
  return { params: Promise.resolve({ id }) };
}

function setViewer(user: { id: string; username: string; displayName: string; role?: string }) {
  auth.current = {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    avatarUrl: null,
    role: user.role ?? "USER",
  };
}

async function json<T = Record<string, unknown>>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

beforeEach(() => {
  auth.current = null;
});

describe.skipIf(!db)("评论删除契约", () => {
  it("无子回复走 hard：行被硬删，commentCount 减 1", async () => {
    const author = await seedUser(prisma!);
    const video = await seedVideo(prisma!, author.id, { commentCount: 1 });
    const comment = await prisma!.comment.create({
      data: { videoId: video.id, userId: author.id, content: "要删的评论" },
    });
    setViewer(author);

    const res = await selfRoute!.DELETE(
      new Request(`http://localhost/api/comments/${comment.id}`, { method: "DELETE" }),
      deleteCtx(comment.id),
    );
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ commentId: comment.id, deleted: true, mode: "hard", videoId: video.id });

    // 回归：无回复却写 tombstone，这里仍能查到行
    const stored = await prisma!.comment.findUnique({ where: { id: comment.id } });
    expect(stored).toBeNull();
    const storedVideo = await prisma!.video.findUniqueOrThrow({
      where: { id: video.id },
      select: { commentCount: true },
    });
    expect(storedVideo.commentCount).toBe(0);
  });

  it("有子回复走 tombstone：根评论保留占位，子回复不丢，列表可渲染「已删除」", async () => {
    const author = await seedUser(prisma!);
    const replier = await seedUser(prisma!);
    const video = await seedVideo(prisma!, author.id, { commentCount: 2 });
    const root = await prisma!.comment.create({
      data: { videoId: video.id, userId: author.id, content: "根评论" },
    });
    const reply = await prisma!.comment.create({
      data: { videoId: video.id, userId: replier.id, parentId: root.id, content: "子回复" },
    });
    setViewer(author);

    const res = await selfRoute!.DELETE(
      new Request(`http://localhost/api/comments/${root.id}`, { method: "DELETE" }),
      deleteCtx(root.id),
    );
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ mode: "tombstone", deleted: true });

    const storedRoot = await prisma!.comment.findUniqueOrThrow({ where: { id: root.id } });
    // 回归：这里若为 null，说明有子回复也硬删了，子回复变孤儿
    expect(storedRoot.deletedAt).not.toBeNull();
    expect(storedRoot.content).toBe("该评论已删除");
    expect(storedRoot.deletedBy).toBe(author.id);
    expect(storedRoot.deletedByRole).toBe("SELF");

    const storedReply = await prisma!.comment.findUniqueOrThrow({ where: { id: reply.id } });
    expect(storedReply.deletedAt).toBeNull();
    expect(storedReply.content).toBe("子回复");

    const storedVideo = await prisma!.video.findUniqueOrThrow({
      where: { id: video.id },
      select: { commentCount: true },
    });
    expect(storedVideo.commentCount).toBe(1);

    setViewer(replier);
    const list = await listRoute!.GET(new Request(`http://localhost/api/comments?videoId=${video.id}`));
    expect(list.status).toBe(200);
    const body = await json<{ items: Array<Record<string, unknown>> }>(list);
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({
      id: root.id,
      content: "该评论已删除",
      isDeleted: true,
      deletedByRole: "SELF",
      user: { displayName: "已删除" },
    });
    expect(body.items[0].replies).toHaveLength(1);
    expect((body.items[0].replies as Array<Record<string, unknown>>)[0]).toMatchObject({
      id: reply.id,
      content: "子回复",
      isDeleted: false,
    });
  });

  it("重复删除返回 already：不再减 commentCount，占位时间也不被刷新", async () => {
    const author = await seedUser(prisma!);
    const replier = await seedUser(prisma!);
    const video = await seedVideo(prisma!, author.id, { commentCount: 2 });
    const root = await prisma!.comment.create({
      data: { videoId: video.id, userId: author.id, content: "根评论" },
    });
    await prisma!.comment.create({
      data: { videoId: video.id, userId: replier.id, parentId: root.id, content: "子回复" },
    });
    setViewer(author);

    const first = await selfRoute!.DELETE(
      new Request(`http://localhost/api/comments/${root.id}`, { method: "DELETE" }),
      deleteCtx(root.id),
    );
    expect(await json(first)).toMatchObject({ mode: "tombstone" });
    const afterFirst = await prisma!.comment.findUniqueOrThrow({ where: { id: root.id } });

    const second = await selfRoute!.DELETE(
      new Request(`http://localhost/api/comments/${root.id}`, { method: "DELETE" }),
      deleteCtx(root.id),
    );
    expect(second.status).toBe(200);
    expect(await json(second)).toMatchObject({ deleted: true, mode: "already" });

    const afterSecond = await prisma!.comment.findUniqueOrThrow({ where: { id: root.id } });
    // 回归：重复删除再次 decrement，commentCount 会变成 0
    expect(afterSecond.deletedAt?.getTime()).toBe(afterFirst.deletedAt?.getTime());
    const storedVideo = await prisma!.video.findUniqueOrThrow({
      where: { id: video.id },
      select: { commentCount: true },
    });
    expect(storedVideo.commentCount).toBe(1);
  });

  it("非作者删除他人评论返回 403，评论与计数都不变", async () => {
    const author = await seedUser(prisma!);
    const stranger = await seedUser(prisma!);
    const video = await seedVideo(prisma!, author.id, { commentCount: 1 });
    const comment = await prisma!.comment.create({
      data: { videoId: video.id, userId: author.id, content: "作者的评论" },
    });
    setViewer(stranger);

    const res = await selfRoute!.DELETE(
      new Request(`http://localhost/api/comments/${comment.id}`, { method: "DELETE" }),
      deleteCtx(comment.id),
    );
    expect(res.status).toBe(403);
    expect(await json(res)).toMatchObject({ error: { code: "FORBIDDEN" } });

    expect(await prisma!.comment.findUnique({ where: { id: comment.id } })).not.toBeNull();
    const storedVideo = await prisma!.video.findUniqueOrThrow({
      where: { id: video.id },
      select: { commentCount: true },
    });
    expect(storedVideo.commentCount).toBe(1);
  });

  it("管理员入口：ADMIN 可删他人评论，非 ADMIN 返回 403", async () => {
    const author = await seedUser(prisma!);
    const admin = await seedUser(prisma!, { role: "ADMIN" });
    const video = await seedVideo(prisma!, author.id, { commentCount: 1 });
    const comment = await prisma!.comment.create({
      data: { videoId: video.id, userId: author.id, content: "待治理评论" },
    });

    setViewer(author);
    const forbidden = await adminRoute!.DELETE(
      new Request(`http://localhost/api/admin/comments/${comment.id}`, { method: "DELETE" }),
      deleteCtx(comment.id),
    );
    // 回归：治理入口只认 ADMIN；作者本人走这里也必须被拒
    expect(forbidden.status).toBe(403);

    setViewer(admin);
    const allowed = await adminRoute!.DELETE(
      new Request(`http://localhost/api/admin/comments/${comment.id}`, { method: "DELETE" }),
      deleteCtx(comment.id),
    );
    expect(allowed.status).toBe(200);
    expect(await json(allowed)).toMatchObject({ mode: "hard", deleted: true });
    expect(await prisma!.comment.findUnique({ where: { id: comment.id } })).toBeNull();
  });
});

import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { seedUser, seedVideo, startTempDatabase, type TempDb } from "./helpers/temp-db";

/**
 * 站内通知的接口契约（Notification 表已存在，迁移 20261115220000_notifications）。
 *
 * 防的回归：
 * - 自己点赞/评论自己不再被拦 → 作者收到一堆自己触发的通知；
 * - 去重键或唯一索引失效 → 重复点赞/刷新页面会把通知列表刷屏；
 * - 未读数把他人的通知算进来 → 铃铛角标永远消不掉；
 * - 全部已读只改一部分（或不清 readAt）→ 角标数字与列表状态不一致。
 *
 * 跑在真实 PostgreSQL 临时库上。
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

const started = await startTempDatabase("cindow_notifications");
if (!started.ok) console.warn(`[notifications] 跳过数据库用例：${started.reason}`);

const db: TempDb | null = started.ok ? started.db : null;
const prisma = db?.prisma;

const listRoute = db ? await import("@/app/api/notifications/route") : null;
const unreadRoute = db ? await import("@/app/api/notifications/unread-count/route") : null;
const readAllRoute = db ? await import("@/app/api/notifications/read-all/route") : null;
const likeRoute = db ? await import("@/app/api/videos/[id]/like/route") : null;
const commentsRoute = db ? await import("@/app/api/comments/route") : null;
const notifications = db ? await import("@/lib/notifications") : null;

afterAll(async () => {
  await db?.drop();
});

function setViewer(user: { id: string; username: string; displayName: string }) {
  auth.current = { id: user.id, username: user.username, displayName: user.displayName, avatarUrl: null, role: "USER" };
}

async function json<T>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

function videoCtx(id: string) {
  return { params: Promise.resolve({ id }) };
}

beforeEach(() => {
  auth.current = null;
});

describe.skipIf(!db)("通知写入契约", () => {
  it("自己给自己的操作不产生通知（点赞 / 评论自己的视频）", async () => {
    const author = await seedUser(prisma!);
    const video = await seedVideo(prisma!, author.id);
    setViewer(author);

    // 直接走 dispatch 入口
    expect(
      await notifications!.dispatchNotification({
        recipientId: author.id,
        actorId: author.id,
        type: "LIKE",
        videoId: video.id,
      }),
    ).toBe(false);
    expect(await prisma!.notification.count({ where: { recipientId: author.id } })).toBe(0);

    // 接口层：自己点赞自己的视频
    const like = await likeRoute!.POST(new Request(`http://localhost/api/videos/${video.id}/like`, { method: "POST" }), videoCtx(video.id));
    expect(like.status).toBe(200);

    // 接口层：自己评论自己的视频
    const comment = await commentsRoute!.POST(
      new Request("http://localhost/api/comments", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ videoId: video.id, content: "自问自答" }),
      }),
    );
    expect(comment.status).toBe(201);

    // 回归：去掉 recipientId === actorId 的拦截后，这里会有 2 条通知
    expect(await prisma!.notification.count({ where: { recipientId: author.id } })).toBe(0);
  });

  it("重复操作不刷通知：同一触发者对同一对象的第二次点赞不再落行", async () => {
    const author = await seedUser(prisma!);
    const viewer = await seedUser(prisma!);
    const video = await seedVideo(prisma!, author.id);
    setViewer(viewer);

    const first = await likeRoute!.POST(new Request(`http://localhost/api/videos/${video.id}/like`, { method: "POST" }), videoCtx(video.id));
    const firstBody = await json<{ created: boolean }>(first);
    expect(firstBody.created).toBe(true);

    const second = await likeRoute!.POST(new Request(`http://localhost/api/videos/${video.id}/like`, { method: "POST" }), videoCtx(video.id));
    const secondBody = await json<{ created: boolean }>(second);
    expect(secondBody.created).toBe(false);

    // 回归：接口在 created=false 时仍调用 notify，或唯一键失效，会留下 2 条
    expect(await prisma!.notification.count({ where: { recipientId: author.id } })).toBe(1);

    // 直接重复 dispatch 同一输入（模拟并发重复提交）也只保留一行
    const input = { recipientId: author.id, actorId: viewer.id, type: "LIKE" as const, videoId: video.id };
    const again = await notifications!.dispatchNotification(input);
    expect(again).toBe(false);
    expect(await prisma!.notification.count({ where: { recipientId: author.id } })).toBe(1);
  });
});

describe.skipIf(!db)("通知读取契约", () => {
  it("未读数只算自己的；全部已读幂等且清零", async () => {
    const viewer = await seedUser(prisma!);
    const actorA = await seedUser(prisma!);
    const actorB = await seedUser(prisma!);
    const author = await seedUser(prisma!);
    const video = await seedVideo(prisma!, author.id);

    await notifications!.dispatchNotification({
      recipientId: viewer.id,
      actorId: actorA.id,
      type: "LIKE",
      videoId: video.id,
    });
    await notifications!.dispatchNotification({
      recipientId: viewer.id,
      actorId: actorB.id,
      type: "FOLLOW",
    });
    // 别人的通知：不能算进 viewer 的未读数
    await notifications!.dispatchNotification({
      recipientId: author.id,
      actorId: actorA.id,
      type: "LIKE",
      videoId: video.id,
    });

    setViewer(viewer);

    const unread = await unreadRoute!.GET();
    expect(unread.status).toBe(200);
    expect(await json<{ unreadCount: number }>(unread)).toMatchObject({ unreadCount: 2 });

    const list = await listRoute!.GET(new Request("http://localhost/api/notifications?limit=20"));
    expect(list.status).toBe(200);
    const listBody = await json<{ items: Array<{ readAt: string | null }>; unreadCount: number }>(list);
    // 回归：列表查询漏掉 recipientId 过滤时，这里会多出 author 的那条
    expect(listBody.items).toHaveLength(2);
    expect(listBody.items.every((item) => item.readAt === null)).toBe(true);
    expect(listBody.unreadCount).toBe(2);

    const readAll = await readAllRoute!.POST();
    expect(readAll.status).toBe(200);
    expect(await json<{ updated: number; unreadCount: number }>(readAll)).toMatchObject({
      updated: 2,
      unreadCount: 0,
    });

    const again = await readAllRoute!.POST();
    // 回归：不是条件更新（where readAt: null）时，第二次会再报 updated=2
    expect(await json<{ updated: number }>(again)).toMatchObject({ updated: 0 });

    expect(await json<{ unreadCount: number }>(await unreadRoute!.GET())).toMatchObject({ unreadCount: 0 });
    expect(
      await prisma!.notification.count({ where: { recipientId: viewer.id, readAt: { not: null } } }),
    ).toBe(2);
    // 他人的通知不受影响
    expect(
      await prisma!.notification.count({ where: { recipientId: author.id, readAt: null } }),
    ).toBe(1);
  });
});

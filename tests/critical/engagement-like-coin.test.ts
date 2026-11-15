import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { seedUser, seedVideo, startTempDatabase, type TempDb } from "./helpers/temp-db";

/**
 * 点赞 / 投币的接口契约。
 *
 * 这几条都防「改坏了不报错、上线才发现」的回归：
 * - 重复点赞不涨计数：去掉 skipDuplicates 的 created 判定或改成无条件 +1，计数会随点击次数上涨；
 * - 取消点赞不为负：去掉 `likeCount > 0` 条件，脏数据下会减出负数；
 * - 投币上限 2：上限判断被绕过时第三次投币会成功，直接多发硬币；
 * - 余额不足整笔回滚：扣余额与写 Coin 不在同一事务时，会出现「记了币但没扣钱」的账不对；
 * - 并发只生效一次：唯一键 + 条件更新的兜底被换成先读后写时，并发请求会各自 +1。
 *
 * 跑在真实 PostgreSQL 临时库上（测试结束 DROP），接口层用 mock 的 requireUser 注入当前用户。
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

const started = await startTempDatabase("cindow_engagement");
if (!started.ok) console.warn(`[engagement] 跳过数据库用例：${started.reason}`);

const db: TempDb | null = started.ok ? started.db : null;
const prisma = db?.prisma;

const likeRoute = db ? await import("@/app/api/videos/[id]/like/route") : null;
const coinRoute = db ? await import("@/app/api/videos/[id]/coin/route") : null;

afterAll(async () => {
  await db?.drop();
});

function ctx(id: string) {
  return { params: Promise.resolve({ id }) };
}

function post(url: string, body?: unknown): Request {
  return new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function del(url: string): Request {
  return new Request(url, { method: "DELETE" });
}

async function json<T = Record<string, unknown>>(res: Response): Promise<T> {
  return (await res.json()) as T;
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

beforeEach(() => {
  auth.current = null;
});

describe.skipIf(!db)("点赞契约", () => {
  it("重复点赞不涨计数：第二次 created=false 且 likeCount 保持 1", async () => {
    const author = await seedUser(prisma!);
    const viewer = await seedUser(prisma!);
    const video = await seedVideo(prisma!, author.id);
    setViewer(viewer);

    const first = await likeRoute!.POST(post(`http://localhost/api/videos/${video.id}/like`), ctx(video.id));
    expect(first.status).toBe(200);
    const firstBody = await json<{ created: boolean; likeCount: number }>(first);
    expect(firstBody.created).toBe(true);
    expect(firstBody.likeCount).toBe(1);

    const second = await likeRoute!.POST(post(`http://localhost/api/videos/${video.id}/like`), ctx(video.id));
    const secondBody = await json<{ created: boolean; likeCount: number }>(second);
    // 回归：若计数改为无条件 +1，这里会变成 2
    expect(secondBody.created).toBe(false);
    expect(secondBody.likeCount).toBe(1);

    const [storedVideo, relationCount] = await Promise.all([
      prisma!.video.findUniqueOrThrow({ where: { id: video.id }, select: { likeCount: true } }),
      prisma!.videoLike.count({ where: { userId: viewer.id, videoId: video.id } }),
    ]);
    expect(storedVideo.likeCount).toBe(1);
    expect(relationCount).toBe(1);
  });

  it("取消点赞后计数回落；未点赞时取消幂等且不会减成负数", async () => {
    const author = await seedUser(prisma!);
    const viewer = await seedUser(prisma!);
    const video = await seedVideo(prisma!, author.id);
    setViewer(viewer);

    await likeRoute!.POST(post(`http://localhost/api/videos/${video.id}/like`), ctx(video.id));

    const removed = await likeRoute!.DELETE(del(`http://localhost/api/videos/${video.id}/like`), ctx(video.id));
    const removedBody = await json<{ removed: boolean; likeCount: number }>(removed);
    expect(removedBody).toMatchObject({ removed: true, likeCount: 0 });

    // 再取消一次：没有关系行，removed=false，计数停在 0
    const again = await likeRoute!.DELETE(del(`http://localhost/api/videos/${video.id}/like`), ctx(video.id));
    expect(await json<{ removed: boolean; likeCount: number }>(again)).toMatchObject({
      removed: false,
      likeCount: 0,
    });

    // 脏数据场景：关系行存在但计数已经是 0，取消后不能变 -1
    await likeRoute!.POST(post(`http://localhost/api/videos/${video.id}/like`), ctx(video.id));
    await prisma!.video.update({ where: { id: video.id }, data: { likeCount: 0 } });

    const dirty = await likeRoute!.DELETE(del(`http://localhost/api/videos/${video.id}/like`), ctx(video.id));
    const dirtyBody = await json<{ likeCount: number }>(dirty);
    // 回归：去掉 updateMany 的 likeCount > 0 条件，这里会是 -1
    expect(dirtyBody.likeCount).toBe(0);
    const stored = await prisma!.video.findUniqueOrThrow({ where: { id: video.id }, select: { likeCount: true } });
    expect(stored.likeCount).toBe(0);
  });

  it("并发重复点赞只有一次生效", async () => {
    const author = await seedUser(prisma!);
    const viewer = await seedUser(prisma!);
    const video = await seedVideo(prisma!, author.id);
    setViewer(viewer);

    const responses = await Promise.all(
      Array.from({ length: 6 }, () =>
        likeRoute!.POST(post(`http://localhost/api/videos/${video.id}/like`), ctx(video.id)),
      ),
    );
    const bodies = await Promise.all(responses.map((res) => json<{ created: boolean }>(res)));

    // 回归：先读后写或无条件更新时，会有多次 created=true，计数随之涨到 6
    expect(bodies.filter((body) => body.created)).toHaveLength(1);
    const stored = await prisma!.video.findUniqueOrThrow({ where: { id: video.id }, select: { likeCount: true } });
    expect(stored.likeCount).toBe(1);
    expect(await prisma!.videoLike.count({ where: { videoId: video.id } })).toBe(1);
  });
});

describe.skipIf(!db)("投币契约", () => {
  it("同一视频累计上限 2：第三次返回 409 且余额、计数都不再变化", async () => {
    const author = await seedUser(prisma!);
    const viewer = await seedUser(prisma!, { coinBalance: 10 });
    const video = await seedVideo(prisma!, author.id);
    setViewer(viewer);

    const first = await coinRoute!.POST(post(`http://localhost/api/videos/${video.id}/coin`, { amount: 1 }), ctx(video.id));
    expect(first.status).toBe(200);
    expect(await json<{ amount: number; remaining: number; coinBalance: number }>(first)).toMatchObject({
      amount: 1,
      remaining: 1,
      coinBalance: 9,
    });

    const second = await coinRoute!.POST(post(`http://localhost/api/videos/${video.id}/coin`, { amount: 1 }), ctx(video.id));
    expect(await json<{ amount: number; remaining: number; coinBalance: number }>(second)).toMatchObject({
      amount: 2,
      remaining: 0,
      coinBalance: 8,
    });

    const third = await coinRoute!.POST(post(`http://localhost/api/videos/${video.id}/coin`, { amount: 1 }), ctx(video.id));
    // 回归：上限被绕过时这里会是 200，且余额继续掉到 7
    expect(third.status).toBe(409);
    expect(await json<{ error: { code: string } }>(third)).toMatchObject({ error: { code: "COIN_LIMIT" } });

    const [coin, storedVideo, storedUser] = await Promise.all([
      prisma!.coin.findUnique({ where: { userId_videoId: { userId: viewer.id, videoId: video.id } } }),
      prisma!.video.findUniqueOrThrow({ where: { id: video.id }, select: { coinCount: true } }),
      prisma!.user.findUniqueOrThrow({ where: { id: viewer.id }, select: { coinBalance: true } }),
    ]);
    expect(coin?.amount).toBe(2);
    expect(storedVideo.coinCount).toBe(2);
    expect(storedUser.coinBalance).toBe(8);
  });

  it("余额不足时整笔回滚：不写 Coin 行、不涨 coinCount、余额不变", async () => {
    const author = await seedUser(prisma!);
    const viewer = await seedUser(prisma!, { coinBalance: 1 });
    const video = await seedVideo(prisma!, author.id);
    setViewer(viewer);

    const res = await coinRoute!.POST(post(`http://localhost/api/videos/${video.id}/coin`, { amount: 2 }), ctx(video.id));
    expect(res.status).toBe(400);
    expect(await json<{ error: { code: string } }>(res)).toMatchObject({ error: { code: "INSUFFICIENT_COINS" } });

    // 回归：Coin 额度先占、余额扣减失败却不回滚时，这里会留下 amount=2 的 Coin 行
    const [coin, storedVideo, storedUser] = await Promise.all([
      prisma!.coin.findUnique({ where: { userId_videoId: { userId: viewer.id, videoId: video.id } } }),
      prisma!.video.findUniqueOrThrow({ where: { id: video.id }, select: { coinCount: true } }),
      prisma!.user.findUniqueOrThrow({ where: { id: viewer.id }, select: { coinBalance: true } }),
    ]);
    expect(coin).toBeNull();
    expect(storedVideo.coinCount).toBe(0);
    expect(storedUser.coinBalance).toBe(1);
  });

  it("并发投币不会突破上限：5 个并发只成功 2 次", async () => {
    const author = await seedUser(prisma!);
    const viewer = await seedUser(prisma!, { coinBalance: 10 });
    const video = await seedVideo(prisma!, author.id);
    setViewer(viewer);

    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        coinRoute!.POST(post(`http://localhost/api/videos/${video.id}/coin`, { amount: 1 }), ctx(video.id)),
      ),
    );

    // 回归：把「先占额度」改成先查上限再写，并发下会多于 2 次成功
    expect(responses.filter((res) => res.status === 200)).toHaveLength(2);
    expect(responses.filter((res) => res.status === 409)).toHaveLength(3);

    const [coin, storedVideo, storedUser] = await Promise.all([
      prisma!.coin.findUnique({ where: { userId_videoId: { userId: viewer.id, videoId: video.id } } }),
      prisma!.video.findUniqueOrThrow({ where: { id: video.id }, select: { coinCount: true } }),
      prisma!.user.findUniqueOrThrow({ where: { id: viewer.id }, select: { coinBalance: true } }),
    ]);
    expect(coin?.amount).toBe(2);
    expect(storedVideo.coinCount).toBe(2);
    expect(storedUser.coinBalance).toBe(8);
  });
});

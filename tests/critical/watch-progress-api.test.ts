import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { seedUser, seedVideo, startTempDatabase, type TempDb } from "./helpers/temp-db";

/**
 * 播放进度写入的接口契约。
 *
 * 防的回归：
 * - clientUpdatedAt 新旧判定反了（或忽略它）：离线设备补写旧进度会覆盖另一台设备的新进度，
 *   用户回拖后历史位置被悄悄改回旧点；
 * - applied=false 不返回库里真实值：前端会以为写入成功并把 UI 改成旧位置；
 * - 进度越界不夹紧：超过时长的值落库后，详情页续播直接跳到片尾或抛错；
 * - 未来时间不夹紧：一台时钟超前的设备会把进度永久锁死；
 * - historyEnabled=false 仍写库：用户关掉历史后仍在被记录。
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

const started = await startTempDatabase("cindow_progress_api");
if (!started.ok) console.warn(`[progress] 跳过数据库用例：${started.reason}`);

const db: TempDb | null = started.ok ? started.db : null;
const prisma = db?.prisma;

const progressRoute = db ? await import("@/app/api/videos/[id]/progress/route") : null;

afterAll(async () => {
  await db?.drop();
});

type ProgressBody = {
  videoId?: string;
  progressSec: number;
  updatedAt: string | null;
  applied?: boolean;
  recorded?: boolean;
  historyEnabled?: boolean;
  finished?: boolean;
};

function setViewer(user: { id: string; username: string; displayName: string }) {
  auth.current = { id: user.id, username: user.username, displayName: user.displayName, avatarUrl: null, role: "USER" };
}

function putProgress(videoId: string, body: Record<string, unknown>): Request {
  return new Request(`http://localhost/api/videos/${videoId}/progress`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function ctx(id: string) {
  return { params: Promise.resolve({ id }) };
}

async function json<T>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

/** @updatedAt 会覆盖 create 里的值，建完再原生改写时间 */
async function seedHistory(userId: string, videoId: string, progressSec: number, updatedAt: Date) {
  await prisma!.watchHistory.create({ data: { userId, videoId, progressSec } });
  await prisma!.$executeRaw`
    UPDATE "WatchHistory" SET "updatedAt" = ${updatedAt}, "progressSec" = ${progressSec}
    WHERE "userId" = ${userId} AND "videoId" = ${videoId}
  `;
}

const T0 = Date.parse("2026-11-10T00:00:00.000Z");
const MINUTE = 60_000;

beforeEach(() => {
  auth.current = null;
});

describe.skipIf(!db)("播放进度契约", () => {
  it("clientUpdatedAt 更新时覆盖，并返回新的 updatedAt", async () => {
    const author = await seedUser(prisma!);
    const viewer = await seedUser(prisma!);
    const video = await seedVideo(prisma!, author.id, { durationSec: 60 });
    await seedHistory(viewer.id, video.id, 10, new Date(T0));
    setViewer(viewer);

    const res = await progressRoute!.PUT(
      putProgress(video.id, { progressSec: 20, clientUpdatedAt: new Date(T0 + MINUTE).toISOString() }),
      ctx(video.id),
    );
    expect(res.status).toBe(200);
    const body = await json<ProgressBody>(res);
    expect(body).toMatchObject({ progressSec: 20, applied: true, recorded: true });
    expect(body.updatedAt).toBe(new Date(T0 + MINUTE).toISOString());

    const stored = await prisma!.watchHistory.findUniqueOrThrow({
      where: { userId_videoId: { userId: viewer.id, videoId: video.id } },
    });
    expect(stored.progressSec).toBe(20);
  });

  it("clientUpdatedAt 更旧时忽略写入：applied=false 且返回库里真实值", async () => {
    const author = await seedUser(prisma!);
    const viewer = await seedUser(prisma!);
    const video = await seedVideo(prisma!, author.id, { durationSec: 60 });
    const storedAt = new Date(T0 + 10 * MINUTE);
    await seedHistory(viewer.id, video.id, 30, storedAt);
    setViewer(viewer);

    const res = await progressRoute!.PUT(
      putProgress(video.id, { progressSec: 5, clientUpdatedAt: new Date(T0).toISOString() }),
      ctx(video.id),
    );
    expect(res.status).toBe(200);
    const body = await json<ProgressBody>(res);

    // 回归：判定反了会把 5 写进去；不返回真实值会让前端把 UI 改成 5
    expect(body).toMatchObject({ applied: false, progressSec: 30, recorded: true });
    expect(body.updatedAt).toBe(storedAt.toISOString());

    const stored = await prisma!.watchHistory.findUniqueOrThrow({
      where: { userId_videoId: { userId: viewer.id, videoId: video.id } },
    });
    expect(stored.progressSec).toBe(30);
  });

  it("clientUpdatedAt 与库里同一毫秒时也不覆盖（严格小于才写）", async () => {
    const author = await seedUser(prisma!);
    const viewer = await seedUser(prisma!);
    const video = await seedVideo(prisma!, author.id, { durationSec: 60 });
    const storedAt = new Date(T0);
    await seedHistory(viewer.id, video.id, 30, storedAt);
    setViewer(viewer);

    const res = await progressRoute!.PUT(
      putProgress(video.id, { progressSec: 45, clientUpdatedAt: storedAt.toISOString() }),
      ctx(video.id),
    );
    const body = await json<ProgressBody>(res);

    // 回归：把 WHERE 从 < 改成 <=，同一毫秒的并发写入会来回覆盖
    expect(body).toMatchObject({ applied: false, progressSec: 30 });
  });

  it("超过时长的进度被夹紧到 durationSec，负数被拒绝", async () => {
    const author = await seedUser(prisma!);
    const viewer = await seedUser(prisma!);
    const video = await seedVideo(prisma!, author.id, { durationSec: 60 });
    setViewer(viewer);

    const res = await progressRoute!.PUT(putProgress(video.id, { progressSec: 999 }), ctx(video.id));
    expect(res.status).toBe(200);
    const body = await json<ProgressBody>(res);
    // 回归：不夹紧时库里会落 999，详情页续播直接越过片尾
    expect(body).toMatchObject({ progressSec: 60, applied: true });

    const stored = await prisma!.watchHistory.findUniqueOrThrow({
      where: { userId_videoId: { userId: viewer.id, videoId: video.id } },
    });
    expect(stored.progressSec).toBe(60);

    const negative = await progressRoute!.PUT(putProgress(video.id, { progressSec: -1 }), ctx(video.id));
    expect(negative.status).toBe(400);
  });

  it("clientUpdatedAt 在未来时按到达时间处理，不会把进度锁死", async () => {
    const author = await seedUser(prisma!);
    const viewer = await seedUser(prisma!);
    const video = await seedVideo(prisma!, author.id, { durationSec: 60 });
    await seedHistory(viewer.id, video.id, 10, new Date(T0));
    setViewer(viewer);

    const before = Date.now();
    const res = await progressRoute!.PUT(
      putProgress(video.id, { progressSec: 40, clientUpdatedAt: "2100-01-01T00:00:00.000Z" }),
      ctx(video.id),
    );
    const body = await json<ProgressBody>(res);
    expect(body.applied).toBe(true);

    const returnedAt = Date.parse(body.updatedAt ?? "");
    // 回归：把未来时间原样落库后，后续任何真实写入都会被判定为「更旧」而永久无效
    expect(returnedAt).toBeLessThanOrEqual(Date.now() + 1000);
    expect(returnedAt).toBeGreaterThanOrEqual(before - 1000);
  });

  it("historyEnabled=false：写入返回 recorded=false，不留记录且读侧返回空进度", async () => {
    const author = await seedUser(prisma!);
    const viewer = await seedUser(prisma!, { historyEnabled: false });
    const video = await seedVideo(prisma!, author.id, { durationSec: 60 });
    setViewer(viewer);

    const res = await progressRoute!.PUT(putProgress(video.id, { progressSec: 30 }), ctx(video.id));
    expect(res.status).toBe(200);
    expect(await json<ProgressBody>(res)).toMatchObject({ videoId: video.id, recorded: false });

    // 回归：关掉历史后仍在写库，用户隐私设置形同虚设
    expect(
      await prisma!.watchHistory.count({ where: { userId: viewer.id, videoId: video.id } }),
    ).toBe(0);

    const read = await progressRoute!.GET(new Request(`http://localhost/api/videos/${video.id}/progress`), ctx(video.id));
    expect(read.status).toBe(200);
    expect(await json<ProgressBody>(read)).toMatchObject({
      progressSec: 0,
      updatedAt: null,
      historyEnabled: false,
      finished: false,
    });
  });
});

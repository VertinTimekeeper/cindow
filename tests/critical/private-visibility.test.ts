import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { seedUser, seedVideo, startTempDatabase, type TempDb } from "./helpers/temp-db";

/**
 * private 可见性的接口契约。
 *
 * 防的回归：private 稿件只在 /watch 与播放凭证上校验，评论、收藏、播放进度、
 * 个人库列表漏掉 visibility 判断，任何登录用户拿到 id 就能读写并试探稿件是否存在。
 */

const auth = vi.hoisted(() => {
  class UnauthorizedError extends Error {}
  class ForbiddenError extends Error {}
  return {
    current: null as null | {
      id: string;
      username: string;
      displayName: string;
      avatarUrl: null;
      role: string;
    },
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

const started = await startTempDatabase("cindow_private");
if (!started.ok) console.warn(`[private] 跳过数据库用例：${started.reason}`);

const db: TempDb | null = started.ok ? started.db : null;
const prisma = db?.prisma;

const commentsRoute = db ? await import("@/app/api/comments/route") : null;
const favoritesRoute = db ? await import("@/app/api/library/favorites/route") : null;
const historyRoute = db ? await import("@/app/api/library/history/route") : null;
const favoriteRoute = db ? await import("@/app/api/videos/[id]/favorite/route") : null;
const progressRoute = db ? await import("@/app/api/videos/[id]/progress/route") : null;
const danmakuRoute = db ? await import("@/app/api/danmaku/route") : null;

afterAll(async () => {
  await db?.drop();
});

beforeEach(() => {
  auth.current = null;
});

function signIn(user: { id: string; username: string; displayName: string; role?: string }) {
  auth.current = {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    avatarUrl: null,
    role: user.role ?? "USER",
  };
}

function ctx(id: string) {
  return { params: Promise.resolve({ id }) };
}

function jsonRequest(url: string, method: string, body?: unknown) {
  return new Request(url, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function setupPrivateVideo() {
  if (!prisma) throw new Error("temp db unavailable");
  const author = await seedUser(prisma);
  const outsider = await seedUser(prisma);
  const video = await seedVideo(prisma, author.id, { visibility: "private" });
  return { author, outsider, video };
}

describe.skipIf(!db)("private 可见性", () => {
  it("评论：非作者按不存在处理，作者可读可写", async () => {
    const { author, outsider, video } = await setupPrivateVideo();

    signIn(outsider);
    const deniedGet = await commentsRoute!.GET(new Request(`http://localhost/api/comments?videoId=${video.id}`));
    expect(deniedGet.status).toBe(404);
    const deniedPost = await commentsRoute!.POST(
      jsonRequest("http://localhost/api/comments", "POST", { videoId: video.id, content: "hi" }),
    );
    expect(deniedPost.status).toBe(404);

    signIn(author);
    const allowedGet = await commentsRoute!.GET(new Request(`http://localhost/api/comments?videoId=${video.id}`));
    expect(allowedGet.status).toBe(200);
    const allowedPost = await commentsRoute!.POST(
      jsonRequest("http://localhost/api/comments", "POST", { videoId: video.id, content: "hi" }),
    );
    expect(allowedPost.status).toBe(201);
  });

  it("弹幕：非作者按不存在处理，作者可读", async () => {
    const { author, outsider, video } = await setupPrivateVideo();

    signIn(outsider);
    const denied = await danmakuRoute!.GET(new Request(`http://localhost/api/danmaku?videoId=${video.id}`));
    expect(denied.status).toBe(404);

    signIn(author);
    const allowed = await danmakuRoute!.GET(new Request(`http://localhost/api/danmaku?videoId=${video.id}`));
    expect(allowed.status).toBe(200);
  });

  it("收藏：非作者不能收藏，作者可以", async () => {
    const { author, outsider, video } = await setupPrivateVideo();

    signIn(outsider);
    const denied = await favoriteRoute!.POST(
      jsonRequest(`http://localhost/api/videos/${video.id}/favorite`, "POST"),
      ctx(video.id),
    );
    expect(denied.status).toBe(404);
    expect(await prisma!.favorite.count({ where: { videoId: video.id } })).toBe(0);

    signIn(author);
    const allowed = await favoriteRoute!.POST(
      jsonRequest(`http://localhost/api/videos/${video.id}/favorite`, "POST"),
      ctx(video.id),
    );
    expect(allowed.status).toBe(200);
    expect(await prisma!.favorite.count({ where: { videoId: video.id } })).toBe(1);
  });

  it("播放进度：非作者不能写，作者可以", async () => {
    const { author, outsider, video } = await setupPrivateVideo();

    signIn(outsider);
    const denied = await progressRoute!.PUT(
      jsonRequest(`http://localhost/api/videos/${video.id}/progress`, "PUT", { progressSec: 10 }),
      ctx(video.id),
    );
    expect(denied.status).toBe(404);

    signIn(author);
    const allowed = await progressRoute!.PUT(
      jsonRequest(`http://localhost/api/videos/${video.id}/progress`, "PUT", { progressSec: 10 }),
      ctx(video.id),
    );
    expect(allowed.status).toBe(200);
  });

  it("管理员可访问他人的私有视频", async () => {
    const { video } = await setupPrivateVideo();
    const admin = await seedUser(prisma!, { role: "ADMIN" });

    signIn(admin);
    const allowed = await commentsRoute!.GET(new Request(`http://localhost/api/comments?videoId=${video.id}`));
    expect(allowed.status).toBe(200);
  });

  it("观看历史：他人私有的记录不展示，作者自己可见", async () => {
    const { author, outsider, video } = await setupPrivateVideo();
    await prisma!.watchHistory.create({
      data: { userId: outsider.id, videoId: video.id, progressSec: 10 },
    });
    await prisma!.watchHistory.create({
      data: { userId: author.id, videoId: video.id, progressSec: 10 },
    });

    signIn(outsider);
    const outsiderPage = await historyRoute!.GET(new Request("http://localhost/api/library/history?filter=unfinished"));
    expect(outsiderPage.status).toBe(200);
    expect((await outsiderPage.json()).total).toBe(0);

    signIn(author);
    const authorPage = await historyRoute!.GET(new Request("http://localhost/api/library/history?filter=unfinished"));
    expect(authorPage.status).toBe(200);
    expect((await authorPage.json()).total).toBe(1);
  });

  it("收藏列表：他人私有的收藏记录不展示，作者自己可见", async () => {
    const { author, outsider, video } = await setupPrivateVideo();
    await prisma!.favorite.create({ data: { userId: outsider.id, videoId: video.id } });
    await prisma!.favorite.create({ data: { userId: author.id, videoId: video.id } });

    signIn(outsider);
    const outsiderPage = await favoritesRoute!.GET(new Request("http://localhost/api/library/favorites"));
    expect(outsiderPage.status).toBe(200);
    expect((await outsiderPage.json()).total).toBe(0);

    signIn(author);
    const authorPage = await favoritesRoute!.GET(new Request("http://localhost/api/library/favorites"));
    expect(authorPage.status).toBe(200);
    expect((await authorPage.json()).total).toBe(1);
  });
});

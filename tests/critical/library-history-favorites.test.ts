import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { seedUser, seedVideo, startTempDatabase, type TempDb } from "./helpers/temp-db";

/**
 * 历史 / 收藏的接口契约。
 *
 * 防的回归：
 * - historyEnabled=false 时抛错或漏出旧记录：关历史的人仍能看到自己看过什么；
 * - 游标分页漏行/重行：游标只带时间不带 id、或排序键与游标键不一致时，
 *   同一毫秒的多条记录翻页会重复或整页丢失；
 * - 「未看完」原生 SQL 的游标条件写错：同样会重复/漏行。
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

const started = await startTempDatabase("cindow_library");
if (!started.ok) console.warn(`[library] 跳过数据库用例：${started.reason}`);

const db: TempDb | null = started.ok ? started.db : null;
const prisma = db?.prisma;

const historyRoute = db ? await import("@/app/api/library/history/route") : null;
const favoritesRoute = db ? await import("@/app/api/library/favorites/route") : null;

afterAll(async () => {
  await db?.drop();
});

type Page = { total: number; items: Array<{ id: string }>; nextCursor: string | null };

function setViewer(user: { id: string; username: string; displayName: string }) {
  auth.current = { id: user.id, username: user.username, displayName: user.displayName, avatarUrl: null, role: "USER" };
}

async function fetchPage(handler: (req: Request) => Promise<Response>, url: string): Promise<Page> {
  const res = await handler(new Request(url));
  expect(res.status).toBe(200);
  return (await res.json()) as Page;
}

/** 游标翻页直到 nextCursor 为空，返回按页拼起来的 id */
async function collectAll(
  handler: (req: Request) => Promise<Response>,
  baseUrl: string,
  limit: number,
): Promise<{ ids: string[]; pages: number }> {
  const ids: string[] = [];
  let cursor: string | null = null;
  let pages = 0;
  do {
    const url = new URL(baseUrl);
    url.searchParams.set("limit", String(limit));
    if (cursor) url.searchParams.set("cursor", cursor);
    const page = await fetchPage(handler, url.toString());
    ids.push(...page.items.map((item) => item.id));
    cursor = page.nextCursor;
    pages += 1;
    // 防御：游标没前进时不要死循环，交给断言报错
    if (pages > 20) break;
  } while (cursor);
  return { ids, pages };
}

beforeEach(() => {
  auth.current = null;
});

describe.skipIf(!db)("观看历史契约", () => {
  it("historyEnabled=false：列表为空且不报错，库里的旧记录保留", async () => {
    const viewer = await seedUser(prisma!, { historyEnabled: false });
    const author = await seedUser(prisma!);
    const video = await seedVideo(prisma!, author.id);
    await prisma!.watchHistory.create({ data: { userId: viewer.id, videoId: video.id, progressSec: 42 } });
    setViewer(viewer);

    const page = await fetchPage(historyRoute!.GET, "http://localhost/api/library/history");

    // 回归：直接按 userId 查而不看开关时，这里会返回 1 条；若写成抛错则状态码不是 200
    expect(page).toMatchObject({ total: 0, items: [], nextCursor: null });
    expect(await prisma!.watchHistory.count({ where: { userId: viewer.id } })).toBe(1);
  });

  it("游标分页不重不漏：5 条按 updatedAt 倒序，每页 2 条", async () => {
    const viewer = await seedUser(prisma!);
    const author = await seedUser(prisma!);
    setViewer(viewer);

    const videos = [];
    for (let i = 0; i < 5; i += 1) {
      const video = await seedVideo(prisma!, author.id, { title: `历史${i}` });
      videos.push(video);
    }

    const base = Date.parse("2026-11-01T00:00:00.000Z");
    for (let i = 0; i < videos.length; i += 1) {
      await prisma!.watchHistory.create({ data: { userId: viewer.id, videoId: videos[i].id, progressSec: i * 10 } });
      // @updatedAt 会覆盖 create 传入的值，只能建完再原生改写
      await prisma!.$executeRaw`
        UPDATE "WatchHistory" SET "updatedAt" = ${new Date(base + i * 1000)}
        WHERE "userId" = ${viewer.id} AND "videoId" = ${videos[i].id}
      `;
    }

    const { ids, pages } = await collectAll(historyRoute!.GET, "http://localhost/api/library/history", 2);

    // 回归：游标只带时间、或排序键与游标键不一致时，ids 会出现重复或少于 5 条
    expect(pages).toBe(3);
    expect(ids).toHaveLength(5);
    expect(new Set(ids).size).toBe(5);
    expect(ids).toEqual(videos.map((video) => video.id).reverse());
  });

  it("未看完筛选同样不漏行：进度 99/100 的看完项被排除，游标翻页取全", async () => {
    const viewer = await seedUser(prisma!);
    const author = await seedUser(prisma!);
    setViewer(viewer);

    const specs = [
      { progress: 10, title: "看了一点" },
      { progress: 20, title: "看了一半" },
      { progress: 99, title: "已看完" },
    ];
    const created = [];
    for (const spec of specs) {
      const video = await seedVideo(prisma!, author.id, { title: spec.title, durationSec: 100 });
      created.push(video);
      await prisma!.watchHistory.create({
        data: { userId: viewer.id, videoId: video.id, progressSec: spec.progress },
      });
    }

    const { ids } = await collectAll(historyRoute!.GET, "http://localhost/api/library/history?filter=unfinished", 1);

    // 回归：原生 SQL 的游标条件写成 `updatedAt <= 游标时间` 时会多/少行；阈值写错会把 99 也带进来
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    expect(ids).not.toContain(created[2].id);
    expect(ids.sort()).toEqual([created[0].id, created[1].id].sort());
  });
});

describe.skipIf(!db)("收藏契约", () => {
  it("收藏时间完全相同的多条记录，游标翻页仍不重不漏", async () => {
    const viewer = await seedUser(prisma!);
    const author = await seedUser(prisma!);
    setViewer(viewer);

    const videos = [];
    for (let i = 0; i < 3; i += 1) {
      const video = await seedVideo(prisma!, author.id, { title: `收藏${i}` });
      videos.push(video);
      await prisma!.favorite.create({ data: { userId: viewer.id, videoId: video.id } });
    }

    // 制造同一毫秒的收藏时间：游标必须靠 id 兜底排序
    const sameInstant = new Date("2026-11-02T08:00:00.000Z");
    await prisma!.$executeRaw`
      UPDATE "Favorite" SET "createdAt" = ${sameInstant} WHERE "userId" = ${viewer.id}
    `;

    const { ids, pages } = await collectAll(favoritesRoute!.GET, "http://localhost/api/library/favorites", 1);

    // 回归：只按 createdAt 排序且游标不带 id 时，第 2 页会重复第 1 条、最后一条永远取不到
    expect(pages).toBe(3);
    expect(ids).toHaveLength(3);
    expect(new Set(ids).size).toBe(3);
    expect(new Set(ids)).toEqual(new Set(videos.map((video) => video.id)));
  });

  it("失效视频不占位也不破坏翻页（首页列表过滤口径）", async () => {
    const viewer = await seedUser(prisma!);
    const author = await seedUser(prisma!);
    setViewer(viewer);

    const visible = await seedVideo(prisma!, author.id, { title: "正常" });
    const hidden = await seedVideo(prisma!, author.id, { title: "已下架", isHidden: true });
    for (const video of [visible, hidden]) {
      await prisma!.favorite.create({ data: { userId: viewer.id, videoId: video.id } });
    }

    const res = await favoritesRoute!.GET(new Request("http://localhost/api/library/favorites?limit=10"));
    expect(res.status).toBe(200);
    const page = (await res.json()) as Page;

    // 回归：漏掉 VISIBLE_VIDEO 过滤时 hidden 视频会出现在收藏列表里
    expect(page.items.map((item) => item.id)).toEqual([visible.id]);
    expect(page.total).toBe(1);
  });
});

import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { seedUser, startTempDatabase, type TempDb } from "./helpers/temp-db";

/**
 * 搜索的接口契约（真实 PostgreSQL 临时库）。
 *
 * 防的回归：
 * - 排序漂移：台账固定 `(createdAt, id) DESC`，若有人加回相关度/播放量排序，
 *   同一批数据在不同请求里的顺序会变；分页游标也会随之漏行；
 * - 游标只带时间不带 id：同一毫秒的多条视频翻页会重复或丢行；
 * - 换关键词后沿用旧游标：旧游标指向另一套结果集，第一页直接从中间开始；
 * - 可见性漏过滤：隐藏/私密/草稿/已删除的视频出现在搜索结果里；
 * - 全半角不折叠：全角关键词搜不到半角内容。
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

const started = await startTempDatabase("cindow_search");
if (!started.ok) console.warn(`[search] 跳过数据库用例：${started.reason}`);

const db: TempDb | null = started.ok ? started.db : null;
const prisma = db?.prisma;

const search = db ? await import("@/lib/search") : null;
const searchRoute = db ? await import("@/app/api/search/route") : null;

afterAll(async () => {
  await db?.drop();
});

type Page = { items: Array<{ id: string; title: string }>; nextCursor: string | null };

let seq = 0;
function suffix(): string {
  seq += 1;
  return `${Date.now().toString(36)}${seq}`;
}

type VideoOverrides = {
  id?: string;
  title?: string;
  description?: string;
  createdAt?: Date;
  status?: string;
  visibility?: string;
  isHidden?: boolean;
  isDeleted?: boolean;
};

/** 直接建视频：seedVideo 不支持 description / createdAt / 固定 id，而这三项正是本文件要控的变量 */
async function makeVideo(authorId: string, overrides: VideoOverrides = {}) {
  const at = overrides.createdAt ?? new Date();
  return prisma!.video.create({
    data: {
      ...(overrides.id ? { id: overrides.id } : {}),
      authorId,
      title: overrides.title ?? "测试视频",
      description: overrides.description ?? "",
      durationSec: 60,
      status: overrides.status ?? "published",
      visibility: overrides.visibility ?? "public",
      isHidden: overrides.isHidden ?? false,
      isDeleted: overrides.isDeleted ?? false,
      createdAt: at,
      publishedAt: at,
    },
  });
}

async function searchIds(options: Parameters<NonNullable<typeof search>["getSearchResults"]>[0]) {
  const result = await search!.getSearchResults(options);
  return result.items.map((item) => item.id);
}

/** 游标翻页直到 nextCursor 为空 */
async function collectAll(
  options: Parameters<NonNullable<typeof search>["getSearchResults"]>[0],
): Promise<{ ids: string[]; pages: number }> {
  const ids: string[] = [];
  let cursor: string | null = null;
  let pages = 0;
  do {
    const result = await search!.getSearchResults({ ...options, cursor });
    ids.push(...result.items.map((item) => item.id));
    cursor = result.nextCursor;
    pages += 1;
    if (pages > 20) break;
  } while (cursor);
  return { ids, pages };
}

function setViewer(user: { id: string; username: string; displayName: string }) {
  auth.current = { id: user.id, username: user.username, displayName: user.displayName, avatarUrl: null, role: "USER" };
}

async function callRoute(url: string): Promise<Response> {
  return searchRoute!.GET(new Request(url));
}

beforeEach(() => {
  auth.current = null;
});

describe.skipIf(!db)("关键词匹配", () => {
  it("标题、简介、标签、作者都能命中，全角关键词命中半角内容", async () => {
    const s = suffix();
    const author = await seedUser(prisma!, { username: `searauthor${s}` });
    const other = await seedUser(prisma!);
    const tag = await prisma!.tag.create({ data: { name: `咖啡-${s}`, slug: `coffee-${s}` } });

    const byTitle = await makeVideo(author.id, { title: "手冲咖啡入门" });
    const byDescription = await makeVideo(author.id, { title: "饮品笔记", description: "含咖啡因的饮料" });
    const byTag = await makeVideo(other.id, { title: "冲煮记录" });
    await prisma!.videoTag.create({ data: { videoId: byTag.id, tagId: tag.id } });
    const halfWidth = await makeVideo(author.id, { title: "abc guide" });
    const noise = await makeVideo(author.id, { title: "完全无关的内容" });

    const coffee = await searchIds({ q: "咖啡", limit: 20 });
    // 回归：漏掉 tags_norm / description_norm 时只剩 byTitle
    expect(new Set(coffee)).toEqual(new Set([byTitle.id, byDescription.id, byTag.id]));

    // 回归：不折叠全角时，全角查询搜不到半角标题
    expect(await searchIds({ q: "ＡＢＣ", limit: 20 })).toEqual([halfWidth.id]);

    // 作者名参与匹配：搜作者用户名能带出其视频
    const byAuthor = await searchIds({ q: author.username, limit: 20 });
    expect(new Set(byAuthor)).toEqual(new Set([byTitle.id, byDescription.id, halfWidth.id, noise.id]));

    // 关键词无命中时返回空页而不是抛错
    expect(await searchIds({ q: "找不到的词", limit: 20 })).toEqual([]);
  });
});

describe.skipIf(!db)("固定排序", () => {
  it("按 createdAt 倒序，与播放量无关", async () => {
    const author = await seedUser(prisma!);
    const s = suffix();

    const old = await makeVideo(author.id, { title: `排序${s}旧`, createdAt: new Date("2026-01-01T00:00:00.000Z") });
    const mid = await makeVideo(author.id, { title: `排序${s}中`, createdAt: new Date("2026-02-01T00:00:00.000Z") });
    const fresh = await makeVideo(author.id, { title: `排序${s}新`, createdAt: new Date("2026-03-01T00:00:00.000Z") });
    // 播放量故意与时间顺序相反：若有人接回 views 排序，这里会反过来
    await prisma!.video.update({ where: { id: fresh.id }, data: { viewCount: 1 } });
    await prisma!.video.update({ where: { id: old.id }, data: { viewCount: 9999 } });

    expect(await searchIds({ q: `排序${s}`, limit: 10 })).toEqual([fresh.id, mid.id, old.id]);
  });

  it("createdAt 完全相同时用 id 倒序兜底，顺序稳定", async () => {
    const author = await seedUser(prisma!);
    const s = suffix();
    const at = new Date("2026-04-01T00:00:00.000Z");
    // 固定 id 才能断言同毫秒下的兜底顺序
    await makeVideo(author.id, { id: `search_${s}_a`, title: `同刻${s}`, createdAt: at });
    await makeVideo(author.id, { id: `search_${s}_b`, title: `同刻${s}`, createdAt: at });
    await makeVideo(author.id, { id: `search_${s}_c`, title: `同刻${s}`, createdAt: at });

    // 回归：只按 createdAt 排序时 PostgreSQL 不保证同刻行的顺序，多次请求可能不同
    expect(await searchIds({ q: `同刻${s}`, limit: 10 })).toEqual([
      `search_${s}_c`,
      `search_${s}_b`,
      `search_${s}_a`,
    ]);
  });
});

describe.skipIf(!db)("标签筛选", () => {
  async function seedTagged(tagSuffix: string) {
    const author = await seedUser(prisma!);
    const alpha = await prisma!.tag.create({ data: { name: `alpha-${tagSuffix}`, slug: `alpha-${tagSuffix}` } });
    const beta = await prisma!.tag.create({ data: { name: `beta-${tagSuffix}`, slug: `beta-${tagSuffix}` } });

    async function videoWith(title: string, tagIds: string[]) {
      const video = await makeVideo(author.id, { title });
      for (const tagId of tagIds) {
        await prisma!.videoTag.create({ data: { videoId: video.id, tagId } });
      }
      return video;
    }

    const both = await videoWith(`标签${tagSuffix}甲乙`, [alpha.id, beta.id]);
    const alphaOnly = await videoWith(`标签${tagSuffix}仅甲`, [alpha.id]);
    const betaOnly = await videoWith(`标签${tagSuffix}仅乙`, [beta.id]);

    return { both, alphaOnly, betaOnly, alpha: alpha.slug, beta: beta.slug };
  }

  it("只有标签、没有关键词也能出结果；all 是交集、any 是并集", async () => {
    const { both, alphaOnly, betaOnly, alpha, beta } = await seedTagged(`a${suffix()}`);

    // 回归：把「关键词为空」当成无效请求时，/search?tag=xxx 会永远空页
    expect(new Set(await searchIds({ q: "", tags: [alpha, beta], tagMode: "all", limit: 20 }))).toEqual(
      new Set([both.id]),
    );
    expect(new Set(await searchIds({ q: "", tags: [alpha], tagMode: "all", limit: 20 }))).toEqual(
      new Set([both.id, alphaOnly.id]),
    );
    expect(new Set(await searchIds({ q: "", tags: [alpha, beta], tagMode: "any", limit: 20 }))).toEqual(
      new Set([both.id, alphaOnly.id, betaOnly.id]),
    );
  });

  it("关键词与标签同时生效时取交集", async () => {
    const s = suffix();
    const author = await seedUser(prisma!);
    const tag = await prisma!.tag.create({ data: { name: `组合-${s}`, slug: `combo-${s}` } });
    const hit = await makeVideo(author.id, { title: `组合${s}命中` });
    await prisma!.videoTag.create({ data: { videoId: hit.id, tagId: tag.id } });
    await makeVideo(author.id, { title: `组合${s}无标签` });

    // 回归：标签条件被当成 OR 拼到关键词上时，无标签的同名视频也会混进来
    expect(await searchIds({ q: `组合${s}`, tags: [tag.slug], tagMode: "all", limit: 20 })).toEqual([hit.id]);
  });
});

describe.skipIf(!db)("可见性", () => {
  it("隐藏、私密、草稿、已删除的视频都不出现在结果里", async () => {
    const author = await seedUser(prisma!);
    const s = suffix();
    const visible = await makeVideo(author.id, { title: `可见${s}` });
    await makeVideo(author.id, { title: `可见${s}隐藏`, isHidden: true });
    await makeVideo(author.id, { title: `可见${s}私密`, visibility: "private" });
    await makeVideo(author.id, { title: `可见${s}草稿`, status: "draft" });
    await makeVideo(author.id, { title: `可见${s}删除`, isDeleted: true });

    // 回归：漏掉 VISIBLE 任一条件时，标题含关键词的失效视频会泄漏到搜索页
    expect(await searchIds({ q: `可见${s}`, limit: 20 })).toEqual([visible.id]);
  });
});

describe.skipIf(!db)("游标分页", () => {
  it("多页翻完不重不漏，保持固定倒序", async () => {
    const author = await seedUser(prisma!);
    const s = suffix();
    const created = [];
    for (let i = 0; i < 5; i += 1) {
      created.push(
        await makeVideo(author.id, {
          title: `翻页${s}`,
          createdAt: new Date(Date.parse("2026-05-01T00:00:00.000Z") + i * 1000),
        }),
      );
    }
    const expected = created.map((video) => video.id).reverse();

    const { ids, pages } = await collectAll({ q: `翻页${s}`, limit: 2 });

    // 回归：游标条件写成 `<=` 或多带一个排序键时，这里会出现重复或少于 5 条
    expect(pages).toBe(3);
    expect(ids).toHaveLength(5);
    expect(new Set(ids).size).toBe(5);
    expect(ids).toEqual(expected);
  });

  it("同一毫秒的视频跨页也不重不漏", async () => {
    const author = await seedUser(prisma!);
    const s = suffix();
    const at = new Date("2026-06-01T00:00:00.000Z");
    for (const tail of ["a", "b", "c"]) {
      await makeVideo(author.id, { id: `page_${s}_${tail}`, title: `同刻页${s}`, createdAt: at });
    }

    const { ids, pages } = await collectAll({ q: `同刻页${s}`, limit: 1 });

    // 回归：游标只带 createdAt 时，第 2 页会重复第 1 条，最后一条永远取不到
    expect(pages).toBe(3);
    expect(ids).toEqual([`page_${s}_c`, `page_${s}_b`, `page_${s}_a`]);
  });

  it("换关键词后旧游标作废，不会拿另一套结果集的中间继续翻页", async () => {
    const author = await seedUser(prisma!);
    const s = suffix();
    const alphaNew = await makeVideo(author.id, {
      title: `换词${s}甲`,
      createdAt: new Date("2026-07-02T00:00:00.000Z"),
    });
    const alphaOld = await makeVideo(author.id, {
      title: `换词${s}甲`,
      createdAt: new Date("2026-07-01T00:00:00.000Z"),
    });
    const betaOnly = await makeVideo(author.id, {
      title: `换词${s}乙`,
      createdAt: new Date("2026-07-03T00:00:00.000Z"),
    });

    const first = await search!.getSearchResults({ q: `换词${s}甲`, limit: 1 });
    expect(first.items.map((item) => item.id)).toEqual([alphaNew.id]);
    expect(first.nextCursor).not.toBeNull();

    // 回归：decodeCursor 不校验关键词时，这里会用甲的游标过滤乙的结果，返回空页
    const mismatched = await search!.getSearchResults({
      q: `换词${s}乙`,
      cursor: first.nextCursor,
      limit: 1,
    });
    expect(mismatched.items.map((item) => item.id)).toEqual([betaOnly.id]);
    // 甲的旧页仍可继续取到第二条
    const second = await search!.getSearchResults({
      q: `换词${s}甲`,
      cursor: first.nextCursor,
      limit: 1,
    });
    expect(second.items.map((item) => item.id)).toEqual([alphaOld.id]);
  });
});

describe.skipIf(!db)("搜索路由", () => {
  it("未登录返回 401", async () => {
    const res = await callRoute("http://localhost/api/search?q=test");
    expect(res.status).toBe(401);
  });

  it("关键词与标签都为空时直接返回空页", async () => {
    const viewer = await seedUser(prisma!);
    setViewer(viewer);

    const res = await callRoute("http://localhost/api/search");
    expect(res.status).toBe(200);
    const page = (await res.json()) as Page;
    expect(page).toEqual({ items: [], nextCursor: null });

    const tagsOnly = await callRoute("http://localhost/api/search?tag=missing-tag");
    expect(tagsOnly.status).toBe(200);
    expect(await tagsOnly.json()).toEqual({ items: [], nextCursor: null });
  });

  it("sort=relevance/views 被忽略，顺序始终按时间倒序", async () => {
    const viewer = await seedUser(prisma!);
    setViewer(viewer);
    const author = await seedUser(prisma!);
    const s = suffix();

    const old = await makeVideo(author.id, {
      title: `排序路由${s}`,
      createdAt: new Date("2026-08-01T00:00:00.000Z"),
    });
    const fresh = await makeVideo(author.id, {
      title: `排序路由${s}`,
      createdAt: new Date("2026-08-02T00:00:00.000Z"),
    });
    await prisma!.video.update({ where: { id: old.id }, data: { viewCount: 9999 } });

    const baseline = (await (await callRoute(`http://localhost/api/search?q=${encodeURIComponent(`排序路由${s}`)}`)).json()) as Page;
    expect(baseline.items.map((item) => item.id)).toEqual([fresh.id, old.id]);

    for (const sort of ["relevance", "views", "newest"]) {
      const res = await callRoute(
        `http://localhost/api/search?q=${encodeURIComponent(`排序路由${s}`)}&sort=${sort}`,
      );
      expect(res.status).toBe(200);
      const page = (await res.json()) as Page;
      // 回归：有人把 sort 参数接回查询层时，views 会把这批数据反过来
      expect(page.items.map((item) => item.id)).toEqual([fresh.id, old.id]);
    }
  });
});

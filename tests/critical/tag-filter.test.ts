import { afterAll, describe, expect, it } from "vitest";
import { MAX_TAG_FILTERS, applyTagState, parseTagState } from "@/lib/tags";
import { seedUser, seedVideo, startTempDatabase, type TempDb } from "./helpers/temp-db";

/**
 * 标签筛选契约：tagMode=all / any 的集合关系，以及切换筛选后游标必须重置。
 *
 * 参数层是纯函数（无数据库，始终运行）；集合关系用真实 PostgreSQL 临时库跑 getFeed。
 *
 * 防的回归：
 * - all 与 any 写反：多标签从「收窄」变成「并集」（或反过来），用户筛出来的结果完全不对；
 * - 标签去重/上限丢了：重复 tag 参数会让 SQL 条件重复，超过 8 个时查询退化；
 * - 切换筛选没删 cursor：旧游标带着新条件翻页，第一页直接从中间开始，漏掉整段结果。
 */

describe("标签参数解析与写回（纯函数）", () => {
  it("重复 tag 参数与逗号分隔合并去重，tagMode=any 生效", () => {
    const state = parseTagState(new URLSearchParams("tag=alpha&tag=beta&tags=beta,gamma&tagMode=any"));

    expect(state).toEqual({ tags: ["alpha", "beta", "gamma"], tagMode: "any" });
  });

  it("只认小写 any；其他取值一律按 all（同时满足）", () => {
    // 回归：把 tagMode 默认值改成 any，多标签筛选会从交集变成并集
    expect(parseTagState(new URLSearchParams("tag=alpha&tag=beta")).tagMode).toBe("all");
    expect(parseTagState(new URLSearchParams("tag=alpha&tag=beta&tagMode=ANY")).tagMode).toBe("all");
    expect(parseTagState(new URLSearchParams("tag=alpha&tag=beta&tagMode=all")).tagMode).toBe("all");
  });

  it("最多保留 8 个标签，超出部分丢弃", () => {
    const params = new URLSearchParams();
    for (let i = 0; i < 12; i += 1) params.append("tag", `t${i}`);

    const state = parseTagState(params);
    expect(state.tags).toHaveLength(MAX_TAG_FILTERS);
    expect(state.tags[0]).toBe("t0");
    expect(state.tags).not.toContain(`t${MAX_TAG_FILTERS}`);
  });

  it("写回筛选条件时清掉旧 tag、旧 tagMode 与游标", () => {
    const params = new URLSearchParams("tag=old&tagMode=any&cursor=stale-cursor&limit=20");

    const next = applyTagState(params, { tags: ["alpha", "beta"], tagMode: "all" });

    // 回归：不删 cursor 时，翻页会从旧结果集的中间继续，导致漏行
    expect(next.get("cursor")).toBeNull();
    expect(next.getAll("tag")).toEqual(["alpha", "beta"]);
    expect(next.get("tagMode")).toBeNull();
    expect(next.get("limit")).toBe("20");
  });

  it("切到 any 时写 tagMode=any，且同样重置游标", () => {
    const params = new URLSearchParams("tag=alpha&cursor=stale");

    const next = applyTagState(params, { tags: ["alpha", "beta"], tagMode: "any" });

    expect(next.get("tagMode")).toBe("any");
    expect(next.get("cursor")).toBeNull();
    expect(next.getAll("tag")).toEqual(["alpha", "beta"]);
  });
});

const started = await startTempDatabase("cindow_tag_filter");
if (!started.ok) console.warn(`[tag-filter] 跳过数据库用例：${started.reason}`);

const db: TempDb | null = started.ok ? started.db : null;
const prisma = db?.prisma;
const getFeed = db
  ? (await import("@/lib/queries")).getFeed
  : null;

afterAll(async () => {
  await db?.drop();
});

type FeedOptions = {
  tags?: string[];
  tagMode?: "all" | "any";
  cursor?: string | null;
  limit?: number;
};

async function idsOf(options: FeedOptions): Promise<Set<string>> {
  const result = await getFeed!(options);
  return new Set(result.items.map((item) => item.id));
}

describe.skipIf(!db)("getFeed 标签集合关系（真实数据库）", () => {
  // 每次调用换一套 slug，避免同一文件内多次播种撞 Tag 的 slug 唯一索引
  async function seedTaggedVideos(suffix: string) {
    const author = await seedUser(prisma!);
    const alpha = await prisma!.tag.create({ data: { name: `alpha-${suffix}`, slug: `alpha-${suffix}` } });
    const beta = await prisma!.tag.create({ data: { name: `beta-${suffix}`, slug: `beta-${suffix}` } });
    const gamma = await prisma!.tag.create({ data: { name: `gamma-${suffix}`, slug: `gamma-${suffix}` } });

    async function videoWith(title: string, tagIds: string[]) {
      const video = await seedVideo(prisma!, author.id, { title });
      for (const tagId of tagIds) {
        await prisma!.videoTag.create({ data: { videoId: video.id, tagId } });
      }
      return video;
    }

    const both = await videoWith("alpha+beta", [alpha.id, beta.id]);
    const alphaOnly = await videoWith("仅 alpha", [alpha.id]);
    const betaOnly = await videoWith("仅 beta", [beta.id]);
    const all = await videoWith("alpha+beta+gamma", [alpha.id, beta.id, gamma.id]);

    return { both, alphaOnly, betaOnly, all, alpha: alpha.slug, beta: beta.slug };
  }

  it("tagMode=all 是交集：只返回同时带 alpha 和 beta 的视频", async () => {
    const { both, alphaOnly, betaOnly, all, alpha, beta } = await seedTaggedVideos("all");

    const ids = await idsOf({ tags: [alpha, beta], tagMode: "all", limit: 20 });

    // 回归：把 all 当 any 处理时，alphaOnly / betaOnly 会混进来
    expect(ids).toEqual(new Set([both.id, all.id]));
    expect(ids.has(alphaOnly.id)).toBe(false);
    expect(ids.has(betaOnly.id)).toBe(false);
  });

  it("tagMode=any 是并集：命中任意一个标签都返回", async () => {
    const { both, alphaOnly, betaOnly, all, alpha, beta } = await seedTaggedVideos("any");

    const ids = await idsOf({ tags: [alpha, beta], tagMode: "any", limit: 20 });

    // 回归：把 any 当 all 处理时，这里只剩 both / all
    expect(ids).toEqual(new Set([both.id, alphaOnly.id, betaOnly.id, all.id]));
  });

  it("单标签筛选与 all 语义一致；不存在的标签返回空集", async () => {
    const { both, alphaOnly, all, alpha, beta } = await seedTaggedVideos("single");

    expect(await idsOf({ tags: [alpha], tagMode: "all", limit: 20 })).toEqual(
      new Set([both.id, alphaOnly.id, all.id]),
    );
    expect(await idsOf({ tags: [alpha], tagMode: "any", limit: 20 })).toEqual(
      new Set([both.id, alphaOnly.id, all.id]),
    );
    expect(
      await idsOf({ tags: [alpha, "missing-tag"], tagMode: "all", limit: 20 }),
    ).toEqual(new Set());
    expect((await idsOf({ tags: ["missing-tag"], tagMode: "any", limit: 20 })).size).toBe(0);
    // 未参与筛选的标签不影响结果计数：带 beta 的是 both / betaOnly / all
    expect((await idsOf({ tags: [beta], tagMode: "all", limit: 20 })).size).toBe(3);
  });
});

import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { seedUser, seedVideo, startTempDatabase, type TempDb } from "./helpers/temp-db";
import { DanmakuFeed } from "@/components/danmaku/feed";
import {
  DanmakuLaneBoard,
  isSeekJump,
  planTick,
  selectDueItems,
} from "@/components/danmaku/engine";
import type { DanmakuItem } from "@/lib/danmaku";

/**
 * 弹幕的两层契约：
 * 1. 纯调度逻辑（不依赖 DOM/数据库）：seek 判定、时间窗取样、轨道避让；
 * 2. 接口契约（真实 PostgreSQL 临时库）：未登录被拒、发送后能按窗口拉到、
 *    窗口外不强塞、频率限制、长度/时间点校验、只能删自己的。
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

function item(overrides: Partial<DanmakuItem> & { id: string; timeSec: number }): DanmakuItem {
  return {
    content: overrides.id,
    color: "#ffffff",
    mode: "scroll",
    fontSize: 24,
    ...overrides,
  };
}

describe("弹幕调度纯逻辑", () => {
  it("seek 判定：正常推进不算，前后大幅跳变算", () => {
    expect(isSeekJump(null, 12)).toBe(false);
    expect(isSeekJump(10, 10.4)).toBe(false);
    expect(isSeekJump(10, 10.6)).toBe(false);
    expect(isSeekJump(10, 25)).toBe(true);
    expect(isSeekJump(25, 2)).toBe(true);
  });

  it("seek 后重建：只从新位置往后取样，不补播跳过的区间", () => {
    const forward = planTick(10, 40, true, false);
    expect(forward.seek).toBe(true);
    expect(forward.spawn).toBe(true);
    // 从 40 秒附近取，而不是从 10 秒一路取到 40 秒
    expect(forward.from).toBeCloseTo(39.95, 5);
    expect(forward.to).toBeCloseTo(40.15, 5);

    const normal = planTick(10, 10.2, true, false);
    expect(normal.seek).toBe(false);
    expect(normal.from).toBeCloseTo(9.95, 5);
    expect(normal.to).toBeCloseTo(10.35, 5);

    // 暂停：没有新事件不投放；刚发送（force）仍取样，保证本地立刻可见
    expect(planTick(10, 10, false, false)).toMatchObject({ spawn: false });
    expect(planTick(10, 10, false, true)).toMatchObject({ spawn: true, seek: false });
  });

  it("时间窗取样：窗外与已上屏的条目都不再返回，且有单次上限", () => {
    const candidates = [item({ id: "a", timeSec: 1 }), item({ id: "b", timeSec: 5 }), item({ id: "c", timeSec: 10 })];
    const seen = new Set(["b"]);

    expect(selectDueItems(candidates, seen, 0, 6).map((d) => d.id)).toEqual(["a"]);
    expect(selectDueItems(candidates, new Set(), 0, 6).map((d) => d.id)).toEqual(["a", "b"]);
    expect(selectDueItems(candidates, new Set(), 6, 11).map((d) => d.id)).toEqual(["c"]);
    expect(selectDueItems(candidates, new Set(), 0, 20, 2)).toHaveLength(2);
  });

  it("滚动轨道：先填满再看占用时间复用，全忙时丢弃而不是重叠", () => {
    const board = new DanmakuLaneBoard(2, 1);
    // 速度 = (800 + 100) / 8 = 112.5 px/s，100px 文本约占用 0.889s
    expect(board.takeScroll(0, 100, 800, 8)).toBe(0);
    expect(board.takeScroll(0, 100, 800, 8)).toBe(1);
    expect(board.takeScroll(0, 100, 800, 8)).toBeNull();
    // 同一时刻放行会重叠，但 1 秒后第一条的尾巴已经完全进屏
    expect(board.takeScroll(1, 100, 800, 8)).toBe(0);
  });

  it("顶部/底部固定弹幕按停留时长占位，过时后复用", () => {
    const board = new DanmakuLaneBoard(3, 1);
    expect(board.takeFixed("top", 0)).toBe(0);
    expect(board.takeFixed("top", 1)).toBeNull();
    expect(board.takeFixed("top", 4.1)).toBe(0);
    expect(board.takeFixed("bottom", 0)).toBe(0);
  });

  it("分段缓存：只取当前段前后各一段，边界条目只出现一次", async () => {
    const calls: Array<[number, number]> = [];
    const all = [
      item({ id: "a", timeSec: 1 }),
      item({ id: "c", timeSec: 29.5 }),
      item({ id: "b", timeSec: 30 }),
    ];
    const feed = new DanmakuFeed(async (from, to) => {
      calls.push([from, to]);
      return all.filter((entry) => entry.timeSec >= from && entry.timeSec <= to);
    });

    feed.ensureAround(15);
    await flush();

    expect(calls).toEqual([
      [0, 30],
      [30, 60],
    ]);
    expect(feed.cachedSegments()).toEqual([0, 1]);
    expect(feed.query(0, 30).map((entry) => entry.id)).toEqual(["a", "c"]);
    expect(feed.query(29, 31).map((entry) => entry.id)).toEqual(["c", "b"]);
    // 时间窗外的区间不应该被返回
    expect(feed.query(31, 60)).toEqual([]);
  });

  it("本地发送立刻可见，删除后从查询里消失", async () => {
    const feed = new DanmakuFeed(async () => []);
    feed.insertLocal(item({ id: "local", timeSec: 12 }));
    expect(feed.query(11, 13).map((entry) => entry.id)).toEqual(["local"]);

    feed.remove("local");
    expect(feed.query(11, 13)).toEqual([]);
    // 渲染层靠 isDeleted 撤掉已经飞在屏上的条目
    expect(feed.isDeleted("local")).toBe(true);
    expect(feed.isDeleted("other")).toBe(false);
  });
});

async function flush() {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
}

const started = await startTempDatabase("cindow_danmaku");
if (!started.ok) console.warn(`[danmaku] 跳过数据库用例：${started.reason}`);

const db: TempDb | null = started.ok ? started.db : null;
const prisma = db?.prisma;

const route = db ? await import("@/app/api/danmaku/route") : null;
const deleteRoute = db ? await import("@/app/api/danmaku/[id]/route") : null;

afterAll(async () => {
  await db?.drop();
});

beforeEach(() => {
  auth.current = null;
});

function setViewer(user: { id: string; username: string; displayName: string; role?: string }) {
  auth.current = {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    avatarUrl: null,
    role: user.role ?? "USER",
  };
}

function post(body: Record<string, unknown>) {
  return new Request("http://localhost/api/danmaku", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function get(query: string) {
  return new Request(`http://localhost/api/danmaku?${query}`);
}

async function json<T = Record<string, unknown>>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

describe.skipIf(!db)("弹幕接口契约", () => {
  it("未登录：拉取与发送都返回 401", async () => {
    const author = await seedUser(prisma!);
    const video = await seedVideo(prisma!, author.id);

    const list = await route!.GET(get(`videoId=${video.id}`));
    expect(list.status).toBe(401);

    const send = await route!.POST(post({ videoId: video.id, content: "hi", timeSec: 1 }));
    expect(send.status).toBe(401);
  });

  it("发送后能在对应时间窗拉到，窗口外不返回", async () => {
    const author = await seedUser(prisma!);
    const video = await seedVideo(prisma!, author.id, { durationSec: 120 });
    setViewer(author);

    const sent = await route!.POST(post({ videoId: video.id, content: "第一发", timeSec: 12.5 }));
    expect(sent.status).toBe(201);
    const created = (await json<{ item: DanmakuItem }>(sent)).item;
    expect(created).toMatchObject({ content: "第一发", timeSec: 12.5, color: "#ffffff", mode: "scroll" });

    const hit = await route!.GET(get(`videoId=${video.id}&from=0&to=30`));
    expect(hit.status).toBe(200);
    expect((await json<{ items: DanmakuItem[] }>(hit)).items.map((entry) => entry.id)).toEqual([created.id]);

    // 回归：窗口外不能把远处弹幕强塞进来
    const miss = await route!.GET(get(`videoId=${video.id}&from=60&to=90`));
    expect((await json<{ items: DanmakuItem[] }>(miss)).items).toEqual([]);

    const videoRow = await prisma!.video.findUniqueOrThrow({
      where: { id: video.id },
      select: { danmakuCount: true },
    });
    expect(videoRow.danmakuCount).toBe(1);
  });

  it("频率限制：2 秒内第二条返回 429，并带 Retry-After", async () => {
    const author = await seedUser(prisma!);
    const video = await seedVideo(prisma!, author.id, { durationSec: 120 });
    setViewer(author);

    const first = await route!.POST(post({ videoId: video.id, content: "一", timeSec: 1 }));
    expect(first.status).toBe(201);

    const second = await route!.POST(post({ videoId: video.id, content: "二", timeSec: 2 }));
    expect(second.status).toBe(429);
    expect(second.headers.get("Retry-After")).toBe("2");
    expect(await json(second)).toMatchObject({ error: { code: "RATE_LIMITED" } });

    expect(await prisma!.danmaku.count({ where: { videoId: video.id } })).toBe(1);
  });

  it("校验：空内容 / 超长 / 超出时长都拒绝，色板外颜色回落白色", async () => {
    const author = await seedUser(prisma!);
    const video = await seedVideo(prisma!, author.id, { durationSec: 60 });
    setViewer(author);

    expect((await route!.POST(post({ videoId: video.id, content: "   ", timeSec: 1 }))).status).toBe(400);
    expect(
      (await route!.POST(post({ videoId: video.id, content: "字".repeat(51), timeSec: 1 }))).status,
    ).toBe(400);
    expect((await route!.POST(post({ videoId: video.id, content: "越界", timeSec: 61 }))).status).toBe(400);
    expect((await route!.POST(post({ videoId: video.id, content: "负数", timeSec: -1 }))).status).toBe(400);

    const oddColor = await route!.POST(
      post({ videoId: video.id, content: "红字", timeSec: 3, color: "#ff0000", mode: "unknown" }),
    );
    expect(oddColor.status).toBe(201);
    expect((await json<{ item: DanmakuItem }>(oddColor)).item).toMatchObject({
      color: "#ffffff",
      mode: "scroll",
    });
  });

  it("删除：只能删自己的，删除后行消失且计数回落", async () => {
    const author = await seedUser(prisma!);
    const stranger = await seedUser(prisma!);
    const video = await seedVideo(prisma!, author.id, { durationSec: 120 });
    setViewer(author);

    const sent = await route!.POST(post({ videoId: video.id, content: "待删", timeSec: 5 }));
    const created = (await json<{ item: DanmakuItem }>(sent)).item;

    setViewer(stranger);
    const forbidden = await deleteRoute!.DELETE(
      new Request(`http://localhost/api/danmaku/${created.id}`, { method: "DELETE" }),
      { params: Promise.resolve({ id: created.id }) },
    );
    expect(forbidden.status).toBe(403);
    expect(await prisma!.danmaku.findUnique({ where: { id: created.id } })).not.toBeNull();

    setViewer(author);
    const removed = await deleteRoute!.DELETE(
      new Request(`http://localhost/api/danmaku/${created.id}`, { method: "DELETE" }),
      { params: Promise.resolve({ id: created.id }) },
    );
    expect(removed.status).toBe(200);
    expect(await json(removed)).toMatchObject({ id: created.id, deleted: true, videoId: video.id });

    expect(await prisma!.danmaku.findUnique({ where: { id: created.id } })).toBeNull();
    const videoRow = await prisma!.video.findUniqueOrThrow({
      where: { id: video.id },
      select: { danmakuCount: true },
    });
    expect(videoRow.danmakuCount).toBe(0);
  });
});

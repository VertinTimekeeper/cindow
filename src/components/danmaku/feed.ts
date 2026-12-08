import { DANMAKU_SEGMENT_SEC, type DanmakuItem } from "@/lib/danmaku";

/**
 * 弹幕分段缓存：播放器只预取当前时间点前后各一段（每段 30 秒），
 * 时间窗外的段直接淘汰，永远不会把整部片的弹幕都放在内存里。
 *
 * 同一个 videoId 在模块级共享一个实例，渲染层与发送框因此不需要互相传引用：
 * 发送成功后 insertLocal()，渲染层的订阅回调会立刻把新弹幕纳入调度。
 */

const MAX_CACHED_SEGMENTS = 5;
const RETRY_COOLDOWN_MS = 5_000;
const REGISTRY_LIMIT = 8;

type SegmentFetcher = (from: number, to: number) => Promise<DanmakuItem[]>;

export class DanmakuFeed {
  private readonly segments = new Map<number, DanmakuItem[]>();
  private readonly local = new Map<string, DanmakuItem>();
  private readonly inflight = new Set<number>();
  private readonly failedAt = new Map<number, number>();
  /** 已删除的 id：分段可能已被淘汰，渲染层要单独靠这份记录撤掉在屏条目 */
  private readonly deleted = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private revision = 0;

  constructor(private readonly fetcher: SegmentFetcher) {}

  getRevision(): number {
    return this.revision;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** 该时间点所在的分段序号（段长 DANMAKU_SEGMENT_SEC） */
  segmentIndex(timeSec: number): number {
    return Math.max(0, Math.floor(timeSec / DANMAKU_SEGMENT_SEC));
  }

  /** 让当前段与前后各一段进入缓存；离开时间窗的段被淘汰 */
  ensureAround(timeSec: number): void {
    const index = this.segmentIndex(timeSec);
    for (const candidate of [index - 1, index, index + 1]) {
      if (candidate >= 0) void this.load(candidate);
    }
    this.evict(index);
  }

  /** 查询 [from, to) 内的弹幕，用于「只投放时间窗内的条目」 */
  query(from: number, to: number): DanmakuItem[] {
    if (!(to > from)) return [];

    const seen = new Set<string>();
    const result: DanmakuItem[] = [];
    const start = this.segmentIndex(from);
    // to 恰好落在段边界时不要多扫下一段
    const end = this.segmentIndex(Math.max(from, to - 1e-6));

    for (let index = start; index <= end; index += 1) {
      for (const item of this.segments.get(index) ?? []) {
        if (item.timeSec < from || item.timeSec >= to || seen.has(item.id)) continue;
        seen.add(item.id);
        result.push(item);
      }
    }
    // 本地刚发送、可能还没落进任何已加载分段的弹幕
    for (const item of this.local.values()) {
      if (item.timeSec < from || item.timeSec >= to || seen.has(item.id)) continue;
      seen.add(item.id);
      result.push(item);
    }

    result.sort((a, b) => a.timeSec - b.timeSec || a.id.localeCompare(b.id));
    return result;
  }

  /** 发送成功后立刻进入本地缓存，不依赖下一次分段请求 */
  insertLocal(item: DanmakuItem): void {
    this.local.set(item.id, item);
    this.emit();
  }

  remove(id: string): void {
    this.deleted.add(id);
    this.local.delete(id);
    for (const items of this.segments.values()) {
      const index = items.findIndex((item) => item.id === id);
      if (index >= 0) items.splice(index, 1);
    }
    // 即使缓存里已经没有这条（分段被淘汰），也要通知渲染层撤掉正在飞的条目
    this.emit();
  }

  isDeleted(id: string): boolean {
    return this.deleted.has(id);
  }

  dispose(): void {
    this.listeners.clear();
    this.segments.clear();
    this.local.clear();
    this.inflight.clear();
    this.failedAt.clear();
    this.deleted.clear();
  }

  private load(index: number): void {
    if (this.segments.has(index) || this.inflight.has(index)) return;
    const failedAt = this.failedAt.get(index);
    if (failedAt !== undefined && Date.now() - failedAt < RETRY_COOLDOWN_MS) return;

    this.inflight.add(index);
    this.fetcher(index * DANMAKU_SEGMENT_SEC, (index + 1) * DANMAKU_SEGMENT_SEC)
      .then((items) => {
        // 服务端对 to 是闭区间，边界上的条目会被相邻两段各返回一次；
        // 按「条目所属段」过滤，保证同一条弹幕只存在一个段里。
        this.segments.set(
          index,
          items.filter((item) => this.segmentIndex(item.timeSec) === index),
        );
        this.failedAt.delete(index);
        this.emit();
      })
      .catch(() => {
        this.failedAt.set(index, Date.now());
      })
      .finally(() => {
        this.inflight.delete(index);
      });
  }

  private evict(center: number): void {
    if (this.segments.size <= MAX_CACHED_SEGMENTS) return;
    for (const index of this.segments.keys()) {
      if (this.segments.size <= MAX_CACHED_SEGMENTS) return;
      if (Math.abs(index - center) <= 1) continue;
      this.segments.delete(index);
      this.failedAt.delete(index);
    }
  }

  private emit(): void {
    this.revision += 1;
    for (const listener of this.listeners) listener();
  }

  /** 供调试/测试确认缓存状态 */
  cachedSegments(): number[] {
    return [...this.segments.keys()].sort((a, b) => a - b);
  }
}

const registry = new Map<string, DanmakuFeed>();

async function fetchSegment(videoId: string, from: number, to: number): Promise<DanmakuItem[]> {
  const params = new URLSearchParams({ videoId, from: String(from), to: String(to) });
  const res = await fetch(`/api/danmaku?${params.toString()}`, { cache: "no-store" });
  // 未登录/无权限时不再重试：这不是暂时性错误
  if (res.status === 401 || res.status === 403 || res.status === 404) return [];
  if (!res.ok) throw new Error(`danmaku segment ${res.status}`);

  const data = (await res.json()) as { items?: DanmakuItem[] };
  return Array.isArray(data.items) ? data.items : [];
}

/** 按 videoId 取共享的弹幕缓存；超出上限时淘汰最久未用的实例 */
export function getDanmakuFeed(videoId: string): DanmakuFeed {
  const existing = registry.get(videoId);
  if (existing) return existing;

  if (registry.size >= REGISTRY_LIMIT) {
    const oldest = registry.keys().next().value;
    if (oldest !== undefined) {
      registry.get(oldest)?.dispose();
      registry.delete(oldest);
    }
  }

  const feed = new DanmakuFeed((from, to) => fetchSegment(videoId, from, to));
  registry.set(videoId, feed);
  return feed;
}

/** 测试/登出时清空全部视频的弹幕缓存 */
export function resetDanmakuFeeds(): void {
  for (const feed of registry.values()) feed.dispose();
  registry.clear();
}

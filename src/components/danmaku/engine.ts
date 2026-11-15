import type { DanmakuItem } from "@/lib/danmaku";

/**
 * 弹幕调度的纯逻辑：seek 判定、时间窗内取样、轨道避让。
 * 与 DOM 无关，便于单测；DanmakuLayer 只负责把算出来的结果画上去。
 */

/** 滚动弹幕横穿屏幕的基准时长（秒），与 docs/ui-spec.md「8–12s」一致 */
export const DANMAKU_TRAVEL_SEC = 8;
/** 顶部/底部固定弹幕的停留时长（秒） */
export const DANMAKU_FIXED_HOLD_SEC = 4;
/** 单次推进最多上屏条数，避免拖动进度条后一次倒出整屏 */
export const DANMAKU_MAX_PER_TICK = 6;
/** 向前跳跃超过该秒数视为 seek（正常播放推进远小于此值） */
export const DANMAKU_SEEK_FORWARD_SEC = 1.5;
/** 向后跳跃超过该秒数视为 seek */
export const DANMAKU_SEEK_BACKWARD_SEC = 0.3;

/**
 * 判断两次时间点之间是否发生了 seek / 切清晰度回跳。
 * 正常播放时两次采样间隔内的推进很小；暂停时不变。
 */
export function isSeekJump(previous: number | null, next: number): boolean {
  if (previous === null || !Number.isFinite(previous) || !Number.isFinite(next)) return false;
  const delta = next - previous;
  return delta > DANMAKU_SEEK_FORWARD_SEC || delta < -DANMAKU_SEEK_BACKWARD_SEC;
}

/**
 * 一次推进的取样计划。
 * - seek 后 from 直接落在新位置附近，绝不把跳过的区间「补播」出来；
 * - 暂停且没有新事件（force=false）时不投放；
 * - 暂停时刚发送的弹幕（force=true）仍要取样，保证本地立刻可见。
 */
export type TickPlan = { seek: boolean; from: number; to: number; spawn: boolean };

export function planTick(
  previous: number | null,
  now: number,
  playing: boolean,
  force: boolean,
): TickPlan {
  const seek = isSeekJump(previous, now);
  if (!playing && !force) return { seek, from: now, to: now, spawn: false };

  const from = seek || previous === null || !playing ? now - 0.05 : Math.min(previous, now) - 0.05;
  const to = now + (playing ? 0.15 : 0.5);
  return { seek, from, to, spawn: true };
}

/**
 * 从候选里挑出还没上过屏、并且确实落在 [from, to) 的条目。
 * 时间窗外的条目不会被「强塞」——查询窗口本身就只覆盖眼前这一小段时间。
 */
export function selectDueItems(
  candidates: DanmakuItem[],
  seen: ReadonlySet<string>,
  from: number,
  to: number,
  limit = DANMAKU_MAX_PER_TICK,
): DanmakuItem[] {
  const due: DanmakuItem[] = [];
  for (const item of candidates) {
    if (due.length >= limit) break;
    if (seen.has(item.id)) continue;
    if (item.timeSec < from || item.timeSec >= to) continue;
    due.push(item);
  }
  return due;
}

/** 某种模式下可用的轨道数：至少 1 条，最多 max 条 */
export function laneCountFor(height: number, laneHeight: number, max: number): number {
  if (!(height > 0) || !(laneHeight > 0)) return 1;
  return Math.max(1, Math.min(max, Math.floor(height / laneHeight)));
}

/**
 * 轨道占用表。
 *
 * - 滚动弹幕同一轨道里，前一条的尾巴完全进入屏幕后，后一条才能出发；
 *   同速滚动下不会追尾，所以「自由时间 = 到达时间 + 文本宽度 / 速度」。
 * - 顶部/底部固定弹幕按停留时长占位。
 * - 全部轨道都忙时返回 null，由调用方丢弃这条（密度上限的自然实现）。
 * - guardSec 是给调用方补的「时间采样滞后」余量：渲染层拿到的 currentTime 通常比
 *   动画真正开始的时刻旧一两百毫秒，不留余量会让后一条提前放行、压到前一条尾部。
 */
export class DanmakuLaneBoard {
  private scrollFreeAt: number[];
  private readonly topFreeAt: number[];
  private readonly bottomFreeAt: number[];

  constructor(scrollLanes: number, fixedLanes: number) {
    const scrollCount = Math.max(1, Math.floor(scrollLanes));
    const fixedCount = Math.max(1, Math.floor(fixedLanes));
    this.scrollFreeAt = new Array<number>(scrollCount).fill(0);
    this.topFreeAt = new Array<number>(fixedCount).fill(0);
    this.bottomFreeAt = new Array<number>(fixedCount).fill(0);
  }

  get scrollLaneCount(): number {
    return this.scrollFreeAt.length;
  }

  get fixedLaneCount(): number {
    return this.topFreeAt.length;
  }

  reset(): void {
    this.scrollFreeAt.fill(0);
    this.topFreeAt.fill(0);
    this.bottomFreeAt.fill(0);
  }

  /** 返回可用轨道下标；没有空轨时返回 null */
  takeScroll(
    arriveAt: number,
    textWidth: number,
    viewWidth: number,
    travelSec: number,
    guardSec = 0,
  ): number | null {
    const safeTravel = Math.max(0.5, travelSec);
    const speed = Math.max(1, (viewWidth + Math.max(0, textWidth)) / safeTravel);
    const guard = Math.max(0, guardSec);
    const busyUntil = arriveAt + guard + Math.max(0, textWidth) / speed;
    const lane = firstFreeLane(this.scrollFreeAt, arriveAt);
    if (lane === null) return null;
    this.scrollFreeAt[lane] = busyUntil;
    return lane;
  }

  takeFixed(kind: "top" | "bottom", arriveAt: number, guardSec = 0): number | null {
    const lanes = kind === "top" ? this.topFreeAt : this.bottomFreeAt;
    const lane = firstFreeLane(lanes, arriveAt);
    if (lane === null) return null;
    lanes[lane] = arriveAt + Math.max(0, guardSec) + DANMAKU_FIXED_HOLD_SEC;
    return lane;
  }

  /**
   * 暂停时用户强发弹幕可能绕开时间表直接选一条视觉上还有空隙的轨道；
   * 这里把该轨道补记到时间表，恢复播放后不会立刻又塞一条进来。
   */
  reserveScroll(lane: number, until: number): void {
    if (lane < 0 || lane >= this.scrollFreeAt.length) return;
    this.scrollFreeAt[lane] = Math.max(this.scrollFreeAt[lane], until);
  }
}

function firstFreeLane(lanes: number[], time: number): number | null {
  for (let index = 0; index < lanes.length; index += 1) {
    if (lanes[index] <= time) return index;
  }
  return null;
}

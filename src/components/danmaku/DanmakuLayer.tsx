"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { DanmakuItem } from "@/lib/danmaku";
import { getDanmakuFeed, type DanmakuFeed } from "./feed";
import {
  DANMAKU_FIXED_HOLD_SEC,
  DANMAKU_MAX_PER_TICK,
  DANMAKU_TRAVEL_SEC,
  DanmakuLaneBoard,
  laneCountFor,
  planTick,
  selectDueItems,
} from "./engine";

/**
 * 独立弹幕渲染层（不依赖 Player.tsx 内部实现）。
 *
 * 挂载方式：由播放器把本组件绝对定位盖在视频上，并且只传「当前播放时间 + 容器尺寸」，
 * 组件自己负责分段拉取、时间窗调度、轨道避让与 seek 重建。完整契约见
 * src/components/danmaku/index.ts 与 docs/open-questions-danmaku.md。
 */

export type DanmakuLayerProps = {
  videoId: string;
  /** 当前播放时间（秒），直接来自 video.currentTime */
  currentTime: number;
  /** 是否正在播放：暂停时冻结在屏弹幕，不再投放新弹幕（刚发送的除外） */
  playing: boolean;
  /** 弹幕层可见区域尺寸（像素），由播放器测量容器后传入 */
  width: number;
  height: number;
  /** 总开关，默认开 */
  enabled?: boolean;
  /** 字号档位：小 / 中 / 大 */
  fontScale?: "sm" | "md" | "lg";
  /** 整层透明度 0–1，默认 0.9 */
  opacity?: number;
  /** 同时在屏上限，默认 24；达到上限后新弹幕丢弃而不是挤在一起 */
  maxOnScreen?: number;
  /** 播放倍速，滚动时长按 8s / rate 缩放，默认 1 */
  playbackRate?: number;
  /** 切换清晰度等需要强制清屏重建时改变这个 key */
  resetKey?: string | number;
  className?: string;
};

const FONT_SCALE: Record<NonNullable<DanmakuLayerProps["fontScale"]>, number> = {
  sm: 0.75,
  md: 1,
  lg: 1.25,
};
const BASE_FONT = 24;
const VERTICAL_PADDING = 8;
const TICK_MS = 120;
/**
 * 轨道占用余量（秒）。
 * currentTime 来自 timeupdate，通常比动画真正开始的时刻旧 200–350ms；
 * 不留余量时，后一条会在前一条尾巴还没完全进屏时就出发，看起来就是压字。
 */
const LANE_GUARD_SEC = 0.4;
/** 小窗口下优先保证滚动弹幕的轨道数，固定弹幕最多占 3 行 */
const MIN_SCROLL_LANES = 4;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function DanmakuLayer({
  videoId,
  currentTime,
  playing,
  width,
  height,
  enabled = true,
  fontScale = "md",
  opacity = 0.9,
  maxOnScreen = 24,
  playbackRate = 1,
  resetKey,
  className,
}: DanmakuLayerProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const feedRef = useRef<DanmakuFeed | null>(null);
  const boardRef = useRef<DanmakuLaneBoard | null>(null);
  const activeRef = useRef(new Map<HTMLElement, Animation>());
  const seenRef = useRef(new Set<string>());
  const lastTimeRef = useRef<number | null>(null);
  const currentTimeRef = useRef(currentTime);
  const playingRef = useRef(playing);
  const [revision, setRevision] = useState(0);

  // 渲染期间同步「最新值」给定时器读取，避免定时器闭包拿到旧时间
  currentTimeRef.current = currentTime;
  playingRef.current = playing;

  const fontSize = BASE_FONT * FONT_SCALE[fontScale];
  const laneHeight = Math.round(fontSize * 1.45);
  // 顶部/底部固定弹幕各占 fixedLanes 行，滚动弹幕从这些行下方开始，多留一行
  // 余量吸收行高与文字实际高度（1.2 倍行高）的差，避免边缘擦字。
  // 固定弹幕最多 3 行，但小窗优先保证滚动至少 4 行，避免 860×340 这类尺寸下
  // 六行固定区把滚动区挤到只剩两条轨道。
  const fixedLanes = clamp(
    Math.floor((height - (MIN_SCROLL_LANES + 1) * laneHeight) / (2 * laneHeight)),
    1,
    3,
  );
  const scrollLanes = laneCountFor(
    height - (fixedLanes * 2 + 1) * laneHeight,
    laneHeight,
    10,
  );

  const clearAll = useCallback(() => {
    for (const animation of activeRef.current.values()) {
      animation.cancel();
    }
    activeRef.current.clear();
    hostRef.current?.replaceChildren();
    boardRef.current?.reset();
    seenRef.current.clear();
    lastTimeRef.current = null;
  }, []);

  const spawn = useCallback(
    (item: DanmakuItem): boolean => {
      const host = hostRef.current;
      const board = boardRef.current;
      if (!host || !board || width <= 0 || height <= 0) return false;
      if (activeRef.current.size >= maxOnScreen) return false;

      const itemFontSize = Math.round(clamp(item.fontSize || BASE_FONT, 14, 30) * FONT_SCALE[fontScale]);
      const at = currentTimeRef.current;
      const rate = Math.max(0.25, playbackRate || 1);

      const span = document.createElement("span");
      span.textContent = item.content;
      span.dataset.danmakuId = item.id;
      span.dataset.danmakuMode = item.mode;
      span.style.position = "absolute";
      span.style.whiteSpace = "nowrap";
      span.style.willChange = "transform";
      span.style.pointerEvents = "none";
      span.style.fontSize = `${itemFontSize}px`;
      span.style.lineHeight = "1.2";
      span.style.fontWeight = "500";
      span.style.color = item.color || "#ffffff";
      span.style.textShadow = "0 1px 2px rgba(0,0,0,.85), 0 0 2px rgba(0,0,0,.55)";
      host.appendChild(span);

      const textWidth = Math.ceil(span.getBoundingClientRect().width);
      const animation =
        item.mode === "top" || item.mode === "bottom"
          ? spawnFixed(span, board, item.mode, at, laneHeight)
          : spawnScroll(
              span,
              host,
              board,
              at,
              textWidth,
              width,
              laneHeight,
              fixedLanes,
              scrollLanes,
              !playingRef.current,
            );

      if (!animation) {
        span.remove();
        return false;
      }

      // 倍速作用在动画本身：切倍速时在屏弹幕也跟着变快/变慢，而不是只影响新弹幕
      animation.playbackRate = rate;
      activeRef.current.set(span, animation);
      const release = () => {
        span.remove();
        activeRef.current.delete(span);
      };
      animation.onfinish = release;
      animation.oncancel = release;
      if (!playingRef.current) {
        // 暂停时发送的弹幕也要「立刻可见」：跳到动画前段再冻结，而不是停在屏幕外
        animation.currentTime = Math.min(600, Number(animation.effect?.getTiming().duration ?? 0) * 0.1);
        animation.pause();
      }
      return true;
    },
    [fixedLanes, fontScale, height, laneHeight, maxOnScreen, playbackRate, scrollLanes, width],
  );

  /**
   * 推进一帧：只有 playing 或 force（本地刚发/分段刚加载）时才投放。
   * 时间点大幅跳动视为 seek：清屏、重置轨道与已上屏记录，再从新位置重建。
   */
  const step = useCallback(
    (force: boolean) => {
      const feed = feedRef.current;
      if (!enabled || !feed) return;

      const now = currentTimeRef.current;
      feed.ensureAround(now);

      const previous = lastTimeRef.current;
      const plan = planTick(previous, now, playingRef.current, force);
      if (plan.seek) clearAll();
      lastTimeRef.current = now;
      if (!plan.spawn) return;

      const due = selectDueItems(
        feed.query(plan.from, plan.to),
        seenRef.current,
        plan.from,
        plan.to,
        DANMAKU_MAX_PER_TICK,
      );
      for (const item of due) {
        // 只有真的上屏才算「已经播过」：轨道全忙、尺寸未就绪时先不记，
        // 下一次推进还有机会补上，不会因为一次失败就永久吞掉这条。
        if (spawn(item)) seenRef.current.add(item.id);
      }
    },
    [clearAll, enabled, spawn],
  );

  // 分段缓存按 videoId 共享；切换视频时重新订阅并清屏
  useEffect(() => {
    const feed = getDanmakuFeed(videoId);
    feedRef.current = feed;
    const unsubscribe = feed.subscribe(() => setRevision((value) => value + 1));
    return () => {
      unsubscribe();
      feedRef.current = null;
    };
  }, [videoId]);

  // 尺寸或字号变化：轨道重新计算，旧动画按旧坐标画会错位，直接清屏
  useEffect(() => {
    boardRef.current = new DanmakuLaneBoard(scrollLanes, fixedLanes);
    clearAll();
  }, [clearAll, fixedLanes, fontScale, scrollLanes]);

  useEffect(() => {
    clearAll();
  }, [clearAll, resetKey, videoId]);

  useEffect(() => {
    if (!enabled) clearAll();
  }, [clearAll, enabled]);

  useEffect(() => {
    if (enabled) step(false);
  }, [currentTime, enabled, playing, step]);

  useEffect(() => {
    // 删除弹幕后缓存会立刻变化；已经飞在屏上的条目不会再次取样，
    // 需要在这里主动撤掉，否则要等动画走完才消失。
    const feed = feedRef.current;
    if (feed) {
      for (const [span, animation] of activeRef.current) {
        const id = span.dataset.danmakuId;
        if (!id || !feed.isDeleted(id)) continue;
        animation.cancel();
        span.remove();
        activeRef.current.delete(span);
      }
    }
    if (enabled && revision > 0) step(true);
  }, [enabled, revision, step]);

  useEffect(() => {
    if (!enabled) return;
    const timer = window.setInterval(() => step(false), TICK_MS);
    return () => window.clearInterval(timer);
  }, [enabled, step]);

  // 暂停冻结、继续播放时恢复（倍速由播放器自己调整，这里只同步在屏动画的速度）
  useEffect(() => {
    for (const animation of activeRef.current.values()) {
      if (playing) animation.play();
      else animation.pause();
    }
  }, [playing]);

  // 切倍速时在屏弹幕一起变速，而不是只有新弹幕按新速度走
  useEffect(() => {
    const rate = Math.max(0.25, playbackRate || 1);
    for (const animation of activeRef.current.values()) animation.playbackRate = rate;
  }, [playbackRate]);

  useEffect(() => () => clearAll(), [clearAll]);

  return (
    <div
      ref={hostRef}
      aria-hidden="true"
      data-danmaku-layer=""
      className={className}
      style={{
        position: "absolute",
        inset: 0,
        overflow: "hidden",
        pointerEvents: "none",
        opacity,
      }}
    />
  );
}

function spawnScroll(
  span: HTMLSpanElement,
  host: HTMLElement,
  board: DanmakuLaneBoard,
  arriveAt: number,
  textWidth: number,
  viewWidth: number,
  laneHeight: number,
  laneOffset: number,
  laneCount: number,
  allowPausedOverflow: boolean,
): Animation | null {
  // 所有滚动弹幕按同一速度推进（每视频秒 viewWidth / 8 像素），长文本按比例延长
  // 时长。如果统一用 8 秒，长文本的速度会更快，后发的长弹幕会追上先发的短弹幕。
  const speed = Math.max(1, viewWidth / DANMAKU_TRAVEL_SEC);
  const travelSec = (viewWidth + textWidth) / speed;
  let lane = board.takeScroll(arriveAt, textWidth, viewWidth, travelSec, LANE_GUARD_SEC);

  if (lane === null && allowPausedOverflow) {
    // 暂停时轨道时间表被冻结，全忙会让刚发送的弹幕永远不出现；
    // 此时按 DOM 实际位置找一条右端还有空隙的轨道，保证「发了就能看见」。
    lane = pickPausedLane(host, span, viewWidth, laneHeight, laneOffset, laneCount);
    if (lane !== null) {
      board.reserveScroll(lane, arriveAt + LANE_GUARD_SEC + textWidth / speed);
    }
  }
  if (lane === null) return null;

  span.style.top = `${VERTICAL_PADDING + (laneOffset + lane) * laneHeight}px`;
  span.style.left = "0";
  return span.animate(
    [
      { transform: `translateX(${viewWidth}px)` },
      { transform: `translateX(${-textWidth}px)` },
    ],
    { duration: travelSec * 1000, easing: "linear", fill: "forwards" },
  );
}

/**
 * 暂停时挑轨道：优先找右边缘已经完全进屏的轨道；都不满足时退而求其次，
 * 选当前最靠左（右侧空隙最大）的那条，避免完全发不出去。
 */
function pickPausedLane(
  host: HTMLElement,
  self: HTMLElement,
  viewWidth: number,
  laneHeight: number,
  laneOffset: number,
  laneCount: number,
): number | null {
  const hostLeft = host.getBoundingClientRect().left;
  let best: number | null = null;
  let bestRight = Number.POSITIVE_INFINITY;
  for (let lane = 0; lane < laneCount; lane += 1) {
    const top = `${VERTICAL_PADDING + (laneOffset + lane) * laneHeight}px`;
    let rightmost = Number.NEGATIVE_INFINITY;
    for (const child of host.children) {
      if (child === self || !(child instanceof HTMLElement)) continue;
      if (child.dataset.danmakuMode !== "scroll" || child.style.top !== top) continue;
      rightmost = Math.max(rightmost, child.getBoundingClientRect().right - hostLeft);
    }
    if (rightmost <= viewWidth - 8) return lane;
    if (rightmost < bestRight) {
      bestRight = rightmost;
      best = lane;
    }
  }
  return best;
}

function spawnFixed(
  span: HTMLSpanElement,
  board: DanmakuLaneBoard,
  mode: "top" | "bottom",
  arriveAt: number,
  laneHeight: number,
): Animation | null {
  const lane = board.takeFixed(mode, arriveAt, LANE_GUARD_SEC);
  if (lane === null) return null;

  span.style.left = "50%";
  const offset = `${VERTICAL_PADDING + lane * laneHeight}px`;
  if (mode === "top") span.style.top = offset;
  else span.style.bottom = offset;

  return span.animate(
    [
      { transform: "translateX(-50%)", opacity: 0 },
      { transform: "translateX(-50%)", opacity: 1, offset: 0.04 },
      { transform: "translateX(-50%)", opacity: 1, offset: 0.86 },
      { transform: "translateX(-50%)", opacity: 0 },
    ],
    { duration: DANMAKU_FIXED_HOLD_SEC * 1000, easing: "linear", fill: "forwards" },
  );
}

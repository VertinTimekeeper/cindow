/**
 * 弹幕的跨端共享口径：接口校验、时间窗分段、渲染配色都在这里定义，
 * 服务端 Route Handler 与客户端弹幕组件都从这里取，避免两套常量漂移。
 */

/** 单条弹幕最大字数（按 Unicode 码点计） */
export const DANMAKU_MAX_LENGTH = 50;
/** 客户端按这个秒数分段拉取，只保留当前段前后各一段 */
export const DANMAKU_SEGMENT_SEC = 30;
/** 单次请求最多覆盖 60 秒，避免一次拉全片 */
export const DANMAKU_MAX_WINDOW_SEC = 60;
/** 单次请求最多返回 500 条，超出请收窄时间窗 */
export const DANMAKU_SEGMENT_TAKE = 500;

/** 同一用户两条弹幕的最小间隔（毫秒） */
export const DANMAKU_MIN_INTERVAL_MS = 2_000;
/** 同一用户每分钟最多发送条数 */
export const DANMAKU_MAX_PER_MINUTE = 20;

export const DANMAKU_MODES = ["scroll", "top", "bottom"] as const;
export type DanmakuMode = (typeof DANMAKU_MODES)[number];

/**
 * 允许的弹幕颜色：白 / 金 / 浅青 / 浅粉（docs/ui-spec.md「播放页」）。
 * 只开放固定色板，拒绝任意十六进制，避免高饱和或与背景同色的滥用。
 */
export const DANMAKU_COLORS = ["#ffffff", "#ffd76e", "#9be7e3", "#ffb3c9"] as const;
export type DanmakuColor = (typeof DANMAKU_COLORS)[number];

export type DanmakuItem = {
  id: string;
  content: string;
  timeSec: number;
  color: string;
  mode: string;
  fontSize: number;
  userId?: string | null;
};

/** 按码点计长：emoji 与中文都算 1 个字，与输入框 maxLength 的口径一致 */
export function danmakuTextLength(text: string): number {
  return Array.from(text).length;
}

/** 返回规范化后的色值；不在固定色板内返回 null，由调用方决定拒绝还是回落默认色 */
export function normalizeDanmakuColor(value: unknown): DanmakuColor | null {
  if (typeof value !== "string") return null;
  const lower = value.trim().toLowerCase();
  return (DANMAKU_COLORS as readonly string[]).includes(lower) ? (lower as DanmakuColor) : null;
}

/** 未知模式一律回落 scroll，不因为模式写错而拒绝整条弹幕 */
export function normalizeDanmakuMode(value: unknown): DanmakuMode {
  return typeof value === "string" && (DANMAKU_MODES as readonly string[]).includes(value)
    ? (value as DanmakuMode)
    : "scroll";
}

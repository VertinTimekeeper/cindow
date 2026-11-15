/**
 * 跨设备续播：本地进度与服务端进度的合并规则。
 *
 * 这里只做纯计算（无 IO、无 React），便于单测；播放器负责读 localStorage、
 * 拿服务端进度（详情页由 getVideoDetail 的 viewerProgress 带下来），再把结果落成 seek。
 *
 * 规则（与 docs/decisions.md 第 51 行的裁决一致，不取最大进度）：
 * 1. 两份都有时，取 updatedAt 较新的一份；时间戳相同则偏向本地（同设备连续性）。
 * 2. 两份位置相差在容差内视为等价：直接用本地，不弹提示，避免为几秒差异打扰用户。
 * 3. 服务端胜出且位置与本地不同时，返回 showResumePrompt，让用户决定是否续播；
 *    用户忽略时就从 0 开始，不回写旧进度。
 * 4. 只有本地 / 只有服务端时直接用唯一的一份；只有服务端时同样给提示（典型换设备场景）。
 * 5. 胜出位置 ≤ 5 秒或已到片尾（duration - 8 以内）时视为没有有效续播点，从头播。
 *    片尾判定与 Player 原有的「saved < duration - 8」保持一致。
 *
 * 容差为什么是 5 秒：
 * - 本地进度每 5 秒最多写一次，5 秒正好是本地位置的保存精度；小于等于它时，
 *   两份记录在用户感知上就是同一个点，提示只会造成打扰。
 * - 服务端写入节流是 15 秒，但同一设备上服务端时间戳只会更旧（本地更频繁），
 *   所以「服务端更新」通常意味着另一台设备，差值一般远大于 5 秒，提示不会漏。
 *
 * 旧版本 localStorage 只有纯数字、没有时间戳：按「时间未知」处理（比任何服务端时间都旧），
 * 但位置差在容差内时仍按等价走本地，保证升级后同一台设备不会突然被提示。
 */

/** 位置差在多少秒以内视为「同一个点」，不提示 */
export const PROGRESS_EQUIVALENT_TOLERANCE_SEC = 5;
/** 小于等于这个秒数不续播（刚开头看了几秒，没有续播价值） */
export const MIN_RESUME_SEC = 5;
/** 距片尾多少秒以内不续播（避免一进来就结束） */
export const RESUME_END_MARGIN_SEC = 8;

export type ProgressPoint = {
  progressSec: number;
  /** 进度产生时间（毫秒）。null 表示旧版本本地记录没有时间戳。 */
  updatedAt: number | null;
};

export type ResumeReason =
  | "no-progress"
  | "local-only"
  | "server-only"
  | "equivalent"
  | "server-newer"
  | "local-newer"
  | "too-early"
  | "out-of-range";

export type ResumePlan = {
  /** 续播点来源；none 表示从头播 */
  source: "local" | "server" | "none";
  /** 建议的续播秒数，0 表示从头 */
  startAt: number;
  /** 是否展示「从上次位置继续」提示 */
  showResumePrompt: boolean;
  reason: ResumeReason;
};

export type ResumeInput = {
  local: ProgressPoint | null;
  server: ProgressPoint | null;
  /** 视频时长（秒），未知时传 null；未知时不做片尾判定 */
  durationSec?: number | null;
  toleranceSec?: number;
  minResumeSec?: number;
  endMarginSec?: number;
};

function normalize(point: ProgressPoint | null | undefined): ProgressPoint | null {
  if (!point) return null;
  const sec = Math.floor(point.progressSec);
  if (!Number.isFinite(sec) || sec < 0) return null;
  const at =
    typeof point.updatedAt === "number" && Number.isFinite(point.updatedAt) ? point.updatedAt : null;
  return { progressSec: sec, updatedAt: at };
}

/**
 * 解析 localStorage 里的本地进度。
 * 兼容两种格式：旧的纯数字（"123"）与新的 JSON（{"sec":123,"at":1699999999999}）。
 */
export function parseLocalProgress(raw: string | null | undefined): ProgressPoint | null {
  if (!raw) return null;
  const text = raw.trim();
  if (!text) return null;

  if (text.startsWith("{")) {
    try {
      const data = JSON.parse(text) as { sec?: unknown; at?: unknown };
      const sec = typeof data.sec === "number" ? data.sec : Number(data.sec);
      const at = typeof data.at === "number" ? data.at : Number(data.at);
      return normalize({ progressSec: sec, updatedAt: Number.isFinite(at) ? at : null });
    } catch {
      return null;
    }
  }

  return normalize({ progressSec: Number(text), updatedAt: null });
}

function finalize(
  plan: ResumePlan,
  durationSec: number | null | undefined,
  minResumeSec: number,
  endMarginSec: number,
): ResumePlan {
  if (plan.startAt <= minResumeSec) {
    return { source: "none", startAt: 0, showResumePrompt: false, reason: "too-early" };
  }
  if (
    typeof durationSec === "number" &&
    Number.isFinite(durationSec) &&
    durationSec > 0 &&
    plan.startAt >= durationSec - endMarginSec
  ) {
    // 越界或已接近片尾（含服务端记录的 95% 看完点）：从头播，避免一进来就结束
    return { source: "none", startAt: 0, showResumePrompt: false, reason: "out-of-range" };
  }
  return plan;
}

export function resolveResumePoint(input: ResumeInput): ResumePlan {
  const toleranceSec = Math.max(0, input.toleranceSec ?? PROGRESS_EQUIVALENT_TOLERANCE_SEC);
  const minResumeSec = Math.max(0, input.minResumeSec ?? MIN_RESUME_SEC);
  const endMarginSec = Math.max(0, input.endMarginSec ?? RESUME_END_MARGIN_SEC);

  const local = normalize(input.local);
  const server = normalize(input.server);

  if (!local && !server) {
    return { source: "none", startAt: 0, showResumePrompt: false, reason: "no-progress" };
  }

  if (!local) {
    return finalize(
      { source: "server", startAt: server!.progressSec, showResumePrompt: true, reason: "server-only" },
      input.durationSec,
      minResumeSec,
      endMarginSec,
    );
  }

  if (!server) {
    return finalize(
      { source: "local", startAt: local.progressSec, showResumePrompt: false, reason: "local-only" },
      input.durationSec,
      minResumeSec,
      endMarginSec,
    );
  }

  // 位置几乎一致：视为同一个点，静默用本地，不提示
  if (Math.abs(local.progressSec - server.progressSec) <= toleranceSec) {
    return finalize(
      { source: "local", startAt: local.progressSec, showResumePrompt: false, reason: "equivalent" },
      input.durationSec,
      minResumeSec,
      endMarginSec,
    );
  }

  // 时间未知的本地旧记录视为最旧；服务端有明确时间时它胜出
  const localAt = local.updatedAt ?? Number.NEGATIVE_INFINITY;
  const serverAt = server.updatedAt ?? Number.NEGATIVE_INFINITY;

  if (serverAt > localAt) {
    return finalize(
      { source: "server", startAt: server.progressSec, showResumePrompt: true, reason: "server-newer" },
      input.durationSec,
      minResumeSec,
      endMarginSec,
    );
  }

  return finalize(
    { source: "local", startAt: local.progressSec, showResumePrompt: false, reason: "local-newer" },
    input.durationSec,
    minResumeSec,
    endMarginSec,
  );
}

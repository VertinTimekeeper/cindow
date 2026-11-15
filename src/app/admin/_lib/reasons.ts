/**
 * 后台枚举与展示文案（只服务管理端，不放 src/lib 以免和写入侧契约混淆）。
 *
 * 两套枚举刻意分开，见 ui-spec §3.11：
 * - 下架原因（takedownReason）：copyright / violation / author_request / other，管理员下架必填。
 * - 举报原因（Report.reason）：copyright / illegal / sexual / violence / spam / other，
 *   由举报入口写入。写入侧接口（G11）尚未落地，这里只做展示映射；
 *   遇到未知值原样显示，不把前端映射当成契约。
 */

export const TAKEDOWN_REASONS = [
  { value: "copyright", label: "版权" },
  { value: "violation", label: "违规内容" },
  { value: "author_request", label: "作者请求" },
  { value: "other", label: "其他" },
] as const;

export type TakedownReason = (typeof TAKEDOWN_REASONS)[number]["value"];

export function isTakedownReason(value: unknown): value is TakedownReason {
  return typeof value === "string" && TAKEDOWN_REASONS.some((item) => item.value === value);
}

export function takedownReasonLabel(value: string | null | undefined): string {
  if (!value) return "未填写";
  return TAKEDOWN_REASONS.find((item) => item.value === value)?.label ?? value;
}

const REPORT_REASON_LABELS: Record<string, string> = {
  copyright: "版权侵权",
  illegal: "违法违规",
  sexual: "色情低俗",
  violence: "暴力血腥",
  spam: "垃圾广告",
  other: "其他",
};

/** 未知原因不隐藏、不改写语义：原样展示，方便管理员判断 */
export function reportReasonLabel(raw: string): string {
  return REPORT_REASON_LABELS[raw] ?? raw;
}

const REPORT_TARGET_LABELS: Record<string, string> = {
  video: "视频",
  comment: "评论",
  user: "用户",
};

export function reportTargetLabel(raw: string): string {
  return REPORT_TARGET_LABELS[raw] ?? raw;
}

const REPORT_STATUS_LABELS: Record<string, string> = {
  pending: "待处理",
  handled: "已处理",
  dismissed: "已忽略",
};

export function reportStatusLabel(raw: string): string {
  return REPORT_STATUS_LABELS[raw] ?? raw;
}

const VISIBILITY_LABELS: Record<string, string> = {
  public: "公开",
  unlisted: "不公开列表",
  private: "仅自己可见",
};

export function visibilityLabel(raw: string): string {
  return VISIBILITY_LABELS[raw] ?? raw;
}

import type { ReactNode } from "react";
import { Icon, type IconName } from "@/components/icons/Icon";

type Tone = "neutral" | "success" | "warn" | "danger" | "pink";

const TONE: Record<Tone, string> = {
  neutral: "bg-sunken text-ink-soft",
  success: "bg-accent-soft text-accent-strong",
  warn: "bg-warn-soft text-warn",
  danger: "bg-danger-soft text-danger",
  pink: "bg-pink-soft text-pink-strong",
};

/** 状态 pill 必须带文字，不能只靠颜色区分 */
export function StatusPill({
  tone = "neutral",
  icon,
  children,
}: {
  tone?: Tone;
  icon?: IconName;
  children: ReactNode;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${TONE[tone]}`}
    >
      {icon && <Icon name={icon} size={14} />}
      {children}
    </span>
  );
}

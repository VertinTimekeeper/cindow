import type { ReactNode } from "react";
import { Icon, type IconName } from "@/components/icons/Icon";

/**
 * 空态：虚线暖边 + 底部「两色微光」（青绿→胭脂，10%）+ 单条山水线稿（胭脂 16%）。
 * 传统元素只在内容下方、不承载文字，且 aria-hidden。
 */
export function EmptyState({
  title,
  hint,
  action,
  icon = "spark",
}: {
  title: string;
  hint?: string;
  action?: ReactNode;
  icon?: IconName;
}) {
  return (
    <div className="relative overflow-hidden rounded-[var(--radius-card)] border border-dashed border-line-strong bg-surface-soft px-6 pb-14 pt-12 text-center">
      <Icon name={icon} size={32} className="text-faint" />
      <p className="mt-3 font-serif text-base font-semibold text-ink">{title}</p>
      {hint && <p className="mx-auto mt-2 max-w-[420px] text-xs leading-relaxed text-muted">{hint}</p>}
      {action && <div className="mt-5 flex justify-center">{action}</div>}

      {/* 微光：渐变只做底部一条，不铺满、不垫文字 */}
      <span
        aria-hidden="true"
        className="g-soft pointer-events-none absolute inset-x-0 bottom-0 h-16 opacity-80"
        style={{ maskImage: "linear-gradient(to top, black, transparent)" }}
      />

      <svg
        aria-hidden="true"
        viewBox="0 0 600 60"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-12 w-full text-pink opacity-[0.16]"
      >
        <path d="M0 42c60-22 120-22 180 0s120 22 180 0 120-22 240 0v18H0Z" fill="currentColor" />
      </svg>
    </div>
  );
}

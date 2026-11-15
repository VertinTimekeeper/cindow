import type { ComponentPropsWithRef } from "react";

type Variant = "primary" | "secondary" | "ghost" | "danger";
type Size = "sm" | "md";

const VARIANT: Record<Variant, string> = {
  // hover / active 才铺渐变（见 globals.css .btn-primary）
  primary: "btn-primary",
  secondary:
    "border border-line-strong bg-surface text-ink-soft hover:border-accent hover:text-accent",
  ghost: "text-ink-soft hover:bg-surface-soft",
  // 危险按钮禁用渐变，保持实色
  danger: "bg-danger text-on-danger hover:opacity-90",
};

const SIZE: Record<Size, string> = {
  sm: "h-8 px-3 text-xs",
  md: "h-10 px-4 text-sm max-sm:min-h-11",
};

/** 统一按钮外观；Link 也用它，避免每个页面抄一遍类名 */
export function buttonClass(variant: Variant = "secondary", size: Size = "md", extra = "") {
  return [
    "inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition",
    "disabled:cursor-not-allowed disabled:opacity-50",
    VARIANT[variant],
    SIZE[size],
    extra,
  ]
    .filter(Boolean)
    .join(" ");
}

export function Button({
  variant = "secondary",
  size = "md",
  className = "",
  type = "button",
  ...props
}: ComponentPropsWithRef<"button"> & { variant?: Variant; size?: Size }) {
  return <button type={type} className={buttonClass(variant, size, className)} {...props} />;
}

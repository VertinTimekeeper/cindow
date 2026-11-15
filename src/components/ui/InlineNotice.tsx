import type { ReactNode } from "react";

type Tone = "info" | "success" | "warn" | "danger";

const TONE: Record<Tone, string> = {
  info: "border-line bg-surface-soft text-ink-soft",
  success: "border-accent/30 bg-accent-soft text-accent-strong",
  warn: "border-warn/30 bg-warn-soft text-warn",
  danger: "border-danger/30 bg-danger-soft text-danger",
};

export function InlineNotice({
  tone = "info",
  title,
  children,
}: {
  tone?: Tone;
  title?: string;
  children: ReactNode;
}) {
  return (
    <div className={`rounded-md border px-3.5 py-2.5 text-xs leading-relaxed ${TONE[tone]}`} role="note">
      {title && <p className="mb-0.5 text-sm font-medium">{title}</p>}
      {children}
    </div>
  );
}

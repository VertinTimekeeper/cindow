"use client";

import { useEffect, useRef, useState } from "react";
import { applyThemePref, readThemePref } from "./theme";
import type { ThemePref } from "./theme-script";

const OPTIONS: Array<{ value: ThemePref; label: string; hint: string }> = [
  { value: "system", label: "跟随系统", hint: "系统切换深浅色时自动跟随" },
  { value: "light", label: "浅色", hint: "宣纸白底，默认" },
  { value: "dark", label: "深色", hint: "暖墨底，夜里不刺眼" },
];

/** 主题预览：左右两半分别是纸白与暖墨 */
function Swatch({ value }: { value: ThemePref }) {
  if (value === "system") {
    return (
      <span
        aria-hidden="true"
        className="h-7 w-7 rounded-full border border-line-strong"
        style={{ background: "linear-gradient(90deg, #f5efe3 50%, #1e1b16 50%)" }}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className="h-7 w-7 rounded-full border border-line-strong"
      style={{ background: value === "dark" ? "#1e1b16" : "#f5efe3" }}
    />
  );
}

/**
 * 三态主题开关。偏好只存本机（localStorage），不走接口；
 * 点选后立刻改 <html data-theme>，不需要刷新。
 */
export function ThemeToggle() {
  const [pref, setPref] = useState<ThemePref>("system");
  const [ready, setReady] = useState(false);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    setPref(readThemePref());
    setReady(true);
  }, []);

  function choose(next: ThemePref) {
    setPref(next);
    applyThemePref(next);
  }

  // 单选组的标准键盘行为：Tab 只停在当前项，方向键在组内移动并立即选中
  const activeValue: ThemePref = ready ? pref : "system";

  function onOptionKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = OPTIONS.length - 1;
    let next: number | null = null;

    if (event.key === "ArrowRight" || event.key === "ArrowDown") next = index === last ? 0 : index + 1;
    else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = index === 0 ? last : index - 1;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = last;

    if (next === null) return;
    event.preventDefault();
    choose(OPTIONS[next].value);
    optionRefs.current[next]?.focus();
  }

  return (
    <div>
      <div role="radiogroup" aria-label="主题" className="grid gap-2 sm:grid-cols-3">
        {OPTIONS.map((option, index) => {
          const active = ready && pref === option.value;
          return (
            <button
              key={option.value}
              ref={(node) => {
                optionRefs.current[index] = node;
              }}
              type="button"
              role="radio"
              aria-checked={active}
              tabIndex={activeValue === option.value ? 0 : -1}
              onClick={() => choose(option.value)}
              onKeyDown={(event) => onOptionKeyDown(event, index)}
              className={`flex items-start gap-3 rounded-[var(--radius-card)] border p-3 text-left transition ${
                active
                  ? "border-accent bg-accent-soft"
                  : "border-line-strong bg-surface hover:border-accent"
              }`}
            >
              <Swatch value={option.value} />
              <span className="min-w-0">
                <span className={`block text-sm ${active ? "font-medium text-accent-strong" : "text-ink"}`}>
                  {option.label}
                </span>
                <span className="mt-0.5 block text-xs leading-relaxed text-muted">{option.hint}</span>
              </span>
            </button>
          );
        })}
      </div>

      <p className="mt-3 text-xs text-muted">
        {ready
          ? `当前偏好：${OPTIONS.find((o) => o.value === pref)?.label}。主题只保存在这台设备，换设备需要重新选。`
          : "正在读取本机偏好…"}
      </p>
    </div>
  );
}

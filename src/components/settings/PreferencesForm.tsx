"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiErrorMessage } from "@/lib/errors";
import { Button } from "@/components/ui/Button";
import { InlineNotice } from "@/components/ui/InlineNotice";

type Preferences = {
  historyEnabled: boolean;
  defaultQuality: "auto" | "720p" | "480p";
  autoplayNext: boolean;
  danmakuEnabled: boolean;
};

const QUALITY_LABEL: Record<Preferences["defaultQuality"], string> = {
  auto: "自动（按网络选择）",
  "720p": "720p",
  "480p": "480p",
};

/** 播放 / 隐私两个子页共用：只提交本页改动的字段 */
export function PreferencesForm({
  mode,
  initial,
}: {
  mode: "playback" | "privacy";
  initial: Preferences;
}) {
  const router = useRouter();
  const [prefs, setPrefs] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function patch(partial: Partial<Preferences>) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await fetch("/api/settings/preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(partial),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(apiErrorMessage(data, "保存失败，请稍后再试"));
        return;
      }
      setPrefs(data.preferences as Preferences);
      setMessage("已保存");
      router.refresh();
    } catch {
      setError("网络异常，请稍后再试");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <section className="rounded-[var(--radius-card)] border border-line bg-surface p-5">
        <h2 className="text-lg font-semibold">{mode === "playback" ? "播放偏好" : "隐私"}</h2>
        <p className="mt-1 text-xs text-muted">
          {mode === "playback"
            ? "这些设置只影响你自己的播放器，换设备后同样生效。"
            : "观看历史只对自己可见，管理员也不会在后台浏览你的历史。"}
        </p>

        <div className="mt-5 space-y-5">
          {mode === "playback" ? (
            <>
              <label className="flex flex-wrap items-center justify-between gap-3">
                <span>
                  <span className="block text-sm">默认清晰度</span>
                  <span className="mt-0.5 block text-xs text-muted">播放器打开时优先选择的档位</span>
                </span>
                <select
                  value={prefs.defaultQuality}
                  onChange={(e) =>
                    void patch({ defaultQuality: e.target.value as Preferences["defaultQuality"] })
                  }
                  disabled={busy}
                  className="h-10 rounded-md border border-line-strong bg-surface px-3 text-sm text-ink outline-none focus:border-accent"
                >
                  {(Object.keys(QUALITY_LABEL) as Array<Preferences["defaultQuality"]>).map((key) => (
                    <option key={key} value={key}>
                      {QUALITY_LABEL[key]}
                    </option>
                  ))}
                </select>
              </label>

              <Toggle
                label="自动连播"
                hint="一个视频结束后自动播放下一个推荐"
                checked={prefs.autoplayNext}
                disabled={busy}
                onChange={(v) => void patch({ autoplayNext: v })}
              />

              <Toggle
                label="默认开启弹幕"
                hint="进入播放页时先打开弹幕，可以随时在播放器里关掉"
                checked={prefs.danmakuEnabled}
                disabled={busy}
                onChange={(v) => void patch({ danmakuEnabled: v })}
              />
            </>
          ) : (
            <>
              <Toggle
                label="记录观看历史"
                hint="关闭后不再写入新记录，历史列表也会返回空；旧记录仍保留，重新打开后恢复显示"
                checked={prefs.historyEnabled}
                disabled={busy}
                onChange={(v) => void patch({ historyEnabled: v })}
              />

              {!prefs.historyEnabled && (
                <InlineNotice tone="warn" title="历史记录已关闭">
                  播放页仍然可以看视频，只是不会出现在「观看历史」，也不会参与「未看完」筛选。
                </InlineNotice>
              )}
            </>
          )}
        </div>

        {error && (
          <p className="mt-3 text-xs text-danger" role="alert">
            {error}
          </p>
        )}
        {message && (
          <p className="mt-3 text-xs text-accent" role="status">
            {message}
          </p>
        )}
      </section>
    </div>
  );
}

function Toggle({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-4">
      <span className="min-w-0">
        <span className="block text-sm">{label}</span>
        <span className="mt-0.5 block text-xs leading-relaxed text-muted">{hint}</span>
      </span>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-1 h-5 w-5 shrink-0 accent-[var(--color-accent)]"
      />
    </label>
  );
}

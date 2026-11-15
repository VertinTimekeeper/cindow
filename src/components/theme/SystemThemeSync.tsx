"use client";

import { useEffect } from "react";
import { applyThemePref, readThemePref } from "./theme";

/**
 * 只在「跟随系统」时响应系统深浅色切换，以及其它标签页改偏好（storage 事件）。
 * 不渲染任何东西。
 */
export function SystemThemeSync() {
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");

    const sync = () => {
      const pref = readThemePref();
      // system 偏好已经写进 localStorage，这里只重算 data-theme，不再回写
      applyThemePref(pref, false);
    };

    sync();
    media.addEventListener("change", sync);
    window.addEventListener("storage", sync);
    return () => {
      media.removeEventListener("change", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  return null;
}

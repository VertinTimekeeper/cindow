import { THEME_STORAGE_KEY, type ThemePref } from "./theme-script";

/** 读取本地偏好；非法值一律退回 system */
export function readThemePref(): ThemePref {
  try {
    const value = window.localStorage.getItem(THEME_STORAGE_KEY);
    return value === "light" || value === "dark" ? value : "system";
  } catch {
    return "system";
  }
}

export function systemPrefersDark(): boolean {
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

/** 写入偏好并立刻把解析后的主题贴到 <html> 上，不触发二次渲染 */
export function applyThemePref(pref: ThemePref, persist = true): void {
  if (persist) {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, pref);
    } catch {
      /* 隐私模式下写不进去，本次会话仍然生效 */
    }
  }
  const dark = pref === "dark" || (pref === "system" && systemPrefersDark());
  const root = document.documentElement;
  root.setAttribute("data-theme", dark ? "dark" : "light");
  root.style.colorScheme = dark ? "dark" : "light";
}

export const THEME_STORAGE_KEY = "cindow:theme";

export type ThemePref = "system" | "light" | "dark";

/**
 * 首屏防闪：这是唯一一段同步执行的脚本，放在 <head> 里、在浏览器首次绘制前
 * 把 data-theme 写成解析后的 light/dark，样式表加载时就已经是对的颜色。
 * 「跟随系统」不落成 data-theme="system"，而是当场解析成 light/dark，
 * 这样 CSS 只需要一套 html[data-theme="dark"] 覆盖，深色运行时不重复定义。
 */
export const THEME_INIT_SCRIPT = `(function(){try{var k="${THEME_STORAGE_KEY}";var p=localStorage.getItem(k);if(p!=="light"&&p!=="dark"){p="system"}var d=p==="dark"||(p==="system"&&window.matchMedia("(prefers-color-scheme: dark)").matches);var r=document.documentElement;r.setAttribute("data-theme",d?"dark":"light");r.style.colorScheme=d?"dark":"light"}catch(e){}})();`;

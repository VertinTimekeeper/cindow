/**
 * 把 User-Agent 折叠成人类可读的设备标签。
 * 只做粗粒度识别（浏览器 + 系统），不追求版本号：设置页只需要区分「哪台设备」。
 */

function browserOf(ua: string): string | null {
  // Edge 的 UA 同时含 Chrome/Safari，必须最先判断
  if (/\bEdg(?:e|A|iOS)?\//.test(ua)) return "Edge";
  if (/\bOPR\//.test(ua)) return "Opera";
  if (/\bCriOS\//.test(ua)) return "Chrome";
  if (/\bFxiOS\//.test(ua)) return "Firefox";
  if (/\bFirefox\//.test(ua)) return "Firefox";
  if (/\bChrome\//.test(ua)) return "Chrome";
  if (/\bSafari\//.test(ua)) return "Safari";
  return null;
}

function systemOf(ua: string): string | null {
  if (/\biPhone\b/.test(ua)) return "iPhone";
  if (/\biPad\b/.test(ua)) return "iPad";
  if (/\bAndroid\b/.test(ua)) return "Android";
  if (/\bWindows NT\b/.test(ua)) return "Windows";
  if (/\bCrOS\b/.test(ua)) return "ChromeOS";
  if (/\bMac OS X\b/.test(ua)) return "macOS";
  if (/\bLinux\b/.test(ua)) return "Linux";
  return null;
}

/** 空 UA 或识别不出来时返回「未知设备」，调用方直接展示即可 */
export function describeUserAgent(userAgent: string | null | undefined): string {
  const ua = userAgent?.trim();
  if (!ua) return "未知设备";

  const browser = browserOf(ua);
  const system = systemOf(ua);
  if (!browser && !system) return "未知设备";
  if (browser && system) return `${browser} · ${system}`;
  return browser ?? system!;
}

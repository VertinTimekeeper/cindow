/** B 站条目的内嵌播放：只从原站链接里取 bvid，不猜也不补 */
const BVID = /^BV[0-9A-Za-z]{10}$/;

/** 仅接受 bilibili.com 域下的 /video/BV... 链接，其它源一律返回 null */
export function extractBvid(link: string): string | null {
  let url: URL;
  try {
    url = new URL(link, "http://localhost");
  } catch {
    return null;
  }
  if (!/(^|\.)bilibili\.com$/i.test(url.hostname)) return null;
  const segment = url.pathname.split("/").filter(Boolean);
  const candidate = segment.find((part) => BVID.test(part));
  return candidate ?? null;
}

/** 官方播放器地址；参数固定，不额外透传来源页参数 */
export function bilibiliPlayerUrl(bvid: string): string {
  return `https://player.bilibili.com/player.html?bvid=${encodeURIComponent(bvid)}&page=1&high_quality=1&danmaku=0`;
}

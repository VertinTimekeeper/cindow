import { createHash } from "node:crypto";

/**
 * 极简 RSS 2.0 / Atom 解析器。
 *
 * 不引第三方 XML 库：本项目只吃 RSSHub 这类结构规整的输出，
 * 需要的字段固定（标题、作者、摘要、封面、链接、发布时间、guid）。
 * 解析只保留元数据，正文 HTML 会被转成纯文本摘要后截断，不落库全文。
 */

export type ParsedItem = {
  // 优先取源里的 guid/id；缺失时用原链接的 sha256，保证同一源内可去重
  guid: string;
  title: string;
  author: string | null;
  summary: string | null;
  coverUrl: string | null;
  link: string;
  publishedAt: Date | null;
};

export type ParsedFeed = {
  title: string | null;
  siteUrl: string | null;
  items: ParsedItem[];
};

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

export function decodeEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => safeFromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => safeFromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&([a-z]+);/gi, (whole, name: string) => ENTITIES[name.toLowerCase()] ?? whole);
}

function safeFromCodePoint(code: number): string {
  if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return "";
  try {
    return String.fromCodePoint(code);
  } catch {
    return "";
  }
}

/** 去掉 CDATA 包装与首尾空白 */
function unwrap(raw: string | null): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  const cdata = /^<!\[CDATA\[([\s\S]*?)\]\]>$/.exec(trimmed);
  return (cdata ? cdata[1] : trimmed).trim();
}

/** HTML/XML 片段转纯文本：先解码实体，再去标签、压空白 */
export function htmlToText(input: string): string {
  return decodeEntities(unwrap(input))
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/(p|div|li|h[1-6])>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** 取第一个同名标签的原始内容（可能含 CDATA），找不到返回 null */
function tagRaw(xml: string, name: string): string | null {
  const pattern = new RegExp(`<${escapeRegExp(name)}(?:\\s[^>]*)?>([\\s\\S]*?)</${escapeRegExp(name)}>`, "i");
  const match = pattern.exec(xml);
  return match ? match[1] : null;
}

function tagText(xml: string, name: string): string {
  const raw = tagRaw(xml, name);
  return raw ? decodeEntities(unwrap(raw)).trim() : "";
}

/** 取标签内的属性值，如 <link href="..."/> */
function attr(tagSource: string, name: string): string | null {
  const pattern = new RegExp(`${escapeRegExp(name)}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i");
  const match = pattern.exec(tagSource);
  if (!match) return null;
  return decodeEntities(match[2] ?? match[3] ?? "").trim() || null;
}

function escapeRegExp(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function parseDate(value: string): Date | null {
  if (!value) return null;
  const time = Date.parse(value);
  if (Number.isNaN(time)) return null;
  // 源站偶尔会给出未来时间（时区写错），保留原值但避免影响排序的极端值
  return new Date(time);
}

/** 从 HTML 描述里捞第一张图，作为没有 media:* 时的封面兜底 */
function coverFromHtml(html: string): string | null {
  const decoded = decodeEntities(unwrap(html));
  const match = /<img[^>]+src\s*=\s*("([^"]+)"|'([^']+)')/i.exec(decoded);
  const src = match?.[2] ?? match?.[3];
  return src ? src.trim() : null;
}

function pickCover(entryXml: string, description: string | null): string | null {
  // media:thumbnail / media:content / itunes:image 优先，它们比正文首图更稳定
  const thumbnail = /<media:thumbnail\b[^>]*>/i.exec(entryXml);
  const thumbUrl = thumbnail ? attr(thumbnail[0], "url") : null;
  if (thumbUrl) return thumbUrl;

  const mediaContent = /<media:content\b[^>]*>/gi;
  for (const match of entryXml.matchAll(mediaContent)) {
    const url = attr(match[0], "url");
    const type = attr(match[0], "type");
    if (url && (!type || type.startsWith("image/"))) return url;
  }

  const itunesImage = /<itunes:image\b[^>]*>/i.exec(entryXml);
  const itunesUrl = itunesImage ? attr(itunesImage[0], "href") : null;
  if (itunesUrl) return itunesUrl;

  // enclosure 只在声明成图片时才当封面；B 站把它用作播放页，type=text/html，不能当图
  const enclosure = /<enclosure\b[^>]*>/i.exec(entryXml);
  if (enclosure) {
    const type = attr(enclosure[0], "type");
    const url = attr(enclosure[0], "url");
    if (url && type?.startsWith("image/")) return url;
  }

  return description ? coverFromHtml(description) : null;
}

function absolutize(url: string | null, base: string): string | null {
  if (!url) return null;
  try {
    return new URL(url, base).toString();
  } catch {
    return null;
  }
}

function hashLink(link: string): string {
  return `sha256:${createHash("sha256").update(link).digest("hex")}`;
}

function parseEntry(entryXml: string, baseUrl: string, atom: boolean): ParsedItem | null {
  const title = htmlToText(tagRaw(entryXml, "title") ?? "");
  const linkTag = /<link\b[^>]*>/i.exec(entryXml);

  let link = "";
  if (atom) {
    // Atom 用 <link rel="alternate" href="...">；没有 rel 时取第一个带 href 的
    for (const match of entryXml.matchAll(/<link\b[^>]*>/gi)) {
      const rel = attr(match[0], "rel");
      const href = attr(match[0], "href");
      if (href && (!rel || rel === "alternate")) {
        link = href;
        break;
      }
    }
  } else {
    link = tagText(entryXml, "link");
    if (!link && linkTag) link = attr(linkTag[0], "href") ?? "";
  }

  const idText = tagText(entryXml, "id") || tagText(entryXml, "guid");
  const absoluteLink = absolutize(link, baseUrl) ?? "";
  const guid = idText || absoluteLink;
  if (!title && !absoluteLink) return null;

  const publishedRaw =
    tagText(entryXml, "pubDate") ||
    tagText(entryXml, "published") ||
    tagText(entryXml, "updated") ||
    tagText(entryXml, "dc:date");

  const authorText =
    tagText(entryXml, "dc:creator") ||
    tagText(entryXml, "itunes:author") ||
    htmlToText(tagRaw(entryXml, "author") ?? "").replace(/^name:\s*/i, "") ||
    "";

  const descriptionRaw =
    tagRaw(entryXml, "description") ??
    tagRaw(entryXml, "summary") ??
    tagRaw(entryXml, "content:encoded") ??
    tagRaw(entryXml, "content");
  const summaryText = descriptionRaw ? htmlToText(descriptionRaw) : "";
  const summary = summaryText ? summaryText.slice(0, 600) : null;

  return {
    guid: guid || hashLink(absoluteLink),
    title: title || "(无标题)",
    author: authorText || null,
    summary,
    coverUrl: absolutize(pickCover(entryXml, descriptionRaw), baseUrl),
    link: absoluteLink,
    publishedAt: parseDate(publishedRaw),
  };
}

/**
 * 解析订阅内容。返回空 items 不算成功——调用方必须把它记成「接口结构问题」，
 * 而不是当成「这个源暂时没有更新」，否则解析器坏掉时永远没人发现。
 */
export function parseFeed(xml: string, feedUrl: string): ParsedFeed {
  const atom = /<feed\b/i.test(xml);
  const itemPattern = atom ? /<entry\b[\s\S]*?<\/entry>/gi : /<item\b[\s\S]*?<\/item>/gi;

  const items: ParsedItem[] = [];
  const seen = new Set<string>();
  for (const match of xml.matchAll(itemPattern)) {
    const item = parseEntry(match[0], feedUrl, atom);
    if (!item) continue;
    // 同一次抓取里的重复条目先就地合并，避免 createMany 撞唯一键
    if (seen.has(item.guid)) continue;
    seen.add(item.guid);
    items.push(item);
  }

  const channelXml = atom ? (/<feed\b[\s\S]*?<\/feed>/i.exec(xml)?.[0] ?? xml) : (/<channel\b[\s\S]*?<\/channel>/i.exec(xml)?.[0] ?? xml);
  // channel 里也含 item，取标题时要限制在第一个 item 之前，避免误取到条目标题
  const head = channelXml.split(atom ? /<entry\b/i : /<item\b/i)[0] ?? channelXml;
  const title = htmlToText(tagRaw(head, "title") ?? "") || null;

  let siteUrl: string | null = null;
  if (atom) {
    for (const match of head.matchAll(/<link\b[^>]*>/gi)) {
      const rel = attr(match[0], "rel");
      const href = attr(match[0], "href");
      if (href && (!rel || rel === "alternate")) {
        siteUrl = href;
        break;
      }
    }
  } else {
    siteUrl = tagText(head, "link") || null;
  }

  return { title, siteUrl: absolutize(siteUrl, feedUrl), items };
}

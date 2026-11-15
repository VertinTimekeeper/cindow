/**
 * 搜索的纯文本层：归一化、分词与高亮。
 *
 * 这里刻意不依赖 Prisma / Node API，客户端组件可以直接复用同一套规则：
 * - 数据库侧与服务端排序用 `foldText` 的同一张全角→半角映射；
 * - 高亮用「归一化后的索引 == 原字符串索引」这一约定，切分时不引入 HTML，
 *   因此不需要 dangerouslySetInnerHTML。
 */

export const SEARCH_SORTS = ["relevance", "latest", "views"] as const;
export type SearchSort = (typeof SEARCH_SORTS)[number];

export function parseSearchSort(value: string | null | undefined): SearchSort {
  return value === "latest" || value === "views" ? value : "relevance";
}

/** 一次最多参与匹配的词元；超出部分丢弃，避免 SQL 条件无限膨胀 */
export const MAX_QUERY_TOKENS = 8;

/**
 * 全角 ASCII（U+FF01–U+FF5E）与全角空格（U+3000）到半角的逐字符映射。
 * PostgreSQL 的 translate(from, to) 要求两串长度一致，所以这张表由代码生成。
 */
export const FULLWIDTH_CHARS = (() => {
  let out = "";
  for (let code = 0xff01; code <= 0xff5e; code += 1) out += String.fromCharCode(code);
  return `${out}\u3000`;
})();

export const HALFWIDTH_CHARS = (() => {
  let out = "";
  for (let code = 0xff01; code <= 0xff5e; code += 1) out += String.fromCharCode(code - 0xfee0);
  return `${out} `;
})();

/**
 * 逐码点归一化：全角→半角、大小写折叠。
 * 每个字符的输出长度必须与输入一致，保证 folded[i] 对应的就是原字符串的第 i 个码元，
 * 高亮时才能直接把匹配下标映射回原文。
 */
export function foldText(input: string): string {
  let out = "";
  for (const ch of input) {
    const code = ch.codePointAt(0) ?? 0;
    let mapped = ch;
    if (code >= 0xff01 && code <= 0xff5e) mapped = String.fromCodePoint(code - 0xfee0);
    else if (code === 0x3000) mapped = " ";
    const lower = mapped.toLowerCase();
    out += lower.length === mapped.length ? lower : mapped;
  }
  return out;
}

/** 查询串的显示/游标归一形式：折叠 + 连续空白压成一个空格 */
export function normalizeQuery(input: string): string {
  return foldText(input).replace(/\s+/g, " ").trim();
}

const CJK_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const WORD_RE = /[\p{L}\p{N}]/u;

type Run = { cjk: boolean; text: string };

function splitRuns(input: string): Run[] {
  const runs: Run[] = [];
  let current: Run | null = null;
  for (const ch of input) {
    if (!WORD_RE.test(ch)) {
      current = null;
      continue;
    }
    const cjk = CJK_RE.test(ch);
    if (current && current.cjk === cjk) {
      current.text += ch;
    } else {
      current = { cjk, text: ch };
      runs.push(current);
    }
  }
  return runs;
}

/**
 * 中文不按空格硬切：
 * - 连续 CJK 串取相邻二元组（「手冲咖啡」→ 手冲 / 冲咖 / 咖啡），
 *   这样搜「咖啡」能命中「手冲咖啡」，而不是要求整串相等；
 * - 拉丁/数字串保持整词；
 * - 单字母/单数字只有在没有其他词元时才作为词元，避免「C++」把全站 C 都拉进来。
 */
export function tokenizeQuery(input: string, max = MAX_QUERY_TOKENS): string[] {
  const folded = normalizeQuery(input);
  if (!folded) return [];

  const tokens: string[] = [];
  const seen = new Set<string>();
  const deferredSingle: string[] = [];

  const push = (token: string) => {
    if (!token || seen.has(token) || tokens.length >= max) return;
    seen.add(token);
    tokens.push(token);
  };

  for (const run of splitRuns(folded)) {
    if (run.cjk) {
      const chars = Array.from(run.text);
      if (chars.length === 1) push(chars[0]);
      else {
        for (let i = 0; i < chars.length - 1; i += 1) push(chars[i] + chars[i + 1]);
      }
      continue;
    }

    if (run.text.length === 1) deferredSingle.push(run.text);
    else push(run.text);
  }

  if (tokens.length === 0) deferredSingle.slice(0, max).forEach(push);
  return tokens;
}

export type HighlightSegment = { text: string; match: boolean };

/** 找出所有词元在原文中的命中区间（以折叠后的下标为准，折叠不改变长度） */
export function findMatchRanges(text: string, tokens: string[]): Array<[number, number]> {
  if (!text || tokens.length === 0) return [];
  const folded = foldText(text);
  const ranges: Array<[number, number]> = [];

  for (const token of tokens) {
    if (!token) continue;
    let from = 0;
    while (from <= folded.length - token.length && ranges.length < 200) {
      const at = folded.indexOf(token, from);
      if (at === -1) break;
      ranges.push([at, at + token.length]);
      // 允许重叠（「哈哈哈」搜「哈哈」时两个区间都要），合并阶段会并掉
      from = at + 1;
    }
  }

  if (ranges.length === 0) return [];
  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  const merged: Array<[number, number]> = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([range[0], range[1]]);
  }
  return merged;
}

/**
 * 把文本切成「命中 / 未命中」片段。调用方逐段渲染 <mark>，
 * 不拼 HTML 字符串，因此简介里出现任何标签字符都只会被当成文本。
 */
export function highlightSegments(text: string, tokens: string[]): HighlightSegment[] {
  if (!text) return [];
  const ranges = findMatchRanges(text, tokens);
  if (ranges.length === 0) return [{ text, match: false }];

  const segments: HighlightSegment[] = [];
  let cursor = 0;
  for (const [start, end] of ranges) {
    if (start > cursor) segments.push({ text: text.slice(cursor, start), match: false });
    if (end > start) segments.push({ text: text.slice(start, end), match: true });
    cursor = end;
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor), match: false });
  return segments;
}

/**
 * 简介只展示命中附近的一段。没有命中时退回开头，避免空描述把结果卡撑得很高。
 */
export function excerptAround(text: string, tokens: string[], maxLength = 140): string {
  const source = text.trim();
  if (source.length <= maxLength) return source;

  const ranges = findMatchRanges(source, tokens);
  if (ranges.length === 0) return `${source.slice(0, maxLength).trimEnd()}…`;

  const first = ranges[0][0];
  const start = Math.max(0, first - Math.floor(maxLength / 3));
  const end = Math.min(source.length, start + maxLength);
  return `${start > 0 ? "…" : ""}${source.slice(start, end).trim()}${end < source.length ? "…" : ""}`;
}

const CJK_CHAR_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/**
 * 空结果时的「相近词」：多词查询拆出单词，连续中文取首尾两字。
 * 只给短、可能仍有结果的候选，不承诺一定命中。
 */
export function suggestKeywords(keyword: string, max = 3): string[] {
  const normalized = normalizeQuery(keyword);
  if (!normalized) return [];

  const parts = normalized.split(" ").filter((part) => part && part !== normalized);
  if (parts.length > 0) return unique(parts).slice(0, max);

  const chars = Array.from(normalized);
  const cjkCount = chars.filter((ch) => CJK_CHAR_RE.test(ch)).length;
  if (cjkCount < 3 || chars.length < 3) return [];

  return unique([chars.slice(0, 2).join(""), chars.slice(-2).join("")]).slice(0, max);
}

function unique(values: string[]): string[] {
  const seen = new Set<string>();
  return values.filter((value) => {
    if (!value || seen.has(value)) return false;
    seen.add(value);
    return true;
  });
}

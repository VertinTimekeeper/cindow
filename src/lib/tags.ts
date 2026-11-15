/**
 * 标签筛选的共享约定：URL 参数长什么样、怎么解析、怎么写回，全在这里。
 * 服务端页面、客户端筛选条与 /api/videos 用同一套规则，避免三处各写一遍后跑偏。
 */

export type TagMode = "all" | "any";

/**
 * 一次最多 8 个标签：再多会退化成多段 EXISTS，收益很低。
 * 服务端 getFeed 按同一上限截断，UI 也据此禁用多余勾选。
 */
export const MAX_TAG_FILTERS = 8;

export type TagState = { tags: string[]; tagMode: TagMode };

/** 标签条上的一项：slug 用于写 URL，name 用于展示 */
export type TagFacet = { name: string; slug: string; count: number };

type ParamRecord = Record<string, string | string[] | undefined>;

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function allValues(value: string | string[] | undefined): string[] {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

/**
 * 与 GET /api/videos 同语义：
 * - `tag` 可重复（?tag=a&tag=b），值本身不拆逗号
 * - `tags` 支持逗号分隔（?tags=a,b）
 * - 去重保序，最多 MAX_TAG_FILTERS 个
 * - `tagMode` 只有 any 生效，其余一律按 all（同时满足）
 */
export function parseTagState(input: ParamRecord | URLSearchParams): TagState {
  const tags: string[] = [];
  const seen = new Set<string>();
  const push = (raw: string) => {
    const tag = raw.trim();
    if (tag && !seen.has(tag)) {
      seen.add(tag);
      tags.push(tag);
    }
  };

  if (input instanceof URLSearchParams) {
    input.getAll("tag").forEach(push);
    input.getAll("tags").forEach((group) => group.split(",").forEach(push));
  } else {
    allValues(input.tag).forEach(push);
    allValues(input.tags).forEach((group) => group.split(",").forEach(push));
  }

  const rawMode = input instanceof URLSearchParams ? input.get("tagMode") : firstValue(input.tagMode);
  return {
    tags: tags.slice(0, MAX_TAG_FILTERS),
    tagMode: rawMode?.trim() === "any" ? "any" : "all",
  };
}

/**
 * 把标签状态写回 URL 参数：先清掉旧的 tag / tags / tagMode。
 * 游标必须一起删——换了筛选条件还带着旧游标翻页会漏行或错位。
 */
export function applyTagState(params: URLSearchParams, state: TagState): URLSearchParams {
  params.delete("tag");
  params.delete("tags");
  params.delete("tagMode");
  params.delete("cursor");

  for (const tag of state.tags) params.append("tag", tag);
  if (state.tagMode === "any") params.set("tagMode", "any");
  return params;
}

/** 统一拼链接：参数为空时不留下孤零零的问号 */
export function hrefWithParams(pathname: string, params: URLSearchParams): string {
  const qs = params.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

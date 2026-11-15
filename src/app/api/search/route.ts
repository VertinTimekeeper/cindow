import { getCurrentUser } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { ok } from "@/lib/http";
import { withRouteLog } from "@/lib/route-log";
import { getSearchResults } from "@/lib/search";
import { parseSearchSort } from "@/lib/search-text";
import { parseTagState } from "@/lib/tags";

/**
 * 搜索结果分页。
 * 与页面保持同一套登录可见策略；游标由 /lib/search 编码，
 * 客户端只负责原样回传，不解析也不拼 SQL。
 */
async function handleGET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return apiError(401, "UNAUTHORIZED", "请先登录");

  const { searchParams } = new URL(req.url);
  const keyword = searchParams.get("q")?.trim() ?? "";
  const tagState = parseTagState(searchParams);
  // 关键词与标签都为空时不查库，直接返回空页；只有标签也允许筛选
  if (!keyword && tagState.tags.length === 0) return ok({ items: [], nextCursor: null });

  try {
    const result = await getSearchResults({
      q: keyword,
      sort: parseSearchSort(searchParams.get("sort")),
      tags: tagState.tags,
      tagMode: tagState.tagMode,
      cursor: searchParams.get("cursor"),
      limit: Number(searchParams.get("limit") ?? 12),
    });
    return ok(result);
  } catch (error) {
    console.error("[api/search]", error);
    return apiError(500, "INTERNAL_ERROR", "搜索失败，请稍后重试");
  }
}

export const GET = withRouteLog("/api/search", handleGET);

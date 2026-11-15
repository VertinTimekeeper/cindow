import { getCurrentUser } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { getFeed } from "@/lib/queries";
import { ok } from "@/lib/http";
import { withRouteLog } from "@/lib/route-log";

/** 标签既支持重复参数 ?tag=a&tag=b，也支持逗号分隔 ?tags=a,b */
function readTags(searchParams: URLSearchParams): string[] {
  const raw = [...searchParams.getAll("tag")];
  for (const group of searchParams.getAll("tags")) {
    raw.push(...group.split(","));
  }
  const seen = new Set<string>();
  for (const item of raw) {
    const tag = item.trim();
    if (tag && !seen.has(tag)) seen.add(tag);
  }
  return [...seen];
}

async function handleGET(req: Request) {
  // 全站内容需登录后才可见；列表接口与页面保持同一套访问控制
  const user = await getCurrentUser();
  if (!user) return apiError(401, "UNAUTHORIZED", "请先登录");

  const { searchParams } = new URL(req.url);
  try {
    const result = await getFeed({
      q: searchParams.get("q")?.trim() || undefined,
      category: searchParams.get("category")?.trim() || undefined,
      author: searchParams.get("author")?.trim() || undefined,
      tags: readTags(searchParams),
      // 默认 all：多标签是「收窄」而不是「并集」，想看任一标签时显式带 tagMode=any
      tagMode: searchParams.get("tagMode") === "any" ? "any" : "all",
      cursor: searchParams.get("cursor"),
      limit: Number(searchParams.get("limit") ?? 12),
    });
    return ok(result);
  } catch (error) {
    console.error("[api/videos]", error);
    return apiError(500, "INTERNAL_ERROR", "信息流加载失败");
  }
}

export const GET = withRouteLog("/api/videos", handleGET);

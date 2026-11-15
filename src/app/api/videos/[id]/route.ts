import { prisma } from "@/lib/db";
import { UnauthorizedError, requireUser } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { ok, readJson } from "@/lib/http";
import { softDeleteVideo } from "@/lib/deletion";
import { withRouteLog } from "@/lib/route-log";

const ALLOWED_FIELDS = new Set(["title", "description", "isUnlisted"]);
// 即使客户端混进来也显式拒绝；这些字段永远不能通过编辑接口变更
const FORBIDDEN_FIELDS = new Set(["isHidden", "id", "authorId", "status", "mediaVersion"]);

function isUnlistedOf(visibility: string): boolean {
  return visibility === "unlisted";
}

/**
 * 作者编辑自己的视频。契约只接受 { title?, description?, isUnlisted? }。
 * 台账「作者可编辑的字段白名单」：is_hidden 只由管理员写；id/authorId/status/mediaVersion 永不通过编辑接口变更。
 *
 * 字段映射：isUnlisted=true → visibility='unlisted'，false → 'public'。
 * 当前 schema 用的是 visibility，未新增 is_unlisted 列（SQLite/PG schema 取舍未定）。
 */
async function handlePATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  let user;
  try {
    user = await requireUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    throw error;
  }

  const body = await readJson(req);
  if (!body) return apiError(400, "INVALID_INPUT", "请求体需要是 JSON");

  // 显式不认：命中禁区字段直接拒绝，而不是静默忽略
  for (const key of Object.keys(body)) {
    if (FORBIDDEN_FIELDS.has(key)) {
      return apiError(400, "IMMUTABLE_FIELD", `字段 ${key} 不允许通过编辑接口修改`);
    }
    if (!ALLOWED_FIELDS.has(key)) {
      return apiError(400, "UNSUPPORTED_FIELD", `不支持的字段 ${key}`);
    }
  }

  const { id } = await ctx.params;
  const video = await prisma.video.findFirst({
    where: { id, isDeleted: false },
    select: { id: true, authorId: true },
  });
  if (!video) return apiError(404, "NOT_FOUND", "视频不存在");
  if (video.authorId !== user.id) return apiError(403, "FORBIDDEN", "只能修改自己的稿件");

  const data: { title?: string; description?: string; visibility?: string } = {};

  if (body.title !== undefined) {
    if (typeof body.title !== "string") return apiError(400, "INVALID_INPUT", "title 必须是字符串");
    const title = body.title.trim();
    if (!title) return apiError(400, "INVALID_INPUT", "标题不能为空");
    if (title.length > 120) return apiError(400, "INVALID_INPUT", "标题不能超过 120 字");
    data.title = title;
  }
  if (body.description !== undefined) {
    if (typeof body.description !== "string") {
      return apiError(400, "INVALID_INPUT", "description 必须是字符串");
    }
    if (body.description.length > 5000) {
      return apiError(400, "INVALID_INPUT", "简介不能超过 5000 字");
    }
    data.description = body.description.trim();
  }
  if (body.isUnlisted !== undefined) {
    if (typeof body.isUnlisted !== "boolean") {
      return apiError(400, "INVALID_INPUT", "isUnlisted 必须是布尔值");
    }
    data.visibility = body.isUnlisted ? "unlisted" : "public";
  }

  if (Object.keys(data).length === 0) {
    return apiError(400, "INVALID_INPUT", "没有可修改的字段");
  }

  // 只写 title/description/visibility，不触碰 isHidden
  const updated = await prisma.video.update({
    where: { id },
    data,
    select: {
      id: true,
      title: true,
      description: true,
      coverUrl: true,
      visibility: true,
    },
  });

  return ok({
    video: {
      id: updated.id,
      title: updated.title,
      description: updated.description,
      coverUrl: updated.coverUrl,
      isUnlisted: isUnlistedOf(updated.visibility),
    },
  });
}

/**
 * 作者删除自己的稿件：软删 + tombstone。
 * 只允许作者本人，管理员治理删除走 /api/admin/videos/[id]（入口与原因字段都分开）。
 * 物理删除媒体文件与 30 天硬删由运维任务负责，这里只改库。
 */
async function handleDELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  let user;
  try {
    user = await requireUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    throw error;
  }

  const { id } = await ctx.params;
  const result = await softDeleteVideo({
    videoId: id,
    actorId: user.id,
    actorRole: user.role,
    via: "self",
  });

  if (result.status === "not_found") return apiError(404, "NOT_FOUND", "视频不存在");
  if (result.status === "forbidden") return apiError(403, "FORBIDDEN", "只能删除自己的稿件");

  return ok(
    {
      id,
      deleted: true,
      already: result.status === "already_deleted",
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export const PATCH = withRouteLog("/api/videos/[id]", handlePATCH);
export const DELETE = withRouteLog("/api/videos/[id]", handleDELETE);

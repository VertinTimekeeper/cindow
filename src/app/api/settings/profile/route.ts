import { prisma } from "@/lib/db";
import { UnauthorizedError, requireUser } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { ok, readJson } from "@/lib/http";
import { signedAvatarUrl } from "@/lib/personal";
import { withRouteLog } from "@/lib/route-log";

export const runtime = "nodejs";

const DISPLAY_NAME_MAX = 30;
const BIO_MAX = 200; // 设计稿 3.10：简介 ≤200 字

const PROFILE_SELECT = {
  id: true,
  email: true,
  username: true,
  displayName: true,
  bio: true,
  avatarUrl: true,
} as const;

function present(user: {
  id: string;
  email: string;
  username: string;
  displayName: string;
  bio: string | null;
  avatarUrl: string | null;
}) {
  return {
    id: user.id,
    email: user.email,
    username: user.username,
    displayName: user.displayName,
    bio: user.bio,
    avatarUrl: signedAvatarUrl(user.avatarUrl),
  };
}

/** 账号设置·资料页读取 */
async function handleGET() {
  let viewer;
  try {
    viewer = await requireUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    throw error;
  }

  const user = await prisma.user.findUnique({ where: { id: viewer.id }, select: PROFILE_SELECT });
  if (!user) return apiError(404, "NOT_FOUND", "用户不存在");

  return ok({ user: present(user) }, { headers: { "Cache-Control": "no-store" } });
}

/** 只允许改昵称与简介；用户名、邮箱只读（设计稿 3.10） */
async function handlePATCH(req: Request) {
  let viewer;
  try {
    viewer = await requireUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    throw error;
  }

  const body = await readJson(req);
  if (!body) return apiError(400, "INVALID_INPUT", "请求体需要是 JSON");

  const data: { displayName?: string; bio?: string } = {};

  if (body.displayName !== undefined) {
    const displayName = typeof body.displayName === "string" ? body.displayName.trim() : "";
    if (!displayName) return apiError(400, "INVALID_INPUT", "昵称不能为空");
    if (displayName.length > DISPLAY_NAME_MAX) {
      return apiError(400, "INVALID_INPUT", `昵称不能超过 ${DISPLAY_NAME_MAX} 个字`);
    }
    data.displayName = displayName;
  }

  if (body.bio !== undefined) {
    if (typeof body.bio !== "string") return apiError(400, "INVALID_INPUT", "简介需要是文本");
    const bio = body.bio.trim();
    // 超长直接拒绝，不静默截断：截断会让用户以为保存成功，实际内容已被改
    if (bio.length > BIO_MAX) return apiError(400, "INVALID_INPUT", `简介不能超过 ${BIO_MAX} 个字`);
    data.bio = bio;
  }

  if (Object.keys(data).length === 0) {
    return apiError(400, "INVALID_INPUT", "没有需要更新的字段");
  }

  const user = await prisma.user.update({ where: { id: viewer.id }, data, select: PROFILE_SELECT });

  return ok({ user: present(user) }, { headers: { "Cache-Control": "no-store" } });
}

export const GET = withRouteLog("/api/settings/profile", handleGET);
export const PATCH = withRouteLog("/api/settings/profile", handlePATCH);

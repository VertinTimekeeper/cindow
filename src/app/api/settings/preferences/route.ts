import { prisma } from "@/lib/db";
import { UnauthorizedError, requireUser } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { ok, readJson } from "@/lib/http";
import { withRouteLog } from "@/lib/route-log";

export const runtime = "nodejs";

export const QUALITY_CHOICES = ["auto", "720p", "480p"] as const;
export type QualityChoice = (typeof QUALITY_CHOICES)[number];

const PREF_SELECT = {
  historyEnabled: true,
  defaultQuality: true,
  autoplayNext: true,
  danmakuEnabled: true,
} as const;

/** 账号设置·偏好读取 */
async function handleGET() {
  let viewer;
  try {
    viewer = await requireUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    throw error;
  }

  const prefs = await prisma.user.findUniqueOrThrow({ where: { id: viewer.id }, select: PREF_SELECT });
  return ok({ preferences: prefs }, { headers: { "Cache-Control": "no-store" } });
}

/** 只接受白名单字段；未知字段忽略，类型不符直接 400 */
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

  const data: {
    historyEnabled?: boolean;
    defaultQuality?: string;
    autoplayNext?: boolean;
    danmakuEnabled?: boolean;
  } = {};

  for (const key of ["historyEnabled", "autoplayNext", "danmakuEnabled"] as const) {
    if (body[key] !== undefined) {
      if (typeof body[key] !== "boolean") return apiError(400, "INVALID_INPUT", `${key} 需要是布尔值`);
      data[key] = body[key] as boolean;
    }
  }

  if (body.defaultQuality !== undefined) {
    if (typeof body.defaultQuality !== "string" || !QUALITY_CHOICES.includes(body.defaultQuality as QualityChoice)) {
      return apiError(400, "INVALID_INPUT", `defaultQuality 只能是 ${QUALITY_CHOICES.join(" / ")}`);
    }
    data.defaultQuality = body.defaultQuality;
  }

  if (Object.keys(data).length === 0) return apiError(400, "INVALID_INPUT", "没有需要更新的字段");

  const prefs = await prisma.user.update({ where: { id: viewer.id }, data, select: PREF_SELECT });
  return ok({ preferences: prefs }, { headers: { "Cache-Control": "no-store" } });
}

export const GET = withRouteLog("/api/settings/preferences", handleGET);
export const PATCH = withRouteLog("/api/settings/preferences", handlePATCH);

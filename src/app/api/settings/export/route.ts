import { prisma } from "@/lib/db";
import { UnauthorizedError, requireUser } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { exportFilename, generateExport } from "@/lib/data-export";
import { logger } from "@/lib/log";
import { withRouteLog } from "@/lib/route-log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 导出当前登录用户自己的数据（JSON，流式）。
 *
 * - 身份：只认当前会话，不接受任何 userId 参数，避免越权导出。
 * - 内容口径与字段名见 docs/data-export-schema.md。
 * - 先做一次轻量预检（账号存在、数据库可读），预检失败返回可见的 JSON 错误；
 *   预检通过后才开始流式输出，生成过程中不再把结果落盘或缓存。
 */
async function handleGET() {
  let viewer;
  try {
    viewer = await requireUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录");
    throw error;
  }

  let username: string;
  try {
    const account = await prisma.user.findFirst({
      where: { id: viewer.id, isDeleted: false },
      select: { username: true },
    });
    if (!account) return apiError(401, "UNAUTHORIZED", "账号不可用，请重新登录");
    username = account.username;
  } catch (error) {
    logger.error("data.export.preflight.failed", { userId: viewer.id, error });
    return apiError(503, "EXPORT_UNAVAILABLE", "导出准备失败：数据库暂时不可用，请稍后重试");
  }

  const filename = exportFilename(username);
  const encoder = new TextEncoder();
  let cancelled = false;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const chunk of generateExport(viewer.id)) {
          if (cancelled) break;
          controller.enqueue(encoder.encode(chunk));
        }
        if (!cancelled) controller.close();
      } catch (error) {
        logger.error("data.export.stream.failed", { userId: viewer.id, error });
        if (!cancelled) {
          try {
            controller.error(error);
          } catch {
            // 客户端已断开时 error() 会抛错，忽略即可
          }
        }
      }
    },
    cancel() {
      cancelled = true;
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      "Cache-Control": "no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export const GET = withRouteLog("/api/settings/export", handleGET);

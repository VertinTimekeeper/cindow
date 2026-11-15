import { statfs } from "node:fs/promises";
import { prisma } from "@/lib/db";
import { clientIpFromHeaders, logAccess, logger } from "@/lib/log";
import { REQUEST_ID_HEADER, resolveRequestId } from "@/lib/log-request-id";
import { MEDIA_ROOT } from "@/lib/media";

/**
 * 健康检查：分项报告，任何一项 fail 整体返回 503。
 *
 * - database：一条 SELECT 1，带超时，验证连接池确实能出结果
 * - disk：媒体目录剩余空间低于阈值即 fail（默认 15%，与上传侧 85% 拒绝线对齐）
 * - transcodeQueue：待处理积压过多、最老任务排队过久、或 processing 心跳过期即 fail
 *
 * 探针只需要看 HTTP 状态码；排障时看响应体里的逐项 reason。
 * 不缓存，也不依赖登录态。
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type CheckStatus = "ok" | "fail";

type CheckResult = {
  status: CheckStatus;
  reason: string;
  [key: string]: unknown;
};

function envNumber(name: string, fallback: number): number {
  const parsed = Number(process.env[name]);
  return Number.isFinite(parsed) ? parsed : fallback;
}

const DB_TIMEOUT_MS = envNumber("HEALTHZ_DB_TIMEOUT_MS", 2500);
const MIN_FREE_RATIO = envNumber("HEALTHZ_DISK_MIN_FREE_RATIO", 0.15);
const MAX_PENDING = envNumber("HEALTHZ_QUEUE_MAX_PENDING", 50);
const MAX_PENDING_AGE_SEC = envNumber("HEALTHZ_QUEUE_MAX_PENDING_AGE_SEC", 1800);
const STALE_HEARTBEAT_MS = envNumber("HEALTHZ_STALE_HEARTBEAT_MS", 10 * 60 * 1000);

function errorText(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  // Prisma 的错误会带 "Invalid `prisma.xxx()` invocation" 和多行源码片段，
  // 这里只取能说明原因的一行，避免响应体里出现项目绝对路径与调用栈上下文。
  const reason =
    raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(
        (line) =>
          line &&
          !line.startsWith("Invalid `") &&
          !line.startsWith("→") &&
          !/^\d+\s/.test(line) &&
          !line.startsWith("/"),
      )[0] ?? "未知错误";
  // 错误信息里可能带连接串，统一抹掉密码再返回
  return reason.replace(/postgres(?:ql)?:\/\/\S+/gi, "postgresql://[REDACTED]").slice(0, 200);
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label}在 ${ms}ms 内未完成`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

async function checkDatabase(): Promise<CheckResult> {
  const startedAt = Date.now();
  try {
    await withTimeout(prisma.$queryRaw`SELECT 1`, DB_TIMEOUT_MS, "数据库查询");
    return { status: "ok", reason: "SELECT 1 成功", latencyMs: Date.now() - startedAt };
  } catch (error) {
    return {
      status: "fail",
      reason: `数据库查询失败：${errorText(error)}`,
      latencyMs: Date.now() - startedAt,
    };
  }
}

async function checkDisk(): Promise<CheckResult> {
  try {
    const stats = await statfs(MEDIA_ROOT);
    const blockSize = Number(stats.bsize);
    const totalBytes = Number(stats.blocks) * blockSize;
    const freeBytes = Number(stats.bavail) * blockSize;
    const freeRatio = totalBytes > 0 ? freeBytes / totalBytes : 0;
    const ok = totalBytes > 0 && freeRatio >= MIN_FREE_RATIO;
    return {
      status: ok ? "ok" : "fail",
      reason: ok
        ? `媒体目录剩余 ${(freeRatio * 100).toFixed(1)}%，阈值 ${(MIN_FREE_RATIO * 100).toFixed(0)}%`
        : `媒体目录剩余 ${(freeRatio * 100).toFixed(1)}%，低于阈值 ${(MIN_FREE_RATIO * 100).toFixed(0)}%`,
      path: MEDIA_ROOT,
      totalBytes,
      freeBytes,
      freeRatio: Number(freeRatio.toFixed(4)),
      minFreeRatio: MIN_FREE_RATIO,
    };
  } catch (error) {
    return {
      status: "fail",
      reason: `磁盘检查失败：${errorText(error)}`,
      path: MEDIA_ROOT,
    };
  }
}

async function checkTranscodeQueue(): Promise<CheckResult> {
  try {
    const now = Date.now();
    const [pending, processing, staleHeartbeat, oldest] = await withTimeout(
      Promise.all([
        prisma.transcodeJob.count({ where: { status: "pending" } }),
        prisma.transcodeJob.count({ where: { status: "processing" } }),
        prisma.transcodeJob.count({
          where: {
            status: "processing",
            OR: [{ heartbeatAt: null }, { heartbeatAt: { lt: new Date(now - STALE_HEARTBEAT_MS) } }],
          },
        }),
        prisma.transcodeJob.findFirst({
          where: { status: "pending" },
          orderBy: { createdAt: "asc" },
          select: { createdAt: true },
        }),
      ]),
      DB_TIMEOUT_MS,
      "转码队列查询",
    );

    const oldestPendingAgeSec = oldest
      ? Math.max(0, Math.round((now - oldest.createdAt.getTime()) / 1000))
      : 0;

    const problems: string[] = [];
    if (staleHeartbeat > 0) {
      problems.push(
        `${staleHeartbeat} 个 processing 任务心跳超过 ${Math.round(STALE_HEARTBEAT_MS / 60000)} 分钟未更新`,
      );
    }
    if (pending > MAX_PENDING) {
      problems.push(`待处理任务 ${pending} 个，超过上限 ${MAX_PENDING}`);
    }
    if (oldestPendingAgeSec > MAX_PENDING_AGE_SEC) {
      problems.push(
        `最老待处理任务已排队 ${oldestPendingAgeSec}s，超过 ${MAX_PENDING_AGE_SEC}s`,
      );
    }

    const ok = problems.length === 0;
    return {
      status: ok ? "ok" : "fail",
      reason: ok
        ? `待处理 ${pending} 个、处理中 ${processing} 个，心跳均正常`
        : problems.join("；"),
      pending,
      processing,
      staleHeartbeat,
      oldestPendingAgeSec,
      maxPending: MAX_PENDING,
      maxPendingAgeSec: MAX_PENDING_AGE_SEC,
    };
  } catch (error) {
    return {
      status: "fail",
      reason: `转码队列检查失败：${errorText(error)}`,
    };
  }
}

export async function GET(request: Request) {
  const startedAt = Date.now();
  const requestId = resolveRequestId(request.headers.get(REQUEST_ID_HEADER));

  const [database, disk, transcodeQueue] = await Promise.all([
    checkDatabase(),
    checkDisk(),
    checkTranscodeQueue(),
  ]);
  const checks = { database, disk, transcodeQueue };
  const ok = database.status === "ok" && disk.status === "ok" && transcodeQueue.status === "ok";
  const status = ok ? 200 : 503;
  const durationMs = Date.now() - startedAt;

  if (!ok) {
    logger.warn("healthz.degraded", {
      requestId,
      checks: Object.fromEntries(
        Object.entries(checks).map(([name, result]) => [name, result.status]),
      ),
    });
  }
  logAccess({
    requestId,
    method: "GET",
    route: "/healthz",
    status,
    durationMs,
    userId: null,
    clientIp: clientIpFromHeaders(request.headers),
  });

  return Response.json(
    {
      status: ok ? "ok" : "fail",
      checkedAt: new Date().toISOString(),
      durationMs,
      requestId,
      checks,
    },
    {
      status,
      headers: {
        "Cache-Control": "no-store",
        [REQUEST_ID_HEADER]: requestId,
      },
    },
  );
}

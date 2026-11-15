import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { requireUser, UnauthorizedError } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { ok } from "@/lib/http";
import { MEDIA_ROOT } from "@/lib/media";
import { withRouteLog } from "@/lib/route-log";

export const runtime = "nodejs";

const STAGING_ROOT = path.join(MEDIA_ROOT, "staging");

/** 与 /api/upload/chunk 保持同一套校验口径 */
const UPLOAD_ID = /^[A-Za-z0-9_-]{16,64}$/;
const MAX_FILE_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_CHUNK_BYTES = 8 * 1024 * 1024;
const MAX_FILE_CHUNKS = Math.ceil(MAX_FILE_BYTES / MAX_CHUNK_BYTES);

/** 某个分片在服务端的期望大小：末片是余量，其余固定 8MB */
function expectedChunkSize(index: number, totalChunks: number, fileSize: number): number {
  if (index === totalChunks - 1) return fileSize - MAX_CHUNK_BYTES * (totalChunks - 1);
  return MAX_CHUNK_BYTES;
}

/**
 * 断点续传查询：返回已收到的分片、缺失的分片与已收字节数。
 *
 * 只查当前用户自己的 staging 目录（staging/<userId>/<uploadId>），因此别人的 uploadId
 * 只会得到「什么都没收到」，不暴露该上传是否存在。只有大小完全符合期望的分片才算已收到，
 * 避免把正在写入的半截文件当成成功。
 */
async function handleGET(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch (error) {
    if (error instanceof UnauthorizedError) return apiError(401, "UNAUTHORIZED", "请先登录再上传");
    throw error;
  }

  const params = new URL(req.url).searchParams;
  const uploadId = params.get("uploadId") ?? "";
  const totalChunks = Number(params.get("totalChunks"));
  const fileSize = Number(params.get("fileSize"));

  if (!UPLOAD_ID.test(uploadId)) {
    return apiError(400, "INVALID_INPUT", "uploadId 需要 16-64 位字母数字");
  }
  if (!Number.isSafeInteger(fileSize) || fileSize <= 0 || fileSize > MAX_FILE_BYTES) {
    return apiError(400, "INVALID_INPUT", "fileSize 不合法");
  }
  const expectedTotal = Math.ceil(fileSize / MAX_CHUNK_BYTES);
  if (!Number.isInteger(totalChunks) || totalChunks !== expectedTotal || totalChunks > MAX_FILE_CHUNKS) {
    return apiError(400, "INVALID_INPUT", `totalChunks 应为 ${expectedTotal}`);
  }

  const dir = path.join(STAGING_ROOT, user.id, uploadId);
  const entries = await readdir(dir).catch(() => [] as string[]);
  const received: number[] = [];
  let receivedBytes = 0;

  for (const name of entries) {
    const matched = /^chunk-(\d+)$/.exec(name);
    if (!matched) continue;
    const index = Number(matched[1]);
    if (!Number.isInteger(index) || index < 0 || index >= totalChunks) continue;

    const info = await stat(path.join(dir, name)).catch(() => null);
    if (!info?.isFile() || info.size !== expectedChunkSize(index, totalChunks, fileSize)) continue;

    received.push(index);
    receivedBytes += info.size;
  }

  received.sort((a, b) => a - b);
  const receivedSet = new Set(received);
  const missing: number[] = [];
  for (let index = 0; index < totalChunks; index += 1) {
    if (!receivedSet.has(index)) missing.push(index);
  }

  return ok({
    uploadId,
    totalChunks,
    fileSize,
    received,
    missing,
    receivedBytes,
    ready: missing.length === 0 && receivedBytes === fileSize,
  });
}

export const GET = withRouteLog("/api/upload/status", handleGET);

import { mkdir, readdir, rm, stat, statfs, writeFile } from "node:fs/promises";
import path from "node:path";
import { requireUser } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { ok, readBodyLimited } from "@/lib/http";
import { MEDIA_ROOT } from "@/lib/media";
import { withRouteLog } from "@/lib/route-log";

export const runtime = "nodejs";

const STAGING_ROOT = path.join(MEDIA_ROOT, "staging");

/** uploadId 至少 16 位：96 bit 以上的随机量，避免被猜到后撞他人目录 */
const UPLOAD_ID = /^[A-Za-z0-9_-]{16,64}$/;
const MAX_FILE_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_CHUNK_BYTES = 8 * 1024 * 1024;
/** 分片总数不再由客户端随便报，必须等于按 8MB 切片推导出的值 */
const MAX_FILE_CHUNKS = Math.ceil(MAX_FILE_BYTES / MAX_CHUNK_BYTES);

const MAX_ACTIVE_UPLOADS_PER_USER = 3;
const MAX_STAGING_BYTES_PER_USER = MAX_FILE_BYTES; // 单用户 staging 总量上限 2GB
/** 与 cleanup-staging.sh 的 85% 阈值保持一致：到线就拒绝新分片，而不是等 90% */
const DISK_REJECT_RATIO = 0.85;

async function diskUsage() {
  await mkdir(MEDIA_ROOT, { recursive: true });
  const stats = await statfs(MEDIA_ROOT);
  const blockSize = Number(stats.bsize);
  const total = Number(stats.blocks) * blockSize;
  const free = Number(stats.bavail) * blockSize;
  return { total, free, usedRatio: total > 0 ? 1 - free / total : 0 };
}

/** 递归统计目录字节数；目录不存在返回 0 */
async function dirBytes(dir: string): Promise<number> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  let total = 0;
  for (const entry of entries) {
    const target = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      total += await dirBytes(target);
    } else {
      try {
        total += (await stat(target)).size;
      } catch {
        // 文件刚被清理掉：忽略即可
      }
    }
  }
  return total;
}

async function handlePOST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch {
    return apiError(401, "UNAUTHORIZED", "请先登录再上传");
  }

  const uploadId = req.headers.get("x-upload-id") ?? "";
  const index = Number(req.headers.get("x-chunk-index"));
  const total = Number(req.headers.get("x-total-chunks"));
  const fileSize = Number(req.headers.get("x-file-size"));

  if (!UPLOAD_ID.test(uploadId)) {
    return apiError(400, "INVALID_INPUT", "X-Upload-Id 需要 16-64 位字母数字");
  }
  if (!Number.isSafeInteger(fileSize) || fileSize <= 0 || fileSize > MAX_FILE_BYTES) {
    return apiError(400, "INVALID_INPUT", "X-File-Size 不合法");
  }
  if (!Number.isInteger(index) || !Number.isInteger(total) || index < 0 || total <= 0) {
    return apiError(400, "INVALID_INPUT", "分片序号或总数不合法");
  }

  // totalChunks 必须与 fileSize 推导值一致，不接受自报的任意值
  const expectedTotal = Math.ceil(fileSize / MAX_CHUNK_BYTES);
  if (total !== expectedTotal) {
    return apiError(
      400,
      "INVALID_INPUT",
      `X-Total-Chunks 应为 ${expectedTotal}（按 8MB 切片推导），收到 ${total}`,
    );
  }
  if (index >= total || total > MAX_FILE_CHUNKS) {
    return apiError(400, "INVALID_INPUT", "分片序号或总数不合法");
  }

  // 磁盘达到 85% 直接拒绝新分片，返回 507；不删除 staging，保留续传可能
  const disk = await diskUsage();
  if (disk.usedRatio >= DISK_REJECT_RATIO) {
    return apiError(507, "INSUFFICIENT_STORAGE", "服务器存储空间不足，请稍后重试", {
      "Retry-After": "60",
    });
  }
  // 首片先确认剩余空间能容纳整份文件并留出转码产物余量（≥ 文件大小 ×1.5）
  if (index === 0 && disk.free < fileSize * 1.5) {
    return apiError(507, "INSUFFICIENT_STORAGE", "剩余空间不足以容纳该文件及其转码产物，请稍后重试", {
      "Retry-After": "60",
    });
  }

  const userDir = path.join(STAGING_ROOT, user.id);
  const dir = path.join(userDir, uploadId);

  // 首次写入前检查配额：同时进行的 uploadId 数量、该用户 staging 总字节
  const isNewUpload = !(await stat(dir).then(
    (info) => info.isDirectory(),
    () => false,
  ));
  if (isNewUpload) {
    const siblings = await readdir(userDir, { withFileTypes: true }).catch(() => []);
    const activeUploads = siblings.filter((entry) => entry.isDirectory()).length;
    if (activeUploads >= MAX_ACTIVE_UPLOADS_PER_USER) {
      return apiError(429, "TOO_MANY_UPLOADS", "同时进行中的上传过多，请先完成或放弃其中一个");
    }
    if ((await dirBytes(userDir)) >= MAX_STAGING_BYTES_PER_USER) {
      return apiError(429, "STAGING_QUOTA_EXCEEDED", "暂存空间已用尽，请先完成或放弃未完成的上传");
    }
  }

  // 流式读取并限制 8MB：不能先 arrayBuffer() 再判断，否则超大分片已经整段进内存
  const body = await readBodyLimited(req, MAX_CHUNK_BYTES);
  if (!body.ok) {
    return body.reason === "too_large"
      ? apiError(413, "CHUNK_TOO_LARGE", "单个分片不能超过 8MB")
      : apiError(400, "INVALID_INPUT", "分片内容为空");
  }
  const chunk = Buffer.from(body.bytes);
  if (chunk.byteLength === 0) {
    return apiError(400, "INVALID_INPUT", "分片内容为空");
  }

  // 累计写入量校验：除当前分片外的已写入字节 + 本次分片，不得超过声明的 fileSize。
  // 超出说明客户端在撒谎（声明 1 字节却塞大文件），直接清理并拒绝。
  const alreadyWritten = (await dirBytes(dir)) - (await fileSizeOf(path.join(dir, `chunk-${index}`)));
  if (alreadyWritten + chunk.byteLength > fileSize) {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
    return apiError(413, "UPLOAD_EXCEEDS_DECLARED_SIZE", "分片累计大小超出声明的文件大小，已清理");
  }

  // 单个分片的期望大小：最后一篇允许更小，其余必须是 8MB
  const expectedChunkSize = index === total - 1 ? fileSize - MAX_CHUNK_BYTES * (total - 1) : MAX_CHUNK_BYTES;
  if (chunk.byteLength !== expectedChunkSize) {
    return apiError(400, "INVALID_CHUNK_SIZE", `该分片应为 ${expectedChunkSize} 字节`);
  }

  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, `chunk-${index}`), chunk);

  return ok({ uploadId, received: index + 1, total });
}

async function fileSizeOf(file: string): Promise<number> {
  try {
    const info = await stat(file);
    return info.isFile() ? info.size : 0;
  } catch {
    return 0;
  }
}

export const POST = withRouteLog("/api/upload/chunk", handlePOST);

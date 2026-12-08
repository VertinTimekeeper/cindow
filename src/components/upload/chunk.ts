/**
 * 分片上传的浏览器侧公共代码：切片大小、断点续传记录、状态探测。
 * 只放与 UI 无关的纯函数/轻量请求，供 UploadForm 与 ChunkedUploader 共用。
 */

/** 与 /api/upload/chunk 的 MAX_CHUNK_BYTES 保持一致 */
export const CHUNK_BYTES = 8 * 1024 * 1024;
export const MAX_FILE_BYTES = 2 * 1024 * 1024 * 1024;

/** 断点续传记录：按「文件名 + 大小 + 修改时间」指纹存在 localStorage */
const RESUME_PREFIX = "cindow.upload.v1.";
const RESUME_TTL_MS = 24 * 60 * 60 * 1000;

export type ResumeRecord = {
  uploadId: string;
  totalChunks: number;
  fileSize: number;
  savedAt: number;
};

export class ChunkError extends Error {
  status: number;
  retryable: boolean;

  constructor(message: string, status: number, retryable: boolean) {
    super(message);
    this.name = "ChunkError";
    this.status = status;
    this.retryable = retryable;
  }
}

/** 断点续传的指纹：同一文件重新选择时能对上，改名/改内容即视为新文件 */
export function fingerprintOf(file: File): string {
  return `${file.name}:${file.size}:${file.lastModified}`;
}

export function readResume(file: File): ResumeRecord | null {
  try {
    const raw = localStorage.getItem(RESUME_PREFIX + fingerprintOf(file));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ResumeRecord>;
    if (
      typeof parsed.uploadId !== "string" ||
      typeof parsed.totalChunks !== "number" ||
      typeof parsed.fileSize !== "number" ||
      typeof parsed.savedAt !== "number"
    ) {
      return null;
    }
    if (parsed.fileSize !== file.size) return null;
    if (Date.now() - parsed.savedAt > RESUME_TTL_MS) {
      localStorage.removeItem(RESUME_PREFIX + fingerprintOf(file));
      return null;
    }
    return parsed as ResumeRecord;
  } catch {
    // 隐私模式或存储被禁用：没有续传记录也能正常从头传
    return null;
  }
}

export function writeResume(file: File, record: ResumeRecord) {
  try {
    localStorage.setItem(RESUME_PREFIX + fingerprintOf(file), JSON.stringify(record));
  } catch {
    // 写不进去就退化成「不能跨刷新续传」
  }
}

export function clearResume(file: File) {
  try {
    localStorage.removeItem(RESUME_PREFIX + fingerprintOf(file));
  } catch {
    // 忽略
  }
}

export function isChunkIndex(value: unknown, total: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value < total;
}

export function isRetryable(status: number): boolean {
  // 网络中断 / 超时可重试；4xx 是请求本身的问题，重试也没用；507 空间不足、429 配额也不重试
  if (status === 0 || status === 408 || status === 425) return true;
  if (status === 507 || status === 429) return false;
  return status >= 500;
}

export type UploadProbe = {
  /** 服务端还缺哪些分片（升序） */
  missing: number[];
  /** 服务端已完整收到的分片数 */
  received: number;
  receivedBytes: number;
};

/** 查询服务端已收分片；查不到或一片都没有时返回 null，按新上传处理 */
export async function probeUploadStatus(file: File, uploadId: string): Promise<UploadProbe | null> {
  const total = Math.ceil(file.size / CHUNK_BYTES);
  if (total <= 0) return null;

  const params = new URLSearchParams({
    uploadId,
    totalChunks: String(total),
    fileSize: String(file.size),
  });
  try {
    const response = await fetch(`/api/upload/status?${params}`, { cache: "no-store" });
    if (!response.ok) return null;
    const data = await response.json().catch(() => null);
    const missing: unknown = data?.missing;
    const received = Array.isArray(data?.received) ? data.received.length : 0;
    if (!Array.isArray(missing) || received === 0) return null;

    return {
      missing: missing.filter((value): value is number => isChunkIndex(value, total)),
      received,
      receivedBytes: typeof data.receivedBytes === "number" ? data.receivedBytes : 0,
    };
  } catch {
    return null;
  }
}

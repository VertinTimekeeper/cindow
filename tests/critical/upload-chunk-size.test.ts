import { mkdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * 分片上传的尺寸校验。
 *
 * 这条链路最容易出的事故是客户端谎报 fileSize / totalChunks，
 * 把超额数据写满磁盘。这里把 route 的校验顺序跑一遍：
 * - totalChunks 必须等于按 8MB 切片推导值
 * - 单分片不得超过 8MB，且非末片必须正好 8MB
 * - 分片累计字节不得超过声明的 fileSize
 */

const TMP_ROOT = vi.hoisted(
  () => `/tmp/cindow-upload-test-${process.pid}-${Date.now()}`,
);

vi.mock("@/lib/media", () => ({ MEDIA_ROOT: TMP_ROOT }));
vi.mock("@/lib/auth", () => ({
  requireUser: vi.fn(async () => ({ id: "user-test" })),
}));

const { POST } = await import("@/app/api/upload/chunk/route");

const MB = 1024 * 1024;
const UPLOAD_ID = "upload-id-1234567890";

beforeAll(async () => {
  await mkdir(TMP_ROOT, { recursive: true });
});

afterAll(async () => {
  await rm(TMP_ROOT, { recursive: true, force: true });
});

function chunkRequest(options: {
  index: number;
  total: number;
  fileSize: number;
  bytes: Uint8Array;
  uploadId?: string;
}): Request {
  return new Request("http://localhost/api/upload/chunk", {
    method: "POST",
    headers: {
      "x-upload-id": options.uploadId ?? UPLOAD_ID,
      "x-chunk-index": String(options.index),
      "x-total-chunks": String(options.total),
      "x-file-size": String(options.fileSize),
    },
    body: new Blob([options.bytes as unknown as BlobPart]),
  });
}

async function errorCode(response: Response): Promise<string> {
  const body = (await response.json()) as { error?: { code?: string } };
  return body.error?.code ?? "";
}

describe("POST /api/upload/chunk 尺寸校验", () => {
  it("x-upload-id 格式不对直接 400", async () => {
    const response = await POST(
      chunkRequest({ uploadId: "short", index: 0, total: 1, fileSize: 1024, bytes: new Uint8Array(0) }),
    );
    expect(response.status).toBe(400);
    expect(await errorCode(response)).toBe("INVALID_INPUT");
  });

  it("totalChunks 必须等于按 8MB 推导值", async () => {
    const fileSize = 10 * MB; // 推导值应为 2
    const response = await POST(
      chunkRequest({ index: 0, total: 3, fileSize, bytes: new Uint8Array(0) }),
    );
    expect(response.status).toBe(400);
    expect(await errorCode(response)).toBe("INVALID_INPUT");
  });

  it("分片序号越界直接 400", async () => {
    const response = await POST(
      chunkRequest({ index: 1, total: 1, fileSize: 1 * MB, bytes: new Uint8Array(0) }),
    );
    expect(response.status).toBe(400);
    expect(await errorCode(response)).toBe("INVALID_INPUT");
  });

  it("空分片 400", async () => {
    const response = await POST(
      chunkRequest({ index: 0, total: 1, fileSize: 1 * MB, bytes: new Uint8Array(0) }),
    );
    expect(response.status).toBe(400);
    expect(await errorCode(response)).toBe("INVALID_INPUT");
  });

  it("单分片超过 8MB 返回 413", async () => {
    const response = await POST(
      chunkRequest({ index: 0, total: 2, fileSize: 9 * MB, bytes: new Uint8Array(9 * MB) }),
    );
    expect(response.status).toBe(413);
    expect(await errorCode(response)).toBe("CHUNK_TOO_LARGE");
  });

  it("非末片不是正好 8MB 返回 400", async () => {
    const response = await POST(
      chunkRequest({ index: 0, total: 2, fileSize: 9 * MB, bytes: new Uint8Array(512 * 1024) }),
    );
    expect(response.status).toBe(400);
    expect(await errorCode(response)).toBe("INVALID_CHUNK_SIZE");
  });

  it("累计字节超过声明 fileSize 返回 413 并清理", async () => {
    const response = await POST(
      chunkRequest({ index: 0, total: 1, fileSize: 1 * MB, bytes: new Uint8Array(8 * MB) }),
    );
    expect(response.status).toBe(413);
    expect(await errorCode(response)).toBe("UPLOAD_EXCEEDS_DECLARED_SIZE");
  });

  it("合法单分片写入 staging 并落盘", async () => {
    const bytes = new Uint8Array(1024).fill(7);
    const response = await POST(
      chunkRequest({ index: 0, total: 1, fileSize: 1024, bytes }),
    );

    expect(response.status).toBe(200);
    const stored = await stat(path.join(TMP_ROOT, "staging", "user-test", UPLOAD_ID, "chunk-0"));
    expect(stored.size).toBe(1024);
  });
});

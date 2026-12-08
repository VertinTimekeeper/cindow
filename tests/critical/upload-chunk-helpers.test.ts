import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAX_FILE_BYTES,
  clearResume,
  isChunkIndex,
  isRetryable,
  readResume,
  writeResume,
} from "@/components/upload/chunk";

/**
 * 分片上传共享工具的纯函数测试。
 *
 * 这些逻辑决定「重新选择同一文件能否续传」以及「哪些失败值得重试」，
 * 出错时表现为悄无声息地重传整份文件或对 4xx 反复重试，因此单独覆盖。
 */

const store = new Map<string, string>();
const localStorageMock = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => void store.set(key, value),
  removeItem: (key: string) => void store.delete(key),
};

vi.stubGlobal("localStorage", localStorageMock);

function fakeFile(name: string, size: number, lastModified = 1): File {
  return { name, size, lastModified } as File;
}

beforeEach(() => {
  store.clear();
});

afterAll(() => {
  vi.unstubAllGlobals();
});

describe("断点续传记录", () => {
  it("没有记录时返回 null", () => {
    expect(readResume(fakeFile("a.mp4", 1024))).toBeNull();
  });

  it("写入后能按同一指纹读回", () => {
    const file = fakeFile("a.mp4", 1024);
    const record = { uploadId: "upload-id-1234567890", totalChunks: 1, fileSize: 1024, savedAt: Date.now() };
    writeResume(file, record);

    expect(readResume(file)).toEqual(record);
  });

  it("改名、改大小或改修改时间都视为新文件", () => {
    const record = { uploadId: "upload-id-1234567890", totalChunks: 1, fileSize: 1024, savedAt: Date.now() };
    writeResume(fakeFile("a.mp4", 1024, 1), record);

    expect(readResume(fakeFile("b.mp4", 1024, 1))).toBeNull();
    expect(readResume(fakeFile("a.mp4", 2048, 1))).toBeNull();
    expect(readResume(fakeFile("a.mp4", 1024, 2))).toBeNull();
  });

  it("超过 24 小时的记录失效并被清理", () => {
    const file = fakeFile("a.mp4", 1024);
    const expired = {
      uploadId: "upload-id-1234567890",
      totalChunks: 1,
      fileSize: 1024,
      savedAt: Date.now() - 25 * 60 * 60 * 1000,
    };
    writeResume(file, expired);

    expect(readResume(file)).toBeNull();
    expect(store.size).toBe(0);
  });

  it("记录里的 fileSize 与当前文件不一致时忽略", () => {
    const file = fakeFile("a.mp4", 1024);
    writeResume(file, {
      uploadId: "upload-id-1234567890",
      totalChunks: 1,
      fileSize: 2048,
      savedAt: Date.now(),
    });

    expect(readResume(file)).toBeNull();
  });

  it("JSON 损坏时按没有记录处理", () => {
    const file = fakeFile("a.mp4", 1024);
    writeResume(file, {
      uploadId: "upload-id-1234567890",
      totalChunks: 1,
      fileSize: 1024,
      savedAt: Date.now(),
    });
    store.set(`cindow.upload.v1.${file.name}:${file.size}:${file.lastModified}`, "{oops");

    expect(readResume(file)).toBeNull();
  });

  it("clearResume 删除对应记录", () => {
    const file = fakeFile("a.mp4", 1024);
    writeResume(file, {
      uploadId: "upload-id-1234567890",
      totalChunks: 1,
      fileSize: 1024,
      savedAt: Date.now(),
    });
    clearResume(file);

    expect(store.size).toBe(0);
  });
});

describe("isChunkIndex", () => {
  it("只接受 [0, total) 内的整数", () => {
    expect(isChunkIndex(0, 3)).toBe(true);
    expect(isChunkIndex(2, 3)).toBe(true);
    expect(isChunkIndex(3, 3)).toBe(false);
    expect(isChunkIndex(-1, 3)).toBe(false);
    expect(isChunkIndex(1.5, 3)).toBe(false);
    expect(isChunkIndex("1", 3)).toBe(false);
  });
});

describe("isRetryable", () => {
  it("网络/超时/5xx 可重试", () => {
    for (const status of [0, 408, 425, 500, 502, 503]) {
      expect(isRetryable(status)).toBe(true);
    }
  });

  it("4xx、配额与磁盘不足不重试", () => {
    for (const status of [400, 401, 413, 429, 507]) {
      expect(isRetryable(status)).toBe(false);
    }
  });
});

describe("常量", () => {
  it("单文件上限为 2GB", () => {
    expect(MAX_FILE_BYTES).toBe(2 * 1024 * 1024 * 1024);
  });
});

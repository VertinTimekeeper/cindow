import { createHmac } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { seedUser, seedVideo, startTempDatabase, type TempDb } from "./helpers/temp-db";

/**
 * /media 路由的 Range 与签名契约（直接调用 Route Handler，不经过 HTTP 服务器）。
 *
 * 防的回归：
 * - 未签名/篡改签名不再 403，或漏掉 X-Cindow-Auth / no-store，错误被浏览器缓存；
 * - 有效签名但过期被当成 INVALID（状态头对排障很重要）；
 * - Range 边界算错：206 的 Content-Range/Length 与实际字节不一致，播放器拖动会花屏；
 * - 越界 Range 回 200 整文件（规范要求 416），或 Content-Range 的越界格式写错；
 * - 多段 Range 被强行拼成错误片段（代码约定按 RFC 忽略 Range 回 200）。
 */

const KEY = "critical-media-route-key";
process.env.MEDIA_SIGNING_KEY_PRIMARY = KEY;
delete process.env.MEDIA_SIGNING_KEY_SECONDARY;
process.env.MEDIA_KEYS_FILE = "/nonexistent/cindow-media-keys-for-test.json";

const mediaRoot = await mkdtemp(path.join(os.tmpdir(), "cindow-media-route-"));
process.env.MEDIA_ROOT = mediaRoot;

const started = await startTempDatabase("cindow_media_route");
if (!started.ok) console.warn(`[media-route] 跳过数据库用例：${started.reason}`);

const db: TempDb | null = started.ok ? started.db : null;
const prisma = db?.prisma;
const route = db ? await import("@/app/media/[...path]/route") : null;

const FILE_BYTES = Buffer.alloc(1000, 0x61);

afterAll(async () => {
  await db?.drop();
  await rm(mediaRoot, { recursive: true, force: true }).catch(() => {});
});

function sign(mediaKey: string, expires: number, version = "0"): string {
  return createHmac("sha256", KEY).update(`${mediaKey}:${expires}:${version}`).digest("base64url");
}

type ServeCtx = { params: Promise<{ path: string[] }> };

async function get(url: string, headers: Record<string, string> = {}) {
  // 直接调用 handler 时，[...path] 只包含 /media 之后的段
  const segments = new URL(url).pathname.split("/").filter(Boolean).slice(1);
  const ctx: ServeCtx = { params: Promise.resolve({ path: segments }) };
  return route!.GET(new Request(url, { headers }), ctx);
}

async function withMedia(videoOverrides: { isHidden?: boolean } = {}) {
  const author = await seedUser(prisma!);
  const video = await seedVideo(prisma!, author.id, { isHidden: videoOverrides.isHidden ?? false });
  await mkdir(path.join(mediaRoot, video.id), { recursive: true });
  await writeFile(path.join(mediaRoot, video.id, "clip.mp4"), FILE_BYTES);
  return video;
}

describe.skipIf(!db)("/media Range 与签名", () => {
  it("缺少签名参数：403 INVALID + no-store", async () => {
    const video = await withMedia();

    const response = await get(`http://localhost/media/${video.id}/clip.mp4`);

    expect(response.status).toBe(403);
    expect(response.headers.get("x-cindow-auth")).toBe("INVALID");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("签名被篡改：403 INVALID", async () => {
    const video = await withMedia();
    const expires = Math.floor(Date.now() / 1000) + 300;
    const sig = sign(video.id, expires);
    const tampered = `${sig.slice(0, -2)}${sig.endsWith("AA") ? "BB" : "AA"}`;

    const response = await get(
      `http://localhost/media/${video.id}/clip.mp4?expires=${expires}&sig=${tampered}`,
    );

    expect(response.status).toBe(403);
    expect(response.headers.get("x-cindow-auth")).toBe("INVALID");
  });

  it("签名有效但过期：403 EXPIRED + no-store", async () => {
    const video = await withMedia();
    const expires = Math.floor(Date.now() / 1000) - 60;

    const response = await get(
      `http://localhost/media/${video.id}/clip.mp4?expires=${expires}&sig=${sign(video.id, expires)}`,
    );

    expect(response.status).toBe(403);
    expect(response.headers.get("x-cindow-auth")).toBe("EXPIRED");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("有效签名 + 单段 Range：206 与实际字节精确对应", async () => {
    const video = await withMedia();
    const expires = Math.floor(Date.now() / 1000) + 300;

    const response = await get(
      `http://localhost/media/${video.id}/clip.mp4?expires=${expires}&sig=${sign(video.id, expires)}`,
      { range: "bytes=0-99" },
    );

    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe(`bytes 0-99/${FILE_BYTES.length}`);
    expect(response.headers.get("content-length")).toBe("100");
    expect((await response.arrayBuffer()).byteLength).toBe(100);
  });

  it("越界 Range：416 + Content-Range: bytes */size", async () => {
    const video = await withMedia();
    const expires = Math.floor(Date.now() / 1000) + 300;

    const response = await get(
      `http://localhost/media/${video.id}/clip.mp4?expires=${expires}&sig=${sign(video.id, expires)}`,
      { range: `bytes=${FILE_BYTES.length}-` },
    );

    expect(response.status).toBe(416);
    expect(response.headers.get("content-range")).toBe(`bytes */${FILE_BYTES.length}`);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("多段 Range 按 RFC 忽略，回 200 整文件", async () => {
    const video = await withMedia();
    const expires = Math.floor(Date.now() / 1000) + 300;

    const response = await get(
      `http://localhost/media/${video.id}/clip.mp4?expires=${expires}&sig=${sign(video.id, expires)}`,
      { range: "bytes=0-1,4-5" },
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-length")).toBe(String(FILE_BYTES.length));
    expect((await response.arrayBuffer()).byteLength).toBe(FILE_BYTES.length);
  });

  it("隐藏视频即使签名有效也 404（E4：隐藏即不存在）", async () => {
    const video = await withMedia({ isHidden: true });
    const expires = Math.floor(Date.now() / 1000) + 300;

    const response = await get(
      `http://localhost/media/${video.id}/clip.mp4?expires=${expires}&sig=${sign(video.id, expires)}`,
    );

    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});

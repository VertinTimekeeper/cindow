import { createHmac } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * 媒体短时签名：过期放行顺序与篡改拒绝。
 *
 * 签名载荷固定为 `${mediaKey}:${expires}:${version}`，这里用同一算法自造签名，
 * 验证三件事：
 * 1. 有效签名放行（null）
 * 2. 签名有效但过期 → EXPIRED（不是 INVALID）
 * 3. 签名/路径/版本任一被改 → INVALID
 * 另外校验规范化路径会丢掉查询串，避免拿别人的 sig 套到别的参数上。
 */

const KEY = "unit-test-media-key";
const MEDIA_KEY = "video-1";
const VERSION = "3";

const mod = await import("@/lib/media-sign");

function sign(expires: number, mediaKey = MEDIA_KEY, version = VERSION): string {
  return createHmac("sha256", KEY)
    .update(`${mediaKey}:${expires}:${version}`)
    .digest("base64url");
}

function futureExpires(): number {
  return Math.floor(Date.now() / 1000) + 300;
}

beforeAll(() => {
  process.env.MEDIA_SIGNING_KEY_PRIMARY = KEY;
  delete process.env.MEDIA_SIGNING_KEY_SECONDARY;
  // 指向不存在的密钥文件，确保只读环境变量
  process.env.MEDIA_KEYS_FILE = "/nonexistent/cindow-media-keys-for-test.json";
});

describe("媒体签名校验", () => {
  const pathname = `/media/${MEDIA_KEY}/original.mp4`;

  it("有效签名放行", () => {
    const expires = futureExpires();
    expect(mod.verifyMediaSignature(pathname, String(expires), sign(expires), VERSION)).toBeNull();
  });

  it("签名有效但已过期返回 EXPIRED", () => {
    const expires = Math.floor(Date.now() / 1000) - 60;
    expect(mod.verifyMediaSignature(pathname, String(expires), sign(expires), VERSION)).toBe(
      "EXPIRED",
    );
  });

  it("篡改签名返回 INVALID", () => {
    const expires = futureExpires();
    const sig = sign(expires);
    const tampered = `${sig.slice(0, -2)}${sig.endsWith("AA") ? "BB" : "AA"}`;
    expect(mod.verifyMediaSignature(pathname, String(expires), tampered, VERSION)).toBe("INVALID");
  });

  it("改路径或改 mediaVersion 都让原签名失效", () => {
    const expires = futureExpires();
    const sig = sign(expires);
    expect(
      mod.verifyMediaSignature(`/media/other-video/original.mp4`, String(expires), sig, VERSION),
    ).toBe("INVALID");
    expect(mod.verifyMediaSignature(pathname, String(expires), sig, "4")).toBe("INVALID");
  });

  it("缺参数、过期时间格式不对、路径不在 /media 下都返回 INVALID", () => {
    const expires = futureExpires();
    const sig = sign(expires);
    expect(mod.verifyMediaSignature(pathname, null, sig, VERSION)).toBe("INVALID");
    expect(mod.verifyMediaSignature(pathname, String(expires), null, VERSION)).toBe("INVALID");
    expect(mod.verifyMediaSignature(pathname, "12x", sig, VERSION)).toBe("INVALID");
    expect(mod.verifyMediaSignature("/etc/passwd", String(expires), sig, VERSION)).toBe("INVALID");
  });

  it("冒用其他视频的签名不能通过", () => {
    const expires = futureExpires();
    const otherSig = sign(expires, "other-video");
    expect(mod.verifyMediaSignature(pathname, String(expires), otherSig, VERSION)).toBe("INVALID");
  });
});

describe("媒体路径规范化", () => {
  it("去掉查询串与 hash，只按 pathname 验签", () => {
    expect(mod.canonicalMediaPath("https://cdn.example.com/media/video-1/a.mp4?x=1#t=2")).toBe(
      "/media/video-1/a.mp4",
    );
    expect(mod.mediaKeyFromPath("/media/video-1/a.mp4?expires=1&sig=x")).toBe("video-1");
    expect(mod.mediaKeyFromPath("/not-media/video-1/a.mp4")).toBeNull();
  });

  it("expires 按时间桶量化，且始终晚于当前时间", () => {
    const now = Date.now();
    const expires = mod.mediaExpiresAt(now);
    expect(expires).toBeGreaterThan(Math.floor(now / 1000));
  });
});

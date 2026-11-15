import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { VIDEO_COMPLETED_CHANNEL, VIDEO_COMPLETED_EVENT } from "@/lib/constants/events";

/**
 * NOTIFY 常量契约：worker 发频道、SSE 订阅频道、前端收事件名三处必须一致。
 *
 * 防的回归：某处把 `video_completed` 写成字面量后单独改名字符串，
 * 转码完成后首页不再自动刷新，而且没有任何报错——只能靠这条测试发现。
 */

const REPO_ROOT = fileURLToPath(new URL("../..", import.meta.url));
const SOURCES = {
  "发送方（notify.ts）": "src/lib/events/notify.ts",
  "订阅方（subscriber.ts）": "src/lib/events/subscriber.ts",
  "SSE 出口（events/stream/route.ts）": "src/app/api/events/stream/route.ts",
};

function source(relative: string): string {
  return readFileSync(path.join(REPO_ROOT, relative), "utf8");
}

describe("转码完成事件常量", () => {
  it("频道名就是 PostgreSQL 可用的标识符，且与 SSE 事件名一致", () => {
    expect(VIDEO_COMPLETED_CHANNEL).toBe("video_completed");
    expect(VIDEO_COMPLETED_EVENT).toBe("video_completed");
    expect(VIDEO_COMPLETED_CHANNEL).toMatch(/^[a-z_][a-z0-9_]*$/);
    expect(VIDEO_COMPLETED_CHANNEL.length).toBeLessThanOrEqual(63);
  });

  it("发送/订阅/SSE 三处都引用常量，而不是各自硬编码字符串", () => {
    for (const [label, relative] of Object.entries(SOURCES)) {
      const code = source(relative);
      expect(code, `${label} 应从 constants/events 导入常量`).toMatch(
        /from\s+["'][^"']*constants\/events["']/,
      );
      expect(code, `${label} 不应把频道/事件名字面量写死`).not.toMatch(
        /["']video_completed["']/,
      );
    }
  });
});

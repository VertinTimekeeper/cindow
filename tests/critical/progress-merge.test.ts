import { describe, expect, it } from "vitest";
import {
  PROGRESS_EQUIVALENT_TOLERANCE_SEC,
  parseLocalProgress,
  resolveResumePoint,
} from "@/lib/progress-merge";

/**
 * 跨设备续播合并规则。
 *
 * 规则口径（详见 src/lib/progress-merge.ts）：
 * - 取 updatedAt 较新的一份，不取最大进度；
 * - 位置差在容差内视为等价，静默走本地；
 * - 服务端胜出时给一次续播提示；
 * - 胜出位置 ≤5s 或到片尾时从头播。
 */

const NOW = Date.parse("2026-11-15T12:00:00.000Z");
const MINUTE = 60_000;

describe("跨设备续播合并", () => {
  it("只有本地进度：直接本地续播，不提示", () => {
    const plan = resolveResumePoint({
      local: { progressSec: 120, updatedAt: NOW },
      server: null,
      durationSec: 600,
    });

    expect(plan).toMatchObject({
      source: "local",
      startAt: 120,
      showResumePrompt: false,
      reason: "local-only",
    });
  });

  it("只有服务端进度（换设备）：用服务端并给续播提示", () => {
    const plan = resolveResumePoint({
      local: null,
      server: { progressSec: 300, updatedAt: NOW },
      durationSec: 600,
    });

    expect(plan).toMatchObject({
      source: "server",
      startAt: 300,
      showResumePrompt: true,
      reason: "server-only",
    });
  });

  it("服务端更新：以服务端为准并提示，即使本地更靠后", () => {
    const plan = resolveResumePoint({
      local: { progressSec: 500, updatedAt: NOW - MINUTE },
      server: { progressSec: 180, updatedAt: NOW },
      durationSec: 600,
    });

    expect(plan).toMatchObject({
      source: "server",
      startAt: 180,
      showResumePrompt: true,
      reason: "server-newer",
    });
  });

  it("本地更新：静默用本地，不提示", () => {
    const plan = resolveResumePoint({
      local: { progressSec: 90, updatedAt: NOW },
      server: { progressSec: 400, updatedAt: NOW - MINUTE },
      durationSec: 600,
    });

    expect(plan).toMatchObject({
      source: "local",
      startAt: 90,
      showResumePrompt: false,
      reason: "local-newer",
    });
  });

  it("差值在容差内：视为等价，用本地且不打扰", () => {
    const plan = resolveResumePoint({
      local: { progressSec: 300, updatedAt: NOW - MINUTE },
      server: {
        progressSec: 300 + PROGRESS_EQUIVALENT_TOLERANCE_SEC,
        updatedAt: NOW,
      },
      durationSec: 600,
    });

    expect(plan).toMatchObject({
      source: "local",
      startAt: 300,
      showResumePrompt: false,
      reason: "equivalent",
    });
  });

  it("progressSec 超时长：从头播，不续播也不提示", () => {
    const plan = resolveResumePoint({
      local: null,
      server: { progressSec: 9999, updatedAt: NOW },
      durationSec: 600,
    });

    expect(plan).toEqual({
      source: "none",
      startAt: 0,
      showResumePrompt: false,
      reason: "out-of-range",
    });
  });

  it("贴近片尾（含服务端 95% 看完点）：从头播", () => {
    const plan = resolveResumePoint({
      local: null,
      server: { progressSec: 594, updatedAt: NOW },
      durationSec: 600,
    });

    expect(plan.startAt).toBe(0);
    expect(plan.showResumePrompt).toBe(false);
    expect(plan.reason).toBe("out-of-range");
  });

  it("刚开头几秒：没有续播价值，从头播", () => {
    const plan = resolveResumePoint({
      local: { progressSec: 3, updatedAt: NOW },
      server: null,
      durationSec: 600,
    });

    expect(plan.startAt).toBe(0);
    expect(plan.showResumePrompt).toBe(false);
    expect(plan.reason).toBe("too-early");
  });

  it("时长未知时不做片尾判定，仍按时间较新者续播", () => {
    const plan = resolveResumePoint({
      local: null,
      server: { progressSec: 9999, updatedAt: NOW },
      durationSec: null,
    });

    expect(plan).toMatchObject({ source: "server", startAt: 9999, showResumePrompt: true });
  });

  it("非法进度值按缺失处理", () => {
    expect(
      resolveResumePoint({ local: { progressSec: Number.NaN, updatedAt: NOW }, server: null }),
    ).toMatchObject({ source: "none", startAt: 0, reason: "no-progress" });

    expect(
      resolveResumePoint({ local: { progressSec: -10, updatedAt: NOW }, server: null }),
    ).toMatchObject({ source: "none", startAt: 0, reason: "no-progress" });
  });
});

describe("本地进度解析", () => {
  it("兼容旧的纯数字格式（无时间戳）", () => {
    expect(parseLocalProgress("123")).toEqual({ progressSec: 123, updatedAt: null });
  });

  it("读取新 JSON 格式的秒数与时间戳", () => {
    expect(parseLocalProgress(JSON.stringify({ sec: 88, at: NOW }))).toEqual({
      progressSec: 88,
      updatedAt: NOW,
    });
  });

  it("坏数据返回 null，不抛错", () => {
    expect(parseLocalProgress(null)).toBeNull();
    expect(parseLocalProgress("")).toBeNull();
    expect(parseLocalProgress("abc")).toBeNull();
    expect(parseLocalProgress("{not-json")).toBeNull();
    expect(parseLocalProgress(JSON.stringify({ sec: "x" }))).toBeNull();
  });

  it("旧格式本地记录遇到更新的服务端记录：服务端胜出", () => {
    const local = parseLocalProgress("120");
    const plan = resolveResumePoint({
      local,
      server: { progressSec: 400, updatedAt: NOW },
      durationSec: 600,
    });

    expect(plan).toMatchObject({ source: "server", startAt: 400, showResumePrompt: true });
  });
});

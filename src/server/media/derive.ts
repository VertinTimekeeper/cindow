import { spawn } from "node:child_process";
import { stat } from "node:fs/promises";
import path from "node:path";
import { makePoster, run } from "@/lib/media";
import { MAX_VIDEO_DURATION_SEC } from "./limits";

/**
 * 转码产物生成：ffprobe 校验 + 720p/480p 编码 + WebP 封面。
 *
 * 编码参数与 `docs/decisions.md`「转码编码参数」一致：
 * - 720p：libx264 high@4.1，2500k / maxrate 3000k，1280×720，30fps CFR
 * - 480p：libx264 main@3.1，1000k / maxrate 1200k，854×480，30fps CFR
 * - 音频统一 AAC 48kHz 双声道，输出 +faststart
 *
 * 所有产物先写到调用方给的临时目录，全部成功后再由队列原子 rename 进媒体目录。
 */

export type TranscodeHeight = 720 | 480;

export const POSTER_WIDTH = 1280;
export const POSTER_HEIGHT = 720;
export const THUMB_WIDTH = 480;
export const THUMB_HEIGHT = 270;

const ENCODE_TIMEOUT_MS = 60 * 60 * 1000;
const PROBE_TIMEOUT_MS = 30 * 1000;

const PROFILES: Record<
  TranscodeHeight,
  { profile: string; level: string; width: number; height: number; bitrate: string; maxrate: string; bufsize: string }
> = {
  720: {
    profile: "high",
    level: "4.1",
    width: 1280,
    height: 720,
    bitrate: "2500k",
    maxrate: "3000k",
    bufsize: "5000k",
  },
  480: {
    profile: "main",
    level: "3.1",
    width: 854,
    height: 480,
    bitrate: "1000k",
    maxrate: "1200k",
    bufsize: "2000k",
  },
};

const ALLOWED_CONTAINERS = ["mp4", "mov", "matroska", "webm"];

type RunResult = { code: number; stderr: string };

function runNice(args: string[], timeoutMs = ENCODE_TIMEOUT_MS): Promise<RunResult> {
  return new Promise((resolve) => {
    const child = spawn("nice", ["-n", "19", "ffmpeg", ...args], {
      stdio: ["ignore", "ignore", "pipe"],
    });
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);

    child.stderr.on("data", (chunk) => (stderr += chunk.toString()));
    child.on("error", () => {
      clearTimeout(timer);
      resolve({ code: -1, stderr });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, stderr });
    });
  });
}

let fpsFlag: Promise<"-fps_mode" | "-vsync"> | null = null;

/** `-fps_mode` 从 ffmpeg 5.1 起可用，旧版本降级到等价的 `-vsync cfr` */
function getFpsFlag(): Promise<"-fps_mode" | "-vsync"> {
  fpsFlag ??= new Promise((resolve) => {
    const child = spawn("nice", ["-n", "19", "ffmpeg", "-version"], {
      stdio: ["ignore", "pipe", "ignore"],
    });
    let stdout = "";

    child.stdout.on("data", (chunk) => (stdout += chunk.toString()));
    child.on("error", () => resolve("-vsync"));
    child.on("close", () => {
      const match = /ffmpeg version n?(\d+)\.(\d+)/.exec(stdout);
      const major = Number(match?.[1] ?? 0);
      const minor = Number(match?.[2] ?? 0);
      resolve(major > 5 || (major === 5 && minor >= 1) ? "-fps_mode" : "-vsync");
    });
  });
  return fpsFlag;
}

function parseRate(value: unknown): number {
  if (typeof value !== "string") return 0;
  const [num, den] = value.split("/").map(Number);
  if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0) return 0;
  return num / den;
}

export type ProbeResult =
  | { ok: true; durationSec: number; width: number; height: number; container: string }
  | { ok: false; reason: string };

type FfprobeStream = {
  codec_type?: string;
  width?: number;
  height?: number;
  duration?: string;
  r_frame_rate?: string;
  avg_frame_rate?: string;
  tags?: { rotate?: string };
  side_data_list?: Array<{ rotation?: number | string }>;
};

type FfprobeOutput = {
  streams?: FfprobeStream[];
  format?: { duration?: string; format_name?: string };
};

/**
 * 校验容器、视频流、旋转与帧率。
 * 任何一项不通过都返回 permanent，调用方应清理原片并把稿件置为转码失败（failed）。
 */
export async function probeVideo(file: string): Promise<ProbeResult> {
  const res = await run(
    "ffprobe",
    ["-v", "error", "-print_format", "json", "-show_streams", "-show_format", file],
    PROBE_TIMEOUT_MS,
  );
  if (res.code !== 0) {
    return { ok: false, reason: "视频无法解析（ffprobe 读取失败）" };
  }

  let parsed: FfprobeOutput;
  try {
    parsed = JSON.parse(res.stdout) as FfprobeOutput;
  } catch {
    return { ok: false, reason: "视频无法解析（ffprobe 输出不是合法 JSON）" };
  }

  const stream = parsed.streams?.find((item) => item.codec_type === "video");
  if (!stream) return { ok: false, reason: "文件里没有视频流" };

  const format = parsed.format ?? {};
  const container = String(format.format_name ?? "");
  if (!ALLOWED_CONTAINERS.some((name) => container.includes(name))) {
    return { ok: false, reason: `不支持的容器格式：${container || "未知"}` };
  }

  const durationSec = Number(format.duration ?? stream.duration ?? 0);
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    return { ok: false, reason: "无法读取视频时长" };
  }

  const rotationFromSideData = stream.side_data_list?.find((item) => item.rotation !== undefined)?.rotation;
  const rotation = Math.abs(Number(rotationFromSideData ?? stream.tags?.rotate ?? 0)) % 360;
  if (rotation !== 0) {
    return { ok: false, reason: `视频带有旋转信息（rotation=${rotation}），暂不支持` };
  }

  const fps = parseRate(stream.r_frame_rate);
  const avgFps = parseRate(stream.avg_frame_rate);
  if (fps > 0 && avgFps > 0 && Math.abs(fps - avgFps) / Math.max(fps, avgFps) > 0.05) {
    return { ok: false, reason: "视频是可变帧率（VFR），暂不支持" };
  }

  const width = Number(stream.width ?? 0);
  const height = Number(stream.height ?? 0);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return { ok: false, reason: "无法读取视频分辨率" };
  }

  return { ok: true, durationSec, width, height, container };
}

async function encodeClip(input: string, output: string, height: TranscodeHeight): Promise<RunResult> {
  const profile = PROFILES[height];
  const fpsMode = await getFpsFlag();

  return runNice([
    "-hide_banner",
    "-y",
    "-i",
    input,
    // worker 容器只分到不到 1 个 CPU，多线程互相拖慢
    "-threads",
    "1",
    "-vf",
    `scale=${profile.width}:${profile.height}`,
    "-c:v",
    "libx264",
    "-profile:v",
    profile.profile,
    "-level",
    profile.level,
    "-b:v",
    profile.bitrate,
    "-maxrate",
    profile.maxrate,
    "-bufsize",
    profile.bufsize,
    "-pix_fmt",
    "yuv420p",
    "-r",
    "30",
    fpsMode,
    "cfr",
    "-c:a",
    "aac",
    "-ar",
    "48000",
    "-ac",
    "2",
    "-b:a",
    "128k",
    "-movflags",
    "+faststart",
    output,
  ]);
}

export type Derivative = {
  label: "720p" | "480p";
  width: number;
  height: number;
  bitrate: number;
  file: string;
  fileName: string;
  filesize: number;
};

export type BuildResult =
  | {
      ok: true;
      durationSec: number;
      sourceWidth: number;
      sourceHeight: number;
      derivatives: Derivative[];
      posterPath: string;
      thumbPath: string;
    }
  | { ok: false; reason: string; permanent: boolean };

export type ProgressReporter = (progress: number) => Promise<void> | void;

/**
 * 生成全部转码产物。成功时文件都还在临时目录里，由调用方负责 rename。
 * 源高 <720 时不产 720p，只产 480p；产不出任何清晰度视为失败。
 */
export async function buildDerivatives(
  originalPath: string,
  tmpDir: string,
  onProgress: ProgressReporter = () => {},
): Promise<BuildResult> {
  const probe = await probeVideo(originalPath);
  if (!probe.ok) {
    return { ok: false, reason: probe.reason, permanent: true };
  }
  if (probe.durationSec > MAX_VIDEO_DURATION_SEC) {
    return {
      ok: false,
      reason: `视频时长超过 ${MAX_VIDEO_DURATION_SEC / 60} 分钟上限`,
      permanent: true,
    };
  }

  await onProgress(15);

  const heights: TranscodeHeight[] = probe.height >= 720 ? [720, 480] : [480];
  const derivatives: Derivative[] = [];
  const errors: string[] = [];

  for (let index = 0; index < heights.length; index += 1) {
    const height = heights[index];
    const profile = PROFILES[height];
    const fileName = `clip-${height}.mp4`;
    const file = path.join(tmpDir, fileName);
    const result = await encodeClip(originalPath, file, height);

    if (result.code !== 0) {
      errors.push(`${height}p: ${result.stderr.slice(-400)}`);
      continue;
    }

    const info = await stat(file);
    derivatives.push({
      label: height === 720 ? "720p" : "480p",
      width: profile.width,
      height: profile.height,
      bitrate: height === 720 ? 2500 : 1000,
      file,
      fileName,
      filesize: info.size,
    });
    await onProgress(15 + Math.round(((index + 1) / (heights.length + 1)) * 60));
  }

  if (derivatives.length === 0) {
    return {
      ok: false,
      reason: `转码失败：${errors[errors.length - 1] ?? "ffmpeg 没有产出任何清晰度"}`,
      permanent: false,
    };
  }

  // 封面从最高清晰度产物上抽帧，避免原片编码异常导致封面全黑
  const posterSource = derivatives.reduce((best, item) => (item.height > best.height ? item : best)).file;
  const posterPath = path.join(tmpDir, "poster.webp");
  const thumbPath = path.join(tmpDir, "thumb.webp");
  const atSec = Math.min(1, Math.max(0, probe.durationSec / 2));

  const [poster, thumb] = await Promise.all([
    makePoster(posterSource, posterPath, POSTER_WIDTH, POSTER_HEIGHT, atSec, 80),
    makePoster(posterSource, thumbPath, THUMB_WIDTH, THUMB_HEIGHT, atSec, 75),
  ]);
  if (poster.code !== 0 || thumb.code !== 0) {
    return {
      ok: false,
      reason: `封面生成失败：${(poster.stderr || thumb.stderr).slice(-400)}`,
      permanent: false,
    };
  }

  await onProgress(85);

  return {
    ok: true,
    durationSec: probe.durationSec,
    sourceWidth: probe.width,
    sourceHeight: probe.height,
    derivatives,
    posterPath,
    thumbPath,
  };
}

import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { notifyVideoCompleted } from "../src/lib/events/notify";

/**
 * 转码 worker 的 ffmpeg 调用。
 *
 * 真正消费队列的循环要等上传链路从「请求内同步转码」切到异步后才接进来；
 * 这里先把编码参数、进程启动方式与完成通知固化。
 *
 * 用法：tsx scripts/worker.ts <videoId> <input> <output> <720|480>
 */

export type TranscodeHeight = 720 | 480;

const TIMEOUT_MS = 30 * 60 * 1000;

const PROFILES: Record<TranscodeHeight, { profile: string; level: string }> = {
  720: { profile: "high", level: "4.1" },
  480: { profile: "main", level: "3.1" },
};

type RunResult = { code: number; stderr: string };

/** 用 nice -n 19 启动 ffmpeg，把转码对 Web 进程的 CPU 抢占降到最低 */
function runNice(args: string[], timeoutMs = TIMEOUT_MS): Promise<RunResult> {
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

/**
 * `-fps_mode` 从 ffmpeg 5.1 起才可用；4.x 及更早版本要用等价的 `-vsync cfr`。
 * 运行时探测一次版本，低于 5.1 自动降级，避免固定镜像版本之外的环境直接报未知参数。
 */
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

export async function transcodeClip(input: string, output: string, height: TranscodeHeight): Promise<RunResult> {
  const { profile, level } = PROFILES[height];
  const fpsMode = await getFpsFlag();

  return runNice([
    "-hide_banner",
    "-y",
    "-i",
    input,
    // 单线程编码：worker 容器只分 0.75 CPU，多线程反而互相拖慢
    "-threads",
    "1",
    "-vf",
    `scale=-2:${height}`,
    "-c:v",
    "libx264",
    "-profile:v",
    profile,
    "-level",
    level,
    "-pix_fmt",
    "yuv420p",
    fpsMode,
    "cfr",
    "-c:a",
    "aac",
    "-ar",
    "48000",
    "-ac",
    "2",
    "-movflags",
    "+faststart",
    output,
  ]);
}

async function main() {
  const [videoId, input, output, heightArg] = process.argv.slice(2);
  const height = Number(heightArg);

  if (!videoId || !input || !output || (height !== 720 && height !== 480)) {
    console.error("用法: tsx scripts/worker.ts <videoId> <input> <output> <720|480>");
    process.exit(2);
  }

  const { code, stderr } = await transcodeClip(input, output, height);
  if (code !== 0) {
    console.error(stderr.slice(-2000));
    process.exit(code);
  }

  await notifyVideoCompleted(videoId);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  void main();
}

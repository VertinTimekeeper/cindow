#!/usr/bin/env node
/**
 * tests/e2e 入口：起独立端口的 `next start` → 启动本机 headless Chrome → 逐条跑用例。
 *
 * 约定：
 * - 不复用 3000 端口；端口默认随机取空闲端口，也可用 E2E_PORT 指定。
 * - 每条用例一个独立的浏览器上下文（Cookie / 存储互不影响），可单跑。
 * - 失败先重试一次（用于标记 flaky），两次都失败则截屏并让退出码为 1。
 * - 所有临时账号 / 视频带 e2e_<runId>_ 前缀，结束时统一清理，不碰 demo 与种子数据。
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { assert } from "./lib/assert.mjs";
import { apiLogin } from "./lib/api.mjs";
import { freePort, launchChrome, sleep } from "./lib/cdp.mjs";
import { createFixture, newRunId } from "./lib/fixtures.mjs";
import * as loginLike from "./cases/01-login-like.mjs";
import * as searchTag from "./cases/02-search-tag-filter.mjs";
import * as chunkedUpload from "./cases/03-chunked-upload.mjs";
import * as commentTombstone from "./cases/04-comment-tombstone.mjs";
import * as notifications from "./cases/05-notifications.mjs";
import * as responsive from "./cases/06-responsive-375.mjs";
import * as softNotFound from "./cases/07-soft-404-probe.mjs";
import * as httpContract from "./cases/08-http-contract-probe.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "../..");
// 并行任务频繁 build 时，.next 可能被反复改写；可用 E2E_APP_DIR 指向一份独立的构建目录
const APP_DIR = process.env.E2E_APP_DIR ? path.resolve(process.env.E2E_APP_DIR) : REPO_ROOT;
const ARTIFACTS = path.join(HERE, "artifacts");
const CASES = [
  loginLike,
  searchTag,
  chunkedUpload,
  commentTombstone,
  notifications,
  responsive,
  softNotFound,
  httpContract,
];
const ATTEMPT_TIMEOUT_MS = 180_000;

if (typeof process.loadEnvFile === "function") {
  try {
    process.loadEnvFile(path.join(REPO_ROOT, ".env"));
  } catch {
    /* 没有 .env 时按已有环境变量运行 */
  }
}

function parseArgs(argv) {
  const only = argv.find((arg) => arg.startsWith("--only="))?.slice("--only=".length);
  return { only };
}

function withTimeout(promise, ms, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} 超时（${ms}ms）`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

async function startServer(port, logFile) {
  const nextBin = path.join(APP_DIR, "node_modules", "next", "dist", "bin", "next");
  if (!existsSync(nextBin)) throw new Error(`找不到 next 可执行文件：${nextBin}`);
  if (!existsSync(path.join(APP_DIR, ".next", "BUILD_ID"))) {
    throw new Error(
      `没有生产构建产物（${path.join(APP_DIR, ".next")}）。请先执行 \`npm run build\`（本脚本只负责 start）。`,
    );
  }

  const logChunks = [];
  const child = spawn(process.execPath, [nextBin, "start", "-p", String(port)], {
    cwd: APP_DIR,
    env: {
      ...process.env,
      NODE_ENV: "production",
      // 生产模式启动自检要求 AUTH_SECRET；测试实例单独给一个，不改仓库 .env
      AUTH_SECRET: process.env.AUTH_SECRET || "cindow-e2e-only-secret-0123456789abcdef",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const append = (chunk) => {
    logChunks.push(String(chunk));
    if (logChunks.length > 400) logChunks.shift();
  };
  child.stdout.on("data", append);
  child.stderr.on("data", append);

  const baseUrl = `http://localhost:${port}`;
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      await writeFile(logFile, logChunks.join(""), "utf8").catch(() => {});
      throw new Error(`next start 提前退出（code=${child.exitCode}）：\n${logChunks.join("").slice(-3000)}`);
    }
    try {
      // healthz 可能因磁盘/队列阈值返回 503，这里只要求端口已经能响应
      await fetch(`${baseUrl}/healthz`, { signal: AbortSignal.timeout(3000) });
      await writeFile(logFile, logChunks.join(""), "utf8").catch(() => {});
      return { child, baseUrl };
    } catch {
      await sleep(400);
    }
  }
  child.kill("SIGKILL");
  await writeFile(logFile, logChunks.join(""), "utf8").catch(() => {});
  throw new Error(`next start 在 90s 内没有响应：\n${logChunks.join("").slice(-3000)}`);
}

async function stopServer(child) {
  if (!child || child.exitCode !== null) return;
  child.kill("SIGTERM");
  const deadline = Date.now() + 8000;
  while (child.exitCode === null && Date.now() < deadline) await sleep(200);
  if (child.exitCode === null) child.kill("SIGKILL");
}

function buildContext({ page, baseUrl, fixture, screenshot }) {
  return {
    page,
    baseUrl,
    // 用例需要写入被 next start 读取的 MEDIA_ROOT 时，必须跟着独立构建目录走
    appDir: APP_DIR,
    fixture,
    assert,
    sleep,
    screenshot,
    async login(user) {
      const session = await apiLogin(baseUrl, user.username, user.password);
      await page.setCookie({ name: "cindow_session", value: session.token, url: baseUrl });
      return session;
    },
    apiAs(user) {
      return apiLogin(baseUrl, user.username, user.password);
    },
  };
}

async function main() {
  const { only } = parseArgs(process.argv.slice(2));
  const cases = only
    ? CASES.filter((item) => item.name.includes(only) || item.title.includes(only))
    : CASES;
  if (cases.length === 0) {
    console.error(`没有匹配 --only=${only} 的用例`);
    process.exit(2);
  }

  await mkdir(ARTIFACTS, { recursive: true });
  const port = Number(process.env.E2E_PORT) || (await freePort());
  if (port === 3000) {
    throw new Error("E2E_PORT 不能是 3000：测试必须占用独立端口，避免干扰正在运行的开发服务。");
  }
  const debugPort = await freePort();

  console.log(`[e2e] 启动 next start：${port}（Chrome 调试端口 ${debugPort}）`);
  const server = await startServer(port, path.join(ARTIFACTS, "server.log"));
  let browser = null;
  const results = [];

  try {
    browser = await launchChrome({ debugPort });
    console.log(`[e2e] Chrome 就绪，开始 ${cases.length} 条用例\n`);

    for (const testCase of cases) {
      const attempts = [];
      let passed = false;
      let flaky = false;

      for (let attempt = 1; attempt <= 2 && !passed; attempt += 1) {
        const runId = newRunId();
        const fixture = createFixture(runId);
        const context = await browser.newContext();
        const page = await context.newPage();
        const screenshot = async (suffix) => {
          const file = path.join(
            ARTIFACTS,
            `${testCase.name}-a${attempt}-${suffix}-${Date.now()}.png`,
          );
          await page.screenshot(file).catch(() => {});
          return file;
        };
        const ctx = buildContext({ page, baseUrl: server.baseUrl, fixture, screenshot });
        const started = Date.now();

        try {
          await withTimeout(testCase.run(ctx), ATTEMPT_TIMEOUT_MS, testCase.name);
          passed = true;
          flaky = attempt > 1;
          console.log(
            `  ${flaky ? "◐ flaky" : "✓ pass "} ${testCase.name}  ${Date.now() - started}ms`,
          );
        } catch (error) {
          const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
          const shot = await screenshot("fail");
          attempts.push({ attempt, message, shot });
          console.log(
            `  ${attempt === 1 ? "✗ fail " : "✗ fail "} ${testCase.name}（第 ${attempt} 次）${Date.now() - started}ms`,
          );
          console.log(`        截图：${shot}`);
          console.log(
            message
              .split("\n")
              .slice(0, 6)
              .map((line) => `        ${line}`)
              .join("\n"),
          );
        } finally {
          await context.close().catch(() => {});
          await fixture.cleanup().catch((error) => {
            console.error(`[e2e] 清理 ${runId} 失败：`, error?.message ?? error);
          });
          await fixture.disconnect();
        }
      }

      results.push({
        name: testCase.name,
        title: testCase.title,
        passed,
        flaky,
        attempts,
      });
    }
  } finally {
    if (browser) await browser.close().catch(() => {});
    await stopServer(server.child);
  }

  const passed = results.filter((item) => item.passed).length;
  const failed = results.length - passed;
  const flakyList = results.filter((item) => item.flaky);

  console.log("\n===== 汇总 =====");
  for (const item of results) {
    const state = item.passed ? (item.flaky ? "通过（flaky）" : "通过") : "失败";
    console.log(`- ${item.name}：${state}`);
  }
  console.log(`共 ${results.length} 条：通过 ${passed}，失败 ${failed}，其中 flaky ${flakyList.length}`);

  await writeFile(
    path.join(ARTIFACTS, "last-run.json"),
    JSON.stringify({ at: new Date().toISOString(), port, results }, null, 2),
    "utf8",
  ).catch(() => {});

  process.exit(failed > 0 ? 1 : 0);
}

main().catch(async (error) => {
  console.error("[e2e] 运行失败：", error);
  process.exit(1);
});

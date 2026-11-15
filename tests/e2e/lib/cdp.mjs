/**
 * 极简 Chrome DevTools Protocol 驱动。
 *
 * 不引入 puppeteer / playwright：直接启动本机 Chrome 的 headless 模式，
 * 用 Node 自带的 WebSocket 说 CDP，因此不需要下载任何浏览器二进制。
 * 只实现本套用例需要的子集：导航、求值、真实鼠标点击、键盘输入、文件选择、截图、视口模拟。
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 取一个空闲端口，避免和 3000 / 其它测试进程抢端口 */
export async function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].filter(Boolean);

export function findChrome() {
  const hit = CHROME_CANDIDATES.find((candidate) => existsSync(candidate));
  if (!hit) {
    throw new Error(
      "找不到 Chrome/Chromium。请安装 Google Chrome，或用 CHROME_PATH=/path/to/chrome 指定可执行文件。",
    );
  }
  return hit;
}

class Connection {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    ws.addEventListener("message", (event) => {
      void this.#handle(event);
    });
  }

  async #handle(event) {
    let raw = event.data;
    if (typeof raw !== "string") {
      if (raw instanceof Blob) raw = await raw.text();
      else raw = Buffer.from(raw).toString("utf8");
    }
    let message;
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    if (message.id && this.pending.has(message.id)) {
      const entry = this.pending.get(message.id);
      this.pending.delete(message.id);
      clearTimeout(entry.timer);
      if (message.error) entry.reject(new Error(`${message.error.message} (${message.error.code})`));
      else entry.resolve(message.result ?? {});
      return;
    }
    if (message.method) {
      const handlers = this.listeners.get(message.method);
      if (handlers) {
        for (const handler of [...handlers]) handler(message.params ?? {}, message.sessionId);
      }
    }
  }

  send(method, params = {}, sessionId) {
    const id = this.nextId++;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP 超时：${method}`));
      }, 30000);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify(payload));
    });
  }

  on(method, handler) {
    if (!this.listeners.has(method)) this.listeners.set(method, new Set());
    this.listeners.get(method).add(handler);
    return () => this.listeners.get(method)?.delete(handler);
  }

  close() {
    try {
      this.ws.close();
    } catch {
      /* 已断开 */
    }
  }
}

export class Browser {
  constructor(connection, process_, userDataDir) {
    this.connection = connection;
    this.process = process_;
    this.userDataDir = userDataDir;
  }

  send(method, params) {
    return this.connection.send(method, params);
  }

  async newContext() {
    const { browserContextId } = await this.send("Target.createBrowserContext", {});
    return new BrowserContext(this, browserContextId);
  }

  async close() {
    this.connection.close();
    if (this.process && !this.process.killed) {
      this.process.kill("SIGTERM");
      setTimeout(() => {
        if (this.process && this.process.exitCode === null) this.process.kill("SIGKILL");
      }, 3000).unref?.();
    }
    await rm(this.userDataDir, { recursive: true, force: true }).catch(() => {});
  }
}

class BrowserContext {
  constructor(browser, browserContextId) {
    this.browser = browser;
    this.browserContextId = browserContextId;
  }

  async newPage() {
    const { targetId } = await this.browser.send("Target.createTarget", {
      url: "about:blank",
      browserContextId: this.browserContextId,
    });
    const { sessionId } = await this.browser.send("Target.attachToTarget", {
      targetId,
      flatten: true,
    });
    const page = new Page(this.browser, sessionId);
    await page.init();
    return page;
  }

  async close() {
    await this.browser
      .send("Target.disposeBrowserContext", { browserContextId: this.browserContextId })
      .catch(() => {});
  }
}

export class Page {
  constructor(browser, sessionId) {
    this.browser = browser;
    this.sessionId = sessionId;
  }

  send(method, params) {
    return this.browser.connection.send(method, params, this.sessionId);
  }

  on(method, handler) {
    return this.browser.connection.on(method, (params, sessionId) => {
      if (sessionId === this.sessionId) handler(params);
    });
  }

  async init() {
    await this.send("Page.enable");
    await this.send("Runtime.enable");
    await this.send("Network.enable");
    await this.setViewport({ width: 1280, height: 900 });
  }

  async setViewport({ width, height, mobile = false }) {
    await this.send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile,
    });
    await this.send("Emulation.setTouchEmulationEnabled", {
      enabled: mobile,
      maxTouchPoints: mobile ? 5 : 1,
    });
  }

  async setCookie({ name, value, url, httpOnly = true }) {
    const result = await this.send("Network.setCookie", { name, value, url, httpOnly });
    if (result && result.success === false) throw new Error(`写入 Cookie 失败：${name}`);
  }

  async evaluate(expression, { awaitPromise = true } = {}) {
    const result = await this.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise,
      userGesture: true,
    });
    if (result.exceptionDetails) {
      const detail =
        result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? "未知异常";
      throw new Error(`页面求值失败：${detail}\n${expression}`);
    }
    return result.result?.value;
  }

  async goto(url, { timeout = 30000 } = {}) {
    const loaded = new Promise((resolve) => {
      const off = this.on("Page.loadEventFired", () => {
        off();
        resolve();
      });
      setTimeout(() => {
        off();
        resolve();
      }, timeout);
    });
    await this.send("Page.navigate", { url });
    await loaded;
    await this.waitFor("document.readyState === 'complete'", { timeout: 10000 }).catch(() => {});
    await sleep(250);
  }

  async url() {
    return this.evaluate("location.href");
  }

  async waitFor(expression, { timeout = 10000, interval = 120, label } = {}) {
    const deadline = Date.now() + timeout;
    let lastError = null;
    while (Date.now() < deadline) {
      try {
        if (await this.evaluate(`Boolean(${expression})`)) return;
      } catch (error) {
        lastError = error;
      }
      await sleep(interval);
    }
    throw new Error(
      `等待超时（${timeout}ms）${label ? `：${label}` : ""}\n条件：${expression}${
        lastError ? `\n最后错误：${lastError.message}` : ""
      }\n当前 URL：${await this.url().catch(() => "?")}`,
    );
  }

  async waitForText(text, { timeout = 10000, within = "body" } = {}) {
    const expr = `(document.querySelector(${JSON.stringify(within)})?.innerText || "").includes(${JSON.stringify(text)})`;
    await this.waitFor(expr, { timeout, label: `文本「${text}」出现` });
  }

  async waitForUrl(predicateSource, { timeout = 10000 } = {}) {
    await this.waitFor(`(() => { const u = new URL(location.href); return ${predicateSource}; })()`, {
      timeout,
      label: `URL 满足 ${predicateSource}`,
    });
  }

  async count(selector) {
    return this.evaluate(`document.querySelectorAll(${JSON.stringify(selector)}).length`);
  }

  async innerText(selector) {
    return this.evaluate(
      `(document.querySelector(${JSON.stringify(selector)})?.innerText || "")`,
    );
  }

  /** 真实鼠标点击：滚动到视口中央后按坐标派发 mousePressed / mouseReleased */
  async mouseClick(x, y) {
    await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "none" });
    await this.send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x,
      y,
      button: "left",
      clickCount: 1,
    });
    await this.send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x,
      y,
      button: "left",
      clickCount: 1,
    });
  }

  async #clickByExpr(builder, { timeout = 8000, label } = {}) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const position = await this.evaluate(`(() => {
        const el = ${builder};
        if (!el) return null;
        el.scrollIntoView({ block: "center", inline: "center" });
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return null;
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      })()`);
      if (position) {
        await this.mouseClick(position.x, position.y);
        return;
      }
      await sleep(120);
    }
    throw new Error(`找不到可点击元素：${label ?? builder}`);
  }

  click(selector, options = {}) {
    return this.#clickByExpr(`document.querySelector(${JSON.stringify(selector)})`, {
      label: selector,
      ...options,
    });
  }

  /**
   * 按可见文字点击。仅匹配 button / a / role=button 这类可交互元素，
   * 先找文字完全相等的，再退回包含匹配，避免点到包裹层。
   */
  clickText(text, { within = null, selector = "button, a, [role='button']", timeout = 8000 } = {}) {
    const scope = within
      ? `document.querySelector(${JSON.stringify(within)})`
      : "document";
    const builder = `(() => {
      const scope = ${scope};
      if (!scope) return null;
      const nodes = [...scope.querySelectorAll(${JSON.stringify(selector)})].filter(
        (node) => node.offsetWidth > 0 || node.offsetHeight > 0,
      );
      const norm = (node) => (node.textContent || "").replace(/\\s+/g, " ").trim();
      const target = ${JSON.stringify(text)}.replace(/\\s+/g, " ").trim();
      return (
        nodes.find((node) => norm(node) === target) ||
        nodes.find((node) => norm(node).includes(target)) ||
        null
      );
    })()`;
    return this.#clickByExpr(builder, { timeout, label: `文字「${text}」` });
  }

  /** 真实键盘输入：先点中输入框并全选，再用 Input.insertText 触发 input 事件（React 能收到） */
  async type(selector, text) {
    await this.click(selector);
    await this.evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (el && typeof el.select === "function") el.select();
    })()`);
    await this.send("Input.insertText", { text });
    await sleep(80);
  }

  async setFileInput(selector, files) {
    const { root } = await this.send("DOM.getDocument", { depth: -1, pierce: true });
    const { nodeId } = await this.send("DOM.querySelector", { nodeId: root.nodeId, selector });
    if (!nodeId) throw new Error(`找不到文件输入框：${selector}`);
    await this.send("DOM.setFileInputFiles", { nodeId, files });
    await sleep(150);
  }

  async screenshot(filePath) {
    const { data } = await this.send("Page.captureScreenshot", { format: "png" });
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, Buffer.from(data, "base64"));
  }
}

export async function launchChrome({ debugPort, windowSize = { width: 1280, height: 900 } } = {}) {
  const executable = findChrome();
  const userDataDir = await mkdtemp(path.join(os.tmpdir(), "cindow-e2e-chrome-"));
  const stderr = [];
  const child = spawn(
    executable,
    [
      "--headless=new",
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${userDataDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      "--disable-extensions",
      "--hide-scrollbars",
      "--mute-audio",
      `--window-size=${windowSize.width},${windowSize.height}`,
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  child.stderr.on("data", (chunk) => {
    stderr.push(String(chunk));
    if (stderr.length > 40) stderr.shift();
  });

  const endpoint = `http://127.0.0.1:${debugPort}/json/version`;
  const deadline = Date.now() + 20000;
  let version = null;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Chrome 提前退出（code=${child.exitCode}）：\n${stderr.join("")}`);
    }
    try {
      const response = await fetch(endpoint);
      if (response.ok) {
        version = await response.json();
        break;
      }
    } catch {
      /* 还没起来 */
    }
    await sleep(200);
  }
  if (!version) {
    child.kill("SIGKILL");
    throw new Error(`Chrome 调试端口未就绪：\n${stderr.join("")}`);
  }

  const ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", () => reject(new Error("连接 Chrome 调试 WebSocket 失败")), {
      once: true,
    });
  });

  return new Browser(new Connection(ws), child, userDataDir);
}

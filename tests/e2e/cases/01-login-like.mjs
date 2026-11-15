/**
 * 用例 1：登录 → 首页 → 打开视频 → 播放器出现 → 点赞（+1）→ 取消（回落）。
 *
 * 这是唯一一条「从 UI 登录」的用例：其余用例用 API 登录后注入 Cookie，
 * 以便单跑时也保持短耗时；登录表单本身这里已经真实走了一遍。
 */
export const name = "01-login-like";
export const title = "登录 → 首页 → 播放 → 点赞/取消";

export async function run(ctx) {
  const { page, baseUrl, fixture, assert } = ctx;
  const author = await fixture.createUser("author");
  const viewer = await fixture.createUser("viewer");
  const video = await fixture.createVideo({
    author,
    title: `[E2E] 播放器与点赞 ${fixture.runId}`,
    tagSuffixes: ["like"],
  });

  // ---- 真实表单登录 ----
  await page.goto(`${baseUrl}/login`);
  await page.waitFor(`document.querySelector('input[autocomplete="username"]')`);
  await page.type('input[autocomplete="username"]', viewer.username);
  await page.type('input[type="password"]', viewer.password);
  await page.click('button[type="submit"]');
  await page.waitForUrl("u.pathname === '/'", { timeout: 15000 });
  assert.ok(
    await page.evaluate(`Boolean(document.querySelector('nav[aria-label="主导航"]'))`),
    "登录后应回到首页并渲染主导航",
  );

  // ---- 首页点开自己造的视频 ----
  await page.waitFor(
    `document.querySelector('a[href="/watch/${video.id}"]')`,
    { timeout: 15000, label: "首页出现临时视频卡片" },
  );
  await page.click(`a[href="/watch/${video.id}"]`);
  await page.waitForUrl(`u.pathname === '/watch/${video.id}'`, { timeout: 15000 });

  // ---- 播放器出现（拿到签名地址才算真正可播） ----
  await page.waitFor(`document.querySelector('.player-shell')`, { timeout: 15000 });
  await page.waitFor(
    `(() => { const v = document.querySelector('video[aria-label="视频画面"]'); return Boolean(v && v.getAttribute('src')); })()`,
    { timeout: 25000, label: "播放器拿到视频地址" },
  );
  const durationLabel = await page.innerText(".player-shell");
  assert.ok(durationLabel.length > 0, "播放器应渲染出控制条内容");

  // ---- 点赞 +1 ----
  const readLikeCount = () =>
    page.evaluate(`(() => {
      const btn = document.querySelector('button[aria-label="点赞"], button[aria-label="取消点赞"]');
      if (!btn) return null;
      const spans = btn.querySelectorAll("span");
      const raw = (spans[spans.length - 1]?.textContent || "0").replace(/,/g, "");
      const value = Number(raw.replace(/万$/, "")) * (raw.endsWith("万") ? 10000 : 1);
      return Number.isFinite(value) ? value : 0;
    })()`);

  await page.waitFor(
    `document.querySelector('button[aria-label="点赞"], button[aria-label="取消点赞"]')`,
    { timeout: 10000 },
  );
  const before = await readLikeCount();
  await page.click('button[aria-label="点赞"]');
  await page.waitFor(`document.querySelector('button[aria-label="取消点赞"]')`, {
    timeout: 10000,
    label: "点赞后按钮进入已点赞态",
  });
  // 请求在飞时按钮是 disabled 的，等它解除再继续，否则第二次点击会被直接丢弃
  await page.waitFor(
    `(() => { const b = document.querySelector('button[aria-label="取消点赞"]'); return Boolean(b && !b.disabled); })()`,
    { timeout: 10000, label: "点赞请求完成（按钮解除禁用）" },
  );
  await page.waitFor(`(() => {
    const btn = document.querySelector('button[aria-label="取消点赞"]');
    if (!btn) return false;
    const spans = btn.querySelectorAll("span");
    return (spans[spans.length - 1]?.textContent || "").replace(/,/g, "") === ${JSON.stringify(String(before + 1))};
  })()`, { timeout: 10000, label: "点赞数 +1" });

  // ---- 取消点赞，计数回落 ----
  await page.click('button[aria-label="取消点赞"]');
  await page.waitFor(`document.querySelector('button[aria-label="点赞"]')`, {
    timeout: 10000,
    label: "取消后按钮回到未点赞态",
  });
  await page.waitFor(
    `(() => { const b = document.querySelector('button[aria-label="点赞"]'); return Boolean(b && !b.disabled); })()`,
    { timeout: 10000, label: "取消点赞请求完成" },
  );
  await page.waitFor(`(() => {
    const btn = document.querySelector('button[aria-label="点赞"]');
    if (!btn) return false;
    const spans = btn.querySelectorAll("span");
    return (spans[spans.length - 1]?.textContent || "").replace(/,/g, "") === ${JSON.stringify(String(before))};
  })()`, { timeout: 10000, label: "取消后点赞数回落" });

  const after = await readLikeCount();
  assert.equal(after, before, "取消点赞后计数应回到初始值");
}

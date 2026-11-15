/**
 * 用例 6：响应式冒烟：375px 下顶栏与导航可达。
 */
export const name = "06-responsive-375";
export const title = "375px 顶栏 / 抽屉导航可达";

export async function run(ctx) {
  const { page, baseUrl, fixture, assert } = ctx;
  const viewer = await fixture.createUser("viewer");

  await ctx.login(viewer);
  await page.setViewport({ width: 375, height: 812, mobile: true });
  await page.goto(`${baseUrl}/`);

  // 顶栏：Logo 与「打开导航」触发器都在
  await page.waitFor(`document.querySelector('a[href="/"]')`, { timeout: 15000 });
  await page.waitFor(`document.querySelector('button[aria-label="打开导航"]')`, {
    timeout: 15000,
    label: "375px 下出现导航触发器",
  });
  const overflow = await page.evaluate("document.documentElement.scrollWidth - window.innerWidth");
  assert.ok(overflow <= 1, `375px 下不应出现横向溢出，实际多出 ${overflow}px`);

  // 抽屉可达：打开后能看到发现 / 搜索 / 我的库等入口
  await page.click('button[aria-label="打开导航"]');
  const dialog = '[role="dialog"][aria-label="站点导航"]';
  await page.waitFor(`document.querySelector('${dialog}')`, { timeout: 10000 });
  await page.waitForText("发现", { within: dialog, timeout: 10000 });
  await page.waitForText("搜索", { within: dialog, timeout: 10000 });
  assert.includes(await page.innerText(dialog), "我的库", "抽屉里应有个人库入口");
  assert.includes(await page.innerText(dialog), "全部", "抽屉里应有首页（全部）入口");

  // 从抽屉进入搜索页，搜索框可用
  await page.clickText("搜索", { within: dialog, selector: "a" });
  await page.waitForUrl("u.pathname === '/search'", { timeout: 15000 });
  await page.waitFor(`document.querySelector('form[role="search"] input[name="q"]')`, {
    timeout: 15000,
    label: "搜索页自带搜索框",
  });
}

/**
 * 用例 2：搜索关键词 → 出现结果 → 选一个标签 → 结果变化 → 清空筛选 → 回到全量。
 */
export const name = "02-search-tag-filter";
export const title = "搜索 → 标签筛选 → 清除筛选";

export async function run(ctx) {
  const { page, baseUrl, fixture, assert } = ctx;
  const author = await fixture.createUser("author");
  const viewer = await fixture.createUser("viewer");
  const keyword = `zq${fixture.runId}`;

  await fixture.createVideo({
    author,
    title: `[E2E] ${keyword} 甲片`,
    tagSuffixes: ["tagA"],
  });
  await fixture.createVideo({
    author,
    title: `[E2E] ${keyword} 乙片`,
    tagSuffixes: ["tagA", "tagB"],
  });

  await ctx.login(viewer);
  await page.goto(`${baseUrl}/search?q=${encodeURIComponent(keyword)}`);

  const cards = 'article a[href^="/watch/"]';
  await page.waitFor(`document.querySelectorAll('${cards}').length === 2`, {
    timeout: 15000,
    label: "搜索命中两条临时视频",
  });
  assert.includes(await page.innerText("body"), "甲片", "搜索结果应包含甲片");

  // ---- 点标签 chip：只剩带 tagB 的那条 ----
  const tagB = `E2E-${fixture.runId}-tagB`;
  await page.clickText(tagB, { selector: "button" });
  await page.waitFor(
    `(() => { const p = new URL(location.href).searchParams; return p.getAll("tag").length === 1; })()`,
    { timeout: 15000, label: "URL 带上一个 tag" },
  );
  await page.waitFor(`document.querySelectorAll('${cards}').length === 1`, {
    timeout: 15000,
    label: "标签筛选后只剩一条",
  });
  const filtered = await page.innerText("body");
  assert.includes(filtered, "乙片", "筛选后应保留乙片");
  assert.ok(!filtered.includes("甲片"), "筛选后不应再出现甲片");

  // ---- 全部清除：回到两条 ----
  await page.clickText("全部清除", { selector: "button" });
  await page.waitFor(
    `(() => { const p = new URL(location.href).searchParams; return p.getAll("tag").length === 0; })()`,
    { timeout: 15000, label: "URL 清空 tag" },
  );
  await page.waitFor(`document.querySelectorAll('${cards}').length === 2`, {
    timeout: 15000,
    label: "清除筛选后恢复两条",
  });
  const restored = await page.innerText("body");
  assert.includes(restored, "甲片", "清除后应恢复甲片");
  assert.includes(restored, "乙片", "清除后应恢复乙片");
}

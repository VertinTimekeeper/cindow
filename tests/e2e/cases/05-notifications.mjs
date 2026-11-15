/**
 * 用例 5：通知：另一账号点赞后未读数 +1 → 全部已读 → 归零。
 */
export const name = "05-notifications";
export const title = "点赞通知 → 未读 +1 → 全部已读归零";

export async function run(ctx) {
  const { page, baseUrl, fixture, assert } = ctx;
  const recipient = await fixture.createUser("recipient");
  const actor = await fixture.createUser("actor");
  const video = await fixture.createVideo({
    author: recipient,
    title: `[E2E] 通知用例 ${fixture.runId}`,
    tagSuffixes: ["notify"],
  });

  const actorSession = await ctx.apiAs(actor);
  const likeResponse = await actorSession.fetch(`/api/videos/${video.id}/like`, { method: "POST" });
  assert.ok(likeResponse.ok, `点赞接口应成功，实际 ${likeResponse.status}`);

  await ctx.login(recipient);
  await page.goto(`${baseUrl}/`);

  const bell = 'a[href="/notifications"]';
  await page.waitFor(
    `document.querySelector('${bell}')?.getAttribute('aria-label') === '通知，1 条未读'`,
    { timeout: 20000, label: "顶栏通知角标显示 1 条未读" },
  );

  await page.goto(`${baseUrl}/notifications`);
  await page.waitForText("有 1 条未读", { timeout: 20000 });
  await page.waitForText(actor.displayName, { timeout: 20000 });
  assert.includes(await page.innerText("body"), "赞了你的视频", "通知文案应为点赞类型");

  await page.clickText("全部标为已读", { selector: "button" });
  await page.waitForText("全部已读", { timeout: 15000 });
  await page.waitFor(
    `document.querySelector('${bell}')?.getAttribute('aria-label') === '通知'`,
    { timeout: 20000, label: "顶栏角标归零" },
  );

  // 接口口径也应为 0
  const session = await ctx.apiAs(recipient);
  const response = await session.fetch("/api/notifications/unread-count");
  assert.ok(response.ok, `未读数接口应成功，实际 ${response.status}`);
  const payload = await response.json();
  assert.equal(payload.unreadCount, 0, "未读数接口应返回 0");
}

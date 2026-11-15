/**
 * 用例 4：评论：发表 → 出现 → 删除（有子回复时变占位）。
 *
 * 子回复由另一个账号通过接口写入，模拟「别人已经回复过」的真实场景。
 */
export const name = "04-comment-tombstone";
export const title = "评论发表 → 删除留占位";

export async function run(ctx) {
  const { page, baseUrl, fixture, assert } = ctx;
  const author = await fixture.createUser("author");
  const viewer = await fixture.createUser("viewer");
  const video = await fixture.createVideo({
    author,
    title: `[E2E] 评论删除 ${fixture.runId}`,
    tagSuffixes: ["comment"],
  });

  const rootText = `E2E 根评论 ${fixture.runId}`;
  const replyText = `E2E 子回复 ${fixture.runId}`;

  await ctx.login(viewer);
  await page.goto(`${baseUrl}/watch/${video.id}`);
  await page.waitFor(`document.querySelector('textarea[placeholder="说点什么…"]')`, {
    timeout: 15000,
  });
  await page.type('textarea[placeholder="说点什么…"]', rootText);
  await page.clickText("发布", { selector: "button" });
  await page.waitForText(rootText, { timeout: 15000 });

  const root = await fixture.prisma.comment.findFirst({
    where: { videoId: video.id, content: rootText, parentId: null },
    select: { id: true },
  });
  assert.ok(root, "根评论应落库");

  // 作者通过接口回复根评论
  const authorSession = await ctx.apiAs(author);
  const replyResponse = await authorSession.fetch("/api/comments", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ videoId: video.id, content: replyText, parentId: root.id }),
  });
  assert.ok(replyResponse.ok, `作者回复接口应成功，实际 ${replyResponse.status}`);

  // 刷新后可见根评论与子回复
  await page.goto(`${baseUrl}/watch/${video.id}`);
  await page.waitForText(rootText, { timeout: 15000 });
  await page.waitForText(replyText, { timeout: 15000 });

  // 删除根评论（页面上只有当前用户自己的评论有删除入口）
  // 按钮文案带作者名（「删除 xxx 的评论」），用前缀匹配，避免被展示文案调整带崩
  await page.click('button[aria-label^="删除"]');
  await page.click('button[aria-label^="确认删除"]');
  await page.waitForText("该评论已删除", { timeout: 15000 });

  const body = await page.innerText("body");
  assert.ok(!body.includes(rootText), "删除后不应再显示根评论文本");
  assert.includes(body, replyText, "子回复应保留在占位评论下");
}

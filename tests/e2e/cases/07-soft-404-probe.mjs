/**
 * 常态化探针：不存在的分区 / 用户 / RSS 条目必须是「真 404」，不能退化成
 * 200 + 渲染「页面不存在」的软 404。
 *
 * 背景：这三条路由曾经因为加载了 loading.tsx 的 Suspense 边界，流式渲染下
 * 首字节先以 200 发出，notFound() 只能把状态码吞掉，页面内容仍是 404 文案。
 * 现在边界已删除，但同一 HEAD、同一量级的改动在三次构建里出现过不同响应，
 * 说明回退可能偶发复发，因此固化成每次都跑的探针。
 *
 * 两点关键约束：
 * - 必须带固定登录态：匿名请求会在页面里 redirect() 到 /login（307），
 *   根本走不到 notFound()，测不出软 404。
 * - 必须用 redirect: "manual"：默认跟随重定向会把 307→200 掩盖成 200。
 *
 * 每条路径连续请求 3 次：既验证状态码，也让偶发的「第一次请求 200」暴露出来。
 */
export const name = "07-soft-404-probe";
export const title = "不存在路由必须是真 404（/c /u /rss，登录态）";

// 同时接受 302：Next 未来若改默认重定向码，这里仍按「未登录被挡回登录页」处理
const LOGIN_REDIRECT = new Set([302, 307]);
const ROUNDS = 3;

export async function run(ctx) {
  const { baseUrl, fixture, assert } = ctx;
  const viewer = await fixture.createUser("viewer");
  const session = await ctx.apiAs(viewer);
  const missing = `__probe_missing_${fixture.runId}`;

  const probes = [
    { label: "分区", path: `/c/${missing}` },
    { label: "个人主页", path: `/u/${missing}` },
    { label: "RSS 条目", path: `/rss/${missing}` },
  ];

  for (const probe of probes) {
    const anonymous = await fetch(new URL(probe.path, baseUrl), { redirect: "manual" });
    assert.ok(
      LOGIN_REDIRECT.has(anonymous.status),
      `${probe.label}：匿名访问应被重定向到登录页（期望 307/302，实际 ${anonymous.status}）；` +
        "若不是，登录态探针的前提已经变了",
    );

    for (let round = 1; round <= ROUNDS; round += 1) {
      const response = await session.fetch(probe.path, { redirect: "manual" });
      const body = await response.text();
      assert.equal(
        response.status,
        404,
        `${probe.label}：登录态下第 ${round} 次请求应返回 404，实际 ${response.status}` +
          (response.status === 200 ? "（疑似 loading 边界回归导致的软 404）" : ""),
      );
      assert.includes(body, "页面不存在", `${probe.label}：404 应渲染站内 not-found 页`);
    }
  }
}

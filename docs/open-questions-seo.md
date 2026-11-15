# SEO 与社交分享：待产品方裁决的问题

本轮目标是补 SEO 与社交分享，默认「尽量只新增文件」。下面这些点没有明确产品结论，**先按最保守方案实现**，后续裁决后可直接改。相关实现见 `src/lib/seo.ts`、`src/app/sitemap.ts`、`src/app/robots.ts`、`src/app/api/og/route.ts`。

## 1. 私域站是否要进搜索引擎

- 现状（最保守）：`robots.txt` 整站 `Disallow: /`，只放行 `/robots.txt` 与 `/sitemap.xml`；根布局输出 `<meta name="robots" content="noindex, nofollow">`。
- 依据：`docs/legal/privacy.md` 已写明「全站 `X-Robots-Tag: noindex, nofollow`，并用 `robots.txt` 拒绝抓取，搜索引擎不应收录本站内容」；`docs/decisions.md`「证书与站点暴露」与 `PLAN.md` 也是同一口径；`docs/build-checklist.md` J6 的验收就是 `Disallow: /`。
- 代价：`sitemap.xml` 目前不会被搜索引擎使用，只是先备好；聊天工具的链接预览不受 `noindex` 影响，仍然可用。
- 若改为允许收录，三处必须同时改，缺一处就会出现「headers 允许、meta 禁止」的矛盾：
  1. `Caddyfile` / `deploy/Caddyfile` 去掉 `X-Robots-Tag "noindex, nofollow"`；
  2. `src/app/layout.tsx` 去掉 `robots: { index: false, follow: false }`；
  3. `src/app/robots.ts` 改为按路径放行（至少 `/`、`/c/*`、`/u/*`、`/watch/*`、`/legal/*`）。

## 2. Sitemap 是否应包含登录后才可见的页面

- 现状（最保守）：只列 3 个不登录也能拿到 200 的说明页（`/legal/privacy`、`/legal/terms`、`/legal/compliance`）与「已发布 + public + 未隐藏 + 未软删」的视频。
- 被排除的页面：首页、分区页、个人主页、搜索、RSS、设置、创作中心、通知、管理页。这些页面未登录都会 307 到 `/login`，按「登录后才可见的页面必须排除」处理。
- 矛盾点：`/watch/[id]` 同样要求登录（`src/app/watch/[id]/page.tsx` 第一段就是 `redirect('/login')`），但本轮要求「覆盖已发布视频」，所以视频仍然入图。若产品方认为视频也应排除，删掉 `src/app/sitemap.ts` 里查询 `prisma.video` 的分支即可。
- 待裁决：是否给首页 / 分区 / 个人主页做「未登录可读」的公开壳，再让它们进 sitemap？这属于访问控制变更，不在本轮范围。

## 3. OG 卡片与登录墙的冲突

- 现状：未登录访问 `/watch/[id]` 会 307 到 `/login`。本地实测这个 307 响应体里仍然带着该视频的 `<title>`、`og:title`、`og:image`、`og:url` 等标签（Next 先产出 metadata，再发重定向），但 JSON-LD 不在其中，因为页面组件没有真正渲染。
- 不确定点：不同聊天工具对「307 响应 + OG 标签」的处理不一致，有的会渲染卡片，有的只跟随后端状态码放弃解析；因此不能保证站外一定出卡。
- 保守原因：本轮不修改登录门槛，也不按 UA 给爬虫放行（UA 可伪造，等于给站外抓取开口子）。
- 可选项：
  - 新增一个公开的分享页（如 `/s/[id]`）只渲染标题 / 作者 / 封面与「去站内观看」按钮；
  - 或在 `middleware` 里对已知 unfurler UA 放行 `/watch/*` 的 metadata；
  - 或接受现状：站内分享在登录用户之间有效，站外是否出卡取决于平台。
- 待裁决：是否需要站外稳定可预览。

## 4. OG 图里是否带作者名

- 现状：视频页 OG 图的副标题是「作者显示名 · Cindow」，只带 `displayName`，不带 `@username`、邮箱或任何账号标识。
- 理由：作者显示名在站内本就是公开信息，且本轮要求「视频页用视频标题、作者、封面」；去掉 `@username` 是为了不把账号标识带出站外。
- 待裁决：是否完全匿名化为「Cindow · 视频」？若要匿名，改 `src/app/watch/[id]/page.tsx` 里的 `subtitle` 即可。

## 5. 封面签名 URL 的有效期与社交平台缓存

- 现状：视频页 `og:image` 第一张是签名后的 `poster.webp`（`media-sign.ts` 的 TTL 约 5 小时），第二张是动态 `/api/og` 生成的稳定图。
- 风险：社交平台抓取后可能长期缓存第一张；若过期后重新抓取会 404，部分平台会退回第二张，部分平台可能显示空白。
- 保守处理：动态 OG 图作为兜底；没有封面时只用动态图。
- 待裁决：是否要一个不依赖签名、可长期缓存的公开封面派生图（需要新的媒体公开路由，涉及安全边界）。

## 6. 生产容器里的中文字体

- 现状：`/api/og` 用 `sharp`（librsvg）渲染 SVG，字体只写系统字族 `Noto Serif SC / Songti SC / STSong / SimSun`，不下载外部字体。macOS 本地实测中文正常。
- 风险：`node:22-bookworm-slim` 默认没有中文字体，生产容器里可能渲染成方框或空白。
- 不在本轮改动范围：`Dockerfile` 属于部署单归属文件。
- 待裁决 / 待维护者处理：在运行层安装 `fonts-noto-cjk`，或把一个开源宋体文件随镜像烧入（同时满足「不下载外部字体」的约束）。

## 7. `X-Robots-Tag` 目前只在 Caddy 层

- 现状：`X-Robots-Tag: noindex, nofollow` 由 `Caddyfile` 统一加；应用自身只输出 `<meta name="robots">`。直接 `next start`（本地、CI、容器内自测）不会有这个响应头。
- 保守处理：不改 `next.config.ts` 与 `middleware.ts`（分属其他线程 / 单归属文件）。
- 待裁决：是否要在应用层也补这个响应头，避免绕过 Caddy 直连 3000 端口时缺少保护。

## 8. Sitemap 的数量上限与缓存策略

- 现状：单份 sitemap 最多 5000 条视频，`force-dynamic` 每次请求查库。
- 原因：`Dockerfile` 的 builder 阶段执行 `npm run build` 时不接数据库，若让 sitemap 在构建期静态生成会直接导致镜像构建失败；查询失败时降级为只返回 3 个静态页。
- 待裁决：视频量超过 5000 后是否拆成 `generateSitemaps` 分片；运行期是否改为 `revalidate = 3600` 降低数据库压力。

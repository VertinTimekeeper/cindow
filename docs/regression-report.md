# 全站回归冒烟报告（只读）

- 执行时间：2026-11-15 14:27–14:36（Asia/Shanghai）
- 仓库：`/Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08`
- 代码版本：工作区（HEAD `a804e60` + 298 项未提交改动），构建时未做任何代码/迁移/配置修改
- 方式：真实 PostgreSQL + 生产构建 + `next start` + 真实登录（`demo@cindow.local` / `cindow1234`），全部请求走 HTTP
- 本报告是本次唯一写入仓库的文件

## 0. 结论速览

| 总数 | 通过 | 通过但状态码与预期不同（附注） | 失败 | 未验证 |
| --- | --- | --- | --- | --- |
| 89 项实测请求 | 84 | 2 | 3 | 14 类场景（见 §6） |

- “实测通过”= 本次真的发过请求并核对了状态码与关键响应内容。
- “附注”= 功能可达，但 HTTP 状态码与直觉预期不同（本次为 2 条匿名跳转）。
- “失败”= 状态码或页面语义与预期不一致（本次为 3 条软 404）。
- “未验证”= 代码存在但本次没有跑到的场景，**不要当成通过**。

### 最该先修的三个

1. **动态页软 404：`/c/<未知分区>`、`/rss/<未知条目>`、`/u/<未知用户>` 返回 HTTP 200**，响应体里却是“页面不存在”。同一构建下 `/watch/<未知视频>` 与 `/studio/<未知稿件>/*` 正确返回 404。影响：监控误判、前端错误处理拿不到 404、后续开放收录时会产生大量软 404 页。
   - 推测归属：分区页线 `src/app/c/[slug]/page.tsx`；RSS 线 `src/app/rss/[id]/page.tsx`；个人主页线 `src/app/u/[username]/page.tsx`（**均为按文件路径推测**）。
2. **生产模式启动强依赖 `AUTH_SECRET`，但仓库根 `.env` 没有该变量**，按“`npx next build` 后 `next start`”的本地流程会直接 `exit(1)`（`src/instrumentation.ts` 自检）。这是有意设计（C16），但本地验证/新机器上线会被卡住；`.env.example` 已有条目，根 `.env` 未补。
   - 推测归属：认证安全线 `src/lib/auth-secret.ts`、`src/instrumentation.ts`；文档/环境线 `.env`、`README.md`。
3. **匿名访问 `/` 与 `/rss` 返回 200 + `<meta id="__next-page-redirect">`，不是 307**。页面最终确实跳到 `/login?next=...`，功能没坏，但状态码语义会让探针/爬虫把“需要登录”当成“页面正常”。
   - 推测归属：首页线 `src/app/(feed)/page.tsx` 与 RSS 线 `src/app/rss/page.tsx` 的流式 `redirect()`；是否接受该 Next 行为需要产品/基建线拍板。

## 1. 环境与执行方式（可复现）

```bash
# 1) 数据库
docker compose up -d db            # cindow-dev-db-1 已是 healthy（未重建、未清库）
npx prisma migrate deploy          # 12 个迁移，No pending migrations
npx prisma migrate status          # Database schema is up to date!

# 2) 仓库内正常 setup（幂等，未产生重复行）
npm run setup
# 结果：用户 11 / 分区 6 / 标签 70 / 视频 50（已发布可见 46）/ 视频源 96
#       弹幕 262 / 评论 234 / 关注 19 / 点赞 108 / 投币 23 / 收藏 36 / 稍后再看 22 / 观看历史 33

# 3) 独立构建目录，避免抢别人 dev server 的 .next（3000 端口由别人的 next-server 占用）
rsync -a --exclude node_modules --exclude .next --exclude .git <repo>/ /tmp/cindow-regression/
cp -al <repo>/node_modules /tmp/cindow-regression/node_modules   # APFS 硬链接，不复制 664MB
cd /tmp/cindow-regression && npx next build                      # 成功，BUILD_ID k5YJzwTcvr2lDqm9zbL_t

# 4) 独立端口起生产服务（3100；仓库内 3000 的 dev server 全程未重启、未触碰）
AUTH_SECRET=<临时值> MEDIA_ROOT=<repo>/storage/media npx next start -p 3100
```

说明：
- 构建目录放在 `/tmp/cindow-regression`（仓库 `tests/e2e/README.md` 推荐的做法），**没有在仓库内 `next build`**，因此没有覆盖 3000 端口 dev server 正在使用的 `.next`。
- 3100 端口服务在测试结束后已用 `pkill -f 'next start -p 3100'` 停掉，当前无残留进程。
- `AUTH_SECRET` 只通过进程环境变量临时注入，未修改 `.env`。
- 构建日志仅有一条已知告警：`The "middleware" file convention is deprecated. Please use "proxy" instead.`（`src/middleware.ts`，非本次改动引入，但属于并行基建线的待办）。

## 2. 实测明细（89 条请求）

图例：`✅` 与预期一致；`🔶` 功能通但状态码与直觉预期不同（附注）；`❌` 不一致。归属列均为**按文件路径推测**。

> 下表按场景合并展示（共 82 行）：个别行包含 2 条请求（如投币两次、页面与 API 各一次），加上定向复验的独立项目，合计 89 条实测请求。

### 2.1 匿名访问与元信息

| # | 请求 | HTTP | 预期 | 结果 | 备注 | 归属（推测） |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `GET /` | 200 | 307 | 🔶 | 响应含 `<meta id="__next-page-redirect" http-equiv="refresh" content="1;url=/login?next=%2F">`；未登录不可见内容，最终落登录页 | 首页线 `src/app/(feed)/page.tsx` + 布局流式渲染 |
| 2 | `GET /login` | 200 | 200 | ✅ | 登录页可渲染 | 认证线 `src/app/login/page.tsx` |
| 3 | `GET /rss` | 200 | 307 | 🔶 | 同上，meta refresh 到 `/login?next=%2Frss` | RSS 线 `src/app/rss/page.tsx` |
| 4 | `GET /api/videos`（未登录） | 401 | 401 | ✅ | `{"error":{"code":"UNAUTHORIZED"...}}` | 信息流接口 `src/app/api/videos/route.ts` |
| 5 | `GET /api/search?q=雨`（未登录） | 401 | 401 | ✅ | 同上 | 搜索接口 `src/app/api/search/route.ts` |
| 6 | `GET /healthz` | 200 | 200 | ✅ | `{"status":"ok","db":"ok","disk":"ok","q":"ok"}` | 基建/探针 `src/app/healthz/route.ts` |
| 7 | `GET /sitemap.xml` | 200 | 200 | ✅ | 合法 `<urlset>`，含 3 个法务页 + 视频页 | SEO `src/app/sitemap.ts` |
| 8 | `GET /robots.txt` | 200 | 200 | ✅ | `Disallow: /` + Sitemap/Host 指向 `http://localhost:3000`（构建期 `NEXT_PUBLIC_SITE_URL`） | SEO `src/app/robots.ts` / `src/lib/seo.ts` |
| 9 | `GET /this-page-does-not-exist` | 404 | 404 | ✅ | 渲染“404 / 页面不存在” | 全局 `src/app/not-found.tsx` |
| 10 | `POST /api/auth/login` 错误密码 | 401 | 401 | ✅ | `INVALID_CREDENTIALS`，无账号枚举信息 | 认证线 `src/app/api/auth/login/route.ts` |

### 2.2 登录态与页面

| # | 请求 | HTTP | 预期 | 结果 | 备注 | 归属（推测） |
| --- | --- | --- | --- | --- | --- | --- |
| 11 | `POST /api/auth/login`（demo） | 200 | 200 | ✅ | 返回 user，写入 httpOnly session | 认证线 |
| 12 | `GET /api/auth/me` | 200 | 200 | ✅ | 返回 demo（role=ADMIN） | 认证线 `src/app/api/auth/me/route.ts` |
| 13 | `GET /` | 200 | 200 | ✅ | 含“继续观看 / 为你推荐 / 分区 / 最新发布”四块 | 首页线 |
| 14 | `GET /c/tech` | 200 | 200 | ✅ | 分区页正常出内容 | 分区线 `src/app/c/[slug]/page.tsx` |
| 15 | `GET /c/no-such-category` | **200** | 404 | ❌ | 软 404，见 §3 | 分区线 |
| 16 | `GET /search?q=雨` | 200 | 200 | ✅ | 有结果 | 搜索线 |
| 17 | `GET /search?q=雨&tag=科普` | 200 | 200 | ✅ | 结果收窄到 1 条，标签筛选生效 | 搜索线 + `src/lib/tags.ts` |
| 18 | `GET /watch/seedvid-tech-07` | 200 | 200 | ✅ | SSR 载荷里含已签名 `/media/seed-01/clip-720.mp4` | 播放线 `src/app/watch/[id]/page.tsx` |
| 19 | `GET /watch/no-such-video` | 404 | 404 | ✅ | 正确 404 | 播放线 |
| 20 | `GET /library/favorites` | 200 | 200 | ✅ | 收藏页可渲染 | 个人库线 |
| 21 | `GET /library/watch-later` | 200 | 200 | ✅ | — | 个人库线 |
| 22 | `GET /library/history` | 200 | 200 | ✅ | — | 个人库线 |
| 23 | `GET /notifications` | 200 | 200 | ✅ | 客户端组件骨架渲染 | 通知线 |
| 24 | `GET /rss`（已登录） | 200 | 200 | ✅ | 订阅源 6、条目 155 | RSS 线 |
| 25 | `GET /rss/cmwhcs8r00006xrdsvylrmblo` | 200 | 200 | ✅ | 条目详情可渲染 | RSS 线 |
| 26 | `GET /rss/no-such-item` | **200** | 404 | ❌ | 软 404，title 为“条目不存在”，见 §3 | RSS 线 |
| 27 | `GET /u/demo` | 200 | 200 | ✅ | — | 个人主页线 |
| 28 | `GET /u/no-such-user` | **200** | 404 | ❌ | 软 404，见 §3（定向复验补充项） | 个人主页线 |
| 29 | `GET /studio` | 200 | 200 | ✅ | 含“创作中心 / 我的稿件 / 分片上传” | 创作中心线 |
| 30 | `GET /studio/cmwhfrsuo000vxr0hmqrtb71n/edit` | 200 | 200 | ✅ | 自己的稿件可进编辑页 | 创作中心线 |
| 31 | `GET /studio/no-such-video/edit` | 404 | 404 | ✅ | 编辑页正确 404 | 创作中心线 |
| 32 | `GET /studio/no-such-video/analytics` | 404 | 404 | ✅ | 分析页正确 404 | 创作中心线 |
| 33 | `GET /studio/upload/chunked` | 200 | 200 | ✅ | — | 上传线 |
| 34 | `GET /settings` | 200 | 200 | ✅ | — | 设置线 |
| 35 | `POST /api/auth/logout` | 200 | 200 | ✅ | — | 认证线 |
| 36 | `GET /api/auth/me`（登出后） | 200 | 200（`{user:null}`） | ✅ | 设计如此，不返回 401 | 认证线 |

### 2.3 列表 / 搜索接口

| # | 请求 | HTTP | 预期 | 结果 | 备注 | 归属（推测） |
| --- | --- | --- | --- | --- | --- | --- |
| 37 | `GET /api/search?q=雨` | 200 | 200 | ✅ | — | 搜索线 `src/lib/search.ts` |
| 38 | `GET /api/search?q=雨&tag=科普` | 200 | 200 | ✅ | 1 条，标签收窄与页面一致 | 搜索线 |
| 39 | `GET /api/videos?limit=5` | 200 | 200 | ✅ | — | 信息流 `src/lib/queries.ts` |
| 40 | `GET /api/videos?tag=科普&limit=5` | 200 | 200 | ✅ | 5 条，用 `tag` 过滤 | 信息流 |
| 41 | `GET /api/videos?category=tech&limit=5` | 200 | 200 | ✅ | — | 信息流 |

### 2.4 互动（全部写后读并已回滚）

固定靶场：`seedvid-tech-07`（mumu 的已发布视频，demo 原本未点赞/未投币/未收藏/无历史/无稍后再看）。所有写操作完成后均已恢复原值（复核：like=2 / fav=1 / coin=1 / comment=6，与测试前一致）。

| # | 请求 | HTTP | 预期 | 结果 | 备注 | 归属（推测） |
| --- | --- | --- | --- | --- | --- | --- |
| 42 | `GET /api/comments?videoId=…` | 200 | 200 | ✅ | 6 条根评论 | 评论线 `src/lib/comments.ts` |
| 43 | `POST /api/comments` | 201 | 201 | ✅ | 新评论返回 `item` | 评论线 |
| 44 | `DELETE /api/comments/<新 id>` | 200 | 200 | ✅ | 无子回复 → 硬删，计数回滚 | 评论线 |
| 45 | `POST /api/videos/…/like` | 200 | 200 | ✅ | `created:true` | 互动线 `src/lib/engagement.ts` |
| 46 | `GET /api/videos/…/like` | 200 | 200 | ✅ | `liked:true` | 互动线 |
| 47 | `DELETE /api/videos/…/like` | 200 | 200 | ✅ | 计数回落 | 互动线 |
| 48 | `GET /api/videos/…/coin` | 200 | 200 | ✅ | 初始 remaining=2 | 投币线 |
| 49 | `POST /api/videos/…/coin` ×2 | 200 / 200 | 200 | ✅ | 两枚都成功，余额 10 → 8 | 投币线 |
| 50 | `POST /api/videos/…/coin`（第 3 枚） | 409 | 409 | ✅ | `COIN_LIMIT` | 投币线 |
| 51 | `POST /api/videos/…/favorite` | 200 | 200 | ✅ | — | 收藏线 |
| 52 | `DELETE /api/videos/…/favorite` | 200 | 200 | ✅ | — | 收藏线 |
| 53 | `POST /api/library/watch-later` | 200 | 200 | ✅ | — | 稍后再看线 |
| 54 | `GET /api/library/watch-later` | 200 | 200 | ✅ | 新记录出现在列表 | 稍后再看线 |
| 55 | `DELETE /api/library/watch-later?videoId=…` | 200 | 200 | ✅ | — | 稍后再看线 |
| 56 | `PUT /api/videos/…/progress` | 200 | 200 | ✅ | `applied:true`, progressSec=42 | 播放进度线 `src/lib/watch.ts` |
| 57 | `GET /api/videos/…/progress` | 200 | 200 | ✅ | 读回 42 | 播放进度线 |
| 58 | `GET /api/library/history` | 200 | 200 | ✅ | total 34、首页 20 条 | 个人库线 |
| 59 | `PATCH /api/settings/preferences {historyEnabled:false}` | 200 | 200 | ✅ | — | 设置线 |
| 60 | `GET /library/history`（关闭后） | 200 | 200 | ✅ | 页面可开 | 个人库线 |
| 61 | `GET /api/library/history`（关闭后） | 200 | 200 | ✅ | `{"total":0,"items":[],"nextCursor":null}`，旧记录保留不删除 | 个人库线 |
| 62 | `PATCH … {historyEnabled:true}` | 200 | 200 | ✅ | 已恢复原偏好 | 设置线 |
| 63 | `DELETE /api/library/history?videoId=…` | 200 | 200 | ✅ | 清理本次写入的历史 | 个人库线 |
| 64 | `GET /api/library/favorites` | 200 | 200 | ✅ | — | 个人库线 |
| 65 | `POST /api/users/alan/follow` | 200 | 200 | ✅ | demo 原本未关注 alan | 关注线 |
| 66 | `POST /api/users/demo/follow` | 400 | 400 | ✅ | `SELF_FOLLOW` | 关注线 |
| 67 | `DELETE /api/users/alan/follow` | 200 | 200 | ✅ | 关系已回滚 | 关注线 |

### 2.5 通知（用真实跨账号事件触发）

用种子账号 `alan`（与 demo 同密码）点赞 demo 的稿件 `cmwhfrsuo000vxr0hmqrtb71n`，产生一条 LIKE 通知，再验证已读链路。

| # | 请求 | HTTP | 预期 | 结果 | 备注 | 归属（推测） |
| --- | --- | --- | --- | --- | --- | --- |
| 68 | `POST /api/auth/login`（alan） | 200 | 200 | ✅ | 独立 cookie jar | 认证线 |
| 69 | `POST /api/videos/<demo 稿件>/like`（alan） | 200 | 200 | ✅ | 触发通知 | 互动线 |
| 70 | `GET /api/notifications` | 200 | 200 | ✅ | `unreadCount:1`，首条 `type:LIKE` | 通知线 `src/lib/notifications.ts` |
| 71 | `GET /api/notifications/unread-count` | 200 | 200 | ✅ | `unreadCount:1` | 通知线 |
| 72 | `PATCH /api/notifications/<id>` | 200 | 200 | ✅ | 单条已读 | 通知线 |
| 73 | `PATCH /api/notifications/not-a-real-id` | 404 | 404 | ✅ | 不泄露存在性 | 通知线 |
| 74 | `POST /api/notifications/read-all` | 200 | 200 | ✅ | 幂等，返回本次更新条数 | 通知线 |

### 2.6 上传分片 / 转码 / 媒体签名

| # | 请求 | HTTP | 预期 | 结果 | 备注 | 归属（推测） |
| --- | --- | --- | --- | --- | --- | --- |
| 75 | `POST /api/upload/chunk`（1 片 1024B，口径一致） | 200 | 200 | ✅ | `{received:1,total:1}` | 上传线 `src/app/api/upload/chunk/route.ts` |
| 76 | `POST /api/upload/complete` | 201 | 201 | ✅ | 建 processing 稿件并入队 | 上传线 `src/app/api/upload/complete/route.ts` |
| 77 | `GET /api/videos/<新稿件>/transcode` | 200 | 200 | ✅ | `job.status=pending, progress=0`，作者可见 | 转码线 `src/server/media/transcodeQueue.ts` |
| 78 | `GET /api/videos/<别人的稿件>/transcode`（alan 身份） | 403 | 403 | ✅ | `FORBIDDEN`，定向复验补充 | 转码线 |
| 79 | `POST /api/videos/<别人稿件>/hide`（alan 身份） | 403 | 403 | ✅ | 非 ADMIN 不可隐藏，定向复验补充 | 管理线 `src/app/api/videos/[id]/hide/route.ts` |
| 80 | `GET /media/seed-01/clip-720.mp4`（未签名） | 403 | 403 | ✅ | `X-Cindow-Auth` 拒绝 | 媒体线 `src/app/media/[...path]/route.ts` |
| 81 | `GET /api/videos/…/token` | 200 | 200 | ✅ | 返回签名后的 sources/cover | 媒体签名线 |
| 82 | `GET <签名 URL>` | 200 | 200 | ✅ | 可实际取流 | 媒体线 |

## 3. 失败详情（含响应前 200 字符）

### 3.1 `/c/no-such-category` → 200（应为 404）

```
HTTP/1.1 200
<title>分区 · Cindow</title>
…RSC 载荷中含 not-found 组件：
[\"$\",\"h1\",null,{\"className\":\"mt-5 text-3xl font-semibold text-ink\",\"children\":\"页面不存在\"}]
```

页面确实渲染了“页面不存在”，但 HTTP 状态是 200。对照：`/watch/no-such-video` 返回 404，说明不是全局 not-found 失效。

### 3.2 `/rss/no-such-item` → 200（应为 404）

```
HTTP/1.1 200
<title>条目不存在 · Cindow</title>
…同样包含“页面不存在”的 not-found 载荷
```

### 3.3 `/u/no-such-user` → 200（应为 404）

```
HTTP/1.1 200
…渲染 not-found 内容，title 走个人主页分支
```

### 3.4 附注（不计失败，但需要拍板）

`GET /` 与 `GET /rss` 匿名访问：

```
HTTP/1.1 200
<meta id="__next-page-redirect" http-equiv="refresh" content="1;url=/login?next=%2F"/>
<meta id="__next-page-redirect" http-equiv="refresh" content="1;url=/login?next=%2Frss"/>
```

功能正确（最终到登录页），但“需要登录”这件事没有体现在状态码上。若后续加监控/收录，需要明确接受 200 还是改成立即 307/302。

## 4. 并行改动的“半成品”排查结果

本次专门核对了任务点名的三类问题：

| 排查项 | 方法 | 结果 |
| --- | --- | --- |
| 迁移与 Prisma Client 不同步（`Unknown field`） | `prisma migrate deploy` + `migrate status` + `prisma generate`，再跑完整冒烟并扫描服务端日志 | **未发现**：12 个迁移全部已应用；`generate` 成功；整轮日志 0 个 500、0 处 `Unknown field` / `PrismaClientValidationError` |
| 接口存在但页面没接 | 抓取 `src/components`、`src/app` 里所有 `/api/...` 引用，与 `src/app/api` 路由目录逐一对照 | **未发现断链**：页面引用的接口均存在；`/api/videos/[id]/transcode` 由 `UploadForm.tsx`、`ChunkedUploader.tsx`、`studio/[id]/analytics/transcode-progress.tsx` 实际轮询；`/api/events/stream` 由 `feed-refresher.tsx` 消费 |
| 页面接了但字段改了 | 抽查播放/点赞/投币/历史/通知的响应体字段与客户端读取字段 | 抽查范围内一致（`liked/likeCount`、`remaining/coinBalance`、`progressSec/applied`、`unreadCount` 等） |
| 构建可用性 | 独立目录 `next build` | 成功；唯一告警是 `middleware` 文件约定已弃用，应迁移到 `proxy`（`src/middleware.ts`） |

另外观察到（不算本次失败，但会干扰后续并行验证）：

- 数据库里已有别的线程留下的测试数据：视频 `暂存rename实测-141058`、`转码进度实测-140638`、`转码队列实测-140511`，以及 `home_qa`、`lifecycle_test`、`lifecycle_retest`、`deleted_user` 等账号。它们都能正常出现在列表里，说明软删/可见性过滤对这些行是生效的，但**跨线程测试数据没有统一前缀**，容易在统计口径上互相污染。
- 仓库同时在跑多条 `next start`（3101/3103/3104）与多个 `/tmp/cindow-*` 构建目录，`.next` 争用风险真实存在；本报告因此全程使用独立目录 + 3100 端口。

## 5. 未验证（代码看起来对，但本次没跑）

以下项目**不能**算通过：

1. 两步验证全流程（`/api/auth/totp/verify`、MFA 设置/关闭/恢复码）——demo 未开 MFA，未构造 TOTP。
2. 注册与账号注销/导出（`/api/auth/register`、`/api/settings/account/delete`、`/api/settings/export`）。
3. 设置子页：`/settings/profile`、`/settings/security`、`/settings/privacy`、`/settings/playback`、`/settings/appearance` 只验了 `/settings` 入口。
4. 弹幕发送/删除（`/api/danmaku`、`/api/danmaku/[id]`）与播放器实际播放（本次只验到签名 URL 可取流）。
5. 管理员接口：`/api/admin/comments/[id]`、`/api/admin/videos/[id]`、`/api/admin/users/[username]/mfa/reset`、`/admin/takedowns`。
6. 编辑/删除自己的稿件（`PATCH/DELETE /api/videos/[id]`）与封面上传（`/api/videos/[id]/cover`）。
7. 多分片（>8MB）上传、超配额/超分片数、磁盘 85% 拒绝等异常分支。
8. 转码 worker 真正消费任务（本次只验到 `pending` 入队与进度接口；未启动 `npm run worker:transcode`，避免和别人的 worker 抢任务）。
9. RSS 抓取（`npm run rss:fetch`）与抓取失败退避；本次只读已有 155 条数据。
10. SSE 事件流 `/api/events/stream` 的真实推送。
11. 弹幕/评论的软删 tombstone 分支（有子回复时）。
12. 搜索排序（latest/views）与翻页游标。
13. 移动端 375px、无障碍、CSP 在浏览器里的实际执行效果（本次是 HTTP 级冒烟，不含浏览器）。
14. 完整 `vitest`/E2E 用例（未跑，避免在共享库上写测试数据）。

## 6. 测试数据清理与进程处理

- 写入的数据全部回滚/删除：
  - 评论 1 条（删除接口硬删）；
  - 点赞、收藏、稍后再看、观看历史、关注各 1 条（用对应 DELETE 接口回滚）；
  - 投币 2 枚（无删除接口，用 SQL 删 `Coin` 行并把 `demo.coin_balance` 恢复为 10，计数按真实行重算）；
  - `[regression] 冒烟测试稿件` 1 条及其 `TranscodeJob`、`storage/media/<id>/` 已删除；
  - alan 对 demo 稿件的点赞、由此产生的通知、`[regression]` 评论均已删除；
  - 本次创建的 session（demo/alan）按 cookie 里的 token 精确删除；
  - 分片 staging 目录（`storage/media/staging/<demoUserId>/<uploadId>`）已随 `complete` 清理，空的用户目录也已删掉。
- 复核结果（清理后）：`seedvid-tech-07` 计数 `like=2 / fav=1 / coin=1 / comment=6` 与测试前一致；demo 余额 10；无 `[regression]` 稿件；无本次通知/关注/历史残留；无 `regression*` 媒体目录。
- 进程：3100 端口的 `next start` 已停止；3000 端口别人的 dev server 全程未重启、未触碰。

## 7. 建议的修复顺序（仅建议，未改代码）

1. 三个软 404 页面：确认 `notFound()` 是否在流式输出开始后才抛出；必要时在 `generateMetadata` 阶段就 `notFound()`，或给这三条动态路由补 `dynamic = "force-dynamic"` 之外的早返回。修完用 `curl -o /dev/null -w '%{http_code}'` 回归三条路径即可。
2. 本地/新机器启动：把 `AUTH_SECRET` 写进根 `.env`（或 README 的“本地 `next start`”步骤显式提示），避免第一次跑生产构建就 `exit(1)`。
3. 匿名跳转语义：产品/基建线二选一——接受 200 + meta refresh，或改成在渲染前抛 307。
4. 顺手项：`src/middleware.ts` 迁移到 `proxy`（消除构建告警）；`NEXT_PUBLIC_SITE_URL` 在构建期注入，部署流水线需确认构建参数，否则 sitemap/robots 会写死 `localhost:3000`。

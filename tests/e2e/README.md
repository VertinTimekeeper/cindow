# 端到端（E2E）用例

用本机 headless Chrome 对真实构建产物走关键路径。**没有引入 Playwright / Puppeteer**：
`tests/e2e/lib/cdp.mjs` 直接说 Chrome DevTools Protocol（Node 内置 WebSocket），
因此不需要下载浏览器二进制，也不新增任何 npm 依赖。

## 用例

| 文件 | 覆盖路径 |
| --- | --- |
| `cases/01-login-like.mjs` | 登录 → 首页 → 打开视频 → 播放器出现 → 点赞（+1）→ 取消（回落） |
| `cases/02-search-tag-filter.mjs` | 搜索 → 结果 → 选标签 → 结果变化 → 清除筛选 → 回到全量 |
| `cases/03-chunked-upload.mjs` | 分片上传 → 进度 → 合并 → 转码任务/进度（小文件只验到「进入转码中」） |
| `cases/04-comment-tombstone.mjs` | 发表评论 → 出现 → 有子回复时删除 → 变「该评论已删除」占位 |
| `cases/05-notifications.mjs` | 另一账号点赞 → 未读 +1 → 全部已读 → 归零 |
| `cases/06-responsive-375.mjs` | 375px 顶栏可达、抽屉导航可打开、无横向溢出 |
| `cases/07-soft-404-probe.mjs` | 登录态下 `/c`、`/u`、`/rss` 的不存在路径必须是真 404（常态化探针） |
| `cases/08-http-contract-probe.mjs` | 注册 404 / 会话 Cookie 四标志 / 媒体签名 403·206·416 / CSP nonce |

每条用例都独立：自己的浏览器上下文（Cookie 隔离）、自己的临时数据，可单独运行。

`07-soft-404-probe` 是常态化探针：不存在的 `/c/<slug>`、`/u/<username>`、`/rss/<id>` 必须返回
404。它固定使用登录态（匿名会被 307 跳登录，走不到 `notFound()`），并用 `redirect: "manual"`
避免 307 被跟随成 200。怀疑 loading 边界回退时优先单跑：

```bash
npm run test:e2e -- --only=soft-404
```

## 前置条件

1. **Node.js ≥ 22**（用到全局 `WebSocket`；仓库当前是 24.x）。
2. **本机 Chrome / Chromium**。默认查找：
   - `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`（macOS）
   - `/usr/bin/google-chrome`、`/usr/bin/chromium` 等
   - 找不到时用 `CHROME_PATH=/path/to/chrome` 指定。
3. **PostgreSQL 可用且已迁移/有种子的演示数据**（`npm run setup` 或至少 `npm run db:push` + `npm run db:seed`）。
   `.env` 里的 `DATABASE_URL`、`MEDIA_ROOT`、`MEDIA_SIGNING_KEY_PRIMARY` 会被服务端直接使用。
4. **生产构建产物**：

   ```bash
   npm run build
   ```

   本脚本只负责 `next start`，不会替你 build（避免和并行任务抢 `.next`）。

## 运行

```bash
npm run test:e2e                     # 全部用例
npm run test:e2e -- --only=04        # 只跑编号/标题包含 04 的用例
npm run test:e2e -- --only=soft-404  # 只跑软 404 常态化探针
E2E_PORT=3288 npm run test:e2e       # 指定端口（默认随机空闲端口，绝不占用 3000）
```

如果本机有多个任务在反复 `next build` / `next dev`（共享 `.next` 会被互相改写），可以把
源码复制到独立目录并在那里构建，然后用 `E2E_APP_DIR` 让测试去那个目录 `next start`：

```bash
rsync -a --exclude=.next --exclude=node_modules ./ /tmp/cindow-e2e-app/
cp -cR node_modules /tmp/cindow-e2e-app/node_modules      # macOS APFS 上是写时复制
(cd /tmp/cindow-e2e-app && npx next build)
E2E_APP_DIR=/tmp/cindow-e2e-app npm run test:e2e
```

退出码：`0` 全部通过（含 flaky），`1` 有失败，`2` 参数无匹配。

运行流程：

1. 在独立端口起 `next start`（生产模式），等待 `/healthz` 能响应（503 也算端口就绪）；
2. 启动 headless Chrome，每条用例建独立浏览器上下文；
3. 用例失败会**自动重试一次**；两次都失败才判定失败，并写入截图；
4. 结束时清理本轮所有 `e2e_<runId>_*` 账号、视频、标签、媒体目录与 staging 分片；
5. 关闭 Chrome 与测试服务。

## 数据隔离

- 账号 / 视频 / 标签一律带 `e2e_<runId>_` 前缀，视频标题带 `[E2E]`。
- **不登录、不修改 demo 账号**；点赞、评论等互动都发生在临时视频上。
- 临时视频复用 `storage/media/seed-01` 的示例媒体，只写数据库行，不复制大文件。
- 清理在 `finally` 里执行，用例失败也会清；`--only` 单跑同样按本轮 runId 清理。

## 产物

`tests/e2e/artifacts/`（目录不提交内容）：

- `*-fail-*.png`：失败截图（整页）
- `server.log`：本次 `next start` 输出
- `last-run.json`：最近一次运行摘要

## 已知不稳定点（flaky 来源）

1. **首次点击可能早于 React 水合**：用例用「轮询 + 真实点击」等待目标态，绝大多数情况稳定；
   极慢机器上仍可能出现「点了没反应 → 超时」，因此失败会自动重试一次并标记 flaky。
2. **登录 Cookie 与 Secure**：`next start` 是生产模式，服务端下发带 `Secure` 的会话 Cookie。
   用例统一走 `http://localhost`（被视为可信来源）；若改成 `127.0.0.1` 或反代时行为可能不同。
3. **转码任务速度不定**：本套用例只验证「进入转码中」（`pending`/`processing`）。
   如果本机恰好有 `npm run worker:transcode` 在跑，小文件可能几秒内完成，用例接受
   「已提交 / 转码完成」作为同一路径的终态。
4. **构建产物共享**：`next build` 与其它并行任务共用 `.next`。若测试期间别的进程正在
   build/dev，`next start` 可能读到半成品。建议串行：先 `npm run build`，再 `npm run test:e2e`。
5. **通知去重窗口**：点赞通知按 5 分钟时间桶去重。用例每次新建账号与视频，因此不会命中
   历史通知；手工复用旧临时账号重跑时可能看到未读数为 0。
6. **播放器只断言「拿到签名地址」**：headless 环境没有音频输出，不校验真实播放进度与解码。
7. **响应式冒烟只覆盖 375px**：不含横屏、安全区、真机字体回退。

## 目录

```text
tests/e2e/
├── run.mjs                 # 入口：起服务、起 Chrome、跑用例、汇总、清理
├── lib/cdp.mjs             # 极简 CDP 客户端（导航/点击/输入/文件/截图/视口）
├── lib/api.mjs             # Node 侧 API 登录（造跨账号事件用）
├── lib/fixtures.mjs        # 临时账号/视频夹具 + 前缀清理
├── lib/assert.mjs          # 断言小工具
├── cases/                  # 8 条用例
└── artifacts/              # 运行产物（不提交）
```

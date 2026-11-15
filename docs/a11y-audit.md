# Cindow 无障碍与键盘可达性审计

> 执行日期：2026-11-15（第二轮同日补完原先归属其他线程的四项）
> 范围：`src/components/**` 的共用组件、`src/app/layout.tsx` 的键盘骨架；第二轮按授权补了 `CommentSection.tsx`、`NotificationList.tsx`、`UploadForm.tsx` 与 `/studio` 列表。
> 明确未改：`src/app/globals.css`、`Player.tsx` 的播放逻辑（只加 aria）、`prisma/`、迁移、首页 / 搜索 / 账号接口 / 日志中间件 / 清理脚本 / 媒体路由 / SEO 文件、`docs/build-checklist.md`。全程未执行任何 git 写操作。

## 0. 方法与边界

浏览器自动化通道本次不可用（Chrome 插件连接持续返回 `Connection refused`），因此没有做真人按键的端到端录制。实际采用的是两条可复现的证据链：

1. **渲染后 DOM 走查**：用本地开发服务器登录后抓取 `/`、`/watch/[id]`、`/settings/profile`、`/library/favorites`、`/notifications`、`/studio`、`/search?q=…` 的真实 HTML，按文档顺序枚举 `a / button / input / select / textarea`（排除 `aria-hidden` 与 `type=hidden`），核对首次 Tab、重复停靠点与焦点陷阱候选。
2. **客户端组件源码走查**：对菜单、抽屉、单选组、批量确认这类由状态驱动的焦点迁移，逐段读实现，核对「打开时焦点去哪、关闭时还给谁、Esc/Tab 的行为」。

**这条边界必须在验收时补齐**：本文第 5 节列出仍需 VoiceOver / ChromeVox 人工确认的项。

## 1. 全局修复

| 问题 | 位置 | 修法 |
| --- | --- | --- |
| 没有跳转链接，键盘/读屏用户每次都要从页头 13 个可聚焦元素开始 | `src/app/layout.tsx` | 新增「跳到主内容」，作为 `body` 第一个可聚焦节点；`main` 补 `id="main-content"` 与 `tabIndex={-1}`，激活后焦点落到正文 |
| 页头的 `<nav>` 没有名字 | `src/components/SiteHeader.tsx` | `aria-label="主导航"`；搜索表单补 `role="search"` |
| 通知角标数字被读两遍（链接 aria-label 里已有未读数） | `src/components/SiteHeader.tsx` | 角标 `aria-hidden="true"`，未读数只由链接名承载 |
| 三个侧栏 `<nav>` 都没有名字，读屏只能听到一串「导航」 | `src/components/BrowseShell.tsx` | 分别补 `aria-label="发现" / "我的库" / "创作"`；移动端分区胶囊改为 `<nav aria-label="分区">` |
| 当前所在分区只靠颜色区分 | `src/components/BrowseShell.tsx`、`MobileNav.tsx`、`SettingsNav.tsx` | 当前项补 `aria-current="page"` |
| 设置子导航的移动版是裸 `<div>`，不是导航地标 | `src/components/settings/SettingsNav.tsx` | 外层改 `<nav aria-label="账号设置">`，桌面/移动同名（同一时刻只有一个可见，不冲突） |
| 图标按钮缺可读名字 | `src/components/Player.tsx` | 倍速按钮补 `aria-label="播放速度 1x"`、清晰度补 `aria-label="清晰度 720p"`；移动端「更多」面板里的弹幕开关由「开/关」补成 `aria-label="关闭弹幕/打开弹幕"` |
| 只有 placeholder 的输入框 | `Player.tsx`（弹幕）、`MfaPanel.tsx`（重新生成/关闭两步验证的动态码与恢复码） | 补 `aria-label`；placeholder 不算可访问名称 |
| 文件选择是 `sr-only` input，焦点环落在被裁剪的元素上，视觉上完全看不到焦点 | `ChunkedUploader.tsx`、`ProfileSettings.tsx`、`VideoEditForm.tsx` | 外层 `<label>` 补 `focus-within:border-accent focus-within:ring-2`，焦点进入隐藏 input 时由可见容器给出焦点态 |

> `ui/Avatar.tsx` 仍保留 `alt=""`：它外层是 `aria-hidden="true"` 的装饰容器，旁边一定有昵称文本，属于有意为之的装饰图，不属于「空 alt 漏写」。

## 2. 按页面

### 2.1 `/` 首页、`/c/[slug]` 分区、`/search` 搜索

- **问题**：卡片缩略图 `alt=""`；横向列表（`VideoRow`，用于搜索空态、推荐位）的缩略图与标题是两个指向同一视频的链接，键盘用户每个条目要 Tab 两次。
- **修法**：`VideoCard` / `VideoRow` 的封面 `alt` 改为「视频封面：标题」；`VideoRow` 封面链接 `tabIndex={-1}` + `aria-hidden`，只保留标题链接为停靠点，并把时长以 `sr-only` 文本并入标题链接，信息不丢。
- **问题**：触底自动加载、加载失败与「已经到底了」对读屏完全静默。
- **修法**：`VideoFeed` 增加常驻 `role="status"` 的「正在加载更多视频」；错误块 `role="alert"`；列表容器 `aria-busy`。
- **问题**：标签筛选的多选按钮组只有视觉上的「已选/可选」。
- **修法**：现有 `aria-pressed` / `aria-busy` / `aria-label` 已足够，未再包装 tablist（筛选是即时提交的按钮组，不是同页切换的 tab）。

### 2.2 `/watch/[id]` 播放页

- **问题**：`ActionBar` 的操作提示（已收藏 / 投币成功 / 失败）是条件挂载的 live region，多数读屏在节点插入的同一帧读不到。
- **修法**：改为常驻 `role="status" aria-live="polite"`，只更新文本；按钮本身的 `aria-pressed` 继续表达状态。
- **问题**：播放器里的弹幕输入只有 placeholder；倍速/清晰度按钮只有视觉文本；播放器内「已从 xx 继续播放」是纯视觉浮层。
- **修法**：仅在 `Player.tsx` 增加 aria：输入 `aria-label="弹幕内容"`、按钮 `aria-label`、续播提示 `role="status"`、弹幕发送结果 `role="status" aria-live="polite"`。播放/暂停/seek 逻辑一行未动。
- **已修（第二轮）**：`CommentSection` 的 textarea 补 `aria-label`（回复态为「回复 @昵称」）、`aria-invalid` 与 `aria-describedby`；错误文案独立成 `role="alert"` 节点；每条「删除/回复」按钮的可读名带上作者（「删除 张三 的评论」「回复 张三」）；二次确认替换按钮时焦点进入「确认删除」，取消后回到原「删除」，删除成功后焦点落到评论区标题（`tabIndex={-1}`），不再掉到 body。
- **未修（播放器逻辑冻结）**：倍速/清晰度/帮助菜单按 Esc 能关（已有全局 Esc），但焦点不会回到触发按钮；菜单也没有实现方向键在 `menuitemradio` 间移动。要彻底修需要改菜单的焦点管理，超出「只加 aria」的边界，列入第 5 节人工确认。

### 2.3 `/u/[username]` 个人主页

- **问题**：头像图片 `alt=""` 且外层没有 `aria-hidden`，读屏会跳过一张有信息量的图。
- **修法**：`ProfileHeader` 头像 `alt` 改为「昵称 的头像」。
- **说明**：`FollowButton` 的 `aria-pressed` 与可见文本一致，保留；悬停时「已关注→取消关注」只是视觉替换，读屏状态由 `aria-pressed` 表达。

### 2.4 `/library/favorites`、`/library/watch-later`、`/library/history`

- **问题**：批量管理的二次确认会把「移除所选」整行替换成确认行，原按钮卸载后焦点掉到 `body`，键盘用户不知道发生了什么。
- **修法**：`SelectionToolbar` 在进入确认态时把焦点送到「确认移除」，取消时送回「移除所选」；为此 `ui/Button.tsx` 的 props 从 `ButtonHTMLAttributes` 换成 `ComponentPropsWithRef<"button">`（React 19 下 ref 作为普通 prop 透传）。
- **问题**：卡片/列表重复停靠点与空 alt（同上），已由 `VideoCard` / `VideoRow` 统一修复。
- **说明**：`UndoToast` 的「撤销」在 DOM 末尾出现，焦点不会自动进入；这是非模态提示的常见取舍，保留但仍需读屏确认（第 5 节）。

### 2.5 `/settings/**`

- **问题**：主题选择是 `role="radio"` 的按钮组，但没有实现单选组应有的方向键行为，Tab 会依次停在三个选项上。
- **修法**：`ThemeToggle` 改为 roving tabindex：Tab 只停当前项，`←/→/↑/↓/Home/End` 在组内移动并立即选中。
- **问题**：资料/密码/两步验证/导出的成功提示没有 live 语义，只有错误有 `role="alert"`。
- **修法**：`ProfileSettings`、`PreferencesForm`、`MfaPanel`、`AccountLifecyclePanel`、`DataExportPanel`、`VideoEditForm` 的成功提示统一 `role="status"`；错误补 id 供后续 `aria-describedby` 使用。
- **问题**：两步验证「重新生成恢复码」「关闭两步验证」里的两个输入框只有 placeholder。
- **修法**：补 `aria-label="当前动态码" / "6 位动态码" / "恢复码"`。

### 2.6 `/studio`、`/studio/upload/chunked`

- **已修**：分片上传的文件选择焦点环（见 §1）；`UploadProgress` 增加阶段播报（上传中→转码中→失败/完成），转码无百分比时补 `role="progressbar"` 的不确定态；取消/失败的提示包进 `role="status"`；`UploadProgress` 容器 `aria-busy`。
- **已修（第二轮）**：`UploadForm` 的内联进度条补 `role="progressbar"`、`aria-valuemin/max`；上传阶段给 `aria-valuenow=uploadProgress`，转码阶段有真实百分比时给 `job.progress`，排队中或接口不可用时不写 `aria-valuenow`、用 `aria-valuetext` 说明不确定态；成功/失败文案分别用 `role="status"` / `role="alert"`；文件选择容器补 `focus-within` 焦点环。
- **已修（第二轮）**：`/studio` 稿件列表缩略图 `alt` 改为「视频封面：标题」。

### 2.7 `/notifications`

- **已修（第二轮）**：
  - 目标不可用的未读行由 `<div onClick>` 改为 `<button type="button">`，键盘与读屏都能触发「标为已读」；已读行退化为纯展示 `<div>`，不再保留一个点了没反应的控件；
  - 「全部标为已读」的成功/失败结果写进常驻 `role="status" aria-live="polite"`（「已将 N 条通知标为已读」/「标记已读失败，请重试」）；
  - 加载失败的提示块补 `role="alert"`。
- **仍待人工确认**：未读角标是否与正文「未读」重复朗读。单条「标为已读」刻意不做 live 播报，避免每次点开都打断阅读；是否需要在角标上补状态播报，留到第 5 节实测后决定。

### 2.8 `/rss`、`/legal/**`、`/login`、403/404/500

- `/rss`：封面 `alt=""` 位于整行链接内，属于装饰图，语义可接受；但页面归属内容线程，未改。
- `/legal/**`：`LegalDoc` 只输出标题 + 正文，标题层级由 Markdown 决定，未发现键盘问题。
- `/login`：`AuthForm` 的错误提示补 `aria-invalid` 与 `aria-describedby`（密码步骤 / 两步验证步骤各一组），恢复码提示补 `role="status"`；错误仍是 `role="alert"`，保证提交后立即播报。
- 403/404/500：标题与按钮语义正常，未发现焦点问题。
- 移动导航抽屉（`MobileNav`，其他线程新增）：本身已有 `aria-modal`、Esc、关闭后焦点归还，但 **Tab 可以跑到抽屉背后的页面**。已补焦点循环：Tab/Shift+Tab 只在抽屉内首尾循环，遮罩按钮移出 Tab 序列。

## 3. 菜单、弹窗与焦点归还

| 组件 | 修复前 | 修复后 |
| --- | --- | --- |
| 账号菜单 `UserMenu` | `aria-haspopup="menu"` + `role="menu"`，但子项是普通链接（没有 `menuitem`），Esc 不关闭，打开后焦点仍停在头像按钮 | 改为 disclosure 模式：`aria-expanded` + `aria-controls`，打开后焦点进入第一项，Esc 关闭并归还头像按钮，Tab 离开组件时自动收起；移除不匹配的 `role="menu"` |
| 移动导航 `MobileNav` | 有 `role="dialog"` + `aria-modal="true"`，但 Tab 可离开抽屉 | 增加 Tab 循环；遮罩从 Tab 序列移除（仍可鼠标点击关闭）；Esc 与关闭后归还焦点沿用原有实现 |
| 播放器菜单 `Player` | Esc 可关闭，焦点不归还 | 未改（播放逻辑冻结），见 §5 |

页面内没有其他模态弹窗；批量删除、清空历史等都是内联确认，不是 dialog，不需要焦点陷阱。

## 4. 动态区域一览（修复后）

| 场景 | 实现 |
| --- | --- |
| 点赞 / 收藏 / 投币 / 稍后再看结果 | `ActionBar` 常驻 `role="status" aria-live="polite"` |
| feed 触底加载、失败、到底 | `VideoFeed`：`role="status"` + `role="alert"` + `aria-busy` |
| 上传 / 转码阶段切换 | `UploadProgress` 的 `sr-only` `role="status"`；百分比交给 `role="progressbar"` |
| 上传取消 / 暂存说明 | `ChunkedUploader` 的提示包 `role="status"` |
| 弹幕发送结果 | `Player`、`DanmakuComposer` 的 `role="status" aria-live="polite"` |
| 表单错误 | 登录/设置/管理面板/评论：`role="alert"`，评论与登录输入补 `aria-invalid` / `aria-describedby`；投稿表单成功/失败分别为 `status` / `alert` |
| 上传/转码进度 | `UploadProgress` 的 `sr-only` `role="status"`；`UploadForm` 的真实百分比进入 `role="progressbar"` 的 `aria-valuenow`，排队中保持不确定态 |
| Toast 撤销条 | `UndoToast` 已有 `role="status" aria-live="polite"`，保留 |

## 5. 仍需人工用读屏验证

VoiceOver（macOS Safari/Chrome）与 ChromeVox（Chrome）：

1. **Skip link**：首次 Tab 是否朗读「跳到主内容」，回车后焦点是否真的落在 `<main>`，且下一次 Tab 从正文第一个链接开始。
2. **账号菜单**：打开时是否朗读为按钮 + 展开；焦点是否进入第一个链接；Esc 后是否回到「账号菜单」按钮；Tab 离开是否收起。
3. **移动导航抽屉**：`aria-modal="true"` 下 Tab / Shift+Tab 是否只在抽屉内循环；关闭后焦点是否回到「打开导航」；背后的 feed 是否被读屏忽略（`aria-modal` 支持度因读屏而异，必要时补 `inert`）。
4. **播放器**：区域名「视频播放器」、视频「视频画面」、进度条 `aria-valuetext` 是否可读；倍速/清晰度菜单 Esc 后焦点落在哪里；全局快捷键（空格/方向键）在页面上是否抢走读屏浏览键。
5. **卡片命名**：`VideoCard` 的链接名现在包含「视频封面：标题 + CINDOW/分区 + 播放数 + 时长 + 标题」，确认是否过长；若过长，建议把角标与计数标成 `aria-hidden`，只保留标题。
6. **live region 噪音**：`ActionBar`、`VideoFeed`、`UploadProgress`、`DanmakuComposer` 在真实读屏下是否只播报一次、是否与 `aria-busy` 冲突。
7. **表单校验**：登录错误是否在焦点位于密码框时通过 `aria-describedby` 被读到；修改密码/注销账号的错误与成功提示是否按预期播报。
8. **通知页**：目标已删除的未读行现在是按钮，确认读屏能读出行内容并说明「标为已读」的后果；同时确认「全部标为已读」的 live 播报只出现一次。
9. **对比度**：焦点环（青绿 2px + 4px 18% 外环）在纸白、暖墨、渐变按钮上的可见度；`text-faint`（`#70685a`）在 `surface-soft` 上的正文对比度接近 4.5:1 边界，需实测。
10. **缩放**：200% 缩放 + 仅键盘时，顶栏与移动抽屉是否出现横向滚动导致 Tab 顺序与视觉顺序不一致。

## 6. 待裁决

1. **是否支持全局快捷键跳转**（例如 `g h` 回首页、`/` 聚焦搜索、`?` 打开快捷键说明）。
   - 支持：熟练用户效率高，但需要完整的按键冲突表、输入框内禁用规则、以及读屏用户的开关（避免与浏览器/读屏快捷键冲突）。
   - 不支持：保持现状（只有播放器内快捷键），维护成本低。**建议先不做**，等播放器快捷键的读屏反馈稳定后再统一设计。
2. **是否为了 WCAG AA 对比度调整品牌色**。
   - 焦点色 `--color-focus`（浅色 `#2c6b5c`、深色 `#7fbfae`）对纸白/暖墨的对比度需要实测；`--color-faint` 用于 12px 辅助文本，处于 4.5:1 边缘。
   - 调整品牌色会牵动 `globals.css`（本线程无权修改）与视觉验收，**建议由视觉线程统一裁决**；若必须改，优先只加深 `--color-faint`，不动主色与渐变。
3. ~~**移动端是否保留抽屉里的「通知」入口**~~ **已裁决并已修（2026-11-15）：抽屉保留「通知」，顶栏铃铛在 `sm` 以下隐藏。** 理由：窄屏顶栏本就拥挤，抽屉才是窄屏入口的正主。实现：`SiteHeader.tsx` 的铃铛链接改为 `hidden … sm:flex`，未读角标与 `aria-label` 逻辑不变；同一断点下只剩一个通知入口，重复地标已消除。

## 7. 验证记录

- 第一轮：`npx tsc --noEmit` 通过；`npx next build` 通过（`✓ Compiled successfully`，38/38 静态页生成）。
- 第二轮（评论 / 通知 / 投稿表单 / 创作中心）：`npx tsc --noEmit` 通过；`npx next build` 通过。
- 仓库里同时有多条线程在跑 build，直接执行时会偶发 `Another next build process is already running`；为排除锁竞争，另在 `/tmp/cindow-a11y-build`（同一份 `src` + 硬链接的 `node_modules`）完整构建一次，退出码 0。构建日志仅有既有的 `instrumentation.ts` Edge Runtime `process.exit` 警告，与本轮改动无关。
- 没有执行任何 `git add / commit / push`。

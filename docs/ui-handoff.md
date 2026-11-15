# Cindow 前端交接清单（先行版）

> 版本：v0.2 · 2026-11-15
> 用途：给并行写前端的线程先对齐页面骨架与组件命名，不必等完整设计说明书和原型。
> 完整版：[ui-spec.md](./ui-spec.md)（§3 页面、§4 组件、§5 状态、§6 视觉地基）。
> 状态：`src/` 未被修改；本文只给清单与依赖，不动代码。

## 0. 状态标记

| 标记 | 含义 | 前端怎么用 |
| --- | --- | --- |
| ✅ 定论 | 页面板块、字段、交互已定，可以直接照做 | 直接落页面与组件，不需要再等 |
| △ UI 定论、字段待契约 | 页面结构、状态、文案已定，只有个别字段名/枚举等后端确认 | 照 UI 做，字段集中在一处适配，接口好了只改适配层 |
| ◐ 会变 | 骨架与命名已定，但动作与流程还会随后端调整 | 先搭壳和布局，字段留 TODO，不要写死 |
| ○ 依赖后端 | 仓库里还没有对应模型/接口，先只做空态或静态结构 | 不要接真实数据，等契约 |

**一句话结论**：首页、搜索/标签、分区、播放页、上传投稿、创作中心是 ✅；个人主页、收藏/稍后再看、历史、设置、管理员、异常页是 △（UI 可以照做，字段等契约）；通知是 ○（没有模型，先空态 + 目标结构）。

**视觉已换版（v0.4）**：从纸白工具站改为「宣纸 + 松石绿 + 胭脂 + 宋体」的国潮视频社区，卡片密度向 B 站靠拢。v0.4 又补了三件事：胭脂从 8% 提到 18%（管可点的强调）、一套 21 枚中式图标（含 16px 光学档）、统一 105° 渐变 + 固定层/浮层的毛玻璃。落地前先看 [ui-spec.md §6](./ui-spec.md#6-视觉地基)，颜色一律走 token，不要沿用旧截图的灰白配色。


---

## 1. 页面清单

### 1.1 总表

| # | 页面 | 路由 | 状态 | 主要依赖 |
| --- | --- | --- | --- | --- |
| 1 | 首页 feed | `/` | ✅ | `GET /api/videos`（需补 `tag` 参数） |
| 2 | 播放页 | `/watch/[id]` | ✅ | `/api/videos/[id]/token`（已有） |
| 3 | 搜索/标签筛选 | `/search?q=&tag=` | ✅ | `GET /api/videos`（需补 `tag` 参数） |
| 4 | 分区频道 | `/c/[slug]` | ✅ | `getFeed({ category })`（已有） |
| 5 | 个人主页 | `/u/[username]` | △ | Follow 模型已有、无接口；`isFollowing/followsMe`、粉丝计数待契约 |
| 6 | 上传投稿 | `/studio/upload` | ✅ | chunk + complete 已有；缺 status/断点查询与异步转码 |
| 7 | 创作者后台 | `/studio` | ✅ | 现有 Prisma 可读；编辑已有；缺删除/筛选 |
| 8 | 收藏与稍后再看 | `/library/favorites`、`/library/watch-later` | △ | Favorite 模型已有；WatchLater 模型不存在；批量接口待契约 |
| 9 | 观看历史 | `/library/history` | △ | WatchHistory 模型已有、无接口；批量/清空接口待契约 |
| 10 | 通知 | `/notifications` | ○ | Notification 模型与接口都不存在；默认空态 |
| 11 | 账号设置（含 MFA/恢复码/设备） | `/settings`、`/settings/security`、`/settings/playback`、`/settings/privacy` | △ | 资料字段已有；MFA/密码/会话接口不存在 |
| 12 | 管理员举报与下架 | `/admin/takedowns` | △ | `hide` 接口已有；举报列表/原因枚举待契约 |
| 13 | 异常与过渡页 | `/404`、`/403`、`error` | ✅ | 纯前端，无接口依赖 |

> 第 11 项在完整版里拆成四个子页；第 13 项是 Next 的 `not-found` / `error` 特殊文件，不在导航里出现。

### 1.2 每页板块与移动端折叠

**1 首页 `/`** · ✅

- 桌面顺序：全局顶栏 → 侧栏（发现/我的库/创作）→ 页头（`最新发布` + 排序说明 + `随机看一条`）→ 标签筛选条 → 视频网格（1/2/3/4 列）→ 触底加载/到底提示。
- 手机：侧栏进抽屉；标签条横向滚动；网格 1 列（≥640 两列）；页头允许换行。
- 硬规则：没有热门/趋势/排序切换；标签只筛选，顺序永远是发布时间倒序。

**2 播放页 `/watch/[id]`** · ✅

- 桌面顺序：播放器外壳 → 标题 → 元信息（播放/弹幕/时间/分区）→ 作者与操作（点赞/投币/收藏/稍后再看/更多）→ 简介卡（3 行可展开）→ 评论 → 右栏同分区推荐（xl+，sticky）。
- 手机：右栏移到简介之后、评论之前；操作横向滚动；标题最多 2 行。
- 硬规则：只从 token 接口取地址；过期静默重取一次；不出现「签名过期」字样。

**3 搜索/标签 `/search`** · ✅

- 桌面顺序：页头（关键词/标签 + 结果数 + 排序说明）→ 已选条件 chips → 标签筛选条 → 结果网格 → 到底。
- 手机：页头下方多一个大搜索框；条件 chips 横向滚动；网格 1/2 列。
- 硬规则：`q` 与 `tag` 可组合；清除一个不丢另一个；不搜用户/评论；不提供相关度排序。

**4 分区频道 `/c/[slug]`** · ✅

- 桌面：频道头（分区名、稿件数、排序说明）→ 标签筛选条 → 网格。
- 手机：同首页折叠；不用大横幅。
- 硬规则：与首页共用卡片和标签条，不单独做运营位。

**5 个人主页 `/u/[username]`** · △

- 桌面：横幅（120px，无图用固定低饱和渐变 + `未设置横幅`）→ 头像/昵称/@/简介 → 数据条（作品/粉丝/关注，后两者可点开列表）→ 关注或编辑资料 → Tabs（作品/关于）→ 作品网格或空态。
- 手机：横幅 96px，头像 64px，数据条换行；Tabs 横向滚动。
- 已定：本人/他人分开；关注按钮三态 `关注 / 已关注 / 互相关注`，后两态悬停变 `取消关注`；粉丝/关注弹窗 480px；无头像用首字；无作品空态分本人与他人。
- 待契约：`isFollowing`、`followsMe`、粉丝/关注计数、列表分页；未知时显示 `—`，不显示 0。

**6 上传投稿 `/studio/upload`** · ✅

- 桌面：页头 → 三步步骤条 → 表单卡（文件/标题/简介/分区/标签/封面/可见性）→ 右栏（预览/检查清单/规则）→ 底部操作条。
- 手机：单列；右栏移到表单下方可折叠；底部操作条 sticky。
- 硬规则：可见性只有「公开 / 不公开列表」；不出现隐藏/私密；成功文案是「已提交，正在转码」。

**7 创作者后台 `/studio`** · ✅

- 桌面：页头 + 投稿按钮 → 数据条（稿件/已发布/转码中/总播放/总弹幕）→ Tabs（全部/已发布/转码中/未通过）+ 标题搜索 → 稿件行（缩略图/标题/状态/数据/时间/操作）→ 加载更多。
- 手机：数据条 2 列；行卡片化；操作进「更多」。
- 硬规则：没有隐藏/下架按钮；被管理员下架的稿件只显示只读标记；编辑只允许四个字段。

**8 收藏/稍后再看 `/library/*`** · △

- 桌面：页头（数量 + 排序说明副标题 + `管理`）→ Tabs（收藏/稍后再看/历史）→ 收藏为网格、稍后再看为列表行（进度 + 继续观看 + 移除）→ 选择工具条（全选本页/已选 n 项/取消/移除所选）。
- 手机：网格 1/2 列；卡片「更多」常显；批量工具条 sticky 底部。
- 已定：单条移除立即生效 + 5s 撤销；批量移除走确认、不给撤销；排序说明措辞与位置；空态文案。
- 待契约：批量接口、分页字段、`WatchLater` 模型；先按单条接口循环或本地假数据。

**9 观看历史 `/library/history`** · △

- 桌面：页头（只对自己可见 + 排序说明 + `管理`）→ 筛选（全部/未看完）→ 按今天/昨天/更早分组 → 行（进度/时间/继续观看/移除）→ 页脚 `清空历史`。
- 手机：同列表堆叠；批量工具条 sticky 底部。
- 已定：单条移除 + 撤销；批量移除确认；清空确认文案；进度以 `updated_at` 较新者为准。
- 待契约：列表/删除/清空接口。

**10 通知 `/notifications`** · ○

- 默认空态：`暂无通知` / `转码完成、审核结果会出现在这里。`
- 目标结构（演示可切）：页头（未读数 + 全部标为已读）→ Tabs（全部/未读）→ 按日期分组行（图标/标题/摘要/时间/`未读` 文本/行动）→ 单条标已读。
- 待契约字段：`id`、`type`（六类枚举）、`title`、`body`、`linkUrl`、`isRead`、`createdAt`、`unreadCount`。缺任一字段只显示静态占位，不猜 `payload`。

**11 账号设置 `/settings/*`** · △

- 桌面：左侧子导航（资料/安全/播放/隐私）+ 右侧内容。
- 资料：头像、显示名、只读用户名、只读邮箱、简介（≤200 字）、保存。
- 安全：两步验证三态独立视图（未启用 / 绑定中二维码+验证码 / 已启用剩余恢复码+重新生成+关闭）；恢复码仅显示一次，离开后只剩数量；密码自助修改（待契约，可能降级为联系管理员）；登录设备列表 + 退出所有设备。
- 手机：子导航变横向 tab；表单单列。
- 待契约：资料保存/头像上传、MFA 全部接口、恢复码剩余数、密码修改、会话列表与退出所有设备。

**12 管理员举报与下架 `/admin/takedowns`** · △

- 桌面：页头（ADMIN）→ Tabs（待处理举报/已下架）→ 筛选（标题/ID + 原因）→ 队列（视频/原因 chips/举报数/最近时间/可见性/操作）→ 下架或恢复。
- 手机：队列变卡片。
- 已定：举报原因六类展示；同视频多举报合并；下架确认带「这不是不公开列表」对照；下架原因与举报原因两套枚举；非 ADMIN 一律 404。
- 待契约：举报列表字段（`videoId/title/author/reason/count/latestReportedAt/status`）、原因枚举值、`isHidden` 透出。

**13 异常与过渡页 `/404`、`/403`、`error`** · ✅

- 404：`页面不存在` / `回首页` / `返回上一页`；非 ADMIN 后台、被下架直链都走这里。
- 403：`没有操作权限`；只用于已登录用户操作已知存在的他人资源，不用于后台。
- 500：`页面暂时打不开` / `刷新` / `回首页`。
- 加载骨架：与目标页同形，不做整页 spinner。

---

## 2. 组件清单

### 2.1 业务组件（16 个）

| 组件 | 变体 | 复用位置 | 状态 |
| --- | --- | --- | --- |
| `VideoCard` | default、with-action、skeleton | 首页、搜索、分区、个人主页、收藏 | ✅ |
| `VideoRow` | default、progress、manage、moderation、compact | 播放页右栏、稍后再看、历史、创作中心、管理员、通知 | ✅ 结构；manage/moderation 字段 △ |
| `TagFilterBar` | page、inline | 首页、搜索、分区 | ✅ |
| `PlayerShell` | loading、ready、buffering、silent-refresh、unrecoverable、no-source、taken-down-owner | 仅播放页 | ✅ 外壳与签名逻辑；V1 控件范围 ◐ |
| `UploadProgress` | uploading、transcoding、paused、disk-full、failed、done | 上传页、创作中心行内 | ◐ 依赖 complete/status 接口 |
| `EmptyState` | feed、search、library、studio、notifications、admin、comments | 所有列表页 | ✅ |
| `Skeleton` | card、row、text、player、stats | 所有列表页、播放页、后台 | ✅ |
| `ErrorState` / `ErrorPage` | 404、403、500、section、forbidden、taken-down、unavailable | 全站 | ✅ |
| `ConfirmDialog` | default、danger、danger-with-reason | 删除、清空、下架/恢复、关闭 MFA、退出所有设备 | ✅ |
| `Toast` | success、info、warn、error；带可选 `撤销` | 全站 | ✅ |
| `ProfileHeader` | self、other | 个人主页 | △ 粉丝计数与横幅字段待契约 |
| `FollowButton` | 关注、已关注、互相关注 | 主页、粉丝/关注弹窗、播放页作者区 | △ 两个布尔字段待契约 |
| `UserListDialog` | 粉丝、关注 | 个人主页 | △ 列表接口与分页待契约 |
| `SelectionToolbar` | 收藏、稍后再看、历史 | 个人库三页 | ✅ |
| `MfaPanel` / `RecoveryCodesPanel` | off、binding、on / fresh、hidden | 设置·安全 | △ 接口待契约 |
| `SessionRow` | current、other | 设置·安全 | △ 会话接口待契约 |

**每个组件的一句话定义**

- `VideoCard`：16:9 封面 + 时长 + 2 行标题 + 作者/播放/时间。
- `VideoRow`：横向列表单元，缩略图 124×70（compact 96×54）+ 标题 + 元信息；可挂进度、状态、操作。
- `TagFilterBar`：`全部` + 标签 chips，单选、横向滚动；只筛选不改排序。
- `PlayerShell`：16:9 黑底 + 弹幕层 + 自定义控件；只认 token 地址；403/EXPIRED 静默重取一次。
- `UploadProgress`：确定进度（上传）+ 不确定进度（转码）+ 暂停/续传/507 文案。
- `EmptyState`：图标 + 标题 + 说明 + 一个下一步操作。
- `Skeleton`：与最终布局同形的占位，不做全屏 spinner。
- `ErrorState`：标题 + 一句说明 + `重试`/`回首页`。
- `ConfirmDialog`：不可逆操作说明 + 取消 + 危险确认；危险按钮不默认聚焦。
- `Toast`：3 秒、右上（移动底部）、同时最多一条、`aria-live`。

### 2.2 基础件（先建，避免页面里重复）

| 组件 | 变体 | 状态 |
| --- | --- | --- |
| `Button` | primary / secondary / ghost / danger；sm 34 / md 40 | ✅ |
| `IconButton` | ghost / solid；32 / 36 / 40 | ✅ |
| `Input` / `Textarea` / `Select` | default / error / disabled | ✅ |
| `Badge` / `StatusPill` | neutral / success / warn / danger / outline | ✅ |
| `Tabs` | underline / segmented | ✅ |
| `Avatar` | 24 / 32 / 40 / 64 / 80 | ✅ |
| `Menu` | dropdown / context | ✅ |
| `InlineNotice` | info / warn / danger / success | ✅ |
| `ProgressBar` | determinate / indeterminate | ✅ |

### 2.3 复用矩阵

| 组件 | 首页 | 搜索 | 频道 | 主页 | 播放 | 投稿 | 创作 | 收藏/稍后 | 历史 | 通知 | 设置 | 管理员 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| VideoCard | ✓ | ✓ | ✓ | ✓ |  |  |  | ✓ |  |  |  |  |
| VideoRow |  |  |  |  | ✓ |  | ✓ | ✓ | ✓ | ✓ |  | ✓ |
| TagFilterBar | ✓ | ✓ | ✓ |  |  |  |  |  |  |  |  |  |
| PlayerShell |  |  |  |  | ✓ |  |  |  |  |  |  |  |
| UploadProgress |  |  |  |  |  | ✓ | ✓ |  |  |  |  |  |
| EmptyState | ✓ | ✓ | ✓ | ✓ | ✓ |  | ✓ | ✓ | ✓ | ✓ |  | ✓ |
| Skeleton | ✓ | ✓ | ✓ | ✓ | ✓ |  | ✓ | ✓ | ✓ | ✓ |  | ✓ |
| ErrorState | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| ConfirmDialog |  |  |  |  |  |  | ✓ | ✓ | ✓ |  | ✓ | ✓ |
| Toast | ✓ |  |  |  | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| FollowButton |  |  |  | ✓ | ✓ |  |  |  |  |  |  |  |
| SelectionToolbar |  |  |  |  |  |  |  | ✓ | ✓ |  |  |  |
| MfaPanel / SessionRow |  |  |  |  |  |  |  |  |  |  | ✓ |  |
| ErrorPage | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |  |

### 2.4 图标系统（21 枚语义图标 + 28 枚工具图标）

原型里全部是**内联 SVG symbol**（`<symbol id="i-*">` + `<use>`），无外链、无图标库依赖。落地时建议抽成 `Icon` 组件：`<Icon name="like" size={20} />`，内部 `<use href={`#i-${name}${size<=16?'-16':''}`} />`。

**命名规则**：`i-<语义英文>`；16px 光学档 `i-<语义>-16`；中文名只做标注，不进代码。

| 中文 | id | 16px 光学档 | 主要用途 |
| --- | --- | --- | --- |
| 首页 | `i-home` | `i-home-16` | 侧栏、面包屑 |
| 分区 | `i-grid` | `i-grid-16` | 侧栏、分区页头 |
| 搜索 | `i-search` | `i-search-16` | 顶栏、搜索页 |
| 收藏 | `i-bookmark` | `i-bookmark-16` | 侧栏、播放页操作、空态 |
| 稍后再看 | `i-clock` | `i-clock-16` | 侧栏、播放页操作 |
| 历史 | `i-history` | `i-history-16` | 侧栏、个人库 |
| 通知 | `i-bell` | `i-bell-16` | 顶栏、侧栏、通知页 |
| 设置 | `i-settings` | `i-settings-16`（三横滑杆） | 账号菜单、侧栏 |
| 上传 | `i-upload` | `i-upload-16` | 顶栏投稿、上传页 |
| 播放 | `i-play` | — | 播放器、卡片悬停 |
| 暂停 | `i-pause` | — | 播放器 |
| 全屏 | `i-fullscreen` | `i-fullscreen-16` | 播放器 |
| 弹幕 | `i-danmaku` | `i-danmaku-16` | 播放器开关 |
| 点赞 | `i-like` | `i-like-16` | 播放页操作、评论 |
| 评论 | `i-comment` | `i-comment-16` | 播放页操作 |
| 分享 | `i-share` | `i-share-16` | 播放页操作 |
| 关注 | `i-follow` | `i-follow-16` | 关注按钮、主页 |
| 举报 | `i-report` | `i-report-16` | 更多菜单、管理员 |
| 消息 | `i-message` | `i-message-16` | 私信、通知 |
| 退出 | `i-logout` | `i-logout-16` | 账号菜单 |
| 更多 | `i-more` | — | 卡片右上、操作区 |

**尺寸档**：24px（侧栏/页头/空态）、20px（导航/播放器/工具栏）、16px（按钮内/胶囊/Toast）。24 描边 1.7，20 描边 1.6，16 用光学档 2.0–2.8。方起方收（`butt` + `miter`），横细竖粗（横 1.2 / 竖 2.0），切角固定 1，每枚最多 1 处顿点或云头。

**v0.5 精修（2026-11 图标重画）**：49 枚全部逐枚重画，安全区改为「按描边外缘」计（24px 定形线 4–20），同组共用部件（方框 16×16、圆盘 r8.0、钟沿 2.4、加号 5.6、旗面 3.5、菱形 3.4）在 §6.9 的部件表里。**本轮无改名**，`ICON_NAMES` 与 `ICON_16` 都不用动；`IconSprite.tsx` 只换了 symbol 内容。设置图标由 8 齿改为 6 齿（16px 仍是三横滑杆）；点赞/消息/通知/弹幕在 16px 的取舍见 `ui-spec.md §6.9` 末两节。原型「组件与 tokens」页有逐枚 24/20/16 + 4 倍放大对照（旧版以 `i-prev-*` 保留，仅原型可见）。

**不要做**：不要把 24px 图标直接缩到 16px；不要给图标加红框/印章底；不要用线性图标库替换。

### 2.5 渐变与毛玻璃样式类

**渐变（统一 105°，线性数据 90°）**

| 类名 | 取值 | 用在哪 |
| --- | --- | --- |
| `.g-brand` | `--grad-primary` | 品牌章、播放器控制条着色、主按钮悬停/激活 |
| `.g-soft` | `--grad-soft` | 空态/大色块浅融合、横幅底 |
| `.g-line` | `--grad-line`（90°） | 分区色块、时长/进度、页头短线 |
| `.g-fill` | 同 `--grad-line` | 进度条填充 |
| `.g-text` | `#FFFCF6` | 渐变上的纸白字（5.06–6.30:1） |
| `.g-scrim` | 8–15% 深色遮罩 | 色标调整后对比不足时兜底 |

用法：渐变上只放纸白字；不要做渐变字；不要在封面缩略图上再叠渐变；不要让大面积在 100% 处停在纯胭脂。

**毛玻璃**

| 类名 | 参数 | 用在哪 |
| --- | --- | --- |
| `.glass` | blur 16 / sat 1.25 / 底 72% | 操作浮层、卡片悬停抬升 |
| `.glass-strong` | blur 16 / 底 86% | 页头、侧栏、菜单、弹窗、Toast |
| `.glass-subtle` | blur 10 / 底 72% | 播放器控制条、轻量浮层 |

**明确禁用**：列表行（收藏/历史/通知/评论/相关推荐）、静态视频卡片、表格行、表单区、侧栏每个 nav-item、弹幕层、封面之上、玻璃里再套玻璃。原因：长列表逐项 `backdrop-filter` 掉帧，且会盖掉纸纹。

**兜底**：`@supports not (backdrop-filter…)` 时全部退化为 `--surface` 实色（页头用 `--paper`，控制条用 86% 深色），边框保留。深色只换 token，模糊半径与饱和度不变。

---

## 3. 后端契约缺口（单独列出，别混进正文）

> 这一节是给维护者拿去对齐后端契约的。前端看到这里的项，先做空态/静态结构，不要自己造接口。

### 3.1 阻塞页面真实数据的缺口

| # | UI 需要 | 仓库现状 | 建议契约 | 阻塞页面 | 优先级 |
| --- | --- | --- | --- | --- | --- |
| B1 | 标签筛选 | `getFeed` 只支持 `q/category/author`；`GET /api/videos` 无 `tag` | `GET /api/videos?tag=<slug>`，与 q/category 可组合，仍按 `(createdAt,id) DESC` | 首页、搜索、分区 | 高 |
| B2 | 稍后再看 | 只有 `Favorite`、`WatchHistory`，**没有 WatchLater 模型** | 新增 `WatchLater(userId, videoId, createdAt)` 或给 Favorite 加 `kind`；`GET/POST/DELETE /api/library/watch-later` | 收藏/稍后再看 | 高 |
| B3 | 收藏列表/取消 | `Favorite` 模型存在，无路由 | `GET /api/library/favorites`、`POST/DELETE /api/videos/[id]/favorite` | 收藏 | 高 |
| B4 | 观看历史 | `WatchHistory` 存在，无路由 | `GET/DELETE /api/library/history`、`PUT /api/videos/[id]/progress` | 历史 | 高 |
| B5 | 通知 | **没有 Notification 模型/路由** | `Notification(id,userId,type,title,body,linkUrl,isRead,createdAt)`；`GET /api/notifications?filter=all|unread` 返回 `{items,unreadCount}`；`POST /api/notifications/[id]/read`、`POST /api/notifications/read-all` | 通知、下架通知、转码通知 | 高 |
| B6 | 稿件删除 | **没有 `DELETE /api/videos/[id]`**；`PATCH` 编辑已存在 | 软删 + 立即删媒体目录；30 天后硬删 | 创作中心 | 高 |
| B7 | 上传状态/续传 | `chunk` 与 `complete` 已有；**无 `status`/断点查询**；`complete` 内仍同步转码 | `GET /api/upload/status?uploadId=`；转码改异步 worker | 上传页、创作中心 | 高 |
| B8 | 管理员举报队列 | `Report` 模型与 `hide` 路由存在；无列表接口、无原因枚举 | `GET /api/admin/reports`、`GET /api/admin/takedowns`；定义下架原因枚举 | 管理员 | 中 |
| B9 | 个人资料保存/头像 | User 字段存在，无路由；头像上传无入口 | `PATCH /api/settings/profile`、`POST /api/settings/avatar` | 设置·资料 | 中 |
| B10 | MFA 启用/恢复码 | `totpSecret/totpEnabled` 字段存在，无路由；登录无第二步 | `POST /api/settings/mfa/enable|verify|disable|recovery-codes`；登录第二步校验 | 设置·安全、登录 | 中 |
| B11 | 关注/取关 | `Follow` 模型存在，无路由 | `POST/DELETE /api/users/[username]/follow`；返回 `{isFollowing, followsMe}` | 个人主页 | 中 |
| B12 | 登录闸一致性 | 首页/搜索/分区等已在页面级 `redirect`；`middleware.ts` 只做 CSP | 新增页面照抄页面级闸；是否统一到 middleware 由维护者决定 | 新页面 | 中 |
| B13 | 标签列表 | Category 有；Tag 只在发布时创建 | 提供标签列表/热门标签接口，或前端从 feed 聚合 | 标签筛选条 | 低 |
| B14 | 粉丝/关注列表 | `Follow` 模型存在，无列表接口 | `GET /api/users/[username]/followers|following?cursor=`，返回 `{items,total,nextCursor}`；用户卡片含 `id/username/displayName/avatar/isFollowing/followsMe` | 个人主页弹窗 | 中 |
| B15 | 收藏/稍后再看/历史批量与删除 | 无路由；WatchLater 模型不存在 | 单条 `DELETE /api/library/{favorites|watch-later|history}/[videoId]`；批量 `POST .../remove` 接受 `videoIds[]`；清空 `DELETE /api/library/history` | 个人库三页 | 高 |
| B16 | 密码自助修改 | 既有裁决是管理员重置，无自助接口 | 若采纳：`POST /api/settings/password`（current/new）；若不采纳：设置页降级为说明 + 联系管理员 | 设置·安全 | 中 |
| B17 | 登录设备/退出所有设备 | `Session` 模型存在，无列表/批量注销接口 | `GET /api/settings/sessions`（device/city/lastActiveAt/current）、`POST /api/settings/sessions/revoke-all` | 设置·安全 | 中 |
| B18 | 恢复码剩余数量 | 无字段 | 随 MFA 状态返回 `recoveryCodesRemaining`；缺失时 UI 显示 `—` | 设置·安全 | 中 |
| B19 | 管理员举报字段 | `Report` 存在，无列表接口 | 见 ui-spec §3.11 字段表；另需 `Report.reason` 枚举值与 `takedownReason` 分开定义 | 管理员 | 中 |
| B20 | 举报/下架原因枚举 | 无枚举 | 举报：`copyright/illegal/sexual/violence/spam/other`；下架：`copyright/violation/author_request/other`；两套分开 | 管理员 | 中 |

> 已具备、不要重复造的能力：`PATCH /api/videos/[id]`（title/description/isUnlisted）、`POST /api/videos/[id]/cover`、`POST /api/upload/chunk`、`POST /api/upload/complete`、`GET /api/videos/[id]/token`、`POST /api/videos/[id]/hide`。

### 3.2 字段/枚举口径不一致（不阻塞搭壳，但会改字段）

| # | 现状 | 目标 | 处理 |
| --- | --- | --- | --- |
| F1 | `Video.status` 是 `processing/published/rejected/failed/draft` | decisions 用 `PENDING/PROCESSING/COMPLETED/FAILED` | 前端先做 `mapVideoStatus()` 适配，后端收敛后删适配 |
| F2 | schema 只有 `visibility`，API 已接受 `isUnlisted` 并映射为 `visibility='unlisted'` | 裁决用 `is_unlisted` | **已解决**：前端表单用 `isUnlisted`，不需要新增列 |
| F3 | `draft` 状态存在但无创建路径 | 暂不提供草稿 | UI 先不显示草稿筛选项 |
| F4 | 上传当前同步转码，返回即 `published` | 目标是 PENDING → PROCESSING → COMPLETED | UI 先按「已提交，正在转码」写，等异步 worker |

### 3.3 可以先用 Server Component 直查、不必新增 API 的

- 首页/分区/搜索 feed：已有 `getFeed`。
- 播放页详情/评论/相关推荐：已有 `getVideoDetail` + Prisma。
- 创作中心列表/数据条：可服务端 `prisma.video.findMany` 聚合，不强制新 API。
- 管理员已下架列表：可服务端查 `isHidden=true`，但举报队列仍建议有接口。

---

## 4. 前端现在就能照做的 / 先只搭骨架的

### 4.1 可以直接照做（✅）

- 首页、搜索、分区、播放页、上传投稿、创作中心的布局、板块顺序、响应式折叠。
- `VideoCard`、`TagFilterBar`、`EmptyState`、`Skeleton`、`ErrorState`、`ConfirmDialog`、`Toast`、基础件。
- 播放器外壳与「403/EXPIRED 静默重取一次」的状态机；不依赖新接口。
- 上传页的三步结构、字段白名单、可见性选项、成功文案；接口未好时用静态状态。
- 创作中心的状态 pill、只读下架标记、编辑只开放四个字段。
- 异常与过渡页：404 / 403 / 500 的布局、文案、主次操作；加载骨架与最终布局同形。
- 个人主页的本人/他人布局、关注按钮三态外观、粉丝/关注弹窗、三种缺省占位、无作品空态。
- 个人库三页的列表形态、排序说明、单条移除 + 撤销、批量选择工具条与确认弹窗、空态。
- 设置·安全的三态 MFA 视图、恢复码「仅显示一次」流程、退出所有设备确认弹窗。
- 管理员页的原因枚举展示、下架/恢复确认、非 ADMIN 404 分支。

### 4.2 先只搭骨架（△ / ○）

- 个人主页：关注按钮可点，但请求先走本地状态；`isFollowing/followsMe` 与计数接口未好时显示 `—` 或本地模拟。
- 收藏/稍后再看/历史：列表、删除、批量 UI 全做；真实数据接口与 WatchLater 模型未好时用假数据 + 空态，不要把 `Favorite`/`WatchHistory` 当成已完成接口。
- 通知：默认空态；列表结构仅在演示状态出现，等模型与字段。
- 设置·安全：三态 UI 全做；MFA/密码/会话接口未好时提交后提示「即将开放」，不假装成功。
- 管理员：队列与下架/恢复确认全做；举报列表与原因枚举等后端，字段读取处集中适配。
- 异常页：纯前端，可直接完成。
- 所有依赖 `tag` 参数的筛选：先按前端本地过滤假数据，接口好了换成 `GET /api/videos?tag=`。

---

## 5. 还会变的地方（明确说清）

1. **通知**：类型枚举、是否包含关注/点赞通知、字段名都会随后端模型变；当前只保证六类文案与布局。
2. **设置·安全·密码**：本次需求要求自助改密码，既有裁决是「管理员重置」；UI 按自助表单定稿并标待契约，后端若否决则降级为只读说明 + `联系管理员`，返工范围只有这一块表单。
3. **设置·安全·恢复码**：剩余数量字段未定；未知显示 `—`。三态与「仅显示一次」不动。
4. **收藏/稍后再看/历史**：分页方式、批量接口形态、WatchLater 模型未定；列表、删除、撤销、空态与排序说明已定，不随接口改。
5. **管理员**：举报原因枚举、是否需要申诉状态、恢复是否留审计未定；下架/恢复流程与 404 分支已定。
6. **个人主页**：关注计数、粉丝/关注列表分页、`isFollowing/followsMe` 字段名可能微调；按钮三态与缺省占位已定。
7. **播放器**：V1 只做 720p/480p、倍速、弹幕、全屏；画中画/投屏/字幕/HLS 不在本期，控件位置可能微调。
8. **上传**：当前仓库是同步转码；切异步 worker 后，进度阶段与文案不变，但接口形态会变。

---

## 6. 一句话给前端

✅ 的页面直接做；△ 的页面照 UI 做、字段集中到适配层等契约；○ 的通知先做空态。所有标签筛选、收藏/稍后/历史、通知、MFA/密码/会话、举报队列都等 §3 的契约，不要自己造接口或字段。

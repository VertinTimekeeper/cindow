# 深色主题 token 审计与自检说明

范围（第一轮）：只动 [src/app/globals.css](../src/app/globals.css) 的主题 token 与深色压底文字色。
范围（第二轮）：收掉第一轮因 `Player.tsx` 被别的线程占用而留下的两处，
即 [Player.tsx](../src/components/Player.tsx) 深压底上的前景色与
[pwa/InstallPrompt.tsx](../src/components/pwa/InstallPrompt.tsx) 的安装按钮配色。
两轮都没有动 `prisma/`、迁移、播放逻辑、账号接口、评论页、日志中间件、
清理脚本、通知、投稿表单、媒体路由，也没有任何 git 写操作。

依据：`docs/ui-spec.md` §6.2 色板表、§6.14 渐变、§6.15 毛玻璃。

---

## 1. 本次修了什么

| 位置 | 改动 | 原因 |
| --- | --- | --- |
| `html[data-theme="dark"]` | **新增** `--color-surface: #1e1b16` | 全库 74 处 `bg-surface`、5 处 `bg-surface/60`、1 处 `bg-surface/95`、`text-surface` 及 `.glass` 的实色回退都读这个 token；缺了它，深色下卡片、弹层、输入框、无 `backdrop-filter` 时的玻璃全部退回宣纸白。取值采用 §6.2 已定的 `#1E1B16`，与 `--glass-bg`（`rgb(30 27 22 / 0.72)`）同一底色。 |
| `.player-float` | `color: var(--color-surface)` → `color: var(--on-gradient)` | 这个浮层是「`rgb(24 19 12 / 0.55)` 深压底 + 视频」，属于「深底上的文字」。原来借 `surface` 当浅字用；一旦补上深色 `surface`，它就会跟着翻成墨色，深色下变成墨底墨字（实测 1.06:1）。改为常量后两套主题都是 18.03:1。 |
| `.player-controls` / `.player-button` / `.player-volume` 旋钮 / `.player-spinner` | `var(--color-surface)` → `var(--on-gradient)`（共 4 处前景/控件色） | 同一个失效模式：控制条是「深色压底 + 青胭脂 40% 着色」，字与旋钮必须是恒定浅色。`surface` 补齐后深色下会变成 `#1e1b16` 压在 `rgb(10 9 6 / .9)` 上，等于看不见。这两段样式由播放器线程写在本文件末尾，只改前景色，未动其结构。 |

没有做的事（有意）：没有改任何品牌色取值、没有重排既有 token、没有删除既有类、
没有新增组件类，也没有动 `--shadow-*`（见 §6 说明，改了不生效）。

### 1.1 第二轮：两处「看不见字」的收尾

只改类名，不改结构与播放逻辑。播放器这一轮已换成自绘控制条，改动按**重读后的文件**落位。

| 位置 | 改动 | 两套主题取值 |
| --- | --- | --- |
| `Player.tsx` 控制条时间、弹幕开关、缓冲遮罩、续播提示（`text-surface/85`、`text-surface`、`text-surface/55`） | → `text-[color:var(--on-gradient)]` 及 `/85` `/55` | 浅色：`--color-surface` 本就是 `#fffcf6`，与 `--on-gradient` 同值，观感零变化；深色：原来 `#1e1b16` 压在深压底上约 1.17:1，现在 19.55:1（100%）/ 13.99:1（85%）/ 6.14:1（55%） |
| `Player.tsx` 「更多」菜单与快捷键面板（`text-surface`、`/85`、`/80`、`/70`、`/60`） | 同上 | 深色：1.15:1 → 19.24 / 13.83 / 12.26 / 9.48 / 7.15:1 |
| `Player.tsx` 进度悬停时间气泡（`text-surface`，底为 `rgb(24 19 12 / .86)`） | → `text-[color:var(--on-gradient)]` | 深色：18.45:1；浅色同值（原色即 `#fffcf6`） |
| `Player.tsx` 「从头播放」次按钮（`text-surface` + `border-surface/40` + `hover:border-surface/70`） | 文字与描边一并换成 `--on-gradient` 的 100% / 40% / 70% | 文字 19.24:1、描边 3.72:1（非文字）；只换文字会留下一个深色下没有边框的按钮 |
| `Player.tsx` 菜单分隔线（`border-surface/15`，5 处） | → `border-[color:var(--on-gradient)]/15` | 1.47:1 的弱分隔线，与浅色观感一致；不换则在深色下整条消失 |
| `Player.tsx` 进度旋钮（`bg-surface`） | → `bg-[color:var(--on-gradient)]` | 深色：旋钮由近黑变回浅色常量，19.55:1（非文字），与 `.player-volume` 旋钮一致 |
| `InstallPrompt.tsx` 安装按钮（`bg-ink text-white`） | → `bg-ink text-paper`（`ink` / `paper` 同向翻面） | 浅色 14.53:1（hover 10.16:1）、深色 15.64:1（hover 11.32:1）；改前深色只有 1.19:1 |

**没动**的 `text-surface` 只剩两类，它们在两套主题下都成立，不属于这次失效模式：

| 位置 | 写法 | 成立的原因 |
| --- | --- | --- |
| `Player.tsx` 无可用转码产物时的占位块 | `bg-ink … text-surface/70` | `ink` 与 `surface` 反向翻面：浅色深底浅字（8.54:1）、深色浅底深字（5.83:1），两套都过 4.5:1 |
| `Player.tsx` 「从上次位置继续」按钮、弹幕输入框 | `bg-surface text-ink` / `bg-surface` | 同上，同向配色对：深色 `#f2ebdd` 压 `#1e1b16` = 14.47:1 |

刻意没做的：没有把 `bg-black/30` 缓冲遮罩加厚到 `bg-black/60`（那会改观感与其它组件的约定），
它压全亮视频时的 1.87:1 是**改前改后、浅色深色都一样**的既有问题，与主题翻面无关，见 §6。

---

## 2. token 全量对照

「深色覆盖」列写 ✅ 表示深色块里有对应定义；写「常量」表示按设计不翻面。

| Token | 浅色 | 深色 | 用途 | 深色覆盖 |
| --- | --- | --- | --- | --- |
| `--color-paper` | `#f5efe3` | `#15130f` | 页面画布 | ✅ |
| `--color-surface` | `#fffcf6` | `#1e1b16` | 卡片、弹层、输入框、玻璃实色回退 | ✅ **本次补** |
| `--color-surface-soft` | `#faf4e8` | `#26221b` | 次级卡片、表头、空态底 | ✅ |
| `--color-sunken` | `#eae1d0` | `#2e2921` | 进度槽、骨架、表头 | ✅ |
| `--color-ink` | `#201e1a` | `#f2ebdd` | 主文字 | ✅ |
| `--color-ink-soft` | `#3d382f` | `#d3c9b7` | 次级正文 | ✅ |
| `--color-muted` | `#6b6357` | `#a79e8d` | 元信息（12–13px） | ✅ |
| `--color-faint` | `#70685a` | `#948a78` | 占位、弱提示 | ✅ |
| `--color-line` | `#dcd1bd` | `#3a342a` | 分隔线、默认边框 | ✅ |
| `--color-line-strong` | `#c7b79c` | `#514838` | 悬停边框、强调分隔 | ✅ |
| `--color-accent` | `#2c6b5c` | `#7fbfae` | 主操作、链接、选中、进度 | ✅ |
| `--color-accent-strong` | `#1f5145` | `#9ad2c2` | 悬停、深一档文字 | ✅ |
| `--color-accent-soft` | `#e2eee8` | `#203831` | 选中底、浅标签 | ✅ |
| `--color-pink` | `#b24a64` | `#e08ca4` | 点赞、未读、强调填充 | ✅ |
| `--color-pink-strong` | `#a8455f` | `#f0a7b9` | 胭脂色文字/图标 | ✅ |
| `--color-pink-soft` | `#f8e6ea` | `#3a2029` | 点赞底、未读行底 | ✅ |
| `--color-gold` | `#a9853f` | `#d3b26e` | 装饰线、边框、徽标 | ✅ |
| `--color-gold-strong` | `#7e5e26` | `#e5c98f` | 极少数金色文字 | ✅ |
| `--color-warn` | `#9a6226` | `#d9a05c` | 转码中、磁盘提醒 | ✅ |
| `--color-warn-soft` | `#f5ead8` | `#33261b` | 警示 pill 底 | ✅（§6.2 表里漏列，值已存在） |
| `--color-danger` | `#a63f2e` | `#d98070` | 失败、删除、下架 | ✅ |
| `--color-danger-soft` | `#f7e8e4` | `#35211f` | 错误条底 | ✅（§6.2 表里漏列，值已存在） |
| `--color-on-danger` | `#fffcf6` | `#1f0e0a` | 危险按钮文字 | ✅ |
| `--color-focus` | `#2c6b5c` | `#7fbfae` | 焦点环 | ✅ |
| `--on-gradient` | `#fffcf6` | `#fffcf6` | 渐变、深压底上的唯一文字色 | 常量（不覆盖） |
| `--grad-primary` / `--grad-soft` / `--grad-line` / `--grad-banner` | 见 §6.14 | 同左 | 品牌、进度、横幅、空态 | 常量（不覆盖） |
| `--glass-bg` / `-strong` / `-border` / `-inner` | 宣纸半透明 | 暖墨半透明 | 白名单浮层 | ✅ |
| `--shadow-sm/md/lg` | 暖棕低透明 | 同左 | 卡片、弹层阴影 | ❌ 不可覆盖，见 §6 |

关于 `text-*` / `border-*`：本库没有独立的 `--color-text-*` / `--color-border-*` 家族，
文字色统一走 `ink / ink-soft / muted / faint`，边框统一走 `line / line-strong`，
上面已逐个核对，除 `surface` 外没有第二处缺口。

---

## 3. 对比度实测

方法：按 WCAG 2.1 相对亮度公式计算（sRGB → 线性化 → 0.2126R+0.7152G+0.0722B），
取值为 token 实色；半透明项（如 `.player-float` 的 `rgb(24 19 12 / .55)`）按 alpha 合成到最坏底色后再算。
判定阈值：普通文字 4.5:1，大字（≥18.66px 粗体 / ≥24px）与非文字图形 3:1。

### 3.1 深色主题

| 前景 / 背景 | 比值 | 用途 | 结论 |
| --- | --- | --- | --- |
| ink / paper | 15.64:1 | 页面正文 | 通过 |
| ink / surface | 14.47:1 | 卡片正文 | 通过 |
| ink / surface-soft | 13.34:1 | 次卡正文 | 通过 |
| ink / sunken | 12.16:1 | 表头、进度槽文字 | 通过 |
| ink-soft / surface | 10.47:1 | 14px 正文 | 通过 |
| ink-soft / paper | 11.32:1 | 14px 正文 | 通过 |
| muted / surface | 6.47:1 | 12–13px 元信息 | 通过 |
| muted / paper | 7.00:1 | 12–13px 元信息 | 通过 |
| muted / surface-soft | 5.97:1 | 12–13px 元信息 | 通过 |
| faint / surface | 5.04:1 | 占位符 | 通过 |
| faint / paper | 5.45:1 | 占位符 | 通过 |
| accent / paper | 8.80:1 | 正文链接 | 通过 |
| accent / surface | 8.15:1 | 卡片内链接 | 通过 |
| accent-strong / accent-soft | 7.40:1 | `::selection`、选中 chip | 通过 |
| surface / accent | 8.15:1 | `.btn-primary` 静止态（实心青绿） | 通过 |
| on-gradient / 渐变青绿端 `#2c6b5c` | 6.09:1 | 渐变文字 | 通过 |
| on-gradient / 渐变中段 `#625e5f` | 6.24:1 | 渐变文字 | 通过 |
| on-gradient / 渐变胭脂端 `#b24a64` | 5.06:1 | 渐变文字（最坏点） | 通过 |
| on-gradient / 深压底 `#18130c` | 18.03:1 | `.player-float` | 通过 |
| on-gradient / 控制条底部压底 `rgb(10 9 6 / .9)` | 19.55:1 | 控制条时间、图标、面板标题（第二轮） | 通过（改前 1.17:1） |
| on-gradient/85 · /80 · /70 · /60 · /55 压控制条 | 13.99 / 12.39 / 9.54 / 7.16 / 6.14:1 | 次级文字、分组标签、弹幕关态 | 通过（改前 1.13:1） |
| on-gradient / `.player-float` 压底（`rgb(24 19 12 / .55)` 压全黑视频） | 19.24:1 | 续播提示、菜单、快捷键面板 | 通过（改前 1.15:1） |
| on-gradient/85 · /80 · /70 · /60 压 `.player-float` | 13.83 / 12.26 / 9.48 / 7.15:1 | 同上各档 | 通过 |
| on-gradient / 进度悬停时间气泡 `rgb(24 19 12 / .86)` | 18.45:1 | 进度条悬停时间 | 通过（改前不可读） |
| on-gradient/85 / `bg-black/30` 缓冲遮罩 | 14.50:1（黑底视频） | 缓冲中 | 通过 |
| on-gradient/85 / 同上，压全亮视频 | **1.87:1** | 缓冲中（极端画面） | 既有问题，见 §6 |
| on-gradient / 控制条（旋钮填充，非文字） | 19.55:1 | 进度旋钮 | 通过（改前旋钮近黑） |
| paper / ink | 15.64:1 | `InstallPrompt` 安装按钮（第二轮） | 通过（改前 `text-white` 1.19:1） |
| paper / ink-soft | 11.32:1 | 同上 hover 态 | 通过 |
| on-danger / danger | 6.46:1 | 危险按钮 | 通过 |
| danger / paper | 6.42:1 | 错误正文 | 通过 |
| danger / danger-soft | 5.24:1 | 错误条 | 通过 |
| warn / warn-soft | 6.37:1 | 转码中 pill | 通过 |
| warn / paper | 8.07:1 | 警告正文 | 通过 |
| pink / surface | 6.91:1 | 点赞数字 | 通过 |
| pink-strong / pink-soft | 7.71:1 | 激活态 | 通过 |
| gold / surface | 8.47:1 | 描金文字（应少用） | 通过 |
| gold-strong / surface | 10.69:1 | 金色文字 | 通过 |
| focus / paper | 8.80:1 | 2px 焦点环（非文字） | 通过 |
| line / surface | 1.39:1 | 分隔线、输入框边（非文字） | **低于 3:1**，见 §5 |
| line-strong / surface | 1.91:1 | 输入框 hover 边（非文字） | **低于 3:1**，见 §5 |

### 3.2 浅色主题

| 前景 / 背景 | 比值 | 用途 | 结论 |
| --- | --- | --- | --- |
| ink / paper | 14.53:1 | 页面正文 | 通过 |
| ink / surface | 16.25:1 | 卡片正文 | 通过 |
| ink / surface-soft | 15.19:1 | 次卡正文 | 通过 |
| ink / sunken | 12.82:1 | 表头、进度槽 | 通过 |
| ink-soft / surface | 11.36:1 | 14px 正文 | 通过 |
| ink-soft / paper | 10.16:1 | 14px 正文 | 通过 |
| muted / surface | 5.78:1 | 元信息 | 通过 |
| muted / paper | 5.17:1 | 元信息 | 通过 |
| muted / surface-soft | 5.40:1 | 元信息 | 通过 |
| faint / surface | 5.37:1 | 占位符 | 通过 |
| faint / paper | 4.80:1 | 占位符 | 通过（贴阈值） |
| accent / paper | 5.45:1 | 正文链接 | 通过 |
| accent / surface | 6.09:1 | 卡片内链接 | 通过 |
| accent / surface-soft | 5.70:1 | 选中态文字 | 通过 |
| accent-strong / accent-soft | 7.59:1 | `::selection` | 通过 |
| surface / accent | 6.09:1 | `.btn-primary` | 通过 |
| on-gradient / 渐变三端 | 6.09 / 6.24 / 5.06 | 渐变文字 | 通过 |
| on-gradient / 控制条 · `.player-float` 各档 | 与上表深色**完全一致**（19.55 / 13.99 / 9.54 / 6.14 / 19.24 …） | 播放器深压底前景 | 通过，且与改动前逐项同值（浅色 `surface` 本就是 `#fffcf6`） |
| paper / ink | 14.53:1 | `InstallPrompt` 安装按钮（第二轮，改前 `text-white` 16.64:1，视觉略暖） | 通过 |
| paper / ink-soft | 10.16:1 | 同上 hover 态 | 通过 |
| on-danger / danger | 6.08:1 | 危险按钮 | 通过 |
| danger / paper | 5.44:1 | 错误正文 | 通过 |
| danger / danger-soft | 5.22:1 | 错误条 | 通过 |
| pink / surface | 5.06:1 | 点赞数字 | 通过 |
| pink / paper | 4.52:1 | 胭脂文字 | 通过（贴阈值） |
| pink-strong / pink-soft | 4.75:1 | 激活态 | 通过 |
| warn / warn-soft | **4.25:1** | 转码中 pill | **低于 4.5:1** |
| warn / paper | **4.42:1** | 警告正文 | **低于 4.5:1** |
| warn / sunken | **3.90:1** | 警示 pill 压在深底 | **低于 4.5:1** |
| gold / surface | **3.35:1** | 描金文字 | **低于 4.5:1** |
| gold / paper | **3.00:1** | 描金文字 | **低于 3:1** |
| gold-strong / surface | 5.83:1 | 金色文字 | 通过 |
| focus / paper | 5.45:1 | 焦点环（非文字） | 通过 |
| line / surface | 1.48:1 | 分隔线、输入框边（非文字） | **低于 3:1** |
| line-strong / surface | 1.92:1 | 输入框 hover 边（非文字） | **低于 3:1** |

---

## 4. 低于阈值的项与替换建议（只报告，未改）

品牌色一个都没换。下面是「如果允许动颜色」的候选值，待裁决后再执行。

| 项 | 现状 | 缺口 | 不换色也能做的处理 | 需要换色时的候选 |
| --- | --- | --- | --- | --- |
| 浅色 `warn` 文字（4.25 / 4.42 / 3.90） | `#9a6226` | 普通文字差 0.08–0.6 | 警示 pill 里改用 `ink-soft`；`warn` 只留图标/描边 | `#8a5620`（对 `#f5ead8` ≈ 4.9:1），会把赭石压暗一档 |
| 浅色 `gold` 当文字（3.35 / 3.00） | `#a9853f` | 远低于 4.5 | 按 §6.1「描金只做线」，金色文字一律改用 `gold-strong` | `#8a6a2c`（≈ 4.6:1），但会让装饰线也变闷 |
| `line` / `line-strong` 边框（1.39–1.92） | 两套都低于 3 | 非文字 1.4.11：输入框边应 ≥3:1 | 输入框靠 `focus` 环补对比；卡片边仍作纯装饰 | 新增 `--color-line-input: #b9a888`（浅）/ `#6a5d48`（深）只给表单控件用 |
| 深色「卡片 vs 画布」（1.08） | `surface` `#1e1b16` / `paper` `#15130f` | 卡片在深色下几乎与画布同色 | 依赖 `border-line` 勾边；不能靠阴影（见 §6） | 深色 `surface` 提到 `#221d17`（≈1.2:1），与 §6.2 表值不一致，需改规范 |
| 深色胭脂实心 + 白字（2.42） | `#e08ca4` + `#fffcf6` | 若出现胭脂实心胶囊配白字则不达标 | 深色下胭脂实心一律配 `ink` 深字（`#1f0e0a` 对 `#e08ca4` = 7.51:1） | 现有代码没有 `bg-pink` 实心 + 白字的组合，暂不处理 |

---

## 5. 渐变与深压底规则（已核对）

规则：青绿↔胭脂渐变（`--grad-primary` / `--grad-line` / `--grad-fill` 同源）、
以及任何深色压底上，文字只允许用常量 `var(--on-gradient)`，禁止用会翻面的 `surface` / `ink`。

| 位置 | 文字色 | 结论 |
| --- | --- | --- |
| `.g-text`（`.g-brand` 的配套） | `--on-gradient` | 正确 |
| `.btn-primary:hover / :active`（铺渐变） | `--on-gradient` | 正确 |
| `.cat-chip`（渐变分区色块） | `--on-gradient` + 压底阴影 | 正确 |
| `.g-scrim` 内容 | 组件用 `text-[color:var(--on-gradient)]` | 正确 |
| `Logo.tsx` 印章填充 | `fill="var(--on-gradient)"` | 正确 |
| 封面时长/清晰度角标（`VideoCard` / `VideoRow` / `rss`） | `--on-gradient` 压在 `bg-black/60` 上 | 正确 |
| `.player-float`（深压底） | 本次由 `surface` 改为 `--on-gradient` | 已修 |
| `.player-controls` / `.player-button`（深压底控制条） | 本次由 `surface` 改为 `--on-gradient` | 已修 |
| `.player-volume` 旋钮 / `.player-spinner` 亮弧 | 本次由 `surface` 改为 `--on-gradient` | 已修 |
| `Player.tsx` 组件内压在深压底上的所有前景（控制条文字、缓冲遮罩、续播提示、菜单分组标签、快捷键面板、按钮描边、分隔线、进度旋钮） | 第二轮统一改为 `text-[color:var(--on-gradient)]` / `border-[color:var(--on-gradient)]` / `bg-[color:var(--on-gradient)]` 及对应透明度 | 已修，数值见 §1.1 / §3 |
| `.btn-primary` 静止态 | `surface` 压 `accent` 实色（非渐变） | 可用：浅 6.09:1 / 深 8.15:1；语义上更适合 `on-gradient`，见待裁决 |
| `TagFilter` 选中 chip | `text-paper` 压 `bg-accent` | 可用：浅 6.09:1 / 深 8.15:1（`paper` 与 `surface` 同向翻面） |

---

## 6. 已知的代码侧风险（第一轮记录；前两项已被第二轮收掉）

以下都是「把 `surface` 当恒定浅色用」的写法，`surface` 修好之后它们在深色下会失配。
前两项已在第二轮修掉（保留原记录便于对照），其余仍只记录、不改文件。

| 文件 | 写法 | 深色表现 | 状态 |
| --- | --- | --- | --- |
| [Player.tsx](../src/components/Player.tsx) 自绘播放器（第二轮已修） | 控制条 / 快捷键面板 / 缓冲遮罩里的 `text-surface`、`text-surface/85`、`text-surface/70`、`text-surface/55`，另含 `border-surface/*` 分隔线、`border-surface/40` 次按钮描边、`bg-surface` 进度旋钮 | 改前墨字压墨底 1.15–1.17:1（85% 档 1.13:1），旋钮与分隔线同时消失 | **已修**：全部换成 `--on-gradient` 常量及对应透明度，现 19.55 / 13.99 / 9.54 / 6.14:1（控制条）、19.24 / 13.83 / 9.48 / 7.15:1（浮层），旋钮 19.55:1、描边 3.72:1；`bg-ink + text-surface` 的占位块与 `bg-surface + text-ink` 的按钮保持原样，因为它们同向翻面、本来就没问题 |
| [InstallPrompt.tsx](../src/components/pwa/InstallPrompt.tsx) 安装按钮（第二轮已修） | `bg-ink text-white` | 改前深色下 `ink` 变浅（`#f2ebdd`），白字 1.19:1 | **已修**：改 `text-paper`（与 `ink` 同向翻面），浅 14.53:1 / 深 15.64:1，hover 10.16 / 11.32:1 |
| 全站表单 | `border-line` 作输入框边 | 两套主题都 <3:1，键盘用户只能靠 `focus` 环定位 | 未修，见 §4 的 `--color-line-input` 方案 |
| `--shadow-*` | Tailwind v4 把 `shadow-sm/md/lg` 编译成字面量（`0 8px 22px #4a3a201a`），不引用变量 | 深色阴影≈不可见；在深色块里覆盖 `--shadow-*` **不会生效** | 未修，要加收阴影需在组件上写 `shadow-black/30` 之类 |
| `Player.tsx` 缓冲遮罩 `bg-black/30` | 30% 黑压底 + 85% 浅字 | 压全亮画面时只有 1.87:1 | 未修：两套主题、改前改后同值，与主题翻面无关；若要修应加厚遮罩或给文字加投影，属观感改动 |

附注：`bg-surface/60`、`text-surface/85`、`border-surface/40` 这类带透明度的工具类，编译结果是
`color-mix(in srgb, #fffcf6 60%, transparent)`，并在 `@supports (color: color-mix(in lab, red, red))`
下改用 `var(--color-surface)`；现代浏览器走后者，所以**它们会跟着主题翻面**，不存在「冻结成浅色」。
第二轮把 Player 里这些「会翻面却压在深压底上」的透明度写法全部换成了同样带 alpha 的
`--on-gradient`（编译为 `color-mix(in oklab, var(--on-gradient) 85%, transparent)`），
常量 + alpha 的组合不会再随主题变色。

### 6.1 构建验证

- 第一轮：`npx next build` 通过（exit 0），样式编译未被破坏。
- 编译产物核对：`html[data-theme=dark]` 已包含 `--color-surface:#1e1b16`；
  `.bg-surface{background-color:var(--color-surface)}`；`.player-float{…;color:var(--on-gradient)}`。
- 第二轮：`npx tsc --noEmit` 通过。构建在隔离副本里跑（symlink 的 `node_modules` 落在工作区之外，
  Turbopack 拒绝解析，改用 `npx next build --webpack`），CSS 编译通过并已核对产物包含
  `.text-\[color\:var\(--on-gradient\)\]\/85{color:color-mix(in oklab,var(--on-gradient) 85%,transparent)}`、
  `.border-\[color\:var\(--on-gradient\)\]\/15{…}`、`.bg-\[color\:var\(--on-gradient\)\]{background-color:var(--on-gradient)}`、
  `.text-paper{color:var(--color-paper)}`。构建的 type-check 阶段停在 `.next/types/app/api/videos/*`
  等路由处理器参数类型上（`params: Promise<{id}> | undefined` 不满足 Next 16 的 `ParamCheck`），
  属其它线程正在改的 API 路由，与本次两个组件的类名改动无关。
- 若同时有别的线程在跑 `next build`，会报 `Another next build process is already running`，
  与本次改动无关，等对方结束再跑即可。


---

## 7. 纯 CSS 深色自检片段

不需要 JS、不需要新页面：把下面这段贴进任意 `data-theme="dark"` 的页面（或临时塞进
`globals.css` 末尾预览），即可肉眼核对「纸面 / 次纸面 / 凹陷 / 三档文字 / 三档线 / 主次强调 /
状态色 / 渐变字」是否都跟着翻面。所有色块只读 token，不写十六进制。

```css
.theme-audit {
  display: grid;
  gap: 4px;
  grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
  font: 12px/1.5 var(--font-sans);
  color: var(--color-ink);
}
.theme-audit > span {
  padding: 8px 10px;
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
}
.theme-audit .t-paper { background: var(--color-paper); }
.theme-audit .t-surface { background: var(--color-surface); }
.theme-audit .t-soft { background: var(--color-surface-soft); }
.theme-audit .t-sunken { background: var(--color-sunken); color: var(--color-ink-soft); }
.theme-audit .t-muted { color: var(--color-muted); }
.theme-audit .t-faint { color: var(--color-faint); }
.theme-audit .t-accent { color: var(--color-accent); }
.theme-audit .t-soft-accent { background: var(--color-accent-soft); color: var(--color-accent-strong); }
.theme-audit .t-danger { color: var(--color-danger); }
.theme-audit .t-danger-soft { background: var(--color-danger-soft); color: var(--color-danger); }
.theme-audit .t-warn-soft { background: var(--color-warn-soft); color: var(--color-warn); }
.theme-audit .t-pink-soft { background: var(--color-pink-soft); color: var(--color-pink-strong); }
.theme-audit .t-line { border-color: var(--color-line-strong); }
.theme-audit .t-grad { background: var(--grad-primary); color: var(--on-gradient); }
.theme-audit .t-glass { background: var(--glass-bg); color: var(--color-ink); }
```

判定：`t-surface` 与 `t-paper` 必须一眼能分（虽然比值只有 1.08，靠 `border-line` 勾边），
`t-sunken` 要比 `t-surface` 更暗，`t-muted` / `t-faint` 不能发灰到看不清，
`t-grad` 上的字必须是浅色（`--on-gradient`），不能变墨色。

---

## 8. 待裁决

1. **品牌色是否允许为对比度微调**：浅色 `warn #9a6226`（4.25 / 4.42 / 3.90）与
   `gold #a9853f`（3.35 / 3.00）低于阈值。建议先走「不改品牌色」的方案（警示 pill 用
   `ink-soft` + `warn` 图标、金色只做线并统一 `gold-strong` 作文字）；若要求全站文字都过 4.5:1，
   需批准把 `warn` 压到 `#8a5620`、`gold` 压到 `#8a6a2c`，会轻微改变赭石/描金的观感。
2. **深色下是否要给图片加遮罩**：封面在暖墨底上偏亮、且 `surface / paper` 只有 1.08:1，
   卡片边界主要靠 `border-line`。可选做法是给 `MediaImage` 加深色遮罩或降透明度，
   但那是组件改动，且会影响 `muted` 文字与角标的对比，需先定策略。
3. **是否给表单控件单开一套边框 token**（`--color-line-input`）：两套主题的 `line` 都低于
   非文字 3:1，但把线整体加深会破坏「暖纸 + 细线」的质感，建议只给输入框/复选框加一档。
4. **`.btn-primary` 静止态文字是否改用 `--on-gradient`**：现在借 `surface`，值上是对的
   （浅 6.09 / 深 8.15），但语义上是「深底恒定浅字」，与 `on-gradient` 同义；
   若统一，需确认 hover 铺渐变时不出现色跳。
5. **`--shadow-*` 在深色下失效**（Tailwind 内联字面量）：是否接受「深色不加收阴影、只靠描边」，
   还是允许在组件里补 `shadow-black/*`。

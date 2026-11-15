# Cindow 问答索引

用途：换一条新会话接手时，只读本文件即可知道每一轮问了什么、有没有拿到答复、答复导出在哪、以及该轮定下了什么。
数据来源：`docs/notes-gemini-answer-*.md` 全部导出文件，以及逐轮判定记录。

## 逐轮索引

| 轮次 | 主题 | 是否有效答复 | 导出文件名 | 该轮最关键的一条裁决 |
|---|---|---|---|---|
| 1 | 架构疑虑评估 | 有效 | notes-gemini-answer-one.md | 同步 ffmpeg 是真实问题，上线前必须改成后台 worker；磁盘到 80% 才加盘。 |
| 2 | 备份与迁移 | 有效 | notes-gemini-answer-two.md | 媒体备份选 Restic 而非 rclone；跨境只开 TCP BBR；枚举用 String 不用原生 enum。 |
| 3 | 约束检查 | 有效 | notes-gemini-answer-three.md | CHECK 约束可以随 Prisma 迁移一起加。 |
| 4 | 备份顺序 | 有效 | notes-gemini-answer-four.md | 先 pg_dump 再传媒体，避免备份状态漂移。 |
| 5 | SSH 防护 | 有效 | notes-gemini-answer-five.md | 面对暴力破解先关密码登录并上 fail2ban。 |
| 6 | 计数原子性 | 有效 | notes-gemini-answer-six.md | 停止应用层读改写自增，改为数据库原子更新。 |
| 7 | 媒体鉴权 | 有效 | notes-gemini-answer-seven.md | 媒体一律走 HMAC 签名 URL。 |
| 8 | 备份凭据 | 有效 | notes-gemini-answer-eight.md | 全权限 B2 key 与 Restic 口令只存密码库。 |
| 9 | 合并顺序 | 有效 | notes-gemini-answer-nine.md | 先审 schema 变更再合分支。 |
| 10 | 部署镜像 | 有效 | notes-gemini-answer-ten.md | 预构建镜像推到 GHCR 再部署。 |
| 11 | 迁移排查 | 有效 | notes-gemini-answer-eleven.md | 搜行首 `-` 可找出被拍平的枚举与列表。 |
| 12 | 带宽测算 | 有效 | notes-gemini-answer-twelve.md | 400 GB 在 100 Mbps 下约需 4000 秒。 |
| 13 | 上传预检 | 有效 | notes-gemini-answer-thirteen.md | 客户端先读 size 与 type 做前置拒绝。 |
| 14 | 媒体探测 | 有效 | notes-gemini-answer-fourteen.md | 用 HEAD 请求判定签名链接是否仍有效。 |
| 15 | 部署核对 | 有效 | notes-gemini-answer-fifteen.md | 部署前先确认本机没有残留进程占用端口。 |
| 16 | 签名生成 | 有效 | notes-gemini-answer-sixteen.md | 新媒体验签只用 `MEDIA_SIGNING_SECRET`。 |
| 17 | 双因子 | 有效 | notes-gemini-answer-seventeen.md | TOTP 用 `totp_secret` 与 `totp_enabled` 两列承载。 |
| 18 | 路由与管理 | 有效 | notes-gemini-answer-eighteen.md | 删掉 `/category/[id]` 并入搜索；建号与改密只走 CLI 脚本。 |
| 19 | 性能预算 | 有效（两版，取修订版） | notes-gemini-answer-nineteen.md；notes-gemini-answer-nineteen-b.md | Feed JS ≤120 KB、Watch JS ≤160 KB；超预算先牺牲 LCP。 |
| 20 | 限流与 403 | 有效 | notes-gemini-answer-twenty.md | Caddy 对 `/api/auth/*` 限 5 rps，403 用 `X-Cindow-Auth` 区分过期与无效。 |
| 21 | 备份主密钥 | 有效 | notes-gemini-answer-twentyone.md | B2 主密钥只存密码库，临时 key 限时并在脚本结束时吊销。 |
| 22 | 授权与找回 | 有效 | notes-gemini-answer-twentytwo.md | 用户表加 `role` 字符串列；三条找回路径全部走主机 CLI。 |
| 23 | 链接伪协议 | 有效 | notes-gemini-answer-twentythree.md | 渲染动态链接时禁掉 `javascript:` 一类伪协议。 |
| 24 | 暂存清理 | 有效 | notes-gemini-answer-twentyfour.md | 磁盘 85%–89% 时只清 2 小时前的暂存目录，正常时保留 24 小时。 |
| 25 | 备份口令 | 有效 | notes-gemini-answer-twentyfive.md | Restic 仓库口令存个人加密密码库。 |
| 26 | 分段缓存 | 有效 | notes-gemini-answer-twentysix.md | 206 响应必须带 Cache-Control。 |
| 27 | 优雅停止 | 有效 | notes-gemini-answer-twentyseven.md | compose 设 `stop_grace_period: 30s` 并在应用里 trap 信号。 |
| 28 | 密钥登记 | 有效 | notes-gemini-answer-twentyeight.md | 维护一份版本化的密钥登记表，放在加密密码库。 |
| 29 | 转码队列 | 有效 | notes-gemini-answer-twentynine.md | FIFO 队列、并发上限为 1。 |
| 30 | 热榜排序 | 有效 | notes-gemini-answer-thirty.md | 用重力时间衰减分数，直接在 PostgreSQL 内计算排序。 |
| 31 | 存储阈值 | 有效 | notes-gemini-answer-thirtyone.md | 媒体留本地块存储，直到库容超过 150 GB 再考虑迁移。 |
| 32 | 进度同步 | 有效 | notes-gemini-answer-thirtytwo.md | pause、seek、unload 时把进度写入 `watch_history`。 |
| 33 | 分支合并 | 缺 | — | 无答复。 |
| 34 | 分支合并 | 缺 | — | 无答复。 |
| 35 | 单一模型 | 有效 | notes-gemini-answer-thirtyfive.md | 只保留一份 `prisma/schema.prisma`，provider 固定 PostgreSQL。 |
| 36 | 数据库参数 | 有效 | notes-gemini-answer-thirtysix.md | `shared_buffers=128MB`、`work_mem=4MB`。 |
| 37 | HSTS 头 | 有效（标题与 38 互换） | notes-gemini-answer-thirtyseven.md | HSTS 设六个月：`max-age=15552000`。 |
| 38 | 状态机 | 有效（标题与 37 互换） | notes-gemini-answer-thirtyeight.md | `status` 只表示转码生命周期，不承载可见性。 |
| 39 | 部署三阶段 | 有效 | notes-gemini-answer-thirtynine.md | 本地验证、代码推送、服务器构建三段式部署。 |
| 40 | 搜索实现 | 有效（标题误写为 Answer41） | notes-gemini-answer-forty.md | 搜索用 ILIKE 子串匹配，配 `pg_trgm` GIN 索引。 |
| 41 | 上传预校验 | 有效 | notes-gemini-answer-fortyone.md | 上传路由进库前走三层前置校验。 |
| 42 | 全局错误 | 有效 | notes-gemini-answer-fortytwo.md | 根布局挂全局错误与未处理 rejection 监听。 |
| 43 | 渐进播放 | 有效 | notes-gemini-answer-fortythree.md | 用渐进 MP4，双档 720p 与 480p。 |
| 44 | 改密失效 | 有效 | notes-gemini-answer-fortyfour.md | 改密后立即失效除当前外的所有会话。 |
| 45 | 部署回滚 | 缺 | — | 无答复。 |
| 46 | 缓存状态 | 有效 | notes-gemini-answer-fortysix.md | 区分冷启动与热启动，`moov` 原子与字节区间决定首播。 |
| 47 | 文件名 | 有效 | notes-gemini-answer-fortyseven.md | 用户文件名一律不进文件系统，上传即分配内部 id。 |
| 48 | 反范式计数 | 有效 | notes-gemini-answer-fortyeight.md | view、like、comment 计数存为整数列，不每次聚合。 |
| 49 | 测试边界 | 有效 | notes-gemini-answer-fortynine.md | 自动化测试只覆盖加密边界、鉴权与授权。 |
| 50 | 改动限额 | 有效 | notes-gemini-answer-fifty.md | 模型生成的 PR 限 3–5 个文件、一个概念。 |
| 51 | 代理与告警 | 有效 | notes-gemini-answer-fiftyone.md | 不用免费代理层，告警自己搭。 |
| 52 | 举报入口 | 有效 | notes-gemini-answer-fiftytwo.md | 举报入口放卡片与观看页的三点菜单。 |
| 53 | 移动兼容 | 有效 | notes-gemini-answer-fiftythree.md | 支持 iOS Safari 15+，最低 320px 视口。 |
| 54 | 迁移七步 | 有效 | notes-gemini-answer-fiftyfour.md | 迁移按七步顺序执行，先定不可回退点。 |
| 55 | 首页与冷启动 | 缺（后重发为第 64 轮） | — | 无答复。 |
| 56 | 日志五字段 | 有效 | notes-gemini-answer-fiftysix.md | 每请求只记五个结构化字段，不落 IP。 |
| 57 | 视觉系统 | 有效 | notes-gemini-answer-fiftyseven.md | 系统字体栈 0 KB，4px 间距基准。 |
| 58 | 可编辑字段 | 有效 | notes-gemini-answer-fiftyeight.md | 允许改标题、描述、poster 与可见性，配 `media_version`。 |
| 59 | 通知 | 缺（后重发为第 65 轮） | — | 无答复。 |
| 60 | 升级节奏 | 有效 | notes-gemini-answer-sixty.md | 每半年升一次，最多落后 N−1/N−2。 |
| 61 | 三档视口 | 有效 | notes-gemini-answer-sixtyone.md | 只优化 320、390、768 三档宽度。 |
| 62 | 弹幕限流 | 有效 | notes-gemini-answer-sixtytwo.md | 客户端 5 条/秒上限，贪心轨道分配。 |
| 63 | 灾难恢复 | 有效 | notes-gemini-answer-sixtythree.md | Restic 口令丢失即视为仓库不可恢复。 |
| 64 | 首页布局 | 有效 | notes-gemini-answer-sixtyfour.md | 三列网格、无轮播、无热榜，纯时间序。 |
| 65 | 通知 | 有效 | notes-gemini-answer-sixtyfive.md | 只有回复、发布、转码失败三类事件产生通知。 |
| 66 | 标签合集 | 有效 | notes-gemini-answer-sixtysix.md | `Tag` + `VideoTag` 双表，首日不做合集。 |
| 67 | 上传走查 | 有效 | notes-gemini-answer-sixtyseven.md | 上传分五段失败区，poster 必须先于转码产出。 |
| 68 | 上传者数字 | 有效 | notes-gemini-answer-sixtyeight.md | 只显示播放、点赞、评论三个数，播放数写时原子递增。 |
| 69 | 界面文案 | 有效（标题误写为 Answer70） | notes-gemini-answer-sixtynine.md | sentence case，全部文案集中在 `src/lib/copy.ts`。 |
| 70 | 日常运维 | 缺 | — | 无答复。 |
| 71 | 十年可读 | 缺 | — | 无答复。 |
| 72 | 首次使用 | 有效 | notes-gemini-answer-seventytwo.md | 关闭公开注册，CLI 建号并发 48 小时邀请链接。 |
| 73 | 评论 | 有效 | notes-gemini-answer-seventythree.md | 两级嵌套、15 分钟编辑窗、有回复即转墓碑。 |
| 74 | 异常用法 | 有效 | notes-gemini-answer-seventyfour.md | 关闭注册、30 秒签名、重复文件用硬链接去重。 |
| 75 | 链接外传 | 有效 | notes-gemini-answer-seventyfive.md | 只发 `/watch/[id]`，配 OG 卡与 noindex。 |
| 76 | 状态自洽 | 有效 | notes-gemini-answer-seventysix.md | 三对事实每晚比对，无行文件先进隔离区 7 天。 |
| 77 | 性能诊断 | 有效 | notes-gemini-answer-seventyseven.md | 先量 TTFB，EXPLAIN 只看扫描类型与 Buffers 两处。 |
| 78 | 代码边界 | 有效 | notes-gemini-answer-seventyeight.md | 四级单向 DAG：app → components → lib → types。 |
| 79 | 表单校验 | 有效 | notes-gemini-answer-seventynine.md | 前后端共用同一份 Zod schema，422 回填字段。 |
| 80 | 可用性 | 有效（标题仅 `Answer`） | notes-gemini-answer-eighty.md | 承诺 99.0%/月，降级顺序为停上传、停登录、最后停播放。 |
| 81 | 决策维护 | 有效 | notes-gemini-answer-eightyone.md | ADR 只追加不删除，推翻必须记录被替代的编号。 |
| 82 | 测试取舍 | 缺（待答） | — | 未答复，无裁决。 |
| 83 | 威胁模型 | 缺（待答） | — | 未答复，无裁决。 |
| 84 | 并发写 | 缺（待答） | — | 未答复，无裁决。 |
| 85 | 构建可证 | 缺（待答） | — | 未答复，无裁决。 |
| 86 | 陈年视频 | 缺（待答） | — | 未答复，无裁决。 |
| 87 | 合并门禁 | 缺（待答） | — | 未答复，无裁决。 |
| 88 | 上传管线 | 缺（待答） | — | 未答复，无裁决。 |
| 89 | 评论系统 | 缺（待答） | — | 未答复，无裁决。 |
| 90 | 转码加固 | 缺（待答） | — | 未答复，无裁决。 |
| 91 | 恢复演练 | 缺（待答） | — | 未答复，无裁决。 |

## 编号核对（2026-11-15）

- **断号与重复**：逐轮编号 1–91 连续，每个编号恰好出现一次，**没有断号，也没有重复编号**。
- **无答复的轮次（17 个）**：33、34、45、55、59、70、71、82–91。表内一律标「缺」，不补写不存在的问答；其中 55（首页与冷启动）由第 64 轮作答、59（通知）由第 65 轮作答。原表把这两轮的「主题」写反，已按导出文件文首说明改正。
- **导出文件（75 个）**：对应 74 个有答复的轮次，多出的一份是第 19 轮的修订版 `notes-gemini-answer-nineteen-b.md`。
- **文件级重复**：`notes-gemini-answers.md` 与 `notes-gemini-answer-one.md` 大小与 MD5 完全一致，是第 1 轮的重复导出，不另计一轮，也不单独建行。
- **标题编号错位（不影响轮次归属）**：第 37/38 轮标题互换，第 40 轮标题误写为 Answer41，第 69 轮标题误写为 Answer70，第 80 轮标题只有 `Answer`；均按正文归属，详见下方备注 2–5。
- **后续新增**：若还有新轮次，从 92 起顺延，并同步更新本节数量。

## 备注

1. 第 19 轮有两份导出：`notes-gemini-answer-nineteen.md`（00:09:24，标题 `Answer`）与 `notes-gemini-answer-nineteen-b.md`（00:10:26，标题 `Answer 19`）。后者是修订版，性能预算口径相同，测量方法改为 curl 时间戳。
2. 第 37 轮与第 38 轮的笔记标题互换：`Answer38` 里装的是第 37 轮正文（HSTS），`Answer37` 里装的是第 38 轮正文（转码状态机）。本表按正文归属。
3. 第 40 轮的导出文件标题写成 `Answer41（实为第 40 轮答复）`，第 41 轮另有自己的 `Answer41`；两条正文不同，按正文归属为 40 与 41。
4. 第 69 轮的答复笔记标题写作 `Answer70`，正文是界面语言与文案，属于第 69 轮；因此第 70 轮（日常运维）实际无答复。
5. 第 80 轮的答复笔记标题只有 `Answer`，没有编号，正文是可用性承诺，按正文归属为第 80 轮。

## 仍在等答

第 33、34、45、55、59、70、71 轮，以及第 82 至 91 轮。

## 已被后续推翻的结论

1. 热榜：第 30 轮定「用重力时间衰减分数做热榜排序」→ 第 64 轮定「不存在排序列表，首页纯时间序」→ 依据第 30、64 轮。
2. 480p 档位：第 43 轮定「渐进 MP4 双档 720p + 480p」→ 第 51 轮定「删掉 480p」→ 第 67 轮又要求「播放慢时提示切 480p」→ 依据第 43、51、67 轮。
3. 审计与编辑历史留存：第 47 轮定「永久保留」→ 第 56 轮定「审计日志 365 天」→ 第 58 轮定「编辑历史 90 天」→ 依据第 47、56、58 轮。
4. 单机磁盘阈值：第 1 轮定「80% 才加盘」→ 第 24 轮定「85%–89% 进应急清理」→ 第 31 轮定「库容 150 GB 才考虑迁移」→ 依据第 1、24、31 轮。
5. `is_hidden` 授权：第 52 轮定「仅管理员可改」→ 第 58 轮定「上传者可改可见性」→ 第 63 轮记录「第二用户可翻」→ 依据第 52、58、63 轮。
6. 域名迁移难度：第 54 轮定「域名是最难带走的部分」→ 第 63 轮定「只改两条 A 记录」→ 依据第 54、63 轮。

# 代码与台账口径比对（spec drift）

> 只读核对：未改任何代码、schema、迁移、`docs/build-checklist.md`，也未执行任何 git 写操作。
> 基准：`docs/decisions.md`（台账）第 1 节 + `docs/build-checklist.md` 勾选状态；对照 `src/`、`prisma/`、`scripts/`、`deploy/`、根目录 `Caddyfile`/`Dockerfile`/`package.json`。
> 方法：逐文件静态阅读确认，未起数据库、未跑迁移、未跑构建（因此没有 SQL 输出类证据；所有结论都给出 `文件:行`）。
>
> **修复进度（2026-12-08）**：A3（`videos` CHECK 迁移）、A4（chunk 0 剩余空间闸）、A5（120 分钟时长闸）、A6（主表单分片上传 + 下线整文件路由）、B6（D3 前端分片）已落地；下列原文保留为当时的核对记录。

## 0. 摘要

- **不一致总条数：55 条**（台账逐项 28 条 + `build-checklist.md` 勾选 27 条）。
- **其中必须改代码：19 条**（A23 与 B25、A17 与 B26 同源，按独立修复项去重后为 **17 个**）。
- **只需改文档：29 条。**
- **需要产品方裁决：7 条。**
- **最危险的一条：生产 worker 容器跑的是遗留 `scripts/sweeper.ts`，不是队列消费者 `scripts/transcode-worker.ts`。** 上传只把 `Video.status` 置 `processing` 并写 `TranscodeJob(status=pending)`（`src/app/api/upload/complete/route.ts:112,153`），而 `deploy/docker-compose.prod.yml:71` 的 worker 命令是 `npx tsx scripts/sweeper.ts`；该脚本不消费队列，3 分钟后直接把 `processing` 的 `Video` 置成 `failed`（`scripts/sweeper.ts:3-17`）。结果是**上线后每一次上传都不会被转码，且会被判成文档里根本不存在的 `failed` 状态**。仓库自己的 `docs/runbook.md:198-202` 也已写明这个症状与临时补救命令。

---

## 1. 台账（`docs/decisions.md`）逐项对撞

> 每条一行。编号 A** 用于交叉引用。差异类型限定为：数值不符 / 命名不符 / 已实现未勾 / 勾了没做；台账有而代码完全没有的记为「缺失」。

**A1** ｜台账：`videos.status` 只走 `PENDING/PROCESSING/COMPLETED/FAILED`（`docs/decisions.md:23,37`）｜代码：`processing | published | rejected | draft`，默认 `processing`（`prisma/schema.prisma:113-115`；发布写 `published`、失败写 `rejected`：`src/server/media/transcodeQueue.ts:293-301,214-216`）｜命名不符｜需产品方裁决（先定一套词汇）｜最小改法：二选一——①台账改成小写 `processing/published/rejected` 并同步 CHECK；②代码改成大写 `PENDING/PROCESSING/COMPLETED/FAILED`，迁移补 CHECK。｜证据：`prisma/schema.prisma:113-115`、`prisma/migrations/20261115120000_baseline/migration.sql:67`。

**A2** ｜台账：转码任务状态机 `PENDING→PROCESSING→COMPLETED/FAILED`（`docs/decisions.md:29`）｜代码：`pending | processing | done | failed`，成功写 `done`（`prisma/schema.prisma:386-388`、`src/server/media/transcodeQueue.ts:302-311`）｜命名不符（`done` vs `COMPLETED`）｜需产品方裁决｜最小改法：同上，统一一套状态词表；若保留小写，把台账的 `COMPLETED` 改为 `done`。｜证据：`prisma/schema.prisma:386-388`。

**A3** ｜台账：手写迁移对 `videos.status`、`videos.visibility` 加 CHECK（`docs/decisions.md:23`）｜代码：13 个迁移里没有任何 `CHECK`，两列都是裸 `TEXT`（`prisma/migrations/20261115120000_baseline/migration.sql:67-68`）｜缺失｜必须改代码（迁移）｜最小改法：新增一支只加约束的迁移，`ALTER TABLE "Video" ADD CONSTRAINT ... CHECK (...)`，值与 A1 裁决后的词表一致。｜证据：`prisma/migrations/**` 全文无 `CHECK`（`grep CHECK` 仅命中无关注释行）。

**A4** ｜台账：chunk 0 校验剩余空间 ≥ 文件大小×1.5（`docs/decisions.md:31`）｜代码：只判磁盘 `usedRatio >= 0.85` 返 507，没有任何「剩余空间 ≥ 1.5×fileSize」判断（`src/app/api/upload/chunk/route.ts:94-100`）｜缺失｜必须改代码｜最小改法：`index === 0` 时用已算好的 `disk.free` 判 `free < fileSize * 1.5` 返 507 并带 `Retry-After`。｜证据：`src/app/api/upload/chunk/route.ts:25-32,94-100`（`free` 已算出但未参与校验）。

**A5** ｜台账：单文件时长上限 120 分钟，浏览器→Route Handler→ffprobe 三道闸（`docs/decisions.md:31,68`）｜代码：只有 2GB 大小闸（`src/app/api/upload/chunk/route.ts:15,74-76`、`src/app/api/upload/complete/route.ts:18,82-84`、`src/components/upload/ChunkedUploader.tsx:11,432`），全链路**无任何时长校验**；worker 的 120 分钟是"总处理时长"不是片长（`src/server/media/transcodeQueue.ts:18`）｜缺失｜必须改代码｜最小改法：`complete` 合并后用 `probeDurationMs` 取时长，`> 7200s` 删原片、置 `rejected` 并返 422；前端预检可选。｜证据：`src/server/media/transcodeQueue.ts:259`（只取时长用于展示，不做闸）。

**A6** ｜台账：上传只用 `POST /api/upload/chunk` + `POST /api/upload/complete`，不设 `/init`（`docs/decisions.md:31,68`）｜代码（2026-12-08 已修复）：`/studio` 主表单 `UploadForm` 已改为 8MB 分片上传，保留标题/简介/分区/标签与断点续传；整文件入口 `src/app/api/videos/upload/route.ts` 已删除，不再有绕过磁盘闸/配额的内存上传路径｜已修复｜不需要再改代码｜证据：`src/components/UploadForm.tsx:327`、`src/components/upload/chunk.ts`、`src/app/api/upload/complete/route.ts:46`。

**A7** ｜台账：磁盘 75% 告警（`docs/decisions.md:31`）｜代码：`WARN_PCT=85`，85% 才告警；90% 另外写 `UPLOADS_REJECTED` 标记（`scripts/disk-alert.sh:13-14,44-56`）｜数值不符｜需产品方裁决（75% 预警是否仍要保留）｜最小改法：要保留就把 `WARN_PCT` 默认值改 75；不要就把台账 75% 改为 85%。｜证据：`scripts/disk-alert.sh:13-14`。

**A8** ｜台账：206/200 缓存 `private, max-age=14400, no-transform`（`docs/decisions.md:22`）｜代码：视频流 `private, no-cache, no-transform`，图片 `private, max-age=min(86400, 签名剩余寿命), no-transform`（`src/app/media/[...path]/route.ts:15,18,107-111`）｜数值不符（4 小时 vs 不缓存 / 最长 24 小时）｜需产品方裁决（台账 §3 已自承与"隐藏即失效"互斥，代码选了另一头）｜最小改法：建议把台账改成 `no-cache` 并把 §3 那条风险标为"已消解"；若坚持 14400，则改 `STREAM_CACHE_CONTROL` 并接受下架后 4 小时内仍可续播缓存。｜证据：`src/app/media/[...path]/route.ts:12-18`。

**A9** ｜台账：CSP 由 middleware 下发，matcher 排除 `_next/static`、`_next/image`、`media`、`api`、`favicon.ico`（`docs/decisions.md:47`）｜代码：matcher 只排除 `_next/static|_next/image|favicon.ico`，`/media` 与 `/api` 也会走 middleware（`src/middleware.ts:87-90`）｜命名不符（范围）｜只需改文档｜最小改法：台账 matcher 改成实际值；若确实不想给 API/媒体加 CSP，再改 matcher。｜证据：`src/middleware.ts:87-90`。

**A10** ｜台账：密钥轮换脚本先写 `/tmp/new_keys.json` 再 `cat >` 原地覆盖保 inode（`docs/decisions.md:21`）｜代码：`loadKeys` 支持 60 秒热读（`src/lib/media-sign.ts:14,23-48`），但**仓库没有任何轮换脚本**（无 `media_keys`/`rotate` 相关脚本）｜缺失｜必须改代码（运维脚本）｜最小改法：新增 `scripts/rotate-media-keys.sh`，按台账三步走并 `trap` 清理临时文件。｜证据：全仓检索 `media_keys|new_keys|rotate` 仅命中 `src/lib/media-sign.ts` 与文档。

**A11** ｜台账：TOTP 按第 17 轮"暂缓"，只预留字段（`docs/decisions.md:35`）｜代码：TOTP/MFA 已完整实现——挑战 cookie、绑定/启用/关闭、恢复码、登录第二步、失败锁定（`src/lib/mfa.ts`、`src/app/api/auth/totp/verify/route.ts`、`src/app/api/settings/mfa/*`、`src/components/settings/MfaPanel.tsx`）｜已实现未勾（文档未更新）｜只需改文档｜最小改法：把该行"TOTP 暂缓"改为"已落地，见 MFA 相关行"，并补一条 MFA 数值裁决（5 次/15 分钟已在实现里）。｜证据：`src/lib/mfa.ts:18-23`、`src/app/api/auth/totp/verify/route.ts:10-12`。

**A12** ｜台账：`scripts/admin-recover-user.ts` 负责建号/改密/重置 TOTP/重发恢复码，且每次改后删该用户会话（`docs/decisions.md:35`）｜代码：只有 `scripts/admin-create-user.ts`（仅建号，`scripts/admin-create-user.ts:13-24`）与 `scripts/reset-mfa.ts`（仅 TOTP）；无改密、无重发恢复码；`register` 路由注释仍引用不存在的 `admin-recover-user.ts`（`src/app/api/auth/register/route.ts:2`）｜命名不符 + 功能缺口｜必须改代码｜最小改法：补 `--reset-password`/`--resend-recovery-codes` 子命令（或新建合并脚本并改注释），每次改后 `deleteMany({ where: { userId } })`。｜证据：`scripts/admin-create-user.ts:13-24`、`src/app/api/auth/register/route.ts:2`。

**A13** ｜台账：删除＝立刻 `fs.rmSync` 删 `/media/{videoId}`，行置 `is_deleted`（`docs/decisions.md:36`）｜代码：`softDeleteVideo` 只改库，注释明说"不做物理删除，媒体目录清理属于运维任务"（`src/lib/deletion.ts:9-10`）；媒体要到 30 天后才由 `purge` 删（`src/lib/purge.ts`、`scripts/purge-deleted.ts:12`）｜行为不符｜需产品方裁决（立刻删 vs 保留 30 天便于恢复/审计）｜最小改法：二选一——删除接口里 `rm` 媒体目录；或台账改成"软删只改库，媒体随 30 天 hard delete 一起删"。｜证据：`src/lib/deletion.ts:9-10`、`src/app/api/videos/[id]/route.ts:106-110`。

**A14** ｜台账：搜索放弃匹配度排序，纯 `(created_at, id) DESC`，不做命中置顶/权重/热榜（`docs/decisions.md:38,67`）｜代码：默认排序就是 `relevance`，并有标题 80/作者 40/标签 35/简介 20 的加权打分与 `views` 排序，前端还给了"相关度/最新/播放量"三个 Tab（`src/lib/search-text.ts:10-15`、`src/lib/search.ts:118-138,219-223`、`src/app/search/_components/SearchSortTabs.tsx:4-8`）｜行为不符（直接违反已裁决项）｜必须改代码｜最小改法：删 `relevance`/`views` 两个排序与打分表达式，`parseSearchSort` 恒返 `latest`，排序固定 `"createdAt" DESC, id DESC`。｜证据：`src/lib/search-text.ts:10-15`、`src/lib/search.ts:118-138`。

**A15** ｜台账：中文检索用 `pg_trgm` 的 GIN(title, description)（`docs/decisions.md:38`）｜代码：迁移里没有 `CREATE EXTENSION pg_trgm`，也没有任何 GIN 索引；搜索走 `$queryRaw` 表达式 + `LIKE`（`src/lib/search.ts:259-296`）｜缺失｜必须改代码（迁移）｜最小改法：新增迁移 `CREATE EXTENSION IF NOT EXISTS pg_trgm;` + `CREATE INDEX ... USING gin (title gin_trgm_ops, description gin_trgm_ops)`，或经裁决改为表达式索引。｜证据：`prisma/migrations/**` 无 `trgm|gin`；`src/lib/search.ts:259`。

**A16** ｜台账：`@@index([createdAt(sort: Desc), id(sort: Desc)])`（`docs/decisions.md:38`）｜代码：只有 `@@unique([createdAt, id])`（升序唯一）与 `@@index([status, publishedAt])`（`prisma/schema.prisma:160-161`）｜命名不符（结构）｜只需改文档（PG 可反向扫升序索引，功能等价）｜最小改法：台账改为"由 `@@unique([createdAt, id])` 反向扫描提供倒序游标"；要严格照写则补一支 Desc 索引迁移。｜证据：`prisma/schema.prisma:159-163`。

**A17** ｜台账：720p `high@4.1` + 2500k/maxrate 3000k + `scale 1280:720` + fps 30 + `-fps_mode cfr`；480p `main@3.1` + 1000k/maxrate 1200k + 854:480（`docs/decisions.md:30`）｜代码：实际路径（`transcodeQueue.runJob → derive.buildDerivatives → lib/media.transcode`）用 `-preset veryfast -crf 26 -vf scale=-2:${height}`，**没有** profile/level、码率/maxrate、fps、cfr（`src/lib/media.ts:104-125`）；参数正确的实现只存在于**未被任何入口调用**的 `scripts/worker.ts:71-104`｜行为不符｜必须改代码｜最小改法：让 `lib/media.transcode` 复用 `scripts/worker.ts` 的参数表（profile/level、码率、`-r 30`、`-fps_mode cfr`、scale 到 1280:720 / 854:480），或反过来让队列调用 `worker.ts`。｜证据：`src/lib/media.ts:104-125`、`scripts/worker.ts:18-21,71-104`。

**A18** ｜台账：音频统一 AAC 48 kHz 双声道（`docs/decisions.md:30`）｜代码：实际路径只有 `-c:a aac -b:a 128k`，没有 `-ar 48000 -ac 2`（`src/lib/media.ts:117-120`）；48k/2ch 同样只在未调用的 `scripts/worker.ts:95-100`｜缺失｜必须改代码｜最小改法：在 `lib/media.transcode` 补 `-ar 48000 -ac 2`。｜证据：`src/lib/media.ts:117-120`。

**A19** ｜台账：worker `nice -n 19`、`-threads 1`、容器 `cpus: "0.75"`（`docs/decisions.md:30`）｜代码：实际转码进程无 `nice`/`-threads`（`src/lib/media.ts:14-32,104-125`，`spawn(cmd, args)` 直接起 ffmpeg）；`deploy/docker-compose.prod.yml` 没有任何 `cpus` 限制（只有 `mem_limit`）｜缺失（部署+代码）｜必须改代码｜最小改法：`lib/media.run` 改为 `spawn("nice", ["-n","19",cmd,...])` 并加 `-threads 1`；compose worker 加 `cpus: "0.75"`。｜证据：`deploy/docker-compose.prod.yml:58-86`（无 `cpus`）、`src/lib/media.ts:14-32`。

**A20** ｜台账：源高 <720 不产 720p；`sourceHeight` 为 null 时按磁盘原片探测，三态判断，绝不默认 1080（`docs/decisions.md:30`）｜代码：无条件 `for (const height of [720, 480])` 两档都转，没有任何源高判断（`src/server/media/derive.ts:57-73`）；也没有 `sourceHeight` 概念｜缺失｜必须改代码｜最小改法：ffprobe 取源 `height`，`sourceHeight < 720` 时不产 720p（只产更低档）；未知时按探测值，不默认 1080。｜证据：`src/server/media/derive.ts:57-73`。

**A21** ｜台账：ffprobe 校验容器/视频流/旋转/VFR，失败即删原片并置 FAILED（`docs/decisions.md:30`）｜代码：只取 `format=duration`（`src/lib/media.ts:44-56`），无容器/旋转/VFR 校验；某档转码失败只是 `continue` 跳过该档（`src/server/media/derive.ts:61-64`），仍可能把视频置 `published`（`src/server/media/transcodeQueue.ts:288-301`）｜缺失｜必须改代码｜最小改法：`runJob` 开头用 `ffprobe -show_streams` 做三项校验，不合法则删原片、`failJob(..., permanent)`；产不出任何清晰度时不许发布。｜证据：`src/lib/media.ts:44-56`、`src/server/media/derive.ts:61-64`。

**A22** ｜台账：输出先写 `*.tmp.mp4`，ffmpeg 退出码 0 后原子 rename（`docs/decisions.md:30`）｜代码：写在 `MEDIA_ROOT/.transcode-tmp/<jobId>/` 临时目录，全部成功后再逐个 `rename` 进媒体目录（`src/server/media/transcodeQueue.ts:230-273`）｜命名不符（实现更稳，但不是 `*.tmp.mp4` 命名）｜只需改文档｜最小改法：台账改为"临时目录 + 全部成功后 rename"，与实现一致。｜证据：`src/server/media/transcodeQueue.ts:256-273`。

**A23（最危险）** ｜台账：独立 worker 容器轮询 `PENDING→PROCESSING→COMPLETED/FAILED`（`docs/decisions.md:29`）｜代码：队列与消费者脚本都写好了（`scripts/transcode-worker.ts`、`src/server/media/transcodeQueue.ts`），但**生产 compose 的 worker 命令是 `npx tsx scripts/sweeper.ts`**，队列永远不会被消费；sweeper 3 分钟后把 `Video.status` 从 `processing` 置成 `failed`（一个任何文档/枚举里都没有的值）｜行为不符（致命）｜必须改代码｜最小改法：`deploy/docker-compose.prod.yml:71` 改为 `["npx","tsx","scripts/transcode-worker.ts"]`，把 sweeper 从常驻服务降级为可选 cron `--once`。｜证据：`deploy/docker-compose.prod.yml:69-71`、`scripts/sweeper.ts:3-17`、`src/app/api/upload/complete/route.ts:112,153`、`docs/runbook.md:198-202`。

**A24** ｜台账：弹幕滚动时长按 `5s / playbackRate` 缩放（`docs/decisions.md:44`）｜代码：基准 8 秒（`src/components/danmaku/engine.ts:8-9`；`src/components/Player.tsx:775` 用 `DANMAKU_TRAVEL_MS / rate`）｜数值不符（5 vs 8）｜需产品方裁决（`docs/ui-spec.md` 口径是 8–12s，与台账 5s 也冲突）｜最小改法：定一个数，同时改 `DANMAKU_TRAVEL_SEC` 与台账/ui-spec。｜证据：`src/components/danmaku/engine.ts:8-9`。

**A25** ｜台账：fail2ban 扫 Caddy 访问日志，2 分钟内 10 个 401 封 1 小时，SSH 另设 jail（`docs/decisions.md:34`）｜代码：`deploy/bootstrap.sh` 只写 `/etc/fail2ban/jail.d/sshd.local`（5 次/10 分钟），**没有 Caddy 日志的 filter/jail**｜缺失｜必须改代码（配置）｜最小改法：补 `jail.d/caddy.local` + `filter.d/caddy-401.conf`（`logpath` 指向 Caddy JSON 日志、`maxretry=10`、`findtime=2m`、`bantime=1h`），并在 bootstrap 里安装。｜证据：`deploy/bootstrap.sh:163-171`。

**A26** ｜台账：Caddy 对裸 IP 的 `:80, :443` 直接 `abort`（`docs/decisions.md:48`）｜代码：两份 Caddyfile 都只有 `{$SITE_ADDRESS}` 一个站点块，没有裸 IP `abort` 站点（`Caddyfile:15`、`deploy/Caddyfile:18`）｜缺失｜必须改代码（配置）｜最小改法：加 `:80, :443 { abort }` 兜底站点块（注意与 ACME HTTP-01 的顺序/例外）。｜证据：`Caddyfile:15-24`、`deploy/Caddyfile:18-29`。

**A27** ｜文档：台账已改"只保留 PostgreSQL 一套 schema"（`docs/decisions.md:69`）｜代码：schema 确实是 `provider = "postgresql"`（`prisma/schema.prisma:13-16`），但 `Dockerfile` 注释仍写"provider 是 sqlite（双 schema 未裁决）"（`Dockerfile:14`）｜命名不符（注释过期）｜只需改文档｜最小改法：删/改 `Dockerfile:14` 那两行注释。｜证据：`Dockerfile:14`。

**A28** ｜台账：首屏 JS ≤120 KB gzip（`docs/decisions.md:44`）｜代码/实测：`docs/dependency-audit.md:322` 记共享基线 154 KB gzip（三块 71+44+39），`docs/dependency-audit.md:326` 复算首屏约 170–176 KB；`perf-baseline.json` 记 sharedChunk 556895 B（未压缩）｜数值不符（口径差）｜需产品方裁决｜最小改法：先在台账明确"首屏 JS"的统计口径——只算路由级 chunk（16–22 KB，达标）还是含共享基线（~170 KB，预算须上调到 180 KB）。｜证据：`docs/dependency-audit.md:322,326,397`、`perf-baseline.json:2`。

---

## 2. `docs/build-checklist.md` 勾选对撞

> 反映的是"复选框与仓库现状不一致"。行号指 `docs/build-checklist.md`。这些多数只需更新清单；标"同源"的与第 1 节同一处代码。

### 2.1 未勾但实际已完成（已实现未勾）

**B1** ｜清单：`[ ] B6 注销账号流程`（:72）｜代码：已实现——部分唯一索引 `WHERE is_deleted = false`（`prisma/migrations/20261115210000_account_lifecycle/migration.sql:7`）、`src/lib/account-lifecycle.ts`、`src/app/api/settings/account/delete/route.ts:31`｜已实现未勾｜只需改文档｜勾上并把依据改为上述三处。｜证据：同上。

**B2** ｜清单：`[ ] B8 转码心跳字段`，写"`Video.lastHeartbeatAt`、每 30 秒"（:74）｜代码：心跳落在 `TranscodeJob.heartbeatAt`，worker 每 **60** 秒写一次（`prisma/schema.prisma:394-395`、`src/server/media/transcodeQueue.ts:20,256-257`）；`Video` 无心跳列｜已实现未勾（且描述过期）｜只需改文档｜改验收为"`TranscodeJob.heartbeatAt`，60 秒"，勾选并指向 `transcodeQueue.ts`。｜证据：`prisma/schema.prisma:394-395`。

**B3** ｜清单：`[ ] B9 通知模型`（:75）｜代码：`Notification` 模型已落库（`prisma/schema.prisma:410-443`），并有 `prisma/migrations/20261115220000_notifications/`｜已实现未勾｜只需改文档｜勾选并更新依据。｜证据：`prisma/schema.prisma:410`。

**B4** ｜清单：`[ ] B11 软删 30 天后硬删任务`（:77）｜代码：`scripts/purge-deleted.ts` + `src/lib/purge.ts`（默认 dry-run，`--apply` 真删媒体与行）｜已实现未勾｜只需改文档｜勾选；补一句"由 cron/systemd timer 调 `--apply`"。｜证据：`scripts/purge-deleted.ts:5-16`。

**B5** ｜清单：`[ ] C17 自助改密与登录设备列表`（:99）｜代码：改密接口已实现并删全部会话（`src/app/api/settings/password/route.ts:49-55`）；"设备列表"仍未做｜已实现未勾（部分）｜只需改文档｜把 C17 拆成"改密（已完成）"与"设备列表（待做）"，只勾前者。｜证据：`src/app/api/settings/password/route.ts:49-55`。

**B6** ｜清单：`[ ] D3 前端改用分片上传`，写"分片接口无调用方"（:106）｜代码（2026-12-08 已修复）：`/studio` 主表单已改用 `/api/upload/chunk` + `/api/upload/complete`（8MB 分片、断点续传、完整元数据）；`/studio/upload/chunked` 保留为独立工具页｜已实现｜只需改文档｜把 D3 勾上，依据写 `UploadForm.tsx` 与 `src/components/upload/chunk.ts`。｜证据：`src/components/UploadForm.tsx:327`、`src/app/studio/page.tsx:94`。

**B7** ｜清单：`[ ] D5 异步 worker 消费队列`（:108）｜代码：`TranscodeJob` + `enqueueTranscode` + `scripts/transcode-worker.ts` 已完整落地（`package.json:13`）——**但部署没启动它（见 A23）**｜已实现未勾｜只需改文档｜勾选 D5，另开一条记录"生产 compose 未接线"（即 A23）。｜证据：`src/server/media/transcodeQueue.ts:42-58`、`scripts/transcode-worker.ts:21-59`。

**B8** ｜清单：`[ ] D12 转码输出临时文件与改名`，写"derive.ts 直接写目标文件"（:115）｜代码：已改为临时目录 + 全部成功后 rename（`src/server/media/transcodeQueue.ts:256-273`）｜已实现未勾｜只需改文档｜勾选并把依据改为 `transcodeQueue.ts`。｜证据：`src/server/media/transcodeQueue.ts:256-273`。

**B9** ｜清单：`[ ] E6 自定义播放器控件`，写"仍用原生 controls"（:126）｜代码：`<video>` 上根本没有 `controls` 属性，播放/进度/音量/全屏均为自绘控件（`src/components/Player.tsx:925-932`、`1059-1134`）｜已实现未勾｜只需改文档｜勾选。｜证据：`src/components/Player.tsx:925-932`。

**B10** ｜清单：`[ ] E8 服务端播放进度`，写"读取仍只读 localStorage"（:128）｜代码：`watch/[id]/page.tsx:195` 已把 `viewerProgress.progressSec` 传给播放器；读接口 `GET /api/videos/[id]/progress` 已实现（`route.ts:25-64`）｜已实现未勾｜只需改文档｜勾选。｜证据：`src/app/watch/[id]/page.tsx:195`。

**B11** ｜清单：`[ ] F13 通知页面`，写"只有空态"（:148）｜代码：页面渲染 `NotificationList`（`src/app/notifications/page.tsx:4,25`），API 三个路由齐全（`src/app/api/notifications/route.ts:13`、`read-all/route.ts:9`、`unread-count/route.ts:9`）｜已实现未勾｜只需改文档｜勾选。｜证据：同上。

**B12** ｜清单：`[ ] F15 管理员举报与下架页`，写"无队列、无操作"（:150）｜代码：已有 `TakedownPanel`（`src/app/admin/takedowns/page.tsx:8,71`）与 `src/app/api/admin/videos/[id]/route.ts`；举报队列仍缺｜已实现未勾（部分）｜只需改文档｜标"下架已实现 / 举报队列未做"。｜证据：`src/app/admin/takedowns/page.tsx:71`。

**B13** ｜清单：`[ ] F19 深色模式可切换`，写"深色实际打不开"（:154）｜代码：`THEME_INIT_SCRIPT` + `SystemThemeSync` + `ThemeToggle` + `html[data-theme="dark"]` 均已接线（`src/app/layout.tsx:88`、`src/components/theme/theme-script.ts:11`、`src/app/settings/appearance/page.tsx:16`）｜已实现未勾｜只需改文档｜勾选。｜证据：同上。

**B14** ｜清单：`[ ] G9 稿件删除接口`（:171）｜代码：`DELETE /api/videos/[id]` 已实现（`src/app/api/videos/[id]/route.ts:111-142`）｜已实现未勾｜只需改文档｜勾选（但注意 A13：只软删不删媒体）。｜证据：`src/app/api/videos/[id]/route.ts:141`。

**B15** ｜清单：`[ ] G10 点赞/投币接口`（:172）｜代码：`src/app/api/videos/[id]/like/route.ts`、`coin/route.ts` 均存在｜已实现未勾｜只需改文档｜勾选并核对事务口径。｜证据：文件存在（`src/app/api/videos/[id]/`）。

**B16** ｜清单：`[ ] G12 通知接口`（:174）｜代码：列表/已读/全部已读/未读数四个路由均存在（`src/app/api/notifications/*`）｜已实现未勾｜只需改文档｜勾选。｜证据：`src/app/api/notifications/route.ts:13`。

**B17** ｜清单：`[ ] I9 /healthz 健康端点`，写"无该路由"（:205）｜代码：`src/app/healthz/route.ts` 已实现（DB/磁盘/队列三项 + 200/503）｜已实现未勾｜只需改文档｜勾选。｜证据：`src/app/healthz/route.ts:181-228`。

**B18** ｜清单：`[ ] I10 结构化日志与 requestId`（:206）｜代码：`src/lib/log-format.ts`、`src/lib/log-request-id.ts`、middleware 生成并回显 `X-Request-Id`（`src/middleware.ts:31,55,59`）｜已实现未勾｜只需改文档｜勾选。｜证据：`src/middleware.ts:31-59`。

**B19** ｜清单：`[ ] J2 站内条款与隐私页面`（:213）｜代码：`src/app/legal/{terms,privacy,compliance}/page.tsx` 已存在｜已实现未勾｜只需改文档｜勾选。｜证据：`src/app/legal/terms/page.tsx` 等。

**B20** ｜清单：`[ ] J4 页脚法律入口`（:215）｜代码：`layout.tsx` 页脚已有隐私/协议/数据说明三个链接（`src/app/layout.tsx:106-112`）｜已实现未勾｜只需改文档｜勾选。｜证据：`src/app/layout.tsx:106-112`。

**B21** ｜清单：`[ ] J6 robots.txt`，写"public/ 无该文件"（:217）｜代码：`src/app/robots.ts` 返回 `Disallow: /`（`src/app/robots.ts:15-26`）｜已实现未勾｜只需改文档｜勾选。｜证据：`src/app/robots.ts:21`。

**B22** ｜清单：`[ ] J7 数据导出与删除请求入口`（:218）｜代码：导出已实现（`src/app/api/settings/export/route.ts:79`、`src/components/settings/DataExportPanel.tsx`），删除请求走注销（`/api/settings/account/delete`）｜已实现未勾（部分）｜只需改文档｜拆成"导出（已完成）/删除请求（已完成，按注销处理）"后勾选。｜证据：`src/app/api/settings/export/route.ts:79`。

**B23** ｜清单：`[ ] K1 单测框架与 tests/critical`，写"package.json 无 vitest、无 tests/"（:222）｜代码：`package.json:19,42` 有 vitest 与 test 脚本，`tests/critical/` 有 14 个用例｜已实现未勾｜只需改文档｜勾选。｜证据：`package.json:19`、`tests/critical/`。

**B24** ｜清单：`[ ] K2 迁移漂移审计脚本`，写"无 `scripts/audit-schema.mjs`"（:223）｜代码：`scripts/audit-schema.mjs` 存在且 `package.json:21` 有 `audit:schema`｜已实现未勾｜只需改文档｜勾选。｜证据：`package.json:21`。

### 2.2 已勾但实际没做到（勾了没做 / 勾错口径）

**B25**（与 A23 同源）｜清单：`[x] D6 卡死任务回收`，验收写"5 分钟扫一次、超 3 分钟无更新置 failed"（:109）｜代码：`scripts/sweeper.ts:3-17` 确实如此，但它与台账的"60 秒心跳 / 10 分钟判卡死"冲突，而且**它正是生产 worker 启动的进程**，导致正常转码任务会被它误杀（见 A23）｜勾了没做（勾的是错误口径）｜必须改代码｜把 D6 验收改为队列的 10 分钟回收（`transcodeQueue.ts:120-162`），并把 sweeper 下线。｜证据：`scripts/sweeper.ts:3-17`、`src/server/media/transcodeQueue.ts:17-20,120-162`。

**B26**（与 A17 同源）｜清单：`[x] D7 转码产物与编码参数`，验收只要求"720p/480p + poster/thumb + faststart"（:110）｜代码：产物齐了，但编码参数与台账第 30 行不符（A17/A18/A19/A20/A21）｜勾了没做（验收标准低于台账）｜必须改代码｜按 A17–A21 修完后，把 D7 验收标准提升为台账第 30 行原文。｜证据：`src/lib/media.ts:104-125`、`docs/decisions.md:30`。

**B27** ｜清单：`[x] A6 本地检查与 pre-push 钩子`（:61），但同一条自己也写"台账要求的 vitest 与 schema 审计尚未加入"｜代码：`scripts/check.sh:39-67` 仍只有 依赖/generate/tsc/build 四步，没有 `vitest`、没有 `audit-schema.mjs`（`docs/decisions.md:42` 要求 pre-push 跑这两项）｜勾了没做｜必须改代码｜在 `check.sh` 末尾加 `npx vitest run --config tests/vitest.config.mts` 与 `node scripts/audit-schema.mjs`（可放在 `--skip-build` 分支外）。｜证据：`scripts/check.sh:39-67`、`docs/decisions.md:42`。

---

## 3. 三组归类与条数

### 3.1 必须改代码（19 行，去重后 17 个独立修复项）

A3 CHECK 约束 · A4 chunk0 剩余空间 · A5 120 分钟时长闸 · A6 旧整文件上传路由 · A10 密钥轮换脚本 · A12 管理员恢复脚本 · A14 搜索排序 · A15 pg_trgm GIN · A17 编码参数 · A18 音频 48k/2ch · A19 nice/threads/cpus · A20 源高<720 · A21 ffprobe 校验 · A23 生产 worker 进程 · A25 fail2ban Caddy jail · A26 裸 IP abort · B25 D6 勾错 · B26 D7 勾错 · B27 A6 pre-push 未接测试。

> 去重：A23≡B25、A17≡B26（同一处修完两行同时消解），故独立修复项 17。

### 3.2 只需改文档（29 条）

A9 CSP matcher · A11 TOTP 已实现 · A16 feed 索引写法 · A22 tmp 文件命名 · A27 Dockerfile sqlite 注释 · B1 B6 · B2 B8 · B3 B9 · B4 B11 · B5 C17 · B6 D3 · B7 D5 · B8 D12 · B9 E6 · B10 E8 · B11 F13 · B12 F15 · B13 F19 · B14 G9 · B15 G10 · B16 G12 · B17 I9 · B18 I10 · B19 J2 · B20 J4 · B21 J6 · B22 J7 · B23 K1 · B24 K2。

### 3.3 需要产品方裁决（7 条）

A1 `Video.status` 词表 · A2 `TranscodeJob.status` 词表 · A7 75% 告警是否保留 · A8 媒体 206 缓存 14400 vs no-cache · A13 删除时是否立刻删媒体 · A24 弹幕基准 5s vs 8s · A28 首屏 JS 120 KB 的统计口径。

---

## 4. 附：核对范围与未覆盖

- 已核对：状态枚举、上传/磁盘阈值、会话与续期、MFA 与恢复码、媒体签名与 Range、CSP、转码队列与编码参数、搜索排序、删除链路、部署编排、`build-checklist.md` 全部复选框。
- 未覆盖（需要运行环境）：实际 gzip 体积（只引用 `docs/dependency-audit.md` 既有测量）、TTFB/LCP、真实迁移执行结果、`prisma migrate diff` 的实际漂移输出。本报告不据这些下结论。
- 本报告只新增 `docs/spec-drift.md` 一个文件；`docs/build-checklist.md` 与所有代码均未改动。

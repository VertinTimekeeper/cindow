# 决策台账

> 单一事实来源。给在不同分支并行提交 PR 的 AI 看：只读本文件就知道「做什么」，不必翻二十多轮问答。
> 生成依据：`docs/notes-gemini-answer-*.md` 全部 + `docs/architecture-handbook.md`。

## 0. 读法

- **第 1 节是已裁决事项**：判决都写成可执行动作，照做即可。
- **第 2 节是待裁决**：笔记里仍存在两种互斥原句、且没有任何一轮收口的事项。不要替它们选边，遇到相关实现先停下来问维护者。
- **第 3 节是已知遗留风险**：已经收口、但模型在收口时自己留下内部矛盾的事项。按风险处理，不要当成已解决。
- **第 4 节是仍未回答**：没有任何一轮回答过的主题。
- **优先级**：轮次结论 > `architecture-handbook.md`。handbook 的「阶段 0 用 SQLite」「三条起步 ADR」是问答前的建议稿，与本台账冲突时以轮次结论为准。
- **材料说明**：`docs/` 下实际有第 1 到第 26 轮（缺第 25 轮）。`notes-gemini-answers.md` 与 `notes-gemini-answer-one.md` 同文，计第 1 轮；第 19 轮有 `-nineteen` 与 `-nineteen-b` 两份同文，计同一轮；未发现 `-nine-b`。第 23 轮 7 项裁决、第 24 轮 8 项裁决（staging 清理、计数写入、墓碑外键、上传后新鲜度、限流档位、密钥轮换、B2 CLI、恢复基线）、第 26 轮 7 项裁决（206 缓存头、备份频率、演练频率、sweeper 间隔、隐藏字段、封面命名、搜索排序）均已并入第 1 节。第 25、27 轮只有提问、没有对应笔记，登记在第 4 节。

## 1. 已裁决事项

| 主题 | 最终裁决（一句话，可直接执行） | 依据轮次 | 被推翻的旧说法（含轮次） | 重议触发条件 |
| --- | --- | --- | --- | --- |
| 会话模型 | 认证只用 PostgreSQL 数据库会话：`httpOnly + Secure + SameSite=Lax` cookie（`Max-Age=2592000`），登录成功即生成新 session token 并删旧行，登出、封禁、改密一律 `DELETE FROM sessions`，禁用 JWT 与客户端存 token。 | 5、9（ADR-001）、13、20（ADR-001） | 第 1 轮「Signed HTTP-only JWT cookies are entirely sufficient」；第 1 轮「Database Sessions ... unnecessary」。 | 需要多副本无状态横向扩展且能接受令牌吊销延迟，或引入跨域第三方客户端。 |
| 媒体鉴权与签名量化参数 | 媒体端点只认 HMAC-SHA256 查询串签名，签名串为 `videoId:expires:media_version`（版本号见「签名载荷纳入媒体版本号」行），`expires` 用 `Math.floor` 按 `B=3600s` 量化后加 `TTL=18000s`；校验先主密钥后备用密钥（载体与热轮换见「媒体签名密钥载体与热轮换」行），不读 cookie、不查 sessions。 | 1、7、9（ADR-002）、11、14、16、20（ADR-002）、21、24 | 第 10 轮「`Math.ceil` + 2 小时桶 + 4 小时 TTL」；第 11 轮「`B=3600`、`TTL=14400`」；第 8 轮「`Math.ceil`、1 小时桶、4 小时 TTL」；第 5/6 轮「media 路由可用 cookie 鉴权并配 `Vary: Cookie`」。 | 单次播放会话稳定超过 1 小时、需要 CDN 或多域名签名，或改用非对称签名；改数值只改 `src/lib/constants/media.ts`，不改 ADR-002。 |
| 媒体签名密钥载体与热轮换 | 密钥放宿主 `/var/data/cindow/secrets/media_keys.json`，以只读 bind mount 挂进容器；轮换脚本先写 `/tmp/new_keys.json`，再 `cat /tmp/new_keys.json > /var/data/cindow/secrets/media_keys.json` 原地覆盖保 inode，然后删临时文件；容器按缓存周期重读，不重启、不断流，旧主密钥降为 secondary 继续验签 5 小时。 | 21、24（第 6 问） | 第 16 轮「双环境变量 `MEDIA_SIGNING_KEY_PRIMARY`/`MEDIA_SIGNING_KEY_SECONDARY`，轮换靠重新部署环境变量」。 | 迁到 Kubernetes 等用符号链接换 ConfigMap 的编排器，或密钥改由 KMS/外部服务签发。 |
| 媒体缓存头与 206/403 细节 | 206 必须带 `Accept-Ranges: bytes`、`Content-Range: bytes start-end/total`、`Content-Length=(end-start)+1`、强 ETag `${size.toString(16)}-${mtimeMs.toString(16)}`、`Cache-Control: private, no-cache, no-transform`（视频/音频/字幕统一回源校验）；封面等图片为 `private, max-age=min(86400s, 签名剩余寿命), no-transform`；不要 `Vary: Range` 或 `Vary: Cookie`；`If-Range` 不匹配回 200 全量；403 只发 `Cache-Control: no-store` 并用 `X-Cindow-Auth: EXPIRED/INVALID` 区分，客户端用零字节 `HEAD` 探测后取 `/api/videos/[id]/token`；416 回 `Content-Range: bytes */TOTAL` 且空 body；隐藏、软删或转码未完成的媒体一律 404。 | 5、6、7、8、12、14、20、26（第 1 问）、2026-11-15 按实现核对 | 第 26 轮「`private, max-age=14400, no-transform`」作废；第 8 轮「`private, max-age=21600`」、第 12/14 轮「`max-age=18000`」的缓存数值同样作废；第 6 轮「`private, no-store` + `Vary: Cookie`」；第 12 轮「`Vary: Range` + 弱 ETag `W/"<mtime-size>"` + 403 堆叠 `private/no-cache/max-age=0`」。 | 引入 CDN、对象存储，或改成可缓存的公共 URL；封面缓存上限与签名剩余寿命的取小值变更时。 |
| 枚举与 CHECK 约束 | 枚举一律用 `String` 列 + Zod 校验，并在手写迁移中加 CHECK：`videos.visibility IN ('public','unlisted','private')`，`videos.status IN ('processing','published','rejected','draft','failed')`（全小写，与代码一致）；隐藏不再写进 status，改用 `is_hidden`，软删改用 `is_deleted` + `deleted_at`；不要用 Postgres 原生 enum。 | 2、3、5、18、22、26（第 5 问）、2026-11-15 按实现核对 | 第 18 轮「Content takedown ... sets status = 'HIDDEN'」被第 26 轮的 `is_hidden` 取代（原句见「隐藏与软删字段」行）；旧台账里的 `PENDING/PROCESSING/COMPLETED/FAILED` 大写写法作废。 | 枚举值需要跨服务共享，或变更频率高到迁移不可接受时，再评估 lookup 表。 |
| 转码失败与审核未通过的状态语义 | `Video.status` 的 `failed` 只表示**转码失败**，`rejected` 只表示**审核未通过**；前端文案、列表过滤、周检 SQL 与后台枚举都按这个语义使用，两个词不得互换。代码落点由另一条线负责，本行只记录裁决本身。 | 用户 2026-11-15 裁决 | 迁移注释里「transcodeQueue 走 rejected」的临时写法，以及把审核未通过与转码失败混用的旧实现。 | 引入独立审核状态机，或要把「源文件损坏」从转码失败里再拆出来时。 |
| 迁移归属与执行位置 | 本地与生产统一 PostgreSQL，不迁移 SQLite 历史；功能分支上的 AI 只能改 `prisma/schema.prisma` 且只允许加法（新模型，或既有模型新增字段必须带 `?` 或 `@default`），绝不生成或提交 `prisma/migrations/**`；迁移 SQL 由维护者在本机 `npx prisma migrate dev` 生成并提交，生产只在 VPS 上用 `docker compose run --rm app npx prisma migrate deploy` 在重启 app 前执行，破坏性变更按 Expand/Contract 拆成两次发布。 | 2、3、9、11、13、14、21、22 | 第 2 轮「由 `entrypoint.sh` 在容器启动前自动 `migrate deploy`」；第 9 轮「`schema.prisma` 完全冻结，任何 agent 不得编辑」；第 11 轮「逐行 diff 正则审计 schema」。 | 引入 view/composite type 等非 model 块，或改用原生 SQL 迁移工具。 |
| 备份密钥与 prune 归属 | VPS 只持 `writeFiles,listFiles` 的 B2 应用密钥跑每小时 restic backup；prune 只在管理机（MacBook launchd，每月 1 日）执行：`b2 key create --bucket cindow-media --duration 14400 cindow-prune-temp listBuckets,listFiles,readFiles,writeFiles,deleteFiles`，用 `jq` 取 `applicationKeyId`，`trap 'b2 key delete "${KEY_ID}"' EXIT INT TERM` 收尾，再跑 `restic forget --keep-daily 7 --keep-weekly 4 --prune` 与 `restic check --read-data-subset=5%`；Master Key 只放密码管理器，绝不上 VPS 或明文落盘。 | 5、6、8、10、12、15、21、22、24（第 7 问）、26（第 2 问） | 第 7 轮「用 GitHub Actions 定时跑 prune」；第 8 轮「在 Mac 的 `~/.config/restic/b2-admin.env` 常驻 full-access key」；第 10 轮「临时 key 有效期 1 小时」；第 10/12/15/21 轮 `b2 create-key` / `b2 delete-key` 旧语法被 `b2 key create --duration` / `b2 key delete` 取代。 | B2 弃用 Python CLI 改纯 S3 兼容 STS AssumeRole，或仓库超过 150 GB 使 prune 超过 2 小时。 |
| 数据库备份与恢复校验 | 每小时执行压缩 `pg_dump` 经 restic 推 B2（RPO ≤1 小时）；dump 前用一条 `SELECT json_build_object(...)` 把 `users`、`videos`、`comments`、`danmaku`、`_prisma_migrations` 的行数写 `/backup/postgres.meta.json`；演练恢复后逐表比对，`act[table] >= manifest[table]` 才算通过，并查零孤儿记录；演练每季度一次。 | 8、17、20、21、24（第 8 问）、26（第 2、3 问） | 第 22 轮「Daily VPS Backup ... Restic runs its daily cron」与第 26 轮被替换句「Daily pg_dump + media rsync/restic」；第 2 轮「Test the restore process every 6 months」被季度演练取代；第 17/20 轮只跑 `SELECT count(*) FROM videos;` 且无期望值。 | 表规模到几十 GB 使全表 COUNT 拖慢校验，或改用物理备份/WAL 归档。 |
| B2 桶设置 | 建私有桶，开启 Bucket Versioning（保留 prior versions），对非当前版本设 7 天生命周期删除；不要开 Object Lock，也不要用 B2 生命周期规则替代 restic prune。 | 4、10、21 | 第 4 轮「不要用 B2 bucket versioning 或 Object Lock，生命周期设为 Keep only the last version of the file」。 | restic 原生支持客户端 append-only REST 服务端模式。 |
| RTO/RPO 与恢复演练 | 以 RTO 基线 85 分钟（100 Mbps 实测 80 到 95 分钟，≥222 Mbps 时约 45 到 55 分钟）、RPO 元数据 ≤1 小时、媒体 ≤24 小时为验收线；恢复顺序是起 VPS → 拉预构建镜像 → restic restore → pg_restore → 跑 `scripts/reconcile-media.ts` 修状态（只有 `original.mp4` 的行置 `processing` 重转码，不置 `failed`）→ 按「数据库备份与恢复校验」行比对行数 → 再切 DNS；故障处置先 `docker compose stop worker`，禁止硬重启 VPS、`docker compose down -v`、删 media 或 WAL。 | 8、10、12、15、17、20、21、26（第 2、3 问） | 第 8 轮「RTO 约 30 到 60 分钟」；第 10 轮「60 到 95 分钟」被第 12/15 轮收敛为 85 分钟基线；第 17 轮「restic dump 写 `/tmp` 再导入」被第 20 轮改为管道直连临时容器。 | 媒体总量翻倍、恢复链路带宽变化，或引入异地热备/托管数据库。 |
| 转码队列与心跳 | 上传只落 `original.mp4` 并写队列记录（`status=pending`），独立 worker 容器轮询 `pending→processing→done/failed`；worker 每 60 秒更新一次 `heartbeat_at`，并每 60 秒跑一轮回收：未完成任务创建超过 120 分钟一律置 `failed` 并清临时产物，`processing` 且心跳早于 `NOW()-10 分钟` 视为卡死、退回 `pending` 重试；同一任务最多 3 次，失败退避 1/2/4 分钟、单次等待上限 16 分钟；成功时 `NOTIFY video_completed`，Next.js 用单条池外 `pg.Client` LISTEN 并内存多路复用推 SSE。仓库里另有队列之前的遗留脚本 `scripts/sweeper.ts`（5 分钟扫一次、按 `Video.updatedAt` 3 分钟无心跳置 failed），口径以本行为准。 | 1、5、6、7、11、12、15、20（ADR-003）、26（第 4 问）、2026-11-15 按实现核对 | 第 1 轮「同步 ffmpeg 放在 Route Handler，等待转码完成再返回」；第 6/7 轮「心跳每 60 秒」被第 20 轮「30 秒心跳 + 3 分钟判失败」取代，本轮按实现改回 60 秒：慢速 ffmpeg 单次调用可能超过 3 分钟，3 分钟会误杀正常任务；第 10 轮「每个 SSE 请求各 `pool.connect()` 并 LISTEN」；第 12 轮「SSE 用 `Connection: keep-alive`」；第 13 轮 crontab「`*/10 * * * * ... sweeper.js`」。 | 单 worker 吞吐不足需要多 worker 并行，或迁到外部队列/任务系统；慢速转码普遍超过 120 分钟时需放宽总时长闸。 |
| 转码编码参数 | 720p 用 libx264 `high@4.1` + `yuv420p` + 2500k/maxrate 3000k + scale 1280:720 + fps 30 + `-fps_mode cfr`，480p 用 `main@3.1` + 1000k/maxrate 1200k + 854:480，音频统一 AAC 48 kHz 双声道，统一 `-movflags +faststart`；先 ffprobe 校验容器/视频流/旋转/VFR，失败即删原片并置 `failed`；输出写 `*.tmp.mp4`，ffmpeg 退出码 0 后原子 rename；worker 以 `nice -n 19`、`-threads 1` 运行、容器 `cpus: "0.75"`；封面只产 WebP：`poster.webp` 1280×720 q80 与 `thumb.webp` 480×270 q75，不产 `cover.jpg`、不产 AVIF；源高 <720 不产 720p，`sourceHeight` 为 null 时按磁盘 `original.mp4` 探测，三态判断，绝不默认 1080。 | 1、11、13、16、18、19、22、26（第 6 问） | 第 12 轮 reconcile 脚本按 `${dir}/cover.jpg` 判完整性、第 20 轮演练按 `*/cover.jpg` 恢复封面，均被 `poster.webp`/`thumb.webp` 取代。 | 引入 HLS/DASH、AV1/HEVC，或源片分辨率阶梯变化。 |
| 上传协议与磁盘阈值 | 上传只用 `POST /api/upload/chunk`（5 MB/块，`X-Upload-Id`、`X-Chunk-Index`、`X-Total-Chunks`、`X-File-Size`）和 `POST /api/upload/complete`，不设 `/init`；chunk 0 校验剩余空间 ≥ 文件大小×1.5 且磁盘 <90%；85% 到 89% 只清最新块早于 `-mmin +120` 的 abandoned staging 目录，活动上传不打断；≥90% 对 chunk 返 507、保留 `/media/staging/{uploadId}/` 允许续传，不清空；75% 告警；常态按 `-mtime +1` 清 24 小时前的 staging；单文件上限 2 GB、时长上限 120 分钟，按浏览器→Route Handler→ffprobe 三道闸拒绝。 | 13、16、20、21、24（第 1 问） | 第 20 轮「exceeds 90% ... purges /media/staging/{uploadId}/ immediately」；第 24 轮被替换句「if disk usage reaches 85%, an emergency sweeper immediately deletes any staging chunks older than 2 hours, causing any upload stalled or active past that 2-hour window to fail」。 | 多客户端并发上传需要预留配额，或媒体改存对象存储；≥90% 长时间持续与 85% 清扫叠加的续传问题见第 3 节。 |
| 点赞计数写入 | 点赞走 Prisma 批量数组事务 `$transaction([videoLike.create(...), video.update({ data: { likeCount: { increment: 1 } } })])`，重复点赞靠 `@@unique([userId, videoId])` 触发的 P2002 使整笔回滚并返回 `{ success: true, duplicate: true }`；不用交互式回调事务。 | 16、22、24（第 2 问） | 第 24 轮被替换句「Enforce like/favorite uniqueness via composite database keys wrapped in a Prisma interactive transaction」。 | 增加取消点赞，需要条件删除与 `decrement` 分支，或引入跨表补偿。 |
| 连接池与 LISTEN 连接 | Prisma 连接串固定 `connection_limit=5`，开发环境把 PrismaClient 挂 `globalThis` 防热重载泄漏；LISTEN 用独立的非池化 `pg.Client`（keepAlive，断线指数退避重连），全进程只保留 1 条，SSE 在其上内存多路复用，对 PostgreSQL 合计 6 条连接，第 6 个并发查询在 Prisma 队列等待最多 10 秒后抛池超时。 | 12、15、16、20、24（第 4 问） | 第 10 轮「每个 SSE 连接都从 `pgPool.connect()` 取连接并 LISTEN」。 | 常规并发出现 `Timed out fetching a connection from the pool`，或 `max_connections`/实例规格调整。 |
| 限流与 fail2ban | 用 `Dockerfile.caddy` 以 xcaddy 编译 `github.com/mholt/caddy-ratelimit`，三档全部 `key {remote_host}`：`POST /api/auth/login` 5 次/分钟；`/api/auth/*` 60 次/分钟；其余 `/api/*` 120 次/分钟；非 `/api/*` 不匹配不限流；fail2ban 扫 Caddy 访问日志，2 分钟内 10 个 401 即封 1 小时，SSH 另设 jail。 | 1、5、13、17、20、21、24（第 5 问） | 第 20 轮「Caddy 标准镜像直接配 rate_limit」被第 21 轮改为必须自编译插件；第 21 轮「`/api/auth/me` 与一般 auth 路由 120 次/分钟」被 60 次/分钟取代；第 13 轮「Global rate limiting of 120 req/min on /api/*」被三档取代。 | 出现分布式撞库绕过单 IP 阈值，或 Caddy 官方内置限流；应用层渐进延迟是否实现见第 2 节 B3。 |
| 权限模型与账号恢复 | `users` 增加 `role String @default("USER")`，seed 把管理员置为 `ADMIN`，所有 hide/管理操作在服务端先校验 `session.user.role === "ADMIN"`；注册路由直接 `return 404`，账号创建、改密、重置 TOTP、重发恢复码全部由管理员 SSH 执行 `scripts/admin-recover-user.ts`，并在每种恢复后 `DELETE FROM sessions WHERE user_id=:id`；TOTP 本身按第 17 轮暂缓，但表结构预留 `totp_secret`/`totp_enabled` 与 8 个哈希恢复码。 | 9（ADR-005）、17、18、20（ADR-005）、22 | 第 18 轮的 `admin-create-user.ts` 与 `admin-reset-password.ts` 两个脚本被第 22 轮合并进 `admin-recover-user.ts`；TOTP 先暂缓后补恢复路径，不是推翻。 | 用户超过 5 人、出现外部成员，或需要分级管理员。 |
| 删除与回收 | 视频删除＝立刻 `fs.rmSync` 删 `/media/{videoId}`，行上置 `is_deleted=true` + `deleted_at`，30 天后月度 cron 执行 `DELETE FROM videos WHERE is_deleted = true AND deleted_at < NOW() - INTERVAL '30 days'`；外键按用户决定走级联：`comments`、`danmaku`、`video_likes`、`favorites`、`watch_history` 对 videos 为 `onDelete: Cascade`，`reports.videoId` 改可空并 `onDelete: SetNull`；隐藏只置 `is_hidden`、不动文件，feed/search 过滤且媒体路由 404 no-store；评论父节点有子回复用 tombstone（`is_deleted=true` + 内容占位），无子回复才硬删；B2 空间只由月度 `restic forget --prune` 回收。 | 13、15、18、22、24（第 3 问）、用户决定（级联） | 第 22 轮「The row remains in PostgreSQL for 30 days to keep child comments, audit records, and report references structurally intact」被级联删除取代——用户决定，不是模型裁决；第 18 轮「hidden 不等于 deleted」的区分保留。 | 法律或隐私要求视频清除时同步永久删除举报与审计记录。 |
| 隐藏与软删字段 | `videos` 增 `is_hidden Boolean @default(false)`，与 `status` 生命周期正交：status 只走 `processing` / `published` / `rejected` / `draft` / `failed`，软删另走 `is_deleted` + `deleted_at`；feed/search 一律 `is_hidden = false AND is_deleted = false AND status = 'published'`；隐藏或软删的视频媒体路由返回 404 且 `Cache-Control: no-store`。 | 18、22、26（第 5 问）、用户决定（404 实现口径） | 第 18 轮「sets status = 'HIDDEN' (or is_hidden = true)」被 `is_hidden` 单轨取代；第 26 轮代码里的 `403` + `X-Cindow-Auth: INVALID` 按实现口径改为 404。 | 需要区分「隐藏」与「下架申诉中」等多级审核态，或审核操作需要独立审计表。 |
| 索引与游标分页 | feed 用 `(createdAt DESC, id DESC)` 复合游标并建 `@@index([createdAt(sort: Desc), id(sort: Desc)])`，查询用 `select` 指定字段不用 `include`；搜索以相关度优先：`ORDER BY score DESC, "createdAt" DESC, id DESC`，平票由 `(createdAt DESC, id DESC)` 兜底，游标同时携带 `score`，过滤条件全放 WHERE（`v.is_hidden = false AND v.is_deleted = false AND v.status = 'published' AND v.visibility = 'public' AND (title ILIKE ... OR description ILIKE ...)`）；中文检索用 `pg_trgm` 的 GIN(title, description) + `ILIKE '%q%'`，不装 zhparser/pg_bigm；评论根节点按 `(created_at DESC, id DESC)`、回复按 `(created_at ASC, id ASC)` 各自游标；`root_id` 去留见第 2 节 B2。 | 13、16、22、26（第 7 问）、2026-11-15 按实现核对 | 第 13 轮「Rank by title substring match first」；2026-11-15 之前台账里「放弃匹配度、纯按 `(created_at, id)` 倒序」的写法作废。 | 记录数超过 5 万、单字搜索成为高频路径，或需要拼音/繁简/同义词。 |
| 错误响应体与响应头 | 所有 API 错误体统一 `{ error: { code, message } }`，状态码按 400 参数错、401 无会话、403 越权/签名问题、404 不存在、隐藏、软删或转码中、409 冲突、422 Zod/ffprobe 失败、500 未捕获、503 维护、507 磁盘满映射；Prisma P2002 翻成 409（email 冲突给 `EMAIL_EXISTS`，其他 `DUPLICATE_ENTRY`）；媒体 403 带 `X-Cindow-Auth: EXPIRED/INVALID` 且 `Cache-Control: no-store`；416 空 body + `Content-Range: bytes */TOTAL`。 | 6、7、12、14、16、20、21、26（第 5 问） | 第 16 轮「磁盘 >90% 用 503 Service Unavailable」被第 21 轮明确为 507（503 只留给维护/停机）；第 26 轮隐藏媒体返回 403 被实现口径改为 404。 | 对外提供 API，或要求 RFC 7807 `problem+json`。 |
| ADR 名单 | ADR 落在 `docs/adr/`，编号递增、只增不改，索引见 `docs/adr/README.md`：0001 数据库会话、0002 量化 HMAC 媒体签名 URL、0003 独立 worker 转码（预留未写）、0004 只增备份凭证（预留未写）、0005 关闭注册与防火墙边界（预留未写）、0006 模块化单体不拆服务、0007 仅 PostgreSQL 单 schema、0008 单机 VPS + Docker Compose 部署形态；数值参数仍移入 `src/lib/constants/media.ts` 不写进 ADR；不建 ADR-000。 | 9、11、14、18、20；2026-11-15 文档整理（补 0001/0002/0006/0007/0008 正文） | 第 18 轮「新增 ADR-000 架构宪法、共 ADR-000 到 ADR-005 六份」；第 11 轮「把 `B=3600`/`TTL=14400` 写进 ADR-002」；原「只保留 5 条 ADR」被扩为 8 个编号，其中 0003–0005 仍按原主题预留。 | 多地域部署、外部计算等根本架构变化，只能由维护者新增 ADR 并 supersede 旧条。 |
| 协作与单归属文件 | AI 可在本地建分支和 commit，但不得 push 或 merge；`prisma/migrations/**`、`package.json` 与锁文件、`docker-compose.yml`/`Dockerfile`/`Caddyfile`、`src/middleware.ts`、`.github/**`、`docs/adr/**` 为单归属，只有维护者在合并/部署前跑 `scripts/audit-pr.sh`（schema 用 `@prisma/internals` getDMMF 对 merge-base 审计）和 `scripts/audit-deploy.sh` 放行；`schema.prisma` 允许加法，重命名/改类型/删字段/可选转必填必须先合并到 main。 | 9、11、14、18、20、21、22 | 第 11 轮「CODEOWNERS + 分支保护即可强制」被第 14 轮改为单人仓库以本地 pre-push/合并闸门为准；第 11 轮「逐行 diff 正则」被第 14/20/21 轮改为 AST/getDMMF；第 11 轮保护清单漏 `.github/**`，第 14 轮补入。 | 恢复 CI 服务端状态检查，或增加第二维护者。 |
| 测试清单 | pre-push 只跑 30 秒内的高 ROI 集：`tsc --noEmit`、`prisma validate`、`scripts/audit-schema.mjs`、`vitest run tests/critical/`，其中 `tests/critical` 固定覆盖 range 解析与 416、HMAC 篡改/过期 403、转码状态机幂等、NOTIFY 频道常量契约；不做 Playwright/Cypress、组件快照、ORM CRUD 测试；seed 用 `scripts/generate-seeds.sh` 现场 ffmpeg 合成，不把原始视频提交到 Git。 | 9、15、17、20、21 | —（第 20 轮修正第 17 轮周检 SQL 的分号与转义，属实现修正）。 | 引入 CI，或线上回归无法被现有 4 类测试覆盖。 |
| 部署与回滚 | 部署顺序固定为 `git pull` → `pg_dump` 备份 → `docker compose build app` → `docker compose run --rm app npx prisma migrate deploy` → `docker compose up -d app`；迁移与代码按 Expand/Contract 分两次发布，回滚只回镜像不回数据库；首次上线改 DNS 前先验 `curl -H 'Host: ...' http://VPS_IP/` 返回 308，再验 `docker compose exec app curl 127.0.0.1:3000/api/auth/me` 返回 307/401。 | 3、9、13、17、20 | 第 17 轮「用外部 Host 头直接请求 `/api/auth/me` 判断 307/401」被第 20 轮拆成 Caddy 308 与容器内 307/401 两步。 | 引入 CI/CD、蓝绿或滚动部署。 |
| 前端性能与播放器 | feed TTFB ≤350 ms、LCP ≤1.8 s；watch TTFB ≤350 ms、LCP ≤2.2 s；首屏 JS 预算以 2026-11-15 实测共享基线为准：**154 KB gzip**（统计口径：Next 构建产物中每个页面都会加载的三块——React DOM 运行时 71 KB + Next 客户端运行时 44 KB + polyfill 39 KB，合计 499 KB 原始 / 154 KB gzip；不含路由私有 chunk，路由私有按实测 16–22 KB 另记）。验收用 `scripts/audit-perf.sh` 读 `.next` 原始字节与 `perf-baseline.json` 比对；feed 用 React Suspense + CSS skeleton（`loading.tsx`），不建未登录静态壳；播放器用 100% 自定义控件（`controls={false}`），弹幕按 `video.currentTime` 调度并把滚动时长按 `5s / playbackRate` 缩放，进度只存未缩放的 `currentTime`，弹幕用 DOM + `translate3d`（并发稳定 >150 再换 canvas），所有 `<Link prefetch={false}>` 仅 hover 100 ms 预取，feed 卡片用 `thumb.webp`、播放器 `poster` 用 `poster.webp`，`next/image` 关闭优化或 `unoptimized`，不做 i18n。 | 16、18、19、23、26（第 6 问）、2026-11-15 按实测校正 | 第 12/20 轮按 `cover.jpg` 找封面的做法被 `poster.webp`/`thumb.webp` 取代；第 19 轮「首屏 JS ≤120 KB gzip、watch JS ≤160 KB gzip」作废，与实测共享基线 154 KB 不符。 | 并发弹幕稳定超过 150，或引入 CDN/边缘渲染。 |
| 日志与周检 | 日志写 stdout 结构化 JSON（timestamp、level、requestId、method、path、status、durationMs、userId、clientIp），middleware 生成 `X-Request-Id` 并回显；Docker/Caddy 日志按 10 MB×3 轮转；每周用一条 ssh 命令查 `/media` 磁盘占用、`status='failed'` 视频数、sessions 行数，sessions >10 即清理过期会话。 | 13、16、17、20 | 第 17 轮周检 SQL「`... status = "FAILED" SELECT ...`」缺分号且引号错误，第 20 轮修正。 | 引入集中日志、外部监控，或需要审计留存。 |
| Next.js 缓存与上传后新鲜度 | 所有读 cookie/用户态的页面一律 `export const dynamic = 'force-dynamic'`，`unstable_cache` 只用于公开非个性化查询；上传后新鲜度用客户端 `FeedRefresher`：`window.addEventListener('focus', () => router.refresh())` 加 `new EventSource('/api/events/stream')` 监听 `video_completed` 后 `router.refresh()`；事件由 worker 成功时 `NOTIFY video_completed`、Next.js 用单条池外 `pg.Client` LISTEN 后内存多路复用推送；不再调 `revalidatePath('/')` 或 `revalidatePath('/studio')`。 | 16、22、24（第 4 问）、用户决定（即时刷新） | 第 22 轮「the background worker or completion handler calls `revalidatePath('/')` and `revalidatePath('/studio')`」被客户端刷新取代——用户决定，不是模型裁决。 | 同时重聚焦的活跃标签页多到打满连接池，或引入 CDN、ISR，或首页改为静态生成。 |
| 安全头与注入面 | CSP 由 Next middleware 按请求生成 nonce 后下发（`src/middleware.ts`；matcher 排除 `_next/static`、`_next/image`、`media`、`api`、`favicon.ico`，只管文档响应）：`default-src 'self'; script-src 'self' 'nonce-<每请求随机>' 'strict-dynamic'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://*.hdslb.com; media-src 'self' blob:; connect-src 'self'; object-src 'none'; frame-src 'self' https://player.bilibili.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`；Caddy 不再设置静态 CSP（两份策略会被浏览器取交集，反而拦掉 nonce 脚本），也不下发 `upgrade-insecure-requests`；评论/弹幕只作纯文本 React 子节点渲染，禁 SVG 上传，图片按 magic bytes 只收 JPEG/PNG/WebP，用户 URL 只允许 `http(s)://` 或 `/` 开头的站内绝对路径并过白名单正则，不用 `dangerouslySetInnerHTML`。 | 23（策略基线）、2026-11-15 按实现核对（新增 RSS 用的 `*.hdslb.com` 图片域与 B 站播放器 frame） | 第 23 轮「Caddy 对所有响应发静态 CSP：…`script-src 'self' 'unsafe-inline'`…」——与实现不符，已作废：`script-src` 现为 nonce + `strict-dynamic`，静态 CSP 由 middleware 取代。 | 增加第三方脚本、外部嵌入或公开富媒体；`style-src` 去 `'unsafe-inline'` 的方案见第 4 节。 |
| 证书与站点暴露 | 用 Caddy 自动 Let's Encrypt + HTTP-01，证书到期由外部合成探针负责（见「可用性监控的分工」行），不再单独跑本地证书检查；只有 80 端口被主机商封锁时才切 DNS-01；全站发 `X-Robots-Tag: noindex, nofollow`，Caddy 对裸 IP 的 `:80, :443` 直接 `abort`，并接受域名会经 CT 日志公开。 | 23、36（第 6 问）、37（第 3 问） | 第 23 轮「每周从管理机用 `openssl s_client` 检查证书剩余 <14 天即告警」被第 36/37 轮的外部探针分工取代。 | 换到封锁 80 端口的主机商，或购买通配符证书。 |
| 媒体 URL 泄漏与日志脱敏 | Caddy access log 用 `format filter` 把 `uri` 的 query 替换为 `[REDACTED]`，watch 页面发 `Referrer-Policy: no-referrer`，应用错误处理不打印完整请求 URI。 | 23 | — | 接入外部日志分析平台。 |
| PostgreSQL 升级 | 16.x 小版本直接改 `image` tag 重启；16.x→17.x 等大版本必须先 `pg_dump -Fc` 到 `pre_upgrade_$(date +%F).dump`，再在干净卷上恢复，绝不把 `postgres:17` 指向 16 的数据目录。 | 23 | — | 跨大版本升级或改用托管数据库；`pg_upgrade` 是否可用见第 4 节。 |
| 跨设备播放进度冲突 | 冲突以 `updated_at` 较新者为准，后写覆盖：只有更晚的 `updated_at` 才写入/覆盖 `watch_history` 的 `progressSec`，不取最大进度。 | 第 32 轮第 1 问 + 用户 2026-11-11 裁决 | 「按最大进度保留」 | 旧设备后写把已看进度改回，真实发生过一次时。 |
| 可用性监控的分工 | 本地 cron 管磁盘、内存、worker 停摆与 PG 连通；外部免费合成探针（UptimeRobot 或 Better Stack，3 分钟一次、连续两次失败告警）只管整机可达性与证书到期，探测目标为不查数据库的 `/healthz`，返回 200 与 commit sha。 | 第 36 轮第 6 问、第 37 轮第 3 问，用户 2026-11-11 裁决 | 「只跑本地 cron 并拒绝一切外部监控」与「本地 5 分钟一轮也能抓两分钟中断」 | 外部探针服务停服、或单月误报超过三次。 |
| 隐藏与下架的动作者 | `is_unlisted` 由上传者自设，语义是作者把自己的片子从列表收起；`is_hidden` 仅 ADMIN 可写，语义是下架，不新增第四个字段；`is_hidden` 不进入 `/studio` 的过滤条件，作者在工作室仍可见并显示已下架标记。 | 第 31 轮第 7 问、第 38 轮第 1 问与第 6 问，用户 2026-11-11 裁决 | 「上传者也可写 `is_hidden`」「版权素材下架与作者自设共用同一字段且不区分动作者」 | 出现第三方角色需要下架能力，或作者需要自行彻底下架时。 |
| 会话寿命与 cookie 的同步 | 保留 30 天滑动续期，但续期的那次响应必须同时重发 `Set-Cookie` 并把 `Max-Age` 推后，续期节流 24 小时。 | 第 44 轮第 3 问与第 5 问，用户 2026-11-11 裁决 | 「服务端滑动续期但 cookie 固定 30 天 `Max-Age`」 | 出现连续 30 天访问仍被要求重新登录，或续期写入过于频繁。 |
| staging 目录的清理 | 平时按 24 小时清理，磁盘到 85% 时降为 2 小时。 | 第 43 轮第 4 问、第 42 轮第 6 问，用户 2026-11-11 裁决 | 「一律 2 小时」与「磁盘满时全清 `staging/*`」 | 正常水位下出现续传失败，或磁盘告警频繁触发时。 |
| 删号与删片的区别 | 删号 = 内容留下、身份抹掉，公开内容转到一个墓碑账号并显示为已注销用户；作者主动删除某个视频仍按软删 30 天后硬删处理，两者不共用一条规则。 | 第 43 轮第 6 问、第 44 轮第 7 问、第 38 轮第 4 问，用户 2026-11-11 裁决 | 「删号后视频一并 30 天硬删」与「删号与删片套同一条保留规则」 | 出现要求彻底抹除内容的删除请求时。 |
| 原始文件 `original.mp4` 的保留 | 转码完成后保留原片，不立即删除；只有在磁盘紧张且原片超过 90 天时才按批清理。 | 第 51 轮第 7 问、第 46 轮第 1 问、第 47 轮第 6 问，用户 2026-11-11 裁决 | 「转码完成即删原片」与「账单翻倍时只保留 720p」 | 媒体分区连续两周超过 85%，或原片目录单独超过 20 GB 时。 |
| 480p 档的存废 | 保留 720p 与 480p 双档，不因成本砍掉 480p；慢链路降档与省流量的落点是 480p。 | 第 51 轮第 7 问、第 46 轮第 7 问、第 43 轮第 1 问，用户 2026-11-11 裁决 | 「账单翻倍时停掉 480p 档」 | 480p 的播放占比连续三个月低于 3% 时。 |
| 用户行在删号后的形态 | 用户行只软删、永不物理删除：保留 `is_deleted`、原文邮箱、`upload_strikes`、`can_upload`；删号时清空会话、观看历史、收藏、通知、TOTP 等私有子表，公开内容的 `user_id` 转墓碑账号。邮箱唯一性由 `WHERE is_deleted = false` 的部分唯一索引保证。 | 第 47 轮第 4 问、第 48 轮第 2 问、第 52 轮第 6 问，用户 2026-11-11 裁决 | 「删号即物理删除用户行、只把公开内容转墓碑」与「硬删私有记录后举报记录仍可指向不存在的用户」 | 出现法律或平台要求必须彻底抹除个人数据的情形时。 |
| `is_hidden` 与 `is_unlisted` 的归属 | `is_hidden` 仅管理员可写、用于平台下架；作者自己的隐藏需求一律用 `is_unlisted`；两者不得互相复用。 | 第 38 轮第 1 问与第 6 问、第 52 轮第 3 问，用户 2026-11-11 裁决 | 「管理员把 `is_hidden` 置真即在全站隐藏，且该布尔同时承载作者隐藏意图」 | 需要区分下架原因（版权、违规、作者请求）并分别统计时。 |
| 会话密钥随数据库一并迁移 | 换机或换域时，`AUTH_SECRET` 必须与数据库同一批次迁移，并写进迁移脚本的前置检查；缺这项时迁移脚本必须直接中止。 | 第 54 轮第 6 问漏项、第 9 轮会话模型裁决 | 「复制数据库即可无缝保留登录」 | 引入多实例部署、需要按实例区分密钥时。 |
| 媒体目录的根与命名 | 媒体目录根固定为 `/var/data/cindow/media/`，其下一级为视频主键目录，主键即 CUID；文档与脚本统一写作 `{videoId}`，不再出现 `{cuid}` 写法。 | 第 47 轮第 1 问、第 54 轮第 4 问 | 「目录名写作 `{cuid}` 与 `{videoId}` 两种并存」 | 引入多租户或分片存储、需要加入前缀层级时。 |
| 迁移演练的验活判据 | 演练一律探测返回 200 的健康端点，不得使用未登录会返回 401 的鉴权端点；判定只看 HTTP 状态码，不加 `-f` 去赌退出码。 | 第 54 轮第 7 问、第 37 轮第 3 问、既有 `/healthz` 约定 | 「用 `curl -fsS /api/auth/me` 判演练成功」 | 健康端点改为需要鉴权或引入多端点分级检查时。 |
| 签名载荷纳入媒体版本号 | `Video` 增加 `media_version`，换源或重转码时加一；媒体签名载荷改为视频 id + 过期时间 + 版本号，版本一变旧签名立即失效，不必等 TTL。 | 第 58 轮第 2 问 | 「签名载荷只含视频 id 与过期时间」 | 签名需支持单清晰度独立失效，或需要多版本并存投放时。 |
| 作者可编辑的字段白名单 | 作者可改标题、简介、封面与 `is_unlisted`；`is_hidden` 只由管理员写入，作者无权翻转；`media_version`、`id`、`user_id`、`created_at` 永不通过编辑接口变更。 | 第 58 轮第 1 问、第 52 轮第 5 问与第 6 问、既有 `is_hidden` 归属裁决 | 「编辑接口允许作者修改 `is_hidden`」 | 平台下架改为可申诉的软状态、需要作者自行恢复时。 |
| 编辑历史的存放与留存 | 同一件事只保留一处真源：`AuditLog` 记安全与治理动作，视频元数据版本记在编辑历史里，两者不重复记录同一次修改；编辑历史按最近 5 次保留。 | 第 58 轮第 5 问、第 52 轮第 7 问、第 56 轮第 3 问 | 「审计日志与编辑历史并存且各留 indefinite 的删除审计」 | 出现需要按时间线还原单条视频全部变更的纠纷时。 |
| 热榜的存废 | 不做热榜。首页、列表按 `(created_at, id)` 倒序；搜索结果按相关度优先，平票再按 `(created_at, id)` 倒序（见「索引与游标分页」行）；标签只作为筛选条件，不做命中置顶或二次排序；如担心旧片沉底，以单个「随机看一条」入口替代，不引入权重。 | 第 40 轮第 3 问与第 4 问、第 48 轮第 5 问、第 64 轮第 1 问与第 2 问，用户 2026-11-11 裁决 | 「热度公式 gravity 排序」「标签命中置顶」「为热榜单独优化五千条规模下的查询与索引」 | 实际出现「找不到旧片」的重复抱怨，或播放分布明显集中到少数几条时。 |
| 上传协议阈值修订 | 分块大小固定 8 MB，`X-Total-Chunks` 不再由客户端自选，必须等于 `ceil(fileSize / 8MB)`，单片尺寸非末片必须是 8 MB、末片必须是余量；其余分片一律 400。磁盘占用 ≥85% 即对 chunk 前置返 507（与 staging 清扫线同阈值），不再保留 85%–89% 的「只清不拒」区间；单用户同时进行中上传 ≤3 个、staging 总量 ≤2 GB；`uploadId` 至少 16 位。 | 安全审查（本轮），承接「上传协议与磁盘阈值」行 | 「5 MB/块」；「≥90% 才对 chunk 返 507、85%–89% 只清不拒」；「`totalChunks` 由客户端自报、仅校验范围」 | 前端需要用 4 MB / 16 MB 等其它块大小，或需要按客户端带宽自适应分片时（届时要让块大小进入请求头并同样参与推导校验）。 |
| 数据库只保留 PostgreSQL 一套 schema | `prisma/schema.prisma` 只保留 `provider = "postgresql"`，时间列统一 `@db.Timestamptz(3)`；不再维护 SQLite 分支或平行 schema。结构真源是 `prisma/migrations/` 里的 PostgreSQL baseline（`20261115120000_baseline`），本地开发用根目录 `docker-compose.yml` 起 PG，`docker compose up -d db` + `npx prisma migrate deploy` 即可用。放弃 SQLite 的代价：本地开发必须先起容器，否则连 `prisma generate`/查询都跑不了；换机或新 clone 多一步迁移。 | 第 65 轮用户 2026-11-15 裁决；承接第 54 轮第 4 问与第 58 轮 schema 议题 | 「本地固定 SQLite、生产 PostgreSQL 双 schema 并存」；「结构变更只写 `docs/migrations-pending.md`、不生成 `prisma/migrations`」；「`db/schema.postgres.sql` 的 snake_case/uuid 草案作为生产目标」 | 本地开发必须起容器的成本变得不可接受（例如需要离线改代码，或机器跑不动 Docker）时。 |

## 2. 待裁决

> 只剩四处真正的两种说法。已收口的项已移入第 1 节；模型收口时自留的矛盾不在本节，见第 3 节。以下均不替它们选边。

### B1. `viewCount` 是否保留冗余列

- 第 1 轮：「Drop the redundant columns and calculate on the fly.」（条目名「Redundant counts and root_id」）
- 第 5 轮：「Drop the redundant counter columns; calculate counts dynamically at read time.」
- 第 22 轮：「Update view counters via atomic SQL increment calls outside transactions.」
- 待定：`viewCount` 保留并原子自增（第 22 轮），还是实时 COUNT（第 1/5 轮）。点赞已按第 24 轮保留 `likeCount` 自增，浏览计数没有同步裁决。

### B2. `comments.root_id` 保留还是删除

- 第 1 轮条目「Redundant counts and root_id」要求删除 `root_id`。
- 第 13 轮：「Compute reply counts via live indexed count (SELECT COUNT(*) FROM comments WHERE root_id = :id) rather than maintaining denormalized counter columns.」该查询依赖 `root_id` 存在。
- 待定：删除 `root_id` 改用递归查询，还是保留 `root_id` 并建索引。这直接决定 schema 与评论分页写法。

### B3. 应用层渐进延迟是否实现

- 第 13 轮：「Do not implement hard lockouts. Instead, apply progressive delay...」
- 第 20 轮：「internal Next.js application-layer progressive delay remains deferred.」
- 第 24 轮只裁决 Caddy 三档阈值与 `{remote_host}`，没有重提应用层延迟。
- 待定：在 login 路由实现渐进延迟（第 13 轮），还是继续只靠 Caddy 5 次/分钟 + fail2ban（第 20/24 轮）。

### B4. `/healthz` 是轻量存活探针还是全量就绪探针

- 第 36 轮第 6 问、第 37 轮第 3 问裁决：外部合成探针打不查数据库的 `/healthz`，返回 200 与 commit sha，即**轻量存活探针**。
- 当前实现相反：`src/app/healthz/route.ts` 会检查数据库、磁盘与队列，异常时返回 503，响应体没有 commit sha，即**全量就绪探针**。两者不是实现细节差异，后果不同：
  - 轻量存活探针（不查任何依赖）：响应快，不会被数据库/磁盘故障拖成重启循环；但只能证明 Node 进程还活着，依赖真的坏了仍返回 200，会把故障掩盖到用户侧才暴露。
  - 全量就绪探针（查数据库/磁盘/队列）：依赖故障能立刻从探针看出来；但探活耗时变长，依赖抖动时容器会被反复重启，可能把局部故障放大成整机不可用。
- 待定（2026-11-15 记录）：是拆成 `/healthz` 轻量存活 + `/readyz` 全量就绪两个端点，还是只保留一个并明确选轻量或全量；选定前不按任何一边改代码。

## 3. 已知遗留风险

> 以下事项在某一轮已收口，但同一轮或后续轮的写法互相矛盾，不能按「已解决」执行。一句一条。

- 媒体视频流已改为 `private, no-cache, no-transform`，隐藏/软删在下次请求即生效；封面仍有 `min(86400s, 签名剩余寿命)` 的私缓存，剩余寿命内可能继续显示旧图，属有意保留的代价。
- 第 24 轮 B2 的 fallback 分支用不带 `--duration` 的 `b2 create-key`，产出无过期时间的永久 key；进程被 SIGKILL 时 `trap` 不执行，key 会残留到手工删除。
- 「≥90% 返 507 保留 staging 可续传」与同轮「≥85% 清扫 `-mmin +120` 的 staging」叠加：磁盘持续 ≥90% 超过 2 小时的会话仍会被清掉，续传变 404。
- 第 24 轮恢复校验同时写「`users` 与 `_prisma_migrations` 精确相等」和「全表 `>=` 基线」，脚本实际只执行 `>=`，精确相等这条没有实现。
- 第 26 轮隐藏媒体的代码写 `403` + `X-Cindow-Auth: INVALID`，与本台账采用的 404 实现口径不一致；若代码先按 403 落地，前端会把审核下架误判成签名过期。
- 跨设备播放进度取「最近更新」（`updated_at` 较新者覆盖）：旧设备后写会把已看进度改回较小值，属已接受的代价，不是缺陷。
- 整机不可达只能靠外部探针发现，该探针的可用性不由我们控制，最坏发现时间为 6 分钟。
- 用户行永不物理删除意味着邮箱等个人数据长期留存，属于为可追责性接受的代价。
- 媒体体量在文档中并存 20–40 GB、100 GB、150 GB 三个口径，分别对应「当前实际占用」「预算测算场景」「切对象存储触发点」，落地前必须先测出真实占用再统一。
- 标题模糊搜索仍需要 `pg_trgm` 表达式索引，索引保留但排序不再按匹配度；若日后误按相似度排序，会同时破坏游标稳定性与索引命中。

## 4. 仍未回答

以下 12 题在第 1–26 轮笔记里没有可落地结论；第 25、27 轮的提问没有对应 `notes-gemini-answer-*.md`，按题面登记。

### 第 25 轮六问

- **restic 仓库密码**：仓库口令如何生成、存放、丢失后如何恢复，没有一轮回答。
- **磁盘写满时 PostgreSQL 的行为**：数据目录写满后 PG 的写入失败、只读或崩溃表现与处置，没有一轮回答。
- **`pg_upgrade`**：第 23 轮只裁决 dump/restore 路径，`pg_upgrade` 是否允许使用未裁决。
- **CSP 的 `style-src` 去掉 `'unsafe-inline'`**：`script-src` 已改由 middleware 按请求 nonce + `strict-dynamic` 下发（2026-11-15 核对，见第 1 节「安全头与注入面」）；`style-src` 仍保留 `'unsafe-inline'`（Next 与 Tailwind 会注入内联样式），如何去掉（hash 或改注入方式）未裁决。
- **时区**：数据库、容器、日志、前端展示统一用哪个时区未裁决。
- **容器重启后的状态恢复**：worker/sweeper 重启后如何续跑未完成转码、如何清理半成品目录未裁决。

### 第 27 轮六问

- **优雅重启**：app/worker 收到 SIGTERM 时如何排空在途请求与转码任务，未裁决。
- **B2 账号级故障的第二副本**：B2 账号被封或整区不可用时的异地第二副本，未裁决。
- **iPhone 上的全屏路径**：iOS Safari 自定义控件播放器的全屏实现路径，未裁决。
- **依赖补丁节奏**：Node/Prisma/依赖的安全补丁更新节奏，未裁决（第 23 轮只覆盖 PostgreSQL）。
- **时钟漂移**：VPS 时钟漂移对 HMAC `expires`、会话与 cron 的影响与对时方案，未裁决。
- **数据导出路径**：用户数据导出（账号、评论、观看记录）的格式与入口，未裁决。

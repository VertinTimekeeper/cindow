# 第二轮安全审查（增量）

- 审查对象：`/Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08`，HEAD = `a804e60`（另有大量未提交改动，均按工作区现状审查）
- 审查日期：2026-11-15
- 审查方式：只读代码审计 + 只读数据库查询（`SELECT`）。未修改任何源码、迁移、配置；未执行任何 `git` 写操作；未运行会写入数据的攻击验证。
- 覆盖范围（本轮增量）：点赞/投币、通知、弹幕、评论删除与 tombstone、删除清理脚本、数据导出、搜索与标签筛选。
- 不在本轮范围：上传分片、媒体签名、MFA、CSP（第一轮已覆盖，本轮只在需要对照时引用其结论，不重复审计）。

结论口径说明：本文把「可证实」与「理论风险」分开列。可证实 = 代码路径确定、且有明确的触发者与前置条件；理论风险 = 需要额外的未来改动或极端条件才成立，**不计入漏洞数量**，集中放在 §8。

---

## 1. 结论摘要

### 最关键的三个问题

**① 清理脚本按 URL 反推媒体目录，会把「共享目录」整块删掉（可证实，不可逆）**
`purgeExpiredVideos` 从 `coverUrl` / `VideoSource.url` 解析出媒体目录名后直接 `rename` + `rm -rf`（[purge.ts:468-513](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/purge.ts#L468-L513)），没有检查同一目录是否仍被其他未删除视频引用。种子数据把 50 条视频循环映射到 6 个目录（[seed.ts:46](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/prisma/seed.ts#L46)、[seed.ts:146](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/prisma/seed.ts#L146)），只读查询实测：

| 媒体目录 | 引用它的视频数 |
| --- | --- |
| `seed-01` | 8 |
| `seed-02` | 7 |
| `seed-03` | 7 |
| `seed-04` | 7 |
| `seed-05` | 7 |
| `seed-06` | 7 |

即：任意作者删掉一条种子视频，30 天后跑一次 `media:purge --apply`，会连带删掉另外 6–7 条**未删除**视频的封面与原片，且进入回收目录后立即 `rm`，无法回滚。

**② 评论回复列表无上限，且评论没有应用层限流；通知去重对评论完全失效（可证实）**
`listVideoComments` 取 50 条根评论时把每条根评论的 `replies` 全量 `include`（[comments.ts:65-71](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/comments.ts#L65-L71)），回复数没有上限；`POST /api/comments` 也没有任何频率限制（[comments/route.ts:36-87](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/app/api/comments/route.ts#L36-L87)）。同时通知去重键把 `commentId` 拼进 key（[notifications.ts:35-43](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/notifications.ts#L35-L43)），每条新评论都是新 key，于是「5 分钟窗口去重」对评论一条都不生效：一个用户可以把受害者的通知列表刷满，也可以把某条根评论灌成几千条回复，让每个打开该视频页的人（含 SSR）一次性拉回全部回复。

**③ `private` 可见性只在页面与播放凭证上校验，评论 / 弹幕 / 点赞 / 投币四个接口全部漏校验（可证实，需知道 id）**
[token/route.ts:41-43](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/app/api/videos/[id]/token/route.ts#L41-L43) 与 [watch/[id]/page.tsx:89](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/app/watch/[id]/page.tsx#L89) 都拦了 `private`，但 `findCommentableVideo`（[comments/route.ts:12-17](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/app/api/comments/route.ts#L12-L17)）、`findPlayableVideo`（[danmaku/route.ts:42-47](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/app/api/danmaku/route.ts#L42-L47)）、点赞与投币的 `resolveVideo`（两者都只用 `VISIBLE_VIDEO`，[personal.ts:24-29](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/personal.ts#L24-L29) 不含 `visibility`）都没有这层判断。任何登录用户只要拿到私有视频 id，就能读它的评论与弹幕、对它点赞投币，并用 404/200 判断它是否存在。

### 是否阻塞上线

**结论：不阻塞「构建与上线」，但阻塞「开启 `media:purge --apply`」。**

- 本轮没有发现未授权就能触发的远程代码执行、SQL 注入、越权读取他人私有数据（普通用户之间）、或凭据泄露。第一轮的四块（分片、媒体签名、MFA、CSP）在增量改动里也没有被回退。
- ① 的性质是「一旦执行就可能破坏生产数据」，而且触发门槛极低（作者删自己的稿件 → 30 天后任何人跑一次清理）。如果生产环境跑过 `scripts/make-sample-media.sh` + `prisma/seed.ts`（`npm run setup` 就是这么做的），必须先修 ① 再考虑启用清理任务。
- ② 是滥用/可用性问题，可在上线后修，但建议至少先给 `replies` 加 `take` 上限（一处改动即可消除单请求放大）。
- ③ 属越权，但当前没有任何产品入口能把稿件设成 `private`（只有 seed 与手工改库会写），因此列在「上线后尽快修」，不构成上线阻塞。

---

## 2. 点赞 / 投币

### 2.1 并发、超投、余额原子性：已核实正确（非漏洞）

对 [engagement.ts:90-130](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/engagement.ts#L90-L130) 逐条核对：

- 额度推进用 `INSERT ... ON CONFLICT ("userId","videoId") DO UPDATE ... WHERE "Coin"."amount" + n <= 2 RETURNING`。在 PostgreSQL Read Committed 下，冲突行被并发事务更新时会在拿到行锁后对**新版本**重算 `WHERE`（EvalPlanQual），因此「读到的额度」不会陈旧，累计上限 2 无法被并发击穿。
- 余额扣减 `UPDATE "User" SET coin_balance = coin_balance - n WHERE coin_balance >= n` 把判断放进 `WHERE`，并发下同样重算，不会出现负余额。
- 任一步返回 0 行即抛错，整个交互式事务回滚（含第 1 步已写入的 `Coin.amount`），不会出现「扣了币没记到视频」或「记了币没扣余额」。
- 计数冗余（`Video.coinCount`）与 `Coin.amount`、余额在同一事务内更新，三处不会分叉。
- 点赞路径用 `createMany({skipDuplicates:true})` + 「只有 `count>0` 才 +1」，`unlike` 用条件 `likeCount > 0` 兜底，不会负数。
- 测试已覆盖并发：[engagement-like-coin.test.ts:147](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/tests/critical/engagement-like-coin.test.ts#L147)、[:226](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/tests/critical/engagement-like-coin.test.ts#L226)。

### 2.2 越权：已核实正确（非漏洞）

两条路由的写入用户恒为 `viewer.id`，`videoId` 只来自路径，不接受请求体里的 `userId`；`amount` 被限制为 1–2 的整数（[coin/route.ts:42-46](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/app/api/videos/[id]/coin/route.ts#L42-L46)）。不存在「替别人投币 / 替别人点赞」的入口。

### 2.3 发现：私有视频可被点赞、投币（同 §4.1，合并处置）

### 2.4 低优先级观察：注销账号时 `Coin` 行未清理

- 位置：[account-lifecycle.ts:145-152](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/account-lifecycle.ts#L145-L152)
- 说明：注销时清了 `session / WatchHistory / Favorite / VideoLike / WatchLater / Notification`，唯独没有 `coin.deleteMany`。账号行软删后仍保留 `username`，于是「谁给哪个视频投过币」这条关系在库里仍可关联到原用户名。
- 可利用性：无外部接口能读到这些行（导出接口对已注销账号直接 401），只有拿到数据库或运维脚本的人能看到。属数据生命周期不一致，不是越权漏洞。
- 最小修复：在该事务里补一行 `await tx.coin.deleteMany({ where: { userId: user.id } });`（若产品上要保留投币台账，则改为在文档里显式声明保留，并在查询侧一律不 join 用户身份）。

---

## 3. 通知

### 3.1 越权读他人通知：已核实不存在（非漏洞）

`listNotifications` / `countUnreadNotifications` / `markAllNotificationsRead` 全部以 `recipientId` 过滤，`recipientId` 恒取会话（[notifications.ts:210-226](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/notifications.ts#L210-L226)、[:88-115](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/notifications.ts#L88-L115)）。单条已读用 `updateMany({ where: { id, recipientId } })`，命中不到时再按 `(id, recipientId)` 查一次，别人的通知与不存在的通知都返回 404，不泄露存在性。测试覆盖：[notifications.test.ts:135-195](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/tests/critical/notifications.test.ts#L135-L195)。

### 3.2 `dedupeKey` 是否可控：已核实不可控（非漏洞）

`buildNotificationDedupeKey` 的五个片段全部来自服务端：`type` 是代码里的字面量枚举，`recipientId/actorId` 来自会话与 `Video.authorId`，`object` 来自数据库写入后拿到的 `created.id` 或路径里的 `videoId`，`bucket` 是服务端时间。请求体里没有任何字段能进入 key，因此**不存在「构造 key 抑制他人通知」的路径**。唯一索引在库上（[migration.sql](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/prisma/migrations/20261115220000_notifications/migration.sql) `Notification_dedupe_key_key`），并发重复提交由 `skipDuplicates` 吃掉。

### 3.3 发现 N-1：通知对「评论」完全不去重，可被刷屏（可证实，中）

- 位置：[notifications.ts:35-43](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/notifications.ts#L35-L43) + [comments/route.ts:78-84](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/app/api/comments/route.ts#L78-L84)
- 机制：`object` 优先取 `commentId`，而评论路径每次都是新评论的 id，因此 `buildNotificationDedupeKey` 每条都不同，唯一索引永远不冲突。「同一触发者 5 分钟内只落一行」只对 LIKE / FOLLOW 生效。
- 可利用性：任一登录用户，对任意一条已发布视频连续发表评论即可；需要先通过登录。代理层限流为 `/api/*` 每 IP 120 次/分钟（[Caddyfile:54-60](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/Caddyfile#L54-L60)），所以单 IP 上限约 120 条/分钟 ≈ 7200 条/小时。
- 影响：受害者通知列表被同一人的评论刷满；通知没有「批量删除」能力（只有全部标已读），被刷之后只能一条条读。同时每条评论都会让 `Video.commentCount` +1。
- 最小修复：把 COMMENT 的去重对象从 `commentId` 改为 `videoId`（即 key 里不出现 `commentId`），保留 `commentId` 仅作为跳转目标；或按 `(actor, recipient, video, type)` 加「10 分钟内最多 N 条」的 DB 计数限流。二者取其一即可，不要同时上。

### 3.4 通知内容 XSS：已核实不存在（非漏洞）

- `NotificationList` 里 `actor.displayName`、`video.title`、`comment.snippet` 全部作为 React 文本子节点渲染（[NotificationList.tsx:33-63](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/components/notifications/NotificationList.tsx#L33-L63)），React 自动转义；`snippet` 是后端 `slice(0,80)` 得到的纯文本（[notifications.ts:160-202](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/notifications.ts#L160-L202)）。
- 全仓 `dangerouslySetInnerHTML` 只有 5 处（grep 结果）：`layout.tsx` 的主题脚本（常量）、`IconSprite`（常量）、`LegalDoc`（构建期 Markdown）、`watch/[id]` 的 JSON-LD、无一处承载用户输入。JSON-LD 另有 `\u003c` 转义（[seo.ts:106-111](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/seo.ts#L106-L111)）。
- 备注（非漏洞）：`snippet` 用 UTF-16 `slice` 截断，可能切断 emoji 代理对，只造成显示成替换字符，不构成安全问题。

---

## 4. 弹幕

### 4.1 发现 N-2（与 §2.3 同一根因）：私有视频的弹幕可读写

- 位置：[danmaku/route.ts:42-47](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/app/api/danmaku/route.ts#L42-L47) 的 `findPlayableVideo` 只校验 `status/isHidden/isDeleted`，未校验 `visibility`；[comments/route.ts:12-17](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/app/api/comments/route.ts#L12-L17)、[like/route.ts:12-17](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/app/api/videos/[id]/like/route.ts#L12-L17)、[coin/route.ts:17-22](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/app/api/videos/[id]/coin/route.ts#L17-L22) 同。
- 对照：`token` 路由与 watch 页都有 `visibility === "private"` 判断，说明这是遗漏而不是设计。
- 可利用性：任一登录用户 + 知道目标 `videoId`（cuid 不可枚举，但会出现在分享链接、通知 `href`、导出包、作者截图里）。
- 影响：读取私有视频下的评论/弹幕（含其他用户昵称与内容）、向私有视频写入弹幕或点赞投币、通过 200/404 探测该 id 是否存在。**不能**取到播放地址，私有视频本体不泄露。
- 最小修复：给这四处 `resolve*` 统一加一个条件，例如
  `AND (v.visibility <> 'private' OR v."authorId" = $viewerId OR $role = 'ADMIN')`；
  或在 `lib/personal.ts` 里加一个接收 viewer 的 `visibleVideoWhere(viewer)`，四个入口共用，避免再次漂移。
- 附带（低）：[watch/[id]/page.tsx:40-44](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/app/watch/[id]/page.tsx#L40-L44) 的 `generateMetadata` 不判断 `visibility`，私有视频的 404 响应头里仍可能带真实标题/简介的 OG 元数据。修上面那条时一并给 `getVideoDetail` 传 viewer 即可。

### 4.2 内容注入：已核实不存在（非漏洞）

- 服务端：`content` 只做长度（50 码点）、时间点、色值白名单、模式白名单校验（[danmaku/route.ts:93-114](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/app/api/danmaku/route.ts#L93-L114)），`color` 不在色板内回落 `#ffffff`（[danmaku.ts:46-50](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/danmaku.ts#L46-L50)），`mode` 回落 `scroll`。
- 渲染：`DanmakuLayer` 用 `document.createElement("span")` + `span.textContent = item.content`（[DanmakuLayer.tsx:116-127](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/components/danmaku/DanmakuLayer.tsx#L116-L127)），不经 HTML 解析；`color` 只落到 `style.color`，即使库里有脏数据也只能是 CSS 值，不能执行脚本。

### 4.3 频率刷屏：限定条件下的并发绕过（可证实但影响有限，低）

- 位置：[danmaku/route.ts:116-134](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/app/api/danmaku/route.ts#L116-L134)
- 机制：先 `count` 最近 2 秒/1 分钟，再 `create`，是典型的 check-then-act。N 个并发请求可以同时读到 `burstCount = 0`，于是全部写入。
- 影响边界：分钟上限 20 本身也会被并发一起绕过，但外层还有代理的 120 次/分钟/IP，所以最坏约 120 条/分钟，且需要同一账号并发打点。对比 §3.3，收益很小。
- 最小修复（若要与点赞/评论一起治理）：改成与 `writeWatchProgress` 同风格的「一条语句判额度」——例如对 `(userId, date_trunc('minute', now()))` 建一张计数表并 `INSERT ... ON CONFLICT DO UPDATE ... WHERE count < 20 RETURNING`。不建议为了这一条引入新表；更划算的是把限流做成一个共用的 DB 计数工具，一次覆盖评论/弹幕/点赞。

### 4.4 时间点越界：有兜底（非漏洞，附一处边角）

- `timeSec` 必须 `>= 0` 且 `<= 86400`，且当 `durationSec > 0` 时再校验 `<= durationSec + 0.5`（[danmaku/route.ts:102-114](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/app/api/danmaku/route.ts#L102-L114)）。
- 边角：`durationSec === 0`（转码产物没写时长）时，只受 86400 秒兜底，可以写入远超实际片长的弹幕。它们不会让播放器出问题（渲染层有 `DANMAKU_MAX_PER_TICK`、24 条在屏上限、轨道避让），只是永远不出现。是否拒绝取决于产品口径，不算安全缺陷。
- 拉取侧窗口上限 60 秒 / 500 条（[danmaku.ts:9-13](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/danmaku.ts#L9-L13)），不会一次拉全片；watch 页的 `take: 2000` 是首屏预载，有明确上界。

---

## 5. 评论删除与 tombstone

### 5.1 越权删除：已核实正确（非漏洞）

- 作者入口 `via: "self"` 只比对 `comment.userId === actorId`（[comments.ts:107](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/comments.ts#L107)）；管理员入口 `requireAdmin()` + `via: "admin"`（[admin/comments/[id]/route.ts:19-36](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/app/api/admin/comments/[id]/route.ts#L19-L36)），两条链路在路由层就分开了，作者入口不会被 ADMIN 角色放大成「可删任何人」。
- 测试覆盖：[comments-delete.test.ts:198](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/tests/critical/comments-delete.test.ts#L198)。

### 5.2 `commentCount` 变负：已核实不可能（非漏洞）

所有减法都是条件更新 `where: { commentCount: { gt: 0 } }`（[comments.ts:132-135](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/comments.ts#L132-L135)），且「已删除」分支用 `updateMany where deletedAt: null`、硬删分支用 `deleteMany where deletedAt: null`，并发重复删除只有一笔拿到 `count > 0`，计数不会重复扣。

### 5.3 发现 C-1：count → 硬删之间的竞态会级联删掉他人回复（可证实，需精确时序，中低）

- 位置：[comments.ts:110-117](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/comments.ts#L110-L117)
- 机制：`replyCount = count(parentId = id)` 与 `deleteMany(id)` 是两条语句。若在两者之间有人成功插入了一条回复并提交，则硬删父行时，`Comment.parentId` 上的 `ON DELETE CASCADE`（[schema.prisma:190](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/prisma/schema.prisma#L190)，迁移 [migration.sql:263](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/prisma/migrations/20261115120000_baseline/migration.sql#L263)）会把这条新回复一起删掉。随后 `commentCount` 只减 1，而实际少了两行（父 + 刚被级联的子）。
- 可利用性：需要与「插入回复」精确竞速；攻击者可以是任何能回复的人（配合反复删除/恢复不可行，但可以脚本化高频试）。实际后果是**自己的回复被静默删除**，所以更像数据完整性事故而不是攻击者获利。
- 影响：他人回复无审计地永久消失；`commentCount` 从此偏高 1（只会偏高，不会为负），列表条数与计数长期对不上。
- 最小修复：把「无子回复才硬删」压成一条条件语句（与 `purgeExpiredCommentTombstones` 的写法一致）：
  `DELETE FROM "Comment" c WHERE c.id = $1 AND c."deletedAt" IS NULL AND NOT EXISTS (SELECT 1 FROM "Comment" r WHERE r."parentId" = c.id) RETURNING c.id`；
  返回 0 行则改走 tombstone 分支。更稳妥的做法是把自引用外键从 `CASCADE` 改成 `RESTRICT`，让「父行还有子回复」在数据库层就删不掉，代码里只剩 tombstone 一条路。

---

## 6. 删除清理脚本

### 6.1 发现 P-1：共享媒体目录被整目录删除（可证实，不可逆）——见 §1 ①

- 位置：[purge.ts:141-149](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/purge.ts#L141-L149)（`mediaKeysForVideo` 把 `video.id` + 所有 URL 里的 key 并成一个集合）、[purge.ts:468-475](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/purge.ts#L468-L475)（逐个 `dirExists` 后计入待删）、[purge.ts:501-513](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/purge.ts#L501-L513)（逐个 `removeMediaDir`）
- 触发链：`prisma/seed.ts` 里 `mediaBase = MEDIA_BASES[index % 6]`（[seed.ts:146](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/prisma/seed.ts#L146)），50 条种子视频共用 6 个目录，且都从同一目录取封面与 `clip-*.mp4`（[seed.ts:153](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/prisma/seed.ts#L153)、[seed.ts:184](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/prisma/seed.ts#L184)）。
- 已验证（只读查询，未改数据）：`seed-01` 被 8 条视频引用，`seed-02`…`seed-06` 各被 7 条引用；当前唯一一条软删视频（`cmwhf66zc0001xrzvpic5zaq7`）用的是自己的目录，所以**暂时**没有踩中——说明这是「下一次就会中」的潜在事故，不是已经发生的事故。
- 最小修复：在 `removeMediaDir` 之前做一次「目录是否仍被其他未删除视频引用」的判定，命中就跳过并 `warn`：
  `SELECT 1 FROM "Video" v LEFT JOIN "VideoSource" s ON s."videoId"=v.id WHERE v.id <> $videoId AND v.is_deleted = false AND (v."coverUrl" LIKE $prefix OR s.url LIKE $prefix) LIMIT 1`（`$prefix = '/media/<key>/%'`，需对 `%`/`_` 做转义）。
  另一个更彻底的方向：种子数据改成一条视频一个目录（去掉 `index % length`），但这只解决种子，修判定条件才解决根因。

### 6.2 路径穿越：已核实被三层拦住（非漏洞）

- `mediaKeyFromUrl` 只接受 `/media/<单段>/` 形态（[purge.ts:134-139](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/purge.ts#L134-L139)）；`isSafeMediaKey` 拒绝空值、`.` 开头、含 `/` 或 `\`、以及 `avatars / staging / .trash / .transcode-tmp` 这些保留目录（[purge.ts:122-131](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/purge.ts#L122-L131)）；`isDirectChild` 再做一次「必须是媒体根的直接子目录」的词法校验（[purge.ts:152-156](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/purge.ts#L152-L156)）。
- 另外 `dirExists` 用 `lstat().isDirectory()`，符号链接不会被当成目录，`measureTree` 也不跟随符号链接——不会因为链接把删除范围带到媒体根之外。
- 结论：`coverUrl` 里塞 `../../etc`、`/media/../..`、绝对路径、带查询串的地址都解析不出可用 key，不影响删除范围。**唯一没有覆盖的是 §6.1 的「合法但共享的 key」**，那不是穿越，是范围判定不足。

### 6.3 `rename` 竞态：已核实收敛（非漏洞）

- 目标名带 `Date.now()` + `randomUUID().slice(0,8)`，两次运行不会撞名；`rename` 返回 `ENOENT` 视为「另一个清进程已移除」（[purge.ts:233-249](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/purge.ts#L233-L249)）；`mkdir` 失败时降级直删并打印原因，不静默跳过。
- `cleanupMediaTrash` 只处理超过 24 小时宽限的条目，且只在 `apply` 时、在本轮 rename 之前执行（[purge.ts:444-451](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/purge.ts#L444-L451)），不会删到本轮正在搬运的目录。
- 备注（不影响安全）：`rename` 保留源目录 mtime，所以「宽限期」对刚搬进来的老目录基本不生效；由于 `.trash` 里的内容本来就要删，这不是缺陷。

### 6.4 `--apply` 误用：已核实默认安全（非漏洞）

- `APPLY = process.argv.includes("--apply")`（[purge-deleted.ts:16](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/scripts/purge-deleted.ts#L16)），默认 dry-run；dry-run 路径只做 `SELECT` + `measureTree`（只读），测试也断言了「dry-run 不产生任何数据库或文件变更」（[purge-deleted.test.ts:259](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/tests/critical/purge-deleted.test.ts#L259)）。
- 部署侧目前**没有**把 `media:purge` 接进任何 systemd timer（`deploy/systemd` 只有 backup / cleanup-staging / healthcheck），即清理是人工执行。好处是不会自己跑起来；坏处是 `MEDIA_ROOT` 默认值是相对当前工作目录的 `./storage/media`（[media.ts:8](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/media.ts#L8)），在错误目录下手工执行会对着错误根跑 dry-run（有 `isDirectChild` 兜底，不会越界，但报告会误导人）。
- 建议：脚本启动时打印 `MEDIA_ROOT` 的 `realpath` 与本次 `cutoff`（现在已打印 cutoff，`MEDIA_ROOT` 没打印），并在 `--apply` 时要求 `MEDIA_ROOT` 存在且包含 `staging` 目录，否则直接退出。

### 6.5 删除范围超出媒体根：除 §6.1 外已核实不存在（非漏洞）

数据库侧 `deleteVideoRows` 用 `DELETE ... WHERE id IN (...) AND is_deleted AND deleted_at < cutoff RETURNING id`（[purge.ts:346-361](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/purge.ts#L346-L361)），以 `RETURNING` 的实际返回值为准计数；评论清理用单条 `WITH expired ... DELETE ... USING ... NOT EXISTS(reply)`（[purge.ts:391-419](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/purge.ts#L391-L419)），子查询里再判一次 `NOT EXISTS`，避免并发刚挂上来的子回复被级联带走——这一处比 §5.3 的做法更严谨，可以直接复用它的思路。

---

## 7. 数据导出

### 7.1 越权导出他人数据：已核实不存在（非漏洞）

`/api/settings/export` 只认会话，**不接受任何 `userId` 参数**（[export/route.ts:19-41](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/app/api/settings/export/route.ts#L19-L41)），`generateExport(viewer.id)` 的所有子查询都以该 id 为过滤条件，`likes/coins/favorites/watchLater/watchHistory/following/followers` 无一例外。已注销账号在预检就被 401 拦掉。

### 7.2 包内是否误含敏感字段：已核实不含（非漏洞）

- `PROFILE_SELECT` 只选白名单列（[data-export.ts:80-95](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/data-export.ts#L80-L95)），**没有** `passwordHash / totpSecret / recoveryCodeHashes / mfaFailedAttempts / mfaLockedUntil`；也没有 `Session` 相关查询。
- `EXCLUDED_FIELDS` 声明与实际 select 一致（[data-export.ts:27-44](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/data-export.ts#L27-L44)）；通知导出不含 `dedupeKey`，只含 `actor.username/displayName/isDeleted`（公开资料）与 `videoId/commentId`。
- 他人数据只有「关注/粉丝」两端用户的 `username/displayName`，属于公开资料。

### 7.3 大账号导致内存打爆：已核实不会（非漏洞）

- 每张表 200 行一页，`paged()` 用 keyset 游标（`(createdAt, id)` / `(updatedAt, videoId)`）而不是 `skip`（[data-export.ts:219-232](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/data-export.ts#L219-L232)），`jsonArray` 逐行 `yield`，`ReadableStream` 逐块 `enqueue`，任何一步都不把整表读进内存。
- 唯一放大点是 `videos` 每条带 `tags` + `sources` 两个关联（200 行 × 若干子行），量级仍然可控。
- 备注（理论风险，见 §8）：导出没有并发/频率限制，一个用户同时开 N 个导出会占 N 条 DB 连接并跑 11 个 `count(*)`；代理的 120 次/分钟/IP 让它不至于失控。

---

## 8. 搜索与标签筛选

### 8.1 SQL 注入专项：全部 raw 查询均为占位符，未发现可注入点

审查了 7 个文件里全部 `$queryRaw`（grep 结果共 23 处，其中用户输入相关的 8 处）：[search.ts](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/search.ts)、[home.ts](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/home.ts)、[queries.ts](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/queries.ts)、[library/history/route.ts](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/app/api/library/history/route.ts)、[studio.ts](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/studio.ts)、[engagement.ts](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/engagement.ts)、[purge.ts](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/purge.ts)。

结构性理由（不是「看起来安全」）：

1. 没有任何 `$queryRawUnsafe` / `$executeRawUnsafe` / `Prisma.raw`（grep 无命中）。所有语句都是 `Prisma.sql` 标签模板或 `$queryRaw` 标签模板，插值一律编译成 `$n` 绑定参数。
2. 唯一的字符串拼接是 `Prisma.join(items, " OR " | " AND " | " + ")`，分隔符是代码里的字面量，`items` 全部是 `Prisma.Sql` 片段，不是用户字符串。
3. 动态 `ORDER BY` 只来自 `orderBySql(sort)` 的三个固定常量分支（[search.ts:219-223](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/search.ts#L219-L223)），`sort` 先经 `parseSearchSort` 归一到枚举。
4. 游标虽然是 base64(JSON) 的客户端可控值，但 `id` / `t` 只作绑定参数（[search.ts:200-217](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/search.ts#L200-L217)），`s` / `v` 有 `typeof === "number"` 校验，`q` 必须与当前关键词完全相等否则游标作废。

具体可复现的注入尝试（均无效，按 payload 记录，便于回归时重打）：

| 入口 | 输入 | 结果 |
| --- | --- | --- |
| `GET /api/search?q=%27%20OR%201%3D1--` | `q = ' OR 1=1--` | 作为一个词元拼进 `LIKE $n`，按字面匹配，返回 0 条；不改变 SQL 结构 |
| `GET /api/search?q=a&cursor=<b64 {"t":"2026-01-01T00:00:00Z","id":"x' OR '1'='1","o":"latest","q":"a"}>` | `id` 里带引号与 OR | `id` 走 `$n`，作为字符串比较，游标失效返回第一页或空集 |
| `GET /api/search?tag=a%27)%20OR%201%3D1--` | 标签里带 `') OR 1=1--` | 进入 `lower(ft.slug) = $n` / `translate(...) = $n`，参数化，无命中 |
| `GET /api/search?sort=relevance%3B%20DROP%20TABLE` | 伪造排序 | `parseSearchSort` 回落 `relevance`，`ORDER BY` 仍是固定片段 |
| `GET /api/search?q=%25` | 通配符 `%` | `likePattern` 转义成 `%\%%` + `ESCAPE '\\'`，按字面 `%` 匹配 |
| `GET /api/videos?q=%25` | 走 Prisma `contains` | 见 §8.2，只放宽匹配，不是注入 |

结论：**本地块没有可证实的 SQL 注入**。按任务要求，这里给的是「没有可注入点 + 逐条 payload 的验证结果」，而不是「可能存在」。

### 8.2 通配符注入（理论风险，非漏洞）

- `lib/search.ts` 自己转义了 `%`/`_`（[search.ts:81-84](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/search.ts#L81-L84)），行为正确。
- 但 `getFeed` 走 Prisma `contains`（[queries.ts:79-87](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/queries.ts#L79-L87)），Prisma 不会转义 `%` / `_`，所以 `GET /api/videos?q=%` 或 `q=_` 等价于「全量/单字符通配」。效果与 `q=` 省略时相近，只放宽结果集，不改变权限与数据范围，**不构成漏洞**。
- 若产品上希望「输入 `%` 就当字面量」，把 `getFeed` 的 `contains` 换成与 search 同一套 `likePattern` 即可；不做也没有安全收益。

### 8.3 超长输入与分页参数滥用

- 长度：`q` 没有显式长度上限（[search/route.ts:19](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/app/api/search/route.ts#L19)），只受 Node 请求行/请求头上限约束（约 16 KB）；`tokenizeQuery` 只限制词元个数 8（[search-text.ts:18](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/search-text.ts#L18)），单个词元可以是几千字符。标签值同样无长度上限（[tags.ts:37-61](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/tags.ts#L37-L61)），但标签走等值比较，不放大。
- 分页：`limit` 有上限（search 48 / feed 48 / 个人库 50），全部 keyset 游标，没有 `OFFSET`，不存在「翻到第 10 万页」的成本曲线。
- **可证实的成本放大**：每次 `/api/search` 都要对「全部已发布视频」逐行跑 `lower(translate(...))` ×4，其中 `tags_norm` 还是每行一个 `string_agg` 子查询（[search.ts:74-79](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/search.ts#L74-L79)、[:259-296](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/search.ts#L259-L296)），没有任何表达式索引可走；`getSearchTagFacets` 每次再跑一遍同样的 CTE（[:353-401](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/search.ts#L353-L401)）。登录用户按代理上限 120 次/分钟请求即可持续占满一个数据库连接做全表扫描。
- 分类：**资源耗尽型（低）**，前置条件是有账号，且单 IP 有 120 次/分钟上限。不作为上线阻塞。
- 最小修复（按性价比排序）：① 给 `q`/标签加 64 字符上限，超长直接 400；② 把 `title_norm` 等折叠列落成 `GENERATED` 列并建 `pg_trgm` 索引，让 `LIKE '%x%'` 走索引；③ 给 `/api/search` 加 per-user 的短窗口配额。

### 8.4 发现 S-1：`limit` 非数字导致 500（可证实，健壮性，低）

- 位置：[search/route.ts:31](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/app/api/search/route.ts#L31) → [search.ts:252](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/search.ts#L252)；[videos/route.ts:36](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/app/api/videos/route.ts#L36) → [queries.ts:69](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/queries.ts#L69)。
- 机制：`Number("abc") = NaN`，`Math.min(Math.max(NaN,1),48)` 仍是 `NaN`，最终 `LIMIT $n` 绑定 `NaN`，Postgres 报错 → 被 catch 成 500。
- 影响：`GET /api/search?q=a&limit=abc`、`GET /api/videos?limit=abc` 稳定 500。不泄露数据，但可以刷 5xx 掩盖真实故障、污染错误率告警。
- 最小修复：这两个入口改用已有的 `pageLimit()`（[personal.ts:66-72](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/personal.ts#L66-L72)，它已经处理了 `NaN` 与空串），或在 `getSearchResults`/`getFeed` 内部 `Number.isFinite` 兜底。

---

## 9. 复查为安全的点（避免下一轮重复投入）

| 关注点 | 结论 | 依据 |
| --- | --- | --- |
| 点赞重复计数 | 安全 | `createMany skipDuplicates` + 仅 `count>0` 时 +1；`unlike` 条件减 |
| 投币超投 | 安全 | `ON CONFLICT ... WHERE amount+n<=2` + 行锁重算；测试 5 并发只成 2 |
| 投币余额为负 | 安全 | `WHERE coin_balance >= n` 原子扣减，失败整笔回滚 |
| 点赞/投币越权 | 安全 | 用户恒取会话，无 `userId` 入参 |
| 通知越权读 | 安全 | 三处查询均带 `recipientId`，单条越权返回 404 |
| `dedupeKey` 可控 | 安全 | 五个片段全部服务端生成，请求体不参与 |
| 通知/评论 XSS | 安全 | React 文本节点；全仓 5 处 `dangerouslySetInnerHTML` 均不承载用户输入 |
| JSON-LD 注入 | 安全 | `serializeJsonLd` 转义 `<`、U+2028/2029 |
| OG 图注入 | 安全 | `escapeXml` + 输出 `image/png`（不是 svg） |
| 弹幕内容注入 | 安全 | `span.textContent`，颜色走固定色板 → `style.color` |
| 弹幕越权删 | 安全 | `row.userId !== viewer.id` → 403 |
| 评论越权删 | 安全 | 作者入口比对 `userId`；管理员入口 `requireAdmin` |
| `commentCount` 负数 | 安全 | 所有减法都带 `gt: 0` 条件 |
| 清理脚本路径穿越 | 安全 | `isSafeMediaKey` + `isDirectChild` + `lstat` 不跟随链接 |
| 清理脚本 `rename` 竞态 | 安全 | 唯一目标名 + `ENOENT` 视为已被他人移除 + 24h 宽限 |
| 清理脚本 `--apply` 误用 | 安全 | 默认 dry-run，dry-run 只读（有测试断言） |
| 导出越权 | 安全 | 只认会话，无 `userId` 参数 |
| 导出含凭据 | 安全 | 白名单 select，无 hash/secret/recovery/session |
| 导出内存 | 安全 | 200 行/页 keyset + 逐行 `yield` + 流式 `enqueue` |
| SQL 注入 | 未发现 | 全部 `Prisma.sql` 占位；无 `Unsafe`/`Prisma.raw`（§8.1） |
| 分页滥用 | 安全 | `limit` 有上限、keyset 游标、无 `OFFSET` |

---

## 10. 理论风险清单（不计入漏洞数量）

1. **CSRF 依赖 SameSite=Lax**。[auth.ts:19-28](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/auth.ts#L19-L28) 的会话 Cookie 是 `SameSite=Lax`，仓库里没有 CSRF token。当前状态可接受（跨站表单 POST 不会带 Cookie，跨域 `DELETE`/`PATCH` 需要预检且服务端无 CORS 头）。一旦为了跨端把 Cookie 改成 `SameSite=None`，所有写接口会立刻可被 CSRF。建议在 `auth.ts` 的 `cookieOptions` 上写一条注释锁死这个前提。
2. **`getVideoDetail` 过取作者整行**。[queries.ts:203-212](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/queries.ts#L203-L212) 用 `include: { author: true }`，把 `passwordHash / totpSecret / recoveryCodeHashes` 一起读进服务端对象。当前没有把它序列化给客户端组件，所以不泄露；但只要有一个人写 `<ClientX author={video.author} />` 就会把哈希送进 RSC payload。建议改成显式 `select`（这也是最小改动）。
3. **导出无并发配额**。见 §7.3 备注。
4. **弹幕 `durationSec = 0` 时时间点只受 86400 兜底**。见 §4.4。
5. **SSE 是全局广播**。[events/stream](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/app/api/events/stream/route.ts#L51-L53) 向所有登录用户推送任意视频的 `videoId`（转码完成事件）。`videoId` 不是秘密，但它是 §2.3/§4.1「私有视频附属数据可读」的 id 来源之一；修 §4.1 之后这条也就不再有意义。
6. **`tags` 参数无长度上限**。等值比较，无放大，顺手加 64 字符上限即可。

---

## 11. 修复顺序建议

| 顺序 | 事项 | 位置 | 为什么先做 |
| --- | --- | --- | --- |
| 1 | 清理脚本删除前判「目录是否仍被其他未删除视频引用」 | [purge.ts:501-513](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/purge.ts#L501-L513) | 唯一「执行一次就破坏数据且不可回滚」的问题；不修就永远不要跑 `--apply` |
| 2 | 给 `replies` 加 `take` 上限 | [comments.ts:65-71](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/comments.ts#L65-L71) | 一处改动即消除单请求放大，成本最低 |
| 3 | COMMENT 通知去重对象从 `commentId` 改成 `videoId`（或加评论限流） | [notifications.ts:35-43](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/notifications.ts#L35-L43) | 消除 §3.3 的刷屏路径 |
| 4 | 四处 `resolve*` 统一补 `visibility` 判定 | [comments/route.ts:12](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/app/api/comments/route.ts#L12)、[danmaku/route.ts:42](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/app/api/danmaku/route.ts#L42)、[like/route.ts:12](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/app/api/videos/[id]/like/route.ts#L12)、[coin/route.ts:17](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/app/api/videos/[id]/coin/route.ts#L17) | 一处抽象、四个调用点，防止再次漂移 |
| 5 | 评论硬删改成单条条件 `DELETE ... NOT EXISTS`，或外键改 `RESTRICT` | [comments.ts:110-117](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/comments.ts#L110-L117) | 消除 §5.3 的静默级联 |
| 6 | `limit` 用 `pageLimit()` 兜底 | [search/route.ts:31](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/app/api/search/route.ts#L31)、[videos/route.ts:36](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/app/api/videos/route.ts#L36) | 消掉可稳定复现的 500 |
| 7 | `q`/标签加长度上限；`getVideoDetail` 改显式 select | 见 §8.3、§10.2 | 加固项 |

---

## 12. 验证记录与限制

- 只读目录与源码：`src/**`、`prisma/**`、`scripts/**`、`tests/**`、`Caddyfile`、`deploy/**`、`docs/**`（仅读）。
- 只读数据库查询（未写入、未改结构），用于确认 §6.1 的共享目录事实：
  - 按媒体 key 聚合的引用数：`seed-01=8, seed-02..06=7`；`Video` 总计 50 条（1 条软删）。
  - 软删那条（`cmwhf66zc0001xrzvpic5zaq7`）只引用 `/media/<自己的 id>/original.mp4`，未踩中共享目录。
- 未执行：`npm run media:purge -- --apply`、任何 `DELETE/UPDATE/INSERT`、任何攻击性并发脚本、任何 `git` 写操作。
- 本轮未覆盖、因此未给结论：上传分片（第一轮）、媒体签名（第一轮）、MFA（第一轮）、CSP（第一轮）、RSS 抓取（`src/server/rss`、`src/lib/rss/*`）、转码 worker、备份/恢复脚本。

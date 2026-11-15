# 数据一致性巡检报告

- 巡检对象：本地开发库 `cindow`（PostgreSQL 16.16，`127.0.0.1:5432`，只读查询）
- 检查快照：`cintegrity_snapshot`（`pg_dump | psql` 从开发库整库复制，检查后删除）
- 引导校验库：`cintegrity_bootstrap`（`npm run setup` 从零建库 + 种子，检查后删除）
- 巡检时间：2026-11-15 14:20–14:40（Asia/Shanghai）
- 快照行数：Video 50 / Comment 234 / Danmaku 262 / VideoLike 108 / Coin 23 / Favorite 36 / WatchHistory 33 / WatchLater 22 / Notification 0 / Report 0 / TranscodeJob 5 / User 10 / Session 52 / FeedItem 155 / VideoSource 96
- 约束：本次未改开发库、未改 schema/迁移/源码；`migrate deploy` 与 `npm run setup` 只跑在临时库上，媒体目录指到 `/tmp/cindow-media-check`。

## 0. 结论摘要

| 检查项 | 命中数 | 严重度 |
|---|---|---|
| 1. 冗余计数漂移（Video 的 like/coin/comment/favorite/danmaku） | 0 / 50 条视频 | 无（当前一致） |
| 1b. 注销账号造成的点赞/收藏计数漂移（克隆库模拟实跑） | 11 条视频 likeCount 偏高（合计 +11）；1 条 favoriteCount 偏高（+1） | 高 |
| 2. 软删字段不完整（deletedAt / deletedBy / deletedByRole） | 0 | 无 |
| 2b. 软删视频仍有媒体目录 | 1 条（1 个文件 / 1,048,576 B，仍在 30 天保留期内） | 低（符合设计） |
| 2c. 软删视频仍被 VideoSource / TranscodeJob 引用 | 各 1 行 | 低（级联只在硬删时发生） |
| 2d. 媒体目录被多条视频共享，purge 会误删 | 6 个目录，单目录最多 8 条视频；克隆库 dry-run 命中 `seed-01` | 高 |
| 3. 硬孤儿行（14 条外键边） | 0 | 无 |
| 3b. 通知指向已删对象仍可点 | 0 / 3 条（快照时 0 行，巡检末尾补查 3 行） | 无（样本很小，见 §9） |
| 3c. 收藏 / 历史 / 点赞 / 投币指向软删视频 | 0 | 无 |
| 3d. 转码任务指向不存在的视频 | 0；但 1 条 processing 视频无原片、无目录，任务 pending | 中 |
| 4. 唯一约束与重复（点赞 / 投币 / 收藏 / 历史 / 稍后再看） | 0 组重复 | 无 |
| 4b. 同邮箱多账号 | 0；部分唯一索引存在，但大小写不敏感未覆盖 | 低（潜在） |
| 5. 非 Timestamptz 时间列 / 时区 | 0；库与会话均为 Asia/Shanghai | 无 |
| 5b. 播放进度越界 | 0 / 33 行 | 无 |
| 5c. 弹幕 `timeSec` 越界 | 4 / 262 行（最大 158s vs 时长 12s） | 中 |
| 5d. 弹幕颜色越出应用色板 | 3 / 262 行 | 低 |
| 5e. 评论创建时间在未来 / 早于视频 | 5 行在未来；快照中 24 行早于视频（新种子为 0） | 低 |
| 5f. status 等枚举取值越界 | 0；但 sweeper 会写注释外的 `failed` | 低（潜在） |
| 6. 从未被使用的索引 | 10 / 53（开发库自建库以来） | 低 |
| 6b. 与其它索引左前缀重复的索引 | 0 | 无 |
| 7. 无来源可校准的计数（Comment.likeCount） | 234 行恒为 0 | 低 |

一句话结论：**核心冗余计数当前没有漂移，但已确认一条会把计数永久写歪的业务路径（账号注销），以及一条会误删共享媒体目录的清理路径（30 天 purge）。**

---

## 1. 冗余计数漂移

### 1.1 当前快照：五个计数与真实行数逐一比对

口径：`likeCount` 对 `VideoLike` 行数；`coinCount` 对 `Coin.amount` 之和（因为单行可累计到 2）；`commentCount` 对 `deletedAt IS NULL` 的评论数（代码删除时也只减未删行）；`favoriteCount` 对 `Favorite` 行数；`danmakuCount` 对 `Danmaku` 行数。

```sql
WITH actual AS (
  SELECT v.id, v."likeCount",
         (SELECT count(*) FROM "VideoLike" l WHERE l."videoId"=v.id) AS like_rows,
         v."coinCount",
         COALESCE((SELECT sum(c.amount) FROM "Coin" c WHERE c."videoId"=v.id),0) AS coin_sum,
         v."commentCount",
         (SELECT count(*) FROM "Comment" cm WHERE cm."videoId"=v.id AND cm."deletedAt" IS NULL) AS comment_live,
         v."favoriteCount",
         (SELECT count(*) FROM "Favorite" f WHERE f."videoId"=v.id) AS fav_rows,
         v."danmakuCount",
         (SELECT count(*) FROM "Danmaku" d WHERE d."videoId"=v.id) AS danmaku_rows
  FROM "Video" v
)
SELECT * FROM actual
WHERE "likeCount" <> like_rows OR "coinCount" <> coin_sum
   OR "commentCount" <> comment_live OR "favoriteCount" <> fav_rows
   OR "danmakuCount" <> danmaku_rows;
```

实际命中：**0 行**（50 条视频全部一致）。逐列统计同为 0：like 0、coin 0、comment 0、favorite 0、danmaku 0。

唯一一处“commentCount 与评论总行数不等”的是 `seedvid-animation-01`：`commentCount=9`，评论总行数 10、未删行 9。差 1 是种子故意留下的墓碑评论（`content='该评论已删除'`），计数口径本来就排除墓碑，**属预期，不是漂移**。

在新建的 `cintegrity_bootstrap` 上重复同一查询同样为 0，说明种子末尾的 `syncCounters()`（`prisma/seed.ts:211-226`）会把计数校准回真实行数。

是否需要新增迁移：**否**（现状一致；只有 §1.2 的注销路径需要代码修复）。

### 1.2 已确认会制造漂移的路径：注销账号

`src/lib/account-lifecycle.ts:147-166` 在注销事务里直接删除关系行，**没有回退 Video 上的冗余计数**：

```ts
await tx.watchHistory.deleteMany({ where: { userId: user.id } });
await tx.favorite.deleteMany({ where: { userId: user.id } });     // 未减 Video.favoriteCount
await tx.videoLike.deleteMany({ where: { userId: user.id } });    // 未减 Video.likeCount
await tx.watchLater.deleteMany({ where: { userId: user.id } });
await tx.notification.deleteMany({ where: { recipientId: user.id } });
// Coin 没有清理：tx.coin 未被调用
```

在克隆库上用与代码相同的语句模拟注销用户 `lin`（事务内执行、随后 ROLLBACK）：

```sql
BEGIN;
DELETE FROM "Favorite"  WHERE "userId" = (SELECT id FROM "User" WHERE username='lin');
DELETE FROM "VideoLike" WHERE "userId" = (SELECT id FROM "User" WHERE username='lin');
-- 与 Video 当前计数比对
SELECT count(*) FILTER (WHERE v."likeCount" <> (SELECT count(*) FROM "VideoLike" l WHERE l."videoId"=v.id)) AS stale_like_videos,
       sum(v."likeCount" - (SELECT count(*) FROM "VideoLike" l WHERE l."videoId"=v.id)) AS like_overcount
FROM "Video" v;
ROLLBACK;
```

实际命中：

| 指标 | 数值 |
|---|---|
| 该用户点赞行 | 11 |
| 因而 likeCount 偏高的视频 | **11 条** |
| 多出来的点赞总数 | **+11** |
| 该用户收藏行 | 1 |
| 因而 favoriteCount 偏高的视频 | **1 条**，+1 |
| 注销后残留的 Coin 行 | **2 行**（`seedvid-music-05`、`seedvid-animation-07` 各 1 枚） |

影响：视频卡片/详情页显示的点赞、收藏数永久偏高；没有任何定时任务重算，只有重跑种子会顺带修好（这解释了为什么当前快照是 0：`lifecycle_test` 注销后又被种子 `syncCounters()` 覆盖过）。Coin 行残留本身不破坏 `coinCount`（行还在），但违反“注销清空私有数据”的文档口径，且一旦将来物理删除用户行，`ON DELETE CASCADE` 会静默删掉 Coin 而不减 `coinCount`。

建议修复（代码，不一定要迁移）：

- 在注销事务里，先按 `userId` 聚合被删的点赞/收藏，再对对应 Video 做 `decrement`；或把 `likeCount`/`favoriteCount` 改为读侧 `count(*)`（性能不允许时用下面的对账任务）。
- 明确 Coin 的去留：若要清空，同时按 `sum(amount)` 回退 `coinCount`；若保留，在文档里注明。
- 建议加一个可重入的 `scripts/recount-counters.ts`，按 §1.1 的 SQL 批量校正，纳入运维 cron（代码修复前先兜底）。

是否需要新增迁移：**不需要**（数据修复 + 代码修复即可）。

### 1.3 并发 / 删除 / 恢复路径评估

| 路径 | 结论 | 依据 |
|---|---|---|
| 并发点赞 | 不会漂移 | `likeVideo` 用 `createMany(skipDuplicates)` 判定是否真的插入，只有插入成功才 +1，且与计数同一事务（`src/lib/engagement.ts:36-58`） |
| 并发投币 | 不会漂移 | `INSERT ... ON CONFLICT DO UPDATE ... WHERE amount+n<=2` + `coin_balance>=n` 条件扣减 + `coinCount` 同事务；任一步 0 行即回滚（`src/lib/engagement.ts:90-130`） |
| 并发收藏 | 计数不漂移，但会 500 | 先 `findUnique` 再 `create`（`src/app/api/videos/[id]/favorite/route.ts:31-42`），两个并发请求会有一个撞 `Favorite_pkey`；不会双加计数 |
| 取消收藏 | 可能减成负数 | `favoriteCount: { decrement: 1 }` 没有 `gt: 0` 条件（同文件 61 行）；当前计数一致所以不会触发，但一旦先有正向漂移就会被放大 |
| 发评论 / 删评论 | 不会漂移 | 评论创建与 `commentCount+1` 同事务（`src/app/api/comments/route.ts:68-74`）；删除时硬删与墓碑都只减一次，并用 `commentCount > 0` 兜底（`src/lib/comments.ts:110-135`） |
| 发 / 删弹幕 | 不会漂移 | 创建与 `danmakuCount+1` 同事务；删除与 `-1` 同事务（`src/app/api/danmaku/route.ts:137-143`、`src/app/api/danmaku/[id]/route.ts:31-37`） |
| 作者/管理员删除视频 | 不动物理行，计数保持 | 只写 `isDeleted/deletedAt/deletedBy/deletedByRole`（`src/lib/deletion.ts:44-53`） |
| 30 天硬删（purge） | 计数随行一起消失 | `DELETE FROM "Video"`，子表靠 CASCADE（`src/lib/purge.ts:346-361`） |
| 恢复软删 | 不存在该路径 | 全仓 grep 没有 restore / undelete 接口，只有播放器的 `restoredAt` 续播状态。所以“恢复后重复计数”在当前代码上不成立 |

并发相关结论来自代码阅读；**未做压测**，见 §9。

---

## 2. 软删残留

### 2.1 Video 软删字段一致性

```sql
SELECT
  count(*) FILTER (WHERE "is_deleted" AND "deleted_at" IS NULL)      AS deleted_no_ts,
  count(*) FILTER (WHERE "is_deleted" AND "deleted_by" IS NULL)      AS deleted_no_actor,
  count(*) FILTER (WHERE "is_deleted" AND "deleted_by_role" IS NULL) AS deleted_no_role,
  count(*) FILTER (WHERE NOT "is_deleted" AND "deleted_at" IS NOT NULL) AS ts_without_flag,
  count(*) FILTER (WHERE "deleted_by_role" NOT IN ('SELF','ADMIN'))  AS bad_role,
  count(*) FILTER (WHERE "is_deleted") AS deleted_total
FROM "Video";
```

实际命中：`deleted_no_ts=0`、`deleted_no_actor=0`、`deleted_no_role=0`、`ts_without_flag=0`、`bad_role=0`、`deleted_total=1`。

唯一软删行：`cmwhf66zc0001xrzvpic5zaq7`「转码进度冒烟」，`deleted_at=2026-11-15 13:54:31+08`，`deleted_by_role=ADMIN`，`delete_reason=本地冒烟测试数据清理`，四个审计字段齐全。

是否需要新增迁移：**否**（存量 0 例外）。若要防止未来用直接 SQL 写出“有标记无时间”的行，可加 `CHECK (is_deleted = (deleted_at IS NOT NULL))`，属可选项。

### 2.2 媒体目录与引用关系

| 对象 | 命中 | 说明 |
|---|---|---|
| 软删视频的媒体目录仍存在 | 1 条（`storage/media/cmwhf66zc0001xrzvpic5zaq7/`，1 个文件 1,048,576 B） | 删除于 13:54，距巡检不到 1 小时，**30 天保留期内，符合设计** |
| 软删视频仍有 VideoSource | 1 行（`label=original`，指向同目录 `original.mp4`） | 子表只在硬删时级联 |
| 软删视频仍有 TranscodeJob | 1 行（status=`done`，progress=100） | 同上 |
| 软删视频的评论 / 通知 / 收藏 / 历史 / 稍后再看 / 点赞 / 投币 / 弹幕 / 举报 | 全 0 | — |

克隆库把时钟拨到 `now + 31 天` 跑 `purgeDeleted(..., apply:false)`，该行被正确识别为到期（`keys=[cmwhf66...]`，1 个文件），说明 30 天清理链路找得到它。**未执行 `--apply`，未删除任何真实文件。**

### 2.3 评论墓碑

```sql
SELECT count(*) FILTER (WHERE "deletedAt" IS NOT NULL AND "deleted_by" IS NULL)      AS no_actor,
       count(*) FILTER (WHERE "deletedAt" IS NOT NULL AND "deleted_by_role" IS NULL) AS no_role,
       count(*) FILTER (WHERE "deletedAt" IS NOT NULL AND content <> '该评论已删除')  AS bad_content,
       count(*) FILTER (WHERE "deletedAt" IS NULL AND ("deleted_by" IS NOT NULL OR "deleted_by_role" IS NOT NULL)) AS actor_without_ts
FROM "Comment";
```

实际命中：全 0；墓碑 1 行（`cmwhfvuml...`，ADMIN 删除，内容为占位文案）。

### 2.4 高严重度：共享媒体目录会被 purge 误删

种子视频 43 条已发布稿件只复用 6 个媒体目录：

```sql
SELECT split_part(split_part("coverUrl",'/media/',2),'/',1) AS key, count(*) AS videos
FROM "Video" WHERE "coverUrl" IS NOT NULL GROUP BY 1 HAVING count(*) > 1;
```

实际命中：`seed-01` 8 条；`seed-02` / `seed-03` / `seed-04` / `seed-05` / `seed-06` 各 7 条。

`purgeExpiredVideos` 的删除范围是“视频 id + coverUrl 解析出的目录 + 所有 source URL 解析出的目录”（`src/lib/purge.ts:141-149`、`468-481`），它并不知道这些目录是共享的。在克隆库把 `seedvid-animation-01` 置为 31 天前软删后 dry-run：

```json
{ "id": "seedvid-animation-01", "keys": ["seed-01"], "files": 4 }
```

实际命中：**删这一条视频会移走 `storage/media/seed-01`，另外 7 条在用同一目录的已发布视频立刻全部失去封面/视频源**（媒体路由按目录反查，`isDeleted` 过滤只在视频行层面）。当前开发库里没有到期的种子视频，所以尚未发生；一旦管理员下架一条种子稿件并等满 30 天，就会触发。

建议修复：

- 代码：purge 删除目录前先判断“是否还有其它未删视频引用同一 mediaKey”，有则只删 DB 行、保留目录；或把媒体目录改为按 `videoId` 独占（上传链路已经是这样，只有种子是共享的）。
- 数据：种子改为每个稿件独享目录，或让 purge 对 `seed-*` 这类共享 key 跳过。
- 是否需要新增迁移：**不需要**（属于文件与运维逻辑；若要加“媒体归属表”则另立迁移，当前不建议）。

---

## 3. 孤儿行

### 3.1 硬孤儿（外键边）

```sql
SELECT 'comment->video' AS edge, count(*) FROM "Comment" c
WHERE NOT EXISTS (SELECT 1 FROM "Video" v WHERE v.id=c."videoId")
UNION ALL SELECT 'comment->parent', count(*) FROM "Comment" c
WHERE c."parentId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "Comment" p WHERE p.id=c."parentId")
UNION ALL SELECT 'likes->video', count(*) FROM "VideoLike" l
WHERE NOT EXISTS (SELECT 1 FROM "Video" v WHERE v.id=l."videoId")
UNION ALL SELECT 'coins->video', count(*) FROM "Coin" c
WHERE NOT EXISTS (SELECT 1 FROM "Video" v WHERE v.id=c."videoId")
UNION ALL SELECT 'fav->video', count(*) FROM "Favorite" f
WHERE NOT EXISTS (SELECT 1 FROM "Video" v WHERE v.id=f."videoId")
UNION ALL SELECT 'history->video', count(*) FROM "WatchHistory" h
WHERE NOT EXISTS (SELECT 1 FROM "Video" v WHERE v.id=h."videoId")
UNION ALL SELECT 'watchlater->video', count(*) FROM "WatchLater" w
WHERE NOT EXISTS (SELECT 1 FROM "Video" v WHERE v.id=w."videoId")
UNION ALL SELECT 'danmaku->video', count(*) FROM "Danmaku" d
WHERE NOT EXISTS (SELECT 1 FROM "Video" v WHERE v.id=d."videoId")
UNION ALL SELECT 'source->video', count(*) FROM "VideoSource" s
WHERE NOT EXISTS (SELECT 1 FROM "Video" v WHERE v.id=s."videoId")
UNION ALL SELECT 'job->video', count(*) FROM "TranscodeJob" t
WHERE NOT EXISTS (SELECT 1 FROM "Video" v WHERE v.id=t."video_id")
UNION ALL SELECT 'feeditem->source', count(*) FROM "FeedItem" i
WHERE NOT EXISTS (SELECT 1 FROM "FeedSource" s WHERE s.id=i."source_id")
UNION ALL SELECT 'session->user', count(*) FROM "Session" s
WHERE NOT EXISTS (SELECT 1 FROM "User" u WHERE u.id=s."userId")
UNION ALL SELECT 'comment->user', count(*) FROM "Comment" c
WHERE NOT EXISTS (SELECT 1 FROM "User" u WHERE u.id=c."userId")
UNION ALL SELECT 'video->author', count(*) FROM "Video" v
WHERE NOT EXISTS (SELECT 1 FROM "User" u WHERE u.id=v."authorId");
```

实际命中：**14 条边全部为 0**。外键齐全，硬孤儿在当前 schema 下无法产生。

是否需要新增迁移：**否**（外键已覆盖）。

另一条结构性检查：回复的父评论是否属于同一视频：

```sql
SELECT count(*) FROM "Comment" c JOIN "Comment" p ON p.id=c."parentId" WHERE p."videoId" <> c."videoId";
```

实际命中：**0**。

### 3.2 指向软删视频的关系行

实际命中：`Comment 0 / Danmaku 0 / VideoLike 0 / Coin 0 / Favorite 0 / WatchHistory 0 / WatchLater 0 / Notification 0`；`VideoSource 1 / TranscodeJob 1`（见 §2.2）。

是否需要新增迁移：**否**（关系行保留是有意设计，不是残留）。

这是设计选择：关系行保留、读侧用 `VISIBLE_VIDEO`（`src/lib/personal.ts:24-29`）过滤。收藏/历史/点赞接口路由也都先用可见性条件解析视频，所以不会给软删视频新增关系行。**不是缺陷**，但意味着这些表会随“删了又恢复/永不恢复”的稿件持续膨胀，需要 30 天 purge 才回收。

### 3.3 通知指向已删对象却仍可点

```sql
SELECT count(*) FILTER (WHERE n."video_id" IS NOT NULL AND v."is_deleted") AS video_soft_deleted,
       count(*) FILTER (WHERE n."comment_id" IS NOT NULL AND c."deletedAt" IS NOT NULL) AS comment_tombstoned,
       count(*) FILTER (WHERE n.type IN ('LIKE','COMMENT') AND n."video_id" IS NULL) AS missing_video,
       count(*) FILTER (WHERE u.is_deleted) AS by_deleted_actor,
       count(*) AS total
FROM "Notification" n
LEFT JOIN "Video" v ON v.id=n."video_id"
LEFT JOIN "Comment" c ON c.id=n."comment_id"
LEFT JOIN "User" u ON u.id=n."actor_id";
```

实际命中：快照时点 `total=0`，其余全 0。巡检末尾（14:33）并行线程已向开发库写入 3 条通知（2 条 LIKE、1 条 COMMENT，均指向 `published` 且未删的视频），对开发库补跑同一聚合：`video_soft_deleted=0`、`comment_tombstoned=0`、`missing_video=0`、`missing_comment=0`、`by_deleted_actor=0`。

因此这一项从“无数据”升级为“3 行真实样本、0 命中”，但样本仍然很小（没有 FOLLOW、没有注销 actor、没有软删视频/墓碑评论指向）。

是否需要新增迁移：**否**（`ON DELETE SET NULL` 与读侧判定都已具备）。

读侧逻辑本身是对的：`toItem()` 用 `isVisibleVideo + commentAvailable` 计算 `targetAvailable`，失效目标返回 `href=null`（`src/lib/notifications.ts:155-181`）；硬删时 `ON DELETE SET NULL` 也会把外键置空。覆盖盲区见 §9。

### 3.4 转码任务与视频状态

实际命中：`job->video` 0 条（外键保证），但有 1 条**有任务、有视频、没有原片**的记录：

| 字段 | 值 |
|---|---|
| video | `cmwhfncbi000pxr0hyzcfih4h`「转码失败态实测-140733」 |
| video.status | `processing`，`durationSec=0`，无 coverUrl，无 VideoSource |
| job | `cmwhfncc4000rxr0hutnbqfbd`，status=`pending`，attempts=2，progress=0 |
| last_error | `找不到原片文件，无法转码` |
| 媒体目录 | 不存在（`storage/media/cmwhfncbi...` 无此目录） |

影响：worker 每次到期都会再领一次、再失败一次，直到 attempts 到 3 或 120 分钟闸把它标成 `failed` 并把视频标成 `rejected`；在那之前它是“永久重试的僵尸任务”，且 `status=processing` 的稿件会一直占着 studio 的“处理中”分组。

建议修复：无需改 schema；可在 `runJob` 发现 `findOriginal()` 为空时直接判定为不可重试（`failJob` 时视为永久失败），或在上传失败分支里同步把 job 标 failed。是否需要新增迁移：**不需要**。

---

## 4. 唯一约束与重复

### 4.1 关系表重复

```sql
SELECT 'VideoLike' AS t, count(*) FROM (SELECT 1 FROM "VideoLike" GROUP BY "userId","videoId" HAVING count(*)>1) x
UNION ALL SELECT 'Coin', count(*) FROM (SELECT 1 FROM "Coin" GROUP BY "userId","videoId" HAVING count(*)>1) x
UNION ALL SELECT 'Favorite', count(*) FROM (SELECT 1 FROM "Favorite" GROUP BY "userId","videoId" HAVING count(*)>1) x
UNION ALL SELECT 'WatchHistory', count(*) FROM (SELECT 1 FROM "WatchHistory" GROUP BY "userId","videoId" HAVING count(*)>1) x
UNION ALL SELECT 'WatchLater', count(*) FROM (SELECT 1 FROM "WatchLater" GROUP BY "userId","videoId" HAVING count(*)>1) x;
```

实际命中：全部 **0 组**。索引层面：

- `VideoLike_pkey (userId, videoId)`、`Favorite_pkey (userId, videoId)`、`WatchHistory_pkey (userId, videoId)`、`WatchLater_pkey (userId, videoId)`、`Coin_userId_videoId_key (userId, videoId)` — 都是无条件唯一。
- 这五张表**没有 `is_deleted` 列**，不存在“软删后唯一键失效、可以再插一条”的场景；`likeVideo` / `addCoins` 的并发去重正是靠它们。
- 如果将来给点赞加软删（例如“取消点赞保留历史”），必须改成 `WHERE is_deleted = false` 的部分唯一索引，否则会出现同一 (user, video) 多条。当前不需要。

是否需要新增迁移：**否**（现状唯一键已覆盖全部行）。

### 4.2 同邮箱多账号

```sql
SELECT email, count(*) FROM "User" GROUP BY email HAVING count(*)>1;
SELECT lower(email), count(*) FROM "User" GROUP BY 1 HAVING count(*)>1;
```

实际命中：**0 行 / 0 行**；`email <> lower(email)` 0 行，前后空格 0 行。

索引确认存在且为部分唯一：

```
CREATE UNIQUE INDEX "User_email_active_key" ON public."User" USING btree (email) WHERE (is_deleted = false)
```

在克隆库实测：把 `lin` 软删后插入同邮箱新账号 → `INSERT 0 1` 成功；ROLLBACK 后无残留。说明“注销后同邮箱可再建号”的口径成立。

潜在缺口：索引是**大小写敏感**的。当前所有写入路径都会 `trim().toLowerCase()`（`scripts/admin-create-user.ts:90`、`src/app/api/auth/login/route.ts:22`），所以没有实际重复；但数据库本身不阻止 `A@x.com` 与 `a@x.com` 同时作为两个未注销账号存在。以后若新增其它建号入口（CSV 导入、迁移脚本），就会漏。

建议修复：迁移里改为 `CREATE UNIQUE INDEX ... ON "User"(lower(email)) WHERE is_deleted = false`（先确认现有 email 全小写，本次实测为 0 条大写）。是否需要新增迁移：**建议新增**（一次性、无数据回填风险）。

---

## 5. 时间与单位

### 5.1 时间列类型与时区

```sql
SELECT table_name, column_name, data_type FROM information_schema.columns
WHERE table_schema='public'
  AND data_type IN ('timestamp without time zone','time without time zone','time with time zone','date');
SHOW timezone;
```

实际命中：**0 行**（所有时间列都是 `timestamp with time zone` / `Timestamptz(3)`）；会话与库时区均为 `Asia/Shanghai`。没有发现 naive timestamp。

是否需要新增迁移：**否**。

### 5.2 播放进度

```sql
SELECT count(*) FILTER (WHERE h."progressSec" < 0) AS negative,
       count(*) FILTER (WHERE v."durationSec" > 0 AND h."progressSec" > v."durationSec") AS beyond_duration,
       max(h."progressSec" - v."durationSec") AS max_overrun
FROM "WatchHistory" h JOIN "Video" v ON v.id=h."videoId";
```

实际命中：`negative=0`、`beyond_duration=0`、`max_overrun=0`（33 行）。

写入侧在路由里按 `Math.min(floor(raw), durationSec)` 截断（`src/app/api/videos/[id]/progress/route.ts:103`），`progressSec < 0` 直接 400。缺口：如果将来重转码把 `durationSec` 改小（`transcodeQueue.runJob` 会写 `durationSec=probedSec`），历史进度不会回填截断，届时会出现越界；当前没有这种数据。

是否需要新增迁移：**否**（写入侧已截断；若坚持 DB 兜底可加 `CHECK (progressSec >= 0)`，但跨表上限无法用 CHECK 表达）。

### 5.3 弹幕时间点越界

```sql
SELECT count(*) FILTER (WHERE d."timeSec" < 0) AS negative,
       count(*) FILTER (WHERE v."durationSec" > 0 AND d."timeSec" > v."durationSec" + 0.5) AS beyond_duration,
       count(*) FILTER (WHERE d."timeSec" > 86400) AS over_24h
FROM "Danmaku" d JOIN "Video" v ON v.id=d."videoId";
```

实际命中：`negative=0`、`beyond_duration=4`、`over_24h=0`（共 262 行）。

明细（全部在 `seedvid-animation-05`，时长 12 秒）：

| 时间点 | 内容 |
|---|---|
| 28.0s | 求笔刷 |
| 51.5s | 线条好稳 |
| 96.0s | 这段循环我能看一天 |
| 158.0s | 作画监督辛苦了 |

原因：种子对所有稿件套同一组 `DANMAKU_TIMES = [3.6, 12.4, 28.0, 51.5, 96.0, 158.0]`（`prisma/seed-data.ts:881`），不按时长裁剪；而接口层是有校验的（`src/app/api/danmaku/route.ts:112-114`）。新建的 `cintegrity_bootstrap` 上同样命中 4 条，说明这是**种子确定性缺陷**，不是历史脏数据。

影响：播放器按时间窗拉取时，这些弹幕永远不在任何 60 秒窗口内被播放（等于死数据）；如果将来做“全片弹幕密度图”，会把 12 秒视频画到 158 秒。

建议修复：种子按 `Math.min(time, duration - 0.1)` 裁剪或跳过超界行；数据修复用一次性 SQL 删除/截断这 4 行。是否需要新增迁移：**不需要**（不能用 CHECK 跨表限制）。

### 5.4 弹幕颜色越出应用色板

```sql
SELECT color, count(*) FROM "Danmaku"
WHERE color NOT IN ('#ffffff','#ffd76e','#9be7e3','#ffb3c9') GROUP BY 1;
```

实际命中：**3 行** — `#9fd8d0` 1、`#e0d090` 1、`#f0d8b0` 1。

来源：`LEGACY_DANMAKU` 里直接写了色板外的颜色（`prisma/seed-data.ts:778/788/809`），种子绕过了 `normalizeDanmakuColor`；接口路径会回落到白色（`src/lib/danmaku.ts:27`、`src/app/api/danmaku/route.ts:107`）。

影响：目前渲染层不校验，颜色能显示；但与“只有四种固定色”的产品口径不一致，前端若按色板做白名单会静默丢样式。

建议修复：种子改用色板内颜色；数据修复把 3 行映射到最接近的色板色或 `#ffffff`。是否需要新增迁移：可选（`CHECK (color IN (...))`），当前不建议为 3 行加约束。

### 5.5 评论时间异常

```sql
SELECT count(*) FROM "Comment" WHERE "createdAt" > now();                       -- 未来
SELECT count(*) FROM "Comment" c JOIN "Video" v ON v.id=c."videoId"
WHERE c."createdAt" < v."createdAt";                                            -- 早于视频
```

实际命中：

- 快照：未来 **5 行**；早于视频 **24 行**（分布在 6 条视频，最多 5 行/条）。
- 新建种子库：未来 5 行；早于视频 **0 行**。

原因：`seedComments` 把评论时间设为 `publishedAt + (rootIndex+1)*45min`（`prisma/seed.ts:315-332`），`publishedAt` 由 `hoursAgo` 算出。当视频 `hoursAgo` 很小（1/2 小时）时，评论就落在未来；重跑种子时 `Video.createdAt` 被 upsert 更新，而评论按业务键命中后**不会更新 createdAt**（`prisma/seed.ts:288-313`），于是旧评论早于新视频时间。

影响：只影响种子/演示数据的可信度（“评论早于视频发布”），不影响业务计数；但会让按时间排序的演示看起来不自然，也会干扰基于时间的统计。

建议修复：种子对评论时间做 `Math.min(now - 60s, publishedAt + offset)`；重复执行时同步更新已有评论的 `createdAt`（或接受幂等不更新，但把视频 `createdAt` 也保持稳定）。是否需要新增迁移：**不需要**。

### 5.6 枚举取值

```sql
SELECT status, count(*) FROM "Video" GROUP BY status;
```

实际命中：`published 47 / processing 1 / rejected 1 / draft 1` — 都在 schema 注释列出的四个值内。

潜在漂移：`scripts/sweeper.ts:12-15` 会把超时视频写成 `status='failed'`，这个值不在 `prisma/schema.prisma:113` 的注释里；`src/lib/studio.ts:207`、`src/app/watch/[id]/page.tsx:212` 又确实按 `failed` 处理。也就是说同一个概念同时存在 `rejected` 与 `failed` 两种取值，当前数据 0 条 `failed`，但 sweeper 一跑就会造出来。

建议修复：统一为 `rejected`（或把 `failed` 写进 schema 注释并加迁移 CHECK）；是否需要新增迁移：建议加 `CHECK (status IN ('processing','published','rejected','draft'))`，但必须先决定 `failed` 的去留。

其它枚举实测：`User.role` = ADMIN 1 / CREATOR 7 / USER 2；`Video.visibility` = public 49 / private 1；`Danmaku.mode` 全 scroll、`fontSize` 全 24；`VideoSource.label` = 720p/480p/original。均无越界。

### 5.7 其它数值

- `Coin.amount` 分布：1 共 23 行；`amount < 1 OR > 2` 为 0；`User.coin_balance < 0` 为 0。
- `VideoSource` 的 width/height/bitrate/filesize 负数为 0；`FeedItem.duration_sec < 0` 为 0。
- `Session` 过期行 0 / 52。
- `Comment.likeCount` 234 行全为 0 —— 见 §7。

是否需要新增迁移：**否**。

---

## 6. 索引健康

### 6.1 从未被使用的索引

```sql
SELECT relname AS table, indexrelname AS index, idx_scan
FROM pg_stat_user_indexes WHERE idx_scan = 0 ORDER BY 1,2;
```

开发库实测：**53 个索引中 10 个 `idx_scan = 0`**（统计自建库以来，`pg_stat_database.stats_reset` 为空表示从未重置）：

| 表 | 索引 |
|---|---|
| Coin | `Coin_pkey` |
| Danmaku | `Danmaku_pkey`、`Danmaku_userId_createdAt_idx` |
| FeedSource | `FeedSource_enabled_next_fetch_at_idx` |
| Notification | `Notification_recipient_id_createdAt_idx` |
| Report | `Report_pkey`、`Report_status_createdAt_idx` |
| Tag | `Tag_slug_key` |
| User | `User_email_active_key` |
| VideoSource | `VideoSource_pkey` |

说明与限制：

- 4 个是主键（不能删）；其余 6 个是正常业务索引，但开发库只有 3 小时、几十条数据，`seq_scan` 远多于 `idx_scan`（如 Video 4954 次 seq / 1607 次 idx），**“未使用”是小表 + 低流量的结果，不能据此删除**。
- 快照时 Notification / Report 表本身 0 行，相关索引必然为 0；巡检末尾开发库才出现 3 条通知，样本仍不足以判断索引是否会被使用。

### 6.2 左前缀重复

```sql
WITH idx AS (
  SELECT c.relname AS tbl, i.relname AS idx, x.indrelid, x.indexrelid,
         (SELECT array_agg(a.attname ORDER BY k.ord)
            FROM unnest(x.indkey) WITH ORDINALITY k(attnum, ord)
            JOIN pg_attribute a ON a.attrelid=x.indrelid AND a.attnum=k.attnum
           WHERE k.attnum>0) AS cols
  FROM pg_index x
  JOIN pg_class i ON i.oid=x.indexrelid
  JOIN pg_class c ON c.oid=x.indrelid
  JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relkind='r' AND x.indpred IS NULL AND x.indexprs IS NULL
)
SELECT a.tbl, a.idx AS prefix_index, b.idx AS containing_index
FROM idx a JOIN idx b ON a.tbl=b.tbl AND a.indexrelid<>b.indexrelid
WHERE a.cols IS NOT NULL AND b.cols IS NOT NULL
  AND array_length(a.cols,1) < array_length(b.cols,1)
  AND a.cols = b.cols[1:array_length(a.cols,1)];
```

实际命中：**0 行**。

人工复核的“看起来像重复但其实不是”：

- `VideoLike_pkey(userId, videoId)` + `VideoLike_videoId_idx(videoId)`：后者是反查，不是前缀。
- `Coin_userId_videoId_key` + `Coin_videoId_idx`：同上。
- `VideoTag_pkey(videoId, tagId)` + `VideoTag_tagId_videoId_idx(tagId, videoId)`：反向覆盖。
- `WatchLater_pkey(userId, videoId)` + `WatchLater_userId_createdAt_idx(userId, createdAt)`：前者支持 userId 前缀，但排序键不同，不能互相替代。
- `Notification_recipient_id_createdAt_idx` 与 `_read_at_idx`：过滤列不同。

部分索引只有 1 个：`User_email_active_key`（`WHERE is_deleted = false`），见 §4.2。

结论：**没有可安全删除的重复索引，本次不建议新增/删除任何索引**。是否需要新增迁移：**不需要**。

---

## 7. 无来源可校准的计数

`Comment.likeCount` 在 schema 上存在（`prisma/schema.prisma:193`），但没有任何 CommentLike 表或写入路径；实测 234 行全部为 0。

影响：这个字段目前是“永远为 0 的展示位”，不会漂移，也无法对账；一旦前端开始显示评论点赞数，就会永久显示 0，或者需要另建表后回填。

建议修复：要么删列（新迁移），要么补 CommentLike 表并改成同一事务自增（新迁移）。当前不动也可以，但应在文档里标注“未实现”。

是否需要新增迁移：**视产品决定**（删列或建表）。

---

## 8. 修复建议汇总

| 优先级 | 问题 | 修复位置 | 迁移 |
|---|---|---|---|
| P0 | 注销账号不回退 likeCount / favoriteCount，并残留 Coin | `src/lib/account-lifecycle.ts:147-166`：删除前聚合、同事务 decrement；明确 Coin 清理口径 | 否 |
| P0 | purge 按 URL 解析目录，会删掉多视频共享的 `seed-0X` | `src/lib/purge.ts:141-149`：删除前检查其它未删视频是否引用同一 mediaKey；或让种子目录独占 | 否 |
| P1 | 种子弹幕时间超出时长（4 行） | `prisma/seed.ts:229-262` / `prisma/seed-data.ts:881` 按时长裁剪；数据删除 4 行 | 否 |
| P1 | 僵尸转码任务（无原片仍 pending） | `src/server/media/transcodeQueue.ts:251-253`：找不到原片直接永久失败 | 否 |
| P2 | 注销后同邮箱大小写变体可并存 | 迁移改为 `lower(email)` 部分唯一索引 | 是 |
| P2 | `status='failed'` 与 `rejected` 词汇漂移 | 统一取值；必要时加 CHECK | 是（可选） |
| P2 | 种子评论时间落在未来 / 早于视频 | `prisma/seed.ts:315-332` 夹到 `now` 之前 | 否 |
| P2 | 弹幕颜色 3 行越出色板 | `prisma/seed-data.ts:778/788/809` 改色板内颜色；数据映射 | 否（可选 CHECK） |
| P3 | `favoriteCount` 递减没有 `gt: 0` 兜底 | `src/app/api/videos/[id]/favorite/route.ts:61` 改成条件更新 | 否 |
| P3 | `Comment.likeCount` 无来源 | 删列或建 CommentLike 表 | 视决定 |

统一对账 SQL（可做成 `scripts/recount-counters.ts`，建议在修完 P0 后加 cron）：见 §1.1 的 `WITH actual ...` 查询，按视频批量 `UPDATE` 五个计数即可。

---

## 9. 覆盖不到的情况 / 未实测

1. **并发未压测**：点赞/投币/收藏的并发安全来自代码阅读（唯一键 + 条件更新），没有起多进程打并发请求验证；§1.3 的“不会漂移”属于推断。
2. **通知样本很小**：快照时 0 行，巡检末尾补查到 3 行（LIKE/COMMENT，目标都正常）。没有 FOLLOW 通知、没有已注销 actor、没有“软删视频 / 墓碑评论”的通知样本，这些分支只能靠读代码确认 `targetAvailable` / `href=null` 与 `ON DELETE SET NULL` 的行为。
3. **Report 表 0 行**：举报指向已删视频的结构化外键（`video_id`）没有真实样本可查。
4. **统计窗口短**：`pg_stat_user_indexes` 只有开发库自建库（约 3 小时）以来的累计值，低流量下“未使用”不代表生产同样未使用；没有生产库统计。
5. **媒体对账只覆盖本地磁盘**：只比对了 `storage/media` 与 DB，未涉及对象存储/CDN（若生产切到对象存储，§2.4 的共享目录问题形态会变）。
6. **时钟偏差/客户端时区**：只检查了库内时间与服务器时区，没有验证客户端 `clientUpdatedAt` 的设备时钟偏差对 `WatchHistory` 的影响。
7. **没有数据库 CHECK 约束**：计数、状态、颜色、金额全部依赖应用层校验；DB 层无法阻止直接 SQL/导入脚本写入越界值，本次检查只能反映当前数据。
8. **未实测**：软删 30 天后的真实 purge `--apply`（只做了 dry-run）、真实注销流程（只做 SQL 等价模拟并回滚）、真实转码重试（只读任务表现状）。
9. **开发库存在并行写入**：巡检末尾开发库已新增 3 条通知（见 §3.3）。本报告所有开发库数字都取自 14:20 的只读快照 `cintegrity_snapshot`，快照库已在巡检结束后删除；开发库本身未被本次巡检修改。

---

## 10. 复现与清理

```bash
# 1) 克隆开发库（只读快照）
docker exec cindow-dev-db-1 psql -U cindow -d postgres -c 'CREATE DATABASE cintegrity_snapshot;'
docker exec cindow-dev-db-1 sh -c \
  'pg_dump -U cindow -d cindow --no-owner --no-acl | psql -q -U cindow -d cintegrity_snapshot'

# 2) 从零引导（不改开发库；媒体写到 /tmp）
docker exec cindow-dev-db-1 psql -U cindow -d postgres -c 'CREATE DATABASE cintegrity_bootstrap;'
DATABASE_URL="postgresql://cindow:cindow@127.0.0.1:5432/cintegrity_bootstrap?connection_limit=5" \
MEDIA_ROOT=/tmp/cindow-media-check npm run setup

# 3) 清理（巡检结束后执行）
docker exec cindow-dev-db-1 psql -U cindow -d postgres \
  -c 'DROP DATABASE IF EXISTS cintegrity_snapshot;' \
  -c 'DROP DATABASE IF EXISTS cintegrity_bootstrap;'
rm -rf /tmp/cindow-media-check
```

开发库 `cindow` 全程只执行 `SELECT` / `pg_stat_*` 查询，未跑 `migrate deploy`、未跑种子、未改任何行。

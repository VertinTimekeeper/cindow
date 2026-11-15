# 数据库查询性能体检与索引建议

> 体检对象：`/Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08`
> 代码版本：`a804e60`（2026-11-15 11:52）＋当天工作区未提交改动（另有 9 条并行线程在改业务代码，本文按体检时刻的实际源码为准）
> 体检时间：2026-11-15 14:00–15:00 CST
> 复测：2026-11-15 15:00–15:45 CST（同日第二轮。机器同时跑着 9 条并行线程的 `next build`/`tsc`，load average 60–70，
> 绝对毫秒数普遍偏高 1–3 倍；复测只用来判断「形状与量级是否仍成立」，不替代首次体检的绝对值）
> 结论只针对 PostgreSQL 16.16。代码改动只有 `src/lib/queries.ts`；索引与迁移未动。

---

## 三条最关键的结论

1. **搜索链路在 10 万视频规模已经不可用，是唯一「必须现在改」的问题**：实测 `getSearchResults` 主查询 **5.8s**、`getSearchTagFacets` **7.9s**、`getPopularSearchTags` **5.6s**；而且搜索结果页每张封面还会各做一次 **120–263ms** 的全表 `LIKE` 回查（12 张封面 = 12 次）。前者要改写查询 + 可选 trigram，后者只要把 `media_version` 一起查出来就能归零（首页 `home.ts` 已经这么做了，`getFeed` 本轮也改了）。实测 trigram 命中后同类查询 **10ms**，联合改写 **6.4ms**；复测补充：**只对 ≥3 字符或拉丁词成立**，中文两字词抽不出 trigram，见 §1.2。
2. **个人库的「列表」和「总数」是两套问题**：收藏列表 **89ms**、历史列表 **50ms**（用户只有约 2 千条数据）；加 `(userId, createdAt/updatedAt, videoId)` 索引后降到 **0.82 / 0.90ms**（55–108 倍）。但总数 `count(*)` 即使加了索引仍是 **45–81ms**，因为每次都要 JOIN `Video` 做可见性过滤——这不是索引能解决的，需要「只在首页返回总数」或改口径（见待裁决 1）。
3. **有三处「查询形状」问题，收益最大且零 schema 风险**：个人主页 `_count` 一条 SQL **384.9ms** → 拆成 3 个标量 count（普通账号约 **1ms**，2 万粉账号约 **51ms**，原文的 2.06ms 是跨用户对比，见 §3.1 P0-3 修正）；Prisma 游标深翻页到第 1 万条 **30.9ms**，加索引也仍有 **63.6ms** → 改用行值比较 `(createdAt,id) < (?,?)` 后 **0.53ms**；封面签名按路径回查（见结论 1）。这三处不需要任何新索引。

**本轮（15:35）已落地**：`src/lib/queries.ts` 的 `getFeed` 改成一条 JOIN SQL + `media_version` 直接签名 + `(createdAt,id)` 行值游标。复测：首屏 12 张封面 **84–144ms → 0.1ms**，深翻页 **12.5ms → 0.11ms**。`search.ts` / `personal.ts` 的同类问题不归本轮，仍待各自线程。

现有首页最新/新鲜、视频详情、评论树、通知、转码领取在本次数据集下都在 **1ms 级**，不要为了「以防万一」继续加索引：实测给通知再加一条复合索引反而从 0.21ms 变成 0.36ms，`WatchHistory` 的复合索引本身也有 28MB、且每次进度写入都要维护。

---

## 0. 体检口径与复现方式

### 0.1 数据集规模

用 `docker compose` 里的 PG 起了一个临时库 `perf_review_tmp_1115`，`prisma migrate deploy` 建表后灌入如下合成数据（体检结束已删除）：

| 表 | 行数 | 表+索引体积 |
| --- | ---: | ---: |
| Video | 100,000 | 60 MB |
| Comment | 404,200 | 114 MB |
| Danmaku | 805,000 | 151 MB |
| VideoLike | 999,714 | 120 MB |
| WatchHistory | 601,899 | 94 MB |
| Favorite | 301,977 | 47 MB |
| Follow | 319,857 | 29 MB |
| Notification | 400,000 | 135 MB |
| FeedItem | 60,000 | 19 MB |
| TranscodeJob | 10,000 | 1.7 MB |
| **整库** | — | **1,029 MB** |

数据分布刻意贴近真实：视频 92% published、97% public、1% 下架、2% 软删；标签每视频 3 个；热点样本 `u000001` 有 2,019 收藏 / 2,037 历史 / 2,008 稍后再看 / 5,023 通知 / 19,999 粉丝，热点视频 `v0000001` 有 4,204 条评论（3,000 根 + 1,204 回复）。

### 0.2 测量方法

- **Prisma 查询**：用项目已生成的 Client 跑真实查询，捕获 `query` 事件里的 SQL 与参数，再把参数还原为字面量后执行 `EXPLAIN (ANALYZE, BUFFERS)`。本文的 SQL 就是 Prisma 实际下发的那条（含 `("createdAt" = $1 AND id <= $2) OR ...` 这类游标展开）。
- **手写 SQL 模块**（`home.ts` / `search.ts`）：在临时库打开 `log_statement=all` 跑真实函数，直接取 PostgreSQL 的 `duration` 与参数。搜索链路的 5.8s/7.9s/5.6s 是真实执行耗时，不是估算。
- 单次执行、缓存已热；文中所有毫秒数都是本机 Docker（Apple Silicon）上的实测值。生产机器更快或更慢都可能，**看数量级与计划形状，不要照抄绝对值**。

### 0.3 复现

```bash
# 1) 临时库（不要用开发库名）
docker exec <pg容器> psql -U <user> -d postgres -c 'CREATE DATABASE perf_review_tmp;'
DATABASE_URL='postgresql://.../perf_review_tmp' npx prisma migrate deploy

# 2) 灌数据（生成脚本按上表规模写 generate_series 即可）
# 3) 依次执行本文 SQL，再建第 3 节的索引复测
# 4) 用完删库
docker exec <pg容器> psql -U <user> -d postgres -c 'DROP DATABASE perf_review_tmp WITH (FORCE);'
```

---

## 1. 查询清单与实测

单位 ms。`基线` = 当前索引；`加索引后` = 只建了第 3 节列出的候选索引，未改 SQL；`改写后` = 同时改了查询形状。

### 1.1 首页与 feed

| 入口 | 实现 | SQL 形态（要点） | 基线 | 加索引后 | 结论 |
| --- | --- | --- | ---: | ---: | --- |
| 首页「最新」 | `getLatestFeed` `src/lib/home.ts:428` | 单条 `Video JOIN User LEFT JOIN Category`，`ORDER BY createdAt DESC, id DESC LIMIT 13` | 0.63 | — | 好 |
| 首页「新鲜」 | `getFreshVideos` `home.ts:405` | 同上 + `publishedAt >= now()-24h` | 0.87 | — | 好 |
| 首页「推荐」 | `getRecommendedVideos` `home.ts:327` | `(categoryId IN (...) OR EXISTS VideoTag)` + `NOT EXISTS WatchHistory`，`LIMIT 40` | 11.9 | — | 可接受 |
| 首页「口味」 | `getHomeContext` | `WatchHistory/VideoLike/Favorite` UNION ALL → `VideoTag JOIN Tag` 聚合 + 分区聚合 | 103.4 | — | 中，随历史增长 |
| 分区/作者/API 列表首屏 | `getFeed` `src/lib/queries.ts:86` | **已改写**：一条 `Video JOIN User LEFT JOIN Category` SQL，`media_version` 随卡片取出，封面直接签名 | 3.9（复测 min） | — | 好（旧形状 0.76 + 12×7–12） |
| feed 第二页 | 同上 | 同上 + 行值游标 `(createdAt,id) < (?,?)` | 1–2 | — | 好 |
| feed 深翻页（第 1 万条） | 同上 | **已改写**：tuple seek，不再从最新往回扫 | **0.11**（纯 SQL）/ 2.9（含签名的 `getFeed`，负载下） | — | 好；旧形状复测 12.5ms、丢弃 1 万行 |
| 分区 feed | `getFeed` + `category.slug` | `categoryId` 走索引后再按 createdAt 排序 | 0.53 | 0.25 | 现在够用 |
| 作者 feed | `getFeed` + `author.username` | `authorId` 索引后排序少量行 | 0.25 | 0.54 | 现在够用 |

深翻页的实测计划（基线）：`Index Scan Backward using Video_createdAt_id_key`，`Rows Removed by Filter: 11,104`，`Buffers: shared hit=11,263`。索引确实用上了，但过滤条件不在索引里，**翻得越深线性变差**。

### 1.2 搜索与标签筛选

| 入口 | 实现 | SQL 形态 | 实测 | 结论 |
| --- | --- | --- | ---: | --- |
| 搜索结果 | `getSearchResults` `src/lib/search.ts:251`（15:30 复测：实现已改为在 SQL 内 `lower(translate(...))` 归一化 + 全标签 `string_agg` 后 LEFT JOIN，形状仍是整段素材化） | `WITH norm AS MATERIALIZED` 扫全部可见视频（含 `GROUP BY` 全部 VideoTag 的聚合表）→ 拼 `search_text` → 多词元 `LIKE` → 打分排序 | 首次 5,821；复测 **2,060–3,034**（本机合成库更窄，见 §0.1 注） | 不可用 |
| 搜索标签条 | `getSearchTagFacets` `search.ts:368` | 同上 CTE 再 `JOIN VideoTag/Tag GROUP BY` | **7,943** | 不可用 |
| 热门标签 | `getPopularSearchTags` | 同上，无关键词，`LIMIT 8` | **5,639** | 不可用 |
| 分区标签条 | `getTagFacets` `queries.ts:203` | `VideoTag GROUP BY tagId`，`where.video` 带分区/关键词 | 206.4（关键词 1,030.6） | 慢，每次分区页都跑 |
| 标签筛选 all（2 个标签） | `getFeed` `queries.ts:104` | 每个标签一个 `EXISTS` + `Hash Semi Join`，再排序 | 6.5 | 当前可用，随标签密度变差 |
| 关键词筛选（旧 Prisma 形状） | `getFeed` | `title/description LIKE '%kw%' OR EXISTS Tag.name LIKE`，走时间索引倒扫 + 全表过滤 | 191.2 | 差，无 trigram |

搜索侧还有一处隐藏成本：`getSearchResults` 返回后对每张封面调用 `signedThumbUrl(video.coverUrl)`（`search.ts:332`），没带 `mediaVersion` → 每张封面走一次按路径回查，实测首轮 **122–263ms/张**；本轮在 100k 合成库上复测，12 张并发 **84–144ms**（中位 143.6）。`src/lib/queries.ts` 的 `getFeed` 已在 15:30 修掉（见 §3.1 P0-2），`search.ts` / `personal.ts` 仍是旧写法。

**trigram 的关键限制（复测新增）**：`pg_trgm` 对 LIKE 模式只能抽取**完整 3 字符**的 trigram。
- 拉丁词 ≥3 字符（如 `snow`）正常走 GIN：10 万行里 60 行命中，**3.0ms**（含 recheck）。
- 中文 3 字（如 `雪山峰`）也正常：50 行命中，**3.1ms**；接上标签聚合与打分的完整改写查询 **2.2–11.9ms**，与首次记录的「6–10ms」吻合。
- 中文 **2 字**关键词（旅行、教程、音乐这类最常见的输入）抽不出任何 trigram，GIN 计划退化成「全索引扫描 + recheck」：实测命中 102,290 条索引项、recheck 掉 99,941 条，**181.9ms**，比不用索引更差；Planner 在 2%~3% 选择性下也会主动改回 Seq Scan（约 70–135ms）。
  所以「加 trigram 就 6–10ms」只对「≥3 字符或拉丁词」成立；中文两字词需要换方案（`pg_bigm`、带分词的中文检索，或外部搜索服务）。

### 1.3 视频详情、评论

| 入口 | 实现 | 实测 | 结论 |
| --- | --- | ---: | --- |
| 视频详情 | `getVideoDetail` `queries.ts:247`（`findFirst` + author/category/sources/tags 四条关系查询） | 0.10–0.15 | 好 |
| 续播点 + 历史开关 | 同函数 `:261` | 0.07 / 0.09 | 好 |
| 评论树根列表 | `listVideoComments` `src/lib/comments.ts:60`（`parentId IS NULL` + 回复 `IN` 子查询） | 1.97 + 0.55 | 好（视频 4,204 条评论） |
| 当前用户自己的评论 id（删按钮） | 评论路由 | 2.54 | 偏慢；加部分索引后 0.12 |

评论树的计划是 `Comment_videoId_createdAt_idx` 倒扫后再过滤 `parentId IS NULL`；这个视频回复占比 29%，所以只多扫了少量行。**回复占比高或评论上万的视频会明显变差**，建议用部分索引兜住（见 3.1）。

### 1.4 个人库（历史 / 收藏 / 稍后再看）

| 入口 | 实现 | SQL 形态 | 基线 | 加索引后 | 结论 |
| --- | --- | --- | ---: | ---: | --- |
| 收藏列表 | `api/library/favorites` + `personal.ts` | `Favorite JOIN Video JOIN User`，`ORDER BY createdAt DESC, videoId DESC LIMIT 21` | **89.2** | **0.82** | 缺 `(userId, createdAt, videoId)` |
| 收藏总数 | 同上 | `count(*)` + 可见性 JOIN | **67.6** | 45.8 | 索引救不了，见 2.3 |
| 历史列表 | `api/library/history` | `WatchHistory JOIN Video JOIN User`，`ORDER BY updatedAt DESC` | **50.0** | **0.90** | 缺 `(userId, updatedAt, videoId)` |
| 历史总数 | 同上 | `count(*)` + JOIN | **50.6** | 81.3 | 同上 |
| 历史「未看完」 | 历史路由手写 SQL | 同表 + `progressSec/duration` 比例过滤 | 未单独实测（形状同上，受同一索引影响） | — | 未实测 |
| 稍后再看列表 | `api/library/watch-later` | `ORDER BY createdAt DESC, videoId DESC` | 0.42 | 4.27 | 已有 `(userId, createdAt)`，够用；4.27 是计划翻转噪声 |
| 稍后再看总数 | 同上 | `count(*)` + JOIN | 51.3 | 51.5 | 同总数问题 |

个人库列表还会对 21 张封面逐个 `signedThumbUrl(coverUrl)`（`personal.ts:32`），同样是 21 次 120–263ms 的回查。

### 1.5 通知、RSS、转码队列、关注/主页

| 入口 | 实现 | 实测 | 结论 |
| --- | --- | ---: | --- |
| 通知列表 | `listNotifications` `notifications.ts:210`（`recipientId` + `ORDER BY createdAt DESC, id DESC LIMIT 21`） | 0.21 | 好，现有索引够 |
| 未读数 | `countUnreadNotifications` `:88`（`recipientId + readAt IS NULL`） | 1.03 | 好 |
| RSS 条目 | `getRssItems` `src/lib/rss/queries.ts:69`（`source.enabled` + `publishedAt DESC NULLS LAST`） | **65.1** | 索引方向/空值序不匹配，见 2.2 |
| RSS 源 + 每源条目数 | `getRssSources` `:34`（`_count.items`） | 27.9 | 全表数 FeedItem |
| 转码领取 | `claimNextJob` `src/server/media/transcodeQueue.ts:168`（`status='pending' AND nextAttemptAt<=now()`） | 1.26 | 好，`(status, nextAttemptAt)` 正好命中 |
| 转码回收 | `reclaimStuckJobs` `:91`（`status IN (...) AND createdAt < cutoff`） | 1.00 | 当前好；无 createdAt 索引，任务量到 10 万再看 |
| 粉丝数/关注数 | `follow.count` | 首轮 **55.9**（`followingId` 无索引）；15:30 复测该索引已随 `20261116000000_library_list_and_follow_indexes` 落库，2 万粉丝的粉丝数 **13.3**（纯 count）/ **40.0**（再 JOIN User 过滤注销） | 中；随粉丝量线性 |
| 个人主页头部 | `u/[username]` 的 `_count` | 首轮 **384.9**；复测 **534.8**（热点用户）/ **720–790**（20 粉的普通用户） | 最差的单条查询，且**与用户大小无关**（见 P0-3 的修正） |
| 创作中心列表 | `studio_video_list` | 0.45 | 好 |

---

## 2. 三类问题

### 2.1 缺索引导致顺扫

| 表 | 查询 | 实测 | 缺失索引 |
| --- | --- | ---: | --- |
| `Favorite` | 收藏列表按 `userId + createdAt` | 89.2ms，222 buffers（Bitmap + Sort 2,019 行） | `("userId","createdAt" DESC,"videoId" DESC)` |
| `WatchHistory` | 历史列表按 `userId + updatedAt` | 50.0ms，248 buffers | `("userId","updatedAt" DESC,"videoId" DESC)` |
| `Follow` | 粉丝数 `where followingId` | 55.9ms，2,401 buffers（全表顺扫） | `("followingId")` |
| `Comment` | 评论树根 / 自己的评论 | 1.97ms / 2.54ms | 部分索引（根评论、未删评论） |
| `FeedItem` | 条目按 `publishedAt DESC NULLS LAST` | 65.1ms，1,310 buffers（Seq Scan 6 万行 + Sort） | `(published_at DESC NULLS LAST, id DESC)` |
| `FeedItem` | 每源条目数 | 27.9ms | `(source_id)` |

### 2.2 索引存在但用不上

1. **`FeedItem_published_at_id_idx` 用不上**：索引是默认 `ASC NULLS LAST`，查询要 `publishedAt DESC NULLS LAST`；倒着扫索引得到的是 `DESC NULLS FIRST`，与排序不一致，于是 Planner 直接 `Seq Scan + Sort`。加方向明确的索引后 65.1 → **2.2ms**。
2. **`Video_createdAt_id_key` 只能「用上但过滤」**：feed 的 `status/visibility/is_hidden/is_deleted` 不在索引里，深翻页时每翻一页都要从时间索引倒扫并丢弃 1 万多行（`Rows Removed by Filter: 11,104`）。这不是索引失效，而是**过滤列不在索引里**；真正的解法是 2.3 的游标改写（`getFeed` 已改），部分索引只是锦上添花（见 3.2）。
3. **`Tag.name` 的 ILIKE 走不上唯一索引**：`Tag` 只有 3,000 行，现在问题不大（每次标签筛选多两次小表顺扫），但 `ILIKE '%x%'` 在语义上就注定用不了 btree；要加速只能 trigram。
4. **`Notification` 已有 `(recipientId, createdAt)` 就够**：再加 `(recipientId, createdAt DESC, id DESC)` 实测 0.21 → 0.36ms，属负收益，**不要加**。

### 2.3 查询形状本身需要改

| 问题 | 位置 | 实测 | 为什么索引没用 |
| --- | --- | --- | --- |
| 封面签名按路径回查（N+1） | ~~`queries.ts:135`~~（已修）、`personal.ts:32`、`search.ts:332` | 首轮 122–263ms/张；复测 12 张并发 84–144ms。`getFeed` 改带 `media_version` 后 12 张 **0.1ms** | 查询是 `id=$1 OR coverUrl LIKE '%/media/v123/%' OR EXISTS(VideoSource.url LIKE ...)`，前后两个 `LIKE` 让任何 btree 都失效，每次都扫 10 万行 |
| 个人主页 `_count` | `u/[username]/page.tsx` 的 `_count` | 384.9ms（复测 535–790ms） | Prisma 把三个计数编成三条「全表 GROUP BY」子查询再 LEFT JOIN：Video 10 万、Follow 42 万 ×2，**与只看一个用户无关**；20 粉的账号也照样 700ms+ |
| 个人库总数 | 三个 library 路由 | 45–81ms | `count(*)` 需要 JOIN Video/User 判断可见性；2 千行 × 每行回表的下限也有 **33ms** |
| 深翻页游标 | ~~`queries.ts:114`~~（已修） | 首轮 30.9ms @ 1 万条；复测旧形状 12.5ms、丢弃 1 万行；tuple seek **0.11ms** | Prisma 把游标展开成两个 OR 条件，不能做行值 seek，只能从最新往回扫 |
| 搜索整表归一化 | `search.ts:267` | 5.8s | `WITH norm AS MATERIALIZED` 先物化全部可见视频并聚合全部标签，任何过滤都在物化之后 |
| 标签条每次现算 | `queries.ts:159`、`search.ts:362` | 86–206ms / 0.58–7.9s | 聚合范围是「该分区/关键词下全部视频 × 全部标签」，没有可用的预聚合 |

---

## 3. 可执行建议

### 3.1 现在就该做（P0，不需要等数据量）

#### P0-1 个人库、粉丝、评论的索引

```sql
-- Favorite：收藏列表，createdAt 不变，不影响 HOT
CREATE INDEX "Favorite_userId_createdAt_videoId_idx"
  ON "Favorite" ("userId", "createdAt" DESC, "videoId" DESC);

-- WatchHistory：历史列表；注意 updatedAt 每次写进度都会变，写入放大见「代价」
CREATE INDEX "WatchHistory_userId_updatedAt_videoId_idx"
  ON "WatchHistory" ("userId", "updatedAt" DESC, "videoId" DESC);

-- 粉丝数/关注页
CREATE INDEX "Follow_followingId_idx" ON "Follow" ("followingId");

-- 评论树根：只索引根评论，体积约为全量索引的 3/4
CREATE INDEX "Comment_videoId_root_createdAt_idx"
  ON "Comment" ("videoId", "createdAt" DESC, "id" DESC)
  WHERE "parentId" IS NULL;

-- 当前用户自己的评论 id（删除按钮），只索引未删行
CREATE INDEX "Comment_videoId_userId_active_idx"
  ON "Comment" ("videoId", "userId")
  WHERE "deletedAt" IS NULL;

-- RSS 条目：方向 + NULLS 必须与查询完全一致，否则 Planner 仍然不用
CREATE INDEX "FeedItem_publishedAt_id_desc_idx"
  ON "FeedItem" (published_at DESC NULLS LAST, id DESC);

-- RSS 每源条目数
CREATE INDEX "FeedItem_sourceId_idx" ON "FeedItem" (source_id);
```

**落地状态（15:45 核对）**：`Favorite_userId_createdAt_idx`、`WatchHistory_userId_updatedAt_idx`、`Follow_followingId_idx` 已由索引线随迁移 `20261116000000_library_list_and_follow_indexes` 落库（方向是默认 ASC，反向扫描即可满足 DESC 排序，无需带 `DESC` 重建）。**仍未建**：`Comment` 的两条部分索引、`FeedItem` 的两条索引（见文末「交回索引线」）。

**收益（实测）**：收藏列表 89.2 → **0.82ms**；历史列表 50.0 → **0.90ms**；粉丝数 55.9 → **18.1ms**；评论根 1.97 → **0.52ms**；自己的评论 2.54 → **0.12ms**；RSS 条目 65.1 → **2.2ms**；RSS 源计数 27.9 → **12.5ms**。

**代价（实测体积）**：Favorite 14MB、WatchHistory 28MB、Comment 根 17MB、Comment 用户 10MB、FeedItem 1.8MB+0.4MB、Follow 2.6MB（对应 1,029MB 的库，约 +7%）。
- `WatchHistory` 的索引包含 `updatedAt`，而 `writeWatchProgress` 每次都会更新它 → **HOT 失效**，每次进度写入多维护一条索引项。收益（50ms→0.9ms，且随用户历史线性放大）远大于这个成本，接受。
- `Favorite.createdAt` 不变，`Follow` 只增删，`Comment` 只插入，均不影响 HOT。
- 在线建索引要用 `CREATE INDEX CONCURRENTLY`；Prisma 迁移默认在事务里执行，`CONCURRENTLY` 会报错，需要在发布窗口手工执行后 `prisma migrate resolve --applied`，或单独写成非事务迁移脚本。当前表都在百万行以下，低峰期直接 `CREATE INDEX` 也可接受。

#### P0-2 封面签名改为「带着版本号签」，删掉按路径回查

`src/lib/media-sign.ts` 已经支持 `signedThumbUrl(coverUrl, mediaVersion)`；问题是列表的 select 都没取 `media_version`：

- `src/lib/queries.ts` 的 `getFeed`：**已改完**（15:35）。`getFeed` 改成一条 SQL，把 `v."media_version" AS "mediaVersion"` 一起查出来，`signedThumbUrl(row.coverUrl, row.mediaVersion)` 直接签名。
- `src/lib/personal.ts` 的 `VIDEO_CARD_SELECT` 加 `mediaVersion: true`，`:32` 传给 `signedThumbUrl`；**未改**（不归本轮）。
- `src/lib/search.ts` 的 `SEARCH_SELECT` 加 `mediaVersion: true`，`:332` 传入；**未改**（不归本轮）。
- `src/lib/rss/queries.ts` 的 `resolveCover` 也按路径回查，但 `FeedItem` 没有 `mediaVersion` 列，要修得先加列，属 schema 变更（**未做**）。

**收益（复测）**：`getFeed` 首屏 12 张封面从 **84–144ms** 降到 **0.1ms**（12 张并发，同一临时库）。
**代价**：几乎为零，只多取一个整型列。`mediaVersionForPath` 仍需保留给单条详情/编辑页（那边只查 1 次且可用 PK 优化，见 P2-2）。

#### P0-3 个人主页三个计数拆开算

`u/[username]/page.tsx` 不再用 `_count`，改成三个独立 `count()`（都用 P0-1 的索引）：

```ts
const [videos, followers, following] = await Promise.all([
  prisma.video.count({ where: { authorId: user.id, status: "published", visibility: "public", isHidden: false, isDeleted: false } }),
  prisma.follow.count({ where: { followingId: user.id, follower: { isDeleted: false } } }),
  prisma.follow.count({ where: { followerId: user.id, following: { isDeleted: false } } }),
]);
```

**收益（复测修正）**：原文「384.9 → 2.06ms（约 175 倍）」是**跨用户**对比，不成立。15:35 在同一临时库上分层复测：

| 账号 | `_count`（现状） | 三段标量 count |
| --- | ---: | ---: |
| 普通用户（20 粉 / 21 关注 / 5 作品） | 720–790ms | **0.96–1.08ms**（videos 0.2 + followers 0.4 + following 0.4 量级） |
| 热点用户（19,999 粉） | 534.8ms | **50.8ms**（粉丝数随行数线性，含 JOIN User 过滤注销） |

正确说法：`_count` 的成本**与用户大小无关**（30 万级的全表 GROUP BY），所以 20 粉的账号也要 700ms；拆开后普通用户 ~1ms、2 万粉 ~51ms。对 99% 的账号是「700ms → 1ms」，热点账号是「535ms → 51ms」。
**代价**：多两次往返（可并行），无 schema 变更；粉丝数仍随粉丝量线性，到 5 万粉再考虑计数器（P2-1）。

#### P0-4 深翻页改用行值比较

`getFeed` 的深页（或所有带 cursor 的页）改成与 `home.ts` 一致的 `$queryRaw`，排序键直接做 tuple seek：

```sql
WHERE v.status = 'published' AND v.visibility = 'public'
  AND v.is_hidden = false AND v.is_deleted = false
  AND (v."createdAt", v.id) < ($1, $2)
ORDER BY v."createdAt" DESC, v.id DESC
LIMIT 13;
```

**收益（实测）**：第 1 万条处 30.9ms / 11,263 buffers → **0.53ms / 16 buffers**，且不再随翻页深度变差。15:35 复测：旧 Prisma 形状 12.5ms、丢弃 10,000 行；tuple seek 0.11ms / 4 buffers；带上 User/Category JOIN 的完整列表 0.78–1.0ms。`getFeed` 已整体改成这条 SQL（首屏也走同一条，避免两套过滤口径）。
**代价**：`getFeed` 的过滤条件从 Prisma 对象改成 `Prisma.sql` 片段，新增标签/关键词条件时要同时改这里（已在 `tagCondition` 里集中一处）。

#### P0-5 标签条先缓存，别再每次现算

`getTagFacets` / `getSearchTagFacets` / `getPopularSearchTags` 的计数不要求实时，按 `(category|q, tagMode)` 缓存 30–60 秒即可（进程内 LRU 或 Next 的 `unstable_cache`）。

**收益**：命中时 **86–206ms → ~0ms**；搜索页最坏路径少掉 7.9s。
**代价**：最多 60 秒的计数陈旧；发布/下架后标签条数字短暂不一致。这是产品可接受度问题，见待裁决 3。

**落地状态**：未做。`getTagFacets` 在 `queries.ts`（归本轮），但缓存时长要等裁决 3；`getSearchTagFacets` / `getPopularSearchTags` 在 `search.ts`（不归本轮）。

### 3.2 到某个数据量再做（P1/P2）

| 项 | 触发条件 | DDL / 做法 | 收益 | 代价 |
| --- | --- | --- | --- | --- |
| 搜索加归一化列 + trigram | 现在就建议做第一步；搜索服务到 30 万视频再换 | `CREATE EXTENSION pg_trgm;` + `title_norm` 生成列 + `GIN (title_norm gin_trgm_ops)`；查询改为「先在索引上过滤，再 JOIN 标签聚合」 | 实测同类查询 5.8s → **10.0ms**（单标题）/ **6.4ms**（标题+简介+标签 UNION） | GIN 索引写入更贵（改标题时）、体积随文本增长；需要迁移加列与扩展 |
| feed 部分索引 | 视频 > 50 万，或公开视频占比 < 80% | `CREATE INDEX ... ON "Video" ("createdAt" DESC, id DESC) WHERE status='published' AND visibility='public' AND is_hidden=false AND is_deleted=false` | 只对「未改写的游标」有边际帮助；改写后收益 < 0.2ms | 3.5MB；可见性规则一改就要重建索引 |
| 分区/作者复合索引 | 单分区 > 10 万，或单作者 > 1 千稿 | `("categoryId","createdAt" DESC,id DESC)` / `("authorId","createdAt" DESC,id DESC)`，随后可删单列 `Video_categoryId_idx` / `Video_authorId_idx` | 分区 feed 0.53 → 0.25ms（当前不值得） | 各 4.9MB；单列索引可回收 |
| 个人库总数改造 | 现在就建议做 | 只在无 cursor 的首屏返回 `total`，后续页不带；或口径改为只数关系表（不含可见性 JOIN） | 45–81ms → **1.5–3.6ms**（不做可见性过滤） | 口径变化，需产品确认（待裁决 1） |
| 粉丝/关注计数器 | 单用户粉丝 > 5 万 | `User.followerCount/followingCount` + 关注事务内自增 | 18ms → O(1) | 双写一致性、历史数据回填 |
| 标签聚合预计算表 | 分区/搜索 QPS 上来后 | `TagFacetCount(scope, tagId, count)`，发布/下架时增量更新或夜间重建 | 彻底消除 86ms–7.9s | 需要额外表与一致性维护 |
| 搜索服务 | 视频 > 30 万，或搜索 p95 > 300ms | Meilisearch/Typesense | 相关度、分词、拼写容错都更好 | 多一个组件与同步链路 |
| 转码回收索引 | TranscodeJob > 10 万 | `(status, "createdAt")` | 1.0ms → 更低 | 当前无需 |
| 清理冗余索引 | 观察 `pg_stat_user_indexes` 后 | 加复合索引后删 `Video_authorId_idx`、`Video_categoryId_idx`；`FeedItem_published_at_id_idx` 若无其他查询使用也可删 | 减少写放大与体积 | 需先在预发观察 `idx_scan` |

**不要做的**：
- 不要给 `Notification` 再加 `(recipientId, createdAt DESC, id DESC)`（实测变慢）。
- 不要给 `Video.coverUrl` / `VideoSource.url` 加 btree：查询是前后模糊 `LIKE '%...%'`，用不上；按 P0-2 去掉回查才是正解。
- 不要为了 feed 的 filter 列单独建 4 个索引；要么部分索引，要么改游标。

---

## 4. `viewCount` 冗余列专项复核

结论：**保留 `viewCount` 冗余列，按第 22 轮原子自增，不改为实时 COUNT。** 数据不支持删除。

### 4.1 实测数据

| 指标 | 实测 |
| --- | --- |
| 单次 `UPDATE Video SET viewCount = viewCount + 1` | 0.617ms，36 buffers |
| 同一条热门视频，16 并发持续 10s | **456 tps**，平均延迟 **35.1ms**（行锁串行化）；15:40 复测两次：**295 tps / 平均 53ms**（load avg 67）与 **772 tps / 平均 20.5ms**（load avg 39） |
| 追加写入事件表 `INSERT`，16 并发 | **2,402 tps**，平均延迟 6.7ms |
| 事件表实时 `COUNT(*)`（单视频 100 万条） | **109.6ms**，7,780 buffers |
| 近 7 天 `COUNT(*)`（同 100 万条） | 24.3ms |
| `COUNT(DISTINCT ...)` | **302.2ms** |
| `Video.viewCount` 更新 HOT 比例 | **95.8%**（`n_tup_hot_upd / n_tup_upd`） |

> 复测口径：16 条连接对同一条视频 `UPDATE ... viewCount + 1` 跑 10s，先预热 200 次。两次复测分别 295 / 772 tps，
> 只随机器负载变化（load 67 → 39）；首轮的 456 落在这个区间内，结论（行锁串行化、写吞吐在几百 tps、读是 O(1)）不变，
> 但**不要把任何一个绝对值当容量上限**。

### 4.2 解读

- 实时 COUNT 的前提是「有逐次播放事件表」，而现在**库里根本没有这张表**（`docs/open-questions-studio.md` 也确认了）。删除 `viewCount` 不是「省一列」，而是「新加一张每播放一行的事件表 + 每次详情页读都做一次 110–300ms 的聚合」。
- 写入侧：事件表确实更快（2,402 vs 456 tps），但播放页每次都要读计数；读侧 0.6ms vs 110ms，差距 180 倍。热门视频的写竞争还可以用「按秒合并/异步批量 +1」缓解，而实时 COUNT 的读成本无法缓解。
- 空间：`viewCount` 是 4 字节定长，100 万视频约 4MB，相比事件表（100 万播放 ~50MB+索引）可以忽略。
- HOT 95.8% 说明只要**不把 `viewCount` 放进任何索引**，自增就是 HOT 更新，不会引起索引写放大。第 3 节的所有候选索引都不包含 `viewCount`，保持这个性质。
- 需要「作者自己观看是否计入」「unlisted/private 是否计入」属于口径问题，不是性能问题；性能上无论怎么定，都应保留累计列，实时明细另表按需加。

---

## 5. 未实测与风险

1. **未实测 > 100 万视频 / > 1,000 万评论**：本地造这个量成本过高。文中对深翻页、标签聚合、搜索的增长判断基于「线性扫描 + 实测计划形状」，属于外推，接入生产前建议在预发按 3 倍数据复测。
2. **未实测生产并发与连接池**：除 `viewCount` 的 pgbench 外，其余都是单会话 EXPLAIN；高并发下 buffer 命中率、锁等待会不同。
3. **历史「未看完」手写 SQL 未单独测量**：它与历史列表共用 `WatchHistory` 的访问路径，加索引后应同量级改善，但未逐条跑。
4. **搜索数字是单次冷/温混合**：`5.8s / 7.9s / 5.6s` 为真实执行一次的结果；首次执行含 JIT/缓存未热因素，重复执行可能略低，但不会改变「秒级」的结论。
5. **仓库在并行改动**：本文引用的是体检时刻（`a804e60` + 工作区改动）的源码。15:30 复测时 `queries.ts` 已由本轮改写；`search.ts` 也已换成「SQL 内归一化 + `string_agg` 标签」的写法（行号与首轮不同）。其余线程若再改这些文件，行号需重新核对。
6. **索引收益依赖可见性口径不变**：部分索引的 `WHERE` 必须与查询谓词完全一致，任何「可见性规则」调整（例如新增 `visibility='unlisted'` 的入口）都要同步改索引，否则会静默退化为顺扫。
7. **复测数据集比首轮小**：复测临时库 `perf_verify_1115` 只包含 Video 10 万、VideoTag 30 万、Favorite 32 万、WatchHistory 60 万、Follow 42 万、User 2 万，整库 132MB（首轮 1,029MB，另有 Comment/Danmaku/Notification）。所以复测的绝对值不能和首轮逐格对比；**凡是首轮回填「秒级」的搜索，复测仍是 2–3s，形状结论一致**。
8. **复测机器被占满**：15:00–15:45 期间 load average 60–70，同一查询的 5 次结果能差 5–8 倍。本文复测数字一律取多次里的最小值，并在括号里标注并发/次数；不要拿它当容量规划依据。

---

## 6. 待裁决

1. **个人库总数是否必须精确、是否必须与列表同口径？**
   - 现状：每次翻页都 `count(*)` + 可见性 JOIN，45–81ms；只数关系表 1.5–3.6ms，但会把「已下架/软删」的收藏也算进总数。
   - 选项：A) 只在首屏返回 total，后续页不带（推荐，零口径变化）；B) 接受「总数含失效条目」；C) 给用户加 `favoriteCount` 等冗余计数（写入放大）。
2. **搜索走自建还是外部服务？**
   - 自建：生成列 + pg_trgm，实测 6–10ms，但**只对 ≥3 字符/拉丁词成立**；中文两字词（旅行、教程）抽不出 trigram，GIN 反而更慢（见 §1.2 复测）。真要自建中文搜索，得用 `pg_bigm` 或带分词的方案，不是「装个 pg_trgm」就够。
   - 外部：Meilisearch/Typesense，效果最好，但多一个组件与同步链路。
   - 需要决定「现在做到哪一步」，以及是否允许为本轮新增 `pg_trgm` 扩展与生成列迁移。
3. **标签条允许多少秒的陈旧？**
   - 缓存 30–60 秒可把 86ms–7.9s 降到接近 0；需要产品确认发布/下架后计数短暂不一致是否可接受。
4. **`viewCount` 的口径**（与 `docs/open-questions-studio.md` 重叠）：作者本人观看是否计入、unlisted/private 是否计入。性能结论是保留冗余列，但口径决定未来是否还要补播放明细表。
5. **是否现在清理冗余索引**：`Video_authorId_idx` / `Video_categoryId_idx` 会被复合索引覆盖，`FeedItem_published_at_id_idx` 可能不再被使用；需要先在预发看 `pg_stat_user_indexes.idx_scan` 再删，避免误伤其他线程尚未合入的查询。

---

## 7. 交回索引线（本轮不改 `prisma/**`）

P0-1 里已经落库的是收藏、历史、`Follow(followingId)` 三条；还差下面三条，按一句话交回：

1. `Comment` 加部分索引 `("videoId", "createdAt" DESC, "id" DESC) WHERE "parentId" IS NULL`，评论树根列表不再倒扫全量再过滤（实测 1.97 → 0.52ms）。
2. `Comment` 加部分索引 `("videoId", "userId") WHERE "deletedAt" IS NULL`，视频页「我自己的评论 id」从 2.54 → 0.12ms。
3. `FeedItem` 加 `(published_at DESC NULLS LAST, id DESC)` 与 `(source_id)` 两条索引，RSS 列表 65.1 → 2.2ms、每源条目数 27.9 → 12.5ms；方向与 `NULLS` 必须与 `getRssItems` 的 `orderBy` 完全一致，否则 Planner 仍然顺扫。

另需 schema 变更（不在索引线也不在本轮）：`FeedItem` 若也想免掉封面签名回查，得加 `media_version` 列；`Video` 若确定走 trigram，得加生成列 + `pg_trgm`，且先读 §1.2 的中文两字词限制再决定。

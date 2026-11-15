# 搜索待裁决问题与实现边界（2026-11-15）

本轮只改搜索相关文件：`src/app/search/**`、`src/lib/search.ts`、`src/lib/search-text.ts`、`src/app/api/search/route.ts`，以及本文件。
遇到下列需要产品/运维裁决的问题时，先按**最保守方案**实现并在此记录。

## 1. 是否搜索已删除视频

**决策：不搜索。** 沿用现有 feed 的可见性口径：

```text
status = 'published'
AND visibility = 'public'
AND isHidden = false
AND isDeleted = false
```

管理员隐藏（`isHidden`）与软删除（`isDeleted`）的视频都不会出现在搜索结果里，也不会进入标签条和热门标签计数。
理由：删除/隐藏的语义是「不再对外可见」，搜索不应成为绕过入口。若未来需要「作者本人能搜到自己的已删除投稿」，应作为独立的管理视图，而不是放宽公共搜索。

## 2. 是否对游客开放搜索

**决策：不开放。** 与首页、分区页一致，未登录访问 `/search` 会 302 到 `/login?next=...`；`next` 会带回 `q`、`tag`、`tagMode`、`sort`，登录后能还原同一组条件。
`GET /api/search` 未登录返回 `401 UNAUTHORIZED`，避免绕过页面直接拿结果。
理由：全站内容当前就是登录可见；单独放开搜索会泄露标题、简介、作者与标签的片段。

## 3. 是否记录搜索词

**决策：不记录。** 本轮没有新增搜索词表、埋点或文件日志；`GET /api/search` 只经过 `withRouteLog`，该方法记录 `route / method / status / duration / userId / clientIp`，不含 query string。
- 若后续要做「搜索热词/无结果词」分析，建议单独建表并明确保留期与访问权限，不要塞进通用访问日志。
- 残余风险：反向代理（Caddy/Nginx）若开启 access log，URL 里的 `q` 可能被上游记录。本轮未改动代理配置，需运维确认日志保留策略。

## 实现说明

- 检索范围：标题、简介、作者 `displayName`/`username`、标签 `name`/`slug`。
- 归一化：全角 ASCII 与全角空格折叠到半角，再做大小写折叠；JS 与 SQL 使用同一张映射表（`FULLWIDTH_CHARS` / `HALFWIDTH_CHARS`）。
- 中文分词：连续 CJK 串取相邻二元组（「手冲咖啡」→ 手冲/冲咖/咖啡），不要求用户按空格分词；拉丁/数字按整词。
- 相关度：标题整串命中 80、单次标题词元命中 25；作者/标签整串 40/35、词元 10；简介整串 20、词元 5。标题任意词元命中（25）高于简介整串命中（20）。
- 高亮：`highlightSegments` 只产出文本片段，渲染层逐段输出 `<mark>`/`<span>`，没有 `dangerouslySetInnerHTML`；标题、简介、作者名、标签都可能高亮。
- 排序：`relevance`（默认）/`latest`/`views`，写在 URL 的 `sort`，刷新/分享可还原。
- 标签独立筛选：`/search?tag=<slug>` 不带关键词也会出结果；无关键词时没有词元过滤，所有命中分数为 0，「相关度」实际退化为按时间倒序，与 `latest` 一致。标签条、排序切换、清除筛选都保留其它条件，互不覆盖。
- 游标：沿用 base64url JSON 游标。搜索游标额外携带 `o`（排序）、`q`（归一化关键词）、`s`（相关度分数）或 `v`（播放量）；排序或关键词不匹配时游标作废并回到第一页。旧版 `{t,id}` 游标只在「最新」排序下兼容。
- 上限：关键词最多 8 个词元；单页最多 48 条；标签筛选最多 8 个（沿用 `MAX_TAG_FILTERS`）。

## 性能与 `pg_trgm` 取舍

**当前实现**：一条 SQL 内完成归一化 → 词元 AND 匹配 → 打分 → 排序/游标分页。
标签文本先按视频 `GROUP BY` 聚合一次，再 `LEFT JOIN` 回视频，避免逐行相关子查询；`norm` CTE 显式 `MATERIALIZED`，保证 `translate/lower` 与标签聚合只算一次。

**实测（本地开发库，50 条视频、46 条可见）**：

| 排序 | Execution | Planning |
| --- | --- | --- |
| 相关度 | ~1.5 ms | ~5.7 ms |
| 最新 | ~1.8 ms | ~3.9 ms |
| 播放量 | ~0.9 ms | ~3.3 ms |

> EXPLAIN 用 `lower()` 代替 `translate()` 跑结构等价查询；归一化函数的开销在毫秒级以下。

**上限与代价**：没有 `pg_trgm` 的 GIN 索引时，`LIKE '%词%'` 无法走 B-tree，只能对可见视频做一次顺序扫描；默认「相关度」还需要对所有命中行算分并排序。开销大致随「可见视频数 × 词元数」线性增长。按当前实现，**数千条以内**的私域站点足够；超过约 5,000 条、或单字查询成为高频路径时，p95 可能进入几十毫秒，需要上索引或独立搜索服务。

**建议的下一阶段（本轮未执行，未加迁移）**：

```sql
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX CONCURRENTLY IF NOT EXISTS video_search_trgm_idx
ON "Video" USING gin (
  lower(translate(title || ' ' || description, :fullwidth, :halfwidth)) gin_trgm_ops
);
```

- 收益：3 个字符以上的查询可由 GIN 先筛候选，顺序扫描变成索引扫描；相关度排序仍需对候选集算分，但候选集通常小一个数量级。
- 代价：需要迁移与扩展安装权限；GIN 索引有额外存储与写入放大；查询表达式必须与索引表达式逐字一致，否则仍会退化为顺序扫描；作者名与标签跨表，单靠 `Video` 表达式索引覆盖不了，需要冗余 `search_text` 列或分别建索引。
- 仍然的短板：1–2 个汉字的查询无法形成标准 trigram，仍可能顺序扫描；常见二元组（如「视频」「教程」）选择性低，收益有限。
- 更重的替代方案：`tsvector` + 中文分词插件（zhparser/pg_jieba）或独立搜索服务；当前规模不建议。

## 遗留问题（待裁决）

1. 是否允许作者搜索自己的已删除/隐藏投稿？当前一律不可见。
2. 是否对游客开放搜索？当前要求登录。
3. 是否记录搜索词用于热词/无结果词分析？当前不记录，且需先明确保留期与权限。
4. 是否需要 1–2 字查询的专门优化（前缀/拼音/繁简）？当前按二元组子串匹配。

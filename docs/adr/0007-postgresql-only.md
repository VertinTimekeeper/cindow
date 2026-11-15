# ADR 0007：只维护 PostgreSQL 一套 schema，不用 SQLite

- 状态：已接受（已实现）
- 日期：2026-11-15
- 决策者：项目所有者
- 台账对应：`docs/decisions.md` §1「数据库只保留 PostgreSQL 一套 schema」「迁移归属与执行位置」

## 背景

早期骨架是「本地 SQLite、生产 PostgreSQL」双轨：两套 provider、两条迁移路径，schema 一改就要同时想两种方言。而本项目确定要用的能力——`pg_trgm` 模糊检索、CHECK 约束、部分唯一索引、`Timestamptz` 精度、并发写——SQLite 要么没有，要么语义不同。双轨的代价不是多写几行配置，而是「本地绿、生产红」的漂移，以及两套迁移链必然分叉。

## 选项

1. SQLite 本地 + PostgreSQL 生产：零依赖启动，但核心查询在本地无法验证，双 schema 必然漂移。
2. 只 PostgreSQL（选用）：一份 schema、一条迁移链，本地用容器起 PG。
3. 只 SQLite：单进程够用，但生产所需的索引与约束能力不足，也无法多机。

## 决定

- `prisma/schema.prisma` 只保留 `provider = "postgresql"`，时间列统一 `@db.Timestamptz(3)`。
- 结构真源是 `prisma/migrations/` 的 PostgreSQL baseline（`20261115120000_baseline`），本地与生产都用 `prisma migrate deploy` 应用；不再用 `db push` 改结构。
- 本地开发用根目录 `docker-compose.yml` 起 PG：`docker compose up -d db` 后 `npx prisma migrate deploy`。
- 不再维护 SQLite 分支或平行 schema；`db/schema.postgres.sql` 只作历史草案，不参与运行。

## 代价

- 本地开发必须先起容器；没起 PG 时查询、迁移、seed 都跑不了（`prisma generate` 本身离线可用）。
- 新机器或新 clone 多一步迁移，冷启动比 SQLite 慢。
- 容器占内存与磁盘，低配机器上会挤占开发体验。
- 换机时必须连同数据卷一起迁移，只拷代码不够。

## 重新考虑的触发条件

- 本地起容器的成本变得不可接受（需要离线改代码，或机器跑不动 Docker）；
- 出现只在 SQLite 可用的场景（例如要发一个纯前端演示包）；
- 改用托管 PostgreSQL——只影响连接串与运维，不改变「单一 schema」这条结论。

## 现状核对（2026-11-15）

`schema.prisma` 已是 `postgresql`；`prisma/migrations/` 有 baseline 与后续迁移；根 `docker-compose.yml` 提供 `db`；`README.md` 技术栈一行也已同步为只写 PostgreSQL（2026-11-15）。

# Cindow 文档索引

> 目的：新接手的人或 AI 只看本页，就能知道「先读什么、遇到什么问题读哪份、哪份已经不作数」。
> 本页只做索引与状态标注，不复制结论。最后核对：2026-11-15。
> 文档与代码冲突时：结论以 `docs/decisions.md` 第 1 节为准，现状以 `src/`、`prisma/` 与 `git log` 为准；本页的「现状」描述不替代实际核对。

## 0. 30 秒上手

1. 读 [decisions.md](./decisions.md) 第 1 节：所有已裁决事项，照做即可；第 2–4 节是需要停下来问人的部分。
2. 读 [build-checklist.md](./build-checklist.md) §0–§1 与所在分区：知道哪些真的落地、哪些只是设计稿。
3. 读 [known-llm-pitfalls.md](./known-llm-pitfalls.md)：本仓库反复踩过的坑，开工前过一遍。
4. 按任务再选：前端 → [ui-spec.md](./ui-spec.md) / [ui-handoff.md](./ui-handoff.md)；部署 → [go-live-checklist.md](./go-live-checklist.md) / [cloud-onboarding.md](./cloud-onboarding.md)；合规 → [legal/](./legal/)；查某结论出自哪轮 → [qna-index.md](./qna-index.md)。
5. 记住三条：设计稿完成 ≠ 前端已实现；页面存在 ≠ 数据接通；文件写了 ≠ 已提交、已部署。

## 1. 冲突时的权威顺序

1. `docs/decisions.md` 第 1 节（裁决台账）。
2. `docs/adr/**`（只解释「为什么」，数值参数以代码常量为准）。
3. `docs/architecture-handbook.md`（原理与协作方法，问答前的建议稿，可能被台账取代）。
4. `docs/notes-gemini-answer-*.md` 原始问答（史料，只用于追溯原句）。
5. 代码、`prisma/schema.prisma` 与 `prisma/migrations/**` 决定「现状」，但不推翻已裁决的「应该」。

## 2. 总索引

| 文档 | 解决什么问题 | 什么情况下读 | 是否当前有效 |
| --- | --- | --- | --- |
| [decisions.md](./decisions.md) | 单一事实来源：每条已裁决事项的最终做法、依据轮次、被推翻的旧说法、重议条件 | 动工前、与记忆冲突时、要写「按台账第 X 行」时 | ✅ 现行·最高权威（仍在增补） |
| [build-checklist.md](./build-checklist.md) | 按仓库实际状态逐项核对的建设清单，含统计、阻塞项与下一步 | 想知道「现在到哪一步」「某项到底做没做」时 | ✅ 现行（2026-11-15 复核；数字会随并行线程变化） |
| [known-llm-pitfalls.md](./known-llm-pitfalls.md) | 本仓库反复出现的错误：现象 / 根因 / 正确做法 / 如何检查 | 写代码前、代码审查时 | ✅ 现行 |
| [qna-index.md](./qna-index.md) | 91 轮问答的逐轮索引：主题、有无答复、导出文件、关键裁决、被推翻结论、编号核对 | 想溯源某条结论出自哪轮、或补读原始问答时 | ✅ 现行 |
| `notes-gemini-answer-*.md`（75 个文件）及同文的 `notes-gemini-answers.md` | 各轮问答的原始导出；无编号那份与第 1 轮完全同文 | 只在需要原句或上下文时 | 📦 历史存档，不作依据 |
| [architecture-handbook.md](./architecture-handbook.md) | 架构原理、代价与失败方式、多执行者协作约定 | 想理解「为什么这样选」、或要改架构时 | ⚠️ 参考有效；「阶段 0 用 SQLite」「三条起步 ADR」等问答前建议已被台账取代 |
| [adr/README.md](./adr/README.md) 及 [0001](./adr/0001-database-sessions.md)、[0002](./adr/0002-signed-media-urls.md)、[0006](./adr/0006-modular-monolith.md)、[0007](./adr/0007-postgresql-only.md)、[0008](./adr/0008-single-vps-deployment.md) | 架构决策记录：当时排除了什么、什么条件下会改 | 改动会话、媒体签名、部署形态、数据库选型前 | ✅ 现行；0003–0005 为台账预留编号，正文未写 |
| [ui-spec.md](./ui-spec.md) | 界面与交互设计地基 v1.0：信息架构、页面、组件、状态、视觉 token | 写任何页面前 | ✅ 现行（设计交付，不代表已实现） |
| [ui-handoff.md](./ui-handoff.md) | 前端交接清单 v0.2：页面骨架、组件命名、后端契约缺口 | 并行前端需要先对齐骨架时 | ✅ 现行；与 ui-spec 冲突时以 ui-spec 为准 |
| [ui-preview/index.html](./ui-preview/index.html) | 可双击打开的静态原型 | 核对视觉与交互细节时 | ✅ 现行（原型，不是 `src/` 实现） |
| [legal/privacy.md](./legal/privacy.md) | 隐私政策文本 | 改用户数据处理、上线前 | ✅ 现行文本；站点页面尚未接入（build-checklist J2/J3/J4） |
| [legal/terms.md](./legal/terms.md) | 用户协议文本 | 同上 | ✅ 现行文本；尚未接入页面 |
| [legal/data-compliance.md](./legal/data-compliance.md) | 数据合规说明：收集什么、存哪、谁能看、留多久、怎么删 | 处理数据留存/删除、回答使用者疑问时 | ✅ 现行 |
| [cloud-onboarding.md](./cloud-onboarding.md) | 新机器接入与分层凭据（哪台机器拿哪把钥匙） | 换机、开新工作区、配 GitHub 凭据时 | ✅ 现行 |
| [branch-protection.md](./branch-protection.md) | `main` 分支保护开关与对应 `gh api` 命令 | 恢复远端 CI、准备开第二个维护者时 | ⚠️ 现行但前置条件未满足：`.github/workflows/ci.yml` 在库里，远端检查当前未启用，本地脚本只是自律 |
| [go-live-checklist.md](./go-live-checklist.md) | 上线验收顺序与阻断项 | 真正上线当天，按序执行 | ✅ 现行；尚未执行过 |
| [ops-schedule.md](./ops-schedule.md) | 定时任务与数据库参数参考片段 | 部署 cron/定时器时 | ⚠️ 部分过时：开头「本仓库没有 docker-compose.yml」已不成立；sweeper 段是遗留脚本 |
| [migrations-pending.md](./migrations-pending.md) | 早期 snake_case + uuid 草案的手工 SQL | 仅追溯历史取舍 | ❌ 已作废（文首已标注，改用 `prisma/migrations/`） |
| [open-questions-upload.md](./open-questions-upload.md) | 投稿/转码链路待产品裁决的问题与当前保守做法 | 改上传、转码、草稿相关逻辑时 | 🔄 现行·进行中 |
| [open-questions-notifications.md](./open-questions-notifications.md) | 通知系统待裁决的问题（保留期、已删内容、未读推送等） | 做通知相关功能时 | 🔄 现行·进行中 |
| [open-questions-media.md](./open-questions-media.md) | 媒体传输/缓存待裁决的问题（封面缓存、视频缓存口径、下载） | 改 `/media/**`、缓存头、签名时 | 🔄 现行·进行中 |
| `open-questions-*.md`（其它） | 由各并行线程各自新增，主题见文件名 | 命中对应主题时 | 🔄 以文件自身为准；本索引只列已存在的 |
| `perf-review.md` | 性能复核（查询与索引体检） | 做性能优化前 | ✅ 现行（2026-11-15 生成） |
| `dependency-audit.md` | 依赖与供应链审计 | 升级依赖、安全排查前 | ✅ 现行（2026-11-15 生成） |
| `migration-review.md` | 迁移上线前风险评估 | 动 `prisma/migrations/**` 前 | ✅ 现行（2026-11-15 生成） |
| `docs/README.md`（本页） | 文档总索引与状态标注 | 第一次进仓库、找不到该读哪份时 | ✅ 现行 |

## 3. 已作废或不再作为依据（保留未删）

| 对象 | 为什么不再作为依据 | 现在看什么 |
| --- | --- | --- |
| [migrations-pending.md](./migrations-pending.md) | 基于早期 snake_case + uuid 草案，已被 PostgreSQL baseline 迁移取代 | `prisma/schema.prisma`、`prisma/migrations/20261115120000_baseline` |
| 根目录 `db/schema.postgres.sql` | 字段级草案，不是结构真源 | `prisma/schema.prisma` |
| `notes-gemini-answer-*.md` 原始导出 | 问答过程材料，结论可能已被后续轮次推翻 | `decisions.md` 第 1 节、`qna-index.md` 的「已被后续推翻的结论」 |
| [architecture-handbook.md](./architecture-handbook.md) 中的「阶段 0 用 SQLite」「三条起步 ADR」 | 问答前的建议，被第 65 轮裁决与 ADR 名单取代 | `decisions.md`「数据库只保留 PostgreSQL 一套 schema」「ADR 名单」行 |
| [ops-schedule.md](./ops-schedule.md) 中「本仓库没有 docker-compose.yml」与 sweeper 段 | 仓库已有 `docker-compose.yml`；`scripts/sweeper.ts` 为队列之前的遗留脚本 | `docker-compose.yml`、`decisions.md`「转码队列与心跳」行 |
| [branch-protection.md](./branch-protection.md) 的「强制门禁」预期 | 无远端 CI 时分支保护无法强制本地脚本 | `known-llm-pitfalls.md` #11、`decisions.md`「协作与单归属文件」行 |

## 4. 根目录相关（不在 `docs/` 下，仅作索引）

| 文件 | 作用 | 状态 |
| --- | --- | --- |
| [../PLAN.md](../PLAN.md) | 建设方案与规格全文（早期长文） | ⚠️ 参考有效；具体结论以 `decisions.md` 为准 |
| [../README.md](../README.md) | 仓库入口：形态速览与启动方式 | ✅ 现行 |
| [../db/schema.postgres.sql](../db/schema.postgres.sql) | 早期生产库字段草案 | ❌ 已作废，结构真源是 `prisma/` |
| [../.env.example](../.env.example)、[../deploy/.env.example](../deploy/.env.example) | 环境变量样例 | ✅ 现行；变量名需与台账核对 |
| [../perf-baseline.json](../perf-baseline.json) | 性能基线数值 | ✅ 现行数据文件（无说明文档） |

## 5. 维护约定

- 新增任何 `docs/` 下的文档，必须在本页登记；作废时加文首标注并保留文件，不删除。
- `open-questions-*.md` 由对应并行线程维护，本索引只引用，不改写其内容。
- `build-checklist.md` 只写「仓库里能验证的事实 + 路径 / 提交号」，不写预测；改动后更新 §1 统计与复核日期。
- 本页的「是否当前有效」以最后一次核对为准；如果发现状态与实际不符，先改本页状态，再改对应文档。

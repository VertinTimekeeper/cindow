# 架构决策记录（ADR）

> 只记「为什么这样选、当时排除了什么、什么条件下会改」。格式与规则见 `docs/architecture-handbook.md` §9。
> 规则：编号递增、只增不改；要推翻旧结论就新写一份并注明它取代了谁。数值参数（例如媒体签名的时间桶与 TTL）放 `src/lib/constants/media.ts`，不写进 ADR。

| 编号 | 标题 | 状态 |
| --- | --- | --- |
| [0001](0001-database-sessions.md) | 会话用数据库表 + HttpOnly Cookie，不用 JWT | 已接受（已实现） |
| [0002](0002-signed-media-urls.md) | 媒体走 HMAC 签名 URL，不做鉴权代理 | 已接受（已实现） |
| 0003 | 独立 worker 转码 | 预留，未成文 |
| 0004 | 只增备份凭证 | 预留，未成文 |
| 0005 | 关闭注册与防火墙边界 | 预留，未成文 |
| [0006](0006-modular-monolith.md) | 模块化单体，不拆微服务 | 已接受 |
| [0007](0007-postgresql-only.md) | 只维护 PostgreSQL 一套 schema，不用 SQLite | 已接受（已实现） |
| [0008](0008-single-vps-deployment.md) | 只做单台 VPS + Docker Compose 一种部署形态 | 已接受 |

- 与台账的对应：`docs/decisions.md` §1「ADR 名单」行与本表同步；0003–0005 是台账先定编号、正文尚未写的三条。

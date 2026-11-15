# ADR 0001：会话用数据库表 + HttpOnly Cookie，不用 JWT

- 状态：已接受（已实现）
- 日期：2026-11-15
- 决策者：项目所有者
- 台账对应：`docs/decisions.md` §1「会话模型」「会话寿命与 cookie 的同步」

## 背景

2–3 人自用、全站需登录、单台 VPS。需要能「立刻」让某个人的登录失效：封禁、删号、改密、重置 MFA。JWT 的无状态优势在这里用不上（副本只有一台），而即时吊销是刚需。

## 选项

1. 签名 JWT 放 cookie：不查库；但吊销要靠黑名单或等过期，封禁后账号仍能访问到 token 过期。
2. 数据库会话 + 随机 token cookie（选用）：每次请求一次主键查询；删行即吊销。
3. 加密 cookie 存会话内容：状态仍在客户端，删号无法即时生效。
4. Redis 会话：能吊销、性能更好，但多一个常驻组件，单机上收益为零。

## 决定

- `sessions` 表以 token 为主键；cookie（`cindow_session`）只放 32 字节随机十六进制串，`httpOnly + Secure + SameSite=Lax`，`Max-Age=2592000`（30 天）。
- 登录成功生成新 token 并删除请求带来的旧行（防会话固定）；登出删行；封禁、删号、改密、重置 MFA 一律 `DELETE FROM sessions`。
- 30 天滑动续期，续期节流 24 小时；续期的那次响应必须同时重发 `Set-Cookie` 把 `Max-Age` 推后。
- 禁用 JWT，禁用客户端保存 token。

## 代价

- 每个需要登录的请求多一次 `sessions` 主键查询；单机 2–3 人可忽略。
- `sessions` 表会积累过期行，需要定期清理（周检里 sessions >10 即清）。
- 「无状态横向扩展」的前提从「不查库」变成「库可达」；多副本时每个副本都查同一个库。
- 换机或换域时，`AUTH_SECRET` 必须与数据库同一批迁移，缺一项则全员掉线。

## 重新考虑的触发条件

- 需要多副本无状态扩展，且能接受令牌吊销延迟；
- 引入跨域第三方客户端，cookie 不再合适；
- 会话查询成为实测瓶颈（先看连接池与索引，再考虑改模型）。

## 现状核对（2026-11-15）

`src/lib/auth.ts` 已按此实现：cookie 名 `cindow_session`、30 天 TTL、24 小时续期节流、登录删旧行、`requireUser`/`requireAdmin` 守门。批量吊销在 `src/lib/mfa-reset.ts`（重置 MFA 后删该用户全部会话）；封禁/改密用的 `scripts/admin-recover-user.ts` 尚未落地，见台账「权限模型与账号恢复」。

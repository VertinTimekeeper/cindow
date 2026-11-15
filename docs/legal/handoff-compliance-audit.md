# 合规文本与导出/注销接口的一致性核对（交回说明）

> 日期：2026-11-15
> 范围：`docs/build-checklist.md` J 节、B6（注销）中与隐私政策 / 用户协议 / 数据合规 / 数据导出相关的条目。
> 只读核对的对象：`src/app/api/settings/{export,account/delete}/route.ts`、`src/lib/data-export.ts`、`src/lib/account-lifecycle.ts`、`src/lib/deletion.ts`、`prisma/schema.prisma`、`prisma/migrations/`。
> 改动过的文件：`docs/legal/{privacy,terms,data-compliance}.md`、`src/content/legal.ts`。未改 `docs/build-checklist.md`、未碰 `prisma/**`、未改他人负责的 UI 与业务代码。

## 1. 条目状态

| 条目 | 结论 | 证据 |
| --- | --- | --- |
| J2 站内条款与隐私页面 | 已实现（由 UI 线完成） | `src/app/legal/{privacy,terms,compliance}/page.tsx`、`src/components/legal/LegalDoc.tsx` |
| J3 登录/设置页的同意与入口 | **未完成**（见 H1） | `src/app/login/page.tsx` 只渲染 `AuthForm`，两者都没有协议/隐私链接；`src/app/settings/**` 内也没有 `/legal/*` 链接 |
| J4 页脚法律入口 | 已实现 | `src/app/layout.tsx:106-112` 三个链接 |
| J6 robots.txt | 已实现 | `src/app/robots.ts:15-26` 返回 `Disallow: /` |
| J7 数据导出与删除请求入口 | 已实现 | 导出 `GET /api/settings/export`（`route.ts:79`）+ `DataExportPanel`；删除 `POST /api/settings/account/delete` + `AccountLifecyclePanel`（`#delete-account`） |

J2 有一处与验收字面不一致：页面路径是 `/legal/privacy`、`/legal/terms`，仓库里没有 `/privacy`、`/terms` 路由。若要求字面一致，需要在 `next.config.ts` 或 `src/app` 加重定向（不属于本线文件）。

## 2. 已按实际行为修正的法律文本

| 位置 | 原文承诺 | 实际行为 | 处理 |
| --- | --- | --- | --- |
| privacy §8.3、data-compliance §6.1/§7、terms §10.3 | 注销必须联系站长人工处理 | 设置 → 安全 → 注销账号自助完成，需密码 +（开启 2FA 时）TOTP/恢复码 + 输入用户名 | 改为自助路径与三要素验证 |
| privacy §8.5、data-compliance §8/§11 | 没有一键导出，人工整理、临时下载地址 | `GET /api/settings/export` 登录态流式下载 JSON，不落盘、不缓存、不发邮件 | 改为自助导出，按 `data-export-schema.md` 列出字段与排除项 |
| privacy §6/§8.3、terms §10.2、data-compliance §6/§6.1 | 软删行保留「上传权限标记」，清空范围只列到「通知」 | schema 无 `upload_strikes`/`can_upload`；清空范围还包含投币、稍后再看 | 删除不存在的字段承诺；补全清空范围 |
| privacy §8.1/§6、data-compliance §6.2 | 作者删片时媒体文件立即从磁盘移除 | `DELETE /api/videos/[id]` 只写墓碑，媒体目录由 `purge-deleted` 在 30 天后删除（期间媒体路由已 404） | 改为「30 天保留期满后由清理任务移除」 |
| privacy §8.2、terms §6.2、data-compliance §6/§7 | 评论和弹幕都没有自助删除入口 | 播放页评论区可删除自己的评论（有子回复留占位）；弹幕删除无 UI，但接口 `DELETE /api/danmaku/[id]` 已存在 | 改为「评论可自助删除、弹幕需联系站长」，弹幕入口缺失记入 H6 |
| privacy §3.1、data-compliance §2.1 | 收集「上传权限状态」 | 当前未落库，仅按角色与接口配额判断 | 标注「当前未落库」 |
| terms §3.3 | 重置密码/TOTP 只能走服务器脚本 | 用户可在设置页改密、重新绑定 TOTP；站长可在 `/admin/users` 重置 TOTP | 改为两条路径并存 |

`src/content/legal.ts` 已同步以上全部改动。

## 3. 需要交回其他线的未对齐项

**H1（J3）登录页没有同意提示，设置页没有协议/隐私链接**
`src/app/login/page.tsx:36-45` 只有 Logo 与 `AuthForm`；`src/components/AuthForm.tsx` 全文没有「协议 / 隐私 / 同意」。`src/app/register/page.tsx:24-38` 的写法可以直接复用。设置域也只有页脚链接，页面内没有入口。
建议：登录按钮下方加一句「登录即表示已阅读《用户协议》与《隐私政策》」并给 `/legal/terms`、`/legal/privacy` 两个链接；设置域（`src/app/settings/layout.tsx` 或隐私页）加同样入口。

**H2 注销后仍保留未声明的字段**
`src/lib/account-lifecycle.ts:220-236` 清除的是凭据、显示名、角色、头像、简介与 MFA 字段；`coinBalance`、`historyEnabled`、`defaultQuality`、`autoplayNext`、`danmakuEnabled` 与时间戳没有清空。文本现在只承诺保留邮箱、用户名、注册时间与软删状态。
建议：由账号生命周期线决定是清空这些列，还是在文本里补一句「偏好开关与硬币余额随软删行保留」。当前文本与代码仍有这一处偏差。

**H3「上传权限标记」只存在于台账，不存在于 schema**
`docs/decisions.md:59` 要求保留 `upload_strikes`/`can_upload`，但 `prisma/schema.prisma` 的 `User` 没有这两个字段（`src/lib/account-lifecycle.ts:30` 也已注明）。文本已改为「未落库」。如果后续补迁移，需要同步回改 privacy §6 与 data-compliance §6 的保留矩阵。

**H4 三份文本都指向「站内联系站长入口」，但站内没有这个入口**
`privacy.md` §13、`terms.md` §12、`data-compliance.md` §7 把人工请求（删除弹幕、连公开内容一起删除、导出原片）指向站内联系入口；代码里没有任何 `/contact`、反馈表单或管理员的站内消息通道，`grep 联系站长` 只命中文案本身。
建议：加一个站内联系入口，或把文本改为站长实际提供的联系方式。否则这几类请求在文本上是可达的、在界面上不可达。

**H6 弹幕删除只有接口、没有界面**
`src/app/api/danmaku/[id]/route.ts:13` 有作者/管理员删除逻辑，但 `src/components/danmaku/*` 与播放器里没有任何删除按钮或菜单，用户无法发起。文本已按「需联系站长」表述。如果要补自助入口，需要播放器线加交互；补完后请回改 privacy §8.2、terms §6.2、data-compliance §6/§7。

**H5 导出与注销没有走 `/api/me/**`**
本线被分配的路径是 `src/app/api/me/**`，但仓库里已经存在等价的 `src/app/api/settings/export` 与 `src/app/api/settings/account/delete`，`docs/data-export-schema.md` 也把前者写成了契约。为避免出现两套对外接口，本轮没有新建 `/api/me/*`，只做了只读核对。
如需统一到 `/api/me/export`、`/api/me/delete`，需要同时改 UI 调用点、`data-export-schema.md` 与 `docs/legal/*`，并保留旧路径 307，属于跨线改名，建议单独排期。

## 4. 已验证、无偏差的关键承诺

- 注销三项校验：密码（`account-lifecycle.ts:165`）、开启 2FA 时的 TOTP 或恢复码（`:169-176`）、用户名确认（`:163`）。
- 注销清理范围：会话、观看历史、点赞、收藏、投币、稍后再看、本人通知；公开内容转墓碑（`:183-218`）。
- 邮箱复用：部分唯一索引 `User_email_active_key ... WHERE is_deleted = false`（`prisma/migrations/20261115210000_account_lifecycle/migration.sql:7`），建号脚本也按 `isDeleted: false` 判重（`scripts/admin-create-user.ts:156`、`src/lib/account-admin.ts:75`）。
- 导出边界：只认当前会话、不接受 `userId` 参数；排除密码哈希、TOTP、恢复码、会话与他人邮箱（`src/lib/data-export.ts:27-44`、`src/app/api/settings/export/route.ts:19-39`）。
- 导出响应头：`no-store`、`nosniff`、`Content-Disposition` 文件名为 ASCII 安全字符（`route.ts:69-76`）。

## 5. 验证记录

- 在 `/tmp/cindow-build`（rsync 副本，`node_modules` 软链）执行 `tsc --noEmit`：`src/content/legal.ts` 单独类型检查通过；全仓检查报错的文件都不在本线范围内（`src/app/admin/page.tsx:4` 的 `../_lib/audit-log` 路径错误、`src/app/api/admin/reports/[id]/route.ts:59`，以及 `.next/types` 里多条路由的 `RouteContext` 生成类型）。
- `next build --webpack` 在副本里的结果：编译通过，类型检查阶段被上述他人文件拦住，未产出完整构建。为验证本线改动，只在副本里把 `src/app/admin/page.tsx` 的导入改成 `./_lib/audit-log`，未改动仓库。
- 用 `tsx` 加载 `LEGAL_DOCS` 做文本抽查：三份文案均可解析，旧的「没有一键导出 / 没有自助隐私中心 / 上传权限标记 / 联系站长注销」措辞已清除（仅变更记录里保留「上传权限标记」作为历史说明）。


# 用户数据导出包结构（`cindow.data-export`）

> **状态**：v1.0.0，2026-11-15 定稿。
> **对应实现**：[`src/lib/data-export.ts`](../src/lib/data-export.ts)、[`src/app/api/settings/export/route.ts`](../src/app/api/settings/export/route.ts)。
> **法律口径**：[`docs/legal/privacy.md`](legal/privacy.md) §8.5、[`docs/legal/data-compliance.md`](legal/data-compliance.md) §8。

本文是导出包的字段契约。以后的导入功能、迁移脚本或人工核对都以本文为准；改动字段名、类型或含义时必须同步修改实现与 `schemaVersion`。

---

## 1. 获取方式

| 项 | 说明 |
| --- | --- |
| 入口 | 账号设置 → 隐私 → 「导出我的数据（JSON）」 |
| 接口 | `GET /api/settings/export` |
| 身份 | 仅当前登录会话；不接受任何 `userId` 参数，不能导出他人数据 |
| 响应 | `200` + `Content-Type: application/json; charset=utf-8` |
| 文件名 | `cindow-export-<username>-<UTC 时间戳>.json`，例如 `cindow-export-alice-20261115T061500Z.json` |
| 缓存 | `Cache-Control: no-store`；不落盘、不生成临时下载地址 |
| 错误 | `401 UNAUTHORIZED`（未登录 / 账号不可用）、`503 EXPORT_UNAVAILABLE`（数据库暂时不可用），响应体为 `{ "error": { "code", "message" } }`；生成中途失败会中断连接，页面会显示可见的失败提示 |

生成方式是**服务端流式输出**：按每页 200 行做 keyset 分页读取，读到一页就写一页，不把整表或整个文件读进内存。前端只负责发起请求与触发浏览器下载，不在浏览器里拼接大文件。

## 2. 顶层结构

```json
{
  "schema": "cindow.data-export",
  "schemaVersion": "1.0.0",
  "generatedAt": "2026-11-15T06:15:00.000Z",
  "account": {},
  "counts": {},
  "excludedFields": [],
  "videos": [],
  "comments": [],
  "danmaku": [],
  "likes": [],
  "coins": [],
  "favorites": [],
  "watchLater": [],
  "watchHistory": [],
  "notifications": [],
  "following": [],
  "followers": []
}
```

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `schema` | string | 固定为 `"cindow.data-export"`，用于识别文件类型 |
| `schemaVersion` | string | 语义化版本，当前 `"1.0.0"` |
| `generatedAt` | string | 生成时刻，ISO 8601 UTC，毫秒精度 |
| `account` | object | 账号资料与偏好，见 §3 |
| `counts` | object | 各数组的行数，见 §3.2 |
| `excludedFields` | string[] | 明确未导出的字段清单，见 §5 |
| 其余 11 个字段 | array | 每类记录，数组始终存在；没有数据时为 `[]`，不会是 `null` 或缺省 |

时间字段统一为 ISO 8601 UTC 字符串（毫秒精度），例如 `"2026-11-15T06:15:00.000Z"`。可空字段用 `null` 表示「没有值」，与「空字符串」区分。

## 3. 账号资料与计数

### 3.1 `account`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | string | 用户 ID（cuid） |
| `username` | string | 用户名，站内唯一 |
| `displayName` | string | 显示名；可能为空字符串 |
| `email` | string | 本人邮箱（仅导出本人） |
| `avatarUrl` | string \| null | 头像路径原值，不是签名后的临时地址 |
| `bio` | string \| null | 个人简介 |
| `role` | string | `USER` / `CREATOR` / `ADMIN` |
| `createdAt` | string | 注册时间 |
| `updatedAt` | string | 资料最后更新时间 |
| `coinBalance` | number | 当前硬币余额 |
| `preferences.historyEnabled` | boolean | 是否记录观看历史 |
| `preferences.defaultQuality` | string | `auto` / `720p` / `480p` |
| `preferences.autoplayNext` | boolean | 是否自动连播 |
| `preferences.danmakuEnabled` | boolean | 是否默认开启弹幕 |

### 3.2 `counts`

| 字段 | 说明 |
| --- | --- |
| `videos` | 本人投稿数（含已软删稿件） |
| `comments` | 本人评论数（含保留占位的已删除评论） |
| `danmaku` | 本人弹幕数 |
| `likes` | 本人点赞的视频数 |
| `coins` | 本人投币记录数（按视频聚合后的行数） |
| `favorites` | 收藏数 |
| `watchLater` | 稍后再看数 |
| `watchHistory` | 观看记录数 |
| `notifications` | 本人收到的通知数 |
| `following` | 本人关注的人数 |
| `followers` | 关注本人的人数 |

`counts` 与数组长度一致。若导出期间数据发生变化，以数组内容为准。

## 4. 记录结构

### 4.1 `videos[]` — 投稿视频元数据

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | string | 视频 ID |
| `title` | string | 标题 |
| `description` | string | 简介 |
| `coverUrl` | string \| null | 封面路径原值，未签名 |
| `durationSec` | number | 时长（秒） |
| `status` | string | `processing` / `published` / `rejected` / `draft` |
| `visibility` | string | `public` / `unlisted` / `private` |
| `isOriginal` | boolean | 是否原创 |
| `isHidden` | boolean | 是否被管理员下架 |
| `isDeleted` | boolean | 是否已软删 |
| `deletedAt` | string \| null | 软删时间 |
| `category` | `{ name, slug }` \| null | 分区 |
| `tags` | `{ name, slug }[]` | 标签 |
| `sources` | object[] | 清晰度版本：`label`、`width`、`height`、`bitrate`、`filesize`；**不含播放地址** |
| `counts` | object | `view` / `like` / `coin` / `favorite` / `comment` / `danmaku` 六个计数 |
| `createdAt` | string | 创建时间 |
| `publishedAt` | string \| null | 发布时间 |
| `updatedAt` | string | 最后更新时间 |

导出不包含视频文件、封面二进制，也不包含可播放的签名媒体地址。`sources` 只描述技术参数，导入方需要自行重新关联媒体文件。

### 4.2 `comments[]` — 本人评论与回复

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | string | 评论 ID |
| `videoId` | string | 所属视频 ID |
| `videoTitle` | string | 所属视频标题（快照，便于离线阅读） |
| `parentId` | string \| null | 父评论 ID；顶层评论为 `null` |
| `content` | string | 正文；已删除但有子回复的评论为占位文案 |
| `likeCount` | number | 该评论获得的点赞数 |
| `createdAt` | string | 发表时间 |
| `deletedAt` | string \| null | 删除时间 |

只导出本人发表的评论。别人对本人视频或本人评论的回复不在导出范围内（见 [`open-questions-data-export.md`](open-questions-data-export.md) 第 1 节）。

### 4.3 `danmaku[]` — 本人弹幕

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | string | 弹幕 ID |
| `videoId` | string | 所属视频 ID |
| `videoTitle` | string | 所属视频标题快照 |
| `content` | string | 弹幕正文 |
| `timeSec` | number | 出现时间点（秒，可带小数） |
| `color` | string | 颜色，如 `#ffffff` |
| `mode` | string | `scroll` / `top` / `bottom` |
| `fontSize` | number | 字号 |
| `createdAt` | string | 发送时间 |

### 4.4 `likes[]` / `favorites[]` / `watchLater[]`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `videoId` | string | 视频 ID |
| `videoTitle` | string | 视频标题快照 |
| `createdAt` | string | 点赞 / 收藏 / 加入稍后再看的时间 |

### 4.5 `coins[]` — 投币记录

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `videoId` | string | 视频 ID |
| `videoTitle` | string | 视频标题快照 |
| `amount` | number | 在该视频上累计投入的硬币数（1–2） |
| `createdAt` | string | 首次投币时间 |

同一视频的多枚硬币在数据库中是同一行累加，因此导出也是「按视频一行」，不是每次投币一条流水。

### 4.6 `watchHistory[]` — 观看记录

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `videoId` | string | 视频 ID |
| `videoTitle` | string | 视频标题快照 |
| `progressSec` | number | 已观看到第几秒 |
| `updatedAt` | string | 最后更新时间 |

只包含服务端保存的观看进度；浏览器 `localStorage` 里的本机进度不在这份导出里，需要在浏览器本地查看或清除。

### 4.7 `notifications[]` — 本人收到的站内通知

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | string | 通知 ID |
| `type` | string | `LIKE` / `COMMENT` / `FOLLOW` |
| `createdAt` | string | 通知产生时间 |
| `readAt` | string \| null | 已读时间 |
| `actor` | object | 触发者公开资料：`username`、`displayName`、`isDeleted` |
| `videoId` | string \| null | 关联视频 ID |
| `videoTitle` | string \| null | 关联视频标题快照 |
| `commentId` | string \| null | 关联评论 ID |

只导出本人作为接收者的通知。触发者的邮箱、凭据、会话等一律不在导出中。

### 4.8 `following[]` / `followers[]` — 关注与粉丝

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `username` | string | 对方用户名（公开资料） |
| `displayName` | string | 对方显示名（公开资料） |
| `createdAt` | string | 关注关系建立时间 |

这是双向关系中属于本人的一侧。对方只以公开用户名与显示名出现，不含邮箱、IP 或任何私有记录。

## 5. 明确不导出的内容

`excludedFields` 会随包一起输出，便于导入方和审计方核对：

- `account.passwordHash`、`account.totpSecret`、`account.totpEnabled`、`account.recoveryCodeHashes`、`account.mfaFailedAttempts`、`account.mfaLockedUntil`
- `session.id`、`session.expiresAt`、`session.ip`、`session.userAgent`
- `otherUser.email`、`otherUser.passwordHash`、`otherUser.totpSecret`、`otherUser.recoveryCodeHashes`
- `notification.dedupeKey`
- `mediaSigningKey`、`authSecret`

此外，以下内容也不在 JSON 包内：

- 视频、封面、头像等任何二进制文件；
- 媒体签名地址与签名密钥；
- 他人的评论正文、他人观看记录、他人收藏、他人通知；
- 服务端日志、举报记录、治理审计记录（这些属于运维与追责数据，按隐私政策人工处理）。

## 6. 排序与稳定性

- 每个数组按「时间升序 + 唯一键升序」输出，便于增量导入时复用游标：
  - `videos` / `comments` / `danmaku` / `notifications`：`(createdAt, id)`；
  - `likes` / `coins` / `favorites` / `watchLater`：`(createdAt, videoId)`；
  - `watchHistory`：`(updatedAt, videoId)`；
  - `following` / `followers`：`(createdAt, 对方用户 ID)`。
- 数组顺序只保证上述排序，不保证跨版本完全一致；导入时应按业务键去重，而不是依赖下标。
- 所有字段名使用 camelCase，不使用缩写；数值一律为 JSON number，不使用字符串化数字。

## 7. 版本策略

| 变更 | 版本动作 |
| --- | --- |
| 新增可选字段、新增数组 | 次版本号 +1（例如 `1.1.0`） |
| 字段改名、删除字段、类型变化、语义变化 | 主版本号 +1（例如 `2.0.0`） |
| 仅修正文案或文档 | 修订号 +1（例如 `1.0.1`） |

导入方应忽略不认识的字段，并在 `schemaVersion` 主版本不一致时拒绝自动导入。

## 8. 给未来导入功能的提示

- 账号身份建议以 `account.username` 为主键；`account.email` 只用于确认「同一个人的邮箱」，不要直接复用为唯一约束（注销后的邮箱可以再次建号）。
- `videos[].id`、`comments[].videoId` 等 ID 可能已经不存在（视频被硬删、账号注销后内容转墓碑），导入时要把「引用失效」当作正常情况处理。
- 不要尝试还原 `passwordHash`、`totpSecret`、`recoveryCodeHashes`、`sessions`：这些字段从未导出，任何声称能还原它们的导入流程都应被拒绝。
- 弹幕与评论的 `createdAt` 是原始时间；导入时若需要保留展示顺序，不要用导入时刻覆盖它。

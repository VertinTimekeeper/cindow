# 创作中心数据看板：待裁决问题

本文件记录本轮给创作者补数据看板时，必须由产品方决定、但不阻塞开发的问题。
裁决前，代码按每节的「当前保守做法」执行；裁决后只需改对应的一处，不影响列表与统计的取数结构。

## 1. 统计是否含作者自己观看？

- 现状：`src/app/watch/[id]/page.tsx` 对 `status = published` 的每次页面访问都执行
  `viewCount + 1`，不区分观看者是不是作者本人；库里也没有逐次播放事件表，事后无法把作者自己的观看剔出去。
- 当前保守做法：**计入**。创作中心的「总播放」「累计播放」与播放页展示的是同一个计数，口径一致，不另做减法。
- 需要裁决：是否要把作者本人的观看排除在统计外？
  若要排除，需要新增播放事件明细（至少包含 `viewerId`，例如 `VideoViewSession`），
  并在写入侧或按天聚合侧过滤；只靠现有 `Video.viewCount` 无法回溯。

## 2. 趋势数据保留多久？

- 现状：没有任何按天保存的播放数据。`Video.viewCount` 只有累计值，`WatchHistory` 只有续播点
  （`progressSec` + `updatedAt`），都不能还原「某一天播放了多少」。
- 当前保守做法：**不保存、不展示播放趋势**，页面上明确写「缺表，不编造数据」；
  7 / 30 天切换只作用于互动趋势（点赞 / 投币 / 收藏 / 评论），
  这四类数据直接按源表的 `createdAt` 聚合，不新增快照，也没有额外的保留策略。
- 需要裁决：如果补 `VideoDailyStat`（videoId、day、viewCount、watchSeconds）这类按天聚合表：
  保留多久（建议先按 180 天）、是否夜间 roll-up、超期是删行还是继续保留。
- 本轮不动 `prisma/` 与迁移，表结构与保留策略由维护者裁决后单独加。

## 3. 是否要导出 CSV？

- 现状：创作中心只有页面展示，没有任何导出入口或导出接口。
- 当前保守做法：**不提供导出**，不新增 `/api/studio/export`，避免在没有限频与审计方案前扩大数据出口。
- 需要裁决：是否需要导出；若需要，导出粒度（单稿 / 全账号）、字段范围
  （是否含播放趋势与互动明细）、文件保留与下载限频。
- 备注：账号级数据导出在台账里仍登记为未裁决（J7），创作中心导出应与它共用同一套口径，避免两套实现。

## 4. unlisted / private 稿件是否计入播放与互动总量？

- 现状：播放页对 `unlisted`（拿到链接可看）与 `private`（仅作者 / 管理员可看）的已发布稿件
  照常累加 `viewCount`；只有管理员下架（`isHidden`）与软删（`isDeleted`）会让播放页 / 媒体 404。
- 当前保守做法：**计入**。聚合口径固定为
  `status = published AND isHidden = false AND isDeleted = false AND 作者未注销`，
  与「播放计数写入侧」一致；前台 feed 额外要求 `visibility = public`，那是曝光口径，不是播放口径。
- 需要裁决：是否要把 `private` 从创作者自己的统计里也排除（作者自己预览不该算播放），
  以及 `unlisted` 是否单列一栏「不公开播放」。若要拆，按 `visibility` 分组聚合即可，不用改表。

## 5. 状态分组的映射（已按现状实现，供确认）

- 已下架：`isHidden = true`（管理员下架），优先于其它状态展示。
- 转码中：`Video.status = processing`（对应 `TranscodeJob` 的 `pending / processing`）。
- 失败：`Video.status` 为 `rejected` / `failed`，或 `TranscodeJob.status = failed`；
  列表直接展示 `job.lastError`，可跳单稿数据页重新入队。
- 已发布：`Video.status = published` 且未下架。
- 草稿：没有任何页面会创建 `draft` 状态的稿件，但历史数据若出现，会单独成组而不是混进已发布。

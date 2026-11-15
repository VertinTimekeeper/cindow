# 迁移上线前风险评估

- 审查日期：2026-11-15
- 审查对象：`prisma/migrations/` 下全部迁移（**实际 12 条**，不是任务描述里的 9 条：baseline + 11 条增量）
- 审查方式：静态逐条阅读 SQL + `schema.prisma` 对照 + 本机临时 PostgreSQL 16.16 实跑 + `EXPLAIN (ANALYZE)` + `pg_locks` 观测
- 只读约束：未修改任何迁移、schema、业务代码、`docs/build-checklist.md`；未执行 git 写操作；**未连接开发库 `cinow`**，所有实验都在临时库中完成并已删除

> 标记约定
>
> - **【已验证】**：在本机临时库或命令输出中实际观察到。
> - **【推断】**：依据 PostgreSQL / Prisma 的行为与代码检索得出，未在目标数据规模或生产环境复现。

## 0. 最关键的三个风险

### R1 已有数据的老库若没有 `_prisma_migrations` 历史，`migrate deploy` 会直接拒绝执行

**【已验证】** 在一个已有表、但没有迁移历史的临时库上执行 `prisma migrate deploy`，得到：

```
Error: P3005
The database schema is not empty.
```

如果历史表被删/被重建而业务表还在，则会继续往下跑 baseline，并在第一条 `CREATE TABLE "User"` 处报 `42P07 relation already exists`，迁移行被标记为失败，后续全部阻塞（`P3009`）。

影响：这是上线第一道坎。生产库如果是早期用 `prisma db push` 或 `docs/migrations-pending.md` 的手工 SQL 建的，**不能直接 deploy**。

处置：先备份，再用 `prisma migrate diff` 对比实际库与 `prisma/migrations`，决定「补齐差异 + `migrate resolve --applied`」还是「以现有库为基准重建 baseline」。不要盲目把所有迁移都 mark applied。

### R2 `20261115210000_account_lifecycle` 替换邮箱唯一约束，**回滚会失败**

**【已验证】** 该迁移先 `DROP INDEX "User_email_key"`，再建部分唯一索引 `User_email_active_key ... WHERE is_deleted = false`。在临时库里构造「一条已注销 + 一条新注册的同邮箱账号」后：

- 部分唯一索引按设计放行；
- 回滚所需的 `CREATE UNIQUE INDEX "User_email_key" ON "User"("email")` **直接失败**：

```
ERROR: could not create unique index "User_email_key"
DETAIL: Key (email)=(dup@example.com) is duplicated.
```

影响：这不是「可能回滚失败」，而是数据一旦产生就**确定无法用常规方式回滚**。该迁移实质上是一次单向操作。

处置：把 210000 视为不可回滚；上线前必须有一次可用的 `pg_dump`；若坚持可回滚，需先保证不存在跨状态重复邮箱（`SELECT email FROM "User" GROUP BY email HAVING count(*) > 1` 为空），或接受回滚时人工处理墓碑账号。

### R3 三条迁移会在既有大表上持锁建索引 / 收紧非空，必须进维护窗口并设置 `lock_timeout`

**【已验证】** 实测锁模式（在事务内执行语句后读 `pg_locks`）：

| 语句 | 表上的锁 | 对并发的含义 |
| --- | --- | --- |
| `ALTER TABLE ... ADD COLUMN` | `AccessExclusiveLock` | 读写全阻塞（时长通常毫秒级） |
| `CREATE INDEX`（非 CONCURRENTLY） | `ShareLock` | 阻塞 INSERT/UPDATE/DELETE，允许 SELECT |
| `DROP INDEX` | `AccessExclusiveLock` | 读写全阻塞 |
| `ALTER TABLE ... ADD CONSTRAINT ... FOREIGN KEY` | `ShareRowExclusiveLock`（父表与子表） | 阻塞写 |
| `ALTER COLUMN ... SET NOT NULL` | `AccessExclusiveLock` + 全表扫描 | 读写全阻塞，时长随表大小增长 |

Prisma 6.19 对 PostgreSQL 是**每个迁移文件一个事务**（【已验证】：故意让一条迁移在 `CREATE TABLE` 后 `SELECT 1/0`，表被回滚、该迁移行留下未完成状态）。因此一个迁移里多个语句获得的锁会**一直持有到该迁移提交**，不是语句结束就释放。具体三条：

1. `20261115200000_engagement_and_deletion`：一个事务内对 `Video`、`Comment`、`VideoLike`、`Coin`、`VideoTag` 连续建 5 个索引，五张表的写锁全程持有。合成数据实测单表 20 万行约 0.3–0.6 秒（【已验证】，非生产规模），生产按行数外推会更久。
2. `20261115210000_account_lifecycle`：`DROP INDEX` 拿到 `User` 的 `AccessExclusiveLock` 后，还要在同一事务里建部分唯一索引，**整个 User 表在建索引期间不可读写**。User 表小则毫秒级，大则秒级。
3. `20261115230000_danmaku`：`SET NOT NULL` 持 `AccessExclusiveLock` 做全表扫描，且同一事务里还有 `DELETE`、建索引、重建外键。合成 20 万行约 55ms（【已验证】），生产需按 Danmaku 行数评估。

处置：维护窗口内执行 `prisma migrate deploy`，并在连接串或会话里设置 `lock_timeout`（例如 5s）与 `statement_timeout`，避免迁移排在长查询后面把整站拖死；绝不要在应用容器仍接流量时跑 R3 三条迁移。

## 1. 审查范围、执行顺序与依赖

### 1.1 实际目录（执行序即字典序）

| # | 迁移目录 | 内容摘要 | 审查时状态 |
| --- | --- | --- | --- |
| 1 | `20261115120000_baseline` | 15 张表、对应索引与外键；`CREATE SCHEMA IF NOT EXISTS "public"` | 已提交 |
| 2 | `20261115130000_personal_domain` | `User.is_deleted`；新建 `WatchLater` + 索引 + 2 外键 | 已提交 |
| 3 | `20261115140000_security_prefs` | `User` 加 5 列（4 个偏好 + `recovery_code_hashes`） | 已提交 |
| 4 | `20261115150000_recovery_codes_scrypt` | 纯数据迁移：清空旧 HMAC 恢复码 | 已提交 |
| 5 | `20261115160000_media_version` | `Video.media_version` | 已提交 |
| 6 | `20261115170000_mfa_lockout` | `User.mfa_failed_attempts`、`mfa_locked_until` | 已提交 |
| 7 | `20261115180000_rss_feeds` | 新建 `FeedSource`、`FeedItem` | 已提交 |
| 8 | `20261115190000_transcode_jobs` | 新建 `TranscodeJob` | 已提交 |
| 9 | `20261115200000_engagement_and_deletion` | 6 列 + 5 个索引（全部在既有表上） | 已提交 |
| 10 | `20261115210000_account_lifecycle` | 删全量邮箱唯一索引，换部分唯一索引 | 已提交 |
| 11 | `20261115220000_notifications` | 新建 `Notification` + 4 索引 + 4 外键 | 已提交 |
| 12 | `20261115230000_danmaku` | 删除游客弹幕、`userId` 收紧 NOT NULL、外键改 CASCADE、加索引 | **审查开始后（14:13）由并行线程新增，已补审** |

> 说明：任务里写「9 条」，实际是 12 条。第 12 条在我完成第一轮空库重放之后才出现；我把它单独应用到了已有数据的临时库上验证。`prisma/schema.prisma` 同期也被并行线程改动（`git diff --stat` 显示 177 增 / 13 删），本报告只审查迁移 SQL，不评价新增业务语义。

### 1.2 执行顺序与依赖

- **【已验证】** Prisma 按目录名字典序执行：空库重放后 `_prisma_migrations.started_at` 的顺序与目录名排序完全一致，11 条总耗时约 0.87 秒（14:09:09.196 → 14:09:10.068）。
- 依赖链：
  - `20261115140000` → `20261115150000`（第 4 条必须读到第 3 条加的列）；
  - `20261115130000`（`is_deleted`）→ `20261115210000`（部分索引条件引用该列）；
  - `20261115120000`（`User` / `Video` / `Comment` / `Danmaku`）→ 第 7、8、9、11、12 条；
  - 第 12 条还依赖第 1 条的 `Danmaku_userId_fkey` 与外键名。
- 没有任何自定义类型、函数、枚举、扩展或 `DO $$` 块，因此**不存在「必须先建类型/函数」的跨迁移依赖**；风险只在「列/表必须先存在」。
- 时间戳都是整点递增（12:00 → 23:00），字典序与数值序一致，当前没有排序歧义。

### 1.3 手工修补痕迹

- **【已验证】** `git log --name-status -- prisma/migrations` 只有新增（A）与一次 `migration_lock.toml` 修改（M）；**没有任何已提交迁移文件在提交后被二次编辑**。
- 但提交信息暴露了历史调整：
  - `68115eb` 明确写「目录名必须大于 personal_domain，否则新库重放先执行 ALTER 会 P3006」；
  - `5f09b05` 写「迁移 20261115160000 排在既有迁移之后」；
  - `5fc9b7a` 是「重建 baseline」，取代了 `docs/migrations-pending.md` 里的手工 SQL 草案。
  这些说明**迁移目录命名/顺序在提交前被调整过**，但仓库里没有留下旧的迁移目录，也没有 `migrate resolve` 记录可查。
- **【已验证】** Prisma 6.19 **不校验已应用迁移的 checksum**：把 `_prisma_migrations` 里 baseline 的 checksum 改成全 0 后，`migrate deploy` 仍输出「No pending migrations to apply」，`migrate status` 仍输出「Database schema is up to date!」。所以「迁移文件被改过」无法靠 Prisma 发现，只能靠 git 与代码评审。
- **【已验证】** 如果某个数据库里存的是旧迁移名（模拟改名），`migrate deploy` 会把新名字当成未应用并重跑，直接失败：

```
Error: P3018
Migration name: 20261115130000_personal_domain
Database error code: 42701
ERROR: column "is_deleted" of relation "User" already exists
```

之后进入 `P3009`，必须人工 `migrate resolve` 修历史。**任何改名都必须在所有已部署环境同步做 `_prisma_migrations` 手术，不能只改目录名。**

- 文件内容层面的手工痕迹：
  - `20261115150000` 是纯手写数据迁移（schema 无变化）；
  - `20261115230000` 的注释说明其余语句由 `migrate diff` 生成，但开头的 `DELETE FROM "Danmaku" WHERE "userId" IS NULL` 是**手工追加**的，`migrate diff` 不会生成它。如果未来有人重新生成该迁移，这行会被丢掉，需要单独保留。

## 2. 逐条分析

判定口径：幂等 = 在对象已存在的库上重复执行是否会成功；可回滚 = 是否有不丢数据的反向 SQL；锁 = 对既有表的影响；数据风险 = 是否删除/放宽/收紧数据。

| # | 迁移 | 幂等 | 可回滚 | 锁 / 重写 | 数据风险 | 等级 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | baseline | 否（仅 `CREATE SCHEMA` 幂等） | 只能删全部表（丢数据） | 新表，无既有流量 | 无（空表） | 低（仅全新库） |
| 2 | personal_domain | 否 | 可反向，但丢软删标记与 WatchLater 数据 | `User` 短暂 `AccessExclusive` | 中 | 低 |
| 3 | security_prefs | 否 | 可反向，丢偏好与恢复码 | `User` 短暂 `AccessExclusive` | 低（`recovery_code_hashes` 可空，见 3.3） | 低 |
| 4 | recovery_codes_scrypt | 事实幂等（第二次匹配 0 行） | **不可回滚**（数据已删） | `UPDATE` 行锁 + 全表扫描，不阻塞读 | **高：清空所有恢复码** | 中 |
| 5 | media_version | 否 | 可反向；但会影响签名语义 | `Video` 短暂 `AccessExclusive` | 低 | 低 |
| 6 | mfa_lockout | 否 | 可反向，丢锁定状态 | `User` 短暂 `AccessExclusive` | 低 | 低 |
| 7 | rss_feeds | 否 | 删表（丢 RSS 元数据） | 新表，无既有流量 | 低 | 低 |
| 8 | transcode_jobs | 否 | 删表（丢队列状态） | 新表，无既有流量 | 中（worker 状态） | 低 |
| 9 | engagement_and_deletion | 否 | 可反向；删列会丢审计字段 | **5 张既有表 `ShareLock`，阻塞写** | 低 | **高（锁）** |
| 10 | account_lifecycle | 否 | **可能直接失败**（见 R2） | `User` `AccessExclusive` 贯穿建索引 | **高：放宽邮箱唯一性** | **高** |
| 11 | notifications | 否 | 删表（丢通知） | 新表；4 个外键给 `User`/`Video`/`Comment` 加 `ShareRowExclusive` | 低 | 中 |
| 12 | danmaku | 部分幂等（`DELETE`/`SET NOT NULL` 幂等，其余否） | 可反向删约束/索引，但**删掉的行回不来** | `Danmaku` `AccessExclusive` + 全表扫描；`User` `ShareRowExclusive` | **高：删除游客弹幕 + 收紧 NOT NULL + 改 CASCADE** | **高** |

### 2.1 各条要点

**#1 baseline**
- 306 行，15 张表、索引、外键一次性建齐；只有 `CREATE SCHEMA IF NOT EXISTS` 幂等，其余 `CREATE TABLE/INDEX` 与 `ADD CONSTRAINT` 都不可重复执行。
- 在空库上执行无害；在已有表的库上会失败（见 R1）。
- 没有 `DEFAULT` 加列，没有数据操作。

**#2 personal_domain**
- `ADD COLUMN "is_deleted" BOOLEAN NOT NULL DEFAULT false`：**常量默认值**，PG 11+ 元数据级完成，不重写表。
- `WatchLater` 是新表，索引与外键无既有数据成本。
- 回滚需要删列/删表，会丢软删状态与稍后再看数据；建议只回镜像不回库。

**#3 security_prefs**
- 5 个 `ADD COLUMN` 全部常量默认值，元数据级；`history_enabled`、`default_quality`、`autoplay_next`、`danmaku_enabled` 都带 `NOT NULL DEFAULT`。
- **【已验证】** `recovery_code_hashes` 是 `TEXT[] DEFAULT ARRAY[]::TEXT[]`，**DB 层允许 NULL**（`information_schema.columns.is_nullable = YES`），而 schema 声明是 `String[]`。Prisma 的 `migrate diff` 认为没有差异（【已验证】），所以不会自动纠正；建议后续补一条 `SET NOT NULL`（需先回填 NULL，见待裁决）。

**#4 recovery_codes_scrypt**
- `UPDATE "User" SET recovery_code_hashes = ARRAY[]::TEXT[] WHERE cardinality(...) > 0`。
- 事实幂等：第二次执行匹配 0 行。
- **不可逆**：旧 HMAC 哈希被物理覆盖，无法恢复；用户在设置页需要重新生成恢复码。
- 锁：`UPDATE` 只拿行锁，不阻塞读；但会扫描整张 `User`（无 `WHERE` 可用索引），并产生行版本膨胀。User 表小可忽略。
- **部署顺序敏感**【已验证 SQL 语义 + 临时库重放】：如果新代码先上线、用户在迁移前重新生成了 scrypt 恢复码，随后这条迁移会把**新码也一起清空**。要求迁移先于新代码（或至少与代码同批且先执行）。

**#5 media_version**
- `ADD COLUMN "media_version" INTEGER NOT NULL DEFAULT 0`：常量默认值，元数据级，不重写。
- 回滚删列会让所有旧的「带版本号签名」逻辑失去依据，必须同时回代码；属于「只回镜像不回库」范围。

**#6 mfa_lockout**
- 2 个常量默认列，元数据级；回滚丢锁定计数。

**#7 rss_feeds**
- 两张新表，`FeedSource.url` 唯一，`FeedItem(source_id, guid)` 唯一，`FeedItem.published_at` 索引与 `FeedSource(enabled, next_fetch_at)` 索引。
- 无既有表锁；回滚删表会丢订阅源与条目元数据。

**#8 transcode_jobs**
- 新表 + `video_id` 唯一 + `(status, next_attempt_at)` 索引；回滚删表会丢队列状态，worker 需要重新扫描。

**#9 engagement_and_deletion**
- 列：`User.coin_balance`（NOT NULL DEFAULT 0）、`Video.deleted_by/deleted_by_role/delete_reason`（可空）、`Comment.deleted_by/deleted_by_role`（可空）——全部常量默认或可空，无回填问题。
- 索引：`Video(is_deleted, deleted_at)`、`Comment(parentId, createdAt)`、`VideoLike(videoId)`、`Coin(videoId)`、`VideoTag(tagId, videoId)`，全部在既有表上。
- **【已验证】** `CREATE INDEX` 持 `ShareLock`，阻塞写；5 条在一个事务里，锁持有到提交。这是本批迁移里最需要维护窗口的一条。
- 回滚：删索引可逆；删列会丢删除审计（谁删的、原因），不建议。

**#10 account_lifecycle**
- `DROP INDEX "User_email_key"`：**【已验证】** 持 `User` 的 `AccessExclusiveLock`。
- 新建部分唯一索引 `WHERE is_deleted = false`：**【已验证】** 持 `ShareLock`；同一事务内，前一句的 `AccessExclusiveLock` 会一直持有到提交。
- 语义：允许「已注销行 + 新活跃行」同邮箱（【已验证】），但两个活跃行仍被拒绝（【已验证】）。
- **回滚失败风险**见 R2。
- 代码侧已按 `isDeleted: false` 查询邮箱（[login/route.ts](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/app/api/auth/login/route.ts#L26-L29)），`EXPLAIN` 确认走 `BitmapOr(User_email_active_key, User_username_key)`（【已验证】），不是只靠约束。

**#11 notifications**
- 新表，4 个索引（`dedupe_key` 唯一、`(recipient_id, createdAt)`、`(recipient_id, read_at)`、`(createdAt, id)` 唯一）+ 4 个外键。
- **【已验证】** `ADD FOREIGN KEY` 对父表与子表都加 `ShareRowExclusiveLock`；子表为空时校验成本可忽略，但 `User` / `Video` / `Comment` 会有短暂写阻塞。
- 回滚删表只丢通知数据，代价可控。

**#12 danmaku（审查期间新增）**
- `DELETE FROM "Danmaku" WHERE "userId" IS NULL`：**【已验证】** 在临时库插入 1 条游客弹幕 + 1 条正常弹幕后应用，结果 2 行变 1 行，游客行被静默删除。
- `ALTER COLUMN "userId" SET NOT NULL`：**【已验证】** `AccessExclusiveLock` + 全表扫描（20 万行约 55ms）；因为先删了 NULL，不会失败，但锁窗口 = 扫描时间。
- 外键从 `SET NULL` 改为 `CASCADE`（**【已验证】** `confdeltype = c`）：以后硬删用户会连带删其弹幕；当前注销流程是把弹幕转给墓碑账号，所以正常路径不触发。
- 新增 `Danmaku(userId, createdAt)` 索引，顺带补上了原先缺失的 `userId` 前导索引。
- 回滚可恢复 NOT NULL/外键/索引，但**被删掉的游客弹幕无法恢复**；若生产可能已有游客弹幕，需先导出再执行。

## 3. 数据安全

### 3.1 破坏性 DDL 扫描

**【已验证】** 全目录检索结果：

- 无 `DROP COLUMN`
- 无 `ALTER TYPE`
- 无 `DROP TABLE`
- 无 `CREATE TYPE` / 枚举
- 无 `CHECK` 约束
- 唯一的 `SET NOT NULL` 在第 12 条

### 3.2 `NOT NULL` 与默认值

| 列 | 迁移 | 默认值 | 是否回填 | 结论 |
| --- | --- | --- | --- | --- |
| `User.is_deleted` | 130000 | `false` | 元数据默认 | 安全 |
| `User.history_enabled` 等 4 列 | 140000 | 常量 | 元数据默认 | 安全 |
| `User.recovery_code_hashes` | 140000 | `ARRAY[]::TEXT[]` | 元数据默认，但**可空** | 见 3.3 |
| `Video.media_version` | 160000 | `0` | 元数据默认 | 安全 |
| `User.mfa_failed_attempts` | 170000 | `0` | 元数据默认 | 安全 |
| `User.coin_balance` | 200000 | `0` | 元数据默认 | 安全 |
| `Danmaku.userId` | 230000 | 无 | 先 `DELETE` 掉 NULL 再收紧 | 安全但丢数据 |

**【已验证】** 在 20 万行的临时表上执行同样的 `ADD COLUMN ... NOT NULL DEFAULT`：

- `pg_relation_filenode` 前后都是 `28934`，表大小 `18202624` 字节不变 → **没有整表重写**；
- `pg_attribute.atthasmissing = true` → 旧行通过 missing value 读到默认值；
- 20 万行全部读回 `0/false`，回填正确。

结论：PG 16 上本批所有「加列带常量默认」都是 O(1) 磁盘操作，只需要接受短暂的 `AccessExclusiveLock`，不需要担心重写。

### 3.3 已知的数据/约束瑕疵

1. **`recovery_code_hashes` 可空**【已验证】：与 schema 的 `String[]` 语义不一致；Prisma 不报漂移。建议后续迁移补 `NOT NULL DEFAULT '{}'`，先 `UPDATE ... SET ... = ARRAY[]::TEXT[] WHERE ... IS NULL`。
2. **恢复码被清空**【已验证】：150000 不可逆；上线后所有已开启 MFA 的用户都需要重新生成恢复码（TOTP 本身不受影响）。
3. **游客弹幕被删除**【已验证】：230000 不可逆；执行前应先统计 `SELECT count(*) FROM "Danmaku" WHERE "userId" IS NULL`，必要时导出。
4. **邮箱唯一性放宽**【已验证】：210000 后同一邮箱可以同时存在于「已注销」和「活跃」两行；所有按邮箱查账号的代码必须带 `isDeleted: false`。当前登录与 MFA 重置已带，但这是**约束层不再兜底**的长期风险。
5. **无 CHECK 约束**【已验证】：`status` / `visibility` / `role` 等仍只靠 Zod；与 `docs/build-checklist.md` B10 的缺口一致。这不是本批迁移引入的，但上线前应知道数据层没有最后一道防线。

## 4. 上线路径

### 4.1 全新库

顺序固定为字典序，不需要人工干预：

```bash
npx prisma migrate deploy
npx prisma generate
# 需要示例数据时再跑 seed
```

**检查点**（【已验证】均可在临时库复现）：

1. `_prisma_migrations` 有 12 行，`finished_at` 全部非空、`rolled_back_at` 全空、`applied_steps_count = 1`。
2. `prisma migrate status` 输出 `Database schema is up to date!`。
3. `prisma migrate diff --from-migrations prisma/migrations --to-schema-datamodel prisma/schema.prisma --shadow-database-url <空库> --exit-code` 输出 `No difference detected`。
4. 关键对象存在：`User_email_active_key`（带 `WHERE is_deleted = false`）、`Video.media_version`、`Notification`、`Danmaku_userId_createdAt_idx`、`Danmaku.userId` 为 `NOT NULL`。
5. 空库重放耗时约 1 秒（【已验证】）；若明显变慢，说明连接串指错了库。

### 4.2 已有数据的老库

分两种情况，**不要混用**。

**A. 有完整 `_prisma_migrations` 历史，只是版本落后**

直接 `migrate deploy`，按字典序补跑。**【已验证】** 用「baseline + 代表性数据（用户/视频/评论/点赞/投币/收藏/关注/历史/弹幕/举报）」的临时库分三段重放：

- 数据行数全部保持不变；
- `User.is_deleted`、`Video.media_version`、`User.coin_balance` 等默认值正确回填；
- 150000 把旧的 2 条恢复码清成 0 条；
- 新表（`WatchLater`/`FeedSource`/`FeedItem`/`TranscodeJob`/`Notification`）全部建出。

检查点：

```sql
-- 1) 迁移历史
SELECT migration_name, finished_at IS NOT NULL AS ok, rolled_back_at
FROM _prisma_migrations ORDER BY migration_name;

-- 2) 行数对账（迁移前后各跑一次）
SELECT 'users', count(*) FROM "User"
UNION ALL SELECT 'videos', count(*) FROM "Video"
UNION ALL SELECT 'comments', count(*) FROM "Comment"
UNION ALL SELECT 'danmaku', count(*) FROM "Danmaku"
UNION ALL SELECT 'likes', count(*) FROM "VideoLike"
UNION ALL SELECT 'coins', count(*) FROM "Coin"
UNION ALL SELECT 'favorites', count(*) FROM "Favorite";

-- 3) 有意删除的行（需提前知道预期）
SELECT count(*) FROM "Danmaku" WHERE "userId" IS NULL;      -- 230000 会清零
SELECT count(*) FROM "User" WHERE cardinality(recovery_code_hashes) > 0; -- 150000 后应为 0

-- 4) 默认值抽查
SELECT count(*) FROM "Video" WHERE "media_version" IS NULL;  -- 应为 0
SELECT count(*) FROM "User" WHERE "is_deleted" IS NULL;      -- 应为 0
```

**B. 没有迁移历史（db push / 手工 SQL 建库）**

**【已验证】** 直接 deploy 会 `P3005`。推荐流程：

1. 停写或进维护窗口；`pg_dump` 全库备份并校验可恢复。
2. 对比实际库与迁移：
   ```bash
   npx prisma migrate diff \
     --from-url "$DATABASE_URL" \
     --to-migrations prisma/migrations \
     --shadow-database-url "$SHADOW_DATABASE_URL" \
     --script > /tmp/catchup.sql
   ```
   审阅 `/tmp/catchup.sql`，确认没有意外的 `DROP`。
3. 两种落地方式，二选一：
   - **补齐差异**：手工审阅并执行 catch-up 脚本，然后只对「结构确实已存在且与迁移一致」的迁移执行 `migrate resolve --applied <name>`；
   - **以现库为 baseline**：把现有结构固化成一条新的 baseline 迁移并重置历史（更干净，但要改迁移目录，属于仓库级决策）。
4. `migrate deploy` 补跑剩余迁移，按 A 的检查点验收。

> 关键：`migrate resolve --applied` **只写历史、不执行 SQL**。对不上结构的迁移绝不能 mark，否则后续迁移会建立在错误前提上。

### 4.3 回滚一步

**Prisma 没有 down migration。**【已验证】对已成功应用的迁移执行 `migrate resolve --rolled-back` 会被拒绝：

```
Migration `20261115220000_notifications` cannot be rolled back because it is not in a failed state.
```

所以「回滚一步」只有两条真实路径：

1. **恢复备份**（推荐）：`pg_dump` 恢复整库，再回旧镜像。符合 `docs/decisions.md`「回滚只回镜像不回数据库」的前提是**不回数据库**；一旦要回数据库，只能靠备份。
2. **手工反向 SQL + 删历史行 + 重新 deploy**（仅适合新表/新索引）：
   ```sql
   BEGIN;
   DROP TABLE "Notification";
   DELETE FROM _prisma_migrations WHERE migration_name = '20261115220000_notifications';
   COMMIT;
   ```
   然后 `migrate deploy` 会重新应用该迁移。**【已验证】** 这条路径对 220000 成功。

各条的反向可行性：

| 迁移 | 反向 SQL 可行？ | 代价 |
| --- | --- | --- |
| 120000 baseline | 删全部表 | 全量数据丢失 |
| 130000 | 删 `WatchLater`、删 `User.is_deleted` | 丢稍后再看与软删标记 |
| 140000 | 删 5 列 | 丢偏好与恢复码 |
| 150000 | **不可行** | 旧恢复码已被覆盖 |
| 160000 | 删 `media_version` | 需同时回代码 |
| 170000 | 删 2 列 | 丢锁定状态 |
| 180000 | 删两表 | 丢 RSS 源与条目 |
| 190000 | 删表 | 丢转码队列 |
| 200000 | 删 5 索引 + 6 列 | 丢删除审计 |
| 210000 | **可能失败** | 有跨状态重复邮箱时无法重建全唯一索引 |
| 220000 | 删表 | 丢通知 |
| 230000 | 删索引/恢复可空/改回 SET NULL | **游客弹幕已删，回不来** |

**结论**：真正可安全回滚的只有「新表/新索引」类（180000、190000、220000，以及 200000 的索引部分）。带数据变更的 150000、210000、230000 应视为单向；上线前必须有一次经过恢复演练的备份。

### 4.4 维护窗口与两次部署（expand → migrate → contract）

**必须进维护窗口的**（既有大表）：

1. `20261115200000_engagement_and_deletion` —— 5 张表写阻塞。
2. `20261115210000_account_lifecycle` —— `User` 全阻塞，且锁贯穿建索引。
3. `20261115230000_danmaku` —— `Danmaku` 全阻塞 + 全表扫描。

**可以在线执行的**：120000（仅全新库）、130000–170000（短暂 `AccessExclusive`，毫秒级）、180000/190000（新表）、220000（外键短暂 `ShareRowExclusive`）。

**建议的会话设置**（在 `migrate deploy` 的连接上）：

```sql
SET lock_timeout = '5s';
SET statement_timeout = '15min';
```

避免迁移排队等长查询；超时后重试比拖死全站更安全。

**是否可分两次部署：可以，但不是必须。**

- 本批没有 `DROP COLUMN` / `ALTER TYPE`，绝大多数是纯扩展（expand），旧代码在新库上仍可运行。
- 唯一需要「先扩后收」的是：
  - 210000：放宽邮箱唯一性（新代码必须按 `isDeleted: false` 查）；
  - 230000：删游客弹幕 + 收紧 NOT NULL（新代码必须保证写入 `userId`）。
- 建议拆分：
  - **第一次发布（expand）**：120000–200000 + 220000。旧代码不受影响。
  - **第二次发布（contract）**：210000 + 230000，与新代码同批。新代码必须先具备「按未注销过滤邮箱」和「弹幕必带 userId」。
  - **150000 必须在第一次发布里、且早于新代码**，否则会清掉新生成的恢复码。
- 如果团队接受「回滚只回镜像 + 恢复备份」，也可以一次性全跑；此时 210000/230000 的单向性要在发布说明里写清楚。

## 5. 索引与约束的重复

### 5.1 严格的最左前缀重复：没有

**【已验证】** 用 `pg_index` + `pg_attribute` 展开所有索引列，并与外键列对比：没有任何一个索引的列是另一个索引的严格前缀。几个看起来像重复的，实际都有独立用途：

| 索引 | 为什么不是重复 |
| --- | --- |
| `Video_createdAt_id_key` vs `Video_status_publishedAt_idx` | 前者服务首页（`ORDER BY createdAt, id`），`EXPLAIN` 实测走它（0.2ms）；后者服务 sitemap（`WHERE status='published' ORDER BY publishedAt DESC, id DESC`），`EXPLAIN` 实测走它（10ms）。两者都不能互相替代。 |
| `WatchLater_pkey(userId, videoId)` vs `WatchLater_userId_createdAt_idx` | 联合主键能按 `userId` 过滤但不能按 `createdAt` 排序；后者是列表排序所需。 |
| `VideoTag_pkey(videoId, tagId)` vs `VideoTag_tagId_videoId_idx` | 分别服务「视频的标签」和「标签下的视频」两个方向。 |
| `VideoLike_pkey(userId, videoId)` vs `VideoLike_videoId_idx` | 后者服务按视频反查，也是 `videoId` 外键级联所需。 |
| `Comment_videoId_createdAt_idx` vs `Comment_parentId_createdAt_idx` | 前者是视频评论区，后者是回复树/删评论前数子回复；实测后者被 anti-join 使用。 |

### 5.2 建议删除或改造的索引

**（1）`Notification_createdAt_id_key`（唯一索引）——建议删除**

- 理由：全仓库只有 `listNotifications` 查通知，条件固定 `where recipientId = ?`，排序 `createdAt DESC, id DESC`（[notifications.ts](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/notifications.ts#L213-L220)）。**没有任何查询按全局 `(createdAt, id)` 取通知**；它既不是列表的可用前缀（缺少 `recipientId`），也不是去重键（去重靠 `dedupe_key`）。
- 成本：每次插入通知都要维护一个额外唯一索引；通知是高频写入表。
- 前提：schema 里对应的 `@@unique([createdAt, id])` 也要一起删；属于仓库级变更，本次不改。
- 置信度：代码检索与 `EXPLAIN` 均为【已验证】；「未来不会有全局时间线」属于【推断】。

**（2）`FeedItem_published_at_id_idx`——建议改造或删除**

- 理由：唯一的 FeedItem 列表查询是 `orderBy: [{ publishedAt: { sort: "desc", nulls: "last" } }, { id: "desc" }]`（[rss/queries.ts](file:///Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08/src/lib/rss/queries.ts#L69-L73)）。索引是默认升序（`ASC` 时 NULL 在最后），反向扫描得到的是 `DESC` + `NULLS FIRST`，**与查询的 `NULLS LAST` 方向相反**。
- **【已验证】** 在 5 万行 FeedItem（其中约 9% `published_at` 为 NULL）上 `EXPLAIN ANALYZE`：规划器选择 `Seq Scan + top-N Sort`，该索引完全未被使用（约 53ms）。
- 建议：要么改成 `(published_at DESC NULLS LAST, id DESC)`，要么直接删除，等数据量上来再按真实查询重建。
- 置信度：当前合成数据规模下的行为是【已验证】；更大数据量下规划器是否改用索引属于【推断】。

### 5.3 可以保留但值得优化

| 索引 | 现状 | 建议 |
| --- | --- | --- |
| `Notification_recipient_id_read_at_idx` | 未读计数实测走它（【已验证】） | 可改成部分索引 `WHERE read_at IS NULL`，显著变小；当前不必动。 |
| `Video_is_deleted_deleted_at_idx` | 清理任务实测走它（【已验证】） | 可改成 `WHERE is_deleted` 的部分索引；当前不必动。 |
| `FeedItem_source_id_guid_key` | 去重必需 | 保留。 |

### 5.4 缺失的外键前导索引（不是删除项，供后续迁移）

**【已验证】** 以下外键没有以该列开头索引，父行删除/更新时会全表扫描子表：

| 表.列 | 触发场景 |
| --- | --- |
| `Comment.userId` | 注销时 `updateMany({ where: { userId } })`、硬删用户级联 |
| `Favorite.videoId` | 视频硬删级联 |
| `Follow.followingId` | 删用户时级联；粉丝列表 |
| `Notification.actor_id` | 删用户时级联通知 |
| `Notification.video_id` / `comment_id` | 删视频/评论时 `SET NULL` 扫描通知表 |
| `Report.reporterId` / `video_id` | 删用户/视频时级联或 `SET NULL` |
| `WatchHistory.videoId` | 视频硬删级联 |
| `WatchLater.videoId` | 视频硬删级联 |

`Danmaku.userId` 原本也缺，已被 `20261115230000` 补上。这些不是本批迁移的错误，但在「视频 30 天硬删」和「账号注销」路径上会随数据量放大；建议在后续迁移里补，不要和本批上线混在一起。

## 6. 验证记录

环境：PostgreSQL 16.16（`postgres:16-alpine`，本机容器），Prisma 6.19.3，全部临时库，未连接开发库 `cinow`。

| 验证项 | 命令 / 方法 | 结果 |
| --- | --- | --- |
| 空库全量重放 | `prisma migrate deploy` → 临时库 | 11 条成功，约 0.87s，顺序与目录名一致 |
| 第 12 条增量重放 | 有数据的临时库上补跑 `20261115230000` | 成功；游客弹幕 2→1，`userId` NOT NULL，外键 `CASCADE` |
| 迁移与 schema 漂移 | `prisma migrate diff --from-migrations --to-schema-datamodel --exit-code` | `No difference detected`（12 条迁移，检查时刻的 schema） |
| 已有数据升级 | baseline + 代表性数据，分三段 deploy | 各表行数不变，默认值正确，恢复码 2→0 |
| 非空库无历史 | 手工建表后 `migrate deploy` | `P3005`，拒绝执行 |
| 历史表被清空 | deploy 后删 `_prisma_migrations` 再 deploy | baseline `CREATE TABLE` 冲突，迁移失败 |
| 迁移改名 | 改 `_prisma_migrations.migration_name` 后 deploy | `P3018`（`column "is_deleted" ... already exists`），随后 `P3009` |
| checksum 被改 | 改 `_prisma_migrations.checksum` 后 deploy / status | 仍报「up to date」，Prisma 不校验 |
| 迁移事务原子性 | 追加一条 `CREATE TABLE` + `SELECT 1/0` | 表被回滚，迁移行留下失败状态，后续 deploy 被 `P3009` 阻断 |
| 失败迁移恢复 | `migrate resolve --rolled-back` + deploy | 可恢复失败态迁移 |
| 已成功迁移回滚 | `migrate resolve --rolled-back 20261115220000_notifications` | 被拒绝（not in a failed state） |
| 手工回滚新表 | `DROP TABLE "Notification"` + 删历史行 + deploy | 成功重新应用 |
| `ADD COLUMN` 是否重写 | 20 万行表，比对 `pg_relation_filenode` / 表大小 / `atthasmissing` | 未重写，`atthasmissing = true` |
| 锁模式 | 事务内执行语句后查 `pg_locks` | `ADD COLUMN`/`DROP INDEX`/`SET NOT NULL` = `AccessExclusive`；`CREATE INDEX` = `Share`；`ADD FK` = `ShareRowExclusive` |
| 部分唯一索引 | 注销行 + 同邮箱新行；再插第二个活跃行 | 前者成功，后者被 `User_email_active_key` 拒绝 |
| 回滚全唯一索引 | 有跨状态重复邮箱时 `CREATE UNIQUE INDEX "User_email_key"` | 失败（`Key (email) is duplicated`） |
| 索引选择 | 20 万 Video / 20 万 Comment / 5 万 FeedItem 合成数据 | 首页走 `Video_createdAt_id_key`；sitemap 走 `Video_status_publishedAt_idx`；评论清理全表扫描；RSS 全表扫描+排序；未读计数走 `(recipient_id, read_at)` |
| 索引构建耗时 | 合成数据 `CREATE INDEX` | Video 20 万约 299ms；Comment 20 万约 613ms；空表 15–26ms（非生产规模） |

临时库 `migrev_1115`、`migrev_shadow_1115`、`migrev_partial_1115`、`migrev_old_1115`、`migrev_stage_1115`、`migrev_tx_1115` 及 `/tmp` 下的迁移副本已在审查结束后删除。

## 7. 待裁决

以下问题需要维护者决定，本报告不替你做选择：

1. **生产库当前状态**：是「有完整 `_prisma_migrations` 历史」还是「db push / 手工 SQL 建的」？这决定走 4.2 A 还是 B。若是 B，谁负责审阅 catch-up 脚本并执行 `migrate resolve --applied`？
2. **210000 是否拆到第二阶段**：它与「允许注销后同邮箱重新建号」的功能强绑定。若拆，第二阶段之前新代码不能依赖「重用邮箱」；若不拆，必须接受「回滚只能恢复备份」。
3. **200000 是否改为 `CREATE INDEX CONCURRENTLY`**：Prisma 无法在事务内执行 `CONCURRENTLY`。要么接受维护窗口（推荐，简单可重复），要么把 5 条索引拆成手工脚本并在 deploy 之外执行（引入人工步骤）。
4. **230000 是否单独发布**：`DELETE` 游客弹幕不可逆。是否需要在执行前导出这些行、或给用户公告？是否确认生产确实没有游客弹幕？
5. **`recovery_code_hashes` 是否补 `NOT NULL DEFAULT '{}'`**：当前 DB 层可空，Prisma 不报漂移；补约束需要一条新迁移和一次 NULL 回填。
6. **是否删除 `Notification_createdAt_id_key`**：需要同时改 `schema.prisma` 的 `@@unique([createdAt, id])`，属于仓库级变更。
7. **`FeedItem_published_at_id_idx` 是改造还是删除**：改造需要新迁移；删除会暂时让 RSS 列表走排序，当前 5 万行规模可接受。
8. **是否在本批补缺失的外键索引**（`Comment.userId`、`Favorite.videoId`、`Follow.followingId`、`Notification.actor_id/video_id/comment_id`、`Report.reporterId/video_id`、`WatchHistory.videoId`、`WatchLater.videoId`）：建议单独一批，不和上线窗口混在一起。
9. **150000 与代码部署的先后**：是否在发布流程里强制「迁移先于新容器启动」，并把 `needsRecoveryCodes` 的前端提示纳入上线验收？

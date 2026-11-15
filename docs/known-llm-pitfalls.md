# 模型在本仓库反复犯的错

面向后续进入本仓库的任何模型。开工前先读本文与 [`docs/decisions.md`](./decisions.md)：本文只收录过去几十轮问答里真实重复出现过的错误，不写假想风险；裁决口径一律以台账为准。

每条固定四段：**症状**、**为什么在这个项目里必错**、**正确写法**、**审查时如何一眼认出**。

## 1. Prisma raw SQL 用 `:name` 占位符

**症状**：写 `$queryRaw` 时用 `:id`、`:limit` 这类命名占位符，本地看起来能跑，换到 PostgreSQL 报语法错误或查询恒为空。

**为什么在这个项目里必错**：生产是 PostgreSQL，Prisma 的 `$queryRaw` 不做命名参数替换，只认 `$1`、`$2`；`:name` 在 PG 里不是绑定参数。

**正确写法**：

```ts
const rows = await prisma.$queryRaw<{ id: string }[]>`
  SELECT "id" FROM "Video" WHERE "id" = ${videoId} LIMIT 1
`;
// 动态表名/列名只允许白名单拼接，绝不拼用户输入
```

**同类变体**（同一个根因，换了个写法）：

```ts
// 反例：WHERE 条件与分页都用了命名占位符，PG 不认
await prisma.$queryRaw`
  SELECT * FROM "Video" WHERE "status" = :status LIMIT :limit
`;
```

动态 `LIMIT` / `OFFSET` 也只能用模板插值 `${Number(limit)}`，并在进入 SQL 前先做整数与上限校验；`$queryRawUnsafe` 里拼字符串更要把参数全部参数化。

**审查时如何一眼认出**：在 `$queryRaw` / `$executeRaw` / `$executeRawUnsafe` 前后各三行搜冒号，出现 `:id`、`:limit`、`:status`、`:name` 即拦。

## 2. 把内存态放进 `src/middleware.ts`

**症状**：在中间件模块顶层定义 `Map` 做限流、令牌桶、会话缓存或单例连接，本地单进程测试通过。

**为什么在这个项目里必错**：该文件跑在 Edge runtime，与 Route Handler 不共享进程，模块实例跨请求、跨实例都会被重置，计数永远不生效。

**正确写法**：状态放 Route Handler、Server Action，或用数据库 / `pg` 连接实现共享；限流交给 Caddy 或 PG。

**审查时如何一眼认出**：打开 `src/middleware.ts`，模块作用域出现 `new Map(`、`new Set(`、`let count`、`setInterval` 即拦。

## 3. `prisma migrate diff` 方向写反

**症状**：检查「已提交迁移与 schema 是否脱节」时用 `--to-schema-datasource`，在空库或新 clone 上必报全量差异，或反过来漏报真实漂移。

**为什么在这个项目里必错**：迁移目录才是「已提交的事实」，schema 是「声明的目标」；datasource 是当前连着的运行库，可能是旧的、空的或本地 SQLite。

**正确写法**：

```bash
npx prisma migrate diff \
  --from-migrations prisma/migrations \
  --to-schema-datamodel prisma/schema.prisma \
  --shadow-database-url "$SHADOW_DATABASE_URL" \
  --exit-code
```

**审查时如何一眼认出**：搜 `migrate diff`，确认是 `--from-migrations` → `--to-schema-datamodel`，且带 `--exit-code`；出现 `--to-schema-datasource` 即方向可疑。

## 4. 用日志字符串断言 `pg_dump` 成功

**症状**：`pg_dump ... | grep "PostgreSQL database dump complete"`，靠有没有这行判成败。

**为什么在这个项目里必错**：`pg_dump` 成功时静默退出，该提示不是稳定契约；一旦接管道，`$?` 拿到的是 `grep` 的退出码，真实失败会被吞掉。

**正确写法**：判 `pg_dump` 退出码为 0，再恢复到临时库逐表 `count(*)` 比对。

```bash
docker compose exec -T postgres pg_dump -U "$PGUSER" -d "$PGDATABASE" -Fc > /tmp/cindow.dump
[ $? -eq 0 ] || exit 1
```

**审查时如何一眼认出**：搜 `pg_dump`，命令带 `| grep` 或依赖 `dump complete` 字样即拦。

## 5. 在宿主上直接跑 `pg_dump`

**症状**：本机执行 `pg_dump` 报 command not found 或版本不匹配，于是 `brew install postgresql` 装一个客户端。

**为什么在这个项目里必错**：PostgreSQL 在容器里，宿主机没有对应 major 版本的客户端；用错版本 dump 会失败或产出无法恢复的文件。

**正确写法**：一律进容器执行，`-T` 关闭 TTY，避免二进制重定向被破坏。

```bash
docker compose exec -T postgres pg_dump -U "$PGUSER" -d "$PGDATABASE" -Fc > /tmp/cindow.dump
```

**审查时如何一眼认出**：搜 `pg_dump`，前面没有 `docker compose exec` 即错。

## 6. 凭据或密钥变量名漂移

**症状**：同一件事在代码、compose、文档里分别叫 `AUTH_SECRET` / `SESSION_SECRET` / `MEDIA_SIGNING_SECRET`，彼此不通。

**为什么在这个项目里必错**：本仓库以 `docs/decisions.md` 台账为准——会话密钥见「会话密钥随数据库一并迁移」，媒体密钥见「媒体鉴权与签名量化参数」与「媒体签名密钥载体与热轮换」；新造名字会让生产部署静默缺值。

**正确写法**：先查台账，缺项先裁决再落名；`.env.example`、compose、代码三处必须同名。

**审查时如何一眼认出**：`grep -rn "SECRET\|MEDIA_KEYS_FILE"` 与台账逐项对照，出现台账外的新名字即拦。

## 7. 假设 `read_only: true` 下可以随意写盘

**症状**：在容器根文件系统写缓存、临时文件或转码产物，本地 compose 通过，生产报 `EROFS`。

**为什么在这个项目里必错**：生产服务容器根文件系统只读，只有 compose 里显式挂载的卷可写。

**正确写法**：媒体、staging、临时转码、密钥文件等所有写路径都在 compose 里显式挂成可写卷；写 `/tmp` 也要确认有 tmpfs 或卷。

**审查时如何一眼认出**：搜 `writeFile`、`mkdir`、`ffmpeg` 的输出路径，逐一对照 compose 的 `volumes:` 与 `read_only: true`。

## 8. 用 `iptables -P INPUT DROP` 做应急第一步

**症状**：被攻击时第一反应把默认策略改成 DROP，执行后 SSH 立即断开，后续命令发不出去。

**为什么在这个项目里必错**：默认策略立刻生效且不区分已建立连接，远程操作等于自锁，只能走带外恢复。

**正确写法**：先取证（连接、进程、日志），再按需加规则；必须改默认策略时，先放行已建立连接并准备好回滚与带外通道。

```bash
iptables -A INPUT -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
# 确认规则与回滚路径之后，再考虑是否改默认策略
```

**审查时如何一眼认出**：搜 `iptables -P`，出现在脚本前几行且没有 `ESTABLISHED,RELATED` 放行即拦。

## 9. 声称用 `rename(2)` 原子替换目录

**症状**：写「先写临时目录，再 `rename` 覆盖，天然原子」。

**为什么在这个项目里必错**：POSIX 只允许 `rename` 覆盖不存在的目标或空目录；非空目录覆盖非空目录返回 `ENOTEMPTY`，所谓原子切换根本执行不到。

**正确写法**：逐文件改名，或用版本目录加指针文件切换，并如实承认毫秒级窗口。

**审查时如何一眼认出**：搜 `rename(` 与「原子」，确认目标是文件还是目录；目标为目录即错。

## 10. 把护栏写进它自己所保护的文件

**症状**：在 `scripts/audit-pr.sh` 里检查 `audit-pr.sh` 自己有没有被改。

**为什么在这个项目里必错**：改文件的人可以顺手改掉检查，自引用永远通过，护栏形同虚设。

**正确写法**：检查放独立脚本或 git hook（pre-push / pre-commit），并明确 `--no-verify` 仍可绕过，真正的边界是合并权限。

**审查时如何一眼认出**：打开审计脚本，搜它自身的文件名与 `git diff --name-only`；命中自己被保护的文件即无效。

## 11. 把「本地脚本非零禁止合并」当作既有约束

**症状**：文档写「`audit-pr.sh` 失败即禁止合并」，读起来像平台强制门禁。

**为什么在这个项目里必错**：本仓库无远端 CI 服务端检查；分支保护只能强制远端 check，本地脚本只是自律，写进文档会误导后续模型以为已经有人挡住。

**正确写法**：写成「合并前必须本地通过」，需要硬门禁时先恢复远端 CI 再改口径。

**审查时如何一眼认出**：搜「禁止合并」「must not merge」，看是否把本地退出码描述为平台强制。

## 12. 引用旧结论而不查台账

**症状**：凭记忆实现热榜、砍掉 480p、转码后删原片、把媒体签名有效期说成 24 小时、让作者改 `is_hidden`。

**为什么在这个项目里必错**：这些都已裁决并被推翻，台账对应行是「热榜的存废」「480p 档的存废」「原始文件 `original.mp4` 的保留」「媒体鉴权与签名量化参数」「`is_hidden` 与 `is_unlisted` 的归属」。

**正确写法**：动工前读 `docs/decisions.md`，与记忆冲突时按台账执行，并在交付说明写「按台账「XX」行」。

**审查时如何一眼认出**：交付说明没有台账引用，而改动涉及排序、清晰度、原片、签名或隐藏，要求补引用。

## 13. 用 `prisma db push` 代替迁移，或与 `migrate deploy` 混用

**症状**：本地 `npm run db:push` 把表同步好，之后换机器或上生产执行 `prisma migrate deploy` 报「表已存在 / P3005」，或应用启动报 `@prisma/client did not initialize yet`、查询缺字段。

**为什么在这个项目里必错**：`db push` 只改数据库结构，既不写 `_prisma_migrations`，也不生成 client。被 push 过的库在 Prisma 眼里是「有表但没有迁移记录」的漂移库，而部署只认 `prisma/migrations/**`。

**正确写法**：建库与升级一律 `npx prisma migrate deploy && npx prisma generate`（`package.json` 的 `setup` 已是这条）；确实临时 push 过，也必须补跑 `npx prisma generate`，且不要在会被部署的库上 push。诊断先跑 `npx prisma migrate status`。

**审查时如何一眼认出**：搜 `db push` / `db:push`，出现在 README 的建库步骤、部署脚本或 CI 中即拦；`setup` 类脚本里 `migrate deploy` 后没有 `generate` 也算漏一步。

## 14. dev server 里 Prisma Client 陈旧，报 `Unknown field`

**症状**：`schema.prisma` 已加字段、`prisma generate` 也跑过，接口仍报 `Unknown field 'xxx' for select/include` 或 `Unknown argument`，杀掉 `next dev` 重启后就正常。

**为什么在这个项目里必错**：`next dev` 是常驻进程，启动时已加载旧的 `@prisma/client`；热重载只换业务模块，不重载 `node_modules` 里的 client。并行会话还会出现「谁后 generate 谁生效」的错觉。把 PrismaClient 挂 `globalThis` 只解决热重载实例泄漏，不解决 client 版本陈旧。

**正确写法**：改 schema 或应用迁移后，顺序固定为 `npx prisma generate` → 完整重启 dev server → 再验证接口。

**审查时如何一眼认出**：报错字段在 `node_modules/.prisma/client` 的类型声明里是否存在；`node_modules/.prisma/client` 的修改时间是否早于 `prisma/schema.prisma`。时间戳更早即 client 陈旧。

## 15. 多个会话同时改 `prisma/schema.prisma`

**症状**：两条并行线程各自加字段，合并后字段重复或丢失；或 `migrate dev` 生成的迁移里混进了别人未评审的改动。

**为什么在这个项目里必错**：schema 是单归属契约，并行编辑没有锁，最后写入者覆盖；台账也明确功能分支只允许对 schema 做加法、不得生成迁移。

**正确写法**：按 `decisions.md`「迁移归属与执行位置」行——功能分支只新增模型或给既有模型加带 `?` / `@default` 的字段，不生成、不提交 `prisma/migrations/**`；迁移由维护者串行生成。动手前先 `git log --oneline -5 -- prisma/schema.prisma` 看是否有人刚改过。

**审查时如何一眼认出**：diff 里出现重命名、删字段、改类型、可选转必填；或业务分支的提交里带了 `prisma/migrations/**`，即拦。

## 16. 用 `docker image prune -f` 以为清掉了旧镜像

**症状**：部署几轮后磁盘仍持续上涨，`docker image prune -f` 提示 `Total reclaimed space: 0B`。

**为什么在这个项目里必错**：不带 `-a` 只删无 tag 的 dangling 镜像；旧版本 tag、以及仍被已停止容器引用的镜像都不算 dangling，会一直留着。

**正确写法**：先 `docker image ls` 看清要删什么，再 `docker image prune -a -f`（删除所有未被运行容器使用的镜像），或按 tag 显式 `docker rmi`；始终保留当前版本与上一版供回滚。

```bash
docker image ls
docker image prune -a -f   # 确认无回滚依赖后再执行
```

**审查时如何一眼认出**：`docker image ls --filter dangling=true` 为空、但 `docker image ls` 仍有一串旧 tag，说明 `prune -f` 不够；清理脚本里只有 `prune -f` 即拦。

## 17. `migrate dev` 生成的时间戳插进既有迁移链中间

**症状**：新迁移目录名形如 `2026111514xxxx_xxx`，按字典序排在 `20261115150000_...` 甚至 `20261115120000_baseline` 之前；干净库上 `migrate deploy` 执行顺序错乱，或报 `P3009`（failed migration）。

**为什么在这个项目里必错**：Prisma 按目录名字典序应用迁移。本仓库的迁移时间戳是维护者手工排到同一天 12:00–22:00 的；`migrate dev` 用当前系统时间生成，很容易落在链的中间。

**正确写法**：生成后立刻把目录重命名为晚于现有最大时间戳的名字（例如 `20261115230000_xxx`）再验证；已应用的旧目录绝不改名。验证用 `ls prisma/migrations` 看新目录是否在末尾，再跑 `npx prisma migrate status`。

**审查时如何一眼认出**：`ls prisma/migrations` 中新建目录不在字典序末尾即拦；`migrate status` 报 out-of-order 也是同一问题。

## 审查清单

- [ ] `$queryRaw` / `$executeRaw` 附近没有 `:name` 占位符，全部是 `$1` 或模板插值。
- [ ] `src/middleware.ts` 模块作用域没有 `Map`、计数器、定时器等跨请求内存态。
- [ ] `prisma migrate diff` 为 `--from-migrations` → `--to-schema-datamodel`，且带 `--exit-code`。
- [ ] `pg_dump` 在 `docker compose exec -T postgres` 中执行，成功判据是退出码 0，不是日志字符串。
- [ ] 新增环境变量名已与 `docs/decisions.md` 核对，`.env.example`、compose、代码三处一致。
- [ ] 所有写盘路径都有显式可写卷，未假设容器根文件系统可写。
- [ ] 应急网络命令保留 `ESTABLISHED,RELATED` 放行，未先改默认策略。
- [ ] 没有把目录 `rename` 描述为原子操作。
- [ ] 护栏检查不在被保护文件自身内，并已说明 `--no-verify` 的绕过边界。
- [ ] 涉及排序、清晰度、原片、签名、隐藏的改动，交付说明引用了台账行。
- [ ] 建库与升级只走 `migrate deploy && generate`，没有把 `db push` 当建库手段。
- [ ] schema 变更后先 `prisma generate` 并重启 dev server，再判断 `Unknown field` 是否真实存在。
- [ ] 业务分支没有提交 `prisma/migrations/**`，也没有与其它会话同时改 `schema.prisma`。
- [ ] 清理镜像用 `docker image prune -a -f` 或按 tag 显式删，没有把 `prune -f` 当万能。
- [ ] 新迁移目录名在 `prisma/migrations` 的字典序末尾，`migrate status` 无 out-of-order。

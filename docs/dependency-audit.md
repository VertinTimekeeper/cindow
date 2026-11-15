# 依赖与供应链审计（只读）

> 审计日期：2026-11-15
> 审计对象：`/Users/stallenfor719zxg/Documents/Trae-CN/temp_20261110_08`（HEAD `a804e60`，工作区有未提交改动）
> 审计方式：读 `package.json`、`package-lock.json`、`node_modules/*/package.json`、`.next/` 既有构建产物、`Dockerfile`、`deploy/`、`.github/workflows/ci.yml`、`docs/decisions.md`，并执行 `npm audit`（两种口径）、`npm outdated`、`npm audit signatures`。
> **本次未改动任何文件**：未改 `package.json` / `package-lock.json` / 代码 / 迁移 / `docs/build-checklist.md`，未执行 `npm install` / `npm ci`，未执行任何 git 写操作，未卸载任何包。本文件是唯一新增文件。

---

## 0. 最紧急的三条

### 0.1 【P0·体积与供给面】生产镜像很可能把 Prisma CLI 整包装进去，且这决定了下面那条安全告警是否"随镜像发布"

`prisma` 在 `package.json` 里是 devDependency，但 `@prisma/client` 把它声明为 **optional peer**（`"peerDependencies": {"prisma": "*"}`、`peerDependenciesMeta.prisma.optional = true`）。npm 因此把 `prisma`、`@prisma/config`、`@prisma/engines`、`deepmerge-ts`、`effect`、`fast-check`、`c12`、`jiti`、`nypm`、`giget`、`dotenv`、`consola`、`citty`、`chokidar` 等整条链在 lockfile 里标成 `devOptional: true`。

实测：`npm ls prisma --omit=dev --all` 仍然把 `prisma@6.19.3` 挂在 `@prisma/client@6.19.3` 下面 —— 说明 `--omit=dev` 不会把这条链当 dev 依赖剔掉。而 `Dockerfile` 的 runtime 阶段正是 `npm ci --omit=dev`（`Dockerfile:55`）。

代价（本地已安装目录实测）：`prisma` 69 MB、`@prisma` 115 MB。若真的进镜像，runtime 层会多出上百 MB，且多一套可执行的 CLI 代码齐备地躺在容器里。

**这条必须在镜像里实测确认**（本次按约束未跑安装）：

```bash
# 在仓库副本里跑，不污染工作区
cp package.json package-lock.json /tmp/probe/ && cd /tmp/probe
npm ci --omit=dev --ignore-scripts
ls node_modules | grep -x prisma; du -sh node_modules
```

- 若 `prisma` 存在 → 建议 runtime 阶段改用 `npm ci --omit=dev --omit=optional`，或显式 `npm prune` 掉，再验证 `next start` 与 `npx tsx scripts/sweeper.ts` 仍能起（worker 只需要 `@prisma/client`）。
- 若 `prisma` 不存在 → 本条目降级为"已无问题"，但 0.2 的可达性结论不变（仍是不可达）。

### 0.2 【P1·安全】唯一的高危告警在 Prisma CLI 链上，`npm audit` 说的"3 个 high"其实是 1 个 advisory 的 3 条传播路径，且生产不可达

`GHSA-ggr8-5vv4-36mx`（`deepmerge-ts < 8.0.0`，CWE-674 栈耗尽）经 `prisma → @prisma/config → deepmerge-ts@7.1.5` 传导，`npm audit` 把它同时记在 `deepmerge-ts`、`@prisma/config`、`prisma` 三个节点上，所以显示 "3 high"。实际只有 **1 个漏洞**。

可达性：`deepmerge-ts` 只在 `prisma` CLI 读取 `prisma.config.ts` 时合并配置对象，输入是**开发者本地写死的配置**，不是用户输入，不在请求路径上。容器里 app 跑 `next start`、worker 跑 `tsx scripts/sweeper.ts`，**都不会启动 Prisma CLI**。判定：**不可达**，不需要为它在今天做大版本跳跃。

详见 §3。

### 0.3 【P1·许可证】LGPL-3.0 的 libvips 二进制会进入运行时产物（经 `sharp`），需要产品/法务裁决，不是工程问题

`sharp@0.35.5` 通过 `@img/sharp-libvips-*` 携带 libvips（LGPL-3.0-or-later），在生产镜像里以 `.so` 动态加载方式使用。项目本体是 MIT（`LICENSE`），SaaS 部署且不对外分发软件，通常可接受 LGPL 动态链接；但"是否附带许可证文本 + 可替换声明"属于产品/法务决策，已放入 §8 待裁决。

详见 §4。

---

## 1. 审计口径与复现

### 1.1 环境

| 项 | 值 |
| --- | --- |
| 本机 Node / npm | `v24.22.1` / `11.19.1` |
| CI 与 Docker 的 Node | `22`（`.github/workflows/ci.yml:50`、`Dockerfile:17,40`） |
| lockfile 版本 | `lockfileVersion: 3` |
| 依赖清单最后修改 | `package.json` 14:03、`package-lock.json` 13:43（均未提交） |
| 既有构建产物 | `.next/` 14:07（Turbopack 构建，来自其它线程的构建，非本次生成） |

本机 Node 24 / `@types/node@24` / 镜像 Node 22 三者不一致，见 §7 表格中的 `@types/node` 行。

### 1.2 复现命令（全部只读）

```bash
# 规模
node -e 'const l=require("./package-lock.json");console.log(Object.keys(l.packages).filter(Boolean).length)'
npm ls --depth=0

# 安全（两种口径）
npm audit
npm audit --omit=dev
npm audit --json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);console.log(j.metadata.vulnerabilities)})'

# 可达性
npm ls deepmerge-ts --omit=dev --all
npm ls prisma --omit=dev --all

# 过时
npm outdated

# 签名（辅助证据）
npm audit signatures

# 体积
du -sh node_modules node_modules/{next,@next,prisma,@prisma,sharp,@img,esbuild,typescript}
find .next/static/chunks -type f -exec du -k {} + | sort -rn | head
# 逐路由首屏：真正跑一次构建再读输出表最准
# npx next build   # 本次按约束未执行，避免与并行线程的构建互相覆盖
```

---

## 2. 依赖清点

### 2.1 规模

| 口径 | 数量 |
| --- | --- |
| 直接依赖 | **17**（`dependencies` 7 + `devDependencies` 10） |
| lockfile 条目 | **228**（唯一包名 **218**；9 个包名存在多版本共存，多出 10 个条目） |
| 生产可达条目（lock `dev:false`） | **134** |
| 仅开发期条目（lock `dev:true`） | **94** |
| optional 条目 | **113**（平台二进制为主） |
| peer 条目 | **25** |
| 平台二进制占位包 | **92**：`@esbuild/*` 26、`@img/*` 27、`@rolldown/binding-*` 16、`lightningcss-*` 11、`@tailwindcss/oxide-*` 12 |

> 说明：`113` 个 optional 里绝大多数是"同一份原生库的各平台预编译包"，实际只装当前平台那一个。它们让 lockfile 显得庞大（228 条），但并不都进产物。

直接依赖（含用途）：

| 包 | 版本 | 域 | 用途/引用位置 |
| --- | --- | --- | --- |
| `next` | 16.4.6 | prod | 框架 |
| `react` / `react-dom` | 19.3.1 | prod | UI |
| `@prisma/client` | 6.19.3 | prod | ORM 客户端 |
| `pg` | 8.23.1 | prod | 仅 LISTEN/NOTIFY：`src/lib/events/notify.ts`、`subscriber.ts` |
| `sharp` | 0.35.5 | prod | 头像/封面处理：`src/lib/media.ts`、`src/app/api/settings/avatar/route.ts`、`src/app/api/videos/[id]/cover/route.ts` |
| `tsx` | 4.23.15 | prod（从 dev 移入） | worker/脚本运行期：`Dockerfile:71` 的 `npx tsx scripts/sweeper.ts` |
| `prisma` | 6.19.3 | dev | CLI（migrate/generate） |
| `typescript` | 5.9.3 | dev | 类型检查 |
| `vitest` | 5.1.0 | dev | 测试 |
| `tailwindcss` / `@tailwindcss/postcss` | 4.3.5 / 4.3.5 | dev | 样式 |
| `postcss` | 8.5.32 | dev | 样式管线 |
| `@types/*` | node 24.19.2 / pg 8.23.1 / react 19.3.0 / react-dom 19.3.0 | dev | 类型 |

### 2.2 过时程度（`npm outdated` 实测）

| 包 | 当前 | 满足 semver 的最新（wanted） | 最新发布（latest） | 落后 | 备注 |
| --- | --- | --- | --- | --- | --- |
| `@prisma/client` | 6.19.3 | 6.19.3 | **7.10.1** | **1 个大版本** | 精确锁定，升级须与 `prisma` 成对 |
| `prisma` | 6.19.3 | 6.19.3 | **8.0.0-rc.33** | **2 个大版本（含 RC）** | ⚠️ npm 的 `latest` dist-tag 指向 RC，发布流程异常；稳定版为 7.10.1 |
| `typescript` | 5.9.3 | 5.9.3 | **7.0.2** | **2 个大版本** | TS 7 是原生重写版本，需单独评估 |
| `@types/node` | 24.19.2 | 24.19.2 | **26.6.6** | **2 个大版本** | 且当前 24 已高于镜像的 Node 22 |
| `postcss` | 8.5.32 | 8.5.33 | 8.5.33 | 补丁 | 可随任意维护窗口带上 |
| `next` / `react` / `react-dom` / `sharp` / `tsx` / `vitest` / `tailwindcss` / `@tailwindcss/postcss` / `pg` | — | — | 与当前同 | **0** | 已是最新 |

补充：

- 任务描述写的是 "Next.js 15 App Router"，仓库实际是 **`next@16.4.6`**（`package.json:25`，且已提交版本也是 16.4.6）。若预期是 15，说明描述滞后于代码，或已被其它线程升级过——这属于口径问题，请确认后再决定要不要回退。
- `@prisma/engines-version@7.1.1-3.c2990dca…` 被 `@prisma/engines@6.19.3` 依赖，版本号看起来"超前"，这是 Prisma 的正常做法（引擎版本独立于包版本），不是异常。

### 2.3 无人维护 / 弃用

`npm view <pkg> deprecated` 对 17 个直接依赖逐个查询：**没有任何一个被标记 deprecated**，直接依赖全部处于维护状态（最近发布日期集中在 2026-09 至 2026-11）。

间接依赖里唯一值得记一笔的是"预发布版被固化"：

- `@emnapi/core@2.0.0-beta.2`、`@emnapi/runtime@2.0.0-beta.2`、`@emnapi/wasi-threads@2.2.0` 来自 `@rolldown/binding-wasm32-wasi@1.2.19` 与 `@tailwindcss/oxide-wasm32-wasi@4.3.5` 的 wasm 分支。
- 这些是 **beta** 版本，但因为只在 wasm 兜底路径上、且当前平台不会执行到，风险等级低。若要收紧，可在 `overrides` 里统一到稳定版（本次不改）。

### 2.4 重复实现（同一功能装了两三个）

| 功能 | 装了哪些 | 是否值得处理 |
| --- | --- | --- |
| CSS 处理 | `postcss@8.5.23`（`next` 自带）+ `postcss@8.5.32`（根 devDependency） | 两个实例共存，但都是 8.5.x 补丁级差异；等 `next` 升到带 8.5.32 的版本后自然收敛。**保留** |
| JS 打包/转译 | `@next/swc@16.4.6`（构建）+ `esbuild@0.28.2`（`tsx` 运行时转译）+ `rolldown@1.2.19`（`vite@8.3.8`→`vitest@5.1.0` 测试） | 三个引擎服务于三个不同阶段，功能不重叠。**保留**，但要意识到 `esbuild` 因 `tsx` 进了生产依赖 |
| WASM 运行时 | `@emnapi/core` 1.11.3 与 2.0.0-beta.2、`@napi-rs/wasm-runtime` 1.2.2 与 1.2.6、`@tybys/wasm-util` 0.10.3 与 0.10.4、`tslib` 2.8.1 与 2.9.1 | 全部来自 wasm 兜底包的嵌套依赖，属于 lockfile 噪音。**保留**（可用 `overrides` 收敛，收益是 lockfile 小几十行） |
| CLI 参数/配置工具 | `citty` 0.1.6 与 0.2.2、`confbox` 0.2.4 与 0.3.2 | 同上，来自 Prisma CLI 链。**保留** |
| 数据库访问 | `pg`（LISTEN/NOTIFY 专用连接）+ Prisma（业务查询） | 这是有意的分层（`ADR-0007` 只上 PostgreSQL，SSE 需要独立连接做 `LISTEN`），**不是冗余**，不要合并 |
| glob / 目录遍历 | `fdir@6.5.0`、`tinyglobby@0.2.17`、`picomatch@4.0.7`、`chokidar@4.0.3`、`readdirp@4.1.2` | 全部间接（vite/vitest/prisma），**保留** |

### 2.5 依赖清单的"漂移"（需要知道，但本次不动）

- `package.json` 相对 HEAD 已改：新增 `rss:seed`、`rss:fetch`、`worker:transcode`、`media:purge`、`test`、`test:watch`、`audit:schema` 脚本，`setup` 从 `db push` 改为 `migrate deploy`，devDependencies 新增 `vitest`。
- `package-lock.json` 未提交改动 **+801 行 / −1 行**，与本机 `node_modules`（安装于 13:49）一致。
- 风险：`npm ci` 要求 lockfile 与 `package.json` 严格同步。当前 lockfile 根节点依赖与 `package.json` **完全一致**（已核对 7 个 prod + 10 个 dev），所以 `npm ci` 不会报 `EUSAGE`。但这两份文件必须**同一次提交**落地，否则其它线程/session 拉下来会互相踩。
- `package.json` 缺 `engines` 与 `packageManager` 字段：不同 npm 大版本生成 lockfile 的差异会持续制造这种 801 行级别的噪音。建议后续显式写死（本次不改）。

---

## 3. 安全：`npm audit` 逐条可达性判定

### 3.1 两种口径的原始结论

| 口径 | 命令 | 结果 |
| --- | --- | --- |
| 全量 | `npm audit` | 3 high / 0 critical（`metadata.vulnerabilities`：high 3, total 3） |
| 生产 | `npm audit --omit=dev` | **输出与全量完全相同**：同样 3 high |

`metadata.dependencies` = `{prod: 72, dev: 94, optional: 113, peer: 25, total: 228}`。

**为什么 `--omit=dev` 没有变化**：`prisma` 及其子链在 lockfile 里是 `devOptional: true`（原因见 §0.1 的 optional peer），npm 不把它当纯 dev 依赖过滤。这不代表它在生产代码路径上可达——只代表 npm 的分类口径。

### 3.2 逐条判定

| 节点 | 严重度 | 引入路径 | 是否进产物 | 是否可达 | 判定理由 |
| --- | --- | --- | --- | --- | --- |
| `deepmerge-ts@7.1.5` | high | `prisma → @prisma/config → deepmerge-ts` | 仅当 §0.1 的实测为"prisma 进镜像"时才进 | **不可达** | 只被 `@prisma/config` 调用于合并 `prisma.config.ts`；输入是开发者写死的配置，不是用户输入；容器内没有任何进程启动 Prisma CLI |
| `@prisma/config@6.19.3` | high（传播） | 同上 | 同上 | **不可达** | 无独立漏洞，仅因依赖 `deepmerge-ts` 被标记 |
| `prisma@6.19.3`（直接依赖） | high（传播） | devDependency | 见 §0.1 | **不可达** | CLI 只在构建期/开发期由 `npm run setup`、CI 的 `npx prisma generate|migrate deploy` 调用 |

漏洞本体（唯一 1 个）：`GHSA-ggr8-5vv4-36mx`，CWE-674（不受控递归 / 栈耗尽），影响 `< 8.0.0`，`npm audit` 给出的 CVSS 分值为 0.0（无向量），说明上游尚未给出完整评分——不要按 "high" 这个字面标签去做紧急升级。

**结论：三类分开写清楚——**

- **生产运行期可达的高危：0 条。**
- **构建期/CI 可达：0 条**（CI 里 Prisma CLI 只处理仓库内的 schema 文件，不合并外部输入）。
- **仅开发期、且需开发者本地配置构成环状对象才触发的：1 条**（即上表）。

### 3.3 最小修复（本次不执行，仅记录）

- 官方修复只有一条路：`prisma` 升到 **7.10.1**，且 `@prisma/client` 必须**成对**升到 7.x。这是 major 升级（`fixAvailable.isSemVerMajor: true`），会牵动 `prisma/schema.prisma`、迁移目录与生成的 client。
- 触发条件与复现（若要做 PoC 验证可达性，只在临时目录做）：

  ```bash
  mkdir -p /tmp/pp && cd /tmp/pp && npm init -y >/dev/null
  npm i prisma@6.19.3 deepmerge-ts@7.1.5
  node -e '
    const {deepmerge}=require("deepmerge-ts");
    const a={}; a.self=a;                       // 自引用对象图
    try{ deepmerge(a,{x:1}) }catch(e){ console.log("triggered:",e.constructor.name,e.message) }
  '
  ```

  只有在"把不可信对象图交给 deepmerge"时才会栈耗尽；`@prisma/config` 的实际调用点不满足这个前提。
- 若短期内不做 major 升级，可用的补偿措施（都不改依赖树）：CI 里保留 `npm audit --omit=dev` 但改为 **非阻塞告警**，并在本文件登记该 advisory 为"已知不可达"；每次 `npm ci` 后跑一次 `npm audit --json` 比对 advisory 是否新增。

---

## 4. 许可证

### 4.1 分布（228 个条目按 `license` 字段统计）

| 许可证 | 条目数 | 代表包 | 是否进入产物 |
| --- | --- | --- | --- |
| MIT | 165 | `react`、`next`、`tsx`、`esbuild` | 是（MIT 无义务） |
| Apache-2.0 | 26 | `sharp`、`baseline-browser-mapping`、`typescript` | 是（需保留 NOTICE 中的声明，如 `sharp` 的版权行） |
| MPL-2.0 | 12 | `lightningcss` 及其平台包 | **否**（`dev:true`，仅 Tailwind 构建期） |
| LGPL-3.0-or-later | 10 | `@img/sharp-libvips-*` | **是**（运行时 `.so`） |
| Apache-2.0 AND LGPL-3.0-or-later (+ MIT) | 4 | `@img/sharp-wasm32`、`@img/sharp-win32-*` | 仅对应平台命中时 |
| CC-BY-4.0 | 1 | `caniuse-lite` | 是（数据被编进 client bundle） |
| BSD-3-Clause / BSD-2-Clause / ISC / 0BSD | 10 | `source-map-js`、`dotenv`、`@swc/helpers` | 是（无义务或仅保留声明） |

**没有 GPL / AGPL，没有 "非商用/仅个人使用" 类限制许可，没有 `UNLICENSED` 或 `SEE LICENSE IN` 这类需人工翻文本的条目。**

### 4.2 需要动作的两项

**（1）LGPL-3.0 libvips（经 `sharp`）—— 已进入运行时产物**

- 载体：`@img/sharp-linux-x64@0.35.5` + `@img/sharp-libvips-linux-x64@1.3.4`（`Dockerfile` 的 `npm ci --omit=dev` 会按平台装对应的那一个）。
- 使用方式：`sharp` 通过原生 binding 动态加载 libvips，属于**动态链接**，不是静态嵌进 JS bundle。
- LGPL-3 的义务（对一个不分发二进制的 SaaS）：主要落在"若分发，需允许用户替换该库 + 提供许可证文本与源码获取方式"。风险等级：**低**，但不是零。
- 可选动作（不改代码）：镜像里带一份 `THIRD-PARTY-LICENSES` 与 libvips 许可证文本；或在 `docs/legal/` 里登记该依赖。→ 见 §8 待裁决。

**（2）CC-BY-4.0 caniuse-lite —— 归属声明**

- `caniuse-lite` 是浏览器特性数据，被 `next` 打进 client bundle 的一小部分。
- CC-BY 要求署名。实际做法：在站点"关于/开源许可"页或仓库 `NOTICE` 里列出即可。风险等级：**极低**。

**（3）MPL-2.0 lightningcss —— 不构成问题**

- 仅 `dev:true`（Tailwind v4 的构建期 CSS 引擎），不进入运行时镜像，也不进入 client 产物。MPL 是文件级 copyleft，不传染产物。

---

## 5. 供应链风险

### 5.1 install 脚本（`hasInstallScript` 共 5 个）

| 包 | 版本 | 作用域 | 脚本实际行为 | 风险评估 |
| --- | --- | --- | --- | --- |
| `@prisma/client` | 6.19.3 | **prod 直接依赖** | `postinstall` → `node scripts/postinstall.js`：向上找项目根，尽力生成/复制 client；无网络也能装（失败仅告警） | 低。代码在包内，不联网下载 |
| `@prisma/engines` | 6.19.3 | devOptional | `postinstall` → `node scripts/postinstall.js`：**从 `https://binaries.prisma.sh` 下载查询引擎二进制**（可用 `PRISMA_ENGINES_MIRROR` 覆盖） | **中**。这是树里唯一的"非 npm 源二进制下载"；好在有 checksum 校验，且只发生在构建期/开发期 |
| `prisma` | 6.19.3 | dev | 同上（触发 engines 安装） | 同上 |
| `esbuild` | 0.28.2 | **prod（经 `tsx`）** | `postinstall` → `node install.js`：优先使用 `@esbuild/<platform>` 可选依赖里的二进制；**缺失时会直接从 `https://registry.npmjs.org/@esbuild/...tgz` 下载** | **中**。生产依赖里带一个"安装期可发起网络下载"的包；装上后不影响运行期 |
| `fsevents` | 2.3.3 | optional（仅 macOS 开发） | 原生模块安装 | 低 |

补充：

- 根 `package.json` **没有** `preinstall` / `postinstall` / `prepare` 钩子，仓库自身不执行脚本。
- CI 用 `npm ci`（`ci.yml:54`），会执行上述 5 个脚本 → 构建机必须能访问 `binaries.prisma.sh`；这是一条隐性外部依赖（断网/镜像受限的 CI 会挂）。
- 若要收紧（后续可做，本次不做）：CI/镜像里对脚本白名单化（npm 11 的 `--ignore-scripts` + 显式 `npm rebuild <pkg>`），或对 `esbuild` 施加 `--omit=optional` 的反向约束时注意它会退化成联网下载。

### 5.2 源与完整性

| 检查 | 结果 |
| --- | --- |
| 非官方 registry | **无**。仓库没有 `.npmrc`，`npm config get registry` = `https://registry.npmjs.org/` |
| lockfile 中 `resolved` 指向非 npmjs 的条目 | **0** |
| `integrity` 缺失 | **0**（所有带 `resolved` 的 registry 条目都有 `integrity`） |
| `overrides` / `resolutions` | 均为空 |
| `npm audit signatures` | 返回 `{"invalid":[],"missing":[]}`，**但命令未给出校验包数**，只能作为辅助证据，不能据此声称全量 provenance 已覆盖 |

### 5.3 git 地址 / tarball 固定

**没有**。全量扫描 lockfile：所有 `version` 都是语义化版本，没有 `git+`、`github:`、`file:`、`link:` 或指向 `.tgz` 的 URL 依赖。（初次扫描时把 `resolved` 里的 `...-1.0.0.tgz` 误判为 tarball 依赖，已修正：那是 registry 的标准 tarball 路径。）

### 5.4 CI 与镜像

| 项 | 现状 | 风险 |
| --- | --- | --- |
| `actions/checkout@v4`、`actions/setup-node@v4` | 用 **浮动 tag**，未 pin 到 commit SHA | 中：tag 被移动/仓库被入侵时可执行任意代码。建议 pin SHA（后续单独改 CI） |
| `node:22-bookworm-slim` | 用 tag，未 pin digest | 中：基础镜像内容可变。与 §8 的"补丁节奏未裁决"是同一件事 |
| `apt-get install ffmpeg openssl ca-certificates` | Debian 官方源，未锁版本 | 中低：镜像重建会静默漂移 ffmpeg 小版本 |
| `.dockerignore` / `.gitignore` | `.env` 未被 git 跟踪（`git ls-files .env` 无输出） | 良好 |

### 5.5 ffmpeg 相关

- 仓库里**没有任何 npm 的 ffmpeg 封装**（没有 `fluent-ffmpeg`、`@ffmpeg-installer/*`、`ffmpeg-static`）。`src/lib/media.ts` 直接 `spawn("ffmpeg", args)` / `spawn("ffprobe", args)`，参数以**数组**传入、未使用 `shell: true`（`src/lib/media.ts:16`），不存在 shell 拼接注入面。
- 因此 ffmpeg 的供应链风险**不在 npm 侧**，而在：基础镜像 + Debian apt 源 + 镜像内 ffmpeg 版本漂移。
- 可观测性缺口：`hasFfmpeg()` 只探测 `ffmpeg -version`，没有记录版本号到日志/健康检查 → 出问题时无法确认"是哪一版 ffmpeg 编的码"。建议在 `/healthz` 或启动日志里带上 `ffmpeg -version` 首行（本次不改）。

---

## 6. 体积

### 6.1 口径说明

`.next/` 是 14:07 由并行线程完成的构建产物（Turbopack）。本次**没有重新构建**（避免与其它线程互相覆盖产物），因此下面的数字是"该次构建的快照"，不是"当前代码下一秒的构建结果"。要复现，跑一次 `npx next build` 后按 §1.2 的命令统计。

### 6.2 客户端产物

`.next/static/chunks`：**31 个文件，825 KB 原始 / 261 KB gzip**；另有 `3scbc_yxc9zix.css` 48 KB / 10 KB gzip。

最大的三块（占 client JS 的 ~60%）：

| 排名 | 文件 | 原始 | gzip | 内容（已核实） |
| --- | --- | --- | --- | --- |
| 1 | `34rjkinfk6d4p.js` | 229 KB | **71 KB** | React DOM 客户端运行时（含 `hydrateRoot`） |
| 2 | `0gy1dczh8t-w0.js` | 160 KB | **44 KB** | Next.js 客户端运行时（router/`addBasePath` 等） |
| 3 | `0cz1d0mv5g_q7.js` | 110 KB | **39 KB** | polyfill/兼容层（含 core-js） |
| — | 三块合计 | 499 KB | **154 KB** | 每个页面都会加载的基线 |

逐路由的**路由级** chunk（从 `page_client-reference-manifest.js` 统计，不含上面的共享基线）：最大 `watch/[id]` 22 KB gzip，中位数 16 KB gzip，最小 5 KB gzip。

**与既定性能预算的冲突（需要复核口径，不是本次改代码）**：`docs/decisions.md:44` 写的是「首屏 JS ≤120 KB gzip」。按"共享基线 154 KB + 路由级 16–22 KB"计算，实际首屏约 **170–176 KB gzip**，超出预算 40% 以上；若该项预算原本只统计路由级 chunk，则实测 16–22 KB 是达标的。**这是口径分歧，不是回归**，建议在 §8 里明确"首屏 JS"到底按哪个统计方式验收。

注：`entryJSFiles` 里引用的 `static/chunks/20fs632r7y7b7.js` 在磁盘上已不存在（manifest 与产物不一致），说明 14:07 的构建目录被后续操作改动过。做正式体积验收前必须重新完整构建一次。

### 6.3 服务端与镜像

| 目录 | 大小 | 说明 |
| --- | --- | --- |
| `.next/server` 合计 | 18 MB | `chunks/` 11 MB、`app/` 5.9 MB、`edge/` 1.2 MB |
| 其中 `*.js.map` | **10.7 MB（412 个文件）** | 占了 `.next/server` 的六成；`.map` 不需要进生产镜像 |
| `.next/cache` / `.next/dev` | 161 MB / 692 MB | 本机开发缓存，**不应**出现在镜像里（`.dockerignore` 已排除 `.next`，构建产物由 builder 阶段重新产出） |

`node_modules` 合计 **663 MB**（本地全量安装，含 dev）。占位最大的包：

| 包 | 大小 | 是否必须进 runtime |
| --- | --- | --- |
| `next` | 206 MB | 是（`next start`） |
| `@prisma` | 115 MB | 仅需要 `@prisma/client` + `.prisma`；`@prisma/engines` 只服务 CLI |
| `@next` | 86 MB | 构建期 SWC 平台包为主，runtime 不需要（可用 `--omit=optional` 或直接不装） |
| `prisma` | 69 MB | **不需要**（见 §0.1） |
| `typescript` | 23 MB | 不需要（dev） |
| `@img` | 18 MB | 需要（sharp 的 libvips） |
| `esbuild` | 10 MB | 仅因 `tsx` 而需要 |
| `@tailwindcss` | 9.7 MB | 不需要（dev） |
| `vitest` | 3.0 MB | 不需要（dev） |

### 6.4 "可安全移除"的结论（本次不执行任何卸载）

**没有一个直接依赖是可以零改动直接删掉的** —— 7 个 prod 依赖全部在代码里被真实引用（§2.1 有引用位置）。真正可回收的体积都来自"不该进 runtime 的东西"：

| 目标 | 可回收 | 安全性 | 需要的改动 |
| --- | --- | --- | --- |
| Prisma CLI 链（`prisma`/`@prisma/config`/`@prisma/engines`/`effect`/`fast-check`/`c12`/`jiti`/`nypm`/`giget`） | **~115–180 MB** | 高（前提：验证后 `next start` 与 sweeper 都不用 CLI） | 仅改 `Dockerfile` 的安装参数，不动 `package.json` |
| `@next/swc-*` 平台包 | ~60–80 MB | 高 | 同上（`--omit=optional` 需先验证 Next 能否正常 `start`） |
| `*.js.map`（服务端） | 10.7 MB（镜像内） | 高 | 构建后删除或 build 时关掉 source map |
| `tsx` 生产化改造（预编译 worker 为 JS，改 `node scripts/sweeper.js`） | ~10 MB + 去掉一个 install 脚本 | 中（要改脚本与 Dockerfile，属于代码改动） | 单独任务 |
| `postcss` 重复实例 | 忽略不计 | — | 等 Next 升级自然收敛 |

---

## 7. 建议表

| 包 | 当前版本 | 建议动作 | 风险等级 | 验证方式 |
| --- | --- | --- | --- | --- |
| `next` | 16.4.6 | **保留**（已最新） | 低 | `npm view next version`；`npx next build` 通过 |
| `react` / `react-dom` | 19.3.1 | **保留** | 低 | `npx tsc --noEmit` + `npm run build` |
| `@prisma/client` + `prisma` | 6.19.3 / 6.19.3 | **保留当前版本；升级到 7.10.1 需成对做，单独 PR**（同时解掉 §3 的唯一 advisory） | 中（major 升级） | 升级前：`npx prisma migrate diff --from-migrations --to-schema-datamodel` 比对；升级后：`prisma generate` + `prisma migrate deploy` + 全量 `npm test` + 手动跑一次上传/播放/通知 SSE |
| `tsx` | 4.23.15 | **保留在 dependencies**（worker 运行期真的要用）；中期建议改为预编译 JS 以移除 esbuild | 低 | `docker compose exec worker npx tsx scripts/sweeper.ts --once` 能起、能退出 |
| `sharp` | 0.35.5 | **保留**；配套补 LGPL 声明 | 低 | 上传一张真实 JPEG，确认 `thumb.webp`/`poster.webp` 生成；`node -e "require('sharp')"` 验证 libvips 可加载 |
| `pg` | 8.23.1 | **保留**（SSE LISTEN 必需，不要为了"统一到 Prisma"删掉） | 低 | 触发一次转码完成，确认 SSE 收到事件 |
| `@types/node` | 24.19.2 | **建议降到 `^22`**（与镜像 Node 22 对齐）；不要跳到 26 | 低（但当前 24 会让类型系统放行 Node 23/24 才有的 API） | 改后 `npx tsc --noEmit` 全绿；重点看 `fs`/`net`/`perf_hooks` 相关报错 |
| `typescript` | 5.9.3 | **保留**；TS 7 单独评估（原生重写，插件/ESLint 生态需同步） | 中（若升级） | 在分支里 `npx tsc --noEmit -p tsconfig.json` 与 `npx next build` 双跑 |
| `vitest` | 5.1.0 | **保留（dev）** | 低 | `npm test` |
| `tailwindcss` / `@tailwindcss/postcss` / `postcss` | 4.3.5 / 4.3.5 / 8.5.32 | 保留；`postcss` 可顺手到 8.5.33 | 低 | `npx next build` 后确认 `globals.css` 输出的类没有被裁剪 |
| `esbuild`（间接，经 tsx） | 0.28.2 | **保留**；注意它会 `postinstall` 联网 | 中 | CI/镜像重建时断网跑 `npm ci --omit=dev`，确认不因下载失败而中断 |
| `@prisma/engines`（间接） | 6.19.3 | **保留**；建议镜像构建时设 `PRISMA_ENGINES_MIRROR` 指向内网镜像（如有） | 中 | 同上 |
| `lightningcss` / `@tailwindcss/oxide` 等构建期原生包 | 1.33.0 / 4.3.5 | **保留**（dev-only） | 低 | 只需确认 runtime 镜像里不存在 |
| `caniuse-lite`（间接） | 1.0.30001823 | 保留；补 CC-BY 署名 | 极低 | 检查"开源许可"页是否列出 |
| `baseline-browser-mapping`（间接） | 2.11.35 | 保留 | 低 | — |
| 全部 `@types/*` | 见 §2.1 | 保留（dev） | 低 | 无需动作 |
| `fsevents`（optional） | 2.3.3 | 保留（仅 macOS 开发） | 低 | Linux 容器里 `npm ci` 不应装到它 |

---

## 8. 待裁决

以下问题需要产品/负责人决定，工程侧不擅自处理：

1. **LGPL-3.0 libvips 的处理方式**：是否接受"MIT 项目 + SaaS 不分发 + 运行时动态链接 libvips"的现状？是否需要随镜像附带 libvips 许可证文本与"可替换"说明，或在站点"开源许可"页公示？这是 §4.2(1) 的前置条件。
2. **是否为了消除 1 条不可达 advisory 而做 Prisma 6 → 7 的 major 跳跃**。工程建议：暂不跳，登记为"已知不可达"；等 Prisma 7 在 schema/migrations 上有明确收益时再统一升。需要产品方确认"接受一个不可达的 high 告警长期存在"。
3. **生产镜像是否容忍 Prisma CLI 与 `@next/swc` 平台包留在里面**。若不接受，需要允许改 `Dockerfile`（`--omit=optional` / prune / 预编译 worker），这属于部署变更，需要排期。
4. **"首屏 JS ≤120 KB gzip" 的统计口径**（`docs/decisions.md:44`）：按"共享基线 + 路由 chunk"算是 ~170 KB（超预算），按"仅路由 chunk"算是 16–22 KB（达标）。需要明确验收口径，否则后续性能评审会各说各话。
5. **Node 版本与类型版本的对齐**：镜像固定 Node 22，`@types/node` 在 `^24`。是否统一降到 22（工程建议：统一），以及是否在 `package.json` 写 `engines` + `packageManager` 以消除 lockfile 漂移。
6. **`npm audit` 在 CI 里是否阻塞**：当前 CI 没有 audit 步骤。若要加，建议 `--omit=dev --audit-level=high` 但把 §3 那条登记为已知例外（否则 CI 会长期红）。
7. **依赖补丁节奏**（`docs/decisions.md:128` 记为"未裁决"，与本次结论一致）：Node/Prisma/基础镜像的安全补丁按什么周期跟进、由谁负责，仍未定。
8. **是否接受 npm `latest` dist-tag 指向预发布版的上游**：`prisma` 的 `latest` 当前是 `8.0.0-rc.33`，任何 `npm i prisma@latest` 或自动升级机器人都会把人带到 RC 上。是否在 CI/机器人层面禁用 `@latest` 对该包的自动升级。

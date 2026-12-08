# Cindow

个人练习用的视频社区站骨架。方案见 [PLAN.md](PLAN.md)，架构与多执行者协作见 [docs/architecture-handbook.md](docs/architecture-handbook.md)。

## 已确定的形态

| 项 | 结论 |
| --- | --- |
| 站名 | `Cindow`（域名已购买，但与站名不同名） |
| 部署 | 境外 Linux VPS + Docker Compose + Caddy 自动 HTTPS，不备案、不上架（只给方案，尚未执行） |
| 访问范围 | 自己 + 舍友（约 2–3 人），全站需登录 |
| 登录 | 账号密码 + TOTP 二次认证，关闭公开注册（已实现，账号由管理员创建） |

## 快速开始

```bash
npm install
docker compose up -d db           # 本地 PostgreSQL（唯一 schema，不再用 SQLite）
npx prisma migrate deploy         # 应用 prisma/migrations 里的 baseline
bash scripts/make-sample-media.sh  # 用 ffmpeg 合成 6 条示例视频（没有 ffmpeg 会跳过）
npx tsx prisma/seed.ts             # 演示数据
npm run worker:transcode           # 另开一个终端：消费转码队列
npm run dev                        # http://localhost:3000
```

上传后的稿件会先进入 `processing`，由 `worker:transcode` 生成 720p/480p 与封面后发布；不启动 worker 时稿件会一直停在转码中。

或一条命令：`npm run setup`（不含 worker）→ `npm run worker:transcode` + `npm run dev`。

演示账号：`demo@cindow.local` / `cindow1234`

## 技术栈

Next.js（App Router）+ TypeScript + Tailwind CSS + Prisma + PostgreSQL + ffmpeg（转码）。

## 目录

```
src/app/          页面与 API（首页 / 分区 / 搜索 / 播放 / 个人主页 / 创作中心 / 登录）
src/components/   共用组件（播放器、弹幕层、信息流、评论…）
src/lib/          数据访问、认证、媒体处理、格式化
prisma/           schema 与种子数据
db/               生产库（PostgreSQL）字段级草案
scripts/          示例媒体生成、迁移检查
storage/          运行时媒体目录（已 gitignore）
```

## 已知限制

- 创作中心主表单已改为 8MB 分片上传（`/api/upload/chunk` + `/api/upload/complete`，支持断点续传），整文件 multipart 上传入口已下线。
- 转码由独立 worker 异步执行，需要常驻 `npm run worker:transcode`；不启动时稿件停在 `processing`。
- 媒体文件存在本地磁盘，多机部署前必须换对象存储。
- 登录已是两步（密码 + TOTP），公开注册已关闭（`/api/auth/register` 固定返回 404），账号由管理员执行 `scripts/admin-recover-user.ts` 创建或恢复。

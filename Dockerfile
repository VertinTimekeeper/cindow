# syntax=docker/dockerfile:1
#
# Cindow 生产镜像。app 与 worker 用同一个镜像，靠启动命令区分（见 deploy/docker-compose.prod.yml）：
#   app    -> 用本文件最后的 CMD：next start
#   worker -> 由 compose 覆盖 command：npx tsx scripts/transcode-worker.ts
# 所以最终层必须同时具备：Next 运行期依赖、Prisma 生成的 client、tsx、scripts/ 与 src/。
#
# 阶段：
#   base    公共基础（Node 22 + 工作目录）
#   deps    装全部依赖（含 dev），供构建期用
#   builder prisma generate + next build，产出 .next 与生成的 client
#   runtime 只装生产依赖，烧入 .next、public、生成的 Prisma client、tsx 与 worker 脚本
#
# 注意：prisma/schema.prisma 的 provider 是 postgresql（连接串由 DATABASE_URL 提供）。
# 本文件不碰 schema，只在容器内按现有 schema 执行 prisma generate。

FROM node:22-bookworm-slim AS base
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app

# ---------------------------------------------------------------- 构建期依赖
FROM base AS deps
# Prisma 的查询引擎依赖 openssl
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci

# ---------------------------------------------------------------- 构建
FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# 仓库里没有 public/ 目录，先建空目录，后面 COPY --from=builder 才不会失败
RUN mkdir -p public
RUN npx prisma generate
RUN npm run build

# ---------------------------------------------------------------- 运行
FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
WORKDIR /app

# ffmpeg 给 worker 转码用；openssl 给 Prisma 引擎用；coreutils 自带 nice
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates ffmpeg \
 && rm -rf /var/lib/apt/lists/*

# 只装生产依赖：tsx 已从 devDependencies 移到 dependencies，因为 worker 运行期要用它
COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci --omit=dev && npm cache clean --force

# 用构建期生成的 client 覆盖 npm 装出来的那份（引擎与 schema 对应一次生成结果）
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder /app/node_modules/@prisma/client ./node_modules/@prisma/client

COPY --from=builder /app/.next ./.next
COPY --from=builder /app/public ./public
COPY --from=builder /app/next.config.ts ./next.config.ts
# tsx 运行 TS 脚本时读 tsconfig（moduleResolution / jsx 等），worker 需要
COPY --from=builder /app/tsconfig.json ./tsconfig.json
COPY --from=builder /app/src ./src
COPY --from=builder /app/scripts ./scripts

# 以非 root 运行；Next 的图片优化会写 .next/cache，因此整个 /app 归 node 所有
RUN chown -R node:node /app
USER node

EXPOSE 3000
CMD ["npx", "next", "start", "-p", "3000", "-H", "0.0.0.0"]

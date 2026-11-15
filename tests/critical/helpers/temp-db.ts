import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "pg";
import type { PrismaClient } from "@prisma/client";

/**
 * 契约测试用的临时 PostgreSQL 库。
 *
 * 每个测试文件在顶层 await 调一次：建库 → prisma migrate deploy → 把 DATABASE_URL 指过去，
 * 结束后（afterAll）断开连接并 DROP DATABASE。这样测试跑在「和生产同一套迁移」出来的
 * 真实表结构上，而不是手写 DDL 子集；同时不会碰开发库 cindow。
 *
 * 拿不到数据库时不抛错，返回 { ok: false }，调用方用 describe.skipIf 跳过并说明原因。
 */

const REPO_ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const BASE_URL = process.env.DATABASE_URL ?? "postgresql://cindow:cindow@127.0.0.1:5432/cindow";

export type TempDb = {
  prisma: PrismaClient;
  url: string;
  drop: () => Promise<void>;
};

export type StartResult = { ok: true; db: TempDb } | { ok: false; reason: string };

function databaseUrl(base: string, database: string): string {
  const url = new URL(base);
  url.pathname = `/${database}`;
  url.search = "";
  return url.toString();
}

export async function startTempDatabase(prefix: string): Promise<StartResult> {
  // 仓库里有并行线程在改代码/加迁移，migrate deploy 偶尔会撞上「迁移目录刚建好、SQL 还没写完」
  // 的瞬间（P3015）。这种情况重试一次即可；测试本身的失败不会被重试掩盖。
  let lastReason = "";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 500));
    const result = await tryStartTempDatabase(prefix);
    if (result.ok) return result;
    lastReason = result.reason;
    // 连不上数据库时重试没有意义
    if (result.reason.startsWith("无法连接本地 PostgreSQL")) return result;
  }
  return { ok: false, reason: lastReason };
}

async function tryStartTempDatabase(prefix: string): Promise<StartResult> {
  const name = `${prefix}_${process.pid}_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;

  const admin = new Client({ connectionString: BASE_URL });
  try {
    await admin.connect();
  } catch (error) {
    await admin.end().catch(() => {});
    return {
      ok: false,
      reason: `无法连接本地 PostgreSQL（${BASE_URL}）：${(error as Error).message}`,
    };
  }

  try {
    await admin.query(`CREATE DATABASE "${name}"`);
  } catch (error) {
    await admin.end().catch(() => {});
    return { ok: false, reason: `创建临时库失败：${(error as Error).message}` };
  } finally {
    await admin.end().catch(() => {});
  }

  const url = databaseUrl(BASE_URL, name);

  const migrated = spawnSync(
    path.join(REPO_ROOT, "node_modules", ".bin", "prisma"),
    ["migrate", "deploy", "--schema", path.join(REPO_ROOT, "prisma", "schema.prisma")],
    {
      cwd: REPO_ROOT,
      env: { ...process.env, DATABASE_URL: url },
      encoding: "utf8",
      timeout: 180_000,
    },
  );

  if (migrated.status !== 0) {
    await dropDatabase(name);
    return {
      ok: false,
      reason: `prisma migrate deploy 失败：${(migrated.stderr || migrated.stdout || "").slice(-800)}`,
    };
  }

  // 迁移成功但没落到临时库（例如被 .env 里的 DATABASE_URL 覆盖）时直接暴露问题，避免后续误测开发库
  const probe = new Client({ connectionString: url });
  await probe.connect();
  const tables = await probe.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM information_schema.tables
     WHERE table_schema = 'public' AND table_name IN ('User', 'Video', 'Coin', 'Notification')`,
  );
  await probe.end();
  if (Number(tables.rows[0]?.count ?? 0) !== 4) {
    await dropDatabase(name);
    return { ok: false, reason: "迁移没有在临时库中创建预期表结构" };
  }

  process.env.DATABASE_URL = url;
  // 同一 worker 进程可能复用过上一个文件的 Prisma 单例，先摘掉再导入，确保连的是新库
  delete (globalThis as unknown as { prisma?: PrismaClient }).prisma;
  const { prisma } = await import("@/lib/prisma");

  return {
    ok: true,
    db: {
      prisma,
      url,
      drop: async () => {
        await prisma.$disconnect().catch(() => {});
        delete (globalThis as unknown as { prisma?: PrismaClient }).prisma;
        await dropDatabase(name);
      },
    },
  };
}

async function dropDatabase(name: string): Promise<void> {
  const admin = new Client({ connectionString: BASE_URL });
  try {
    await admin.connect();
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  } catch {
    // 清理失败不影响测试结论；临时库名带 pid 与随机串，不会污染开发库
  } finally {
    await admin.end().catch(() => {});
  }
}

let seq = 0;

/** 建一个可用账号；email/username 自动加随机后缀，避免撞唯一索引 */
export async function seedUser(
  prisma: PrismaClient,
  overrides: {
    username?: string;
    role?: string;
    coinBalance?: number;
    historyEnabled?: boolean;
    isDeleted?: boolean;
  } = {},
) {
  seq += 1;
  const suffix = `${Date.now().toString(36)}${randomBytes(3).toString("hex")}${seq}`;
  const username = overrides.username ?? `u_${suffix}`;
  return prisma.user.create({
    data: {
      email: `${username}@test.local`,
      username,
      displayName: overrides.username ?? `用户${suffix}`,
      passwordHash: "x",
      role: overrides.role ?? "USER",
      coinBalance: overrides.coinBalance ?? 0,
      historyEnabled: overrides.historyEnabled ?? true,
      isDeleted: overrides.isDeleted ?? false,
    },
  });
}

/** 建一条已发布、公开、未隐藏的视频（默认时长 60 秒） */
export async function seedVideo(
  prisma: PrismaClient,
  authorId: string,
  overrides: {
    title?: string;
    durationSec?: number;
    status?: string;
    visibility?: string;
    isHidden?: boolean;
    isDeleted?: boolean;
    likeCount?: number;
    coinCount?: number;
    commentCount?: number;
  } = {},
) {
  return prisma.video.create({
    data: {
      authorId,
      title: overrides.title ?? "测试视频",
      durationSec: overrides.durationSec ?? 60,
      status: overrides.status ?? "published",
      visibility: overrides.visibility ?? "public",
      isHidden: overrides.isHidden ?? false,
      isDeleted: overrides.isDeleted ?? false,
      publishedAt: new Date(),
      likeCount: overrides.likeCount ?? 0,
      coinCount: overrides.coinCount ?? 0,
      commentCount: overrides.commentCount ?? 0,
    },
  });
}

import { mkdir, rm, stat, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  purgeDeleted,
  purgeExpiredCommentTombstones,
  purgeExpiredVideos,
  type PurgeLogger,
} from "@/lib/purge";

/**
 * 软删数据物理清理。
 *
 * 覆盖：
 * - 未满 30 天不删、满 30 天才删；
 * - 评论占位有子回复保留、无子回复才删；
 * - 重复执行幂等，不重复计数；
 * - dry-run 不产生任何数据库或文件变更；
 * - 回收目录不可用时降级为直接删除并给出原因。
 *
 * 数据库用本机 PostgreSQL 临时库（测试结束即 DROP），媒体目录用 /tmp 下的临时目录，
 * 不碰 storage/media。
 */

const BASE_URL =
  process.env.DATABASE_URL ?? "postgresql://cindow:cindow@127.0.0.1:5432/cindow";
const DB_NAME = `cindow_purge_test_${process.pid}_${Date.now()}`;
const MEDIA_ROOT = `/tmp/cindow-purge-test-${process.pid}-${Date.now()}`;

const NOW = new Date("2026-11-15T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

function daysAgo(days: number): Date {
  return new Date(NOW.getTime() - days * DAY_MS);
}

function urlWithDatabase(base: string, database: string): string {
  const url = new URL(base);
  url.pathname = `/${database}`;
  url.search = "";
  return url.toString();
}

const DDL = `
  CREATE TABLE "Video" (
    "id" TEXT PRIMARY KEY,
    "title" TEXT NOT NULL DEFAULT '',
    "coverUrl" TEXT,
    "is_deleted" BOOLEAN NOT NULL DEFAULT FALSE,
    "deleted_at" TIMESTAMPTZ(3),
    "media_version" INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX "Video_is_deleted_deleted_at_idx" ON "Video" ("is_deleted", "deleted_at");

  CREATE TABLE "VideoSource" (
    "id" TEXT PRIMARY KEY,
    "videoId" TEXT NOT NULL REFERENCES "Video"("id") ON DELETE CASCADE,
    "url" TEXT NOT NULL
  );
  CREATE INDEX "VideoSource_videoId_idx" ON "VideoSource" ("videoId");

  CREATE TABLE "Comment" (
    "id" TEXT PRIMARY KEY,
    "videoId" TEXT NOT NULL REFERENCES "Video"("id") ON DELETE CASCADE,
    "parentId" TEXT REFERENCES "Comment"("id") ON DELETE CASCADE,
    "content" TEXT NOT NULL,
    "deletedAt" TIMESTAMPTZ(3),
    "deleted_by" TEXT,
    "deleted_by_role" TEXT
  );
  CREATE INDEX "Comment_parentId_idx" ON "Comment" ("parentId");
  CREATE INDEX "Comment_deletedAt_idx" ON "Comment" ("deletedAt");
`;

const silent: PurgeLogger = { info: () => {}, warn: () => {} };

let admin: Client;
let client: Client;
let prisma: PrismaClient;

/**
 * 无本地 PostgreSQL 时跳过，而不是让整个测试文件在收集阶段就失败。
 * 与 tests/critical/helpers/temp-db.ts 的约定保持一致。
 */
let dbAvailable = false;
try {
  const probe = new Client({ connectionString: urlWithDatabase(BASE_URL, "postgres") });
  await probe.connect();
  await probe.end();
  dbAvailable = true;
} catch {
  console.warn(`[purge] 跳过数据库用例：无法连接本地 PostgreSQL（${BASE_URL}）`);
}

beforeAll(async () => {
  if (!dbAvailable) return;
  admin = new Client({ connectionString: urlWithDatabase(BASE_URL, "postgres") });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${DB_NAME}"`);

  const testUrl = urlWithDatabase(BASE_URL, DB_NAME);
  client = new Client({ connectionString: testUrl });
  await client.connect();
  await client.query(DDL);

  prisma = new PrismaClient({ datasourceUrl: testUrl, log: [] });
}, 60_000);

afterAll(async () => {
  if (!dbAvailable) return;
  await prisma?.$disconnect().catch(() => {});
  await client?.end().catch(() => {});
  if (admin) {
    await admin.query(`DROP DATABASE IF EXISTS "${DB_NAME}" WITH (FORCE)`).catch(() => {});
    await admin.end().catch(() => {});
  }
  await rm(MEDIA_ROOT, { recursive: true, force: true });
});

beforeEach(async () => {
  if (!dbAvailable) return;
  await client.query('TRUNCATE TABLE "Comment", "VideoSource", "Video" CASCADE');
  await rm(MEDIA_ROOT, { recursive: true, force: true });
  await mkdir(MEDIA_ROOT, { recursive: true });
});

async function insertVideo(opts: {
  id: string;
  deletedAt: Date | null;
  coverUrl?: string | null;
  title?: string;
}): Promise<void> {
  await client.query(
    `INSERT INTO "Video" ("id", "title", "is_deleted", "deleted_at", "coverUrl")
     VALUES ($1, $2, $3, $4, $5)`,
    [opts.id, opts.title ?? opts.id, opts.deletedAt !== null, opts.deletedAt, opts.coverUrl ?? null],
  );
}

async function insertSource(videoId: string, url: string): Promise<void> {
  await client.query(
    `INSERT INTO "VideoSource" ("id", "videoId", "url") VALUES ($1, $2, $3)`,
    [`src-${videoId}-${Math.random().toString(36).slice(2)}`, videoId, url],
  );
}

async function insertComment(opts: {
  id: string;
  videoId: string;
  parentId?: string | null;
  deletedAt?: Date | null;
  content?: string;
}): Promise<void> {
  await client.query(
    `INSERT INTO "Comment" ("id", "videoId", "parentId", "content", "deletedAt")
     VALUES ($1, $2, $3, $4, $5)`,
    [opts.id, opts.videoId, opts.parentId ?? null, opts.content ?? opts.id, opts.deletedAt ?? null],
  );
}

async function seedDir(key: string, files: Record<string, string>): Promise<void> {
  const dir = path.join(MEDIA_ROOT, key);
  await mkdir(dir, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    await writeFile(path.join(dir, name), content);
  }
}

async function exists(target: string): Promise<boolean> {
  try {
    await stat(target);
    return true;
  } catch {
    return false;
  }
}

async function countRows(table: "Video" | "Comment"): Promise<number> {
  const result = await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM "${table}"`);
  return result.rows[0].n;
}

describe.skipIf(!dbAvailable)("软删视频物理清理", () => {
  it("未满 30 天：不删行，也不动媒体目录", async () => {
    await insertVideo({
      id: "vid-fresh",
      deletedAt: daysAgo(29),
      coverUrl: "/media/vid-fresh/poster.webp",
    });
    await seedDir("vid-fresh", { "poster.webp": "0123456789" });

    const report = await purgeExpiredVideos({
      db: prisma,
      mediaRoot: MEDIA_ROOT,
      now: NOW,
      apply: true,
      logger: silent,
    });

    expect(report.scanned).toBe(0);
    expect(report.deleted).toBe(0);
    expect(report.items).toEqual([]);
    expect(await exists(path.join(MEDIA_ROOT, "vid-fresh"))).toBe(true);
    expect(await countRows("Video")).toBe(1);
  });

  it("满 30 天：媒体目录与数据库行都删除，子表按既有外键级联", async () => {
    await insertVideo({
      id: "vid-old",
      deletedAt: daysAgo(31),
      coverUrl: "/media/seed-old/poster.webp",
    });
    await insertSource("vid-old", "/media/seed-old/clip-720.mp4");
    await insertComment({ id: "c-under-video", videoId: "vid-old", content: "回复" });

    // id 目录与 URL 里的 seed-old 目录都要清理
    await seedDir("vid-old", { "extra.txt": "12345" });
    await seedDir("seed-old", {
      "poster.webp": "0123456789",
      "clip-720.mp4": "01234567890123456789",
    });

    const report = await purgeExpiredVideos({
      db: prisma,
      mediaRoot: MEDIA_ROOT,
      now: NOW,
      apply: true,
      logger: silent,
    });

    expect(report.scanned).toBe(1);
    expect(report.deleted).toBe(1);
    expect(report.bytesFreed).toBe(35);
    expect(report.filesDeleted).toBe(3);
    expect(report.failures).toEqual([]);

    expect(await exists(path.join(MEDIA_ROOT, "vid-old"))).toBe(false);
    expect(await exists(path.join(MEDIA_ROOT, "seed-old"))).toBe(false);
    expect(await countRows("Video")).toBe(0);
    expect(await countRows("Comment")).toBe(0);
  });

  it("重复执行幂等：第二次没有候选，不重复计数", async () => {
    await insertVideo({
      id: "vid-idem",
      deletedAt: daysAgo(31),
      coverUrl: "/media/vid-idem/poster.webp",
    });
    await seedDir("vid-idem", { "f.mp4": "1234567890" });

    const first = await purgeExpiredVideos({
      db: prisma,
      mediaRoot: MEDIA_ROOT,
      now: NOW,
      apply: true,
      logger: silent,
    });
    expect(first.deleted).toBe(1);
    expect(first.bytesFreed).toBe(10);

    const second = await purgeExpiredVideos({
      db: prisma,
      mediaRoot: MEDIA_ROOT,
      now: NOW,
      apply: true,
      logger: silent,
    });
    expect(second.scanned).toBe(0);
    expect(second.deleted).toBe(0);
    expect(second.bytesFreed).toBe(0);
    expect(second.failures).toEqual([]);
  });

  it("dry-run：只报告清单与体积，不删文件、不改数据库", async () => {
    await insertVideo({
      id: "vid-dry",
      deletedAt: daysAgo(40),
      coverUrl: "/media/vid-dry/poster.webp",
    });
    await seedDir("vid-dry", { "f.mp4": "1234567890" });

    const report = await purgeExpiredVideos({
      db: prisma,
      mediaRoot: MEDIA_ROOT,
      now: NOW,
      apply: false,
      logger: silent,
    });

    expect(report.scanned).toBe(1);
    expect(report.deleted).toBe(0);
    expect(report.items).toHaveLength(1);
    expect(report.items[0]).toMatchObject({
      id: "vid-dry",
      mediaKeys: ["vid-dry"],
      bytes: 10,
      files: 1,
      deleted: false,
    });
    expect(report.plannedBytes).toBe(10);

    expect(await exists(path.join(MEDIA_ROOT, "vid-dry"))).toBe(true);
    expect(await exists(path.join(MEDIA_ROOT, ".trash"))).toBe(false);
    expect(await countRows("Video")).toBe(1);
  });

  it("apply 时清理回收目录里超过 24 小时的历史残留", async () => {
    const leftover = path.join(MEDIA_ROOT, ".trash", "leftover");
    await mkdir(leftover, { recursive: true });
    await writeFile(path.join(leftover, "half.mp4"), "partial");
    const old = new Date(NOW.getTime() - 2 * DAY_MS);
    await utimes(leftover, old, old);

    const report = await purgeExpiredVideos({
      db: prisma,
      mediaRoot: MEDIA_ROOT,
      now: NOW,
      apply: true,
      logger: silent,
    });

    expect(report.deleted).toBe(0);
    expect(await exists(leftover)).toBe(false);
  });

  it("回收目录不可用时说明原因并降级为直接删除", async () => {
    await insertVideo({
      id: "vid-fallback",
      deletedAt: daysAgo(31),
      coverUrl: "/media/vid-fallback/poster.webp",
    });
    await seedDir("vid-fallback", { "f.mp4": "123" });
    // 用同名文件占住 .trash，mkdir/rename 必然失败，触发降级分支
    await writeFile(path.join(MEDIA_ROOT, ".trash"), "not a directory");

    const warnings: string[] = [];
    const report = await purgeExpiredVideos({
      db: prisma,
      mediaRoot: MEDIA_ROOT,
      now: NOW,
      apply: true,
      logger: { info: () => {}, warn: (line) => warnings.push(line) },
    });

    expect(report.deleted).toBe(1);
    expect(report.failures).toEqual([]);
    expect(await exists(path.join(MEDIA_ROOT, "vid-fallback"))).toBe(false);
    expect(warnings.some((line) => line.includes("降级为直接删除"))).toBe(true);
  });
});

describe.skipIf(!dbAvailable)("评论占位过期清理", () => {
  it("有子回复的过期占位保留，无子回复的删除，未到期的不动", async () => {
    await insertVideo({ id: "vid-comments", deletedAt: null });

    await insertComment({
      id: "c-parent",
      videoId: "vid-comments",
      deletedAt: daysAgo(31),
      content: "该评论已删除",
    });
    await insertComment({
      id: "c-child",
      videoId: "vid-comments",
      parentId: "c-parent",
      content: "子回复",
    });
    await insertComment({
      id: "c-leaf",
      videoId: "vid-comments",
      deletedAt: daysAgo(31),
      content: "该评论已删除",
    });
    await insertComment({
      id: "c-recent",
      videoId: "vid-comments",
      deletedAt: daysAgo(10),
      content: "该评论已删除",
    });

    const report = await purgeExpiredCommentTombstones({
      db: prisma,
      mediaRoot: MEDIA_ROOT,
      now: NOW,
      apply: true,
      logger: silent,
    });

    expect(report.deleted).toBe(1);
    expect(report.ids).toEqual(["c-leaf"]);

    const remaining = await client.query<{ id: string }>('SELECT "id" FROM "Comment" ORDER BY "id"');
    expect(remaining.rows.map((row) => row.id)).toEqual(["c-child", "c-parent", "c-recent"]);
  });

  it("重复执行幂等：第二次没有可删的占位", async () => {
    await insertVideo({ id: "vid-comment-idem", deletedAt: null });
    await insertComment({
      id: "c-idem",
      videoId: "vid-comment-idem",
      deletedAt: daysAgo(31),
      content: "该评论已删除",
    });

    const first = await purgeExpiredCommentTombstones({
      db: prisma,
      mediaRoot: MEDIA_ROOT,
      now: NOW,
      apply: true,
      logger: silent,
    });
    expect(first.deleted).toBe(1);

    const second = await purgeExpiredCommentTombstones({
      db: prisma,
      mediaRoot: MEDIA_ROOT,
      now: NOW,
      apply: true,
      logger: silent,
    });
    expect(second.deleted).toBe(0);
    expect(second.ids).toEqual([]);
    expect(second.failures).toEqual([]);
  });

  it("dry-run 不删除占位评论", async () => {
    await insertVideo({ id: "vid-comment-dry", deletedAt: null });
    await insertComment({
      id: "c-dry",
      videoId: "vid-comment-dry",
      deletedAt: daysAgo(31),
      content: "该评论已删除",
    });

    const report = await purgeExpiredCommentTombstones({
      db: prisma,
      mediaRoot: MEDIA_ROOT,
      now: NOW,
      apply: false,
      logger: silent,
    });

    expect(report.scanned).toBe(1);
    expect(report.deleted).toBe(0);
    expect(report.ids).toEqual(["c-dry"]);
    expect(await countRows("Comment")).toBe(1);
  });
});

describe.skipIf(!dbAvailable)("组合入口 purgeDeleted", () => {
  it("dry-run 同时报告视频与评论，不产生任何变更", async () => {
    await insertVideo({
      id: "vid-both",
      deletedAt: daysAgo(40),
      coverUrl: "/media/vid-both/poster.webp",
    });
    await insertComment({
      id: "c-both",
      videoId: "vid-both",
      deletedAt: daysAgo(40),
      content: "该评论已删除",
    });
    await seedDir("vid-both", { "f.mp4": "1234567890" });

    const report = await purgeDeleted({
      db: prisma,
      mediaRoot: MEDIA_ROOT,
      now: NOW,
      apply: false,
      logger: silent,
    });

    expect(report.videos.deleted).toBe(0);
    expect(report.videos.plannedBytes).toBe(10);
    expect(report.comments.deleted).toBe(0);
    expect(report.comments.scanned).toBe(1);
    expect(await exists(path.join(MEDIA_ROOT, "vid-both"))).toBe(true);
    expect(await countRows("Video")).toBe(1);
    expect(await countRows("Comment")).toBe(1);
  });
});

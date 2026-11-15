import { randomUUID } from "node:crypto";
import { lstat, mkdir, readdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { Prisma, type PrismaClient } from "@prisma/client";

/**
 * 软删数据的物理清理。
 *
 * 口径：
 * - 视频软删（Video.isDeleted + deletedAt）保留 30 天；到期后删媒体目录，再删数据库行。
 * - 数据库行只按主键删，子表交给 schema 里既有的 ON DELETE CASCADE / SET NULL 处理，
 *   不逐表全扫。候选集走 [isDeleted, deletedAt] 索引，按 deletedAt 游标分批。
 * - 评论 tombstone（deletedAt 非空）保留 30 天；只有没有任何子回复时才删。
 *   有子回复的继续保留，避免父评论消失后回复悬空。
 * - 媒体目录先查引用再动手：目录被任何未删除视频（coverUrl 或 VideoSource.url 指向
 *   /media/<key>/）引用时保留，只打印原因；确认独占才 rename + rm。种子里一个目录被多条视频
 *   共用（如 seed-01 被 8 条共用），不加这道闸门会连带删掉别人的封面和原片。
 * - 媒体目录先 rename 到 <mediaRoot>/.trash/，再 rm -rf。rename 失败时打印原因并降级为直接删除，
 *   不静默跳过。删除是否成功以 DELETE ... RETURNING 的返回值为准，不先查后删。
 */

export const VIDEO_RETENTION_DAYS = 30;
export const COMMENT_TOMBSTONE_RETENTION_DAYS = 30;
export const PURGE_BATCH_SIZE = 50;

/** 回收目录放在媒体根目录内，保证 rename 不跨文件系统 */
export const MEDIA_TRASH_DIR = ".trash";
/** 回收目录里的残留至少保留 24 小时，给正在执行 rename → rm 的进程留出时间 */
export const MEDIA_TRASH_GRACE_MS = 24 * 60 * 60 * 1000;

/** 这些目录不属于单个视频，即使 URL 解析出来也不碰 */
const RESERVED_MEDIA_KEYS = new Set(["avatars", "staging", MEDIA_TRASH_DIR, ".transcode-tmp"]);

const DAY_MS = 24 * 60 * 60 * 1000;

export type PurgeLogger = {
  info: (message: string) => void;
  warn: (message: string) => void;
};

const SILENT_LOGGER: PurgeLogger = {
  info: () => {},
  warn: () => {},
};

export type PurgeDeletedOptions = {
  db: PrismaClient;
  /** 媒体根目录，生产为 storage/media；测试可指向临时目录 */
  mediaRoot: string;
  /** 固定“现在”，便于测试；默认取当前时间 */
  now?: Date;
  batchSize?: number;
  /** 默认 false：只扫描和打印，不改数据库、不动文件 */
  apply?: boolean;
  logger?: PurgeLogger;
};

export type VideoPurgeItem = {
  id: string;
  title: string;
  deletedAt: Date;
  /** 本次确认独占、可物理删除的媒体目录名（通常是 video.id，种子数据则是 URL 里的目录名） */
  mediaKeys: string[];
  /** 仍被其他未删除视频引用而保留的媒体目录，不计入待释放体积 */
  sharedMediaKeys: SharedMediaKey[];
  bytes: number;
  files: number;
  /** apply 模式下，数据库 DELETE 返回该行才算 true */
  deleted: boolean;
};

/** 媒体目录的共享引用：只要 refCount > 0 就不物理删除 */
export type SharedMediaKey = {
  key: string;
  /** 引用该目录的未删除视频总数 */
  refCount: number;
  /** 最多 3 个样本 id，用于在日志里说明到底是谁在用 */
  sampleVideoIds: string[];
};

export type VideoPurgeReport = {
  retentionDays: number;
  cutoff: Date;
  scanned: number;
  deleted: number;
  skipped: number;
  /** 所有到期视频媒体目录的体量（dry-run 就是待释放量） */
  plannedBytes: number;
  plannedFiles: number;
  /** 本次真正随数据库行一起释放的体量（以 DELETE 返回值为准） */
  bytesFreed: number;
  filesDeleted: number;
  failures: { videoId: string; reason: string }[];
  items: VideoPurgeItem[];
};

export type CommentPurgeReport = {
  retentionDays: number;
  cutoff: Date;
  scanned: number;
  deleted: number;
  failures: { commentId: string; reason: string }[];
  ids: string[];
};

export type PurgeDeletedReport = {
  videos: VideoPurgeReport;
  comments: CommentPurgeReport;
};

type ExpiredVideoRow = {
  id: string;
  title: string;
  coverUrl: string | null;
  deletedAt: Date;
};

type CommentRow = {
  id: string;
  deletedAt: Date;
};

type Cursor = { deletedAt: Date; id: string };

function cutoffOf(now: Date, retentionDays: number): Date {
  return new Date(now.getTime() - retentionDays * DAY_MS);
}

function errText(error: unknown): string {
  const err = error as NodeJS.ErrnoException;
  if (err?.code) return `${err.code}: ${err.message}`;
  return error instanceof Error ? error.message : String(error);
}

/** 媒体 key 只允许单段目录名，且不能是回收目录 / 上传临时目录等保留目录 */
function isSafeMediaKey(key: string | null | undefined): key is string {
  return (
    typeof key === "string" &&
    key.length > 0 &&
    !key.startsWith(".") &&
    !key.includes("/") &&
    !key.includes("\\") &&
    !RESERVED_MEDIA_KEYS.has(key)
  );
}

/** 从 /media/<key>/... 里取媒体目录名；绝对 URL 与带查询串的地址都能解析 */
function mediaKeyFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const pathname = url.split("?")[0].split("#")[0];
  const match = /\/media\/([^/]+)\//.exec(pathname);
  return isSafeMediaKey(match?.[1]) ? match[1] : null;
}

function mediaKeysForVideo(video: ExpiredVideoRow, sourceUrls: string[]): string[] {
  const keys = new Set<string>();
  if (isSafeMediaKey(video.id)) keys.add(video.id);
  for (const url of [video.coverUrl, ...sourceUrls]) {
    const key = mediaKeyFromUrl(url);
    if (key) keys.add(key);
  }
  return [...keys];
}

/** 一个媒体目录最多取 3 个引用方 id 做日志说明 */
const REFERENCE_SAMPLE_SIZE = 3;

/**
 * 查这个媒体目录是否还被未删除的视频引用。
 *
 * 只认未删除的行：待清理的视频本身 is_deleted = true，不能算引用方；
 * 已软删未到期的行也不算，否则同一目录上的多条过期视频会互相挡住、永远删不掉
 * （它们各自到期后都会走到这里，谁都能删）。
 *
 * 用 strpos 而不是 LIKE：目录名里可能带 _ / %，LIKE 需要额外转义，容易漏。
 * 返回 null 表示目录独占，可以物理删除。
 */
async function findMediaKeyReferences(
  db: PrismaClient,
  key: string,
  excludeVideoId: string,
): Promise<SharedMediaKey | null> {
  const needle = `/media/${key}/`;
  const rows = await db.$queryRaw<{ id: string; refCount: number }[]>`
    SELECT
      v."id" AS "id",
      (count(*) OVER ())::int AS "refCount"
    FROM "Video" AS v
    WHERE v."id" <> ${excludeVideoId}
      AND v."is_deleted" = false
      AND (
        strpos(coalesce(v."coverUrl", ''), ${needle}) > 0
        OR EXISTS (
          SELECT 1 FROM "VideoSource" AS s
          WHERE s."videoId" = v."id"
            AND strpos(s."url", ${needle}) > 0
        )
      )
    ORDER BY v."id"
    LIMIT ${REFERENCE_SAMPLE_SIZE}
  `;

  if (rows.length === 0) return null;
  return {
    key,
    refCount: Number(rows[0].refCount),
    sampleVideoIds: rows.map((row) => row.id),
  };
}

/** 只允许删除媒体根目录的直接子目录，防止 URL 解析出的名字越界 */
function isDirectChild(mediaRoot: string, dir: string): boolean {
  const root = path.resolve(mediaRoot);
  const resolved = path.resolve(dir);
  return path.dirname(resolved) === root && path.basename(resolved).length > 0;
}

async function dirExists(dir: string): Promise<boolean> {
  try {
    return (await lstat(dir)).isDirectory();
  } catch {
    return false;
  }
}

async function measureTree(dir: string): Promise<{ bytes: number; files: number }> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { bytes: 0, files: 0 };
    throw error;
  }

  let bytes = 0;
  let files = 0;
  for (const entry of entries) {
    const child = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const sub = await measureTree(child);
      bytes += sub.bytes;
      files += sub.files;
      continue;
    }
    if (!entry.isFile()) continue; // 不跟随符号链接，避免统计到媒体目录之外
    try {
      const info = await lstat(child);
      bytes += info.size;
      files += 1;
    } catch {
      // 统计期间被别的进程删掉，忽略这一项
    }
  }
  return { bytes, files };
}

type MediaRemoval = {
  key: string;
  bytes: number;
  files: number;
  mode: "trash" | "direct" | "missing";
  warnings: string[];
};

/**
 * 先 rename 到回收目录，再 rm。
 * rename 失败（ENOTEMPTY、EXDEV、权限等）时说明原因并降级为直接删除；
 * 直接删除也失败则抛错，由调用方记入 failures，不静默跳过。
 */
async function removeMediaDir(
  dir: string,
  trashRoot: string,
  logger: PurgeLogger,
): Promise<MediaRemoval> {
  const key = path.basename(dir);
  if (!(await dirExists(dir))) {
    return { key, bytes: 0, files: 0, mode: "missing", warnings: [] };
  }

  const size = await measureTree(dir);
  const warnings: string[] = [];

  try {
    await mkdir(trashRoot, { recursive: true });
  } catch (error) {
    const reason = errText(error);
    warnings.push(`创建回收目录失败（${reason}），降级为直接删除：${dir}`);
    logger.warn(`[purge] ${warnings[warnings.length - 1]}`);
    await rm(dir, { recursive: true, force: true });
    return { key, ...size, mode: "direct", warnings };
  }

  const target = path.join(trashRoot, `${key}.${Date.now()}.${randomUUID().slice(0, 8)}`);
  try {
    await rename(dir, target);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      // 另一个清理进程已经把它移走了，不算失败
      warnings.push(`rename 时源目录已不存在（可能被其他清理进程移走）：${dir}`);
      logger.warn(`[purge] ${warnings[warnings.length - 1]}`);
      return { key, ...size, mode: "missing", warnings };
    }
    const reason = errText(error);
    warnings.push(`rename 失败（${reason}）：${dir} → ${target}，降级为直接删除`);
    logger.warn(`[purge] ${warnings[warnings.length - 1]}`);
    await rm(dir, { recursive: true, force: true });
    return { key, ...size, mode: "direct", warnings };
  }

  try {
    await rm(target, { recursive: true, force: true });
  } catch (error) {
    // 已从媒体路径移走，不会再把半截文件当可用素材；留在回收目录等待下次/人工清理
    warnings.push(`已移入回收目录但删除失败（${errText(error)}）：${target}，留待后续清理`);
    logger.warn(`[purge] ${warnings[warnings.length - 1]}`);
  }

  return { key, ...size, mode: "trash", warnings };
}

/**
 * 清理回收目录中的历史残留：rename 成功但 rm 失败、或进程在两步之间被杀的目录。
 * 只处理超过宽限期的条目，避免动到正在执行 rename → rm 的目录。
 * 返回清掉的条目数；dry-run 不调用本函数。
 */
export async function cleanupMediaTrash(
  mediaRoot: string,
  opts: { now?: Date; graceMs?: number; logger?: PurgeLogger } = {},
): Promise<number> {
  const trashRoot = path.join(mediaRoot, MEDIA_TRASH_DIR);
  const now = opts.now ?? new Date();
  const graceMs = opts.graceMs ?? MEDIA_TRASH_GRACE_MS;
  const logger = opts.logger ?? SILENT_LOGGER;

  let entries;
  try {
    entries = await readdir(trashRoot, { withFileTypes: true });
  } catch {
    return 0;
  }

  let removed = 0;
  for (const entry of entries) {
    const target = path.join(trashRoot, entry.name);
    try {
      const info = await lstat(target);
      if (now.getTime() - info.mtimeMs < graceMs) continue;
      await rm(target, { recursive: true, force: true });
      removed += 1;
      logger.info(`[purge] 清理回收目录残留 ${entry.name}`);
    } catch {
      // 已被其他清理进程处理，忽略
    }
  }
  return removed;
}

async function fetchExpiredVideoRows(
  db: PrismaClient,
  cutoff: Date,
  limit: number,
  cursor: Cursor | null,
): Promise<ExpiredVideoRow[]> {
  const cursorSql = cursor
    ? Prisma.sql`AND (v."deleted_at", v."id") > (${cursor.deletedAt}, ${cursor.id})`
    : Prisma.empty;

  return db.$queryRaw<ExpiredVideoRow[]>`
    SELECT
      v."id" AS "id",
      v."title" AS "title",
      v."coverUrl" AS "coverUrl",
      v."deleted_at" AS "deletedAt"
    FROM "Video" AS v
    WHERE v."is_deleted" = true
      AND v."deleted_at" IS NOT NULL
      AND v."deleted_at" < ${cutoff}
      ${cursorSql}
    ORDER BY v."deleted_at" ASC, v."id" ASC
    LIMIT ${limit}
  `;
}

async function fetchSourceUrls(
  db: PrismaClient,
  videoIds: string[],
): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  if (videoIds.length === 0) return map;

  const rows = await db.$queryRaw<{ videoId: string; url: string }[]>`
    SELECT "videoId" AS "videoId", "url" AS "url"
    FROM "VideoSource"
    WHERE "videoId" IN (${Prisma.join(videoIds)})
  `;
  for (const row of rows) {
    const list = map.get(row.videoId);
    if (list) list.push(row.url);
    else map.set(row.videoId, [row.url]);
  }
  return map;
}

/** 条件 DELETE，返回真正被删掉的行；并发下只有一笔能拿到返回值 */
async function deleteVideoRows(
  db: PrismaClient,
  ids: string[],
  cutoff: Date,
): Promise<string[]> {
  if (ids.length === 0) return [];
  const rows = await db.$queryRaw<{ id: string }[]>`
    DELETE FROM "Video"
    WHERE "id" IN (${Prisma.join(ids)})
      AND "is_deleted" = true
      AND "deleted_at" IS NOT NULL
      AND "deleted_at" < ${cutoff}
    RETURNING "id"
  `;
  return rows.map((row) => row.id);
}

async function fetchExpiredCommentRows(
  db: PrismaClient,
  cutoff: Date,
  limit: number,
  cursor: Cursor | null,
): Promise<CommentRow[]> {
  const cursorSql = cursor
    ? Prisma.sql`AND (c."deletedAt", c."id") > (${cursor.deletedAt}, ${cursor.id})`
    : Prisma.empty;

  return db.$queryRaw<CommentRow[]>`
    SELECT c."id" AS "id", c."deletedAt" AS "deletedAt"
    FROM "Comment" AS c
    WHERE c."deletedAt" IS NOT NULL
      AND c."deletedAt" < ${cutoff}
      AND NOT EXISTS (
        SELECT 1 FROM "Comment" AS r WHERE r."parentId" = c."id"
      )
      ${cursorSql}
    ORDER BY c."deletedAt" ASC, c."id" ASC
    LIMIT ${limit}
  `;
}

/**
 * 一条语句完成「挑到期且无子回复」+「删除」，并用 RETURNING 判断实际删了哪些。
 * 子查询再判一次 NOT EXISTS，避免并发下刚挂上来的子回复被级联带走。
 */
async function deleteExpiredCommentRows(
  db: PrismaClient,
  cutoff: Date,
  limit: number,
): Promise<string[]> {
  const rows = await db.$queryRaw<{ id: string }[]>`
    WITH expired AS (
      SELECT c."id" AS "id"
      FROM "Comment" AS c
      WHERE c."deletedAt" IS NOT NULL
        AND c."deletedAt" < ${cutoff}
        AND NOT EXISTS (
          SELECT 1 FROM "Comment" AS r WHERE r."parentId" = c."id"
        )
      ORDER BY c."deletedAt" ASC, c."id" ASC
      LIMIT ${limit}
    )
    DELETE FROM "Comment" AS c
    USING expired
    WHERE c."id" = expired."id"
      AND c."deletedAt" IS NOT NULL
      AND c."deletedAt" < ${cutoff}
      AND NOT EXISTS (
        SELECT 1 FROM "Comment" AS r WHERE r."parentId" = c."id"
      )
    RETURNING c."id" AS "id"
  `;
  return rows.map((row) => row.id);
}

export async function purgeExpiredVideos(
  options: PurgeDeletedOptions,
): Promise<VideoPurgeReport> {
  const { db, mediaRoot, apply = false, batchSize = PURGE_BATCH_SIZE } = options;
  const now = options.now ?? new Date();
  const cutoff = cutoffOf(now, VIDEO_RETENTION_DAYS);
  const logger = options.logger ?? SILENT_LOGGER;

  const report: VideoPurgeReport = {
    retentionDays: VIDEO_RETENTION_DAYS,
    cutoff,
    scanned: 0,
    deleted: 0,
    skipped: 0,
    plannedBytes: 0,
    plannedFiles: 0,
    bytesFreed: 0,
    filesDeleted: 0,
    failures: [],
    items: [],
  };

  let cursor: Cursor | null = null;
  const trashRoot = path.join(mediaRoot, MEDIA_TRASH_DIR);

  // dry-run 严格只读；apply 时先收敛上次中断留下的回收目录残留
  if (apply) {
    await cleanupMediaTrash(mediaRoot, { now, logger }).catch((error) => {
      logger.warn(`[purge] 回收目录清理失败：${errText(error)}`);
    });
  }

  while (true) {
    const rows = await fetchExpiredVideoRows(db, cutoff, batchSize, cursor);
    if (rows.length === 0) break;

    const sourceMap = await fetchSourceUrls(
      db,
      rows.map((row) => row.id),
    );

    for (const row of rows) {
      report.scanned += 1;

      const mediaKeys: string[] = [];
      const sharedMediaKeys: SharedMediaKey[] = [];
      let bytes = 0;
      let files = 0;
      for (const key of mediaKeysForVideo(row, sourceMap.get(row.id) ?? [])) {
        const dir = path.join(mediaRoot, key);
        if (!isDirectChild(mediaRoot, dir) || !(await dirExists(dir))) continue;

        // 闸门：目录还被任何未删除视频引用时一律不碰文件，只说明原因
        const references = await findMediaKeyReferences(db, key, row.id);
        if (references) {
          sharedMediaKeys.push(references);
          const sample = references.sampleVideoIds.join(", ");
          const more = references.refCount > references.sampleVideoIds.length ? " 等" : "";
          logger.warn(
            `[purge] ${row.id} 保留媒体目录 ${key}：仍被 ${references.refCount} 条未删除视频引用` +
              `（${sample}${more}），不物理删除`,
          );
          continue;
        }

        const size = await measureTree(dir);
        mediaKeys.push(key);
        bytes += size.bytes;
        files += size.files;
      }

      const item: VideoPurgeItem = {
        id: row.id,
        title: row.title,
        deletedAt: row.deletedAt,
        mediaKeys,
        sharedMediaKeys,
        bytes,
        files,
        deleted: false,
      };

      report.plannedBytes += bytes;
      report.plannedFiles += files;

      if (!apply) {
        report.items.push(item);
        const retained =
          sharedMediaKeys.length > 0
            ? `，保留共享目录 ${sharedMediaKeys.map((entry) => entry.key).join(", ")}`
            : "";
        logger.info(
          `[dry-run] ${row.id}「${row.title}」删除于 ${row.deletedAt.toISOString()}，` +
            `媒体目录 ${mediaKeys.join(", ") || "(无)"}，${bytes} 字节 / ${files} 个文件${retained}`,
        );
        continue;
      }

      // 先移走媒体：即使后续 DB 删除失败，也不会让半截文件继续被当作可用素材。
      let mediaFailed = false;
      for (const key of mediaKeys) {
        try {
          const removal = await removeMediaDir(path.join(mediaRoot, key), trashRoot, logger);
          if (removal.mode === "missing") {
            logger.warn(`[purge] ${row.id} 媒体目录 ${key} 已不存在，继续清理数据库行`);
          }
        } catch (error) {
          mediaFailed = true;
          const reason = `媒体目录 ${key} 删除失败：${errText(error)}`;
          report.failures.push({ videoId: row.id, reason });
          logger.warn(`[purge] ${row.id} ${reason}`);
        }
      }

      if (mediaFailed) {
        // 媒体没删干净时保留数据库行，下次还能按行找到目录重试
        report.skipped += 1;
        report.items.push(item);
        continue;
      }

      const deletedIds = await deleteVideoRows(db, [row.id], cutoff);
      if (deletedIds.includes(row.id)) {
        item.deleted = true;
        report.deleted += 1;
        report.bytesFreed += bytes;
        report.filesDeleted += files;
        logger.info(`[purge] 已删除视频 ${row.id}，释放 ${bytes} 字节 / ${files} 个文件`);
      } else {
        // 另一个进程先删掉了这一行；媒体可能已被它移走，本次不重复计数
        report.skipped += 1;
        logger.info(`[purge] 视频 ${row.id} 已被其他进程删除，跳过计数`);
      }

      report.items.push(item);
    }

    // 无论 dry-run 还是 apply 都按 (deletedAt, id) 游标前进：
    // 失败/竞争而跳过的行本轮不再重复处理，留给下一次定时任务重试，也避免死循环。
    const last = rows[rows.length - 1];
    cursor = { deletedAt: last.deletedAt, id: last.id };
    if (rows.length < batchSize) break;
  }

  return report;
}

export async function purgeExpiredCommentTombstones(
  options: PurgeDeletedOptions,
): Promise<CommentPurgeReport> {
  const { db, apply = false, batchSize = PURGE_BATCH_SIZE } = options;
  const now = options.now ?? new Date();
  const cutoff = cutoffOf(now, COMMENT_TOMBSTONE_RETENTION_DAYS);
  const logger = options.logger ?? SILENT_LOGGER;

  const report: CommentPurgeReport = {
    retentionDays: COMMENT_TOMBSTONE_RETENTION_DAYS,
    cutoff,
    scanned: 0,
    deleted: 0,
    failures: [],
    ids: [],
  };

  if (!apply) {
    let cursor: Cursor | null = null;
    while (true) {
      const rows = await fetchExpiredCommentRows(db, cutoff, batchSize, cursor);
      if (rows.length === 0) break;
      for (const row of rows) {
        report.scanned += 1;
        report.ids.push(row.id);
        logger.info(`[dry-run] 待删除评论占位 ${row.id}（删除于 ${row.deletedAt.toISOString()}）`);
      }
      const last = rows[rows.length - 1];
      cursor = { deletedAt: last.deletedAt, id: last.id };
    }
    return report;
  }

  while (true) {
    let deletedIds: string[];
    try {
      deletedIds = await deleteExpiredCommentRows(db, cutoff, batchSize);
    } catch (error) {
      const reason = errText(error);
      report.failures.push({ commentId: "*", reason });
      logger.warn(`[purge] 评论占位清理失败：${reason}`);
      break;
    }
    if (deletedIds.length === 0) break;
    report.scanned += deletedIds.length;
    report.deleted += deletedIds.length;
    report.ids.push(...deletedIds);
    logger.info(`[purge] 已删除 ${deletedIds.length} 条到期且无子回复的评论占位`);
    if (deletedIds.length < batchSize) break;
  }

  return report;
}

/** 一次跑完视频物理清理与评论占位过期清理，共用同一个 now 保证 cutoff 一致 */
export async function purgeDeleted(
  options: PurgeDeletedOptions,
): Promise<PurgeDeletedReport> {
  const videos = await purgeExpiredVideos(options);
  const comments = await purgeExpiredCommentTombstones(options);
  return { videos, comments };
}

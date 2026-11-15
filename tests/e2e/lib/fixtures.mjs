/**
 * 用例夹具：直接写库造临时账号 / 视频，结束后按前缀清理。
 *
 * 为什么不走注册接口：站内已关闭公开注册（C5），管理员建号脚本也不在本次改动范围内。
 * 直接写库能精确控制数据，并且所有行都带 e2e_<runId>_ 前缀，清理时不会碰到种子/demo 数据。
 */
import { PrismaClient } from "@prisma/client";
import { randomBytes, scrypt as scryptCallback } from "node:crypto";
import { rm } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const scrypt = promisify(scryptCallback);

export const E2E_PASSWORD = "e2e-pass-1234";
const USER_PREFIX = "e2e_";
const TAG_PREFIX = "E2E-";

export function newRunId() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export async function hashPassword(password) {
  const salt = randomBytes(16).toString("hex");
  const derived = await scrypt(password, salt, 64);
  return `scrypt$${salt}$${derived.toString("hex")}`;
}

export function createFixture(runId) {
  const prisma = new PrismaClient();
  const mediaRoot = path.resolve(process.env.MEDIA_ROOT || "./storage/media");
  const users = [];
  const videoIds = [];
  const tagNames = [];
  let passwordHash = null;
  let categoryId = null;

  async function getCategoryId() {
    if (categoryId !== null) return categoryId;
    const category = await prisma.category.findFirst({ orderBy: { sort: "asc" }, select: { id: true } });
    categoryId = category?.id ?? null;
    return categoryId;
  }

  async function createUser(tag) {
    passwordHash ??= await hashPassword(E2E_PASSWORD);
    const username = `${USER_PREFIX}${runId}_${tag}`;
    const user = await prisma.user.create({
      data: {
        username,
        email: `${username}@e2e.local`,
        displayName: `E2E ${runId} ${tag}`,
        passwordHash,
        coinBalance: 20,
        role: "USER",
      },
      select: { id: true, username: true, displayName: true },
    });
    users.push({ ...user, password: E2E_PASSWORD });
    return users[users.length - 1];
  }

  async function createVideo({ author, title, tagSuffixes = [], createdAt = new Date() }) {
    const tagDefs = tagSuffixes.map((suffix, index) => {
      const name = `${TAG_PREFIX}${runId}-${suffix}`;
      tagNames.push(name);
      return { name, slug: `e2e-${runId}-${index}-${suffix}`.slice(0, 60) };
    });

    const video = await prisma.video.create({
      data: {
        authorId: author.id,
        title,
        description: `${title} —— 由 tests/e2e 自动生成，用后即删。`,
        coverUrl: "/media/seed-01/poster.webp",
        durationSec: 12,
        status: "published",
        visibility: "public",
        categoryId: await getCategoryId(),
        publishedAt: createdAt,
        createdAt,
        tags: {
          create: tagDefs.map((tag) => ({
            tag: { connectOrCreate: { where: { name: tag.name }, create: tag } },
          })),
        },
      },
      select: { id: true, title: true },
    });
    videoIds.push(video.id);

    await prisma.videoSource.createMany({
      data: [
        {
          videoId: video.id,
          label: "720p",
          width: 1280,
          height: 720,
          bitrate: 900,
          url: "/media/seed-01/clip-720.mp4",
        },
        {
          videoId: video.id,
          label: "480p",
          width: 854,
          height: 480,
          bitrate: 450,
          url: "/media/seed-01/clip-480.mp4",
        },
      ],
    });

    return video;
  }

  async function cleanup() {
    const userIds = users.map((user) => user.id);
    // 上传用例会写 storage/media/<videoId>：先把属于临时作者的真实目录删掉
    const videos = userIds.length
      ? await prisma.video.findMany({ where: { authorId: { in: userIds } }, select: { id: true } })
      : [];
    for (const video of videos) {
      await rm(path.join(mediaRoot, video.id), { recursive: true, force: true }).catch(() => {});
    }
    for (const videoId of videoIds) {
      await rm(path.join(mediaRoot, videoId), { recursive: true, force: true }).catch(() => {});
    }
    // staging 目录按 userId 隔离，删账号前先清掉
    for (const userId of userIds) {
      await rm(path.join(mediaRoot, "staging", userId), { recursive: true, force: true }).catch(() => {});
    }
    if (userIds.length) {
      // 级联删除视频、评论、会话、点赞、通知等
      await prisma.user.deleteMany({ where: { id: { in: userIds } } }).catch(() => {});
    }
    if (tagNames.length) {
      await prisma.tag.deleteMany({ where: { name: { in: tagNames } } }).catch(() => {});
    }
    // 兜底：任何漏网的同批次数据都按前缀清理（不影响 demo / 种子）
    await prisma.user.deleteMany({ where: { username: { startsWith: `${USER_PREFIX}${runId}_` } } }).catch(() => {});
    await prisma.tag.deleteMany({ where: { name: { startsWith: `${TAG_PREFIX}${runId}-` } } }).catch(() => {});
  }

  async function disconnect() {
    await prisma.$disconnect().catch(() => {});
  }

  return { prisma, runId, createUser, createVideo, cleanup, disconnect, mediaRoot };
}

/**
 * 种子数据：一套能演示完整站点的数据（43 条已发布视频 + 2 条未发布稿件 + 社交数据）
 *
 * 运行：npm run setup（= migrate deploy + generate + 生成示例媒体 + 本脚本）
 *
 * 幂等策略（重复执行不新增重复行）：
 * - User / Category 走唯一键 username / slug 的 upsert；
 * - Tag 走唯一键 name 的 upsert，VideoTag 走 (videoId, tagId) 复合主键；
 * - Video 没有业务唯一列，因此新行用稳定 id（seedvid-<slug>），旧种子留下的行按
 *   「作者 + 标题」认领，避免同一标题出现两条；
 * - VideoSource 走 (videoId, label)，弹幕按 (videoId, timeSec, content)、评论按
 *   (videoId, userId, parentId, content) 查重后再插入（Comment / Danmaku 没有唯一键）；
 * - 点赞 / 投币 / 收藏 / 关注 / 稍后再看 / 观看历史全部走复合主键 upsert。
 *
 * 媒体：不生成任何二进制。已发布稿件轮换复用 scripts/make-sample-media.sh 产出的
 * seed-01..seed-06 目录；未发布稿件不挂封面与视频源，避免媒体路由按前缀反查到它们。
 */
import { PrismaClient } from "@prisma/client";
import { hashPassword } from "../src/lib/password";
import {
  BASE_COIN_BALANCE,
  CATEGORIES,
  CATEGORY_COMMENTS,
  DANMAKU_BY_CATEGORY,
  DANMAKU_TIMES,
  DEMO_COIN_VIDEO_SLUGS,
  DEMO_FOLLOWING,
  DEMO_PASSWORD,
  EXTRA_FOLLOWS,
  GENERAL_COMMENTS,
  LEGACY_DANMAKU,
  SEED_USERS,
  SEED_VIDEOS,
  TOMBSTONE_ROOT,
  TOMBSTONE_VIDEO_SLUG,
  type SeedComment,
  type SeedVideo,
} from "./seed-data";

const prisma = new PrismaClient();

const HOUR = 3600 * 1000;
const NOW = Date.now();

/** make-sample-media.sh 固定产出的 6 个目录；新稿件按顺序轮换复用 */
const MEDIA_BASES = ["seed-01", "seed-02", "seed-03", "seed-04", "seed-05", "seed-06"];

/** 与 src/lib/comments.ts 的 COMMENT_TOMBSTONE_TEXT 保持一致（那边导入了 Prisma 单例，种子不直接引用） */
const TOMBSTONE_TEXT = "该评论已删除";

/** 观看历史里「已完成」用 100% 进度，未完成用这几档比例（都低于 95% 的完成阈值） */
const UNFINISHED_RATIOS = [0.12, 0.25, 0.38, 0.52, 0.66, 0.8];

const AUTHORS = SEED_USERS.map((user) => user.username);

/** 种子账号的数据库 id；在 main 里填充，供评论/弹幕/互动等写入函数共用 */
const userIds: Record<string, string> = {};

function videoId(slug: string): string {
  // 稳定业务键：不是自增 id，重复执行始终落到同一行
  return `seedvid-${slug}`;
}

function tagSlug(name: string): string {
  return name.toLowerCase().replace(/\s+/g, "-");
}

function hoursAgo(hours: number): Date {
  return new Date(NOW - hours * HOUR);
}

/**
 * 演示数据的时间不能落在未来。
 * 最早的稿件只有 1 小时前发布，而评论按「发布 + 45 分钟」、弹幕按「发布 + 20 分钟」递增，
 * 不夹的话会写出 createdAt 在未来的行（种子库与开发库都实测到过）。
 */
function notInFuture(date: Date): Date {
  return new Date(Math.min(date.getTime(), NOW - 60_000));
}

function userAt(offset: number): string {
  return AUTHORS[offset % AUTHORS.length];
}

async function main() {
  const passwordHash = await hashPassword(DEMO_PASSWORD);

  // ---------- 用户 ----------
  for (const user of SEED_USERS) {
    const row = await prisma.user.upsert({
      where: { username: user.username },
      create: {
        username: user.username,
        email: user.email,
        displayName: user.displayName,
        bio: user.bio,
        role: user.role,
        passwordHash,
        coinBalance: BASE_COIN_BALANCE,
      },
      // 密码每次按常量重算：种子账号始终能用 demo@cindow.local / cindow1234 登录。
      // 头像保持原值（界面对空头像有字母回退，种子不下载任何图片）。
      update: {
        displayName: user.displayName,
        bio: user.bio,
        role: user.role,
        passwordHash,
      },
      select: { id: true },
    });
    userIds[user.username] = row.id;
  }

  // ---------- 分区 ----------
  const categoryIds: Record<string, string> = {};
  for (const category of CATEGORIES) {
    const row = await prisma.category.upsert({
      where: { slug: category.slug },
      create: category,
      update: { name: category.name, sort: category.sort },
      select: { id: true },
    });
    categoryIds[category.slug] = row.id;
  }

  // ---------- 标签 ----------
  const tagIds: Record<string, string> = {};
  async function ensureTag(name: string): Promise<string> {
    const cached = tagIds[name];
    if (cached) return cached;
    const row = await prisma.tag.upsert({
      where: { name },
      create: { name, slug: tagSlug(name) },
      // 旧种子用中文 slug 建过同名标签，更新为空，避免把已有 slug 改掉影响已收藏的筛选链接
      update: {},
      select: { id: true },
    });
    tagIds[name] = row.id;
    return row.id;
  }

  // ---------- 视频 ----------
  type PublishedVideo = { id: string; slug: string; author: string; durationSec: number };
  const published: PublishedVideo[] = [];

  for (const [index, spec] of SEED_VIDEOS.entries()) {
    const isPublished = (spec.status ?? "published") === "published";
    const authorId = userIds[spec.author];
    // 旧种子没有 slug 列，只能按「作者 + 标题」认领；认领不到才用稳定 id 新建。
    const legacy = await prisma.video.findFirst({
      where: { authorId, title: spec.title },
      select: { id: true },
    });
    const id = legacy?.id ?? videoId(spec.slug);
    const mediaBase = MEDIA_BASES[index % MEDIA_BASES.length];
    const publishedAt = hoursAgo(spec.hoursAgo);

    const data = {
      authorId,
      title: spec.title,
      description: spec.description,
      coverUrl: isPublished ? `/media/${mediaBase}/poster.webp` : null,
      durationSec: spec.durationSec,
      status: spec.status ?? "published",
      visibility: spec.visibility ?? "public",
      categoryId: categoryIds[spec.category] ?? null,
      isOriginal: true,
      viewCount: spec.views,
      publishedAt: spec.status === "draft" ? null : publishedAt,
      createdAt: publishedAt,
    };

    // createdAt / publishedAt 只在首次建行时写入。重复执行时若跟着 NOW 一起更新，
    // 评论与弹幕（按发布时间的偏移生成）会留在旧时间点上，出现「评论早于视频发布」。
    const row = await prisma.video.upsert({
      where: { id },
      create: { id, ...data },
      update: { ...data, createdAt: undefined, publishedAt: undefined },
      select: { createdAt: true, publishedAt: true },
    });
    // 评论与弹幕统一以库里实际保存的发布时间为锚点，保证重复执行结果稳定
    const anchor = row.publishedAt ?? row.createdAt;

    for (const name of spec.tags) {
      const tagId = await ensureTag(name);
      await prisma.videoTag.upsert({
        where: { videoId_tagId: { videoId: id, tagId } },
        create: { videoId: id, tagId },
        update: {},
      });
    }

    if (isPublished) {
      for (const source of [
        { label: "720p", width: 1280, height: 720, bitrate: 900 },
        { label: "480p", width: 854, height: 480, bitrate: 450 },
      ]) {
        const url = `/media/${mediaBase}/clip-${source.label === "720p" ? "720" : "480"}.mp4`;
        await prisma.videoSource.upsert({
          where: { videoId_label: { videoId: id, label: source.label } },
          create: { videoId: id, ...source, url },
          update: { ...source, url },
        });
      }

      await seedDanmaku(id, spec, index, anchor);
      await seedComments(id, spec, index, anchor);

      published.push({ id, slug: spec.slug, author: spec.author, durationSec: spec.durationSec });
    }
  }

  // ---------- 互动 ----------
  await seedEngagement(published, userIds);

  // ---------- 计数回填 ----------
  // 必须放在互动写入之后：点赞/投币/收藏都是后面才落的行，先算会把计数写成 0。
  await syncCounters(published);

  // ---------- 统计输出 ----------
  await report(published);
}

/** 把展示计数回填成与真实行数一致：列表里有什么，卡片上就显示多少 */
async function syncCounters(published: Array<{ id: string }>) {
  for (const video of published) {
    const [likeCount, coinCount, favoriteCount, danmakuCount, commentCount] = await Promise.all([
      prisma.videoLike.count({ where: { videoId: video.id } }),
      prisma.coin.count({ where: { videoId: video.id } }),
      prisma.favorite.count({ where: { videoId: video.id } }),
      prisma.danmaku.count({ where: { videoId: video.id } }),
      // 计数口径与删除逻辑一致：tombstone 也计入删除后的减量，所以只数未删的行
      prisma.comment.count({ where: { videoId: video.id, deletedAt: null } }),
    ]);
    await prisma.video.update({
      where: { id: video.id },
      data: { likeCount, coinCount, favoriteCount, danmakuCount, commentCount },
    });
  }
}

/** 弹幕：旧稿沿用旧种子文案（按时间点 + 内容查重，不会叠两条一样的），新稿按分区取 */
async function seedDanmaku(
  videoIdValue: string,
  spec: SeedVideo,
  index: number,
  publishedAt: Date,
) {
  const legacyLines = LEGACY_DANMAKU[spec.slug];
  const lines: Array<[number, string, string?]> = legacyLines
    ? legacyLines
    : (DANMAKU_BY_CATEGORY[spec.category] ?? []).map((text, i) => [
        DANMAKU_TIMES[i] ?? (i + 1) * 4,
        text,
      ]);

  // 旧种子给所有稿件套同一组时间点，短视频（如 12 秒的 animation-05）会留下越界弹幕：
  // 播放器按时间窗拉取时它们永远不在任何窗口内，等于死数据。先清掉越界行，再按实际时长裁剪。
  await prisma.danmaku.deleteMany({
    where: { videoId: videoIdValue, timeSec: { gt: spec.durationSec } },
  });
  const maxTime = Math.max(spec.durationSec - 0.1, 0.1);

  const existing = await prisma.danmaku.findMany({
    where: { videoId: videoIdValue },
    select: { timeSec: true, content: true },
  });
  const seen = new Set(existing.map((row) => `${row.timeSec}|${row.content}`));

  for (const [lineIndex, line] of lines.entries()) {
    const [rawTime, content, color] = line;
    const timeSec = Math.min(rawTime, maxTime);
    if (seen.has(`${timeSec}|${content}`)) continue;
    await prisma.danmaku.create({
      data: {
        videoId: videoIdValue,
        // Danmaku.userId 自 20261115230000_danmaku 起必填（不允许游客弹幕）
        userId: userIds[userAt(index + lineIndex)],
        content,
        timeSec,
        color: color ?? "#ffffff",
        createdAt: notInFuture(
          new Date(publishedAt.getTime() + (lineIndex + 1) * 20 * 60 * 1000),
        ),
      },
    });
  }
}

/** 评论：每条视频 3 条根评论（2 条分区池 + 1 条通用池），部分带子回复；指定视频额外留一条 tombstone */
async function seedComments(
  videoIdValue: string,
  spec: SeedVideo,
  index: number,
  publishedAt: Date,
) {
  const pool = CATEGORY_COMMENTS[spec.category] ?? [];
  const roots: SeedComment[] = [];
  if (pool.length > 0) {
    roots.push(pool[index % pool.length], pool[(index + 1) % pool.length]);
  }
  roots.push(GENERAL_COMMENTS[index % GENERAL_COMMENTS.length]);

  const existing = await prisma.comment.findMany({
    where: { videoId: videoIdValue },
    select: { id: true, userId: true, content: true, parentId: true, createdAt: true, deletedAt: true },
  });
  // 业务键：同一视频、同一人、同一父评论、同一内容视为同一行
  const byKey = new Map(
    existing.map((row) => [
      `${row.userId}\u0000${row.parentId ?? ""}\u0000${row.content}`,
      row,
    ]),
  );

  async function ensureComment(opts: {
    userId: string;
    content: string;
    parentId: string | null;
    createdAt: Date;
    deleted?: { by: string; role: string };
  }): Promise<string> {
    const key = `${opts.userId}\u0000${opts.parentId ?? ""}\u0000${opts.content}`;
    const hit = byKey.get(key);
    if (hit) {
      // 旧种子把评论写到过未来（发布仅 1 小时前的稿件 + 45 分钟偏移）。
      // 命中已有行时把时间校准到本次计算值，重复执行结果稳定，也不会出现「评论早于视频」。
      if (hit.createdAt.getTime() !== opts.createdAt.getTime()) {
        await prisma.comment.update({
          where: { id: hit.id },
          data: {
            createdAt: opts.createdAt,
            ...(hit.deletedAt ? { deletedAt: opts.createdAt } : {}),
          },
        });
        hit.createdAt = opts.createdAt;
        if (hit.deletedAt) hit.deletedAt = opts.createdAt;
      }
      return hit.id;
    }
    const created = await prisma.comment.create({
      data: {
        videoId: videoIdValue,
        userId: opts.userId,
        content: opts.content,
        parentId: opts.parentId,
        createdAt: opts.createdAt,
        deletedAt: opts.deleted ? opts.createdAt : null,
        deletedBy: opts.deleted?.by ?? null,
        deletedByRole: opts.deleted?.role ?? null,
      },
      select: { id: true, createdAt: true, deletedAt: true },
    });
    byKey.set(key, {
      id: created.id,
      userId: opts.userId,
      content: opts.content,
      parentId: opts.parentId,
      createdAt: created.createdAt,
      deletedAt: created.deletedAt,
    });
    return created.id;
  }

  for (const [rootIndex, root] of roots.entries()) {
    const rootUser = userAt(index + rootIndex + 1);
    const createdAt = notInFuture(
      new Date(publishedAt.getTime() + (rootIndex + 1) * 45 * 60 * 1000),
    );
    const rootId = await ensureComment({
      userId: userIds[rootUser],
      content: root.content,
      parentId: null,
      createdAt,
    });
    for (const [replyIndex, reply] of root.replies.entries()) {
      await ensureComment({
        // 回复里混入作者本人和另一位用户，和真实评论区一样有来有回
        userId: userIds[replyIndex === 0 ? spec.author : userAt(index + replyIndex + 4)],
        content: reply,
        parentId: rootId,
        createdAt: notInFuture(new Date(createdAt.getTime() + (replyIndex + 1) * 12 * 60 * 1000)),
      });
    }
  }

  if (spec.slug === TOMBSTONE_VIDEO_SLUG) {
    // 有子回复的根评论被删：保留占位行 + 子回复，验证 listVideoComments 的 tombstone 分支
    const createdAt = notInFuture(new Date(publishedAt.getTime() + 30 * 60 * 1000));
    const tombstoneId = await ensureComment({
      userId: userIds.mo,
      content: TOMBSTONE_TEXT,
      parentId: null,
      createdAt,
      deleted: { by: userIds.demo, role: "ADMIN" },
    });
    for (const [replyIndex, reply] of TOMBSTONE_ROOT.replies.entries()) {
      await ensureComment({
        userId: userIds[replyIndex === 0 ? spec.author : "lin"],
        content: reply,
        parentId: tombstoneId,
        createdAt: notInFuture(new Date(createdAt.getTime() + (replyIndex + 1) * 9 * 60 * 1000)),
      });
    }
  }
}

/** 关注、点赞、投币、收藏、稍后再看、观看历史：数量克制，但都跨得过列表第一页 */
async function seedEngagement(
  published: Array<{ id: string; slug: string; author: string; durationSec: number }>,
  userIds: Record<string, string>,
) {
  // 关注
  const followPairs = [
    ...DEMO_FOLLOWING.map((following) => ({ follower: "demo", following })),
    ...EXTRA_FOLLOWS,
  ];
  for (const [index, pair] of followPairs.entries()) {
    const followerId = userIds[pair.follower];
    const followingId = userIds[pair.following];
    if (!followerId || !followingId || followerId === followingId) continue;
    const createdAt = new Date(NOW - (index + 1) * 2 * 24 * HOUR);
    await prisma.follow.upsert({
      where: { followerId_followingId: { followerId, followingId } },
      create: { followerId, followingId, createdAt },
      update: { createdAt },
    });
  }

  // 不看自己的稿件：演示账号的个人库只放别人的内容，避免「自己的视频也在历史里」的怪现象
  const others = published.filter((video) => video.author !== "demo");

  // 点赞：演示账号 30 条，其余每条视频再由 2 位作者之外的账号点赞
  for (const [index, video] of others.slice(0, 30).entries()) {
    await prisma.videoLike.upsert({
      where: { userId_videoId: { userId: userIds.demo, videoId: video.id } },
      create: { userId: userIds.demo, videoId: video.id, createdAt: new Date(NOW - (index + 1) * HOUR) },
      update: {},
    });
  }
  for (const [index, video] of published.entries()) {
    const candidates = AUTHORS.filter((name) => name !== video.author);
    const picks = [candidates[index % candidates.length], candidates[(index + 3) % candidates.length]];
    for (const [pickIndex, username] of picks.entries()) {
      await prisma.videoLike.upsert({
        where: { userId_videoId: { userId: userIds[username], videoId: video.id } },
        create: {
          userId: userIds[username],
          videoId: video.id,
          createdAt: new Date(NOW - (index + pickIndex + 1) * 2 * HOUR),
        },
        update: {},
      });
    }
  }

  // 投币：演示账号固定 8 条（余额随之扣减），其余每三条视频再收一枚
  for (const [index, slug] of DEMO_COIN_VIDEO_SLUGS.entries()) {
    const video = published.find((item) => item.slug === slug);
    if (!video) continue;
    await prisma.coin.upsert({
      where: { userId_videoId: { userId: userIds.demo, videoId: video.id } },
      create: { userId: userIds.demo, videoId: video.id, amount: 1, createdAt: new Date(NOW - (index + 1) * 4 * HOUR) },
      update: { amount: 1 },
    });
  }
  for (const [index, video] of published.entries()) {
    if (index % 3 !== 0) continue;
    const candidates = AUTHORS.filter((name) => name !== video.author);
    const username = candidates[(index + 2) % candidates.length];
    await prisma.coin.upsert({
      where: { userId_videoId: { userId: userIds[username], videoId: video.id } },
      create: { userId: userIds[username], videoId: video.id, amount: 1, createdAt: new Date(NOW - (index + 2) * 5 * HOUR) },
      update: { amount: 1 },
    });
  }

  // 收藏：演示账号 26 条（个人库每页 24，能翻到第二页）
  for (const [index, video] of others.slice(0, 26).entries()) {
    await prisma.favorite.upsert({
      where: { userId_videoId: { userId: userIds.demo, videoId: video.id } },
      create: { userId: userIds.demo, videoId: video.id, createdAt: new Date(NOW - (index + 1) * 6 * HOUR) },
      update: {},
    });
  }
  for (const [index, video] of published.entries()) {
    if (index % 4 !== 0) continue;
    const candidates = AUTHORS.filter((name) => name !== video.author);
    const username = candidates[(index + 5) % candidates.length];
    await prisma.favorite.upsert({
      where: { userId_videoId: { userId: userIds[username], videoId: video.id } },
      create: { userId: userIds[username], videoId: video.id, createdAt: new Date(NOW - (index + 3) * 7 * HOUR) },
      update: {},
    });
  }

  // 稍后再看：22 条（每页 20，第二页只剩 2 条，正好验证翻页边界）
  for (const [index, video] of others.slice(1, 23).entries()) {
    const createdAt = new Date(NOW - (index + 1) * 5 * HOUR);
    await prisma.watchLater.upsert({
      where: { userId_videoId: { userId: userIds.demo, videoId: video.id } },
      create: { userId: userIds.demo, videoId: video.id, createdAt },
      update: { createdAt },
    });
  }

  // 观看历史：33 条（每页 30），前 12 条已完成、其余未完成，updatedAt 逐条递减
  for (const [index, video] of others.slice(0, 33).entries()) {
    const finished = index < 12;
    const progressSec = finished
      ? Math.max(1, video.durationSec)
      : Math.max(1, Math.floor(video.durationSec * UNFINISHED_RATIOS[index % UNFINISHED_RATIOS.length]));
    const updatedAt = new Date(NOW - (index + 1) * 3 * HOUR);
    await prisma.watchHistory.upsert({
      where: { userId_videoId: { userId: userIds.demo, videoId: video.id } },
      create: { userId: userIds.demo, videoId: video.id, progressSec, updatedAt },
      update: { progressSec, updatedAt },
    });
  }

  // 硬币余额 = 初始额度 - 种子里已经投出的硬币，保证「投币」交互还有余额可用
  for (const user of SEED_USERS) {
    const spent = await prisma.coin.count({ where: { userId: userIds[user.username] } });
    await prisma.user.update({
      where: { id: userIds[user.username] },
      data: { coinBalance: Math.max(0, BASE_COIN_BALANCE - spent) },
    });
  }
}

/** 打印各表行数与前端各页能看到多少条，方便核对；不写任何文件 */
async function report(published: Array<{ id: string; slug: string; author: string }>) {
  const visibility = {
    status: "published",
    visibility: "public",
    isHidden: false,
    isDeleted: false,
  } as const;

  const [
    userCount,
    categoryCount,
    tagCount,
    videoCount,
    sourceCount,
    danmakuCount,
    commentCount,
    followCount,
    likeCount,
    coinCount,
    favoriteCount,
    watchLaterCount,
    historyCount,
  ] = await Promise.all([
    prisma.user.count(),
    prisma.category.count(),
    prisma.tag.count(),
    prisma.video.count(),
    prisma.videoSource.count(),
    prisma.danmaku.count(),
    prisma.comment.count(),
    prisma.follow.count(),
    prisma.videoLike.count(),
    prisma.coin.count(),
    prisma.favorite.count(),
    prisma.watchLater.count(),
    prisma.watchHistory.count(),
  ]);

  const feedTotal = await prisma.video.count({ where: visibility });
  const byCategory = await prisma.category.findMany({
    orderBy: { sort: "asc" },
    select: { name: true, slug: true, _count: { select: { videos: { where: visibility } } } },
  });

  const demo = await prisma.user.findUniqueOrThrow({
    where: { username: "demo" },
    select: { id: true, coinBalance: true },
  });
  const [favorites, watchLater, history] = await Promise.all([
    prisma.favorite.count({ where: { userId: demo.id } }),
    prisma.watchLater.count({ where: { userId: demo.id } }),
    prisma.watchHistory.count({ where: { userId: demo.id } }),
  ]);

  console.log("种子数据完成（重复执行不会新增重复行）");
  console.log(
    `  行数：用户 ${userCount} / 分区 ${categoryCount} / 标签 ${tagCount} / 视频 ${videoCount}（已发布可见 ${feedTotal}）`,
  );
  console.log(
    `       视频源 ${sourceCount} / 弹幕 ${danmakuCount} / 评论 ${commentCount} / 关注 ${followCount}`,
  );
  console.log(
    `       点赞 ${likeCount} / 投币 ${coinCount} / 收藏 ${favoriteCount} / 稍后再看 ${watchLaterCount} / 观看历史 ${historyCount}`,
  );
  console.log(
    `  分区：${byCategory.map((c) => `${c.name} ${c._count.videos}`).join(" / ")}`,
  );
  console.log(
    `  首页首屏 12 条（共 ${feedTotal} 条可加载）；分区页每页 12；我的库：收藏 ${favorites} / 稍后再看 ${watchLater} / 历史 ${history}`,
  );
  console.log(`  演示账号：demo@cindow.local / ${DEMO_PASSWORD}（剩余硬币 ${demo.coinBalance}）`);
  console.log(`  种子稿件：${published.length} 条已发布，其中 ${published.filter((v) => v.author === "demo").length} 条属于演示账号`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

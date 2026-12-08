import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { getFeed, getVideoDetail } from "@/lib/queries";
import { listVideoComments } from "@/lib/comments";
import { signedAvatarUrl } from "@/lib/personal";
import { signMediaUrl } from "@/lib/media-sign";
import {
  absoluteUrl,
  metaDescription,
  ogImageUrl,
  serializeJsonLd,
  socialMetadata,
  videoObjectJsonLd,
} from "@/lib/seo";
import { Player } from "@/components/Player";
import { ActionBar } from "@/components/ActionBar";
import { CommentSection } from "@/components/CommentSection";
import { VideoRow } from "@/components/VideoRow";
import { FollowButton } from "@/components/FollowButton";
import { Avatar } from "@/components/ui/Avatar";
import { InlineNotice } from "@/components/ui/InlineNotice";
import { formatCount, timeAgo } from "@/lib/format";

export const dynamic = "force-dynamic";

/** 媒体签名 URL 用于 OG 图与 JSON-LD；未配置密钥或路径非法时返回 null，不伪造 */
async function signedMediaUrl(mediaUrl: string | null): Promise<string | null> {
  if (!mediaUrl) return null;
  try {
    return absoluteUrl(await signMediaUrl(mediaUrl));
  } catch {
    return null;
  }
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const viewer = await getCurrentUser();
  const video = await getVideoDetail(id, viewer?.id);
  if (!video) return { title: "视频不存在", robots: { index: false, follow: false } };

  // 与页面正文同一套可见性：未发布、私有稿件不把标题/简介/封面写进公开的 meta 与 OG
  const isOwner = viewer?.id === video.authorId;
  const isAdmin = viewer?.role === "ADMIN";
  const canView = (video.status === "published" || isOwner || isAdmin) &&
    (video.visibility !== "private" || isOwner || isAdmin);
  if (!canView) {
    return { title: "视频不存在", robots: { index: false, follow: false } };
  }
  const noindex = video.status !== "published" || video.visibility === "private";

  const title = video.title;
  const description = metaDescription(
    video.description,
    `${video.author.displayName} 在 Cindow 发布的视频《${title}》。`,
  );
  const cover = await signedMediaUrl(video.coverUrl);
  // 有封面时优先用封面；动态 OG 图作为稳定兜底（封面签名 5 小时后会过期）
  const images = [
    ...(cover
      ? [{ url: cover, width: 1280, height: 720, alt: `${title} 封面` }]
      : []),
    {
      url: ogImageUrl({ title, subtitle: `${video.author.displayName} · Cindow` }),
      width: 1200,
      height: 630,
      alt: `${title} · Cindow`,
    },
  ];

  return {
    title,
    description,
    ...(noindex ? { robots: { index: false, follow: false } } : {}),
    ...socialMetadata({
      title,
      description,
      path: `/watch/${id}`,
      type: "video.other",
      images,
    }),
  };
}

export default async function WatchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const viewer = await getCurrentUser();
  if (!viewer) redirect(`/login?next=${encodeURIComponent(`/watch/${id}`)}`);

  const video = await getVideoDetail(id, viewer.id);
  if (!video) notFound();

  const isOwner = viewer.id === video.authorId;
  const isAdmin = viewer.role === "ADMIN";
  if (video.status !== "published" && !isOwner && !isAdmin) notFound();
  // unlisted 只是从列表收起，拿到链接即可看；private 仅作者与管理员可见
  if (video.visibility === "private" && !isOwner && !isAdmin) notFound();

  // 弹幕不在服务端一次性取全量：弹幕层按 30 秒一段自行拉 /api/danmaku 的当前时间窗
  const [comments, ownComments, related, favorited, saved, following] = await Promise.all([
    // 与 GET /api/comments 共用同一套口径：tombstone 占位保留、子回复不丢、层级不变
    listVideoComments(id),
    // 只用来判断「这条评论是不是当前用户写的」，决定是否展示删除入口
    prisma.comment.findMany({
      where: { videoId: id, userId: viewer.id, deletedAt: null },
      select: { id: true },
    }),
    getFeed({ category: video.category?.slug, limit: 8 }),
    prisma.favorite.findUnique({
      where: { userId_videoId: { userId: viewer.id, videoId: id } },
      select: { userId: true },
    }),
    prisma.watchLater.findUnique({
      where: { userId_videoId: { userId: viewer.id, videoId: id } },
      select: { userId: true },
    }),
    isOwner
      ? Promise.resolve(null)
      : prisma.follow.findUnique({
          where: { followerId_followingId: { followerId: viewer.id, followingId: video.authorId } },
          select: { createdAt: true },
        }),
  ]);

  if (video.status === "published") {
    await prisma.video.update({ where: { id }, data: { viewCount: { increment: 1 } } });
  }

  const ownCommentIds = new Set(ownComments.map((c) => c.id));
  const commentNodes = comments.map((c) => ({
    id: c.id,
    content: c.content,
    createdAt: c.createdAt.toISOString(),
    isDeleted: c.isDeleted,
    canDelete: !c.isDeleted && ownCommentIds.has(c.id),
    user: { username: c.user.username, displayName: c.user.displayName },
    replies: c.replies.map((r) => ({
      id: r.id,
      content: r.content,
      createdAt: r.createdAt.toISOString(),
      isDeleted: r.isDeleted,
      canDelete: !r.isDeleted && ownCommentIds.has(r.id),
      user: { username: r.user.username, displayName: r.user.displayName },
    })),
    // 首屏每根只带一页回复，剩下的由前端「查看更多回复」按游标追加
    replyHasMore: c.replyHasMore,
    replyCursor: c.replyCursor,
  }));

  const relatedItems = related.items.filter((v) => v.id !== id).slice(0, 6);
  const authorAvatar = signedAvatarUrl(video.author.avatarUrl);

  // 结构化数据只覆盖「已发布 + 公开」的视频：草稿、私密、软删不进入任何对外元数据
  const isPublicVideo = video.status === "published" && video.visibility === "public";
  const nonce = isPublicVideo ? (await headers()).get("x-nonce") ?? undefined : undefined;
  const jsonLd = isPublicVideo
    ? videoObjectJsonLd({
        id: video.id,
        title: video.title,
        description: video.description,
        coverUrl: await signedMediaUrl(video.coverUrl),
        durationSec: video.durationSec,
        publishedAt: video.publishedAt,
        createdAt: video.createdAt,
        author: { username: video.author.username, displayName: video.author.displayName },
        category: video.category ? { name: video.category.name } : null,
        tags: video.tags.map(({ tag }) => tag.name),
        viewCount: video.viewCount,
        likeCount: video.likeCount,
        commentCount: video.commentCount,
        contentUrl: await signedMediaUrl(video.sources[0]?.url ?? null),
      })
    : null;

  return (
    <div className="mx-auto max-w-[1440px] px-4 pb-6 pt-3 sm:px-6 sm:py-6">
      {jsonLd && (
        <script
          type="application/ld+json"
          nonce={nonce}
          dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
        />
      )}
      <div className="grid grid-cols-1 gap-8 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0">
          {/*
            移动端播放器铺满屏幕宽度（页面层处理，Player.tsx 没有尺寸类 props）：
            - 竖屏下 375px 画面从 343px 提到 375px，去掉左右内边距与圆角
            - 播放器控制条按钮本身已是 44px；续播提示里的两个按钮仍是 36px，
              用页面层选择器统一抬到 44px，不改 Player.tsx
            - 控制条贴着 iPhone 底部手势条时补 safe-area，避免进度条被遮
            - 安全区只写在页面层，不碰 globals.css
          */}
          <div className="-mx-4 sm:mx-0 [&_.aspect-video]:rounded-none sm:[&_.aspect-video]:rounded-[var(--radius-card)] [&_.player-float_button]:min-h-11 [&_.player-controls]:pb-[max(0.25rem,env(safe-area-inset-bottom,0px))]">
            <Player
              videoId={video.id}
              canSendDanmaku={Boolean(viewer)}
              isLoggedIn={Boolean(viewer)}
              initialProgress={
                video.viewerProgress
                  ? {
                      progressSec: video.viewerProgress.progressSec,
                      updatedAt: video.viewerProgress.updatedAt.toISOString(),
                    }
                  : null
              }
            />
          </div>

          <p className="mt-2 text-2xs leading-4 text-faint sm:hidden">
            点播放器右下角的全屏按钮可放大；旋转到横屏画面更宽，弹幕与进度条都按视频宽度展开。
          </p>

          <div className="mt-3 space-y-2">
            {video.status !== "published" && (
              <InlineNotice tone="warn">
                {video.status === "processing" && "该稿件正在转码，目前只有你自己可见。"}
                {video.status === "rejected" && "该稿件未通过审核，仅作者与管理员可见。"}
                {video.status === "failed" && "转码失败，请重新投稿或联系管理员。"}
                {video.status === "draft" && "草稿状态，仅你自己可见。"}
              </InlineNotice>
            )}

            {video.visibility === "unlisted" && isOwner && (
              <InlineNotice>
                该稿件为「不公开」状态：不会出现在首页、分区和搜索结果里，拿到链接的人仍然可以观看。
              </InlineNotice>
            )}
          </div>

          <h1 className="mt-4 text-xl font-semibold leading-[32px] text-ink">{video.title}</h1>

          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
            <span className="tabular-nums">
              {formatCount(video.viewCount + (video.status === "published" ? 1 : 0))} 播放
            </span>
            <span className="tabular-nums">{formatCount(video.danmakuCount)} 弹幕</span>
            {video.publishedAt && <span>{timeAgo(video.publishedAt)}</span>}
            {video.category && (
              <Link href={`/c/${video.category.slug}`} className="text-accent hover:underline">
                {video.category.name}
              </Link>
            )}
            {isOwner && (
              <Link href={`/studio/${video.id}/edit`} className="hover:text-accent">
                编辑稿件
              </Link>
            )}
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-y border-line py-3">
            <div className="flex items-center gap-2.5">
              <Link href={`/u/${video.author.username}`} className="group flex items-center gap-2.5">
                <Avatar name={video.author.displayName} src={authorAvatar} size={40} />
                <span>
                  <span className="block text-sm font-medium group-hover:text-accent">
                    {video.author.displayName}
                  </span>
                  <span className="block text-xs text-muted">@{video.author.username}</span>
                </span>
              </Link>
              {!isOwner && (
                <FollowButton
                  username={video.author.username}
                  initialFollowing={Boolean(following)}
                  size="sm"
                />
              )}
            </div>

            <ActionBar
              videoId={video.id}
              likeCount={video.likeCount}
              coinCount={video.coinCount}
              favoriteCount={video.favoriteCount}
              isFavorited={Boolean(favorited)}
              isSaved={Boolean(saved)}
              isLoggedIn={Boolean(viewer)}
            />
          </div>

          <div className="mt-4 rounded-[var(--radius-card)] border border-line bg-surface p-4">
            <p className="whitespace-pre-wrap text-sm leading-[22px] text-ink-soft">
              {video.description || "（作者还没写简介）"}
            </p>
            {video.tags.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {video.tags.map(({ tag }) => (
                  <Link
                    key={tag.id}
                    href={`/search?q=${encodeURIComponent(tag.name)}`}
                    className="rounded-full bg-surface-soft px-2.5 py-1 text-xs text-muted transition hover:bg-accent-soft hover:text-accent"
                  >
                    #{tag.name}
                  </Link>
                ))}
              </div>
            )}
          </div>

          <CommentSection videoId={video.id} initial={commentNodes} canComment={Boolean(viewer)} />
        </div>

        <aside className="xl:sticky xl:top-[84px] xl:self-start">
          <h2 className="text-lg font-semibold">同分区推荐</h2>
          <div className="mt-3 space-y-[9px]">
            {relatedItems.length === 0 && <p className="text-xs text-muted">这个分区暂时没有更多视频。</p>}
            {relatedItems.map((item) => (
              <VideoRow key={item.id} video={item} compact />
            ))}
          </div>
        </aside>
      </div>
    </div>
  );
}

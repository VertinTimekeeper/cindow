import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getFeed } from "@/lib/queries";
import { signedAvatarUrl } from "@/lib/personal";
import { VideoFeed } from "@/components/VideoFeed";
import { ProfileHeader } from "@/components/profile/ProfileHeader";
import { metaDescription, socialMetadata } from "@/lib/seo";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ username: string }> }): Promise<Metadata> {
  const { username } = await params;
  const user = await prisma.user.findFirst({
    where: { username, isDeleted: false },
    select: { displayName: true, bio: true },
  });
  if (!user) return { title: `@${username}` };

  const title = `${user.displayName}（@${username}）`;
  const description = metaDescription(user.bio, `${user.displayName} 在 Cindow 的个人主页与已发布作品。`);
  return {
    title,
    description,
    ...socialMetadata({ title, description, path: `/u/${username}` }),
  };
}

export default async function ProfilePage({
  params,
  searchParams,
}: {
  params: Promise<{ username: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { username } = await params;
  const { tab } = await searchParams;
  const viewer = await getCurrentUser();
  if (!viewer) redirect(`/login?next=${encodeURIComponent(`/u/${username}`)}`);

  const user = await prisma.user.findFirst({
    where: { username, isDeleted: false },
    select: {
      id: true,
      username: true,
      displayName: true,
      avatarUrl: true,
      bio: true,
      createdAt: true,
      _count: {
        select: {
          // 主页只统计公开可见、未删除的作品
          videos: { where: { status: "published", visibility: "public", isHidden: false, isDeleted: false } },
          followers: true,
          following: true,
        },
      },
    },
  });
  if (!user) notFound();

  const isSelf = viewer.id === user.id;
  const follow = isSelf
    ? null
    : await prisma.follow.findUnique({
        where: { followerId_followingId: { followerId: viewer.id, followingId: user.id } },
        select: { createdAt: true },
      });

  const feed = tab === "about" ? null : await getFeed({ author: username, limit: 12 });

  const tabs = [
    { key: "works", label: "作品", href: `/u/${username}` },
    { key: "about", label: "关于", href: `/u/${username}?tab=about` },
  ];
  const activeTab = tab === "about" ? "about" : "works";

  return (
    <div className="mx-auto max-w-[1440px] px-4 pt-6 sm:px-6">
      <ProfileHeader
        initial={{
          username: user.username,
          displayName: user.displayName,
          avatarUrl: signedAvatarUrl(user.avatarUrl),
          bio: user.bio,
          isSelf,
          isFollowing: Boolean(follow),
          counts: {
            videos: user._count.videos,
            followers: user._count.followers,
            following: user._count.following,
          },
        }}
      />

      <div className="mt-6 flex gap-1 border-b border-line">
        {tabs.map((item) => (
          <Link
            key={item.key}
            href={item.href}
            aria-current={activeTab === item.key ? "page" : undefined}
            className={`flex h-[38px] items-center border-b-2 px-3 text-sm transition ${
              activeTab === item.key
                ? "border-accent font-medium text-accent"
                : "border-transparent text-ink-soft hover:text-accent"
            }`}
          >
            {item.label}
          </Link>
        ))}
      </div>

      <div className="py-6">
        {feed ? (
          <VideoFeed
            initial={feed}
            query={{ author: username }}
            emptyTitle={
              isSelf ? "你还没有发布视频" : `@${user.username} 还没有发布视频`
            }
            emptyHint={isSelf ? "去创作中心投稿第一条吧。" : "等 TA 的第一条投稿吧。"}
          />
        ) : (
          <section className="max-w-[640px] rounded-[var(--radius-card)] border border-line bg-surface p-5">
            <h2 className="text-lg font-semibold">关于</h2>
            <p className="mt-3 whitespace-pre-wrap text-sm leading-[22px] text-ink-soft">
              {user.bio || "这个人还没有写简介。"}
            </p>
            <dl className="mt-4 grid grid-cols-[80px_minmax(0,1fr)] gap-y-2 border-t border-line pt-4 text-xs">
              <dt className="text-muted">加入时间</dt>
              <dd className="text-ink-soft">{user.createdAt.toLocaleDateString("zh-CN")}</dd>
              <dt className="text-muted">关注关系</dt>
              <dd className="text-ink-soft">
                {isSelf ? "这是你自己的主页" : follow ? "你已关注 TA" : "你还没有关注 TA"}
              </dd>
            </dl>
          </section>
        )}
      </div>
    </div>
  );
}

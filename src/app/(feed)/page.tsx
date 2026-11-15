import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { getCategories, getTagFacets } from "@/lib/queries";
import { parseTagState } from "@/lib/tags";
import {
  HOME_ROW_MIN,
  getFreshVideos,
  getHomeContext,
  getLatestFeed,
  getRecommendedVideos,
  hasPublishedVideo,
} from "@/lib/home";
import { BrowseShell } from "@/components/BrowseShell";
import { VideoCard } from "@/components/VideoCard";
import { VideoFeed } from "@/components/VideoFeed";
import { Icon } from "@/components/icons/Icon";
import {
  CategoryEntries,
  ContinueWatchingCard,
  HomeSection,
  HomeTagStrip,
} from "@/components/home/HomeSections";
import { SITE_DESCRIPTION, socialMetadata } from "@/lib/seo";
import { pickRandomVideo } from "./actions";

export const dynamic = "force-dynamic";

const HOME_DESCRIPTION = `${SITE_DESCRIPTION}首页汇总最新发布、分区入口与推荐内容。`;

export const metadata: Metadata = {
  title: "首页",
  description: HOME_DESCRIPTION,
  ...socialMetadata({
    title: "Cindow · 视频社区",
    description: HOME_DESCRIPTION,
    path: "/",
  }),
};

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // 全站登录可见：未登录不渲染任何列表，直接引导去登录页（首页是否对游客开放见 docs/open-questions-home.md）
  const viewer = await getCurrentUser();
  if (!viewer) redirect("/login?next=%2F");

  // 标签状态只从 URL 读，服务端直接按这份条件查库，与 /api/videos 的分页条件保持一致
  const tagState = parseTagState(await searchParams);
  const filtering = tagState.tags.length > 0;

  // 四个区块互不依赖，先并行取；推荐要等口味权重出来，单独排一步
  const [categories, latest, fresh, home, canRandom, facets] = await Promise.all([
    getCategories(),
    getLatestFeed({ tags: tagState.tags, tagMode: tagState.tagMode }),
    getFreshVideos(),
    getHomeContext(viewer.id),
    hasPublishedVideo(),
    getTagFacets({}),
  ]);
  const recommended = home.taste.hasSignal ? await getRecommendedVideos(viewer.id, home.taste) : [];

  const showRecommended = recommended.length >= HOME_ROW_MIN;
  const showFresh = fresh.length >= HOME_ROW_MIN;
  const showContinue = home.continueWatching.length > 0;

  // 「为你推荐」没有全量推荐页：优先跳到权重最高标签的搜索结果，其次落到权重最高的分区
  const recommendHref = home.taste.topTag
    ? `/search?q=${encodeURIComponent(home.taste.topTag.name)}`
    : home.taste.categories[0]
      ? `/c/${home.taste.categories[0].slug}`
      : undefined;
  const recommendHint = home.taste.topTag
    ? `按最近观看与互动的标签、分区加权，当前最重的是「${home.taste.topTag.name}」`
    : "按最近观看与互动的标签、分区加权";

  return (
    <BrowseShell categories={categories}>
      <h1 className="sr-only">首页</h1>

      {showContinue && (
        <HomeSection
          title="继续观看"
          hint="只显示最近 7 天没看完的记录，点开从上次停下的地方续播"
          href="/library/history"
          linkLabel="全部历史"
        >
          {home.continueWatching.map((video, index) => (
            <ContinueWatchingCard key={video.id} video={video} priority={index === 0} />
          ))}
        </HomeSection>
      )}

      {showRecommended && (
        <HomeSection title="为你推荐" hint={recommendHint} href={recommendHref}>
          {recommended.map((video) => (
            <div key={video.id} className="w-[190px] shrink-0 snap-start sm:w-[228px]">
              <VideoCard video={video} />
            </div>
          ))}
        </HomeSection>
      )}

      {showFresh && (
        <HomeSection title="新鲜" hint="24 小时内发布" href="#latest">
          {fresh.map((video) => (
            <div key={video.id} className="w-[190px] shrink-0 snap-start sm:w-[228px]">
              <VideoCard video={video} />
            </div>
          ))}
        </HomeSection>
      )}

      {categories.length > 0 && (
        <section className="mb-8">
          <div className="mb-3">
            <h2 className="text-lg font-semibold text-ink">分区</h2>
            <p className="mt-1 text-xs text-muted">按主题进入，每个分区都按发布时间倒序</p>
          </div>
          <CategoryEntries categories={categories} />
        </section>
      )}

      <section id="latest" className="scroll-mt-24">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
          <div className="min-w-0">
            <h2 className="text-2xl font-semibold text-ink">最新发布</h2>
            <span className="title-rule mt-2" aria-hidden="true" />
            <p className="mt-2 text-xs text-muted">按发布时间倒序 · 滚到底自动加载</p>
          </div>

          {/* 随机看一条：从公开、已发布、未下架的稿件里随机跳转；空库置灰 */}
          <form action={pickRandomVideo}>
            <button
              type="submit"
              disabled={!canRandom}
              title={canRandom ? "从站内随机挑一条看" : "全站还没有已发布的视频"}
              className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs font-medium text-accent transition hover:bg-accent-soft hover:text-accent-strong disabled:cursor-not-allowed disabled:text-faint disabled:no-underline disabled:hover:bg-transparent"
            >
              <Icon name="refresh" size={14} />
              随机看一条
            </button>
          </form>
        </div>

        <HomeTagStrip facets={facets} active={tagState.tags} />

        <VideoFeed
          initial={latest}
          query={{
            tag: tagState.tags,
            tagMode: tagState.tagMode === "any" ? "any" : undefined,
          }}
          emptyTitle={filtering ? "这个标签下还没有视频" : "全站还没有已发布的视频"}
          emptyHint={
            filtering
              ? "切回「全部」看看别的，或者去搜索页按关键词换一种找法。"
              : "等第一条稿件发布后，这里会自动出现。"
          }
          emptyAction={
            filtering ? (
              <Link
                href="/#latest"
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-accent/40 bg-accent-soft px-3 text-xs font-medium text-accent-strong transition hover:border-accent"
              >
                <Icon name="x" size={14} />
                清除筛选
              </Link>
            ) : undefined
          }
        />
      </section>
    </BrowseShell>
  );
}

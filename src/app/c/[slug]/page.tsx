import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getCategories, getFeed, getTagFacets } from "@/lib/queries";
import { parseTagState } from "@/lib/tags";
import { BrowseShell } from "@/components/BrowseShell";
import { VideoFeed } from "@/components/VideoFeed";
import { TagFilter } from "@/components/feed/TagFilter";
import { Icon } from "@/components/icons/Icon";
import { socialMetadata } from "@/lib/seo";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const category = await prisma.category.findUnique({ where: { slug } });
  if (!category) return { title: "分区" };

  const description = `「${category.name}」分区下已发布的全部稿件，按发布时间倒序。`;
  return {
    title: `${category.name}分区`,
    description,
    ...socialMetadata({
      title: `${category.name}分区 · Cindow`,
      description,
      path: `/c/${slug}`,
    }),
  };
}

export default async function CategoryPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ slug }, rawSearch] = await Promise.all([params, searchParams]);
  const viewer = await getCurrentUser();
  if (!viewer) redirect(`/login?next=${encodeURIComponent(`/c/${slug}`)}`);

  // 标签状态只从 URL 读，服务端直接按这份条件查库，不依赖任何客户端状态
  const tagState = parseTagState(rawSearch);
  const filtering = tagState.tags.length > 0;

  const [category, categories] = await Promise.all([
    prisma.category.findUnique({ where: { slug } }),
    getCategories(),
  ]);
  if (!category) notFound();

  const [feed, facets] = await Promise.all([
    getFeed({ category: slug, tags: tagState.tags, tagMode: tagState.tagMode, limit: 12 }),
    getTagFacets({ category: slug }),
  ]);

  return (
    <BrowseShell categories={categories} active={slug}>
      <div className="mb-5">
        <h1 className="text-2xl font-semibold text-ink">{category.name}</h1>
        <span className="title-rule mt-2" aria-hidden="true" />
        <p className="mt-2 text-xs text-muted">该分区下已发布的全部稿件，按时间倒序</p>
      </div>

      <TagFilter facets={facets} />

      <VideoFeed
        initial={feed}
        query={{
          category: slug,
          tag: tagState.tags,
          tagMode: tagState.tagMode === "any" ? "any" : undefined,
        }}
        emptyTitle={filtering ? "没有符合所选标签的视频" : `「${category.name}」分区还没有视频`}
        emptyHint={
          filtering
            ? "试试切到「任一满足」，或者去掉一个标签再看。"
            : "换个分区看看，或者在创作中心投稿到这里。"
        }
        emptyAction={
          filtering ? (
            <Link
              href={`/c/${slug}`}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-accent/40 bg-accent-soft px-3 text-xs font-medium text-accent-strong transition hover:border-accent"
            >
              <Icon name="x" size={14} />
              清除筛选
            </Link>
          ) : undefined
        }
      />
    </BrowseShell>
  );
}

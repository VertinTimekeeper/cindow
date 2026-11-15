import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { UploadForm } from "@/components/UploadForm";
import { formatCount, timeAgo } from "@/lib/format";
import { signedThumbUrl } from "@/lib/media-sign";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "创作中心" };

const STATUS_LABEL: Record<string, { text: string; className: string }> = {
  processing: { text: "转码中", className: "bg-warn/10 text-warn" },
  published: { text: "已发布", className: "bg-accent-soft text-accent" },
  rejected: { text: "未通过", className: "bg-danger/10 text-danger" },
  failed: { text: "转码失败", className: "bg-danger/10 text-danger" },
  draft: { text: "草稿", className: "bg-paper text-muted" },
};

export default async function StudioPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/studio");

  const [categories, videos] = await Promise.all([
    prisma.category.findMany({ orderBy: { sort: "asc" } }),
    prisma.video.findMany({
      where: { authorId: user.id, isDeleted: false },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 50,
      select: {
        id: true,
        title: true,
        status: true,
        visibility: true,
        isHidden: true,
        coverUrl: true,
        viewCount: true,
        danmakuCount: true,
        createdAt: true,
        updatedAt: true,
      },
    }),
  ]);

  // 封面签名需要读 Video.media_version，先并发算好再渲染
  const covers = new Map(
    await Promise.all(videos.map(async (v) => [v.id, await signedThumbUrl(v.coverUrl)] as const)),
  );

  return (
    <div className="mx-auto max-w-[1200px] px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">创作中心</h1>
          <p className="mt-0.5 text-xs text-muted">
            当前账号 @{user.username} · 共 {videos.length} 个稿件
          </p>
        </div>
        <Link href="/" className="text-xs text-muted hover:text-accent">
          回到首页
        </Link>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[380px_minmax(0,1fr)]">
        <UploadForm categories={categories.map((c) => ({ id: c.id, name: c.name }))} />

        <section className="min-w-0">
          <h2 className="text-sm font-semibold">我的稿件</h2>

          {videos.length === 0 ? (
            <div className="mt-3 rounded-[var(--radius-card)] border border-dashed border-line-strong bg-surface/60 px-6 py-16 text-center">
              <p className="text-sm text-ink-soft">还没有投过稿</p>
              <p className="mt-1.5 text-xs text-muted">左侧选择一个视频文件，填好标题就能发布。</p>
            </div>
          ) : (
            <ul className="mt-3 divide-y divide-line overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface">
              {videos.map((v) => {
                const status = STATUS_LABEL[v.status] ?? STATUS_LABEL.draft;
                const signedCover = covers.get(v.id) ?? null;
                // 封面原地覆盖写入，用 updatedAt 做缓存穿透
                const cover = signedCover ? `${signedCover}&v=${v.updatedAt.getTime()}` : null;
                return (
                  <li key={v.id} className="flex items-center gap-3 p-3">
                    <div className="relative h-14 w-24 shrink-0 overflow-hidden rounded-md bg-[#e9e6e0]">
                      {cover && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={cover} alt="" className="h-full w-full object-cover" loading="lazy" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      {v.isHidden ? (
                        <span className="line-clamp-1 text-sm text-muted">{v.title}</span>
                      ) : (
                        <Link href={`/watch/${v.id}`} className="line-clamp-1 text-sm hover:text-accent">
                          {v.title}
                        </Link>
                      )}
                      <p className="mt-1 text-xs text-muted">
                        {formatCount(v.viewCount)} 播放 · {formatCount(v.danmakuCount)} 弹幕 · {timeAgo(v.createdAt)}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        {v.visibility === "unlisted" && (
                          <span className="rounded-full bg-paper px-2 py-0.5 text-[11px] text-muted">不公开</span>
                        )}
                        {v.isHidden && (
                          <span className="rounded-full bg-danger/10 px-2 py-0.5 text-[11px] text-danger">
                            已下架（管理员）
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1.5">
                      <span className={`rounded-full px-2.5 py-1 text-[11px] ${status.className}`}>
                        {status.text}
                      </span>
                      <Link href={`/studio/${v.id}/edit`} className="text-xs text-muted hover:text-accent">
                        编辑
                      </Link>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

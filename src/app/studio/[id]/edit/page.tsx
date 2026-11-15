import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { signedThumbUrl } from "@/lib/media-sign";
import { VideoEditForm } from "@/components/VideoEditForm";
import { DeleteVideoButton } from "../../_components/DeleteVideoButton";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "编辑稿件" };

export default async function EditVideoPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getCurrentUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/studio/${id}/edit`)}`);

  // 只允许作者打开自己的稿件；is_hidden 不影响作者在这里看到它
  const video = await prisma.video.findFirst({
    where: { id, authorId: user.id, isDeleted: false },
    select: {
      id: true,
      title: true,
      description: true,
      coverUrl: true,
      visibility: true,
      isHidden: true,
      status: true,
      updatedAt: true,
      category: { select: { name: true } },
    },
  });
  if (!video) notFound();

  const signedCover = await signedThumbUrl(video.coverUrl);
  // 封面是原地覆盖写入（路径不变），用 updatedAt 做缓存穿透，保存后刷新才能看到新图
  const coverUrl = signedCover ? `${signedCover}&v=${video.updatedAt.getTime()}` : null;

  return (
    <div className="mx-auto max-w-[760px] px-4 py-8 sm:px-6">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-ink">编辑稿件</h1>
          <p className="mt-1 text-xs text-muted">
            可修改标题、简介、封面与是否公开；分区、下架状态不在这里改动。
          </p>
        </div>
        <Link href="/studio" className="text-xs text-muted hover:text-accent">
          返回创作中心
        </Link>
      </div>

      <VideoEditForm
        video={{
          id: video.id,
          title: video.title,
          description: video.description,
          visibility: video.visibility,
          coverUrl,
          isHidden: video.isHidden,
          status: video.status,
          categoryName: video.category?.name ?? null,
        }}
      />

      <section className="mt-6 rounded-[var(--radius-card)] border border-line bg-surface p-5">
        <h2 className="text-sm font-semibold">删除稿件</h2>
        <p className="mt-1 text-xs text-muted">
          作者主动删除与管理员下架是两条链路：这里只删自己的稿件，删除后不可在站内恢复。
        </p>
        <div className="mt-3">
          <DeleteVideoButton videoId={video.id} title={video.title} />
        </div>
      </section>
    </div>
  );
}

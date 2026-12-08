import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { ChunkedUploader } from "@/components/upload/ChunkedUploader";
import { InlineNotice } from "@/components/ui/InlineNotice";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "分片上传" };

/**
 * 大文件分片上传：独立的工具页，复用 /api/upload/chunk + /api/upload/complete。
 * 与创作中心的投稿表单共用同一套分片接口，但这里只负责上传并入队，不收集元数据。
 */
export default async function ChunkedUploadPage() {
  const viewer = await getCurrentUser();
  if (!viewer) redirect("/login?next=%2Fstudio%2Fupload%2Fchunked");

  return (
    <div className="mx-auto max-w-[880px] px-4 py-6 sm:px-6">
      <header className="mb-5">
        <h1 className="text-2xl font-semibold text-ink">分片上传</h1>
        <span className="title-rule mt-2" aria-hidden="true" />
        <p className="mt-2 text-xs text-muted">
          大文件按 8MB 切片顺序上传，单片失败会自动重试，可随时取消
        </p>
      </header>

      <div className="mb-5">
        <InlineNotice>
          这是独立的工具页，只做「传上去 + 入转码队列」，不填写标题、简介、分区、标签；完整投稿流程仍在创作中心。
        </InlineNotice>
      </div>

      <ChunkedUploader />
    </div>
  );
}

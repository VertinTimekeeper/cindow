"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { apiErrorMessage } from "@/lib/errors";

export type EditableVideo = {
  id: string;
  title: string;
  description: string;
  /** public | unlisted | private，原样传入，避免把 private 悄悄放宽成 public */
  visibility: string;
  coverUrl: string | null;
  isHidden: boolean;
  status: string;
  categoryName: string | null;
};

const VISIBILITY_TEXT: Record<string, string> = {
  public: "公开（首页、分区、搜索都能看到）",
  unlisted: "不公开列表（拿到链接的人可以观看）",
  private: "仅自己可见（只有你与管理员能观看）",
};

const STATUS_TEXT: Record<string, string> = {
  processing: "转码中",
  published: "已发布",
  rejected: "未通过审核",
  failed: "转码失败",
  draft: "草稿",
};

export function VideoEditForm({ video }: { video: EditableVideo }) {
  const router = useRouter();
  const [title, setTitle] = useState(video.title);
  const [description, setDescription] = useState(video.description);
  // 编辑接口只认 isUnlisted 布尔值：只有勾选状态真的变了才发这个字段，
  // 否则 private 稿件光改标题也会被写成 public，可见范围被悄悄放宽
  const listed = video.visibility === "unlisted";
  const [isUnlisted, setIsUnlisted] = useState(listed);
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [coverPreview, setCoverPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  // 本地预览：选择新封面时用 objectURL，离开页面或重选时释放
  useEffect(() => {
    if (!coverFile) {
      setCoverPreview(null);
      return;
    }
    const url = URL.createObjectURL(coverFile);
    setCoverPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [coverFile]);

  function pickCover(file: File | null) {
    setError("");
    if (file && file.size > 5 * 1024 * 1024) {
      setCoverFile(null);
      setError("封面不能超过 5MB");
      return;
    }
    setCoverFile(file);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) {
      setError("标题不能为空");
      return;
    }

    setBusy(true);
    setError("");
    setMessage("");

    try {
      const res = await fetch(`/api/videos/${video.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          description,
          ...(isUnlisted === listed ? {} : { isUnlisted }),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(apiErrorMessage(data, "保存失败，请稍后重试"));
        return;
      }

      if (coverFile) {
        const form = new FormData();
        form.append("file", coverFile);
        const coverRes = await fetch(`/api/videos/${video.id}/cover`, {
          method: "POST",
          body: form,
        });
        if (!coverRes.ok) {
          const coverData = await coverRes.json().catch(() => null);
          setError(`文字信息已保存，封面上传失败：${apiErrorMessage(coverData, "请稍后重试")}`);
          router.refresh();
          return;
        }
        setCoverFile(null);
      }

      setMessage("已保存");
      router.refresh();
    } catch {
      setError("网络异常，请稍后再试");
    } finally {
      setBusy(false);
    }
  }

  const inputClass =
    "h-11 w-full rounded-lg border border-line bg-surface px-3 text-sm outline-none transition focus:border-accent";
  const coverSrc = coverPreview ?? video.coverUrl;

  return (
    <form onSubmit={save} className="space-y-5">
      <section className="rounded-[var(--radius-card)] border border-line bg-surface p-5">
        <h2 className="text-sm font-semibold">基本信息</h2>

        <div className="mt-4 space-y-4">
          <label className="block">
            <span className="mb-1.5 flex items-center justify-between text-xs text-muted">
              <span>标题</span>
              <span className="tabular-nums">{title.length}/120</span>
            </span>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={120}
              className={inputClass}
              required
            />
          </label>

          <label className="block">
            <span className="mb-1.5 flex items-center justify-between text-xs text-muted">
              <span>简介</span>
              <span className="tabular-nums">{description.length}/5000</span>
            </span>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={6}
              maxLength={5000}
              className="w-full resize-y rounded-lg border border-line bg-surface px-3 py-2 text-sm leading-relaxed outline-none transition focus:border-accent"
            />
          </label>
        </div>
      </section>

      <section className="rounded-[var(--radius-card)] border border-line bg-surface p-5">
        <h2 className="text-sm font-semibold">封面</h2>
        <p className="mt-1 text-xs text-muted">建议 16:9，支持 JPG / PNG / WebP，单张不超过 5MB。</p>

        <div className="mt-3 flex flex-wrap items-start gap-4">
          <div className="relative aspect-video w-[240px] shrink-0 overflow-hidden rounded-lg bg-sunken">
            {coverSrc ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={coverSrc} alt="当前封面" className="h-full w-full object-cover" />
            ) : (
              <span className="flex h-full items-center justify-center text-xs text-faint">暂无封面</span>
            )}
          </div>

          <div className="min-w-0">
            <label className="flex h-11 cursor-pointer items-center rounded-full border border-line bg-surface px-4 text-sm text-ink-soft transition hover:border-line-strong focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/40">
              选择新封面
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                onChange={(e) => pickCover(e.target.files?.[0] ?? null)}
              />
            </label>
            <p className="mt-2 max-w-[260px] truncate text-xs text-muted">
              {coverFile ? coverFile.name : "未选择新文件，保存时沿用当前封面"}
            </p>
            {coverPreview && (
              <button
                type="button"
                onClick={() => setCoverFile(null)}
                className="mt-1 inline-flex min-h-11 items-center text-xs text-muted hover:text-accent"
              >
                取消这次封面修改
              </button>
            )}
          </div>
        </div>
      </section>

      <section className="rounded-[var(--radius-card)] border border-line bg-surface p-5">
        <h2 className="text-sm font-semibold">可见性</h2>
        <p className="mt-1 text-xs text-muted">当前：{VISIBILITY_TEXT[video.visibility] ?? video.visibility}</p>

        <label className="mt-3 flex cursor-pointer items-start gap-2.5">
          <input
            type="checkbox"
            checked={isUnlisted}
            onChange={(e) => setIsUnlisted(e.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-accent)]"
          />
          <span>
            <span className="block text-sm">不公开</span>
            <span className="mt-0.5 block text-xs text-muted">
              勾选后稿件从首页、分区和搜索结果里收起，拿到链接的人仍然可以观看。
            </span>
          </span>
        </label>

        {video.visibility === "private" && (
          <p className="mt-2 text-xs text-muted">
            当前稿件是「仅自己可见」。勾选「不公开」会把可见范围放宽为「拿到链接可看」，取消勾选则改为公开；
            编辑接口暂不支持改回「仅自己可见」。
          </p>
        )}

        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 border-t border-line pt-4 text-xs">
          <dt className="text-muted">分区</dt>
          <dd>{video.categoryName ?? "未分区"}</dd>
          <dt className="text-muted">状态</dt>
          <dd>{STATUS_TEXT[video.status] ?? video.status}</dd>
          <dt className="text-muted">平台处理</dt>
          <dd className={video.isHidden ? "text-danger" : ""}>
            {video.isHidden ? "已被管理员下架，仅你与管理员可见" : "正常"}
          </dd>
        </dl>
        {video.isHidden && (
          <p className="mt-3 text-xs text-muted">
            下架状态只能由管理员解除；你仍然可以修改标题、简介、封面与「不公开」。
          </p>
        )}
      </section>

      {error && (
        <p className="text-xs text-danger" role="alert" id="video-edit-error">
          {error}
        </p>
      )}
      {message && (
        <p className="text-xs text-accent" role="status">
          {message}
        </p>
      )}

      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={busy || !title.trim()}
          className="btn-primary h-11 rounded-md px-5 text-sm font-medium transition disabled:opacity-50"
        >
          {busy ? "保存中…" : "保存"}
        </button>
        <Link
          href="/studio"
          className="flex h-11 items-center rounded-lg border border-line bg-surface px-4 text-sm text-ink-soft transition hover:border-line-strong"
        >
          返回创作中心
        </Link>
      </div>
    </form>
  );
}

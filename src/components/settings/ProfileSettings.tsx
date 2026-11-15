"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { apiErrorMessage } from "@/lib/errors";
import { Avatar } from "@/components/ui/Avatar";
import { Button } from "@/components/ui/Button";

const INPUT =
  "h-10 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-ink outline-none transition placeholder:text-faint focus:border-accent disabled:bg-surface-soft disabled:text-muted";

const BIO_MAX = 200;

export function ProfileSettings({
  initial,
}: {
  initial: {
    username: string;
    email: string;
    displayName: string;
    bio: string | null;
    avatarUrl: string | null;
  };
}) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [displayName, setDisplayName] = useState(initial.displayName);
  const [bio, setBio] = useState(initial.bio ?? "");
  const [avatarUrl, setAvatarUrl] = useState(initial.avatarUrl);
  const [preview, setPreview] = useState<string | null>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const picked = useRef<File | null>(null);

  useEffect(() => {
    return () => {
      if (preview) URL.revokeObjectURL(preview);
    };
  }, [preview]);

  function pickAvatar(file: File | null) {
    setError("");
    setMessage("");
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setError("头像只支持 JPEG / PNG / WebP");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setError("头像不能超过 2MB");
      return;
    }
    picked.current = file;
    setPreview((old) => {
      if (old) URL.revokeObjectURL(old);
      return URL.createObjectURL(file);
    });
  }

  async function uploadAvatar() {
    const file = picked.current;
    if (!file) return;
    setAvatarBusy(true);
    setError("");
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/settings/avatar", { method: "POST", body: form });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(apiErrorMessage(data, "头像上传失败"));
        return;
      }
      setAvatarUrl(data.avatarUrl as string);
      picked.current = null;
      if (fileRef.current) fileRef.current.value = "";
      setPreview((old) => {
        if (old) URL.revokeObjectURL(old);
        return null;
      });
      setMessage("头像已更新");
      router.refresh();
    } catch {
      setError("网络异常，请稍后再试");
    } finally {
      setAvatarBusy(false);
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await fetch("/api/settings/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ displayName: displayName.trim(), bio }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(apiErrorMessage(data, "保存失败，请稍后再试"));
        return;
      }
      setDisplayName(data.user.displayName as string);
      setBio((data.user.bio as string | null) ?? "");
      setMessage("资料已保存");
      router.refresh();
    } catch {
      setError("网络异常，请稍后再试");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <section className="rounded-[var(--radius-card)] border border-line bg-surface p-5">
        <h2 className="text-lg font-semibold">头像</h2>
        <p className="mt-1 text-xs text-muted">JPEG / PNG / WebP，不超过 2MB；会裁成 256×256。</p>

        <div className="mt-4 flex flex-wrap items-center gap-4">
          {preview ? (
            // 本地预览，blob: 在 CSP img-src 白名单里
            // eslint-disable-next-line @next/next/no-img-element
            <img src={preview} alt="新头像预览" className="h-20 w-20 rounded-xl border border-line object-cover" />
          ) : (
            <Avatar name={displayName || initial.username} src={avatarUrl} size={80} square ring />
          )}

          <div className="flex flex-col gap-2">
            <label className="inline-flex h-10 cursor-pointer items-center rounded-md border border-line-strong bg-surface px-4 text-sm text-ink-soft transition hover:border-accent hover:text-accent focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/40">
              选择图片
              <input
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                onChange={(e) => pickAvatar(e.target.files?.[0] ?? null)}
              />
            </label>
            {preview && (
              <Button size="sm" variant="primary" onClick={() => void uploadAvatar()} disabled={avatarBusy}>
                {avatarBusy ? "上传中…" : "上传这张作为头像"}
              </Button>
            )}
          </div>
        </div>
      </section>

      <form onSubmit={save} className="space-y-5">
        <section className="rounded-[var(--radius-card)] border border-line bg-surface p-5">
          <h2 className="text-lg font-semibold">基本信息</h2>

          <div className="mt-4 space-y-4">
            <label className="block">
              <span className="mb-1.5 block text-xs text-muted">显示名</span>
              <input
                className={INPUT}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                maxLength={30}
                required
              />
            </label>

            <label className="block">
              <span className="mb-1.5 block text-xs text-muted">用户名（只读）</span>
              <input className={INPUT} value={initial.username} disabled />
            </label>

            <label className="block">
              <span className="mb-1.5 block text-xs text-muted">邮箱（只读）</span>
              <input className={INPUT} value={initial.email} disabled />
            </label>

            <label className="block">
              <span className="mb-1.5 flex items-center justify-between text-xs text-muted">
                <span>简介</span>
                <span className={`tabular-nums ${bio.length > BIO_MAX ? "text-danger" : ""}`}>
                  {bio.length}/{BIO_MAX}
                </span>
              </span>
              <textarea
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                rows={4}
                maxLength={BIO_MAX}
                placeholder="一句话介绍自己，最多 200 字"
                className="w-full resize-y rounded-md border border-line-strong bg-surface px-3 py-2 text-sm leading-[22px] text-ink outline-none transition placeholder:text-faint focus:border-accent"
              />
            </label>
          </div>

          {error && (
            <p className="mt-3 text-xs text-danger" role="alert" id="profile-settings-error">
              {error}
            </p>
          )}
          {message && (
            <p className="mt-3 text-xs text-accent" role="status">
              {message}
            </p>
          )}

          <div className="mt-4">
            <Button type="submit" variant="primary" disabled={busy || !displayName.trim()}>
              {busy ? "保存中…" : "保存资料"}
            </Button>
          </div>
        </section>
      </form>
    </div>
  );
}

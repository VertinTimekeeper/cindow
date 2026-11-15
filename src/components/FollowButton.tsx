"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Icon } from "./icons/Icon";

/**
 * 关注按钮：关注 / 已关注 两态。
 * 后端只返回 isFollowing，没有 followsMe，所以「互相关注」这一态暂时无法判定。
 */
export function FollowButton({
  username,
  initialFollowing,
  onCountChange,
  size = "md",
}: {
  username: string;
  initialFollowing: boolean;
  onCountChange?: (followerCount: number) => void;
  size?: "sm" | "md";
}) {
  const router = useRouter();
  const [following, setFollowing] = useState(initialFollowing);
  const [busy, setBusy] = useState(false);

  async function toggle() {
    if (busy) return;
    const next = !following;
    setBusy(true);
    setFollowing(next);

    try {
      const res = await fetch(`/api/users/${encodeURIComponent(username)}/follow`, {
        method: next ? "POST" : "DELETE",
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error("follow failed");
      if (typeof data?.followerCount === "number") onCountChange?.(data.followerCount);
      setFollowing(Boolean(data?.following));
      router.refresh();
    } catch {
      setFollowing(!next);
    } finally {
      setBusy(false);
    }
  }

  const height = size === "sm" ? "h-8 px-3 text-xs" : "h-10 px-4 text-sm max-sm:min-h-11";

  return (
    <button
      type="button"
      onClick={() => void toggle()}
      disabled={busy}
      aria-pressed={following}
      className={`group inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition disabled:opacity-50 ${height} ${
        following
          ? "border border-line-strong bg-surface text-ink-soft hover:border-danger hover:text-danger"
          : "btn-primary"
      }`}
    >
      <Icon name={following ? "check" : "follow"} size={16} />
      {following ? (
        <>
          <span className="group-hover:hidden">已关注</span>
          <span className="hidden group-hover:inline">取消关注</span>
        </>
      ) : (
        "关注"
      )}
    </button>
  );
}

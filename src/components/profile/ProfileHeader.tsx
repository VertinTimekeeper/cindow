"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { FollowButton } from "@/components/FollowButton";
import { StatusPill } from "@/components/ui/StatusPill";
import { MediaImage } from "@/components/ui/MediaImage";
import { formatCount } from "@/lib/format";

export type ProfileSnapshot = {
  username: string;
  displayName: string;
  avatarUrl: string | null;
  bio: string | null;
  isSelf: boolean;
  isFollowing: boolean;
  counts: { videos: number; followers: number; following: number };
};

/**
 * 个人主页身份区：横幅 132px + 80px 印章头像 + 昵称 + 数据条 + 关注按钮。
 * 首屏由服务端给快照，挂载后再读一次 /api/users/[username] 校正（关注态以接口为准）。
 */
export function ProfileHeader({ initial }: { initial: ProfileSnapshot }) {
  const [profile, setProfile] = useState(initial);

  useEffect(() => {
    let cancelled = false;
    void fetch(`/api/users/${encodeURIComponent(initial.username)}`, { cache: "no-store" })
      .then(async (res) => (res.ok ? ((await res.json()) as { user: ProfileSnapshot }).user : null))
      .then((user) => {
        if (!cancelled && user) setProfile(user);
      })
      .catch(() => {
        /* 保留服务端快照 */
      });
    return () => {
      cancelled = true;
    };
  }, [initial.username]);

  return (
    <div>
      <div
        className="relative h-[108px] overflow-hidden rounded-[var(--radius-card)] border border-line sm:h-[132px]"
        style={{ backgroundImage: "var(--grad-banner)" }}
      >
        {/* 窗棂：18% 透明度的细格，只做横幅装饰，不承载文字 */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-[0.18]"
          style={{
            backgroundImage:
              "linear-gradient(90deg, var(--color-gold) 1px, transparent 1px), linear-gradient(0deg, var(--color-gold) 1px, transparent 1px)",
            backgroundSize: "34px 34px",
          }}
        />
      </div>

      <div className="-mt-10 flex flex-wrap items-end gap-4 px-2">
        <span className="inline-flex h-20 w-20 items-center justify-center overflow-hidden rounded-xl border-2 border-surface bg-accent-soft text-2xl font-medium text-accent-strong ring-1 ring-gold">
          {profile.avatarUrl ? (
            // 1:1 头像走统一图片组件；加载失败回退到昵称首字
            <MediaImage
              src={profile.avatarUrl}
              alt={`${profile.displayName} 的头像`}
              ratio="square"
              className="h-full w-full"
              fallback={profile.displayName.slice(0, 1)}
            />
          ) : (
            profile.displayName.slice(0, 1)
          )}
        </span>

        <div className="min-w-0 flex-1 pb-1">
          <h1 className="truncate text-2xl font-semibold text-ink">{profile.displayName}</h1>
          <p className="mt-0.5 text-xs text-muted">@{profile.username}</p>
        </div>

        <div className="pb-1">
          {profile.isSelf ? (
            <Link
              href="/settings/profile"
              className="inline-flex h-10 items-center rounded-md border border-line-strong bg-surface px-4 text-sm text-ink-soft transition hover:border-accent hover:text-accent max-sm:min-h-11"
            >
              编辑资料
            </Link>
          ) : (
            <div className="flex items-center gap-2">
              <FollowButton
                username={profile.username}
                initialFollowing={profile.isFollowing}
                onCountChange={(followers) =>
                  setProfile((prev) => ({ ...prev, counts: { ...prev.counts, followers } }))
                }
              />
              {profile.isFollowing && <StatusPill tone="success">已关注</StatusPill>}
            </div>
          )}
        </div>
      </div>

      <p className="mt-3 max-w-[560px] text-sm leading-[22px] text-ink-soft">
        {profile.bio || "这个人还没有写简介。"}
      </p>

      <div className="mt-4 flex flex-wrap gap-6 border-y border-line py-3">
        <Stat label="作品" value={profile.counts.videos} />
        <Stat label="粉丝" value={profile.counts.followers} />
        <Stat label="关注" value={profile.counts.following} />
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number | null }) {
  return (
    <span className="flex items-baseline gap-1">
      {/* 未知计数显示 —，不显示 0 */}
      <span className="text-sm font-medium tabular-nums text-ink">
        {value === null ? "—" : formatCount(value)}
      </span>
      <span className="text-2xs text-muted">{label}</span>
    </span>
  );
}

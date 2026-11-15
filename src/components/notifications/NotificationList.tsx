"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Avatar } from "@/components/ui/Avatar";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { InlineNotice } from "@/components/ui/InlineNotice";
import { RowListSkeleton } from "@/components/ui/Skeleton";
import { timeAgo } from "@/lib/format";

/** 与 /api/notifications 返回的形状保持一致（日期在 JSON 里是 ISO 字符串） */
export type NotificationItemView = {
  id: string;
  type: "LIKE" | "COMMENT" | "FOLLOW";
  createdAt: string;
  readAt: string | null;
  actor: { username: string; displayName: string; avatarUrl: string | null; isDeleted: boolean };
  video: { id: string; title: string } | null;
  comment: { id: string; snippet: string; isReply: boolean } | null;
  href: string | null;
  targetAvailable: boolean;
};

type Page = {
  items: NotificationItemView[];
  nextCursor: string | null;
  unreadCount: number;
};

const LIMIT = 20;

function Message({ item }: { item: NotificationItemView }) {
  const actor = item.actor.displayName;
  const title = item.video ? `《${item.video.title}》` : "你的视频";

  if (item.type === "FOLLOW") {
    return (
      <>
        <strong className="font-medium text-ink">{actor}</strong> 关注了你
      </>
    );
  }

  if (item.type === "LIKE") {
    return (
      <>
        <strong className="font-medium text-ink">{actor}</strong> 赞了你的视频 {title}
      </>
    );
  }

  return (
    <>
      <strong className="font-medium text-ink">{actor}</strong>
      {item.comment?.isReply ? " 回复了你的评论：" : " 评论了你的视频 "}
      {item.comment?.isReply ? null : title}
      {item.comment?.snippet ? (
        <span className="text-ink-soft">「{item.comment.snippet}」</span>
      ) : null}
    </>
  );
}

function rowClass(unread: boolean): string {
  return [
    "flex items-start gap-3 rounded-[var(--radius-card)] border p-3 transition",
    unread
      ? "border-accent/40 bg-accent-soft/40 hover:border-accent"
      : "border-line bg-surface hover:border-line-strong",
  ].join(" ");
}

export function NotificationList() {
  const router = useRouter();
  const [items, setItems] = useState<NotificationItemView[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [phase, setPhase] = useState<"loading" | "idle" | "error">("loading");
  const [loadingMore, setLoadingMore] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const [actionFailed, setActionFailed] = useState(false);
  const [announce, setAnnounce] = useState("");
  const announceTimer = useRef<number | null>(null);

  /**
   * 同一文案连续出现时（例如失败后原地重试仍失败），React 不会改动文本节点，
   * live region 没有变化就不会二次播报；先清空再写入，保证每次都有一次真实变更。
   */
  const announceNow = useCallback((message: string) => {
    if (announceTimer.current !== null) window.clearTimeout(announceTimer.current);
    setAnnounce("");
    announceTimer.current = window.setTimeout(() => {
      announceTimer.current = null;
      setAnnounce(message);
    }, 50);
  }, []);

  useEffect(
    () => () => {
      if (announceTimer.current !== null) window.clearTimeout(announceTimer.current);
    },
    [],
  );

  const load = useCallback(async (next: string | null, append: boolean) => {
    if (append) setLoadingMore(true);
    else setPhase("loading");

    try {
      const params = new URLSearchParams({ limit: String(LIMIT) });
      if (next) params.set("cursor", next);
      const res = await fetch(`/api/notifications?${params.toString()}`, { cache: "no-store" });
      if (!res.ok) throw new Error("notifications failed");
      const data = (await res.json()) as Page;

      setItems((prev) => (append ? [...prev, ...data.items] : data.items));
      setCursor(data.nextCursor);
      setUnreadCount(data.unreadCount);
      setPhase("idle");
    } catch {
      // 加载失败与「确实没有通知」必须分开：失败给重试，不显示空态
      if (!append) setPhase("error");
    } finally {
      setLoadingMore(false);
    }
  }, []);

  useEffect(() => {
    void load(null, false);
  }, [load]);

  /**
   * 打开单条时顺手标已读：乐观更新，失败要回滚未读点并给出可见提示
   * （ui-spec §3.9：不做静默失败）。跳转本身不被失败阻断。
   */
  async function markRead(id: string) {
    const wasUnread = items.some((item) => item.id === id && !item.readAt);
    setActionFailed(false);
    setItems((prev) =>
      prev.map((item) => (item.id === id && !item.readAt ? { ...item, readAt: new Date().toISOString() } : item)),
    );
    if (wasUnread) setUnreadCount((count) => Math.max(0, count - 1));

    try {
      const res = await fetch(`/api/notifications/${encodeURIComponent(id)}`, {
        method: "PATCH",
        keepalive: true,
      });
      if (!res.ok) throw new Error("mark read failed");
      router.refresh();
    } catch {
      // 回滚乐观更新：失败时不能把未读点留在界面上
      if (wasUnread) {
        setItems((prev) => prev.map((item) => (item.id === id ? { ...item, readAt: null } : item)));
        setUnreadCount((count) => count + 1);
      }
      setActionFailed(true);
      announceNow("标记已读失败，请重试");
    }
  }

  async function markAllRead() {
    if (unreadCount === 0) return;
    const marked = unreadCount;
    setMarkingAll(true);
    setActionFailed(false);
    try {
      const res = await fetch("/api/notifications/read-all", { method: "POST" });
      if (!res.ok) throw new Error("read all failed");
      const now = new Date().toISOString();
      setItems((prev) => prev.map((item) => (item.readAt ? item : { ...item, readAt: now })));
      setUnreadCount(0);
      announceNow(`已将 ${marked} 条通知标为已读`);
      router.refresh();
    } catch {
      // 失败保留原未读状态，交给用户重试
      setActionFailed(true);
      announceNow("标记已读失败，请重试");
    } finally {
      setMarkingAll(false);
    }
  }

  if (phase === "loading") return <RowListSkeleton count={5} />;

  if (phase === "error") {
    return (
      <div
        role="alert"
        className="rounded-[var(--radius-card)] border border-danger/30 bg-danger-soft px-4 py-6 text-center text-sm text-danger"
      >
        通知加载失败。
        <button type="button" onClick={() => void load(null, false)} className="ml-1 underline">
          重试
        </button>
      </div>
    );
  }

  return (
    <div>
      <p className="sr-only" role="status" aria-live="polite">
        {announce}
      </p>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted">
          {unreadCount > 0 ? (
            <>
              有 <span className="tabular-nums text-accent">{unreadCount}</span> 条未读
            </>
          ) : (
            "全部已读"
          )}
        </p>
        <Button size="sm" onClick={() => void markAllRead()} disabled={unreadCount === 0 || markingAll}>
          {markingAll ? "处理中…" : "全部标为已读"}
        </Button>
      </div>

      {actionFailed && (
        <div className="mb-4">
          <InlineNotice tone="danger">操作失败，请重试</InlineNotice>
        </div>
      )}

      {items.length === 0 ? (
        <EmptyState
          title="暂无通知"
          hint="别人赞了你的视频、评论或回复你、关注你时，消息会出现在这里。"
        />
      ) : (
        <ul className="space-y-2.5">
          {items.map((item) => {
            const unread = !item.readAt;
            const body = (
              <>
                <Avatar name={item.actor.displayName} src={item.actor.avatarUrl} size={32} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm leading-relaxed text-ink-soft">
                    <Message item={item} />
                    {!item.targetAvailable && (
                      <span className="ml-1 text-xs text-muted">（内容已删除）</span>
                    )}
                  </p>
                  <p className="mt-1 flex items-center gap-2 text-xs text-muted">
                    <span>{timeAgo(item.createdAt)}</span>
                    {unread && (
                      <span className="inline-flex items-center gap-1 text-accent">
                        <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden="true" />
                        未读
                      </span>
                    )}
                  </p>
                </div>
              </>
            );

            return (
              <li key={item.id} className={rowClass(unread)}>
                {item.href ? (
                  <Link
                    href={item.href}
                    onClick={() => {
                      if (unread) void markRead(item.id);
                    }}
                    className="flex w-full min-w-0 items-start gap-3"
                  >
                    {body}
                  </Link>
                ) : unread ? (
                  // 目标已删除时没有可跳转的链接，但「标为已读」仍要能用键盘触发
                  <button
                    type="button"
                    onClick={() => void markRead(item.id)}
                    className="flex w-full min-w-0 cursor-pointer items-start gap-3 text-left"
                  >
                    {body}
                  </button>
                ) : (
                  <div className="flex w-full min-w-0 items-start gap-3">{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {cursor && (
        <div className="mt-6 text-center">
          <Button onClick={() => void load(cursor, true)} disabled={loadingMore}>
            {loadingMore ? "加载中…" : "加载更多"}
          </Button>
        </div>
      )}
    </div>
  );
}

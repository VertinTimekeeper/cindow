"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { apiErrorMessage } from "@/lib/errors";
import { timeAgo } from "@/lib/format";

export type CommentReply = {
  id: string;
  content: string;
  createdAt: string;
  isDeleted: boolean;
  canDelete: boolean;
  user: { username: string; displayName: string };
};

export type CommentNode = CommentReply & {
  replies: CommentReply[];
  /** 还有未加载的回复，展示「查看更多回复」 */
  replyHasMore: boolean;
  /** 继续取回复的游标，由后端返回、前端原样回传 */
  replyCursor: string | null;
};

const DELETED_TEXT = "该评论已删除";

/** 追加回复时按 id 去重：自己刚发的回复可能同时出现在下一页里 */
function mergeReplies(current: CommentReply[], incoming: CommentReply[]): CommentReply[] {
  const seen = new Set(current.map((reply) => reply.id));
  return [...current, ...incoming.filter((reply) => !seen.has(reply.id))];
}

function markDeleted<T extends CommentReply>(comment: T): T {
  return {
    ...comment,
    content: DELETED_TEXT,
    isDeleted: true,
    canDelete: false,
    user: { username: "", displayName: "已删除" },
  };
}

function Avatar({ name }: { name: string }) {
  return (
    // 头像只是昵称的视觉重复，交给旁边的用户名承载可访问名称
    <span
      aria-hidden="true"
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent-soft text-xs font-medium text-accent"
    >
      {name.slice(0, 1)}
    </span>
  );
}

type DeleteMode = "hard" | "tombstone" | "already";

export function CommentSection({
  videoId,
  initial,
  canComment,
}: {
  videoId: string;
  initial: CommentNode[];
  canComment: boolean;
}) {
  const [items, setItems] = useState<CommentNode[]>(initial);
  const [text, setText] = useState("");
  const [replyTo, setReplyTo] = useState<{ id: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // 二次确认与失败提示都落在被操作的那条评论上，不静默失败
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<{ id: string; message: string } | null>(null);
  // 回复分页：只对正在加载的那一条根评论展示 loading，失败提示也落在它身上
  const [loadingRepliesId, setLoadingRepliesId] = useState<string | null>(null);
  const [replyError, setReplyError] = useState<{ id: string; message: string } | null>(null);
  const confirmRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const deleteRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const prevConfirmingId = useRef<string | null>(null);

  // 点「删除」后原按钮会被确认行替换，焦点必须跟着走，取消时再还回去
  useEffect(() => {
    if (confirmingId) {
      confirmRefs.current[confirmingId]?.focus();
    } else if (prevConfirmingId.current) {
      deleteRefs.current[prevConfirmingId.current]?.focus();
    }
    prevConfirmingId.current = confirmingId;
  }, [confirmingId]);

  async function submit() {
    const content = text.trim();
    if (!content) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/comments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ videoId, content, parentId: replyTo?.id }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(apiErrorMessage(data, "发送失败"));
        return;
      }

      const created = data.item as {
        id: string;
        content: string;
        createdAt: string;
        user: { username: string; displayName: string };
      };

      if (replyTo) {
        setItems((prev) =>
          prev.map((c) =>
            c.id === replyTo.id
              ? {
                  ...c,
                  replies: [
                    ...c.replies,
                    { ...created, isDeleted: false, canDelete: true },
                  ],
                }
              : c,
          ),
        );
        setReplyTo(null);
      } else {
        setItems((prev) => [
          { ...created, isDeleted: false, canDelete: true, replies: [], replyHasMore: false, replyCursor: null },
          ...prev,
        ]);
      }
      setText("");
    } catch {
      setError("网络异常，稍后再试");
    } finally {
      setBusy(false);
    }
  }

  /** 按游标追加某条根评论下的回复；后端只返回一段，绝不整棵带回 */
  async function loadMoreReplies(rootId: string) {
    setLoadingRepliesId(rootId);
    setReplyError(null);
    try {
      const root = items.find((comment) => comment.id === rootId);
      const params = new URLSearchParams({ videoId, parentId: rootId });
      if (root?.replyCursor) params.set("cursor", root.replyCursor);

      const res = await fetch(`/api/comments?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) {
        setReplyError({ id: rootId, message: apiErrorMessage(data, "加载回复失败，请稍后重试") });
        return;
      }

      const incoming = (Array.isArray(data.items) ? data.items : []) as CommentReply[];
      const nextCursor = typeof data.nextCursor === "string" ? data.nextCursor : null;
      setItems((prev) =>
        prev.map((comment) =>
          comment.id === rootId
            ? {
                ...comment,
                replies: mergeReplies(comment.replies, incoming),
                replyHasMore: nextCursor !== null,
                replyCursor: nextCursor,
              }
            : comment,
        ),
      );
    } catch {
      setReplyError({ id: rootId, message: "网络异常，请稍后再试" });
    } finally {
      setLoadingRepliesId(null);
    }
  }

  /** 只按后端返回的 mode 改本地状态，请求失败时不动列表 */
  function applyDeleted(id: string, mode: DeleteMode) {
    setItems((prev) =>
      prev.flatMap((comment) => {
        if (comment.id === id) {
          if (mode === "tombstone") return [markDeleted(comment)];
          // already：后端此前已删；有可见子回复就保留占位，否则整条移除（与后端规则一致）
          if (mode === "already") return comment.replies.length > 0 ? [markDeleted(comment)] : [];
          return [];
        }

        const hitReply = comment.replies.some((reply) => reply.id === id);
        if (!hitReply) return [comment];

        return [
          {
            ...comment,
            replies:
              mode === "tombstone"
                ? comment.replies.map((reply) => (reply.id === id ? markDeleted(reply) : reply))
                : comment.replies.filter((reply) => reply.id !== id),
          },
        ];
      }),
    );
    if (replyTo?.id === id) setReplyTo(null);
  }

  async function removeComment(id: string) {
    setDeletingId(id);
    setDeleteError(null);
    try {
      const res = await fetch(`/api/comments/${encodeURIComponent(id)}`, { method: "DELETE" });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setDeleteError({ id, message: apiErrorMessage(data, "删除失败，请稍后重试") });
        return;
      }

      const mode: DeleteMode =
        data?.mode === "tombstone" || data?.mode === "already" ? data.mode : "hard";
      applyDeleted(id, mode);
      setConfirmingId(null);
      // 删除成功后这一行（或它的删除按钮）会消失，焦点回到评论区标题而不是掉到 body
      headingRef.current?.focus();
    } catch {
      setDeleteError({ id, message: "网络异常，请稍后再试" });
    } finally {
      setDeletingId(null);
    }
  }

  function deleteActions(id: string, authorName: string, className = "") {
    if (confirmingId === id) {
      return (
        <span className={`mt-1 flex flex-wrap items-center gap-1 text-xs ${className}`}>
          <span className="text-danger">确认删除这条评论？</span>
          <button
            type="button"
            ref={(node) => {
              confirmRefs.current[id] = node;
            }}
            onClick={() => removeComment(id)}
            disabled={deletingId === id}
            aria-label={`确认删除 ${authorName} 的评论`}
            className="inline-flex min-h-11 items-center px-1 font-medium text-danger disabled:opacity-50"
          >
            {deletingId === id ? "删除中…" : "确认删除"}
          </button>
          <button
            type="button"
            onClick={() => setConfirmingId(null)}
            disabled={deletingId === id}
            className="inline-flex min-h-11 items-center px-1 text-muted hover:text-ink disabled:opacity-50"
          >
            取消
          </button>
        </span>
      );
    }

    return (
      <button
        type="button"
        ref={(node) => {
          deleteRefs.current[id] = node;
        }}
        onClick={() => {
          setDeleteError(null);
          setConfirmingId(id);
        }}
        aria-label={`删除 ${authorName} 的评论`}
        className={`mt-1 inline-flex min-h-11 items-center text-xs text-muted hover:text-danger ${className}`}
      >
        删除
      </button>
    );
  }

  const deleteErrorNode = (id: string) =>
    deleteError?.id === id ? (
      <p role="alert" className="mt-1 text-xs text-danger">
        {deleteError.message}
      </p>
    ) : null;

  return (
    <section className="mt-8">
      <h2 ref={headingRef} tabIndex={-1} className="text-base font-semibold">评论 · {items.length === 0 ? "还没有评论" : `${items.length} 条`}</h2>

      {canComment ? (
        <div className="mt-3 rounded-[var(--radius-card)] border border-line bg-surface p-3">
          {replyTo && (
            <p className="mb-2 flex items-center gap-2 text-xs text-muted">
              回复 @{replyTo.name}
              <button type="button" className="inline-flex min-h-11 items-center px-1 text-accent" onClick={() => setReplyTo(null)}>
                取消
              </button>
            </p>
          )}
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={500}
            rows={3}
            placeholder="说点什么…"
            aria-label={replyTo ? `回复 @${replyTo.name}` : "评论内容"}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? "comment-error" : undefined}
            className="w-full resize-none bg-transparent text-sm outline-none placeholder:text-faint"
          />
          {error && (
            <p id="comment-error" role="alert" className="mt-1 text-xs text-danger">
              {error}
            </p>
          )}
          <div className="flex items-center justify-between">
            <span className="text-xs text-muted">{text.length}/500</span>
            <button
              type="button"
              onClick={submit}
              disabled={busy || !text.trim()}
              className="btn-primary h-11 rounded-md px-4 text-xs transition disabled:opacity-40"
            >
              {busy ? "发送中" : "发布"}
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-3 rounded-[var(--radius-card)] border border-dashed border-line-strong bg-surface/60 px-4 py-5 text-center text-sm text-muted">
          <Link href={`/login?next=/watch/${videoId}`} className="text-accent underline underline-offset-2">
            登录
          </Link>
          后参与评论
        </div>
      )}

      <ul className="mt-5 space-y-5">
        {items.map((comment) => (
          <li key={comment.id}>
            <div className="flex gap-3">
              <Avatar name={comment.user.displayName} />
              <div className="min-w-0 flex-1">
                <p className="flex items-baseline gap-2 text-xs">
                  <span className="font-medium text-ink-soft">{comment.user.displayName}</span>
                  <span className="text-faint">{timeAgo(comment.createdAt)}</span>
                </p>
                <p
                  className={`mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed ${
                    comment.isDeleted ? "text-muted" : "text-ink"
                  }`}
                >
                  {comment.content}
                </p>
                {!comment.isDeleted && (
                  <div className="flex flex-wrap items-center gap-x-2">
                    {canComment && (
                      <button
                        type="button"
                        onClick={() => setReplyTo({ id: comment.id, name: comment.user.displayName })}
                        aria-label={`回复 ${comment.user.displayName}`}
                        className="mt-1 inline-flex min-h-11 items-center text-xs text-muted hover:text-accent"
                      >
                        回复
                      </button>
                    )}
                    {comment.canDelete && deleteActions(comment.id, comment.user.displayName)}
                  </div>
                )}
                {deleteErrorNode(comment.id)}

                {comment.replies.length > 0 && (
                  <ul className="mt-3 space-y-3 border-l border-line pl-3">
                    {comment.replies.map((reply) => (
                      <li key={reply.id} className="flex gap-2.5">
                        <Avatar name={reply.user.displayName} />
                        <div className="min-w-0">
                          <p className="flex items-baseline gap-2 text-xs">
                            <span className="font-medium text-ink-soft">{reply.user.displayName}</span>
                            <span className="text-faint">{timeAgo(reply.createdAt)}</span>
                          </p>
                          <p
                            className={`mt-0.5 whitespace-pre-wrap break-words text-sm ${
                              reply.isDeleted ? "text-muted" : "text-ink"
                            }`}
                          >
                            {reply.content}
                          </p>
                          {!reply.isDeleted && reply.canDelete && deleteActions(reply.id, reply.user.displayName)}
                          {deleteErrorNode(reply.id)}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
                {comment.replyHasMore && (
                  <button
                    type="button"
                    onClick={() => loadMoreReplies(comment.id)}
                    disabled={loadingRepliesId === comment.id}
                    aria-label={`查看更多 ${comment.user.displayName} 评论下的回复`}
                    className="mt-2 inline-flex min-h-11 items-center text-xs text-accent disabled:opacity-50"
                  >
                    {loadingRepliesId === comment.id ? "加载中…" : "查看更多回复"}
                  </button>
                )}
                {replyError?.id === comment.id && (
                  <p role="alert" className="mt-1 text-xs text-danger">
                    {replyError.message}
                  </p>
                )}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

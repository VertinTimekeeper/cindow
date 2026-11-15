"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { apiErrorMessage } from "@/lib/errors";

type Job = { status: string; progress: number; attempts: number; lastError: string | null };

/** 3 秒一轮；连续 5 次网络错误就停，避免后台标签页持续打接口 */
const POLL_MS = 3000;
const POLL_MAX_FAILURES = 5;

/**
 * 单稿数据页的转码进度面板。
 * 只轮询 /api/videos/[id]/transcode（作者本人可读），完成后刷新页面让统计重新取数；
 * 失败时展示 job.lastError，并允许走服务端队列重新入队。
 */
export function TranscodeProgress({
  videoId,
  initial,
  canRetry = true,
}: {
  videoId: string;
  initial: Job | null;
  /** 审核未通过的稿件不允许靠重转恢复，页面不显示重试入口 */
  canRetry?: boolean;
}) {
  const router = useRouter();
  const [job, setJob] = useState<Job | null>(initial);
  const [message, setMessage] = useState("");
  const [retrying, setRetrying] = useState(false);

  const polling = job?.status === "pending" || job?.status === "processing";

  useEffect(() => {
    if (!polling) return;

    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let controller: AbortController | null = null;
    let failures = 0;

    const stop = () => {
      disposed = true;
      if (timer !== null) clearTimeout(timer);
      controller?.abort();
      controller = null;
    };

    async function poll() {
      timer = null;
      if (disposed || document.visibilityState === "hidden") return;
      controller = new AbortController();
      try {
        const response = await fetch(`/api/videos/${videoId}/transcode`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (disposed) return;
        if (response.status === 401 || response.status === 403 || response.status === 404) {
          setMessage("拿不到这次转码任务的状态，只显示页面打开时的快照。");
          stop();
          return;
        }
        if (!response.ok) throw new Error(`转码进度接口返回 ${response.status}`);

        const data = (await response.json().catch(() => null)) as
          | { job?: { status?: unknown; progress?: unknown; attempts?: unknown; error?: unknown } }
          | null;
        const next = data?.job;
        if (!next || typeof next.status !== "string") {
          setMessage("转码进度不可用，只显示页面打开时的快照。");
          stop();
          return;
        }

        failures = 0;
        setMessage("");
        const nextJob: Job = {
          status: next.status,
          progress: typeof next.progress === "number" ? Math.max(0, Math.min(100, next.progress)) : 0,
          attempts: typeof next.attempts === "number" ? next.attempts : 0,
          lastError: typeof next.error === "string" ? next.error : null,
        };
        setJob(nextJob);

        if (nextJob.status === "done") {
          stop();
          router.refresh();
          return;
        }
        if (nextJob.status === "failed") {
          stop();
          return;
        }
        timer = setTimeout(() => void poll(), POLL_MS);
      } catch (error) {
        if (disposed) return;
        if (error instanceof Error && error.name === "AbortError") return;
        failures += 1;
        if (failures >= POLL_MAX_FAILURES) {
          setMessage("进度接口连续失败，已停止自动刷新；可以稍后手动刷新页面。");
          stop();
          return;
        }
        timer = setTimeout(() => void poll(), POLL_MS);
      }
    }

    function onVisibilityChange() {
      if (document.visibilityState === "hidden") {
        if (timer !== null) clearTimeout(timer);
        timer = null;
        controller?.abort();
        controller = null;
        return;
      }
      if (!disposed && timer === null) void poll();
    }

    document.addEventListener("visibilitychange", onVisibilityChange);
    void poll();

    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      stop();
    };
  }, [polling, videoId, router]);

  async function retry() {
    if (retrying) return;
    setRetrying(true);
    setMessage("");
    try {
      const response = await fetch(`/api/videos/${videoId}/transcode`, { method: "POST" });
      const data = (await response.json().catch(() => null)) as
        | { job?: { status?: string }; error?: { message?: string } }
        | null;
      if (!response.ok) {
        setMessage(apiErrorMessage(data, "重新入队失败，请稍后再试"));
        return;
      }
      setJob({
        status: typeof data?.job?.status === "string" ? data.job.status : "pending",
        progress: 0,
        attempts: 0,
        lastError: null,
      });
      setMessage("已重新加入转码队列…");
    } catch {
      setMessage("网络中断，重新入队失败");
    } finally {
      setRetrying(false);
    }
  }

  const statusText =
    job?.status === "done"
      ? "转码完成"
      : job?.status === "failed"
        ? "转码失败"
        : job?.status === "processing"
          ? "转码中"
          : job?.status === "pending"
            ? "已入队"
            : "等待 worker 领取";

  return (
    <div className="rounded-[var(--radius-card)] border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">转码任务</h3>
        <span className="text-xs text-muted">
          {statusText}
          {job && job.attempts > 0 ? ` · 第 ${job.attempts} 次尝试` : ""}
        </span>
      </div>

      <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-line">
        {job && (job.status === "processing" || job.status === "pending") ? (
          <div
            className="progress-fill h-full rounded-full transition-all"
            style={{ width: `${job.progress}%` }}
          />
        ) : (
          <div
            className={`h-full rounded-full ${job?.status === "failed" ? "bg-danger" : "progress-fill"}`}
            style={{ width: job?.status === "done" ? "100%" : "0%" }}
          />
        )}
      </div>

      {job && (job.status === "processing" || job.status === "pending") && (
        <p className="mt-1.5 text-xs tabular-nums text-muted">进度 {job.progress}%</p>
      )}

      {job?.lastError && (
        <p className="mt-2 rounded-md bg-danger/10 px-2.5 py-2 text-xs leading-relaxed text-danger">
          失败原因：{job.lastError}
        </p>
      )}

      {message && <p className="mt-2 text-xs text-muted">{message}</p>}

      {job?.status === "failed" && canRetry && (
        <button
          type="button"
          onClick={retry}
          disabled={retrying}
          className="mt-3 h-9 rounded-md border border-line-strong bg-surface px-3 text-xs text-ink-soft transition hover:border-accent hover:text-accent disabled:opacity-50"
        >
          {retrying ? "重新入队中…" : "重试转码"}
        </button>
      )}
    </div>
  );
}

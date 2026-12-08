"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useEffect, useRef } from "react";
import { apiErrorMessage } from "@/lib/errors";
import {
  CHUNK_BYTES,
  ChunkError,
  MAX_FILE_BYTES,
  clearResume,
  isRetryable,
  probeUploadStatus,
  readResume,
  writeResume,
} from "./upload/chunk";

type Category = { id: string; name: string };

/** progress 为 null 表示还没拿到真实数值，此时只显示状态、不显示百分比 */
type JobState = { status: string; progress: number | null; attempts: number; error: string | null };

type Phase = "idle" | "uploading" | "transcoding" | "done" | "error";
/** 失败来源：上传失败可以复用同一个文件；转码失败走服务端队列重试 */
type FailureSource = "upload" | "transcode";

/** 转码中的视频 id 落 localStorage：刷新或重新进入后能接上进度，而不是当成失败 */
const PENDING_KEY = "cindow.pendingUpload";

/** 2.5 秒起步；连续两次没有变化就放宽，最多 10 秒 */
const POLL_BASE_MS = 2500;
const POLL_MAX_MS = 10000;
/** 连续网络错误到第 5 次就停止轮询，回退成状态文案 */
const POLL_MAX_FAILURES = 5;
/** 单片失败最多重试 3 次；4xx 与 507/429 不重试 */
const MAX_RETRY = 3;

/** 单片上传：XHR 才能拿到上传字节进度，fetch 拿不到 */
function sendChunk(
  file: File,
  uploadId: string,
  totalChunks: number,
  index: number,
  onLoaded: (loaded: number) => void,
): Promise<void> {
  const start = index * CHUNK_BYTES;
  const end = Math.min(file.size, start + CHUNK_BYTES);
  const blob = file.slice(start, end);

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/upload/chunk");
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.setRequestHeader("X-Upload-Id", uploadId);
    xhr.setRequestHeader("X-Chunk-Index", String(index));
    // 服务端按 ceil(fileSize / 8MB) 校验这个值，不能自己取整
    xhr.setRequestHeader("X-Total-Chunks", String(totalChunks));
    xhr.setRequestHeader("X-File-Size", String(file.size));

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onLoaded(event.loaded);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
        return;
      }
      let message = `第 ${index + 1} 片上传失败（HTTP ${xhr.status}）`;
      try {
        message = apiErrorMessage(JSON.parse(xhr.responseText), message);
      } catch {
        // 响应不是 JSON：保留默认文案
      }
      reject(new ChunkError(message, xhr.status, isRetryable(xhr.status)));
    };
    xhr.onerror = () => reject(new ChunkError("网络中断，分片没有送达", 0, true));
    xhr.send(blob);
  });
}

function readPending(): string | null {
  try {
    const raw = localStorage.getItem(PENDING_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { videoId?: unknown };
    return typeof parsed.videoId === "string" ? parsed.videoId : null;
  } catch {
    return null;
  }
}

export function UploadForm({ categories }: { categories: Category[] }) {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [categoryId, setCategoryId] = useState(categories[0]?.id ?? "");
  const [tags, setTags] = useState("");
  const [uploadProgress, setUploadProgress] = useState(0);
  const [phase, setPhase] = useState<Phase>("idle");
  const [failureSource, setFailureSource] = useState<FailureSource>("upload");
  const [message, setMessage] = useState("");
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [job, setJob] = useState<JobState | null>(null);
  /** 接口不可用（401/403/404 或连续网络错误）：界面回退到状态文案 */
  const [jobUnavailable, setJobUnavailable] = useState(false);
  const [retrying, setRetrying] = useState(false);
  // 连点「发布」或按回车可能在上一次状态渲染前再次触发 submit，用同步标记挡住
  const submittingRef = useRef(false);

  const inputClass =
    "h-11 w-full rounded-lg border border-line bg-surface px-3 text-sm outline-none transition focus:border-accent";

  function pickFile(f: File | null) {
    setFile(f);
    // 完成后重新选文件视为开始下一次投稿，否则按钮会一直停在「已发布」的禁用态
    if (f && (phase === "done" || phase === "error")) {
      setPhase("idle");
      setMessage("");
      setJob(null);
      setJobUnavailable(false);
      setCreatedId(null);
    }
    if (f && !title) setTitle(f.name.replace(/\.[^.]+$/, "").slice(0, 120));
  }

  /** 刷新后接着轮询上一次没转完的投稿 */
  useEffect(() => {
    const videoId = readPending();
    if (!videoId) return;
    setCreatedId(videoId);
    setFailureSource("transcode");
    setPhase("transcoding");
    setMessage("上一次投稿还在转码，已接上进度…");
  }, []);

  /**
   * 转码进度轮询。只有「已拿到 videoId 且处于 transcoding」才启动。
   * 进度没变就逐步放宽间隔；页面切后台立即停，回到前台补一次；组件卸载清掉定时器与在途请求。
   */
  useEffect(() => {
    if (phase !== "transcoding" || !createdId) return;

    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let controller: AbortController | null = null;
    let inFlight = false;
    let delay = POLL_BASE_MS;
    let lastProgress: number | null = null;
    let unchanged = 0;
    let failures = 0;

    const clearTimer = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const stopPolling = () => {
      disposed = true;
      clearTimer();
      controller?.abort();
      controller = null;
    };

    const schedule = (ms: number) => {
      if (disposed) return;
      clearTimer();
      timer = setTimeout(() => void poll(), ms);
    };

    async function poll() {
      timer = null;
      if (disposed || inFlight) return;
      // 后台标签页不轮询；回到前台由 visibilitychange 立刻补一次
      if (document.visibilityState === "hidden") return;

      inFlight = true;
      controller = new AbortController();
      try {
        const response = await fetch(`/api/videos/${createdId}/transcode`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (disposed) return;

        // 未登录 / 不是作者 / 任务不存在：停止轮询，回退成状态文案，不编造进度
        if (response.status === 401 || response.status === 403 || response.status === 404) {
          setJobUnavailable(true);
          stopPolling();
          return;
        }
        if (!response.ok) throw new Error(`转码进度接口返回 ${response.status}`);

        const data = await response.json().catch(() => null);
        if (disposed) return;
        const next = data?.job;
        if (!next || typeof next.status !== "string") {
          setJobUnavailable(true);
          stopPolling();
          return;
        }

        failures = 0;
        setJobUnavailable(false);
        const status = next.status;
        const progress =
          typeof next.progress === "number" ? Math.max(0, Math.min(100, next.progress)) : null;
        setJob({
          status,
          progress,
          attempts: typeof next.attempts === "number" ? next.attempts : 0,
          error: typeof next.error === "string" ? next.error : null,
        });

        if (status === "done") {
          stopPolling();
          localStorage.removeItem(PENDING_KEY);
          setPhase("done");
          setMessage("转码完成，视频已发布");
          setFile(null);
          setTitle("");
          setDescription("");
          setTags("");
          router.refresh();
          return;
        }
        if (status === "failed") {
          stopPolling();
          localStorage.removeItem(PENDING_KEY);
          setFailureSource("transcode");
          setPhase("error");
          setMessage(
            typeof next.error === "string" && next.error.trim() ? next.error : "转码失败，请重试",
          );
          return;
        }

        // pending / processing：进度没变就逐步放宽，有变化立刻回到基础间隔
        if (progress === lastProgress) {
          unchanged += 1;
          if (unchanged >= 2) delay = Math.min(POLL_MAX_MS, Math.round(delay * 1.5));
        } else {
          unchanged = 0;
          delay = POLL_BASE_MS;
        }
        lastProgress = progress;
        schedule(delay);
      } catch (pollError) {
        if (disposed) return;
        if (pollError instanceof Error && pollError.name === "AbortError") return;
        failures += 1;
        if (failures >= POLL_MAX_FAILURES) {
          setJobUnavailable(true);
          stopPolling();
          return;
        }
        schedule(delay);
      } finally {
        inFlight = false;
      }
    }

    function onVisibilityChange() {
      if (document.visibilityState === "hidden") {
        clearTimer();
        controller?.abort();
        controller = null;
        return;
      }
      if (disposed || inFlight || timer !== null) return;
      delay = POLL_BASE_MS;
      void poll();
    }

    document.addEventListener("visibilitychange", onVisibilityChange);
    void poll();

    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      stopPolling();
    };
  }, [phase, createdId, router]);

  /** 上传阶段失败：清空本地状态，用同一个文件重新发一次 */
  const resetForUploadRetry = () => {
    setCreatedId(null);
    setJob(null);
    setJobUnavailable(false);
    setUploadProgress(0);
    setMessage("");
    setFailureSource("upload");
    setPhase("idle");
  };

  /** 转码失败：交给服务端队列重新入队，重试上限由队列控制，前端不计数 */
  async function retryTranscode() {
    if (!createdId || retrying) return;
    setRetrying(true);
    setMessage("");
    try {
      const response = await fetch(`/api/videos/${createdId}/transcode`, { method: "POST" });
      const data = (await response.json().catch(() => null)) as
        | { job?: { status?: string }; error?: { message?: string } }
        | null;
      if (!response.ok) {
        setMessage(apiErrorMessage(data, "重新入队失败，请稍后再试"));
        return;
      }
      setJob({
        status: typeof data?.job?.status === "string" ? data.job.status : "pending",
        progress: null,
        attempts: 0,
        error: null,
      });
      setJobUnavailable(false);
      setFailureSource("transcode");
      setPhase("transcoding");
      setMessage("已重新加入转码队列…");
      localStorage.setItem(PENDING_KEY, JSON.stringify({ videoId: createdId, at: Date.now() }));
    } catch {
      setMessage("网络中断，重新入队失败");
    } finally {
      setRetrying(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (submittingRef.current || busy) return;
    if (!file) {
      setMessage("请先选择视频文件");
      setPhase("error");
      setFailureSource("upload");
      return;
    }
    if (file.size <= 0) {
      setMessage("文件是空的");
      setPhase("error");
      setFailureSource("upload");
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setMessage("单文件上限 2GB");
      setPhase("error");
      setFailureSource("upload");
      return;
    }

    submittingRef.current = true;
    setPhase("uploading");
    setUploadProgress(0);
    setJob(null);
    setJobUnavailable(false);
    setMessage("");
    setCreatedId(null);
    setFailureSource("upload");

    const totalChunks = Math.ceil(file.size / CHUNK_BYTES);
    let uploadId = crypto.randomUUID();
    let remaining = Array.from({ length: totalChunks }, (_, index) => index);
    let sentBytes = 0;

    // 同一个文件在 24 小时内重新提交：先问服务端已收到哪些分片，只补缺失的
    const record = readResume(file);
    if (record && record.totalChunks === totalChunks) {
      const found = await probeUploadStatus(file, record.uploadId);
      if (found) {
        uploadId = record.uploadId;
        remaining = found.missing;
        sentBytes = found.receivedBytes;
      }
    }
    writeResume(file, { uploadId, totalChunks, fileSize: file.size, savedAt: Date.now() });
    setUploadProgress(Math.min(100, (sentBytes / file.size) * 100));

    // complete 失败时服务端会清理暂存分片，这个 uploadId 不能再续传
    let completing = false;
    try {
      while (remaining.length > 0) {
        const index = remaining[0];
        let attempt = 0;
        for (;;) {
          try {
            await sendChunk(file, uploadId, totalChunks, index, (loaded) => {
              const done = sentBytes + Math.min(loaded, CHUNK_BYTES);
              setUploadProgress(Math.min(100, (done / file.size) * 100));
            });
            break;
          } catch (chunkError) {
            const failure = chunkError as ChunkError;
            attempt += 1;
            if (failure.retryable && attempt < MAX_RETRY) {
              // 退避 0.8s / 1.6s，等网络缓过来；不用定时器伪造进度
              await new Promise((resolve) => setTimeout(resolve, 800 * attempt));
              continue;
            }
            throw failure;
          }
        }

        remaining.shift();
        sentBytes += Math.min(CHUNK_BYTES, file.size - index * CHUNK_BYTES);
        setUploadProgress(Math.min(100, (sentBytes / file.size) * 100));
        // 每成功一片刷新一次时间戳，避免长上传超过 24 小时窗口
        writeResume(file, { uploadId, totalChunks, fileSize: file.size, savedAt: Date.now() });
      }

      completing = true;
      const response = await fetch("/api/upload/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          uploadId,
          totalChunks,
          fileSize: file.size,
          filename: file.name,
          title,
          description,
          categoryId,
          tags,
        }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(apiErrorMessage(data, "合并分片失败，请重试"));
      }

      const videoId = data?.video?.id as string | undefined;
      // 合并已完成，续传记录没有意义
      clearResume(file);
      if (!videoId) {
        setPhase("error");
        setFailureSource("upload");
        setMessage("服务端没有返回视频 id");
        return;
      }

      // 交付成功 ≠ 已发布：先进入转码态，等 worker 真正完成
      setCreatedId(videoId);
      setPhase("transcoding");
      setJob({
        status: typeof data?.job?.status === "string" ? data.job.status : "pending",
        progress: null,
        attempts: 0,
        error: null,
      });
      setMessage("上传完成，已进入转码队列…");
      localStorage.setItem(PENDING_KEY, JSON.stringify({ videoId, at: Date.now() }));
    } catch (error) {
      if (completing) clearResume(file);
      setPhase("error");
      setFailureSource("upload");
      const reason = error instanceof Error && error.message ? error.message : "上传失败，请重试";
      // 未进入 complete 时续传记录仍在：提示用户重选同一文件可以接着传
      setMessage(completing ? reason : `${reason}（重新选择同一个文件可从已上传的分片继续）`);
    } finally {
      submittingRef.current = false;
    }
  }

  const busy = phase === "uploading" || phase === "transcoding";
  const jobProgress = job?.progress ?? null;
  const jobStatusLabel =
    job?.status === "pending" ? "已入队，等待转码…" : job?.status === "processing" ? "转码中…" : "正在查询转码状态…";
  const transcodingLabel = jobUnavailable
    ? "拿不到转码进度，只显示任务状态，不显示百分比"
    : job?.status === "pending"
      ? "已入队，等待转码…"
      : jobProgress !== null
        ? `转码中 ${jobProgress}%（生成封面与 720p/480p）`
        : jobStatusLabel;
  const attemptsNote =
    job && job.attempts > 1 && phase === "transcoding" ? `第 ${job.attempts} 次尝试` : null;
  // 只有拿到真实数值才给 aria-valuenow；排队中与接口不可用保持不确定态
  const progressValue =
    phase === "uploading"
      ? uploadProgress
      : jobProgress !== null && job?.status !== "pending"
        ? jobProgress
        : null;

  return (
    <form onSubmit={submit} className="rounded-[var(--radius-card)] border border-line bg-surface p-5">
      <h2 className="text-sm font-semibold">上传新视频</h2>

      <label className="mt-4 flex cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-line-strong bg-paper/60 px-4 py-8 text-center transition hover:border-accent focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/40">
        <input
          type="file"
          accept="video/mp4,video/webm,video/quicktime"
          className="sr-only"
          onChange={(e) => {
            const picked = e.target.files?.[0] ?? null;
            // 清空 input 的 value，否则发布成功后再选同一个文件不会触发 change
            e.target.value = "";
            pickFile(picked);
          }}
          disabled={busy}
        />
        <span className="text-sm text-ink-soft">{file ? file.name : "点击选择视频文件"}</span>
        <span className="text-xs text-faint">
          {file ? `${(file.size / 1024 / 1024).toFixed(1)} MB` : "支持 mp4 / webm / mov，8MB 分片上传，单文件上限 2GB"}
        </span>
      </label>

      <div className="mt-4 space-y-3">
        <label className="block">
          <span className="mb-1.5 block text-xs text-muted">标题</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} className={inputClass} required />
        </label>

        <label className="block">
          <span className="mb-1.5 block text-xs text-muted">简介</span>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={3}
            maxLength={5000}
            className="w-full resize-none rounded-lg border border-line bg-surface px-3 py-2 text-sm outline-none transition focus:border-accent"
          />
        </label>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1.5 block text-xs text-muted">分区</span>
            <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className={inputClass}>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs text-muted">标签（逗号分隔，最多 8 个）</span>
            <input value={tags} onChange={(e) => setTags(e.target.value)} className={inputClass} placeholder="vlog, 教程" />
          </label>
        </div>
      </div>

      {busy && (
        <div className="mt-4">
          <div
            role="progressbar"
            aria-label={phase === "uploading" ? "上传进度" : "转码进度"}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progressValue ?? undefined}
            aria-valuetext={progressValue === null ? transcodingLabel : `${progressValue}%`}
            className="h-1.5 w-full overflow-hidden rounded-full bg-line"
          >
            {phase === "uploading" ? (
              <div className="progress-fill h-full rounded-full transition-all" style={{ width: `${uploadProgress}%` }} />
            ) : jobProgress !== null && job?.status !== "pending" ? (
              <div className="progress-fill h-full rounded-full transition-all" style={{ width: `${jobProgress}%` }} />
            ) : (
              // 排队中或拿不到真实进度：只显示不确定态，不用定时器伪造百分比
              <div className="progress-fill h-full w-full rounded-full opacity-40" />
            )}
          </div>
          <p className="mt-1.5 text-xs text-muted">
            {phase === "uploading" ? `上传中 ${uploadProgress}%` : transcodingLabel}
          </p>
          {attemptsNote && <p className="mt-1 text-xs text-faint">{attemptsNote}</p>}
        </div>
      )}

      {message && (
        <p
          role={phase === "error" ? "alert" : "status"}
          className={`mt-3 text-xs ${phase === "error" ? "text-danger" : "text-accent"}`}
        >
          {message}
        </p>
      )}

      {phase === "error" && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {failureSource === "transcode" && createdId ? (
            <button
              type="button"
              onClick={retryTranscode}
              disabled={retrying}
              className="h-9 rounded-md border border-line-strong bg-surface px-3 text-xs text-ink-soft transition hover:border-accent hover:text-accent disabled:opacity-50"
            >
              {retrying ? "重新入队中…" : "重试转码"}
            </button>
          ) : (
            <button
              type="button"
              onClick={resetForUploadRetry}
              className="h-9 rounded-md border border-line-strong bg-surface px-3 text-xs text-ink-soft transition hover:border-accent hover:text-accent"
            >
              {file ? "重新发布（同一个文件）" : "重新选择文件后再发布"}
            </button>
          )}
          {createdId && (
            <Link href="/studio" className="text-xs text-muted hover:text-accent">
              去创作中心查看
            </Link>
          )}
        </div>
      )}

      {phase === "done" && createdId && (
        <p className="mt-3 text-xs text-muted">
          <Link href={`/watch/${createdId}`} className="text-accent underline underline-offset-2">
            去播放页看看
          </Link>
        </p>
      )}

      <button
        type="submit"
        disabled={busy || phase === "done"}
        className="btn-primary mt-4 h-11 w-full rounded-md text-sm font-medium transition disabled:opacity-50"
      >
        {phase === "uploading"
          ? "上传中…"
          : phase === "transcoding"
            ? "转码中…"
            : phase === "done"
              ? "已发布"
              : "发布"}
      </button>

      <p className="mt-2 text-center text-xs text-faint">
        发布后可在右侧「我的稿件」点「编辑」，改标题、简介、封面和是否公开。
      </p>
    </form>
  );
}

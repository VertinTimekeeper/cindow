"use client";

import { useEffect, useRef, useState } from "react";
import { apiErrorMessage } from "@/lib/errors";
import { Button } from "@/components/ui/Button";
import { InlineNotice } from "@/components/ui/InlineNotice";
import { MAX_VIDEO_DURATION_SEC, formatDuration } from "@/server/media/limits";
import { UploadProgress } from "./UploadProgress";

/** 与 /api/upload/chunk 的 MAX_CHUNK_BYTES 保持一致 */
const CHUNK_BYTES = 8 * 1024 * 1024;
const MAX_FILE_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_RETRY = 3;
/** 转码进度轮询：2.5s 起步，连续两次没变化就放宽，最多 8s */
const POLL_BASE_MS = 2500;
const POLL_MAX_MS = 8000;
/** 连续网络错误到第 5 次放弃轮询，回退成静态文案 */
const POLL_MAX_FAILURES = 5;
/** 断点续传记录：按「文件名 + 大小 + 修改时间」指纹存在 localStorage */
const RESUME_PREFIX = "cindow.upload.v1.";
const RESUME_TTL_MS = 24 * 60 * 60 * 1000;

type Phase = "idle" | "uploading" | "transcoding" | "failed" | "done";
type JobStatus = "pending" | "processing" | "done" | "failed";
/** 失败来源：只有上传失败能从分片续传，转码失败重试上传没有意义 */
type FailureSource = "upload" | "transcode";
/** 浏览器侧的时长预检结果 */
type MediaCheck = "none" | "checking" | "ok" | "too-long" | "unknown";

type Session = {
  file: File;
  uploadId: string;
  totalChunks: number;
  /** 还没成功写入服务端的分片序号（升序）；续传时只包含服务端缺失的块 */
  remaining: number[];
  /** 已确认写入服务端的字节数 */
  sentBytes: number;
  startedAt: number;
  bytesAtStart: number;
};

type ResumeRecord = {
  uploadId: string;
  totalChunks: number;
  fileSize: number;
  savedAt: number;
};

type ResumeProbe = {
  uploadId: string;
  totalChunks: number;
  missing: number[];
  receivedBytes: number;
  received: number;
};

class ChunkError extends Error {
  status: number;
  retryable: boolean;

  constructor(message: string, status: number, retryable: boolean) {
    super(message);
    this.status = status;
    this.retryable = retryable;
  }
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${bytes} B`;
}

function formatEta(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "—";
  if (seconds < 60) return `${Math.ceil(seconds)} 秒`;
  return `${Math.ceil(seconds / 60)} 分`;
}

/** 从错误响应里取文案；后端统一是 { error: { message } } */
function messageOf(xhr: XMLHttpRequest, fallback: string): string {
  try {
    const data = JSON.parse(xhr.responseText);
    return apiErrorMessage(data, fallback);
  } catch {
    return fallback;
  }
}

function isRetryable(status: number): boolean {
  // 网络中断 / 超时可重试；4xx 是请求本身的问题，重试也没用；507 空间不足、429 配额也不重试
  if (status === 0 || status === 408 || status === 425) return true;
  if (status === 507 || status === 429) return false;
  return status >= 500;
}

/** 断点续传的指纹：同一文件重新选择时能对上，改名/改内容即视为新文件 */
function fingerprintOf(file: File): string {
  return `${file.name}:${file.size}:${file.lastModified}`;
}

function readResume(file: File): ResumeRecord | null {
  try {
    const raw = localStorage.getItem(RESUME_PREFIX + fingerprintOf(file));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ResumeRecord>;
    if (
      typeof parsed.uploadId !== "string" ||
      typeof parsed.totalChunks !== "number" ||
      typeof parsed.fileSize !== "number" ||
      typeof parsed.savedAt !== "number"
    ) {
      return null;
    }
    if (parsed.fileSize !== file.size) return null;
    if (Date.now() - parsed.savedAt > RESUME_TTL_MS) {
      localStorage.removeItem(RESUME_PREFIX + fingerprintOf(file));
      return null;
    }
    return parsed as ResumeRecord;
  } catch {
    // 隐私模式或存储被禁用：没有续传记录也能正常从头传
    return null;
  }
}

function writeResume(file: File, record: ResumeRecord) {
  try {
    localStorage.setItem(RESUME_PREFIX + fingerprintOf(file), JSON.stringify(record));
  } catch {
    // 同上，写不进去就退化成「不能跨刷新续传」
  }
}

function clearResume(file: File) {
  try {
    localStorage.removeItem(RESUME_PREFIX + fingerprintOf(file));
  } catch {
    // 忽略
  }
}

function isChunkIndex(value: unknown, total: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value < total;
}

/** 浏览器侧时长预检：读本地文件元数据，不需要上传；读不出时长时返回 null，交给服务端兜底 */
function readDuration(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    let settled = false;
    const finish = (value: number | null) => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(url);
      video.removeAttribute("src");
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), 15000);
    video.preload = "metadata";
    video.onloadedmetadata = () => {
      clearTimeout(timer);
      const duration = video.duration;
      finish(Number.isFinite(duration) && duration > 0 ? duration : null);
    };
    video.onerror = () => {
      clearTimeout(timer);
      finish(null);
    };
    video.src = url;
  });
}

export function ChunkedUploader() {
  const [file, setFile] = useState<File | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [percent, setPercent] = useState(0);
  const [loadedBytes, setLoadedBytes] = useState(0);
  const [chunkIndex, setChunkIndex] = useState(0);
  const [totalChunks, setTotalChunks] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState("");
  const [videoId, setVideoId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [failureSource, setFailureSource] = useState<FailureSource>("upload");
  /** null 表示还没拿到过任务数据，此时不显示百分比 */
  const [jobProgress, setJobProgress] = useState<number | null>(null);
  const [jobStatus, setJobStatus] = useState<JobStatus | null>(null);
  const [jobAttempts, setJobAttempts] = useState(0);
  /** 接口不可用（401/403/404/连续网络错误），界面回退到静态文案 */
  const [jobUnavailable, setJobUnavailable] = useState(false);
  const [mediaCheck, setMediaCheck] = useState<MediaCheck>("none");
  const [durationSec, setDurationSec] = useState<number | null>(null);
  /** 选文件时探测到的服务端已收分片；null 表示没有可续传记录 */
  const [resumeProbe, setResumeProbe] = useState<ResumeProbe | null>(null);

  const sessionRef = useRef<Session | null>(null);
  const xhrRef = useRef<XMLHttpRequest | null>(null);
  const cancelledRef = useRef(false);
  const startedAtRef = useRef(0);
  const sentBytesRef = useRef(0);
  const fileRef = useRef<File | null>(null);
  /** 防止连续选文件时旧探测结果覆盖新文件 */
  const pickTokenRef = useRef(0);
  const resumeRef = useRef<ResumeProbe | null>(null);

  useEffect(() => {
    return () => {
      // 卸载时中断在途分片，避免请求悬空
      cancelledRef.current = true;
      xhrRef.current?.abort();
    };
  }, []);

  /**
   * 转码进度轮询。只有「已拿到 videoId 且处于 transcoding」才启动，
   * 上传失败 / 取消时 phase 不是 transcoding，所以不会起定时器。
   */
  useEffect(() => {
    if (phase !== "transcoding" || !videoId) return;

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
        const response = await fetch(`/api/videos/${videoId}/transcode`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (disposed) return;

        // 未登录 / 不是作者 / 没有任务：停止轮询，回退成静态文案
        if (response.status === 401 || response.status === 403 || response.status === 404) {
          setJobUnavailable(true);
          stopPolling();
          return;
        }
        if (!response.ok) throw new Error(`转码进度接口返回 ${response.status}`);

        const data = await response.json().catch(() => null);
        if (disposed) return;
        const job = data?.job;
        if (!job || typeof job.progress !== "number" || typeof job.status !== "string") {
          // 响应不符合契约：宁可回退，也不猜数字
          setJobUnavailable(true);
          stopPolling();
          return;
        }

        failures = 0;
        setJobUnavailable(false);
        setJobStatus(job.status as JobStatus);
        setJobAttempts(typeof job.attempts === "number" ? job.attempts : 0);
        const progress = Math.max(0, Math.min(100, job.progress));
        setJobProgress(progress);

        if (job.status === "done") {
          stopPolling();
          setPhase("done");
          return;
        }
        if (job.status === "failed") {
          stopPolling();
          setFailureSource("transcode");
          setError(
            typeof job.error === "string" && job.error.trim()
              ? job.error
              : "转码失败，可以稍后在创作中心重新上传",
          );
          setPhase("failed");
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
        // 切到后台就停，不留在后台空转，也不留悬空的超时器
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
  }, [phase, videoId]);

  /** 选文件后并行做两件事：读本地时长（浏览器闸）、查服务端是否已有分片（续传） */
  function pick(next: File | null) {
    const token = (pickTokenRef.current += 1);
    setError("");
    setNotice("");
    setVideoId(null);
    setFailureSource("upload");
    setJobStatus(null);
    setJobProgress(null);
    setJobAttempts(0);
    setJobUnavailable(false);
    setPhase("idle");
    setPercent(0);
    setLoadedBytes(0);
    setChunkIndex(0);
    setMediaCheck(next ? "checking" : "none");
    setDurationSec(null);
    setResumeProbe(null);
    resumeRef.current = null;
    setTotalChunks(next ? Math.ceil(next.size / CHUNK_BYTES) : 0);
    setFile(next);
    fileRef.current = next;
    if (!next) return;

    void readDuration(next).then((duration) => {
      if (token !== pickTokenRef.current) return;
      if (duration === null) {
        // 读不出时长（编码特殊、浏览器不支持）就标为未知，交给服务端 ffprobe 兜底
        setMediaCheck("unknown");
        return;
      }
      setDurationSec(duration);
      if (duration > MAX_VIDEO_DURATION_SEC) {
        setMediaCheck("too-long");
        setError(
          `视频时长 ${formatDuration(duration)}，超过 ${MAX_VIDEO_DURATION_SEC / 60} 分钟上限，请先剪短再上传`,
        );
      } else {
        setMediaCheck("ok");
      }
    });

    void probeResume(next, token);
  }

  /** 查询服务端已收分片：有记录且有分片才提示续传，避免把新文件误当成续传 */
  async function probeResume(picked: File, token: number) {
    const record = readResume(picked);
    if (!record) return;
    const total = Math.ceil(picked.size / CHUNK_BYTES);
    if (record.totalChunks !== total) return;

    const params = new URLSearchParams({
      uploadId: record.uploadId,
      totalChunks: String(total),
      fileSize: String(picked.size),
    });
    try {
      const response = await fetch(`/api/upload/status?${params}`, { cache: "no-store" });
      if (token !== pickTokenRef.current || !response.ok) return;
      const data = await response.json().catch(() => null);
      const missing: unknown = data?.missing;
      const receivedCount = Array.isArray(data?.received) ? data.received.length : 0;
      if (!Array.isArray(missing) || receivedCount === 0) return;

      const probe: ResumeProbe = {
        uploadId: record.uploadId,
        totalChunks: total,
        missing: missing.filter((value: unknown): value is number => isChunkIndex(value, total)),
        receivedBytes: typeof data.receivedBytes === "number" ? data.receivedBytes : 0,
        received: receivedCount,
      };
      resumeRef.current = probe;
      setResumeProbe(probe);
      setNotice(
        probe.missing.length === 0
          ? `服务端已收齐全部 ${total} 片，点「开始上传」会直接合并并进入转码队列。`
          : `发现上次未完成的上传：服务端已有 ${receivedCount}/${total} 片，点「开始上传」只补缺失的 ${probe.missing.length} 片。`,
      );
    } catch {
      // 查不到就当没有续传记录，从头传
    }
  }

  /** 单片上传：XHR 才能拿到上传字节进度，fetch 拿不到 */
  function sendChunk(session: Session, index: number, onLoaded: (loaded: number) => void): Promise<void> {
    const start = index * CHUNK_BYTES;
    const end = Math.min(session.file.size, start + CHUNK_BYTES);
    const blob = session.file.slice(start, end);

    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhrRef.current = xhr;
      xhr.open("POST", "/api/upload/chunk");
      xhr.setRequestHeader("Content-Type", "application/octet-stream");
      xhr.setRequestHeader("X-Upload-Id", session.uploadId);
      xhr.setRequestHeader("X-Chunk-Index", String(index));
      // 服务端按 ceil(fileSize / 8MB) 校验这个值，不能自己取整
      xhr.setRequestHeader("X-Total-Chunks", String(session.totalChunks));
      xhr.setRequestHeader("X-File-Size", String(session.file.size));

      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) onLoaded(event.loaded);
      };
      xhr.onload = () => {
        xhrRef.current = null;
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve();
          return;
        }
        reject(
          new ChunkError(
            messageOf(xhr, `第 ${index + 1} 片上传失败（HTTP ${xhr.status}）`),
            xhr.status,
            isRetryable(xhr.status),
          ),
        );
      };
      xhr.onerror = () => {
        xhrRef.current = null;
        reject(new ChunkError("网络中断，分片没有送达", 0, true));
      };
      xhr.onabort = () => {
        xhrRef.current = null;
        reject(new ChunkError("已取消", -1, false));
      };

      xhr.send(blob);
    });
  }

  /** 只补缺失分片；断网重试时已成功的分片不会重发 */
  async function run() {
    const session = sessionRef.current;
    if (!session) return;

    setPhase("uploading");
    setError("");
    cancelledRef.current = false;
    if (!startedAtRef.current) {
      // 从真正开始发第一片计时，速率与剩余时间都用实测字节/耗时算
      startedAtRef.current = performance.now();
      session.bytesAtStart = session.sentBytes;
    }

    while (session.remaining.length > 0) {
      if (cancelledRef.current) return;

      const index = session.remaining[0];
      setChunkIndex(index + 1);
      let attempt = 0;

      for (;;) {
        try {
          await sendChunk(session, index, (loaded) => {
            const done = session.sentBytes + Math.min(loaded, CHUNK_BYTES);
            sentBytesRef.current = done;
            setLoadedBytes(done);
            setPercent(Math.min(100, (done / session.file.size) * 100));
          });
          break;
        } catch (chunkError) {
          const failure = chunkError as ChunkError;
          if (cancelledRef.current || failure.status === -1) return;

          attempt += 1;
          if (failure.retryable && attempt < MAX_RETRY) {
            setRetrying(true);
            // 退避 0.8s / 1.6s，等网络缓过来；不用定时器伪造进度
            await new Promise((resolve) => setTimeout(resolve, 800 * attempt));
            continue;
          }

          setRetrying(false);
          setPhase("failed");
          setError(
            failure.message ||
              (attempt >= MAX_RETRY ? `第 ${index + 1} 片重试 ${MAX_RETRY} 次仍失败` : "上传失败"),
          );
          setNotice(
            "已成功的分片保留在服务端暂存区，点「重试」会从这一片继续；24 小时内重新选择同一文件也能续传。",
          );
          return;
        }
      }

      setRetrying(false);
      session.remaining.shift();
      session.sentBytes += Math.min(CHUNK_BYTES, session.file.size - index * CHUNK_BYTES);
      sentBytesRef.current = session.sentBytes;
      setLoadedBytes(session.sentBytes);
      setPercent(Math.min(100, (session.sentBytes / session.file.size) * 100));
      // 每成功一片刷新一次时间戳，避免长上传超过 24 小时窗口
      writeResume(session.file, {
        uploadId: session.uploadId,
        totalChunks: session.totalChunks,
        fileSize: session.file.size,
        savedAt: Date.now(),
      });
    }

    if (cancelledRef.current) return;

    // 全部分片写完：提交合并 + 入转码队列
    setPhase("transcoding");
    try {
      const response = await fetch("/api/upload/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          uploadId: session.uploadId,
          totalChunks: session.totalChunks,
          fileSize: session.file.size,
          filename: session.file.name,
          title: session.file.name.replace(/\.[^.]+$/, "").slice(0, 120),
        }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        setPhase("failed");
        setError(apiErrorMessage(data, "合并分片失败，请重新上传"));
        // 合并失败时服务端会清理 staging，这个 uploadId 不能再续传
        sessionRef.current = null;
        clearResume(session.file);
        setNotice("这次上传的暂存分片已被服务端清理，重试会重新传一遍。");
        return;
      }
      const nextVideoId: string | null = data?.video?.id ?? null;
      // 合并已完成，续传记录没有意义
      clearResume(session.file);
      if (!nextVideoId) {
        // 没有 videoId 就查不了进度，直接给结果，不假装在转码
        setPhase("done");
        return;
      }
      setVideoId(nextVideoId);
      setFailureSource("upload");
      setJobStatus(null);
      setJobProgress(null);
      setJobAttempts(0);
      setJobUnavailable(false);
      // 立即触发一次拉取，之后交给轮询
      setPhase("transcoding");
    } catch {
      setPhase("failed");
      setError("提交合并时网络中断，请重新上传");
      sessionRef.current = null;
    }
  }

  async function start() {
    const picked = fileRef.current;
    if (!picked) return;
    if (mediaCheck === "checking") {
      setError("正在读取视频时长，请稍候再开始");
      return;
    }
    if (mediaCheck === "too-long") return;
    if (picked.size <= 0) {
      setError("文件是空的");
      return;
    }
    if (picked.size > MAX_FILE_BYTES) {
      setError("单文件上限 2GB");
      return;
    }

    const total = Math.ceil(picked.size / CHUNK_BYTES);
    setPhase("uploading");
    setError("");
    cancelledRef.current = false;

    // 开始前再查一次状态：选文件时的探测结果可能已过期，取消后重开也要走同一条恢复路径
    const candidate = resumeRef.current ?? readResume(picked);
    let uploadId = crypto.randomUUID();
    let remaining = Array.from({ length: total }, (_, index) => index);
    let sentBytes = 0;
    let resumed = false;

    if (candidate && candidate.totalChunks === total) {
      const params = new URLSearchParams({
        uploadId: candidate.uploadId,
        totalChunks: String(total),
        fileSize: String(picked.size),
      });
      try {
        const response = await fetch(`/api/upload/status?${params}`, { cache: "no-store" });
        if (response.ok) {
          const data = await response.json().catch(() => null);
          const missing: unknown = data?.missing;
          const receivedCount = Array.isArray(data?.received) ? data.received.length : 0;
          if (Array.isArray(missing) && receivedCount > 0) {
            uploadId = candidate.uploadId;
            remaining = missing.filter((value: unknown): value is number => isChunkIndex(value, total));
            sentBytes = typeof data.receivedBytes === "number" ? data.receivedBytes : 0;
            resumed = true;
          }
        }
      } catch {
        // 查不到就按新上传处理
      }
      resumeRef.current = null;
      if (cancelledRef.current) return;
    }
    setResumeProbe(null);

    sessionRef.current = {
      file: picked,
      uploadId,
      totalChunks: total,
      remaining,
      sentBytes,
      startedAt: 0,
      bytesAtStart: 0,
    };
    writeResume(picked, {
      uploadId,
      totalChunks: total,
      fileSize: picked.size,
      savedAt: Date.now(),
    });
    startedAtRef.current = 0;
    sentBytesRef.current = sentBytes;
    setTotalChunks(total);
    setVideoId(null);
    setFailureSource("upload");
    setJobStatus(null);
    setJobProgress(null);
    setJobAttempts(0);
    setJobUnavailable(false);
    setPercent(Math.min(100, (sentBytes / picked.size) * 100));
    setLoadedBytes(sentBytes);
    setChunkIndex(remaining[0] !== undefined ? remaining[0] + 1 : total);
    setError("");
    setNotice(resumed ? "已恢复上次未完成的上传，正在补传缺失分片…" : "");

    void run();
  }

  function cancel() {
    const wasTranscoding = phase === "transcoding";
    const transcodeFailed = phase === "failed" && failureSource === "transcode";
    // phase 离开 transcoding，轮询的 effect 会自行清掉定时器
    cancelledRef.current = true;
    xhrRef.current?.abort();
    sessionRef.current = null;
    startedAtRef.current = 0;
    sentBytesRef.current = 0;
    setRetrying(false);
    setPhase("idle");
    setPercent(0);
    setLoadedBytes(0);
    setChunkIndex(0);
    setError("");
    setNotice(
      wasTranscoding || transcodeFailed
        ? "已停止跟踪转码进度：视频仍在后台处理，任务不会被取消，可稍后在创作中心查看结果。"
        : "已取消：后续分片不会再发送。已写入的暂存分片会保留，24 小时内重新选择同一个文件即可续传。",
    );
  }

  function retry() {
    if (!sessionRef.current) {
      // 合并阶段失败：分片已被清理，只能从头来
      void start();
      return;
    }
    // 重新计时，避免把失败等待算进速率
    startedAtRef.current = 0;
    setNotice("");
    void run();
  }

  const speedDetail = (() => {
    if (!file) return undefined;
    const session = sessionRef.current;
    const elapsed = startedAtRef.current ? (performance.now() - startedAtRef.current) / 1000 : 0;
    const bytes = loadedBytes - (session?.bytesAtStart ?? 0);
    const rate = elapsed > 0 && bytes > 0 ? bytes / elapsed : 0;
    const remaining = file.size - loadedBytes;
    const parts = [`${formatBytes(loadedBytes)} / ${formatBytes(file.size)}`];
    if (rate > 0) parts.push(`${formatBytes(rate)}/s`);
    if (rate > 0 && remaining > 0) parts.push(`剩余约 ${formatEta(remaining / rate)}`);
    return parts.join(" · ");
  })();

  /** 转码任务的补充信息：只陈述接口返回的状态与尝试次数 */
  const jobDetail = (() => {
    if (!jobStatus) return undefined;
    const label =
      jobStatus === "pending"
        ? "排队中"
        : jobStatus === "processing"
          ? "处理中"
          : jobStatus === "done"
            ? "已完成"
            : "失败";
    if (jobStatus === "failed") return jobAttempts > 1 ? `转码已尝试 ${jobAttempts} 次` : undefined;
    return jobAttempts > 1 ? `${label} · 第 ${jobAttempts} 次尝试` : label;
  })();

  const stageDetail =
    phase === "uploading" || (phase === "failed" && failureSource === "upload") ? speedDetail : jobDetail;

  const transcodingNote = jobUnavailable
    ? "拿不到转码进度（无权限、任务不存在或网络异常），这里只显示状态，不显示百分比，也不做定时器动画。"
    : jobProgress !== null
      ? "百分比来自转码任务的 progress 字段，每 2.5–8 秒轮询一次；页面切到后台会暂停轮询。"
      : undefined;

  return (
    <div className="space-y-4">
      <div className="rounded-[var(--radius-card)] border border-line bg-surface p-5">
        <h2 className="text-lg font-semibold">选择文件</h2>
        <p className="mt-1 text-xs leading-relaxed text-muted">
          按 8MB 切片，<code className="font-mono">X-Total-Chunks</code> 取{" "}
          <code className="font-mono">ceil(文件大小 / 8MB)</code>，最后一片是余量。与投稿表单是两条独立路径。
          单文件上限 2GB，时长上限 {formatDuration(MAX_VIDEO_DURATION_SEC)}。
        </p>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <label className="inline-flex h-10 cursor-pointer items-center rounded-md border border-line-strong bg-surface px-4 text-sm text-ink-soft transition hover:border-accent hover:text-accent focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/40">
            选择视频
            <input
              type="file"
              accept="video/*"
              className="sr-only"
              onChange={(e) => pick(e.target.files?.[0] ?? null)}
              disabled={phase === "uploading" || phase === "transcoding"}
            />
          </label>

          {file ? (
            <span className="text-xs text-muted">
              {file.name} · {formatBytes(file.size)} · {totalChunks} 片
              {mediaCheck === "checking" && " · 正在读取时长…"}
              {mediaCheck === "ok" && durationSec !== null && ` · 时长 ${formatDuration(durationSec)}`}
              {mediaCheck === "too-long" && durationSec !== null && ` · 时长 ${formatDuration(durationSec)}（超限）`}
              {mediaCheck === "unknown" && " · 时长未知，转码前由服务端复核"}
            </span>
          ) : (
            <span className="text-xs text-faint">单文件上限 2GB</span>
          )}

          <div className="ml-auto flex gap-2">
            {phase === "idle" && (
              <Button
                variant="primary"
                onClick={() => void start()}
                disabled={!file || mediaCheck === "checking" || mediaCheck === "too-long"}
              >
                开始上传
              </Button>
            )}
            {(phase === "uploading" || phase === "transcoding") && (
              <Button onClick={cancel}>取消</Button>
            )}
            {phase === "done" && (
              <Button variant="primary" onClick={() => pick(null)}>
                再传一个
              </Button>
            )}
          </div>
        </div>

        {resumeProbe && (
          <p className="mt-3 text-xs tabular-nums text-muted">
            续传记录：已收到 {resumeProbe.received}/{resumeProbe.totalChunks} 片，
            {formatBytes(resumeProbe.receivedBytes)}；还缺 {resumeProbe.missing.length} 片。
          </p>
        )}

        {error && (
          <p className="mt-3 text-xs text-danger" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <div className="mt-3" role="status" aria-live="polite">
            <InlineNotice tone="warn">{notice}</InlineNotice>
          </div>
        )}
      </div>

      {(phase === "uploading" || phase === "transcoding" || phase === "failed") && (
        <UploadProgress
          stage={phase}
          percent={
            phase === "transcoding" || (phase === "failed" && failureSource === "transcode")
              ? (jobProgress ?? undefined)
              : percent
          }
          detail={stageDetail}
          chunkLabel={totalChunks > 0 ? `第 ${chunkIndex}/${totalChunks} 片` : undefined}
          error={error}
          retrying={retrying}
          transcodingNote={phase === "transcoding" ? transcodingNote : undefined}
          onRetry={failureSource === "upload" ? retry : undefined}
          onCancel={cancel}
          result={
            phase === "failed" && failureSource === "transcode" ? (
              <a href="/studio" className="text-accent underline underline-offset-2">
                去创作中心查看这条稿件
              </a>
            ) : undefined
          }
        />
      )}

      {phase === "done" && (
        <UploadProgress
          stage="done"
          result={
            <div className="space-y-2">
              <p>{videoId ? "转码完成，视频已经可以播放。" : "分片已合并完成。"}</p>
              {videoId && (
                <p className="text-xs text-muted">
                  稿件 id：<code className="font-mono">{videoId}</code>
                </p>
              )}
              <a href="/studio" className="inline-block text-sm text-accent underline underline-offset-2">
                去创作中心查看状态
              </a>
            </div>
          }
        />
      )}
    </div>
  );
}

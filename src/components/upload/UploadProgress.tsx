"use client";

import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/icons/Icon";
import { StatusPill } from "@/components/ui/StatusPill";

export type UploadStage = "uploading" | "transcoding" | "failed" | "done";

/**
 * 可复用的上传/转码进度展示。只负责呈现，不持有任何计时器：
 * percent 由调用方给——上传阶段按字节算，转码阶段用接口返回的 job.progress；
 * 拿不到真实数值就不传，这里不会自己编造进度。
 */
export function UploadProgress({
  stage,
  percent,
  detail,
  chunkLabel,
  error,
  onRetry,
  onCancel,
  retrying,
  result,
  transcodingNote,
}: {
  stage: UploadStage;
  /** 0–100；上传阶段按字节算，转码阶段取 job.progress，拿不到就不传 */
  percent?: number;
  /** 字节数、速率、任务状态这类补充信息 */
  detail?: string;
  /** 「第 3/12 片」 */
  chunkLabel?: string;
  error?: string;
  onRetry?: () => void;
  onCancel?: () => void;
  retrying?: boolean;
  result?: React.ReactNode;
  /** 转码阶段的说明：有进度时说明来源，没有时明确回退，不编造数字 */
  transcodingNote?: string;
}) {
  const pill =
    stage === "uploading" ? (
      <StatusPill tone="success" icon="upload">
        上传中
      </StatusPill>
    ) : stage === "transcoding" ? (
      <StatusPill tone="warn" icon="refresh">
        转码中
      </StatusPill>
    ) : stage === "failed" ? (
      <StatusPill tone="danger" icon="alert">
        失败
      </StatusPill>
    ) : (
      <StatusPill tone="success" icon="check">
        已提交
      </StatusPill>
    );

  const width = typeof percent === "number" ? Math.max(0, Math.min(100, percent)) : null;

  return (
    <section className="rounded-[var(--radius-card)] border border-line bg-surface p-5" aria-busy={stage === "uploading" || stage === "transcoding"}>
      {/* 阶段切换只播报一次；百分比由 progressbar 自己报，不逐帧塞进 live region */}
      <p className="sr-only" role="status" aria-live="polite">
        {stage === "uploading"
          ? "正在上传"
          : stage === "transcoding"
            ? "上传完成，正在转码"
            : stage === "failed"
              ? "上传或转码失败"
              : "上传已完成"}
      </p>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">上传进度</h2>
        {pill}
      </div>

      {stage === "uploading" && (
        <>
          <div className="mt-4 flex items-baseline justify-between gap-3">
            <span className="text-2xl font-semibold tabular-nums text-ink">
              {width === null ? "—" : `${width.toFixed(1)}%`}
            </span>
            {chunkLabel && <span className="text-xs tabular-nums text-muted">{chunkLabel}</span>}
          </div>

          <div
            role="progressbar"
            aria-label="上传进度"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={width ?? undefined}
            aria-valuetext={width === null ? "正在上传" : `${width.toFixed(0)}%`}
            className="mt-2 h-2 overflow-hidden rounded-full bg-sunken"
          >
            <span
              className="progress-fill block h-full rounded-full transition-[width] duration-200"
              style={{ width: `${width ?? 0}%` }}
            />
          </div>

          {detail && <p className="mt-2 text-xs tabular-nums text-muted">{detail}</p>}

          {retrying && (
            <p className="mt-2 text-xs text-warn" role="status">
              这一片发送失败，正在重试…
            </p>
          )}

          {onCancel && (
            <div className="mt-4">
              <Button size="sm" onClick={onCancel}>
                取消上传
              </Button>
            </div>
          )}
        </>
      )}

      {stage === "transcoding" && (
        <>
          <p className="mt-3 text-sm leading-[22px] text-ink-soft">
            分片已全部写完并提交，视频进入转码队列。
          </p>

          {width === null ? (
            <div
              role="progressbar"
              aria-label="转码进度"
              aria-valuetext="进度未知，正在转码"
              className="mt-3 h-2 overflow-hidden rounded-full bg-sunken"
            >
              <span className="progress-fill block h-full w-full rounded-full opacity-40" />
            </div>
          ) : (
            <>
              <div className="mt-4 flex items-baseline justify-between gap-3">
                <span className="text-2xl font-semibold tabular-nums text-ink">
                  {width.toFixed(0)}%
                </span>
                {detail && <span className="text-xs tabular-nums text-muted">{detail}</span>}
              </div>
              <div
                role="progressbar"
                aria-label="转码进度"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={width}
                aria-valuetext={`转码 ${width.toFixed(0)}%`}
                className="mt-2 h-2 overflow-hidden rounded-full bg-sunken"
              >
                <span
                  className="progress-fill block h-full rounded-full transition-[width] duration-300"
                  style={{ width: `${width}%` }}
                />
              </div>
            </>
          )}

          <p className="mt-2 text-xs leading-relaxed text-muted">
            {transcodingNote ?? "正在向后台查询转码进度；查不到时只显示状态，不显示百分比。"}
          </p>

          <p className="mt-1 text-xs leading-relaxed text-muted">
            完成后会出现在
            <a href="/studio" className="mx-1 text-accent underline underline-offset-2">
              创作中心
            </a>
            ，失败时会标记为「转码失败」。
          </p>
          {result && <div className="mt-3 text-xs text-muted">{result}</div>}
        </>
      )}

      {stage === "failed" && (
        <>
          <p className="mt-3 text-sm leading-[22px] text-danger" role="alert">
            {error || "上传失败，可以重试。"}
          </p>
          {typeof percent === "number" && (
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-sunken">
              <span
                className="block h-full rounded-full bg-danger/70"
                style={{ width: `${Math.max(0, Math.min(100, percent))}%` }}
              />
            </div>
          )}
          {detail && <p className="mt-2 text-xs tabular-nums text-muted">{detail}</p>}
          <div className="mt-4 flex flex-wrap gap-2">
            {onRetry && (
              <Button size="sm" variant="danger" onClick={onRetry}>
                <Icon name="refresh" size={16} />
                重试
              </Button>
            )}
            {onCancel && (
              <Button size="sm" variant="secondary" onClick={onCancel}>
                放弃
              </Button>
            )}
          </div>
          {onRetry && (
            <p className="mt-2 text-2xs text-muted">
              重试会从失败的那一片继续，已经成功的分片不会重发。
            </p>
          )}
          {result && <div className="mt-3 text-xs text-muted">{result}</div>}
        </>
      )}

      {stage === "done" && (
        <div className="mt-3 text-sm text-ink-soft">{result ?? "上传完成。"}</div>
      )}
    </section>
  );
}

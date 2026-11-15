"use client";

import { useState } from "react";
import { apiErrorMessage } from "@/lib/errors";
import { Button } from "@/components/ui/Button";
import { InlineNotice } from "@/components/ui/InlineNotice";
import type { ExportEstimate } from "@/lib/data-export";

/** 超过这个体积就提示耗时，避免用户以为页面卡死 */
const LARGE_EXPORT_BYTES = 5 * 1024 * 1024;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function filenameFromDisposition(value: string | null): string | null {
  if (!value) return null;
  const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(value);
  if (utf8) {
    try {
      return decodeURIComponent(utf8[1]);
    } catch {
      // 解析失败时退回 ASCII 文件名
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(value);
  return plain ? plain[1] : null;
}

/**
 * 数据导出面板。
 *
 * 实际文件由 GET /api/settings/export 流式生成，前端只负责发起请求、展示失败原因并触发下载；
 * 不在浏览器里拼接 JSON，也不把整包内容当字符串处理。
 */
export function DataExportPanel({ estimate }: { estimate: ExportEstimate | null }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const counts = estimate?.counts;

  async function download() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await fetch("/api/settings/export", {
        headers: { Accept: "application/json" },
      });

      if (!res.ok) {
        const data = await res.json().catch(() => null);
        setError(apiErrorMessage(data, `导出失败（HTTP ${res.status}），请稍后重试`));
        return;
      }

      const blob = await res.blob();
      const filename =
        filenameFromDisposition(res.headers.get("Content-Disposition")) ?? "cindow-export.json";
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMessage(`导出已开始下载：${filename}（${formatBytes(blob.size)}）`);
    } catch {
      setError("导出中断或网络异常，请稍后重试；如果多次失败，请联系站长。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-[var(--radius-card)] border border-line bg-surface p-5">
      <h2 className="text-lg font-semibold">导出我的数据</h2>
      <p className="mt-1 text-xs leading-relaxed text-muted">
        导出一个 JSON 包，包含账号资料、投稿视频元数据、评论、弹幕、点赞、投币、收藏、稍后再看、观看历史、通知，以及关注与粉丝关系。文件由服务端流式生成，不在浏览器里拼接。
      </p>

      {counts && (
        <p className="mt-3 text-xs leading-relaxed text-ink-soft">
          当前数据量：视频 {counts.videos} · 评论 {counts.comments} · 弹幕 {counts.danmaku} · 点赞{" "}
          {counts.likes} · 投币 {counts.coins} · 收藏 {counts.favorites} · 稍后再看{" "}
          {counts.watchLater} · 观看记录 {counts.watchHistory} · 通知 {counts.notifications} ·
          关注 {counts.following} · 粉丝 {counts.followers}。
          {estimate && (
            <>
              {" "}
              预计体积约 <span className="font-medium text-ink">{formatBytes(estimate.estimatedBytes)}</span>。
            </>
          )}
        </p>
      )}
      {!counts && (
        <p className="mt-3 text-xs text-muted">预计体积暂时无法计算，仍可直接尝试导出。</p>
      )}

      {estimate && estimate.estimatedBytes >= LARGE_EXPORT_BYTES && (
        <div className="mt-3">
          <InlineNotice tone="warn" title="数据量较大">
            生成可能需要几十秒。下载期间请保持页面打开，不要重复点击；完成后浏览器会保存为
            `.json` 文件。
          </InlineNotice>
        </div>
      )}

      <div className="mt-4">
        <InlineNotice tone="info" title="不会包含的内容">
          密码哈希、TOTP 密钥、恢复码、登录会话、媒体签名密钥，以及其他用户的邮箱等隐私字段；也不包含视频文件本身。如需原片，请按隐私政策联系站长。
        </InlineNotice>
      </div>

      {error && (
        <p className="mt-3 text-xs text-danger" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="mt-3 text-xs text-accent" role="status">
          {message}
        </p>
      )}

      <div className="mt-4">
        <Button type="button" variant="secondary" onClick={() => void download()} disabled={busy}>
          {busy ? "正在生成…" : "导出我的数据（JSON）"}
        </Button>
      </div>
    </section>
  );
}

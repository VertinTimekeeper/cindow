"use client";

import { useEffect, useState } from "react";
import { readRequestIdCookie } from "@/components/ui/RequestIdNote";

/**
 * 根布局级错误边界。src/app/error.tsx 只包住页面内容，接不住根布局自身抛出的错误，
 * 因此必须有 global-error.tsx；它会替换整个 html/body，样式只能内联。
 * 色值在这里必须写字面量（globals.css 的 token 在根布局失败时不一定可用），与 §6.2 保持一致。
 *
 * requestId 来自 middleware 写的非 HttpOnly cookie；极端情况下取不到就退回 digest。
 * 页面不展示 message / stack / 内部路径，完整错误只落控制台（暂无客户端埋点接口）。
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const [requestId, setRequestId] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const id = readRequestIdCookie();
    setRequestId(id);
    console.error("[app] 根布局渲染失败", {
      requestId: id || error.digest,
      digest: error.digest,
      name: error.name,
      message: error.message,
    });
  }, [error]);

  const shownId = requestId || error.digest || "";

  async function copy() {
    if (!shownId) return;
    try {
      await navigator.clipboard.writeText(shownId);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch (clipboardError) {
      console.error("[app] 请求编号复制失败", clipboardError);
    }
  }

  return (
    <html lang="zh-CN">
      <body style={{ margin: 0, fontFamily: '"PingFang SC", system-ui, sans-serif', background: "#f5efe3", color: "#201e1a" }}>
        <main style={{ maxWidth: 560, margin: "0 auto", padding: "96px 24px", textAlign: "center" }}>
          <h1 style={{ fontSize: 24, fontWeight: 600, letterSpacing: "0.01em" }}>页面出错了</h1>
          <p style={{ marginTop: 12, fontSize: 14, lineHeight: "22px", color: "#3d382f" }}>
            应用在渲染时遇到未处理的异常，可以重新加载或稍后再试。
          </p>
          {shownId && (
            <p
              style={{
                marginTop: 12,
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                justifyContent: "center",
                gap: 8,
                fontSize: 12,
                color: "#70685a",
              }}
            >
              <span>请求编号</span>
              <code
                style={{
                  padding: "1px 6px",
                  borderRadius: 4,
                  background: "#eae1d0",
                  fontFamily: 'ui-monospace, "SF Mono", Menlo, monospace',
                  color: "#3d382f",
                }}
              >
                {shownId}
              </code>
              <button
                type="button"
                onClick={copy}
                style={{
                  padding: "1px 6px",
                  borderRadius: 4,
                  border: "1px solid #c7b79c",
                  background: "transparent",
                  color: "#2c6b5c",
                  fontSize: 12,
                  cursor: "pointer",
                }}
              >
                {copied ? "已复制" : "复制"}
              </button>
            </p>
          )}
          <div style={{ marginTop: 24, display: "flex", gap: 12, justifyContent: "center" }}>
            <button
              type="button"
              onClick={() => reset()}
              style={{ padding: "8px 16px", borderRadius: 8, border: "1px solid #c7b79c", background: "#fffcf6", color: "#3d382f", cursor: "pointer" }}
            >
              重试
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              style={{ padding: "8px 16px", borderRadius: 8, border: 0, background: "#2c6b5c", color: "#fffcf6", cursor: "pointer" }}
            >
              重新加载
            </button>
          </div>
        </main>
      </body>
    </html>
  );
}

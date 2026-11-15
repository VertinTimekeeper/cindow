"use client";

import { useEffect, useState } from "react";
import { Icon } from "@/components/icons/Icon";
import { REQUEST_ID_COOKIE } from "@/lib/log-request-id";

/**
 * 错误页上的 requestId：用等宽字展示 + 一键复制，方便用户报障时直接粘贴，
 * 与结构化日志里的 requestId 一一对应。
 *
 * 客户端读不到响应头，所以 middleware 把同一个 id 另写了一份非 HttpOnly cookie。
 */
export function readRequestIdCookie(): string {
  if (typeof document === "undefined") return "";
  const prefix = `${REQUEST_ID_COOKIE}=`;
  for (const part of document.cookie.split(";")) {
    const item = part.trim();
    if (item.startsWith(prefix)) {
      const value = item.slice(prefix.length);
      try {
        return decodeURIComponent(value);
      } catch {
        return value;
      }
    }
  }
  return "";
}

/** 客户端错误边界用：挂载后再读，避免 SSR 与 hydration 首帧不一致 */
export function useDocumentRequestId(): string {
  const [requestId, setRequestId] = useState("");
  useEffect(() => setRequestId(readRequestIdCookie()), []);
  return requestId;
}

export function RequestIdNote({
  requestId,
  label = "请求编号",
}: {
  requestId: string;
  label?: string;
}) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");

  if (!requestId) return null;

  async function copy() {
    try {
      await navigator.clipboard.writeText(requestId);
      setState("copied");
      window.setTimeout(() => setState("idle"), 2000);
    } catch {
      setState("failed");
    }
  }

  return (
    <p className="mt-3 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs text-faint">
      <span>{label}</span>
      <code className="rounded-sm bg-sunken px-1.5 py-0.5 font-mono text-2xs text-ink-soft">
        {requestId}
      </code>
      <button
        type="button"
        onClick={copy}
        className="inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-accent transition hover:bg-accent-soft"
      >
        <Icon name={state === "copied" ? "check" : "copy"} size={14} />
        {state === "copied" ? "已复制" : state === "failed" ? "复制失败" : "复制"}
      </button>
      <span className="sr-only" aria-live="polite">
        {state === "copied" ? "请求编号已复制" : ""}
      </span>
    </p>
  );
}

"use client";

import Link from "next/link";
import { useEffect } from "react";
import { buttonClass } from "@/components/ui/Button";
import { RequestIdNote, useDocumentRequestId } from "@/components/ui/RequestIdNote";

/**
 * 页面级错误边界（500）：根布局与导航保留，只替换内容区。
 *
 * 页面只给 requestId，不展示 message / stack / 内部路径；完整错误留在日志里。
 * 客户端暂时没有专门的埋点接口，先落浏览器控制台（见交付说明里的缺口）。
 */
export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const requestId = useDocumentRequestId();

  useEffect(() => {
    console.error("[app] 页面渲染失败", {
      requestId,
      digest: error.digest,
      name: error.name,
      message: error.message,
    });
  }, [error, requestId]);

  return (
    <div className="relative mx-auto max-w-[640px] overflow-hidden px-4 py-20 text-center">
      <p className="font-serif text-[64px] font-semibold leading-none text-ink">500</p>
      <span className="mx-auto mt-3 block h-[2px] w-10 bg-gold" aria-hidden="true" />
      <h1 className="mt-5 text-3xl font-semibold text-ink">页面暂时打不开</h1>
      <p className="mt-3 text-sm leading-[22px] text-ink-soft">
        可能是网络抖动或服务暂时不可用，重试通常就能恢复。
      </p>
      <RequestIdNote requestId={requestId} />

      <div className="mt-7 flex justify-center gap-3">
        <button type="button" onClick={() => reset()} className={buttonClass("primary")}>
          重试
        </button>
        <Link href="/" className={buttonClass("secondary")}>
          回到首页
        </Link>
      </div>
    </div>
  );
}

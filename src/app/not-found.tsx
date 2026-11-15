import { headers } from "next/headers";
import Link from "next/link";
import { buttonClass } from "@/components/ui/Button";
import { RequestIdNote } from "@/components/ui/RequestIdNote";
import { REQUEST_ID_HEADER } from "@/lib/log-request-id";

/**
 * 404：宋体大号数字 + 描金下划线 + 山水线稿；不用红色大图标。
 * requestId 取自 middleware 写入的请求头，和服务端日志直接对得上。
 */
export default async function NotFound() {
  const requestId = (await headers()).get(REQUEST_ID_HEADER) ?? "";

  return (
    <div className="relative mx-auto max-w-[640px] overflow-hidden px-4 py-20 text-center">
      <p className="font-serif text-[64px] font-semibold leading-none text-ink">404</p>
      <span className="mx-auto mt-3 block h-[2px] w-10 bg-gold" aria-hidden="true" />
      <h1 className="mt-5 text-3xl font-semibold text-ink">页面不存在</h1>
      <p className="mt-3 text-sm leading-[22px] text-ink-soft">
        链接可能已经失效，或者内容已不可见。
      </p>
      <RequestIdNote requestId={requestId} />

      <div className="mt-7 flex justify-center gap-3">
        <Link href="/" className={buttonClass("primary")}>
          回到首页
        </Link>
        <Link href="/search" className={buttonClass("secondary")}>
          去搜索
        </Link>
      </div>

      {/* 山水线稿：单色、12% 透明度，放在内容下方，不承载文字 */}
      <svg
        aria-hidden="true"
        viewBox="0 0 600 120"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-28 w-full text-line-strong opacity-[0.12]"
      >
        <path d="M0 96c70-46 120-46 180-8 44 28 76 28 120 4 60-33 110-33 300 12v16H0Z" fill="currentColor" />
        <path d="M0 112c90-24 150-24 230 0s190 24 370 0v8H0Z" fill="currentColor" opacity="0.6" />
      </svg>
    </div>
  );
}

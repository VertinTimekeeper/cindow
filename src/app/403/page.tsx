import type { Metadata } from "next";
import Link from "next/link";
import { buttonClass } from "@/components/ui/Button";

export const metadata: Metadata = { title: "没有操作权限" };

/** 403 只用于「已登录、资源存在、但你不是作者/管理员」；后台与非管理员统一走 404 */
export default function ForbiddenPage() {
  return (
    <div className="mx-auto max-w-[640px] px-4 py-20 text-center">
      <p className="font-serif text-[64px] font-semibold leading-none text-ink">403</p>
      <span className="mx-auto mt-3 block h-[2px] w-10 bg-gold" aria-hidden="true" />
      <h1 className="mt-5 text-3xl font-semibold text-ink">没有操作权限</h1>
      <p className="mt-3 text-sm leading-[22px] text-ink-soft">
        这个操作需要更高的权限，或该内容不属于你。
      </p>

      <div className="mt-7 flex justify-center gap-3">
        <Link href="/" className={buttonClass("primary")}>
          回到首页
        </Link>
        <Link href="/search" className={buttonClass("secondary")}>
          去搜索
        </Link>
      </div>
    </div>
  );
}

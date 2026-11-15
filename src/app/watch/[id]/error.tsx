"use client";

import Link from "next/link";
import { buttonClass } from "@/components/ui/Button";

/** 播放页局部回退：播放器或弹幕渲染崩溃时只替换内容区，保留站点导航 */
export default function WatchError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="mx-auto max-w-[720px] px-4 py-16 text-center">
      <h1 className="text-3xl font-semibold text-ink">播放器加载失败</h1>
      <p className="mt-3 text-sm leading-[22px] text-ink-soft">
        视频或弹幕数据在渲染时出错，重试通常可以恢复；如果一直失败，请回到首页换一条视频。
      </p>
      {error.digest && <p className="mt-2 text-xs text-faint">错误编号：{error.digest}</p>}
      <div className="mt-7 flex justify-center gap-3">
        <button type="button" onClick={() => reset()} className={buttonClass("secondary")}>
          重试
        </button>
        <Link href="/" className={buttonClass("primary")}>
          回到首页
        </Link>
      </div>
    </div>
  );
}

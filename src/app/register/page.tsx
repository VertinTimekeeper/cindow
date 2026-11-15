import type { Metadata } from "next";
import Link from "next/link";
import { InlineNotice } from "@/components/ui/InlineNotice";
import { buttonClass } from "@/components/ui/Button";

export const metadata: Metadata = { title: "注册" };

/**
 * 本站没有公开注册入口：账号由站长手动创建，POST /api/auth/register 也直接 404。
 * 这里保留一个说明页，用来承载「注册即表示同意」的告知与两份文本的入口。
 */
export default function RegisterPage() {
  return (
    <div className="mx-auto max-w-[560px] px-4 py-16 sm:px-6">
      <h1 className="text-3xl font-semibold text-ink">注册</h1>
      <span className="title-rule mt-3" aria-hidden="true" />

      <div className="mt-6">
        <InlineNotice tone="warn" title="本站没有公开注册入口">
          账号由站长手动创建，没有邀请码、裂变或推荐奖励。如果你还没有账号，请联系站长开通。
        </InlineNotice>
      </div>

      <p className="mt-6 text-sm leading-[24px] text-ink-soft">
        注册即表示同意{" "}
        <Link href="/legal/terms" className="text-accent underline underline-offset-2">
          《用户协议》
        </Link>{" "}
        与{" "}
        <Link href="/legal/privacy" className="text-accent underline underline-offset-2">
          《隐私政策》
        </Link>
        ；个人数据的收集、保留与删除规则见{" "}
        <Link href="/legal/compliance" className="text-accent underline underline-offset-2">
          《数据合规》
        </Link>
        。
      </p>

      <div className="mt-7 flex flex-wrap gap-3">
        <Link href="/login" className={buttonClass("primary")}>
          已有账号，去登录
        </Link>
        <Link href="/legal/privacy" className={buttonClass("secondary")}>
          先看隐私政策
        </Link>
      </div>
    </div>
  );
}

import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { AuthForm } from "@/components/AuthForm";
import { Logo } from "@/components/Logo";
import { SITE_DESCRIPTION } from "@/lib/seo";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "登录",
  description: SITE_DESCRIPTION,
  // 登录页不参与任何索引或分享卡片
  robots: { index: false, follow: false },
};

/** 只接受站内相对路径，避免 next 被用成开放重定向 */
function safeNext(raw: string | undefined): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return "/";
  return raw;
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  const target = safeNext(next);
  const user = await getCurrentUser();
  if (user) redirect(target);

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-16 sm:px-6">
      <div className="mb-8 flex flex-col items-center gap-3 text-accent">
        <Logo size={36} />
        <p className="text-display font-semibold text-ink">Cindow</p>
        <span className="rule-gold" aria-hidden="true" />
        <p className="text-xs text-muted">登录后浏览全站视频 · 个人练习项目</p>
      </div>
      <AuthForm next={target} />
    </div>
  );
}

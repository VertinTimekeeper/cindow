import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { SettingsNav } from "@/components/settings/SettingsNav";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "账号设置" };

export default async function SettingsLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=%2Fsettings%2Fprofile");

  return (
    <div className="mx-auto max-w-[1200px] px-4 py-6 sm:px-6">
      <header className="mb-4">
        <h1 className="text-2xl font-semibold text-ink">账号设置</h1>
        <span className="title-rule mt-2" aria-hidden="true" />
        <p className="mt-2 text-xs text-muted">
          当前账号 @{user.username} · 资料、安全、播放与隐私设置
        </p>
      </header>

      <div className="flex flex-col gap-6 lg:flex-row">
        <SettingsNav />
        <div className="min-w-0 flex-1">{children}</div>
      </div>
    </div>
  );
}

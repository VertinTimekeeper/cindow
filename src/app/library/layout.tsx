import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { TabNav } from "@/components/ui/TabNav";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "我的库" };

export default async function LibraryLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=%2Flibrary%2Ffavorites");

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6">
      <header className="mb-4">
        <h1 className="text-2xl font-semibold text-ink">我的库</h1>
        <span className="title-rule mt-2" aria-hidden="true" />
        <p className="mt-2 text-xs text-muted">收藏、稍后再看与观看历史，只有你自己能看到</p>
      </header>

      <div className="border-b border-line">
        <TabNav
          items={[
            { href: "/library/favorites", label: "收藏" },
            { href: "/library/watch-later", label: "稍后再看" },
            { href: "/library/history", label: "观看历史" },
          ]}
        />
      </div>

      <div className="py-5">{children}</div>
    </div>
  );
}

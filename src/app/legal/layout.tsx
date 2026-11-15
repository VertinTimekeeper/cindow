import type { Metadata } from "next";
import { TabNav } from "@/components/ui/TabNav";

export const metadata: Metadata = { title: "站点文本" };

export default function LegalLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-[880px] px-4 py-8 sm:px-6">
      <div className="border-b border-line">
        <TabNav
          items={[
            { href: "/legal/privacy", label: "隐私政策" },
            { href: "/legal/terms", label: "用户协议" },
            { href: "/legal/compliance", label: "数据合规" },
          ]}
        />
      </div>
      <div className="py-7">{children}</div>
    </div>
  );
}

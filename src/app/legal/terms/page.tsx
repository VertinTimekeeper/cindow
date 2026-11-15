import type { Metadata } from "next";
import { LegalDoc } from "@/components/legal/LegalDoc";
import { socialMetadata } from "@/lib/seo";

const DESCRIPTION = "Cindow 的用户协议：站点性质、账号使用、内容发布与删除的约定。";

export const metadata: Metadata = {
  title: "用户协议",
  description: DESCRIPTION,
  ...socialMetadata({ title: "用户协议 · Cindow", description: DESCRIPTION, path: "/legal/terms" }),
};

export default function TermsPage() {
  return <LegalDoc docKey="terms" updatedAt="2026-11-15" />;
}

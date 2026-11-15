import type { Metadata } from "next";
import { LegalDoc } from "@/components/legal/LegalDoc";
import { socialMetadata } from "@/lib/seo";

const DESCRIPTION = "Cindow 的数据合规说明：私域自用站的备案、跨境存储与内容治理边界。";

export const metadata: Metadata = {
  title: "数据合规",
  description: DESCRIPTION,
  ...socialMetadata({ title: "数据合规 · Cindow", description: DESCRIPTION, path: "/legal/compliance" }),
};

export default function CompliancePage() {
  return <LegalDoc docKey="compliance" updatedAt="2026-11-15" />;
}

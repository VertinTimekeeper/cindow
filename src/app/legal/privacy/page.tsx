import type { Metadata } from "next";
import { LegalDoc } from "@/components/legal/LegalDoc";
import { socialMetadata } from "@/lib/seo";

const DESCRIPTION = "Cindow 的隐私说明：收集哪些数据、谁能看到、保留多久，以及数据存放在哪里。";

export const metadata: Metadata = {
  title: "隐私政策",
  description: DESCRIPTION,
  ...socialMetadata({ title: "隐私政策 · Cindow", description: DESCRIPTION, path: "/legal/privacy" }),
};

export default function PrivacyPage() {
  return <LegalDoc docKey="privacy" updatedAt="2026-11-15" />;
}

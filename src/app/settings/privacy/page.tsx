import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { estimateExport } from "@/lib/data-export";
import { PreferencesForm } from "@/components/settings/PreferencesForm";
import { DataExportPanel } from "@/components/settings/DataExportPanel";
import { DataDeletionNotice } from "@/components/settings/DataDeletionNotice";
import { buttonClass } from "@/components/ui/Button";
import { InlineNotice } from "@/components/ui/InlineNotice";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "隐私设置" };

const QUALITIES = ["auto", "720p", "480p"] as const;
type Quality = (typeof QUALITIES)[number];

function normalizeQuality(raw: string): Quality {
  return (QUALITIES as readonly string[]).includes(raw) ? (raw as Quality) : "auto";
}

export default async function PrivacySettingsPage() {
  const viewer = await getCurrentUser();
  if (!viewer) redirect("/login?next=%2Fsettings%2Fprivacy");

  const prefs = await prisma.user.findUniqueOrThrow({
    where: { id: viewer.id },
    select: { historyEnabled: true, defaultQuality: true, autoplayNext: true, danmakuEnabled: true },
  });

  // 体积提示只读计数；统计失败不阻塞页面，导出按钮仍可用并会自行报错
  const estimate = await estimateExport(viewer.id).catch(() => null);

  return (
    <div className="space-y-6">
      <PreferencesForm
        mode="privacy"
        initial={{
          historyEnabled: prefs.historyEnabled,
          defaultQuality: normalizeQuality(prefs.defaultQuality),
          autoplayNext: prefs.autoplayNext,
          danmakuEnabled: prefs.danmakuEnabled,
        }}
      />

      <DataExportPanel estimate={estimate} />

      <section className="rounded-[var(--radius-card)] border border-danger/30 bg-surface p-5">
        <h2 className="text-lg font-semibold">删除与注销</h2>
        <p className="mt-1 text-xs leading-relaxed text-muted">
          视频可以在创作中心自行删除；单条评论或弹幕的删除需要联系站长。注销账号可以在「安全」页自助完成，需要当前密码，开启两步验证时还需要验证码或恢复码。
        </p>

        <div className="mt-4">
          <InlineNotice tone="danger" title="注销账号后，哪些数据会怎样处理">
            <DataDeletionNotice />
          </InlineNotice>
        </div>

        <p className="mt-3 text-xs leading-relaxed text-muted">
          注销立即生效且不可撤销；备份中的副本约 4 周后自然过期。如果你希望连公开视频、评论、弹幕一起删除，请在提交注销前先联系站长说明。
        </p>

        <Link href="/settings/security#delete-account" className={buttonClass("secondary", "md", "mt-4")}>
          前往注销账号
        </Link>
      </section>
    </div>
  );
}

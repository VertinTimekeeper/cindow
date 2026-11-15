import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { PreferencesForm } from "@/components/settings/PreferencesForm";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "播放设置" };

const QUALITIES = ["auto", "720p", "480p"] as const;
type Quality = (typeof QUALITIES)[number];

function normalizeQuality(raw: string): Quality {
  return (QUALITIES as readonly string[]).includes(raw) ? (raw as Quality) : "auto";
}

export default async function PlaybackSettingsPage() {
  const viewer = await getCurrentUser();
  if (!viewer) redirect("/login?next=%2Fsettings%2Fplayback");

  const prefs = await prisma.user.findUniqueOrThrow({
    where: { id: viewer.id },
    select: { historyEnabled: true, defaultQuality: true, autoplayNext: true, danmakuEnabled: true },
  });

  return (
    <PreferencesForm
      mode="playback"
      initial={{
        historyEnabled: prefs.historyEnabled,
        defaultQuality: normalizeQuality(prefs.defaultQuality),
        autoplayNext: prefs.autoplayNext,
        danmakuEnabled: prefs.danmakuEnabled,
      }}
    />
  );
}

import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { listAccountSessions } from "@/lib/account-sessions";
import { MfaPanel } from "@/components/settings/MfaPanel";
import { SessionPanel } from "@/components/settings/SessionPanel";
import {
  DeleteAccountPanel,
  PasswordChangePanel,
} from "@/components/settings/AccountLifecyclePanel";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "安全设置" };

/** 服务端统一格式化，避免客户端水合时 locale / 时区不一致 */
const DATE_TIME = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

export default async function SecuritySettingsPage() {
  const viewer = await getCurrentUser();
  if (!viewer) redirect("/login?next=%2Fsettings%2Fsecurity");

  const user = await prisma.user.findUnique({
    where: { id: viewer.id },
    select: { username: true, totpEnabled: true, recoveryCodeHashes: true },
  });
  if (!user) notFound();

  const sessions = (await listAccountSessions(viewer.id)).map((session) => ({
    handle: session.handle,
    createdLabel: DATE_TIME.format(session.createdAt),
    expiresLabel: DATE_TIME.format(session.expiresAt),
    current: session.current,
    deviceLabel: session.deviceLabel,
    ip: session.ip,
  }));

  return (
    <div className="space-y-6">
      <MfaPanel
        initial={{
          enabled: user.totpEnabled,
          recoveryCodesRemaining: user.recoveryCodeHashes.length,
          needsRecoveryCodes: user.totpEnabled && user.recoveryCodeHashes.length === 0,
        }}
      />

      <PasswordChangePanel />

      <SessionPanel initial={sessions} />

      <DeleteAccountPanel username={user.username} totpEnabled={user.totpEnabled} />
    </div>
  );
}

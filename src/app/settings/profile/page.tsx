import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { signedAvatarUrl } from "@/lib/personal";
import { ProfileSettings } from "@/components/settings/ProfileSettings";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "资料设置" };

export default async function ProfileSettingsPage() {
  const viewer = await getCurrentUser();
  if (!viewer) redirect("/login?next=%2Fsettings%2Fprofile");

  const user = await prisma.user.findUnique({
    where: { id: viewer.id },
    select: { username: true, email: true, displayName: true, bio: true, avatarUrl: true },
  });
  if (!user) notFound();

  return (
    <ProfileSettings
      initial={{
        username: user.username,
        email: user.email,
        displayName: user.displayName,
        bio: user.bio,
        avatarUrl: signedAvatarUrl(user.avatarUrl),
      }}
    />
  );
}

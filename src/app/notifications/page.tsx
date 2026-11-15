import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { NotificationList } from "@/components/notifications/NotificationList";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "通知" };

/**
 * 通知：点赞、评论/回复、关注三类事件。
 * 列表、未读数、已读状态全部走 /api/notifications，本页只负责守门与骨架。
 */
export default async function NotificationsPage() {
  const viewer = await getCurrentUser();
  if (!viewer) redirect("/login?next=%2Fnotifications");

  return (
    <div className="mx-auto max-w-[960px] px-4 py-8 sm:px-6">
      <header className="mb-5 flex flex-wrap items-center gap-2">
        <h1 className="text-2xl font-semibold text-ink">通知</h1>
      </header>
      <span className="title-rule mb-5" aria-hidden="true" />

      <NotificationList />
    </div>
  );
}

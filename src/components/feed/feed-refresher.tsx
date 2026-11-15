"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { VIDEO_COMPLETED_EVENT } from "@/lib/constants/events";

/** 转码完成或窗口重新聚焦时刷新服务端组件，让新视频即时出现在 feed */
export function FeedRefresher() {
  const router = useRouter();

  useEffect(() => {
    const source = new EventSource("/api/events/stream");
    const refresh = () => router.refresh();

    source.addEventListener(VIDEO_COMPLETED_EVENT, refresh);
    window.addEventListener("focus", refresh);

    return () => {
      source.removeEventListener(VIDEO_COMPLETED_EVENT, refresh);
      source.close();
      window.removeEventListener("focus", refresh);
    };
  }, [router]);

  return null;
}

import type { CardVideo } from "@/components/VideoCard";

/** 个人库三个列表共用同一套卡片字段，额外带用户动作时间 */
export type LibraryVideo = CardVideo & {
  favoritedAt?: string;
  savedAt?: string;
  progressSec?: number;
  watchedAt?: string;
};

export type LibraryPage = {
  total: number;
  items: LibraryVideo[];
  nextCursor: string | null;
};

export const ROW_CARD = "rounded-[var(--radius-card)] border border-line bg-surface p-3";

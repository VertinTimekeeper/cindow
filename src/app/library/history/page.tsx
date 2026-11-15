import type { Metadata } from "next";
import { HistoryList } from "@/components/library/HistoryList";

export const metadata: Metadata = { title: "观看历史" };

export default function HistoryPage() {
  return <HistoryList />;
}

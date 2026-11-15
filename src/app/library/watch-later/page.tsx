import type { Metadata } from "next";
import { WatchLaterList } from "@/components/library/WatchLaterList";

export const metadata: Metadata = { title: "稍后再看" };

export default function WatchLaterPage() {
  return <WatchLaterList />;
}

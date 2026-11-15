import type { Metadata } from "next";
import { FavoritesGrid } from "@/components/library/FavoritesGrid";

export const metadata: Metadata = { title: "我的收藏" };

export default function FavoritesPage() {
  return <FavoritesGrid />;
}

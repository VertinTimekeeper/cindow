import { getCurrentUser } from "@/lib/auth";
import { ok } from "@/lib/http";

export async function GET() {
  const user = await getCurrentUser();
  // getCurrentUser 会按 24 小时节流做滑动续期；这里必须 no-store，避免中间层缓存登录态
  return ok({ user }, { headers: { "Cache-Control": "no-store" } });
}

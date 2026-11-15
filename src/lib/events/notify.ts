import { Client } from "pg";
import { VIDEO_COMPLETED_CHANNEL } from "../constants/events";

/**
 * 转码/上传完成后发 NOTIFY。使用短连接，不占 Prisma 连接池；
 * 本地 SQLite 没有 LISTEN/NOTIFY，直接跳过。
 */
export async function notifyVideoCompleted(videoId: string): Promise<void> {
  const url = process.env.DATABASE_URL ?? "";
  if (!url.startsWith("postgres://") && !url.startsWith("postgresql://")) return;

  const client = new Client({ connectionString: url, keepAlive: true });
  try {
    await client.connect();
    // pg_notify 使用 $1/$2 参数，避免把 videoId 拼进 SQL
    await client.query("SELECT pg_notify($1, $2)", [VIDEO_COMPLETED_CHANNEL, videoId]);
  } finally {
    await client.end().catch(() => {});
  }
}

import { Client } from "pg";
import { VIDEO_COMPLETED_CHANNEL } from "@/lib/constants/events";

type Listener = (videoId: string) => void;

// 全进程只保留 1 条池外 pg 连接，SSE 请求在内存里多路复用，不占 Prisma 连接池
const listeners = new Set<Listener>();
let client: Client | null = null;
let connecting = false;
let retryTimer: NodeJS.Timeout | null = null;

function isPostgresUrl(url: string): boolean {
  return url.startsWith("postgres://") || url.startsWith("postgresql://");
}

function scheduleReconnect() {
  if (retryTimer || listeners.size === 0) return;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    void ensureConnected();
  }, 3000);
}

async function ensureConnected() {
  const url = process.env.DATABASE_URL ?? "";
  // 本地 SQLite 骨架没有 LISTEN/NOTIFY，直接跳过，避免启动即报连接错误
  if (!isPostgresUrl(url) || client || connecting || listeners.size === 0) return;

  connecting = true;
  const next = new Client({
    connectionString: url,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
    application_name: "cindow-events",
  });
  client = next;

  const release = () => {
    if (client === next) client = null;
  };

  next.on("notification", (msg) => {
    if (msg.channel !== VIDEO_COMPLETED_CHANNEL || !msg.payload) return;
    for (const listener of listeners) listener(msg.payload);
  });
  next.on("error", () => {
    release();
    void next.end().catch(() => {});
    scheduleReconnect();
  });
  next.on("end", () => {
    release();
    scheduleReconnect();
  });

  try {
    await next.connect();
    await next.query(`LISTEN ${VIDEO_COMPLETED_CHANNEL}`);
  } catch {
    release();
    await next.end().catch(() => {});
    scheduleReconnect();
  } finally {
    connecting = false;
  }
}

/** 订阅转码完成事件；返回取消订阅函数 */
export function subscribeVideoCompleted(listener: Listener): () => void {
  listeners.add(listener);
  void ensureConnected();
  return () => {
    listeners.delete(listener);
    // 最后一个订阅者离开时释放池外连接；end 事件会因 listeners 为空而不再重连
    if (listeners.size === 0 && client) {
      const current = client;
      client = null;
      void current.end().catch(() => {});
    }
  };
}

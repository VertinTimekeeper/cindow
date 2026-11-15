import { getCurrentUser } from "@/lib/auth";
import { apiError } from "@/lib/errors";
import { subscribeVideoCompleted } from "@/lib/events/subscriber";
import { VIDEO_COMPLETED_EVENT } from "@/lib/constants/events";
import { withRouteLog } from "@/lib/route-log";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const HEARTBEAT_MS = 25_000;

async function handleGET(request: Request) {
  // 全站登录可见：未登录不建立长连接，避免公开的事件通道
  const user = await getCurrentUser();
  if (!user) return apiError(401, "UNAUTHORIZED", "请先登录");

  const encoder = new TextEncoder();
  let close = () => {};

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      let unsubscribe = () => {};
      let heartbeat: ReturnType<typeof setInterval> | null = null;

      // abort、cancel、enqueue 失败三条路径共用同一个幂等 cleanup
      const cleanup = () => {
        if (closed) return;
        closed = true;
        if (heartbeat) clearInterval(heartbeat);
        unsubscribe();
        request.signal.removeEventListener("abort", cleanup);
        try {
          controller.close();
        } catch {
          // 已经关闭就忽略
        }
      };

      const send = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          cleanup();
        }
      };

      close = cleanup;
      request.signal.addEventListener("abort", cleanup, { once: true });
      unsubscribe = subscribeVideoCompleted((videoId) => {
        send(`event: ${VIDEO_COMPLETED_EVENT}\ndata: ${JSON.stringify({ videoId })}\n\n`);
      });
      heartbeat = setInterval(() => send(": heartbeat\n\n"), HEARTBEAT_MS);

      // retry 让 EventSource 断线后按固定间隔重连
      send("retry: 3000\n: connected\n\n");
    },
    cancel() {
      close();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}

export const GET = withRouteLog("/api/events/stream", handleGET);

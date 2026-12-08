/**
 * 视频时长上限。
 *
 * 浏览器预检、Route Handler 的 ffprobe 与转码 worker 共用同一口径，
 * 放在独立模块里避免上传组件把整个服务端转码链路打进客户端 bundle。
 */
export const MAX_VIDEO_DURATION_SEC = 120 * 60;
export const MAX_VIDEO_DURATION_MS = MAX_VIDEO_DURATION_SEC * 1000;

/** 与站点其余位置保持一致的 m:ss / h:mm:ss 格式 */
export { formatDuration } from "@/lib/format";

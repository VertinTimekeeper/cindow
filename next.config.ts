import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Prisma 的查询引擎是原生模块，交给 Node 运行时处理，不参与打包；
  // pg 用于 SSE 的池外 LISTEN 连接，同样保持外部依赖
  serverExternalPackages: ["@prisma/client", "pg", "sharp"],
  // 上传的视频可能较大，骨架阶段用本地磁盘承接（详见 PLAN.md 的存储方案）
  experimental: {
    serverActions: {
      bodySizeLimit: "512mb",
    },
  },
  async headers() {
    return [
      {
        // Service Worker 必须能尽快更新，不能被 CDN/浏览器长缓存
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-store, max-age=0, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
    ];
  },
};

export default nextConfig;

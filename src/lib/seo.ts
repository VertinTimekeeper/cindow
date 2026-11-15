import type { Metadata } from "next";

/**
 * 站点的对外身份与社交分享基础信息。
 *
 * 本站是私域自用站（见 docs/decisions.md「证书与站点暴露」与 docs/legal/privacy.md）：
 * 全站 noindex，robots 拒绝抓取。这里的元数据只服务于登录用户与聊天工具的链接预览，
 * 不用于搜索引擎收录。
 */
export const SITE_NAME = "Cindow";
export const SITE_TITLE = "Cindow · 视频社区";
export const SITE_DESCRIPTION = "个人自用的视频社区：登录后可浏览、投稿、评论与发送弹幕。";
export const SITE_LOCALE = "zh_CN";
export const SITE_LANGUAGE = "zh-CN";

/**
 * 读运行时环境变量。
 *
 * 不能写成 `process.env.NEXT_PUBLIC_SITE_URL`：Next 会在构建期把 `NEXT_PUBLIC_*` 的静态成员访问
 * 直接内联成字面量，而生产镜像的 builder 阶段拿不到部署环境的值，内联后站点地址会被写死成
 * 构建机的 localhost。用变量键名取值可以避开内联，改由容器运行期的 env_file 提供。
 */
function runtimeEnv(name: string): string | undefined {
  return process.env[name];
}

/** 站点绝对地址。生产必须设置 NEXT_PUBLIC_SITE_URL；缺失时退回本地开发地址 */
export function siteUrl(): string {
  const configured = runtimeEnv("NEXT_PUBLIC_SITE_URL")?.trim();
  return (configured || "http://localhost:3000").replace(/\/+$/, "");
}

/** 把站内路径转成绝对 URL；已经是绝对地址的保持不变 */
export function absoluteUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  return new URL(path, `${siteUrl()}/`).toString();
}

/** 动态 OG 图地址（见 src/app/api/og/route.ts） */
export function ogImageUrl(params: { title?: string; subtitle?: string } = {}): string {
  const query = new URLSearchParams();
  if (params.title) query.set("title", params.title);
  if (params.subtitle) query.set("subtitle", params.subtitle);
  const suffix = query.toString();
  return absoluteUrl(`/api/og${suffix ? `?${suffix}` : ""}`);
}

/** 折叠空白并截断，避免简介里的换行把 og:description 撑坏 */
export function metaDescription(
  text: string | null | undefined,
  fallback: string,
  maxLength = 160,
): string {
  const normalized = (text ?? "").replace(/\s+/g, " ").trim();
  if (!normalized) return fallback;
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength - 1)}…`;
}

type SocialMetadataOptions = {
  title: string;
  description: string;
  /** 站内路径，用于 canonical 与 og:url */
  path: string;
  type?: "website" | "video.other";
  images?: { url: string; width?: number; height?: number; alt?: string }[];
};

/**
 * 页面级社交元数据：canonical + Open Graph + Twitter 卡片。
 * 未传 images 时回落到动态 OG 图，保证每个页面都有一张可用的分享图。
 */
export function socialMetadata(options: SocialMetadataOptions): Metadata {
  const images =
    options.images && options.images.length > 0
      ? options.images
      : [
          {
            url: ogImageUrl({ title: options.title, subtitle: SITE_NAME }),
            width: 1200,
            height: 630,
            alt: `${options.title} · ${SITE_NAME}`,
          },
        ];

  return {
    alternates: { canonical: options.path },
    openGraph: {
      type: options.type ?? "website",
      title: options.title,
      description: options.description,
      url: options.path,
      siteName: SITE_NAME,
      locale: SITE_LOCALE,
      images,
    },
    twitter: {
      card: "summary_large_image",
      title: options.title,
      description: options.description,
      images: images.map((image) => image.url),
    },
  };
}

/** 秒数转 ISO 8601 时长（JSON-LD 的 duration 用），0 表示数据缺失 */
export function toIsoDuration(seconds: number): string | null {
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  return `PT${hours > 0 ? `${hours}H` : ""}${minutes > 0 ? `${minutes}M` : ""}${secs > 0 ? `${secs}S` : ""}`;
}

/** 把 JSON-LD 嵌进 <script> 前的安全序列化，避免标题里的 </script> 提前闭合标签 */
export function serializeJsonLd(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export type VideoJsonLdInput = {
  id: string;
  title: string;
  description: string;
  coverUrl: string | null;
  durationSec: number;
  publishedAt: Date | null;
  createdAt: Date;
  author: { username: string; displayName: string };
  category: { name: string } | null;
  tags: string[];
  viewCount: number;
  likeCount: number;
  commentCount: number;
  /** 已签名的可播放地址；没有可用源时传 null，不伪造 */
  contentUrl: string | null;
};

/**
 * VideoObject 结构化数据。只写真实存在的字段：
 * 没有封面就不写 thumbnailUrl，没有时长就不写 duration，没有简介就不写 description。
 */
export function videoObjectJsonLd(video: VideoJsonLdInput): Record<string, unknown> {
  const pageUrl = absoluteUrl(`/watch/${video.id}`);
  const duration = toIsoDuration(video.durationSec);
  const description = video.description.replace(/\s+/g, " ").trim();

  return {
    "@context": "https://schema.org",
    "@type": "VideoObject",
    identifier: video.id,
    name: video.title,
    url: pageUrl,
    mainEntityOfPage: { "@type": "WebPage", "@id": pageUrl },
    inLanguage: SITE_LANGUAGE,
    uploadDate: (video.publishedAt ?? video.createdAt).toISOString(),
    ...(description ? { description } : {}),
    ...(video.coverUrl ? { thumbnailUrl: [absoluteUrl(video.coverUrl)] } : {}),
    ...(duration ? { duration } : {}),
    ...(video.contentUrl ? { contentUrl: absoluteUrl(video.contentUrl) } : {}),
    author: {
      "@type": "Person",
      name: video.author.displayName,
      url: absoluteUrl(`/u/${video.author.username}`),
    },
    ...(video.category ? { genre: video.category.name } : {}),
    ...(video.tags.length > 0 ? { keywords: video.tags.join(", ") } : {}),
    interactionStatistic: [
      {
        "@type": "InteractionCounter",
        interactionType: "https://schema.org/WatchAction",
        userInteractionCount: video.viewCount,
      },
      {
        "@type": "InteractionCounter",
        interactionType: "https://schema.org/LikeAction",
        userInteractionCount: video.likeCount,
      },
      {
        "@type": "InteractionCounter",
        interactionType: "https://schema.org/CommentAction",
        userInteractionCount: video.commentCount,
      },
    ],
  };
}

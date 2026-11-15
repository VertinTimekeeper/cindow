import type { MetadataRoute } from "next";
import { absoluteUrl, siteUrl } from "@/lib/seo";

/**
 * robots.txt
 *
 * 本站是私域自用站：不备案、不推广、账号由站长开通，
 * 既定口径是「搜索引擎不应收录」（见 docs/legal/privacy.md 与 docs/decisions.md）。
 * 因此这里保持最保守的整站 Disallow；只放行 robots.txt 与 sitemap.xml 本身，
 * 方便运维工具读取，不向爬虫开放任何站内内容。
 *
 * 若产品方决定开放收录，需要同时调整：Caddyfile 的 X-Robots-Tag、根布局的 robots 元数据、
 * 以及这里的分组规则，三处缺一不可。
 *
 * force-dynamic：robots.txt 里的 Host / Sitemap 用运行期的站点地址拼出，
 * 不能留成构建期静态产物，否则生产镜像（builder 阶段没有站点地址）会写死 localhost。
 */
export const dynamic = "force-dynamic";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/robots.txt", "/sitemap.xml"],
        disallow: "/",
      },
    ],
    sitemap: absoluteUrl("/sitemap.xml"),
    host: siteUrl(),
  };
}

"use client";

import { useState, type CSSProperties, type ReactNode } from "react";

type Ratio = "video" | "square" | "portrait";

/**
 * 全站图片统一入口：封面 / 头像 / 竖版图都走这里。
 *
 * 1. 外框用 aspect-ratio（16:9、1:1、竖版原比例）先把高度占住，
 *    <img> 绝对定位铺满外框，不参与文档流，加载完成前后都不会顶动标题。
 * 2. 加载中显示与主题一致的底色 + 纸纹 + 细渐变微光；加载完成后再淡入图片，
 *    避免“先白后图”的白闪。
 * 3. 加载失败（或本来就没有地址）时整张 <img> 摘掉，换成纯 CSS 的窗棂占位，
 *    不留下浏览器破图图标，也不新增任何图片文件。
 */
export function MediaImage({
  src,
  alt = "",
  ratio = "video",
  width,
  height,
  priority = false,
  className = "",
  imgClassName = "",
  fallback,
  fallbackLabel = "封面暂缺",
}: {
  src?: string | null;
  alt?: string;
  ratio?: Ratio;
  /** 有真实宽高时（尤其竖版）用它们算 aspect-ratio；16:9 / 1:1 已有默认值 */
  width?: number;
  height?: number;
  /** 首屏前 4 张封面才给 true：eager + fetchPriority=high，其余一律 lazy */
  priority?: boolean;
  className?: string;
  imgClassName?: string;
  /** 头像这类需要保留首字回退的，传自定义节点；默认是中式窗棂占位 */
  fallback?: ReactNode;
  fallbackLabel?: string;
}) {
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  const failed = Boolean(src) && failedSrc === src;
  const loaded = Boolean(src) && loadedSrc === src;
  const state: "loading" | "loaded" | "error" = !src || failed ? "error" : loaded ? "loaded" : "loading";

  const intrinsic = intrinsicSize(ratio, width, height);
  const ratioClass = ratio === "video" ? "aspect-video" : ratio === "square" ? "aspect-square" : "";
  // 竖版：有真实宽高就按原比例；没有时固定 3:4 占位，加载完成后也不再改比例
  const style: CSSProperties =
    ratio === "portrait" ? { aspectRatio: `${intrinsic.width} / ${intrinsic.height}` } : {};

  return (
    <span className={`media-frame ${ratioClass} ${className}`} data-state={state} style={style}>
      {src && !failed && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt={alt}
          width={intrinsic.width}
          height={intrinsic.height}
          loading={priority ? "eager" : "lazy"}
          fetchPriority={priority ? "high" : "auto"}
          decoding="async"
          className={`media-img ${imgClassName}`}
          ref={(node) => {
            // 命中缓存时 load 事件可能早于 hydration，用 complete 兜底，避免永远停在 opacity:0
            if (!node || !node.complete) return;
            if (node.naturalWidth > 0) setLoadedSrc(src);
            else setFailedSrc(src);
          }}
          onLoad={() => setLoadedSrc(src)}
          onError={() => setFailedSrc(src)}
        />
      )}

      {state === "error" &&
        (fallback ? (
          <span className="media-fallback media-fallback--plain">{fallback}</span>
        ) : (
          <span className="media-fallback">
            <span className="media-fallback-label">{fallbackLabel}</span>
          </span>
        ))}
    </span>
  );
}

/** 16:9 与 1:1 用固定占位尺寸；竖版优先用调用方给的真实宽高 */
function intrinsicSize(ratio: Ratio, width?: number, height?: number) {
  if (width && height) return { width, height };
  if (ratio === "square") return { width: 80, height: 80 };
  if (ratio === "portrait") return { width: 360, height: 480 };
  return { width: 640, height: 360 };
}

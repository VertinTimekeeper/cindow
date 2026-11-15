import { ICON_16, type IconName } from "./names";

export type { IconName };

/**
 * 统一图标出口：icon(name, size)。
 * - 24 网格 / 方起方收
 * - size ≤16 且有光学档时自动切到 `i-<语义>-16`（设置、点赞这类 16px 必须用光学档）
 * - 描边色一律 currentColor，颜色由父级文字色决定
 */
export function Icon({
  name,
  size = 20,
  className = "",
  label,
}: {
  name: IconName;
  size?: 14 | 16 | 18 | 20 | 24 | 32 | 48;
  className?: string;
  label?: string;
}) {
  const optical = size <= 16 && ICON_16.has(name);
  const href = `#${optical ? `i-${name}-16` : `i-${name}`}`;
  // 16px 档描边略粗，24px 用 1.7，20px 用 1.6，避免小尺寸发灰
  const strokeWidth = size <= 16 ? 2.1 : size <= 20 ? 1.6 : 1.7;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="butt"
      strokeLinejoin="miter"
      className={`inline-block shrink-0 align-[-0.15em] ${className}`}
      role={label ? "img" : undefined}
      aria-hidden={label ? undefined : true}
      aria-label={label}
      focusable="false"
    >
      {label && <title>{label}</title>}
      <use href={href} />
    </svg>
  );
}

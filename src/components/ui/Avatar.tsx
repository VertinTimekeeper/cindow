import { MediaImage } from "./MediaImage";

const SIZE: Record<number, string> = {
  17: "h-[17px] w-[17px] text-[9px]",
  24: "h-6 w-6 text-[10px]",
  32: "h-8 w-8 text-xs",
  40: "h-10 w-10 text-sm",
  56: "h-14 w-14 text-lg",
  80: "h-20 w-20 text-2xl",
};

/**
 * 头像：有图用图，没图用昵称首字（青绿浅底）。
 * ring 给个人主页的 1px 描金外圈，别处不要加。
 */
export function Avatar({
  name,
  src,
  size = 32,
  ring = false,
  square = false,
}: {
  name: string;
  src?: string | null;
  size?: 17 | 24 | 32 | 40 | 56 | 80;
  ring?: boolean;
  square?: boolean;
}) {
  const shape = square ? "rounded-xl" : "rounded-full";
  return (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden bg-accent-soft font-medium text-accent-strong ${SIZE[size]} ${shape} ${
        ring ? "ring-1 ring-gold ring-offset-2 ring-offset-surface" : ""
      }`}
      aria-hidden="true"
    >
      {src ? (
        // 1:1 头像同样走统一图片组件；加载失败时回退到昵称首字，不显示破图
        <MediaImage
          src={src}
          alt=""
          ratio="square"
          className="h-full w-full"
          fallback={name.slice(0, 1)}
        />
      ) : (
        name.slice(0, 1)
      )}
    </span>
  );
}

/**
 * 弹幕模块的对外入口。播放器只需按下面的契约挂载，不要 import 内部文件。
 *
 * ```tsx
 * // 1) 弹幕层盖在视频上（尺寸由播放器测出来；高度建议只给视频上方 70%，
 * //    避免压住底部控制条）
 * <div className="relative">
 *   <video ... />
 *   <DanmakuLayer
 *     videoId={videoId}
 *     currentTime={videoRef.current?.currentTime ?? 0}
 *     playing={!videoRef.current?.paused}
 *     width={box.width}
 *     height={box.height * 0.7}
 *     enabled={danmakuOn}
 *     fontScale="md"
 *     opacity={0.9}
 *     maxOnScreen={24}
 *     playbackRate={videoRef.current?.playbackRate ?? 1}
 *     resetKey={qualityId}   // 切清晰度时换 key，强制清屏重建
 *   />
 * </div>
 *
 * // 2) 发送框放在播放器外面（暂停时也能发）
 * <DanmakuComposer videoId={videoId} currentTime={t} canSend={loggedIn} />
 * ```
 *
 * 约定：
 * - 组件自己按 30 秒分段拉 /api/danmaku，只渲染当前时间点附近的条目；
 * - 收到的时间点大幅跳动（含 seek、切清晰度回跳）会清屏并从新位置重建；
 * - 发送成功后由 DanmakuComposer 写入共享缓存，弹幕层自动可见，无需父子传参；
 * - 时间窗外的弹幕不会被强行塞进画面，轨道全忙时宁可不发。
 */

import { getDanmakuFeed } from "./feed";

export { DanmakuLayer, type DanmakuLayerProps } from "./DanmakuLayer";
export { DanmakuComposer, type DanmakuComposerProps } from "./DanmakuComposer";
export { getDanmakuFeed, resetDanmakuFeeds } from "./feed";
export type { DanmakuItem, DanmakuMode } from "@/lib/danmaku";

/**
 * 切集 / 离开播放页时清空该视频的分段缓存：
 * 已拉取的段与本地插入的弹幕都会被丢弃，重新进入时按新的时间点重新请求，
 * 避免上一集的弹幕串到下一集。
 */
export function clearDanmakuFeed(videoId: string): void {
  getDanmakuFeed(videoId).dispose();
}

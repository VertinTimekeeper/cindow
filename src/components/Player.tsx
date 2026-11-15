"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { formatDuration } from "@/lib/format";
import { parseLocalProgress, resolveResumePoint } from "@/lib/progress-merge";
import { DanmakuComposer, DanmakuLayer, clearDanmakuFeed } from "./danmaku";
import { Icon } from "./icons/Icon";

export type PlayerSource = { id: string; label: string; url: string; height: number };

type TokenPayload = {
  expiresAt: string;
  sources: PlayerSource[];
  coverUrl: string | null;
};

type PlayerMenu = "speed" | "quality" | "more" | "help" | null;

const SEEK_STEP = 5;
const VOLUME_STEP = 0.1;
const DOUBLE_TAP_SEEK = 10;
const DOUBLE_TAP_WINDOW = 280;
const CONTROLS_HIDE_MS = 3000;
const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

const CONTROL_BTN = "player-button flex h-11 w-11 items-center justify-center";
const CONTROL_TEXT_BTN = "player-button flex h-11 items-center gap-1 rounded-md px-2 text-xs";

const SHORTCUT_HINT =
  "空格或回车播放暂停，左右方向键前后 5 秒，上下方向键调音量，M 静音，F 全屏，Esc 退出全屏。";

/** localStorage 不可用（隐私模式 / 被禁用）时静默降级，不影响播放 */
function readLocalProgress(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeLocalProgress(key: string, sec: number, at = Date.now()): void {
  try {
    // 与旧格式（纯数字）共存：新格式带上产生时间，用于和服务端比较新旧
    localStorage.setItem(key, JSON.stringify({ sec: Math.floor(sec), at }));
  } catch {
    /* 忽略 */
  }
}

/** 已缓冲到的时间点：优先取覆盖当前播放位置的区间，否则取最后一段的末尾 */
function bufferedEnd(el: HTMLVideoElement): number {
  const ranges = el.buffered;
  if (!ranges.length) return 0;
  for (let i = 0; i < ranges.length; i += 1) {
    if (ranges.start(i) <= el.currentTime && ranges.end(i) >= el.currentTime) {
      return ranges.end(i);
    }
  }
  return ranges.end(ranges.length - 1);
}

export function Player({
  videoId,
  canSendDanmaku,
  isLoggedIn,
  initialProgress,
}: {
  videoId: string;
  canSendDanmaku: boolean;
  /** 未登录时只用本地进度：不读服务端、不写服务端 */
  isLoggedIn: boolean;
  /** 详情页带下来的服务端续播点；关闭观看历史时是 null */
  initialProgress: { progressSec: number; updatedAt: string } | null;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const shellRef = useRef<HTMLDivElement | null>(null);
  const pendingSeekRef = useRef<{ time: number; resume: boolean } | null>(null);
  // 续播点只合并一次：合并结果落地后不再重算，避免切换清晰度时跳回旧位置
  const resumeAppliedRef = useRef(false);
  const resumeInputRef = useRef<{
    local: ReturnType<typeof parseLocalProgress>;
    server: { progressSec: number; updatedAt: number } | null;
  }>({ local: null, server: null });
  // 服务端写回的节流基线，同时用续播点初始化，避免 seek 后立刻回写同一秒
  const lastSentRef = useRef(0);

  const [playable, setPlayable] = useState<PlayerSource[] | null>(null);
  const [current, setCurrent] = useState<PlayerSource | undefined>(undefined);
  const [poster, setPoster] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const currentRef = useRef<PlayerSource | undefined>(undefined);
  const retriedRef = useRef(false);
  const [danmakuOn, setDanmakuOn] = useState(true);
  const danmakuTouchedRef = useRef(false);
  const [playing, setPlaying] = useState(false);
  const [restoredAt, setRestoredAt] = useState<number | null>(null);
  // 服务端明显更新时展示一次「从上次位置继续」，不选就按从头播处理
  const [resumePrompt, setResumePrompt] = useState<number | null>(null);
  const [notice, setNotice] = useState("");

  // ---------- 自绘控件状态 ----------
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [buffering, setBuffering] = useState(false);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [rate, setRate] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [menu, setMenu] = useState<PlayerMenu>(null);
  const [scrubbing, setScrubbing] = useState(false);
  const [scrubValue, setScrubValue] = useState(0);
  const [hoverValue, setHoverValue] = useState<number | null>(null);
  const [osd, setOsd] = useState("");
  // 弹幕层要按像素算轨道，这里跟随播放器尺寸变化
  const [surface, setSurface] = useState({ width: 0, height: 0 });
  // 每次 seek 自增，作为弹幕层的 resetKey，强制清屏并从新位置重建轨道
  const [seekEpoch, setSeekEpoch] = useState(0);

  const menuRef = useRef<PlayerMenu>(null);
  const scrubbingRef = useRef(false);
  const controlsVisibleRef = useRef(true);
  const hideTimerRef = useRef<number | null>(null);
  const osdTimerRef = useRef<number | null>(null);
  const tapTimerRef = useRef<number | null>(null);
  const lastTapRef = useRef(0);
  const tapStartRef = useRef<{ x: number; y: number } | null>(null);
  const lastBumpRef = useRef(0);

  const progressKey = `cindow:progress:${videoId}`;

  // 播放地址一律来自 token 接口的短时签名，组件不接触未签名的 /media URL
  const loadToken = useCallback(
    async (preserve?: { time: number; resume: boolean }) => {
      try {
        const res = await fetch(`/api/videos/${videoId}/token`, { cache: "no-store" });
        if (res.status === 401) {
          setLoadError("请登录后观看");
          return;
        }
        if (!res.ok) {
          if (currentRef.current) setNotice("播放凭证刷新失败，请刷新页面");
          else setLoadError("无法获取播放凭证，请稍后重试");
          return;
        }
        const data = (await res.json()) as TokenPayload;
        if (!data.sources || data.sources.length === 0) {
          setPlayable([]);
          setCurrent(undefined);
          currentRef.current = undefined;
          setLoadError(null);
          return;
        }

        setPlayable(data.sources);
        setPoster(data.coverUrl ?? null);

        const previousLabel = currentRef.current?.label;
        const next =
          preserve && previousLabel
            ? data.sources.find((source) => source.label === previousLabel) ?? data.sources[0]
            : data.sources[0];
        if (preserve) pendingSeekRef.current = preserve;
        currentRef.current = next;
        setCurrent(next);
        setLoadError(null);
      } catch {
        if (currentRef.current) setNotice("播放凭证刷新失败，请刷新页面");
        else setLoadError("无法获取播放凭证，请稍后重试");
      }
    },
    [videoId],
  );

  useEffect(() => {
    void loadToken();
  }, [loadToken]);

  // 弹幕层按像素分轨道，容器尺寸变化（响应式 / 全屏）时同步一次
  useEffect(() => {
    const shell = shellRef.current;
    if (!shell) return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      setSurface((previous) =>
        previous.width === rect.width && previous.height === rect.height
          ? previous
          : { width: rect.width, height: rect.height },
      );
    });
    observer.observe(shell);
    return () => observer.disconnect();
  }, [current]);

  // 切集 / 卸载时清空该视频的分段缓存，避免上一集的弹幕串到下一集
  useEffect(() => {
    return () => clearDanmakuFeed(videoId);
  }, [videoId]);

  // 弹幕开关的初始值跟随账号偏好；播放器内的切换只影响当前会话，不回写设置。
  useEffect(() => {
    if (!isLoggedIn) return;
    let cancelled = false;
    void fetch("/api/settings/preferences", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { preferences?: { danmakuEnabled?: boolean } } | null) => {
        if (cancelled || danmakuTouchedRef.current) return;
        const value = data?.preferences?.danmakuEnabled;
        if (typeof value === "boolean") setDanmakuOn(value);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isLoggedIn]);

  // ---------- 续播点：本地 + 服务端合并（每次挂载只决定一次）----------
  // 服务端进度由详情页经 getVideoDetail(viewerId) 带下来，未登录 / 关闭观看历史时为 null。
  // 合并规则见 src/lib/progress-merge.ts：取更新时间较新的一份，秒级差异视为等价不提示。
  useEffect(() => {
    const el = videoRef.current;
    if (!el || resumeAppliedRef.current) return;

    resumeInputRef.current = {
      local: parseLocalProgress(readLocalProgress(progressKey)),
      server:
        isLoggedIn && initialProgress
          ? {
              progressSec: initialProgress.progressSec,
              updatedAt: Date.parse(initialProgress.updatedAt),
            }
          : null,
    };

    const apply = () => {
      if (resumeAppliedRef.current) return;
      const duration = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : null;
      const plan = resolveResumePoint({ ...resumeInputRef.current, durationSec: duration });
      resumeAppliedRef.current = true;
      // 以续播点为写回基线：seek 后第一个 timeupdate 不会立刻把同一秒再写一遍。
      // 待用户选择的提示场景仍按当前位置 0 起算，避免「还没选」就把服务端进度压回开头。
      lastSentRef.current = plan.showResumePrompt ? 0 : plan.startAt;

      if (plan.showResumePrompt) {
        setResumePrompt(plan.startAt);
        return;
      }
      if (plan.startAt > 0) {
        el.currentTime = plan.startAt;
        setRestoredAt(plan.startAt);
        window.setTimeout(() => setRestoredAt(null), 5000);
      }
    };

    if (el.readyState >= 1) apply();
    el.addEventListener("loadedmetadata", apply);
    return () => el.removeEventListener("loadedmetadata", apply);
  }, [current?.id, initialProgress, isLoggedIn, progressKey]);

  // ---------- 播放进度记忆（本地）----------
  // 这里只负责写；读取与合并统一在上面，避免两处各读一次互相覆盖。
  // 仍然每 5 秒最多写一次，不因为加了读端提高频率。
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;

    let lastSaved = 0;
    const save = () => {
      // 只存原始 currentTime，倍速播放不做换算
      writeLocalProgress(progressKey, Math.floor(el.currentTime));
    };
    const onTimeUpdate = () => {
      if (Math.abs(el.currentTime - lastSaved) >= 5) {
        lastSaved = el.currentTime;
        save();
      }
    };

    el.addEventListener("timeupdate", onTimeUpdate);
    el.addEventListener("pause", save);
    return () => {
      el.removeEventListener("timeupdate", onTimeUpdate);
      el.removeEventListener("pause", save);
    };
  }, [progressKey, current?.id]);

  // ---------- 播放进度写回服务端 ----------
  // 历史列表与「未看完」筛选读的是 WatchHistory，本地 localStorage 只负责续播点。
  // 节流保持原样：每 15 秒最多写一次，暂停 / 切到后台 / 关页面时补一次，keepalive 保证卸载后也能发出。
  // 带 clientUpdatedAt，由服务端按「产生时间较新者」裁决；applied=false 表示服务端已有更新的进度，
  // 此时只把本地续播点对齐服务端，不往回覆盖，也不打断当前播放。
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !isLoggedIn) return;

    const send = () => {
      const sec = Math.floor(el.currentTime);
      if (sec < 1 || Math.abs(sec - lastSentRef.current) < 5) return;
      lastSentRef.current = sec;
      void fetch(`/api/videos/${videoId}/progress`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ progressSec: sec, clientUpdatedAt: new Date().toISOString() }),
        keepalive: true,
      })
        .then(async (res) => {
          if (!res.ok) return;
          const data = (await res.json()) as {
            applied?: boolean;
            progressSec?: number;
            updatedAt?: string;
          };
          if (data.applied === false && typeof data.progressSec === "number") {
            const at = data.updatedAt ? Date.parse(data.updatedAt) : Date.now();
            writeLocalProgress(progressKey, data.progressSec, Number.isFinite(at) ? at : Date.now());
          }
        })
        .catch(() => {});
    };

    const onTimeUpdate = () => {
      if (Math.abs(el.currentTime - lastSentRef.current) >= 15) send();
    };
    const onHidden = () => {
      if (document.visibilityState === "hidden") send();
    };

    el.addEventListener("timeupdate", onTimeUpdate);
    el.addEventListener("pause", send);
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", send);
    return () => {
      el.removeEventListener("timeupdate", onTimeUpdate);
      el.removeEventListener("pause", send);
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", send);
    };
  }, [videoId, current?.id, isLoggedIn, progressKey]);

  // ---------- 切换清晰度：保持时间点 ----------
  useEffect(() => {
    const el = videoRef.current;
    const pending = pendingSeekRef.current;
    if (!el || !pending) return;

    const handler = () => {
      el.currentTime = Math.min(pending.time, Math.max(0, el.duration - 0.5));
      if (pending.resume) void el.play().catch(() => {});
      el.removeEventListener("loadedmetadata", handler);
      pendingSeekRef.current = null;
    };
    el.addEventListener("loadedmetadata", handler);
    return () => el.removeEventListener("loadedmetadata", handler);
    // 重新取 token 时清晰度 id 不变但签名 URL 变了，也要重新按记录点续播
  }, [current?.id, current?.url]);

  // ---------- 自绘控件：控制条显隐 ----------
  const bumpControls = useCallback(() => {
    setControlsVisible(true);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = window.setTimeout(() => {
      const el = videoRef.current;
      const shell = shellRef.current;
      if (!el || el.paused || menuRef.current || scrubbingRef.current) return;
      // 只对键盘焦点让步：鼠标点过的按钮不应让控制条一直挂着
      let keyboardFocused = false;
      try {
        keyboardFocused = Boolean(shell?.querySelector(":focus-visible"));
      } catch {
        keyboardFocused = false;
      }
      if (keyboardFocused) return;
      setControlsVisible(false);
    }, CONTROLS_HIDE_MS);
  }, []);

  useEffect(() => {
    menuRef.current = menu;
    if (menu) {
      setControlsVisible(true);
      if (hideTimerRef.current) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    } else if (!videoRef.current?.paused) {
      bumpControls();
    }
  }, [menu, bumpControls]);

  useEffect(() => {
    scrubbingRef.current = scrubbing;
  }, [scrubbing]);

  useEffect(() => {
    controlsVisibleRef.current = controlsVisible;
  }, [controlsVisible]);

  useEffect(() => {
    if (!playing) {
      setControlsVisible(true);
      if (hideTimerRef.current) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    }
  }, [playing]);

  useEffect(() => {
    const onPointerDownOutside = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (target?.closest("[data-player-menu]")) return;
      setMenu(null);
    };
    if (menu) document.addEventListener("pointerdown", onPointerDownOutside);
    return () => document.removeEventListener("pointerdown", onPointerDownOutside);
  }, [menu]);

  useEffect(
    () => () => {
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
      if (osdTimerRef.current) window.clearTimeout(osdTimerRef.current);
      if (tapTimerRef.current) window.clearTimeout(tapTimerRef.current);
    },
    [],
  );

  // 全屏状态由浏览器决定，按钮只负责发起请求
  useEffect(() => {
    const onChange = () => setIsFullscreen(document.fullscreenElement === shellRef.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  function flash(message: string) {
    setOsd(message);
    if (osdTimerRef.current) window.clearTimeout(osdTimerRef.current);
    osdTimerRef.current = window.setTimeout(() => setOsd(""), 1200);
  }

  function togglePlay() {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) void el.play().catch(() => {});
    else el.pause();
    bumpControls();
  }

  function seekBy(delta: number) {
    const el = videoRef.current;
    if (!el) return;
    const max = Number.isFinite(el.duration) ? Math.max(0, el.duration - 0.1) : Number.POSITIVE_INFINITY;
    el.currentTime = Math.min(Math.max(0, el.currentTime + delta), max);
    bumpControls();
  }

  function applyVolume(next: number) {
    const el = videoRef.current;
    if (!el) return;
    const value = Math.min(1, Math.max(0, next));
    el.volume = value;
    el.muted = value === 0;
    setVolume(value);
    setMuted(el.muted);
    flash(value === 0 ? "已静音" : `音量 ${Math.round(value * 100)}%`);
    bumpControls();
  }

  function toggleMute() {
    const el = videoRef.current;
    if (!el) return;
    el.muted = !el.muted;
    if (!el.muted && el.volume === 0) el.volume = 0.5;
    setMuted(el.muted);
    setVolume(el.volume);
    flash(el.muted ? "已静音" : `音量 ${Math.round(el.volume * 100)}%`);
    bumpControls();
  }

  function changeRate(next: number) {
    const el = videoRef.current;
    if (!el) return;
    el.playbackRate = next;
    setRate(next);
    setMenu(null);
    flash(`${next}x 播放`);
    bumpControls();
  }

  async function toggleFullscreen() {
    const shell = shellRef.current;
    const video = videoRef.current;
    if (!shell) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (shell.requestFullscreen) {
        await shell.requestFullscreen();
      } else {
        // iPhone Safari 不支持元素级全屏，退回视频原生全屏
        (video as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null)?.webkitEnterFullscreen?.();
      }
    } catch {
      /* 用户拒绝或浏览器不允许时保持原状 */
    }
    bumpControls();
  }

  function toggleDanmaku() {
    danmakuTouchedRef.current = true;
    setDanmakuOn((value) => !value);
  }

  function syncTimeline(el: HTMLVideoElement) {
    setCurrentTime(el.currentTime);
    setBuffered(bufferedEnd(el));
    if (Number.isFinite(el.duration)) setDuration(el.duration);
  }

  function beginScrub(el: HTMLInputElement) {
    const video = videoRef.current;
    const value = Number(el.value);
    // 直接写 ref：pointerdown 后紧接着的 change 事件不能提前落位
    scrubbingRef.current = true;
    setScrubbing(true);
    setScrubValue(Number.isFinite(value) ? value : video?.currentTime ?? 0);
  }

  function updateScrub(el: HTMLInputElement) {
    const value = Number(el.value);
    setScrubValue(value);
    // 键盘调进度时没有按压阶段，直接落位；指针拖动等松手再落位
    if (!scrubbingRef.current) {
      const video = videoRef.current;
      if (video) {
        video.currentTime = Math.min(
          Math.max(0, value),
          Number.isFinite(video.duration) ? Math.max(0, video.duration - 0.1) : value,
        );
      }
      setCurrentTime(value);
      bumpControls();
    }
  }

  function commitScrub(el: HTMLInputElement) {
    const value = Number(el.value);
    const video = videoRef.current;
    if (video) {
      video.currentTime = Math.min(
        Math.max(0, value),
        Number.isFinite(video.duration) ? Math.max(0, video.duration - 0.1) : value,
      );
    }
    scrubbingRef.current = false;
    setScrubValue(value);
    setScrubbing(false);
    setHoverValue(null);
    bumpControls();
  }

  function handleSurfacePointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (event.pointerType === "mouse") return;
    tapStartRef.current = { x: event.clientX, y: event.clientY };
  }

  function handleSurfacePointerUp(event: React.PointerEvent<HTMLDivElement>) {
    if (event.pointerType === "mouse") {
      if (event.button === 0) {
        togglePlay();
        bumpControls();
      }
      return;
    }

    const start = tapStartRef.current;
    tapStartRef.current = null;
    // 手指在播放区上下滑动时是滚页面，不当作点击
    if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 12) return;

    const now = Date.now();
    if (now - lastTapRef.current <= DOUBLE_TAP_WINDOW) {
      lastTapRef.current = 0;
      if (tapTimerRef.current) {
        window.clearTimeout(tapTimerRef.current);
        tapTimerRef.current = null;
      }
      const rect = event.currentTarget.getBoundingClientRect();
      const forward = event.clientX - rect.left >= rect.width / 2;
      seekBy(forward ? DOUBLE_TAP_SEEK : -DOUBLE_TAP_SEEK);
      flash(forward ? `快进 ${DOUBLE_TAP_SEEK} 秒` : `后退 ${DOUBLE_TAP_SEEK} 秒`);
      return;
    }

    lastTapRef.current = now;
    if (tapTimerRef.current) window.clearTimeout(tapTimerRef.current);
    tapTimerRef.current = window.setTimeout(() => {
      tapTimerRef.current = null;
      if (controlsVisibleRef.current) {
        if (hideTimerRef.current) {
          window.clearTimeout(hideTimerRef.current);
          hideTimerRef.current = null;
        }
        setControlsVisible(false);
      } else {
        bumpControls();
      }
    }, DOUBLE_TAP_WINDOW);
  }

  function handleShellPointerMove() {
    const now = Date.now();
    if (now - lastBumpRef.current < 200) return;
    lastBumpRef.current = now;
    if (menuRef.current) return;
    bumpControls();
  }

  // ---------- 键盘：输入框、按钮、进度条内不抢按键 ----------
  const keyHandlerRef = useRef<(event: KeyboardEvent) => void>(() => {});
  keyHandlerRef.current = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing) return;

    if (event.key === "Escape") {
      if (menuRef.current) {
        setMenu(null);
        return;
      }
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
      return;
    }

    const target = event.target as HTMLElement | null;
    const isRange =
      target?.tagName === "INPUT" && (target as HTMLInputElement).type === "range";
    const isTextField =
      Boolean(target) &&
      (target!.isContentEditable ||
        ((target!.tagName === "INPUT" || target!.tagName === "TEXTAREA") && !isRange) ||
        target!.tagName === "SELECT");
    if (isTextField) return;
    if (target?.closest("button, a, [role='menu'], [role='menuitem']")) return;
    // 焦点在进度条 / 音量条上时，方向键交给原生 range，其余快捷键仍可用
    if ((isRange || target?.closest("[role='slider']")) && event.key.startsWith("Arrow")) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;

    switch (event.key) {
      case " ":
      case "Enter":
        event.preventDefault();
        togglePlay();
        break;
      case "ArrowLeft":
        event.preventDefault();
        seekBy(-SEEK_STEP);
        flash(`后退 ${SEEK_STEP} 秒`);
        break;
      case "ArrowRight":
        event.preventDefault();
        seekBy(SEEK_STEP);
        flash(`快进 ${SEEK_STEP} 秒`);
        break;
      case "ArrowUp":
        event.preventDefault();
        applyVolume((videoRef.current?.volume ?? volume) + VOLUME_STEP);
        break;
      case "ArrowDown":
        event.preventDefault();
        applyVolume((videoRef.current?.volume ?? volume) - VOLUME_STEP);
        break;
      case "m":
      case "M":
        event.preventDefault();
        toggleMute();
        break;
      case "f":
      case "F":
        event.preventDefault();
        void toggleFullscreen();
        break;
      default:
        break;
    }
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => keyHandlerRef.current(event);
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  // ---------- 播放 ----------
  function switchQuality(next: PlayerSource) {
    const el = videoRef.current;
    if (!el || next.id === current?.id) return;
    pendingSeekRef.current = { time: el.currentTime, resume: !el.paused };
    currentRef.current = next;
    setCurrent(next);
    setMenu(null);
    flash(`清晰度 ${next.label}`);
  }

  /** 接受服务端续播点：seek 后直接播；元数据还没到就交给 pendingSeek 在 loadedmetadata 时补 */
  function resumeFromPrompt() {
    const el = videoRef.current;
    const at = resumePrompt;
    setResumePrompt(null);
    if (!el || at === null) return;

    const target = Math.max(0, Math.min(at, Number.isFinite(el.duration) ? el.duration - 0.5 : at));
    lastSentRef.current = target;
    if (el.readyState >= 1) {
      el.currentTime = target;
      void el.play().catch(() => {});
    } else {
      pendingSeekRef.current = { time: target, resume: true };
    }
  }

  /** 忽略提示：从 0 开始播，后续写回按新的观看行为算 */
  function startFromBeginning() {
    const el = videoRef.current;
    setResumePrompt(null);
    if (!el) return;
    lastSentRef.current = 0;
    if (el.readyState >= 1) el.currentTime = 0;
    void el.play().catch(() => {});
  }

  /**
   * 播放中签名过期会得到 403 + X-Cindow-Auth: EXPIRED。
   * 这里用当前进度重新换一次 token 续播，最多重试一次，避免死循环。
   */
  async function handleVideoError() {
    const el = videoRef.current;
    const active = currentRef.current;
    if (!el || !active || retriedRef.current) return;

    const time = el.currentTime;
    const resume = !el.paused;
    try {
      const probe = await fetch(active.url, { method: "HEAD", cache: "no-store" });
      if (probe.status !== 403 || probe.headers.get("X-Cindow-Auth") !== "EXPIRED") return;
    } catch {
      return;
    }

    retriedRef.current = true;
    await loadToken({ time, resume });
  }

  function handleSeeking() {
    const el = videoRef.current;
    if (!el) return;
    // 用户自己拖了进度条，续播提示就没有意义了
    setResumePrompt(null);
    // 弹幕层跟随自绘进度条：seek 时换 resetKey，清屏并按新位置重建轨道
    setSeekEpoch((value) => value + 1);
    setCurrentTime(el.currentTime);
  }

  if (!current) {
    return (
      <div className="flex aspect-video w-full items-center justify-center rounded-[var(--radius-card)] bg-ink px-4 text-center text-sm text-surface/70">
        {loadError ?? (playable === null ? "正在获取播放凭证…" : "该视频还没有可播放的转码产物")}
      </div>
    );
  }

  const playedTime = scrubbing ? scrubValue : Math.min(currentTime, duration || currentTime);
  const playedPercent = duration > 0 ? Math.min(100, Math.max(0, (playedTime / duration) * 100)) : 0;
  const bufferedPercent = duration > 0 ? Math.min(100, Math.max(0, (buffered / duration) * 100)) : 0;
  const previewTime = scrubbing ? scrubValue : hoverValue;
  const previewPercent =
    previewTime !== null && duration > 0
      ? Math.min(97, Math.max(3, (previewTime / duration) * 100))
      : 0;
  const volumePercent = muted ? 0 : Math.round(volume * 100);

  return (
    <div>
      <div
        ref={shellRef}
        role="region"
        aria-label="视频播放器"
        className="player-shell relative aspect-video w-full rounded-[var(--radius-card)] bg-black"
        onPointerMove={handleShellPointerMove}
        onFocusCapture={bumpControls}
      >
        <p id="player-shortcuts-hint" className="sr-only">
          {SHORTCUT_HINT}
        </p>

        <div className="absolute inset-0 overflow-hidden rounded-[inherit]">
          <video
            ref={videoRef}
            src={current.url}
            poster={poster ?? undefined}
            playsInline
            preload="metadata"
            aria-label="视频画面"
            aria-describedby="player-shortcuts-hint"
            className="h-full w-full object-contain"
            onPlay={() => {
              // 成功播起来说明新签名可用，允许下一次过期时再自动续签一次
              retriedRef.current = false;
              setPlaying(true);
              setBuffering(false);
              // 直接点播放 = 不接受续播提示，按从头播处理
              setResumePrompt(null);
              bumpControls();
            }}
            onPause={() => {
              setPlaying(false);
              setBuffering(false);
            }}
            onSeeking={handleSeeking}
            onTimeUpdate={(e) => syncTimeline(e.currentTarget)}
            onLoadedMetadata={(e) => syncTimeline(e.currentTarget)}
            onLoadedData={(e) => syncTimeline(e.currentTarget)}
            onDurationChange={(e) => syncTimeline(e.currentTarget)}
            onProgress={(e) => syncTimeline(e.currentTarget)}
            onSeeked={(e) => {
              syncTimeline(e.currentTarget);
              setBuffering(false);
            }}
            onWaiting={() => setBuffering(true)}
            onPlaying={() => setBuffering(false)}
            onCanPlay={(e) => {
              syncTimeline(e.currentTarget);
              setBuffering(false);
            }}
            onVolumeChange={(e) => {
              setVolume(e.currentTarget.volume);
              setMuted(e.currentTarget.muted || e.currentTarget.volume === 0);
            }}
            onRateChange={(e) => setRate(e.currentTarget.playbackRate)}
            onError={() => {
              setBuffering(false);
              void handleVideoError();
            }}
          />

          {/* 弹幕层：时间轴直接取自 video.currentTime，高度只占上方 70% 避免压住控制条 */}
          <div className="pointer-events-none absolute inset-x-0 top-0 h-[70%] overflow-hidden">
            <DanmakuLayer
              videoId={videoId}
              currentTime={currentTime}
              playing={playing}
              width={surface.width}
              height={surface.height * 0.7}
              enabled={danmakuOn}
              fontScale="md"
              opacity={0.9}
              maxOnScreen={24}
              playbackRate={rate}
              resetKey={`${current.id}:${seekEpoch}`}
            />
          </div>

          {/* 指针操作层：桌面单击播放/暂停，触屏单击显隐控制条、双击快进/后退 */}
          <div
            aria-hidden="true"
            className="absolute inset-0 z-10 select-none"
            style={{ touchAction: "manipulation" }}
            onPointerDown={handleSurfacePointerDown}
            onPointerUp={handleSurfacePointerUp}
          />

          {restoredAt !== null && (
            <div
              role="status"
              className="player-float pointer-events-none absolute left-3 top-3 z-30 rounded-full px-3 py-1 text-xs"
            >
              已从 {formatDuration(restoredAt)} 继续播放
            </div>
          )}

          {osd && (
            <div
              role="status"
              aria-live="polite"
              className="player-float pointer-events-none absolute left-1/2 top-4 z-40 -translate-x-1/2 whitespace-nowrap rounded-full px-3 py-1 text-xs"
            >
              {osd}
            </div>
          )}

          {buffering && (
            <div
              role="status"
              aria-live="polite"
              className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-black/30 text-xs text-[color:var(--on-gradient)]/85"
            >
              <span className="player-spinner" aria-hidden="true" />
              缓冲中…
            </div>
          )}

          {!playing && controlsVisible && !buffering && resumePrompt === null && (
            <button
              type="button"
              onClick={togglePlay}
              aria-label="播放"
              className="player-big-play absolute left-1/2 top-1/2 z-20 flex h-16 w-16 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full transition hover:scale-[1.04]"
            >
              <Icon name="play" size={32} />
            </button>
          )}

          {/* 服务端明显更新时的一次性续播提示：不选就按从头播处理 */}
          {resumePrompt !== null && (
            <div className="player-float absolute inset-x-3 bottom-[100px] z-40 rounded-[var(--radius-card)] px-3 py-2 sm:inset-x-auto sm:bottom-[112px] sm:left-3 sm:max-w-xs">
              <p className="text-xs leading-5 text-[color:var(--on-gradient)]/85">上次看到 {formatDuration(resumePrompt)}</p>
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  onClick={resumeFromPrompt}
                  className="min-h-9 rounded-md bg-surface px-3 text-xs font-medium text-ink transition hover:opacity-90"
                >
                  从上次位置继续
                </button>
                <button
                  type="button"
                  onClick={startFromBeginning}
                  className="min-h-9 rounded-md border border-[color:var(--on-gradient)]/40 px-3 text-xs text-[color:var(--on-gradient)] transition hover:border-[color:var(--on-gradient)]/70"
                >
                  从头播放
                </button>
              </div>
            </div>
          )}
        </div>

        {/* 控制条单独放在裁剪层之外，弹层才能越过播放器边界 */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-30">
          <div
            className={`player-controls rounded-b-[inherit] px-2 pb-1 pt-4 transition-opacity duration-200 sm:px-3 sm:pt-6 ${
              controlsVisible ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0"
            }`}
          >
            <div
              className="relative"
              onPointerMove={(e) => {
                if (e.pointerType === "touch") return;
                if (duration <= 0) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
                setHoverValue(ratio * duration);
              }}
              onPointerLeave={() => {
                if (!scrubbingRef.current) setHoverValue(null);
              }}
            >
              {previewTime !== null && duration > 0 && (
                <span
                  className="pointer-events-none absolute bottom-full z-10 mb-2 -translate-x-1/2 rounded-md bg-[rgb(24_19_12_/_0.86)] px-2 py-0.5 text-2xs tabular-nums text-[color:var(--on-gradient)]"
                  style={{ left: `${previewPercent}%` }}
                >
                  {formatDuration(previewTime)}
                </span>
              )}

              <div className="relative flex h-7 items-center">
                <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-[rgb(255_252_246_/_0.26)]">
                  <span
                    className="absolute inset-y-0 left-0 bg-[rgb(255_252_246_/_0.34)]"
                    style={{ width: `${bufferedPercent}%` }}
                  />
                  <span className="g-fill absolute inset-y-0 left-0" style={{ width: `${playedPercent}%` }} />
                </div>
                <span
                  className="player-knob pointer-events-none absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[color:var(--on-gradient)]"
                  style={{ left: `${playedPercent}%` }}
                />
                <input
                  type="range"
                  min={0}
                  max={duration > 0 ? duration : 1}
                  step={0.1}
                  value={Math.min(playedTime, duration > 0 ? duration : 1)}
                  disabled={duration <= 0}
                  role="slider"
                  aria-label="播放进度"
                  aria-valuemin={0}
                  aria-valuemax={Math.round(duration)}
                  aria-valuenow={Math.round(playedTime)}
                  aria-valuetext={`${formatDuration(playedTime)} / ${formatDuration(duration)}`}
                  className="player-scrub absolute inset-0 h-full w-full cursor-pointer disabled:cursor-default"
                  onPointerDown={(e) => beginScrub(e.currentTarget)}
                  onChange={(e) => updateScrub(e.currentTarget)}
                  onPointerUp={(e) => commitScrub(e.currentTarget)}
                  onPointerCancel={(e) => commitScrub(e.currentTarget)}
                  onBlur={(e) => {
                    if (scrubbingRef.current) commitScrub(e.currentTarget);
                  }}
                />
              </div>
            </div>

            <div className="flex items-center gap-0.5 sm:gap-1">
              <button
                type="button"
                onClick={togglePlay}
                className={CONTROL_BTN}
                title={playing ? "暂停 (空格)" : "播放 (空格)"}
                aria-label={playing ? "暂停" : "播放"}
              >
                <Icon name={playing ? "pause" : "play"} size={20} />
              </button>

              <span className="whitespace-nowrap px-1 text-xs tabular-nums text-[color:var(--on-gradient)]/85">
                {formatDuration(playedTime)} / {formatDuration(duration)}
              </span>

              <span className="flex-1" />

              {/* 宽屏：次要控件直接铺开 */}
              <div className="hidden items-center gap-0.5 sm:flex">
                <button
                  type="button"
                  onClick={toggleMute}
                  className={CONTROL_BTN}
                  title={muted ? "取消静音 (M)" : "静音 (M)"}
                  aria-label={muted ? "取消静音" : "静音"}
                  aria-pressed={muted}
                >
                  <Icon name={muted || volume === 0 ? "mute" : "volume"} size={20} />
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={muted ? 0 : volume}
                  aria-label={`音量 ${volumePercent}%`}
                  className="player-volume w-16"
                  onChange={(e) => applyVolume(Number(e.target.value))}
                />

                <div className="relative">
                  <button
                    type="button"
                    data-player-menu
                    onClick={() => setMenu(menu === "speed" ? null : "speed")}
                    className={CONTROL_TEXT_BTN}
                    title="播放速度"
                    aria-label={`播放速度 ${rate}x`}
                    aria-haspopup="menu"
                    aria-expanded={menu === "speed"}
                  >
                    {rate}x
                  </button>
                </div>

                {playable && playable.length > 1 && (
                  <button
                    type="button"
                    data-player-menu
                    onClick={() => setMenu(menu === "quality" ? null : "quality")}
                    className={CONTROL_TEXT_BTN}
                    title="清晰度"
                    aria-label={`清晰度 ${current.label}`}
                    aria-haspopup="menu"
                    aria-expanded={menu === "quality"}
                  >
                    {current.label}
                  </button>
                )}

                <button
                  type="button"
                  onClick={toggleDanmaku}
                  className={`${CONTROL_TEXT_BTN} ${danmakuOn ? "text-[color:var(--on-gradient)]" : "text-[color:var(--on-gradient)]/55"}`}
                  title={danmakuOn ? "关闭弹幕" : "打开弹幕"}
                  aria-pressed={danmakuOn}
                >
                  <Icon name="danmaku" size={18} />
                  弹幕
                </button>

                <button
                  type="button"
                  data-player-menu
                  onClick={() => setMenu(menu === "help" ? null : "help")}
                  className={CONTROL_BTN}
                  title="快捷键说明"
                  aria-label="快捷键说明"
                  aria-haspopup="dialog"
                  aria-expanded={menu === "help"}
                >
                  <Icon name="info" size={20} />
                </button>
              </div>

              {/* 窄屏（<640px）：次要控件进「更多」，主行只留播放、时间、更多、全屏 */}
              <div className="sm:hidden">
                <button
                  type="button"
                  data-player-menu
                  onClick={() => setMenu(menu === "more" ? null : "more")}
                  className={CONTROL_BTN}
                  title="更多操作"
                  aria-label="更多操作"
                  aria-haspopup="dialog"
                  aria-expanded={menu === "more"}
                >
                  <Icon name="more" size={20} />
                </button>
              </div>

              <button
                type="button"
                onClick={() => void toggleFullscreen()}
                className={CONTROL_BTN}
                title={isFullscreen ? "退出全屏 (Esc)" : "全屏 (F)"}
                aria-label={isFullscreen ? "退出全屏" : "全屏"}
                aria-pressed={isFullscreen}
              >
                <Icon name="fullscreen" size={20} />
              </button>
            </div>
          </div>

          {/* 弹层与毛玻璃控制条同级，避免毛玻璃里再套毛玻璃 */}
          {menu === "speed" && (
            <div
              data-player-menu
              role="menu"
              aria-label="播放速度"
              className="player-float pointer-events-auto absolute bottom-full right-2 z-50 mb-2 w-36 rounded-[var(--radius-card)] p-1"
            >
              {PLAYBACK_RATES.map((item) => (
                <button
                  key={item}
                  type="button"
                  role="menuitemradio"
                  aria-checked={rate === item}
                  onClick={() => changeRate(item)}
                  className="player-button flex h-11 w-full items-center justify-between rounded-md px-2 text-xs"
                >
                  <span>{item}x</span>
                  {rate === item && <Icon name="check" size={16} />}
                </button>
              ))}
            </div>
          )}

          {menu === "quality" && playable && playable.length > 1 && (
            <div
              data-player-menu
              role="menu"
              aria-label="清晰度"
              className="player-float pointer-events-auto absolute bottom-full right-2 z-50 mb-2 w-40 rounded-[var(--radius-card)] p-1"
            >
              {playable.map((source) => (
                <button
                  key={source.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={current.id === source.id}
                  onClick={() => switchQuality(source)}
                  className="player-button flex h-11 w-full items-center justify-between rounded-md px-2 text-xs"
                >
                  <span>{source.label}</span>
                  {current.id === source.id && <Icon name="check" size={16} />}
                </button>
              ))}
            </div>
          )}

          {menu === "more" && (
            <div
              data-player-menu
              role="group"
              aria-label="更多操作"
              className="player-float pointer-events-auto absolute bottom-full right-2 z-50 mb-2 max-h-[min(70vh,320px)] w-[288px] max-w-[calc(100%_-_1rem)] overflow-y-auto rounded-[var(--radius-card)] p-2 text-xs"
            >
              <div className="flex items-center justify-between gap-2 px-1.5">
                <span className="text-[color:var(--on-gradient)]/85">弹幕</span>
                <button
                  type="button"
                  onClick={toggleDanmaku}
                  aria-pressed={danmakuOn}
                  aria-label={danmakuOn ? "关闭弹幕" : "打开弹幕"}
                  className="player-button flex h-11 min-w-[64px] items-center justify-center gap-1 rounded-md px-2 text-xs"
                >
                  <Icon name="danmaku" size={18} />
                  {danmakuOn ? "开" : "关"}
                </button>
              </div>

              <div className="mt-1 border-t border-[color:var(--on-gradient)]/15 px-1.5 pt-2">
                <p className="text-[color:var(--on-gradient)]/70">倍速</p>
                <div className="mt-1 flex flex-wrap gap-1">
                  {PLAYBACK_RATES.map((item) => (
                    <button
                      key={item}
                      type="button"
                      onClick={() => changeRate(item)}
                      aria-pressed={rate === item}
                      className={`player-button flex h-11 min-w-11 items-center justify-center rounded-md px-2 text-xs ${
                        rate === item ? "bg-[rgb(255_252_246_/_0.18)]" : ""
                      }`}
                    >
                      {item}x
                    </button>
                  ))}
                </div>
              </div>

              {playable && playable.length > 1 && (
                <div className="mt-2 border-t border-[color:var(--on-gradient)]/15 px-1.5 pt-2">
                  <p className="text-[color:var(--on-gradient)]/70">清晰度</p>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {playable.map((source) => (
                      <button
                        key={source.id}
                        type="button"
                        onClick={() => switchQuality(source)}
                        aria-pressed={current.id === source.id}
                        className={`player-button flex h-11 min-w-11 items-center justify-center rounded-md px-2 text-xs ${
                          current.id === source.id ? "bg-[rgb(255_252_246_/_0.18)]" : ""
                        }`}
                      >
                        {source.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="mt-2 border-t border-[color:var(--on-gradient)]/15 px-1.5 pt-2">
                <p className="text-[color:var(--on-gradient)]/70">音量</p>
                <div className="mt-1 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={toggleMute}
                    className="player-button flex h-11 w-11 items-center justify-center rounded-md"
                    aria-label={muted ? "取消静音" : "静音"}
                    aria-pressed={muted}
                  >
                    <Icon name={muted || volume === 0 ? "mute" : "volume"} size={20} />
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={muted ? 0 : volume}
                    aria-label={`音量 ${volumePercent}%`}
                    className="player-volume min-w-0 flex-1"
                    onChange={(e) => applyVolume(Number(e.target.value))}
                  />
                </div>
              </div>

              <button
                type="button"
                onClick={() => setMenu("help")}
                className="player-button mt-2 flex h-11 w-full items-center gap-2 rounded-md border-t border-[color:var(--on-gradient)]/15 px-2 text-xs"
              >
                <Icon name="info" size={18} />
                快捷键说明
              </button>
            </div>
          )}

          {menu === "help" && (
            <div
              data-player-menu
              role="dialog"
              aria-label="快捷键说明"
              className="player-float pointer-events-auto absolute bottom-full right-2 z-50 mb-2 max-h-[min(70vh,320px)] w-[280px] max-w-[calc(100%_-_1rem)] overflow-y-auto rounded-[var(--radius-card)] p-3 text-xs"
            >
              <p className="font-medium text-[color:var(--on-gradient)]">播放器快捷键</p>
              <dl className="mt-2 space-y-1.5 text-[color:var(--on-gradient)]/80">
                <div className="flex items-center justify-between gap-3">
                  <dt>播放 / 暂停</dt>
                  <dd className="text-[color:var(--on-gradient)]">空格 / 回车</dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt>后退 / 前进 5 秒</dt>
                  <dd className="text-[color:var(--on-gradient)]">← / →</dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt>音量 - / +</dt>
                  <dd className="text-[color:var(--on-gradient)]">↓ / ↑</dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt>静音</dt>
                  <dd className="text-[color:var(--on-gradient)]">M</dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt>全屏</dt>
                  <dd className="text-[color:var(--on-gradient)]">F</dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt>退出全屏 / 关闭菜单</dt>
                  <dd className="text-[color:var(--on-gradient)]">Esc</dd>
                </div>
              </dl>
              <p className="mt-2 border-t border-[color:var(--on-gradient)]/15 pt-2 text-[color:var(--on-gradient)]/60">
                在输入框内不触发这些快捷键。
              </p>
              <button
                type="button"
                onClick={() => setMenu(null)}
                className="player-button mt-2 flex h-11 w-full items-center justify-center rounded-md text-xs"
              >
                关闭
              </button>
            </div>
          )}
        </div>
      </div>

      <DanmakuComposer videoId={videoId} currentTime={currentTime} canSend={canSendDanmaku} className="mt-2.5" />
      {notice && (
        <p className="mt-1 px-1 text-xs text-muted" role="status" aria-live="polite">
          {notice}
        </p>
      )}
    </div>
  );
}

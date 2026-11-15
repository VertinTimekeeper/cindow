/** 图标名清单（由 prototype sprite 生成） */
export const ICON_NAMES = ["home", "grid", "search", "bookmark", "clock", "history", "bell", "settings", "upload", "logout", "more", "play", "pause", "fullscreen", "danmaku", "like", "comment", "share", "follow", "report", "message", "menu", "user", "shield", "volume", "mute", "chevron-down", "chevron-right", "check", "x", "alert", "info", "download", "copy", "link", "lock", "key", "eye-off", "trash", "edit", "refresh", "film", "tag", "arrow-left", "list", "wifi-off", "disk", "shield-check", "spark", "cat-animation", "cat-knowledge", "cat-life", "cat-music", "cat-tech", "cat-game"] as const;

export type IconName = (typeof ICON_NAMES)[number];

/** 有 16px 光学档的图标 */
export const ICON_16 = new Set<string>(["home", "grid", "search", "bookmark", "clock", "history", "bell", "settings", "upload", "fullscreen", "danmaku", "like", "comment", "share", "follow", "report", "message", "logout", "cat-animation", "cat-knowledge", "cat-life", "cat-music", "cat-tech", "cat-game"]);

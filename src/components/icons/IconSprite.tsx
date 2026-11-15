/* 由 docs/ui-preview/index.html 的 <symbol> 精修版生成；49 枚共用 24 网格 + 18 枚 16px 光学档，勿逐枚改路径。 */
const SPRITE = `
<symbol id="i-home" viewBox="0 0 24 24"> <path d="M3.9 11.2c1.4 0 2.8-.7 3.9-1.9L12 4.2l4.2 5.1c1.1 1.2 2.5 1.9 3.9 1.9" stroke-width="1.4"/> <path d="M5.9 10.6v9.2h12.2v-9.2" stroke-width="2"/> <path d="M9.9 19.8v-5.4h4.2v5.4" stroke-width="1.5"/> </symbol>
<symbol id="i-grid" viewBox="0 0 24 24"> <path d="M4 5 5 4h14l1 1v14l-1 1H5l-1-1Z" stroke-width="1.9"/> <path d="M12 4v16" stroke-width="2"/> <path d="M4 12h16" stroke-width="1.2"/> <path d="M7 7h2.8v2.8" stroke-width="1.2"/> </symbol>
<symbol id="i-search" viewBox="0 0 24 24"> <path d="M10.6 4.4a6.2 6.2 0 0 1 4.6 2" stroke-width="2.4"/> <path d="M15.2 6.4a6.2 6.2 0 1 1-4.6-2" stroke-width="1.7"/> <path d="m15.2 15.2 4.4 4.4" stroke-width="2.6"/> </symbol>
<symbol id="i-bookmark" viewBox="0 0 24 24"> <path d="M6.4 4.2h11.2V20l-5.6-3.7L6.4 20Z" stroke-width="1.9"/> <path d="M9 4.2v2.4M15 4.2v2.4" stroke-width="1.3"/> </symbol>
<symbol id="i-more" viewBox="0 0 24 24"> <path d="M5.2 10.3 6.9 12l-1.7 1.7L3.5 12Z" fill="currentColor" stroke="none"/> <path d="M12 10.1 13.9 12 12 13.9 10.1 12Z" fill="currentColor" stroke="none"/> <path d="M18.8 10.3 20.5 12l-1.7 1.7L17.1 12Z" fill="currentColor" stroke="none"/> </symbol> <!-- 组 2 时间与状态：圆盘 r8.0、钟沿 2.4、门框竖 2.0 -->
<symbol id="i-clock" viewBox="0 0 24 24"> <path d="M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16" stroke-width="1.7"/> <path d="M12 7.4v4.6" stroke-width="2"/> <path d="M12 12h4.4" stroke-width="1.3"/> <circle cx="12" cy="12" r=".9" fill="currentColor" stroke="none"/> </symbol>
<symbol id="i-history" viewBox="0 0 24 24"> <path d="M4.2 12a7.8 7.8 0 1 1 2.3 5.5" stroke-width="1.8"/> <path d="M4.2 6.6v5.4h5.4" stroke-width="1.8"/> <path d="M12 7.6v4.4" stroke-width="1.9"/> <path d="M12 12h3.8" stroke-width="1.2"/> </symbol>
<symbol id="i-bell" viewBox="0 0 24 24"> <path d="M10.7 5c.1-.75.6-1.25 1.3-1.25S13.2 4.25 13.3 5" stroke-width="1.4"/> <path d="M7.4 16.6V10c0-2.9 2-4.9 4.6-4.9s4.6 2 4.6 4.9v6.6" stroke-width="1.8"/> <path d="M5.8 16.6h12.4" stroke-width="2.4"/> <path d="M10.3 16.6a1.7 1.7 0 0 0 3.4 0" stroke-width="1.7"/> </symbol>
<symbol id="i-upload" viewBox="0 0 24 24"> <path d="M12 16V4.9" stroke-width="2.6"/> <path d="M7.4 9.5 12 4.9l4.6 4.6" stroke-width="1.9"/> <path d="M4.2 15v2.9c0 1.1.9 2 2 2h11.6c1.1 0 2-.9 2-2V15" stroke-width="1.7"/> </symbol>
<symbol id="i-logout" viewBox="0 0 24 24"> <path d="M5.4 4.2h4.4M5.4 19.8h4.4" stroke-width="1.4"/> <path d="M5.4 4.2v15.6" stroke-width="2"/> <path d="M9.8 12h10" stroke-width="2.4"/> <path d="M16.2 8.4 19.8 12l-3.6 3.6" stroke-width="1.8"/> </symbol> <!-- 组 3 播放器：折角臂 5、弹幕框 16×12.2 -->
<symbol id="i-play" viewBox="0 0 24 24"><path d="M8.6 5.2 19.4 12 8.6 18.8Z" fill="currentColor" stroke="none"/></symbol>
<symbol id="i-pause" viewBox="0 0 24 24"><path d="M7.2 5.2h3.6v13.6H7.2ZM13.2 5.2h3.6v13.6h-3.6Z" fill="currentColor" stroke="none"/></symbol>
<symbol id="i-fullscreen" viewBox="0 0 24 24"> <path d="M4.2 9.2V4.2h5M19.8 9.2V4.2h-5M4.2 14.8v5h5M19.8 14.8v5h-5" stroke-width="2"/> </symbol>
<symbol id="i-danmaku" viewBox="0 0 24 24"> <path d="M5 4.4h14l1 1v10.2l-1 1H5l-1-1V5.4Z" stroke-width="1.8"/> <path d="M7 8.6h6.6M7 11.7h10M7 14.6h4.6" stroke-width="1.2"/> <path d="m16.4 16.6 2 2.4" stroke-width="1.8"/> <path d="M4.2 4.4h3.2" stroke-width="2.2"/> </symbol> <!-- 组 4 互动：气泡/信封同一框骨架、加号 5.6 臂长 / 2.2、旗面双折 3.5 -->
<symbol id="i-like" viewBox="0 0 24 24"> <path d="M4.6 10.8h3.4V20H4.6Z" stroke-width="2"/> <path d="M8 10.8 11 5.1c.3-.7 1.2-1 1.8-.6.6.4.8 1.2.5 1.9l-1.1 2.9h4.4c1.1 0 1.9.9 1.7 2l-1.1 5.9c-.2 1-1 1.6-2 1.6H8Z" stroke-width="1.8"/> </symbol>
<symbol id="i-comment" viewBox="0 0 24 24"> <path d="M4 5.4 5 4.4h14l1 1v9.8l-1 1h-9.2L5.6 20v-3.8H5l-1-1Z" stroke-width="1.8"/> <path d="M7 8.8h10" stroke-width="1.2"/> <path d="M7 12.1h6" stroke-width="1.2"/> </symbol>
<symbol id="i-share" viewBox="0 0 24 24"> <path d="M4.2 10.6v9h11.6v-3.2" stroke-width="1.8"/> <path d="M11.2 13 19.4 4.8" stroke-width="2"/> <path d="M14 4.8h5.4v5.4" stroke-width="1.9"/> </symbol>
<symbol id="i-follow" viewBox="0 0 24 24"> <path d="M9.2 4.4a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8" stroke-width="1.8"/> <path d="M4 19.9c.5-3.4 2.7-5.5 5.4-5.5 1.4 0 2.6.5 3.5 1.4" stroke-width="1.8"/> <path d="M17.1 14.2v5.6M14.3 17h5.6" stroke-width="2.2"/> </symbol>
<symbol id="i-report" viewBox="0 0 24 24"> <path d="M6.4 19.8V4.2" stroke-width="2.4"/> <path d="M6.4 5h11l-2.2 3.5L17.4 12h-11" stroke-width="1.8"/> <path d="M4.4 19.8h4.4" stroke-width="1.9"/> </symbol>
<symbol id="i-message" viewBox="0 0 24 24"> <path d="M4 5.4 5 4.4h14l1 1v12.2l-1 1H5l-1-1Z" stroke-width="1.8"/> <path d="M4.4 6 12 12.6 19.6 6" stroke-width="1.8"/> </symbol>
<symbol id="i-settings" viewBox="0 0 24 24"> <path d="M12 6.6a5.4 5.4 0 1 0 0 10.8 5.4 5.4 0 0 0 0-10.8" stroke-width="2"/> <path d="M17.4 12h2.4M14.7 16.68l1.2 2.12M9.3 16.68l-1.2 2.12M6.6 12H4.2M9.3 7.32 8.1 5.2M14.7 7.32l1.2-2.12" stroke-width="2.4"/> <path d="M10.4 10.4h3.2v3.2h-3.2Z" fill="currentColor" stroke="none"/> </symbol> <!-- 16px 光学档：按 16 重新构图，只留「最少可辨识特征」，加粗 2.0–2.8 -->
<symbol id="i-home-16" viewBox="0 0 24 24"> <path d="M4.2 10.8c1.2 0 2.3-.6 3.2-1.5L12 4.4l4.6 4.9c.9.9 2 1.5 3.2 1.5" stroke-width="2.4"/> <path d="M6.2 10.2v9.6h11.6v-9.6" stroke-width="2.4"/> <path d="M10 19.8v-5h4v5" stroke-width="2.2"/> </symbol>
<symbol id="i-grid-16" viewBox="0 0 24 24"> <path d="M4.2 5.2 5.2 4.2h13.6l1 1v13.6l-1 1H5.2l-1-1Z" stroke-width="2.3"/> <path d="M12 4.2v15.6" stroke-width="2"/> <path d="M4.2 12h15.6" stroke-width="2"/> </symbol>
<symbol id="i-search-16" viewBox="0 0 24 24"> <path d="M10.6 4.4a6.2 6.2 0 1 0 0 12.4 6.2 6.2 0 0 0 0-12.4" stroke-width="2.3"/> <path d="m15.4 15.4 4.2 4.2" stroke-width="2.6"/> </symbol>
<symbol id="i-bookmark-16" viewBox="0 0 24 24"><path d="M6.6 4.2h10.8v15.6l-5.4-3.6-5.4 3.6Z" stroke-width="2.3"/></symbol>
<symbol id="i-clock-16" viewBox="0 0 24 24"> <path d="M12 4.1a7.9 7.9 0 1 0 0 15.8 7.9 7.9 0 0 0 0-15.8" stroke-width="2.2"/> <path d="M12 7.6v4.4h4.2" stroke-width="2.3"/> </symbol>
<symbol id="i-history-16" viewBox="0 0 24 24"> <path d="M4.2 12a7.8 7.8 0 1 1 2.3 5.5" stroke-width="2.3"/> <path d="M4.2 6.6v5.4h5.4" stroke-width="2.3"/> <path d="M12 7.8v4.2h3.6" stroke-width="2.3"/> </symbol>
<symbol id="i-bell-16" viewBox="0 0 24 24"> <path d="M7.4 16.6V10c0-2.9 2-4.9 4.6-4.9s4.6 2 4.6 4.9v6.6" stroke-width="2.4"/> <path d="M5.8 16.6h12.4" stroke-width="2.6"/> <path d="M10.3 16.6a1.7 1.7 0 0 0 3.4 0" stroke-width="2.3"/> </symbol>
<symbol id="i-settings-16" viewBox="0 0 24 24"> <path d="M4.2 7h15.6M4.2 12h15.6M4.2 17h15.6" stroke-width="2"/> <path d="M5.2 5.2h5.6v3.8H5.2ZM13 10.1h5.6v3.8H13ZM7.2 15.1h5.6v3.8H7.2Z" fill="currentColor" stroke="none"/> </symbol>
<symbol id="i-upload-16" viewBox="0 0 24 24"> <path d="M12 15.9V4.9" stroke-width="2.8"/> <path d="M7.4 9.5 12 4.9l4.6 4.6" stroke-width="2.3"/> <path d="M4.2 15v2.9c0 1.1.9 2 2 2h11.6c1.1 0 2-.9 2-2V15" stroke-width="2.2"/> </symbol>
<symbol id="i-fullscreen-16" viewBox="0 0 24 24"> <path d="M4.2 9.2V4.2h5M19.8 9.2V4.2h-5M4.2 14.8v5h5M19.8 14.8v5h-5" stroke-width="2.4"/> </symbol>
<symbol id="i-danmaku-16" viewBox="0 0 24 24"> <path d="M4.2 4.6h15.6v11.6H4.2Z" stroke-width="2.3"/> <path d="M7.2 9.2h9.6M7.2 12.8h5.6" stroke-width="2.2"/> <path d="m16.6 16.2 2.2 2.4" stroke-width="2.2"/> </symbol>
<symbol id="i-like-16" viewBox="0 0 24 24"> <path d="M4.8 10.8h3.2V20H4.8Z" stroke-width="2.2"/> <path d="M8 10.8 10.9 5.2c.4-.8 1.4-1 2-.4.5.5.6 1.3.3 2l-1 2.6h4.2c1.2 0 2 1 1.8 2.1l-1 5.6c-.2 1.1-1.1 1.9-2.2 1.9H8Z" stroke-width="2.2"/> </symbol>
<symbol id="i-comment-16" viewBox="0 0 24 24"> <path d="M4.4 5 5.4 4h13.2l1 1v9.6l-1 1H9.8l-4 3.8v-3.8H5.4l-1-1Z" stroke-width="2.3"/> <path d="M7.4 8.9h9.2" stroke-width="2.2"/> </symbol>
<symbol id="i-share-16" viewBox="0 0 24 24"> <path d="M4.4 10.8v8.6h11.4v-3.2" stroke-width="2.3"/> <path d="M11.4 12.8 19.2 5" stroke-width="2.4"/> <path d="M14 5h5.2v5.2" stroke-width="2.4"/> </symbol>
<symbol id="i-follow-16" viewBox="0 0 24 24"> <path d="M9.2 4.6a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8" stroke-width="2.3"/> <path d="M4.2 19.8c.5-3.3 2.6-5.3 5.2-5.3 1.3 0 2.5.5 3.4 1.4" stroke-width="2.3"/> <path d="M17 14.4v5.2M14.4 17h5.2" stroke-width="2.6"/> </symbol>
<symbol id="i-report-16" viewBox="0 0 24 24"> <path d="M6.4 19.6V4.4" stroke-width="2.7"/> <path d="M6.4 5.2h10.8l-2.2 3.3 2.2 3.3H6.4" stroke-width="2.3"/> <path d="M4.6 19.6h4" stroke-width="2.2"/> </symbol>
<symbol id="i-message-16" viewBox="0 0 24 24"> <path d="M4.4 5.2h15.2v13.6H4.4Z" stroke-width="2.4"/> <path d="M4.8 5.8 12 12.4 19.2 5.8" stroke-width="2.4"/> </symbol>
<symbol id="i-logout-16" viewBox="0 0 24 24"> <path d="M5.6 4.4v15.2" stroke-width="2.2"/> <path d="M5.6 4.4h4.2M5.6 19.6h4.2" stroke-width="2.2"/> <path d="M10 12h9.6" stroke-width="2.6"/> <path d="M16.2 8.4 19.6 12l-3.4 3.6" stroke-width="2.4"/> </symbol> <!-- 组 5 工具图标：同网格、同横细竖粗，圆角只做 1 单位切角 -->
<symbol id="i-menu" viewBox="0 0 24 24"><path d="M4.2 7h15.6M4.2 12h15.6M4.2 17h15.6" stroke-width="2"/></symbol>
<symbol id="i-user" viewBox="0 0 24 24"><path d="M12 4.4a3.6 3.6 0 1 0 0 7.2 3.6 3.6 0 0 0 0-7.2" stroke-width="1.8"/><path d="M4.2 20c.4-3.9 3.6-6.2 7.8-6.2s7.4 2.3 7.8 6.2" stroke-width="1.8"/></symbol>
<symbol id="i-shield" viewBox="0 0 24 24"><path d="M12 4 5 7v4.6c0 3.8 2.8 7.1 7 8.2 4.2-1.1 7-4.4 7-8.2V7Z" stroke-width="1.8"/><path d="m9.4 11.8 1.9 1.9 3.5-3.7" stroke-width="1.8"/></symbol>
<symbol id="i-volume" viewBox="0 0 24 24"><path d="M4 9.4v5.2h3.2l4.6 3.4V6L7.2 9.4Z" stroke-width="1.8"/><path d="M15.2 9.4a3.6 3.6 0 0 1 0 5.2" stroke-width="1.7"/><path d="M17.8 6.8a7.2 7.2 0 0 1 0 10.4" stroke-width="1.6"/></symbol>
<symbol id="i-mute" viewBox="0 0 24 24"><path d="M4 9.4v5.2h3.2l4.6 3.4V6L7.2 9.4Z" stroke-width="1.8"/><path d="m15.4 9.4 4.4 5.2M19.8 9.4l-4.4 5.2" stroke-width="2"/></symbol>
<symbol id="i-chevron-down" viewBox="0 0 24 24"><path d="m6.4 9.4 5.6 5.6 5.6-5.6" stroke-width="1.9"/></symbol>
<symbol id="i-chevron-right" viewBox="0 0 24 24"><path d="m9.4 6.4 5.6 5.6-5.6 5.6" stroke-width="1.9"/></symbol>
<symbol id="i-check" viewBox="0 0 24 24"><path d="M5 12.4 9.6 17 19 7.4" stroke-width="2"/></symbol>
<symbol id="i-x" viewBox="0 0 24 24"><path d="M6.2 6.2 17.8 17.8M17.8 6.2 6.2 17.8" stroke-width="2"/></symbol>
<symbol id="i-alert" viewBox="0 0 24 24"><path d="M12 4.4 4 20h16Z" stroke-width="1.8"/><path d="M12 9.6v4.6" stroke-width="2"/><circle cx="12" cy="17.6" r="1" fill="currentColor" stroke="none"/></symbol>
<symbol id="i-info" viewBox="0 0 24 24"><path d="M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16" stroke-width="1.8"/><path d="M12 11.2v5" stroke-width="2"/><circle cx="12" cy="8.2" r="1" fill="currentColor" stroke="none"/></symbol>
<symbol id="i-download" viewBox="0 0 24 24"><path d="M12 4.2v10.4" stroke-width="2.2"/><path d="m7.6 10.6 4.4 4.4 4.4-4.4" stroke-width="1.9"/><path d="M4.4 19.6h15.2" stroke-width="1.9"/></symbol>
<symbol id="i-copy" viewBox="0 0 24 24"><path d="M8.2 8.2h9.8l1 1v9.8l-1 1H8.2l-1-1V9.2Z" stroke-width="1.7"/><path d="M16 8.2V6.2c0-1.1-.9-2-2-2H6.2c-1.1 0-2 .9-2 2v7.8c0 1.1.9 2 2 2h2" stroke-width="1.7"/></symbol>
<symbol id="i-link" viewBox="0 0 24 24"><path d="M10.2 13.8a4.4 4.4 0 0 0 6.2 0l2.2-2.2a4.4 4.4 0 0 0-6.2-6.2l-1.2 1.2" stroke-width="1.8"/><path d="M13.8 10.2a4.4 4.4 0 0 0-6.2 0l-2.2 2.2a4.4 4.4 0 0 0 6.2 6.2l1.2-1.2" stroke-width="1.8"/></symbol>
<symbol id="i-lock" viewBox="0 0 24 24"><path d="M4.6 11.4 5.6 10.4h12.8l1 1v8.6l-1 1H5.6l-1-1Z" stroke-width="1.8"/><path d="M8 10.4V7.4a4 4 0 0 1 8 0v3" stroke-width="1.8"/></symbol>
<symbol id="i-key" viewBox="0 0 24 24"><path d="M8 11.4a4 4 0 1 0 0 8 4 4 0 0 0 0-8" stroke-width="1.8"/><path d="m11 12.4 8.4-8.4" stroke-width="2"/><path d="m16.4 7 2.6 2.6M14.4 9l2 2" stroke-width="1.7"/></symbol>
<symbol id="i-eye-off" viewBox="0 0 24 24"><path d="M4.2 4.2 19.8 19.8" stroke-width="2"/><path d="M9.6 9.7A3.1 3.1 0 0 0 12 14.9a3.1 3.1 0 0 0 2.3-1.2" stroke-width="1.7"/><path d="M7 6.6A9.6 9.6 0 0 1 12 5.2c5 0 9 4.6 9 6.8a10 10 0 0 1-2.2 3.2" stroke-width="1.7"/><path d="M4.6 9.4A11 11 0 0 0 3 12c0 1.9 3.6 6.7 9 6.7 1.3 0 2.6-.4 3.7-1" stroke-width="1.7"/></symbol>
<symbol id="i-trash" viewBox="0 0 24 24"><path d="M4.2 7.2h15.6" stroke-width="2"/><path d="M9.2 7.2V4.4h5.6v2.8" stroke-width="1.8"/><path d="M6.6 7.2 7.4 20h9.2l.8-12.8" stroke-width="1.8"/><path d="M10.2 10.8v6M13.8 10.8v6" stroke-width="1.5"/></symbol>
<symbol id="i-edit" viewBox="0 0 24 24"><path d="M4 20h4.3L19.8 8.9 15.1 4.2 4 15.3Z" stroke-width="1.8"/><path d="m13.9 5.4 4.7 4.7" stroke-width="1.6"/></symbol>
<symbol id="i-refresh" viewBox="0 0 24 24"><path d="M19.8 12a7.8 7.8 0 1 1-2.3-5.5" stroke-width="1.9"/><path d="M19.8 4.6v5.4h-5.4" stroke-width="1.9"/></symbol>
<symbol id="i-film" viewBox="0 0 24 24"><path d="M4 5.4 5 4.4h14l1 1v13.2l-1 1H5l-1-1Z" stroke-width="1.7"/><path d="M8.4 4.4v15.2M15.6 4.4v15.2" stroke-width="1.4"/><path d="M4 9.2h4.4M4 14.8h4.4M15.6 9.2H20M15.6 14.8H20" stroke-width="1.2"/></symbol>
<symbol id="i-tag" viewBox="0 0 24 24"><path d="M4 11.2V5.4A1.4 1.4 0 0 1 5.4 4h5.8l8.6 8.6-7.4 7.4Z" stroke-width="1.8"/><circle cx="8.4" cy="8.4" r="1.2" stroke-width="1.6"/></symbol>
<symbol id="i-arrow-left" viewBox="0 0 24 24"><path d="M19.4 12H4.6" stroke-width="2.2"/><path d="m10 6.6-5.4 5.4 5.4 5.4" stroke-width="1.9"/></symbol>
<symbol id="i-list" viewBox="0 0 24 24"><path d="M8.4 6.4h11.4M8.4 12h11.4M8.4 17.6h11.4" stroke-width="1.8"/><path d="M3.6 5.4h2v2h-2ZM3.6 11h2v2h-2ZM3.6 16.6h2v2h-2Z" fill="currentColor" stroke="none"/></symbol>
<symbol id="i-wifi-off" viewBox="0 0 24 24"><path d="M4.2 4.2 19.8 19.8" stroke-width="2"/><path d="M8.6 12.6a6 6 0 0 1 6.4.9" stroke-width="1.7"/><path d="M5.4 9.2a11 11 0 0 1 3.2-2M14 6.3a11 11 0 0 1 4.6 2.8" stroke-width="1.7"/><path d="M10.6 16.2a2.4 2.4 0 0 1 2.8 0" stroke-width="1.7"/><circle cx="12" cy="19.2" r=".9" fill="currentColor" stroke="none"/></symbol>
<symbol id="i-disk" viewBox="0 0 24 24"><path d="M4 5.8 5 4.8h14l1 1v12.4l-1 1H5l-1-1Z" stroke-width="1.8"/><path d="M4 9.4h16" stroke-width="1.5"/><circle cx="8" cy="7.1" r=".9" fill="currentColor" stroke="none"/></symbol>
<symbol id="i-shield-check" viewBox="0 0 24 24"><path d="M12 4 5 7v4.6c0 3.8 2.8 7.1 7 8.2 4.2-1.1 7-4.4 7-8.2V7Z" stroke-width="1.8"/><path d="m9.4 11.8 1.9 1.9 3.5-3.7" stroke-width="1.8"/></symbol>
<symbol id="i-spark" viewBox="0 0 24 24"><path d="m12 4.2 1.9 5.2 5.2 1.9-5.2 1.9-1.9 5.2-1.9-5.2L5 11.3l5.2-1.9Z" stroke-width="1.9"/></symbol> <!-- 分区图标：对应 prisma/seed.ts 的 6 个分区（animation / knowledge / life / music / tech / game） -->
<symbol id="i-cat-animation" viewBox="0 0 24 24"> <path d="M8 4h12v12" stroke-width="1.2"/> <path d="M6 6h12v12" stroke-width="1.4"/> <path d="M4 8h12v12H4Z" stroke-width="1.9"/> <path d="M8.6 11.9 14.2 14 8.6 16.1Z" fill="currentColor" stroke="none"/> </symbol>
<symbol id="i-cat-knowledge" viewBox="0 0 24 24"> <path d="M4 6.6c2.6-1.3 5.3-1.3 8 0 2.7-1.3 5.4-1.3 8 0v11c-2.6-1.3-5.3-1.3-8 0-2.7-1.3-5.4-1.3-8 0Z" stroke-width="1.8"/> <path d="M12 6.6v11" stroke-width="1.6"/> </symbol>
<symbol id="i-cat-life" viewBox="0 0 24 24"> <path d="M9.2 9.4c-1.3-1.3 1.3-2.3 0-3.8M13.2 9.8c-1.3-1.3 1.3-2.3 0-3.8" stroke-width="1.3"/> <path d="M7.2 10.6h9.6c0 3.4-2.2 5.8-4.8 5.8s-4.8-2.4-4.8-5.8Z" stroke-width="1.8"/> <path d="M8.8 19h6.4" stroke-width="1.8"/> </symbol>
<symbol id="i-cat-music" viewBox="0 0 24 24"> <path d="M14.6 16.4V4.6" stroke-width="2"/> <path d="M14.6 4.8c2.6.6 3.9 2 4 4.2" stroke-width="1.8"/> <circle cx="12.4" cy="16.4" r="2.2" fill="currentColor" stroke="none"/> </symbol>
<symbol id="i-cat-tech" viewBox="0 0 24 24"> <path d="M7.6 7.6h8.8v8.8H7.6Z" stroke-width="1.9"/> <path d="M4.4 9.8h3.2M4.4 14.2h3.2M16.4 9.8h3.2M16.4 14.2h3.2M9.8 4.4v3.2M14.2 4.4v3.2M9.8 16.4v3.2M14.2 16.4v3.2" stroke-width="1.8"/> <path d="M12 9.4v5.2M9.4 12h5.2" stroke-width="1.4"/> </symbol>
<symbol id="i-cat-game" viewBox="0 0 24 24"> <path d="M7.3 8.4h9.4c2 0 3.3 2.2 3.3 4.8 0 2.6-1.2 4.4-2.8 4.4-1.5 0-2.1-1.8-3.4-1.8h-3.6c-1.3 0-1.9 1.8-3.4 1.8-1.6 0-2.8-1.8-2.8-4.4 0-2.6 1.3-4.8 3.3-4.8Z" stroke-width="1.8"/> <path d="M8.4 11v2.8M7 12.4h2.8" stroke-width="1.8"/> <circle cx="15.2" cy="11.8" r=".9" fill="currentColor" stroke="none"/> <circle cx="16.8" cy="13.4" r=".9" fill="currentColor" stroke="none"/> </symbol>
<symbol id="i-cat-animation-16" viewBox="0 0 24 24"> <path d="M7 4.6h13v13" stroke-width="2"/> <path d="M4.4 7.6h12.6v12.6H4.4Z" stroke-width="2.4"/> <path d="M8.6 11.4 14.2 14.2 8.6 17Z" fill="currentColor" stroke="none"/> </symbol>
<symbol id="i-cat-knowledge-16" viewBox="0 0 24 24"> <path d="M4.4 7c2.5-1.2 5-1.2 7.6 0 2.6-1.2 5.1-1.2 7.6 0v10.8c-2.5-1.2-5-1.2-7.6 0-2.6-1.2-5.1-1.2-7.6 0Z" stroke-width="2.4"/> <path d="M12 7v10.8" stroke-width="2.2"/> </symbol>
<symbol id="i-cat-life-16" viewBox="0 0 24 24"> <path d="M10 9.4c-1.3-1.3 1.3-2.3 0-3.8" stroke-width="2"/> <path d="M6.4 10.4h11.2c0 3.6-2.5 6-5.6 6s-5.6-2.4-5.6-6Z" stroke-width="2.4"/> <path d="M8.4 19h7.2" stroke-width="2.2"/> </symbol>
<symbol id="i-cat-music-16" viewBox="0 0 24 24"> <path d="M14.8 16V4.6" stroke-width="2.4"/> <path d="M14.8 4.8c2.4.7 3.6 2 3.7 4" stroke-width="2.2"/> <circle cx="11.8" cy="16" r="2.6" fill="currentColor" stroke="none"/> </symbol>
<symbol id="i-cat-tech-16" viewBox="0 0 24 24"> <path d="M8 8h8v8H8Z" stroke-width="2.4"/> <path d="M9.6 4.6v3.4M14.4 4.6v3.4M9.6 16v3.4M14.4 16v3.4M4.6 9.6h3.4M4.6 14.4h3.4M16 9.6h3.4M16 14.4h3.4" stroke-width="2.2"/> </symbol>
<symbol id="i-cat-game-16" viewBox="0 0 24 24"> <path d="M7.6 8.4h8.8c2 0 3.2 2.1 3.2 4.7 0 2.6-1.1 4.4-2.7 4.4-1.4 0-2-1.6-3.2-1.6h-3.2c-1.2 0-1.8 1.6-3.2 1.6-1.6 0-2.7-1.8-2.7-4.4 0-2.6 1.2-4.7 3.2-4.7Z" stroke-width="2.4"/> <path d="M8.2 10.9v2.8M6.8 12.3h2.8" stroke-width="2.2"/> <circle cx="15.2" cy="11.9" r="1.1" fill="currentColor" stroke="none"/> <circle cx="16.6" cy="13.3" r="1.1" fill="currentColor" stroke="none"/> </symbol>
`;

/** 全站只挂一次图标 sprite；Icon 通过 <use href="#i-*"> 引用 */
export function IconSprite() {
  return (
    <svg
      width="0"
      height="0"
      aria-hidden="true"
      focusable="false"
      style={{ position: "absolute" }}
      dangerouslySetInnerHTML={{ __html: SPRITE }}
    />
  );
}

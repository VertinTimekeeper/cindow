/**
 * 品牌 mark：全站唯一允许的「印章」。
 * 青绿→中性灰→胭脂的 105° 渐变方章 + 纸白「窗」字，1px 纸白内描边。
 */
export function Logo({ size = 30 }: { size?: number }) {
  return (
    <span
      className="g-brand inline-flex shrink-0 items-center justify-center rounded-[6px]"
      style={{
        width: size,
        height: size,
        boxShadow: "inset 0 0 0 1px rgb(255 252 246 / 0.3)",
      }}
      aria-hidden="true"
    >
      <svg width={size} height={size} viewBox="0 0 32 32" fill="none">
        <text
          x="16"
          y="22.5"
          textAnchor="middle"
          fontSize="16"
          fontFamily="Songti SC, STSong, serif"
          fill="var(--on-gradient)"
        >
          窗
        </text>
      </svg>
    </span>
  );
}

export function Wordmark() {
  return <span className="text-[17px] font-semibold uppercase tracking-[0.14em] text-ink">Cindow</span>;
}

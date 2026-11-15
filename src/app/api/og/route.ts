import { NextResponse } from "next/server";
import sharp from "sharp";
import { withRouteLog } from "@/lib/route-log";

/**
 * 动态 OG 图：宣纸白底、松石绿与胭脂配色、宋体标题。
 *
 * 字体只用系统字族（Noto Serif SC / Songti SC / STSong / SimSun），
 * 不下载任何外部字体文件。渲染走 sharp 内置的 librsvg，
 * 因此运行环境（含生产容器）必须有可用的中文字体，见 docs/open-questions-seo.md。
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PAPER = "#f5efe3";
const SURFACE = "#fffcf6";
const INK = "#201e1a";
const MUTED = "#6b6357";
const LINE = "#dcd1bd";
const ACCENT = "#2c6b5c";
const PINK = "#b24a64";
const SERIF = "'Noto Serif SC','Songti SC','STSong','SimSun','Noto Serif CJK SC',serif";

const WIDTH = 1200;
const HEIGHT = 630;
const TITLE_SIZE = 66;
const TITLE_LINE_HEIGHT = 86;
const TITLE_MAX_WIDTH = 980;
const TITLE_MAX_LINES = 3;

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** 去掉控制字符和多余空白，并限制长度，避免把超长标题塞进图片 */
function sanitize(value: string | null, maxLength: number): string {
  const cleaned = (value ?? "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.length > maxLength ? `${cleaned.slice(0, maxLength - 1)}…` : cleaned;
}

/** 粗略估算宽度：全角字符按 1 个字号，半角按 0.55 个字号 */
function visualWidth(text: string): number {
  let width = 0;
  for (const char of text) {
    width += /[\u0000-\u00ff]/.test(char) ? 0.55 : 1;
  }
  return width;
}

/** 按可视宽度折行，最多 TITLE_MAX_LINES 行，超出用省略号收尾 */
function wrapTitle(title: string): string[] {
  const maxUnits = TITLE_MAX_WIDTH / TITLE_SIZE;
  const lines: string[] = [];
  let current = "";
  let currentUnits = 0;

  for (const char of title) {
    const units = /[\u0000-\u00ff]/.test(char) ? 0.55 : 1;
    if (currentUnits + units > maxUnits && current) {
      lines.push(current);
      current = "";
      currentUnits = 0;
      if (lines.length === TITLE_MAX_LINES) break;
    }
    current += char;
    currentUnits += units;
  }

  if (lines.length < TITLE_MAX_LINES && current) {
    lines.push(current);
  }

  const consumed = lines.join("").length;
  if (consumed < title.length && lines.length > 0) {
    const last = lines[lines.length - 1];
    lines[lines.length - 1] = `${last.slice(0, Math.max(0, last.length - 1))}…`;
  }

  return lines;
}

function buildSvg(title: string, subtitle: string): string {
  const titleLines = wrapTitle(title);
  const titleStartY = titleLines.length >= 3 ? 232 : titleLines.length === 2 ? 268 : 304;
  const titleText = titleLines
    .map(
      (line, index) =>
        `<text x="80" y="${titleStartY + index * TITLE_LINE_HEIGHT}" font-family="${SERIF}" font-size="${TITLE_SIZE}" font-weight="600" fill="${INK}">${escapeXml(line)}</text>`,
    )
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
  <rect width="${WIDTH}" height="${HEIGHT}" fill="${PAPER}"/>
  <rect x="28" y="28" width="${WIDTH - 56}" height="${HEIGHT - 56}" fill="${SURFACE}" stroke="${LINE}" stroke-width="1.5"/>
  <rect x="28" y="28" width="6" height="${HEIGHT - 56}" fill="${ACCENT}"/>

  <text x="80" y="106" font-family="${SERIF}" font-size="30" letter-spacing="3" font-weight="600" fill="${ACCENT}">Cindow</text>
  <text x="1120" y="104" text-anchor="end" font-family="${SERIF}" font-size="22" fill="${MUTED}">个人视频社区</text>
  <line x1="80" y1="140" x2="208" y2="140" stroke="${PINK}" stroke-width="4"/>

  ${titleText}

  <text x="80" y="520" font-family="${SERIF}" font-size="27" fill="${MUTED}">${escapeXml(subtitle)}</text>
  <line x1="80" y1="562" x2="1120" y2="562" stroke="${LINE}" stroke-width="1.5"/>
  <text x="80" y="594" font-family="${SERIF}" font-size="22" fill="${ACCENT}">Cindow · 私域自用</text>

  <rect x="1030" y="446" width="90" height="90" rx="6" fill="${PINK}"/>
  <text x="1075" y="509" text-anchor="middle" font-family="${SERIF}" font-size="46" fill="${SURFACE}">窗</text>
</svg>`;
}

async function handleGET(request: Request) {
  const { searchParams } = new URL(request.url);
  const title = sanitize(searchParams.get("title"), 72) || "Cindow";
  const subtitle = sanitize(searchParams.get("subtitle"), 46) || "个人视频社区 · 登录后浏览";

  try {
    const png = await sharp(Buffer.from(buildSvg(title, subtitle))).png().toBuffer();
    return new NextResponse(new Uint8Array(png), {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        // 同一组查询参数的内容永远相同，允许浏览器与 CDN 长缓存
        "Cache-Control": "public, max-age=604800, s-maxage=2592000, immutable",
      },
    });
  } catch (error) {
    console.error("og.image_failed", error);
    return new NextResponse("OG image generation failed", { status: 500 });
  }
}

export const GET = withRouteLog("/api/og", handleGET);

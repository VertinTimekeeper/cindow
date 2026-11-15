import { highlightSegments } from "@/lib/search-text";

/**
 * 命中片段渲染：只把切好的文本片段交给 React，不拼 HTML 字符串。
 * 简介/标题里即使出现 `<script>` 之类的字符，也只会作为文本显示。
 */
export function HighlightText({
  text,
  tokens,
  markClassName = "rounded-[3px] bg-accent-soft px-0.5 text-accent-strong",
}: {
  text: string;
  tokens: string[];
  markClassName?: string;
}) {
  const segments = highlightSegments(text, tokens);
  if (segments.length === 0) return null;
  if (segments.length === 1 && !segments[0].match) return <>{text}</>;

  return (
    <>
      {segments.map((segment, index) =>
        segment.match ? (
          <mark key={index} className={markClassName}>
            {segment.text}
          </mark>
        ) : (
          <span key={index}>{segment.text}</span>
        ),
      )}
    </>
  );
}

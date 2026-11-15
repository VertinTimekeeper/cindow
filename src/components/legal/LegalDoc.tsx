import { LEGAL_DOCS, type LegalKey } from "@/content/legal";

/**
 * 法律文本渲染：正文由 docs/legal 的 Markdown 在构建期转成 HTML，
 * 这里只负责页头与排版容器；正文用 .legal-prose 控制行长与表格样式。
 */
export function LegalDoc({ docKey, updatedAt }: { docKey: LegalKey; updatedAt: string }) {
  const doc = LEGAL_DOCS[docKey];

  return (
    <article>
      <header>
        <h1 className="text-3xl font-semibold text-ink">{doc.title}</h1>
        <span className="title-rule mt-3" aria-hidden="true" />
        <p className="mt-3 text-xs text-muted">
          最后更新：{updatedAt} · 本文是私人小站的说明文本，不构成法律意见
        </p>
      </header>

      <div className="legal-prose mt-7" dangerouslySetInnerHTML={{ __html: doc.html }} />
    </article>
  );
}

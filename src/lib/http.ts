export function ok(data: unknown, init?: ResponseInit) {
  return Response.json(data, init);
}

export function fail(status: number, message: string, extra?: Record<string, unknown>) {
  return Response.json({ error: message, ...extra }, { status });
}

/** 仅看 Content-Length 的廉价拒绝，用于 multipart 解析前挡住明显超限的请求 */
export function contentLengthExceeds(req: Request, maxBytes: number): boolean {
  const declaredLength = Number(req.headers.get("content-length"));
  return Number.isFinite(declaredLength) && declaredLength > maxBytes;
}

/** JSON 接口只承载短文本（简介上限 5000 字），1 MiB 足够；防止超大请求体打爆内存 */
const MAX_JSON_BYTES = 1024 * 1024;

export type LimitedBody =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; reason: "too_large" | "invalid" };

/** 按流式累计读取请求体，超过上限立即取消；上传与 JSON 接口共用 */
export async function readBodyLimited(req: Request, maxBytes: number): Promise<LimitedBody> {
  const declaredLength = Number(req.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    return { ok: false, reason: "too_large" };
  }
  if (!req.body) return { ok: false, reason: "invalid" };

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return { ok: false, reason: "too_large" };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, reason: "invalid" };
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes: merged };
}

export async function readJson<T = Record<string, unknown>>(req: Request): Promise<T | null> {
  const body = await readBodyLimited(req, MAX_JSON_BYTES);
  if (!body.ok) return null;

  try {
    return JSON.parse(new TextDecoder().decode(body.bytes)) as T;
  } catch {
    return null;
  }
}

export function str(value: unknown, max = 4000): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

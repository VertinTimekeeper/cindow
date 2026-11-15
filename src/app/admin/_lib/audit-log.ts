import { open } from "node:fs/promises";
import { AUDIT_LOG_PATH, type AuditEvent } from "@/lib/audit";

/**
 * 治理审计的只读视图。
 *
 * 现状（M4）：审计只有追加式 JSONL，没有 AuditLog 表、没有轮转、也没有检索界面。
 * 本文件补上「检索界面」所需的读取能力：只读文件尾部固定字节，按行倒序返回最近的记录。
 * 不引入写入口，也不改变 src/lib/audit.ts 的落盘格式。
 *
 * 取舍：
 * - 只读尾部 512KB，避免文件变大后整份读进内存；界面明确标注「只含最近记录」。
 * - 末尾可能是写到一半的半行（正在追加），解析失败的行直接跳过，不抛错。
 * - 文件不存在（首次部署、还没产生治理动作）返回空数组，页面按空态处理。
 */

const TAIL_BYTES = 512 * 1024;

export async function readAuditEvents(limit = 500): Promise<AuditEvent[]> {
  let handle;
  try {
    handle = await open(AUDIT_LOG_PATH, "r");
  } catch {
    return [];
  }

  try {
    const { size } = await handle.stat();
    if (size <= 0) return [];

    const start = Math.max(0, size - TAIL_BYTES);
    const length = size - start;
    const buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, start);

    let text = buffer.toString("utf8");
    // 从中间开始时丢掉第一段不完整的行
    if (start > 0) {
      const firstBreak = text.indexOf("\n");
      text = firstBreak >= 0 ? text.slice(firstBreak + 1) : "";
    }

    const lines = text.split("\n").filter((line) => line.trim() !== "");
    const events: AuditEvent[] = [];
    for (let i = lines.length - 1; i >= 0 && events.length < limit; i -= 1) {
      try {
        const parsed = JSON.parse(lines[i]) as AuditEvent;
        if (typeof parsed?.ts === "string" && typeof parsed?.action === "string") {
          events.push(parsed);
        }
      } catch {
        // 半行 / 损坏行跳过
      }
    }
    return events;
  } finally {
    await handle.close();
  }
}

/** 视频 ID → 最近一次下架原因（下架原因没有独立列，落在审计里） */
export function latestHideReasons(events: AuditEvent[]): Map<string, AuditEvent> {
  const map = new Map<string, AuditEvent>();
  for (const event of events) {
    if (event.action !== "video.hide") continue;
    if (!map.has(event.targetId)) map.set(event.targetId, event);
  }
  return map;
}

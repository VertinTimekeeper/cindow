import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";

/**
 * 审计落点。
 *
 * 仓库目前没有 AuditLog 表（台账里的「治理操作日志」只写在 legal/data-compliance.md 的表格中，
 * schema 里没有对应模型），而本轮不允许新增表。所以这里先把审计写成追加式 JSONL 文件，
 * 字段按台账要求的「操作者、动作、对象、时间、原因」组织。
 *
 * 等 AuditLog 表落地时，只需要替换本文件的 writeAudit 实现，调用方不用改。
 */
export const AUDIT_LOG_PATH =
  process.env.AUDIT_LOG_PATH ?? path.join(process.cwd(), "storage", "audit", "admin-actions.jsonl");

export type AuditEvent = {
  ts: string;
  action: string;
  source: "api" | "cli";
  actorId: string | null;
  actorLabel: string;
  targetId: string;
  targetUsername: string;
  reason: string;
  changed: boolean;
  sessionsRevoked: number;
};

export async function writeAudit(event: Omit<AuditEvent, "ts">): Promise<void> {
  const record: AuditEvent = { ts: new Date().toISOString(), ...event };
  const dir = path.dirname(AUDIT_LOG_PATH);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await appendFile(AUDIT_LOG_PATH, `${JSON.stringify(record)}\n`, { encoding: "utf8", mode: 0o600 });
}

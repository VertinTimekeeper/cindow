import { prisma } from "./db";
import { writeAudit } from "./audit";

export type ResetActor = {
  id: string | null;
  label: string;
  source: "api" | "cli";
};

export type ResetResult =
  | { status: "not_found" }
  | {
      status: "ok";
      userId: string;
      username: string;
      wasEnabled: boolean;
      changed: boolean;
      sessionsRevoked: number;
    };

/**
 * 两步验证应急重置：清空密钥、开关与恢复码，并撤销该用户的全部会话。
 * 站内接口与服务器本地脚本共用这一份实现。
 *
 * 幂等：重复调用会再次执行 update/deleteMany，但 changed=false、sessionsRevoked=0，
 * 结果一致且不报错；每次调用都会留一条审计（可追溯「谁在什么时候又按了一次」）。
 */
export async function resetMfaForUser(
  username: string,
  actor: ResetActor,
  reason: string,
): Promise<ResetResult> {
  const target = await prisma.user.findFirst({
    where: { username, isDeleted: false },
    select: { id: true, username: true, totpEnabled: true, totpSecret: true, recoveryCodeHashes: true },
  });
  if (!target) return { status: "not_found" };

  const changed = target.totpEnabled || Boolean(target.totpSecret) || target.recoveryCodeHashes.length > 0;

  await prisma.user.update({
    where: { id: target.id },
    data: { totpEnabled: false, totpSecret: null, recoveryCodeHashes: [] },
  });

  // 会话必须一起撤销：否则攻击者拿到的旧登录态在重置后依然有效
  const revoked = await prisma.session.deleteMany({ where: { userId: target.id } });

  await writeAudit({
    action: "mfa.reset",
    source: actor.source,
    actorId: actor.id,
    actorLabel: actor.label,
    targetId: target.id,
    targetUsername: target.username,
    reason,
    changed,
    sessionsRevoked: revoked.count,
  });

  return {
    status: "ok",
    userId: target.id,
    username: target.username,
    wasEnabled: target.totpEnabled,
    changed,
    sessionsRevoked: revoked.count,
  };
}

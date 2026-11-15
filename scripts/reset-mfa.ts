import { userInfo } from "node:os";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { prisma } from "../src/lib/db";
import { AUDIT_LOG_PATH } from "../src/lib/audit";
import { resetMfaForUser } from "../src/lib/mfa-reset";

/**
 * 服务器本地重置两步验证。
 *
 * 只用于「唯一管理员自己也锁死了」：站内接口禁止管理员重置自己，
 * 这时只能登到 VPS 上执行本脚本。与站内接口共用 src/lib/mfa-reset.ts，
 * 清理逻辑与审计字段完全一致，区别只在审计里标记 source=cli。
 *
 * 用法：
 *   npx tsx scripts/reset-mfa.ts <用户名> --reason "原因" --yes
 *   不带 --yes 时会在终端里要求输入 y 确认；非交互环境（无 TTY）直接拒绝执行。
 */

function usage(): never {
  console.error(
    [
      "用法：npx tsx scripts/reset-mfa.ts <用户名> --reason \"原因\" [--yes]",
      "",
      "  --reason  必填，写入审计",
      "  --yes     跳过交互确认（用于自动化/无 TTY 场景）",
    ].join("\n"),
  );
  process.exit(2);
}

function parseArgs(argv: string[]) {
  const positional: string[] = [];
  let reason = "";
  let yes = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--yes" || arg === "-y") {
      yes = true;
    } else if (arg === "--reason") {
      reason = argv[++i] ?? "";
    } else if (arg.startsWith("--reason=")) {
      reason = arg.slice("--reason=".length);
    } else if (arg.startsWith("-")) {
      console.error(`未知参数：${arg}`);
      usage();
    } else {
      positional.push(arg);
    }
  }

  return { username: positional[0] ?? "", reason: reason.trim(), yes };
}

async function main() {
  const { username, reason, yes } = parseArgs(process.argv.slice(2));
  if (!username || !reason) usage();

  const target = await prisma.user.findFirst({
    where: { username, isDeleted: false },
    select: {
      id: true,
      username: true,
      displayName: true,
      role: true,
      totpEnabled: true,
      recoveryCodeHashes: true,
      _count: { select: { sessions: true } },
    },
  });

  if (!target) {
    console.error(`找不到用户：${username}（已注销或不存在）`);
    process.exit(1);
  }

  const actorLabel = `cli:${userInfo().username}${process.env.SUDO_USER ? ` (sudo:${process.env.SUDO_USER})` : ""}`;

  console.log("将要执行的操作：");
  console.log(`  目标用户   ${target.username}（${target.displayName}，${target.role}）`);
  console.log(`  两步验证   ${target.totpEnabled ? "已开启" : "未开启"}`);
  console.log(`  恢复码     ${target.recoveryCodeHashes.length} 个（将全部清空）`);
  console.log(`  会话       ${target._count.sessions} 个（将全部撤销）`);
  console.log(`  原因       ${reason}`);
  console.log(`  操作者     ${actorLabel}`);
  console.log(`  审计落点   ${AUDIT_LOG_PATH}`);

  if (!yes) {
    if (!stdin.isTTY) {
      console.error("非交互环境，必须显式加 --yes 才会执行。");
      process.exit(1);
    }
    const rl = createInterface({ input: stdin, output: stdout });
    const answer = (await rl.question("确认执行请输入 y：")).trim().toLowerCase();
    rl.close();
    if (answer !== "y" && answer !== "yes") {
      console.log("已取消，未做任何改动。");
      return;
    }
  }

  const result = await resetMfaForUser(username, { id: null, label: actorLabel, source: "cli" }, reason);
  if (result.status === "not_found") {
    console.error(`找不到用户：${username}`);
    process.exit(1);
  }

  console.log("执行完成：");
  console.log(`  两步验证   ${result.wasEnabled ? "已关闭" : "原本未开启"}`);
  console.log(`  改动        ${result.changed ? "有" : "无（重复执行，幂等）"}`);
  console.log(`  撤销会话   ${result.sessionsRevoked} 个`);
  console.log(`  审计       已写入 ${AUDIT_LOG_PATH}`);
}

main()
  .catch((error) => {
    console.error("执行失败：", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

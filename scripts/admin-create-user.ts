import { userInfo } from "node:os";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { prisma } from "../src/lib/db";
import { AUDIT_LOG_PATH } from "../src/lib/audit";
import { adminCreateUser, type AdminActor } from "../src/lib/account-admin";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "../src/lib/password-policy";

/**
 * 建号的兼容入口，实现已收敛到 src/lib/account-admin.ts。
 *
 * 新脚本请用 scripts/admin-recover-user.ts（建号/改密/重置 TOTP/重发恢复码四合一）；
 * 保留本脚本只是为了让站内管理员页上的命令提示继续有效，行为与 recover-user 的 create 完全一致。
 *
 * 用法：
 *   npx tsx scripts/admin-create-user.ts \
 *     --email alice@cindow.local --username alice --display-name 爱丽丝 \
 *     --password '初始密码' --reason "邀请建号" [--admin] [--yes]
 */

type Args = {
  email: string;
  username: string;
  displayName: string;
  password: string;
  admin: boolean;
  reason: string;
  yes: boolean;
};

function usage(): never {
  console.error(
    [
      "用法：npx tsx scripts/admin-create-user.ts --email <邮箱> --username <用户名> --reason <原因> [选项]",
      "",
      "  --email         必填，登录名；会转小写",
      "  --username      必填，3-32 位小写字母/数字/下划线/连字符",
      "  --display-name  可选，站内显示名；缺省用用户名",
      `  --password      初始密码（${PASSWORD_MIN_LENGTH}-${PASSWORD_MAX_LENGTH} 位）；缺省时交互输入或读 ADMIN_CREATE_PASSWORD`,
      "  --admin         可选，把账号角色设为 ADMIN；缺省为 USER",
      "  --reason        必填，写入审计",
      "  --yes           跳过交互确认（用于自动化/无 TTY 场景）",
    ].join("\n"),
  );
  process.exit(2);
}

function parseArgs(argv: string[]): Args {
  const values: Record<string, string> = {};
  let admin = false;
  let yes = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--admin") {
      admin = true;
    } else if (arg === "--yes" || arg === "-y") {
      yes = true;
    } else if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      if (eq !== -1) {
        values[arg.slice(2, eq)] = arg.slice(eq + 1);
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (next && !next.startsWith("-")) {
          values[key] = next;
          i += 1;
        } else {
          values[key] = "";
        }
      }
    } else {
      console.error(`未知参数：${arg}`);
      usage();
    }
  }

  const email = (values.email ?? "").trim().toLowerCase();
  const username = (values.username ?? "").trim();
  const displayName = (values["display-name"] ?? "").trim() || username;
  const password = (values.password ?? process.env.ADMIN_CREATE_PASSWORD ?? "").trim();
  const reason = (values.reason ?? "").trim();

  if (!email || !username || !reason) usage();
  return { email, username, displayName, password, admin, reason, yes };
}

async function resolvePassword(initial: string): Promise<string> {
  if (initial) return initial;

  if (!stdin.isTTY) {
    console.error("非交互环境必须用 --password 或环境变量 ADMIN_CREATE_PASSWORD 提供初始密码。");
    process.exit(1);
  }

  const rl = createInterface({ input: stdin, output: stdout });
  const answer = (await rl.question(`初始密码（${PASSWORD_MIN_LENGTH}-${PASSWORD_MAX_LENGTH} 位）：`)).trim();
  rl.close();
  return answer;
}

async function confirmIfNeeded(yes: boolean): Promise<boolean> {
  if (yes) return true;
  if (!stdin.isTTY) {
    console.error("非交互环境必须显式加 --yes 才会执行。");
    process.exit(1);
  }
  const rl = createInterface({ input: stdin, output: stdout });
  const answer = (await rl.question("确认创建请输入 y：")).trim().toLowerCase();
  rl.close();
  return answer === "y" || answer === "yes";
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  const password = await resolvePassword(args.password);
  const actor: AdminActor = {
    id: null,
    source: "cli",
    label: `cli:${userInfo().username}${process.env.SUDO_USER ? ` (sudo:${process.env.SUDO_USER})` : ""}`,
  };

  console.log("将要创建账号：");
  console.log(`  邮箱       ${args.email}`);
  console.log(`  用户名     ${args.username}`);
  console.log(`  显示名     ${args.displayName}`);
  console.log(`  角色       ${args.admin ? "ADMIN" : "USER"}`);
  console.log(`  原因       ${args.reason}`);
  console.log(`  操作者     ${actor.label}`);
  console.log(`  审计落点   ${AUDIT_LOG_PATH}`);

  if (!(await confirmIfNeeded(args.yes))) {
    console.log("已取消，未做任何改动。");
    return;
  }

  const result = await adminCreateUser({
    email: args.email,
    username: args.username,
    displayName: args.displayName,
    password,
    role: args.admin ? "ADMIN" : "USER",
    reason: args.reason,
    actor,
  });

  switch (result.status) {
    case "ok":
      console.log("创建完成：");
      console.log(`  ID         ${result.user.id}`);
      console.log(`  账号       ${result.user.email} / @${result.user.username}`);
      console.log(`  角色       ${result.user.role}`);
      console.log("  初始密码   已设置（不在终端回显）");
      console.log(`  审计       已写入 ${AUDIT_LOG_PATH}`);
      return;
    case "invalid_email":
      console.error(`邮箱格式不正确：${args.email}`);
      process.exitCode = 2;
      return;
    case "invalid_username":
      console.error("用户名必须是 3-32 位小写字母、数字、下划线或连字符；显示名不超过 40 个字符。");
      process.exitCode = 2;
      return;
    case "invalid_password":
      console.error(result.message);
      process.exitCode = 2;
      return;
    case "reserved":
      console.error("该用户名或邮箱是「已注销用户」墓碑账号保留的，不能用于建号。");
      process.exitCode = 2;
      return;
    case "email_taken":
      console.error(`该邮箱已有未注销账号：${args.email}`);
      process.exitCode = 1;
      return;
    case "username_taken":
      console.error(`用户名已被占用（含已注销账号）：${args.username}`);
      process.exitCode = 1;
      return;
  }
}

main()
  .catch((error) => {
    console.error("执行失败：", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

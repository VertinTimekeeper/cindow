import { userInfo } from "node:os";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { prisma } from "../src/lib/db";
import { AUDIT_LOG_PATH } from "../src/lib/audit";
import {
  adminCreateUser,
  adminReissueRecoveryCodes,
  adminResetMfa,
  adminSetPassword,
  type AdminActor,
} from "../src/lib/account-admin";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "../src/lib/password-policy";

/**
 * 管理员账号恢复脚本——建号、改密、重置 TOTP、重发恢复码的唯一入口。
 *
 * 为什么不走 HTTP：站点不开公开注册，也没有管理员后台；账号恢复全部在服务器上执行
 * （部署手册里的 `docker compose exec app npx tsx scripts/admin-recover-user.ts ...`）。
 * 站内唯一的常设入口是「管理员重置他人 MFA」，见 src/app/api/admin/users/[username]/mfa/reset/route.ts。
 *
 * 所有写操作都复用 src/lib/account-admin.ts：
 * - 改密 / 重置 MFA / 重发恢复码后删除该用户全部 Session 行（ADR-0001）；
 * - 每次动作追加一条 JSONL 审计（操作者、对象、原因、撤销会话数）。
 *
 * 用法：
 *   npx tsx scripts/admin-recover-user.ts create --email a@x.com --username alice --reason "邀请建号"
 *   npx tsx scripts/admin-recover-user.ts password alice --reason "用户忘记密码"
 *   npx tsx scripts/admin-recover-user.ts mfa alice --reason "换手机，验证器丢失"
 *   npx tsx scripts/admin-recover-user.ts recovery-codes alice --reason "恢复码用尽"
 *   追加 --yes 可跳过交互确认（无 TTY 时必须显式加）。
 */

const ACTIONS = ["create", "password", "mfa", "recovery-codes"] as const;
type Action = (typeof ACTIONS)[number];

type Parsed = {
  action: Action | null;
  target: string;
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
      "用法：npx tsx scripts/admin-recover-user.ts <动作> [用户名] --reason <原因> [选项]",
      "",
      "动作：",
      "  create           建号（需要 --email / --username）",
      "  password         改密（覆盖式重置，不需要旧密码）",
      "  mfa              重置两步验证（清空密钥与恢复码）",
      "  recovery-codes   重发恢复码（账号必须已开启两步验证）",
      "",
      "选项：",
      `  --password       新密码（${PASSWORD_MIN_LENGTH}-${PASSWORD_MAX_LENGTH} 位）；缺省时读 ADMIN_RECOVER_PASSWORD 或交互输入`,
      "  --display-name   建号时的显示名；缺省用用户名",
      "  --admin          建号时把角色设为 ADMIN",
      "  --reason         必填，写入审计",
      "  --yes            跳过交互确认（自动化 / 无 TTY 场景必须显式加）",
    ].join("\n"),
  );
  process.exit(2);
}

function parseArgs(argv: string[]): Parsed {
  const positional: string[] = [];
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
      positional.push(arg);
    }
  }

  const action = (positional[0] ?? "") as Action | "";
  const parsed: Parsed = {
    action: (ACTIONS as readonly string[]).includes(action) ? (action as Action) : null,
    target: positional[1] ?? "",
    email: (values.email ?? "").trim().toLowerCase(),
    username: (values.username ?? "").trim(),
    displayName: (values["display-name"] ?? "").trim(),
    password: (values.password ?? process.env.ADMIN_RECOVER_PASSWORD ?? "").trim(),
    admin,
    reason: (values.reason ?? "").trim(),
    yes,
  };

  if (!parsed.action || !parsed.reason) usage();
  if (parsed.action === "create") {
    if (!parsed.email || !parsed.username) usage();
  } else if (!parsed.target) {
    usage();
  }
  return parsed;
}

async function prompt(question: string): Promise<string> {
  if (!stdin.isTTY) {
    console.error("当前不是交互终端：请用 --password/--reason 等参数并提供 --yes。");
    process.exit(1);
  }
  const rl = createInterface({ input: stdin, output: stdout });
  const answer = (await rl.question(question)).trim();
  rl.close();
  return answer;
}

async function resolvePassword(initial: string): Promise<string> {
  return initial || prompt(`新密码（${PASSWORD_MIN_LENGTH}-${PASSWORD_MAX_LENGTH} 位）：`);
}

async function confirmIfNeeded(yes: boolean): Promise<boolean> {
  if (yes) return true;
  const answer = (await prompt("确认执行请输入 y：")).toLowerCase();
  return answer === "y" || answer === "yes";
}

function actor(): AdminActor {
  return {
    id: null,
    source: "cli",
    label: `cli:${userInfo().username}${process.env.SUDO_USER ? ` (sudo:${process.env.SUDO_USER})` : ""}`,
  };
}

function printHeader(lines: string[]) {
  for (const line of lines) console.log(`  ${line}`);
  console.log(`  操作者     ${actor().label}`);
  console.log(`  审计落点   ${AUDIT_LOG_PATH}`);
}

async function runCreate(parsed: Parsed): Promise<number> {
  const password = await resolvePassword(parsed.password);

  console.log("将要创建账号：");
  printHeader([
    `邮箱       ${parsed.email}`,
    `用户名     ${parsed.username}`,
    `显示名     ${parsed.displayName || parsed.username}`,
    `角色       ${parsed.admin ? "ADMIN" : "USER"}`,
    `原因       ${parsed.reason}`,
  ]);
  if (!(await confirmIfNeeded(parsed.yes))) {
    console.log("已取消，未做任何改动。");
    return 0;
  }

  const result = await adminCreateUser({
    email: parsed.email,
    username: parsed.username,
    displayName: parsed.displayName,
    password,
    role: parsed.admin ? "ADMIN" : "USER",
    reason: parsed.reason,
    actor: actor(),
  });

  switch (result.status) {
    case "ok":
      console.log("创建完成：");
      console.log(`  ID         ${result.user.id}`);
      console.log(`  账号       ${result.user.email} / @${result.user.username}`);
      console.log(`  角色       ${result.user.role}`);
      console.log("  初始密码   已设置（不在终端回显）");
      console.log(`  审计       已写入 ${AUDIT_LOG_PATH}`);
      return 0;
    case "invalid_email":
      console.error(`邮箱格式不正确：${parsed.email}`);
      return 2;
    case "invalid_username":
      console.error("用户名必须是 3-32 位小写字母、数字、下划线或连字符；显示名不超过 40 个字符。");
      return 2;
    case "invalid_password":
      console.error(result.message);
      return 2;
    case "reserved":
      console.error("该用户名或邮箱是「已注销用户」墓碑账号保留的，不能用于建号。");
      return 2;
    case "email_taken":
      console.error(`该邮箱已有未注销账号：${parsed.email}`);
      return 1;
    case "username_taken":
      console.error(`用户名已被占用（含已注销账号）：${parsed.username}`);
      return 1;
  }
}

async function runPassword(parsed: Parsed): Promise<number> {
  const password = await resolvePassword(parsed.password);

  console.log("将要重置密码：");
  printHeader([`目标用户   ${parsed.target}`, `原因       ${parsed.reason}`]);
  if (!(await confirmIfNeeded(parsed.yes))) {
    console.log("已取消，未做任何改动。");
    return 0;
  }

  const result = await adminSetPassword({
    username: parsed.target,
    newPassword: password,
    actor: actor(),
    reason: parsed.reason,
  });

  if (result.status === "not_found") {
    console.error(`找不到用户：${parsed.target}（已注销或不存在）`);
    return 1;
  }
  if (result.status === "invalid_password") {
    console.error(result.message);
    return 2;
  }

  console.log("执行完成：");
  console.log(`  目标用户   ${result.username}`);
  console.log("  新密码     已设置（不在终端回显）");
  console.log(`  撤销会话   ${result.sessionsRevoked} 个`);
  console.log(`  审计       已写入 ${AUDIT_LOG_PATH}`);
  return 0;
}

async function runResetMfa(parsed: Parsed): Promise<number> {
  console.log("将要重置两步验证：");
  printHeader([`目标用户   ${parsed.target}`, `原因       ${parsed.reason}`]);
  if (!(await confirmIfNeeded(parsed.yes))) {
    console.log("已取消，未做任何改动。");
    return 0;
  }

  const result = await adminResetMfa({ username: parsed.target, actor: actor(), reason: parsed.reason });
  if (result.status === "not_found") {
    console.error(`找不到用户：${parsed.target}（已注销或不存在）`);
    return 1;
  }

  console.log("执行完成：");
  console.log(`  目标用户   ${result.username}`);
  console.log(`  两步验证   ${result.wasEnabled ? "已关闭" : "原本未开启"}`);
  console.log(`  改动        ${result.changed ? "有" : "无（重复执行，幂等）"}`);
  console.log(`  撤销会话   ${result.sessionsRevoked} 个`);
  console.log(`  审计       已写入 ${AUDIT_LOG_PATH}`);
  return 0;
}

async function runReissueRecoveryCodes(parsed: Parsed): Promise<number> {
  console.log("将要重发恢复码：");
  printHeader([`目标用户   ${parsed.target}`, `原因       ${parsed.reason}`]);
  if (!(await confirmIfNeeded(parsed.yes))) {
    console.log("已取消，未做任何改动。");
    return 0;
  }

  const result = await adminReissueRecoveryCodes({
    username: parsed.target,
    actor: actor(),
    reason: parsed.reason,
  });

  if (result.status === "not_found") {
    console.error(`找不到用户：${parsed.target}（已注销或不存在）`);
    return 1;
  }
  if (result.status === "mfa_disabled") {
    console.error("该账号未开启两步验证，恢复码无法使用；请先让用户重新绑定两步验证。");
    return 1;
  }

  console.log("执行完成：");
  console.log(`  目标用户   ${result.username}`);
  console.log(`  撤销会话   ${result.sessionsRevoked} 个（用户需要重新登录并输入动态码）`);
  console.log("");
  console.log("新的恢复码（仅显示这一次，请通过安全渠道交给用户）：");
  for (const code of result.codes) console.log(`  ${code}`);
  console.log("");
  console.log(`  审计       已写入 ${AUDIT_LOG_PATH}`);
  return 0;
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  const code = await (async () => {
    switch (parsed.action) {
      case "create":
        return runCreate(parsed);
      case "password":
        return runPassword(parsed);
      case "mfa":
        return runResetMfa(parsed);
      case "recovery-codes":
        return runReissueRecoveryCodes(parsed);
      default:
        usage();
    }
  })();
  process.exitCode = code;
}

main()
  .catch((error) => {
    console.error("执行失败：", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

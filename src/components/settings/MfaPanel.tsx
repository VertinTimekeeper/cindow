"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiErrorMessage } from "@/lib/errors";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/icons/Icon";
import { InlineNotice } from "@/components/ui/InlineNotice";
import { StatusPill } from "@/components/ui/StatusPill";

const INPUT =
  "h-10 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-ink outline-none transition placeholder:text-faint focus:border-accent";

type Phase = "off" | "binding" | "on";

/**
 * 两步验证三态：
 * off      → 未启用，点「开始绑定」
 * binding  → 显示密钥 + otpauth 链接，输入 6 位码确认；成功后一次性展示恢复码
 * on       → 显示剩余恢复码数量、重新生成、关闭
 *
 * 说明：仓库没有 QR 依赖，也不允许新增（本轮只改前端页面），所以绑定视图给的是
 * 可复制的密钥与 otpauth:// 链接，验证器里手动添加即可。
 */
export function MfaPanel({
  initial,
}: {
  initial: { enabled: boolean; recoveryCodesRemaining: number; needsRecoveryCodes: boolean };
}) {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>(initial.enabled ? "on" : "off");
  const [remaining, setRemaining] = useState(initial.recoveryCodesRemaining);
  const [secret, setSecret] = useState("");
  const [otpauth, setOtpauth] = useState("");
  const [setupMinutes, setSetupMinutes] = useState(10);
  const [code, setCode] = useState("");
  const [freshCodes, setFreshCodes] = useState<string[] | null>(null);
  const [mode, setMode] = useState<null | "regen" | "disable">(null);
  const [recoveryCode, setRecoveryCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  function fail(res: Response, data: unknown, fallback: string) {
    if (res.status === 429) {
      const retryAfter = Number(res.headers.get("Retry-After") ?? 0);
      const minutes = retryAfter > 0 ? Math.ceil(retryAfter / 60) : 15;
      setError(`尝试次数过多，已锁定 ${minutes} 分钟（${minutes * 60} 秒后可再试）。`);
      return;
    }
    setError(apiErrorMessage(data, fallback));
  }

  async function start() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await fetch("/api/settings/mfa/setup", { method: "POST" });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        fail(res, data, "无法开始绑定");
        return;
      }
      setSecret(data.secret as string);
      setOtpauth(data.otpauthUrl as string);
      // 有效期以接口返回为准，不写死「10 分钟」
      if (typeof data.expiresInSeconds === "number") {
        setSetupMinutes(Math.max(1, Math.round(data.expiresInSeconds / 60)));
      }
      setCode("");
      setPhase("binding");
    } catch {
      setError("网络异常，请稍后再试");
    } finally {
      setBusy(false);
    }
  }

  async function enable(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/settings/mfa/enable", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: code.trim() }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        fail(res, data, "绑定失败");
        return;
      }
      const codes = (data.recoveryCodes as string[]) ?? [];
      setFreshCodes(codes);
      setRemaining(codes.length);
      setPhase("on");
      setMessage(`两步验证已开启，已生成 ${codes.length} 个恢复码`);
      router.refresh();
    } catch {
      setError("网络异常，请稍后再试");
    } finally {
      setBusy(false);
    }
  }

  async function regenerate(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/settings/mfa/recovery-codes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: code.trim() }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        fail(res, data, "生成失败");
        return;
      }
      const codes = (data.recoveryCodes as string[]) ?? [];
      setFreshCodes(codes);
      setRemaining(codes.length);
      setMode(null);
      setCode("");
      setMessage(`已重新生成 ${codes.length} 个恢复码，旧码全部作废`);
      router.refresh();
    } catch {
      setError("网络异常，请稍后再试");
    } finally {
      setBusy(false);
    }
  }

  async function disable(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/settings/mfa/disable", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          recoveryCode.trim()
            ? { recoveryCode: recoveryCode.trim() }
            : { code: code.trim() },
        ),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        fail(res, data, "关闭失败");
        return;
      }
      setPhase("off");
      setRemaining(0);
      setFreshCodes(null);
      setMode(null);
      setCode("");
      setRecoveryCode("");
      setMessage("两步验证已关闭");
      router.refresh();
    } catch {
      setError("网络异常，请稍后再试");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-semibold">两步验证</h2>
        {phase === "on" ? (
          <StatusPill tone="success" icon="shield-check">已开启</StatusPill>
        ) : (
          <StatusPill tone="neutral" icon="shield">未开启</StatusPill>
        )}
      </div>

      {phase === "off" && (
        <section className="rounded-[var(--radius-card)] border border-line bg-surface p-5">
          <p className="text-sm leading-[22px] text-ink-soft">
            开启后，每次登录在密码之外还要输入验证器上的 6 位动态码；连续输错 5 次会锁定 15 分钟。
          </p>
          <p className="mt-2 text-xs text-muted">
            建议同时保存恢复码：验证器丢了可以用恢复码登录，每个恢复码只能用一次。
          </p>
          <div className="mt-4">
            <Button variant="primary" onClick={() => void start()} disabled={busy}>
              {busy ? "准备中…" : "开始绑定"}
            </Button>
          </div>
        </section>
      )}

      {phase === "binding" && (
        <section className="rounded-[var(--radius-card)] border border-line bg-surface p-5">
          <h3 className="text-sm font-semibold">第一步：把密钥加进验证器</h3>
          <p className="mt-1 text-xs text-muted">
            仓库没有二维码组件，这里给出可复制的密钥；在验证器里选「手动输入密钥」粘贴即可，{setupMinutes} 分钟内有效。
          </p>

          <div className="mt-3 rounded-md border border-line bg-surface-soft p-3">
            <p className="text-2xs text-muted">密钥</p>
            <p className="mt-1 break-all font-mono text-sm tracking-[0.12em] text-ink">{groupSecret(secret)}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button size="sm" onClick={() => void navigator.clipboard?.writeText(secret)}>
                复制密钥
              </Button>
              <a
                href={otpauth}
                className="inline-flex h-8 items-center rounded-md border border-line-strong bg-surface px-3 text-xs text-ink-soft transition hover:border-accent hover:text-accent"
              >
                在验证器中打开
              </a>
            </div>
          </div>

          <form onSubmit={enable} className="mt-4 space-y-3">
            <label className="block">
              <span className="mb-1.5 block text-xs text-muted">第二步：输入验证器上的 6 位验证码</span>
              <input
                className={`${INPUT} max-w-[240px] font-mono tracking-[0.3em]`}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                required
              />
            </label>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="primary" disabled={busy || code.trim().length < 6}>
                {busy ? "校验中…" : "确认绑定"}
              </Button>
              <Button
                onClick={() => {
                  setPhase("off");
                  setCode("");
                  setError("");
                }}
                disabled={busy}
              >
                取消
              </Button>
            </div>
          </form>
        </section>
      )}

      {phase === "on" && (
        <section className="rounded-[var(--radius-card)] border border-line bg-surface p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm text-ink">
                剩余恢复码：
                <span className="ml-1 tabular-nums font-medium">{remaining}</span>
                {/* 总量只在刚生成时知道；接口只回剩余数量，不写死分母 */}
                {freshCodes && <span className="text-xs text-muted"> / {freshCodes.length}</span>}
              </p>
              <p className="mt-1 text-xs text-muted">恢复码只在生成时显示一次，离开后只能看到数量。</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => { setMode("regen"); setCode(""); setError(""); }}>
                重新生成恢复码
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => { setMode("disable"); setCode(""); setRecoveryCode(""); setError(""); }}
              >
                关闭两步验证
              </Button>
            </div>
          </div>

          {initial.needsRecoveryCodes && remaining === 0 && (
            <div className="mt-3">
              <InlineNotice tone="warn" title="恢复码已用尽">
                建议立即重新生成一组恢复码，否则验证器丢失后无法登录。重新生成需要当前的动态码。
              </InlineNotice>
            </div>
          )}

          {mode === "regen" && (
            <form onSubmit={regenerate} className="mt-4 rounded-md border border-line bg-surface-soft p-3">
              <p className="text-xs text-muted">输入当前动态码后，旧恢复码会全部作废，并重新生成一组新的恢复码。</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <input
                  className={`${INPUT} max-w-[220px] font-mono tracking-[0.3em]`}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="6 位动态码"
                  aria-label="当前动态码"
                  required
                />
                <Button type="submit" variant="primary" size="sm" disabled={busy || code.trim().length < 6}>
                  {busy ? "生成中…" : "确认生成"}
                </Button>
                <Button size="sm" onClick={() => setMode(null)} disabled={busy}>
                  取消
                </Button>
              </div>
            </form>
          )}

          {mode === "disable" && (
            <form onSubmit={disable} className="mt-4 rounded-md border border-danger/30 bg-danger-soft p-3">
              <p className="text-xs text-danger">
                关闭后登录只校验密码。可用动态码或一个恢复码确认；这是不可逆操作。
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <input
                  className={`${INPUT} max-w-[220px] font-mono tracking-[0.3em]`}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="6 位动态码"
                  aria-label="6 位动态码"
                />
                <span className="text-xs text-muted">或</span>
                <input
                  className={`${INPUT} max-w-[220px] font-mono`}
                  value={recoveryCode}
                  onChange={(e) => setRecoveryCode(e.target.value)}
                  placeholder="恢复码"
                  aria-label="恢复码"
                />
                <Button
                  type="submit"
                  variant="danger"
                  size="sm"
                  disabled={busy || (!code.trim() && !recoveryCode.trim())}
                >
                  <Icon name="x" size={16} />
                  {busy ? "关闭中…" : "确认关闭"}
                </Button>
                <Button size="sm" onClick={() => setMode(null)} disabled={busy}>
                  取消
                </Button>
              </div>
            </form>
          )}
        </section>
      )}

      {freshCodes && (
        <section className="rounded-[var(--radius-card)] border border-gold/40 bg-surface p-5">
          <h3 className="text-sm font-semibold">
            恢复码（{freshCodes.length} 个，仅显示这一次）
          </h3>
          <p className="mt-1 text-xs text-muted">
            每个码只能用一次。请现在复制或拍照保存，离开页面后无法再次查看。
          </p>
          <ul className="mt-3 grid grid-cols-2 gap-2 rounded-md border border-line bg-surface-soft p-3 font-mono text-sm sm:grid-cols-2">
            {freshCodes.map((item) => (
              <li key={item} className="tabular-nums tracking-[0.08em] text-ink">
                {item}
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              size="sm"
              onClick={() => void navigator.clipboard?.writeText(freshCodes.join("\n"))}
            >
              复制全部
            </Button>
            <Button size="sm" variant="primary" onClick={() => setFreshCodes(null)}>
              我已保存
            </Button>
          </div>
        </section>
      )}

      {error && (
        <p className="text-xs text-danger" role="alert" id="mfa-panel-error">
          {error}
        </p>
      )}
      {message && (
        <p className="text-xs text-accent" role="status">
          {message}
        </p>
      )}
    </div>
  );
}

/** 密钥每 4 位断一次，方便手抄；后者输入时仍用原始字符串 */
function groupSecret(secret: string) {
  return secret.replace(/(.{4})/g, "$1 ").trim();
}

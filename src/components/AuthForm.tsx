"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiErrorMessage } from "@/lib/errors";
import { Button } from "./ui/Button";

const INPUT =
  "h-11 w-full rounded-md border border-line-strong bg-surface px-3.5 text-sm text-ink outline-none transition placeholder:text-faint focus:border-accent";

export function AuthForm({ next }: { next: string }) {
  const router = useRouter();
  const [account, setAccount] = useState(
    process.env.NODE_ENV === "production" ? "" : "demo@cindow.local",
  );
  const [password, setPassword] = useState(process.env.NODE_ENV === "production" ? "" : "cindow1234");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"password" | "code">("password");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  async function submitPassword(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");

    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ account, password }),
      });
      const data = await res.json().catch(() => null);

      if (res.status === 429) {
        const retryAfter = Number(res.headers.get("Retry-After") ?? 0);
        setError(
          `两步验证失败次数过多，账号已锁定${retryAfter > 0 ? `，请 ${Math.ceil(retryAfter / 60)} 分钟后重试` : "，请稍后重试"}。`,
        );
        return;
      }
      if (!res.ok) {
        setError(apiErrorMessage(data, "账号或密码不正确"));
        return;
      }
      if (data?.mfaRequired) {
        // 密码已通过，但服务端只发了 5 分钟挑战，还没写会话
        setStep("code");
        setCode("");
        setError("");
        return;
      }
      router.refresh();
      router.push(next || "/");
    } catch {
      setError("网络异常，请稍后再试");
    } finally {
      setBusy(false);
    }
  }

  async function submitCode(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");

    try {
      const res = await fetch("/api/auth/totp/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: code.trim() }),
      });
      const data = await res.json().catch(() => null);

      if (res.status === 429) {
        const retryAfter = Number(res.headers.get("Retry-After") ?? 0);
        const minutes = retryAfter > 0 ? Math.ceil(retryAfter / 60) : 15;
        setError(`验证失败次数过多，两步验证已锁定 ${minutes} 分钟（约 ${minutes * 60} 秒后自动解除）。`);
        return;
      }
      if (res.status === 401) {
        // 挑战过期：回到密码步骤，让用户重新登录
        setStep("password");
        setError("登录验证已过期，请重新输入密码");
        return;
      }
      if (!res.ok) {
        // 400 INVALID_CODE 的文案里带「还可尝试 N 次」，原样透出
        setError(apiErrorMessage(data, "验证码不正确"));
        return;
      }

      if (data?.usedRecoveryCode) {
        setNotice(`已用恢复码登录，剩余 ${data.recoveryCodesRemaining} 个恢复码。`);
      }
      router.refresh();
      router.push(next || "/");
    } catch {
      setError("网络异常，请稍后再试");
    } finally {
      setBusy(false);
    }
  }

  if (step === "code") {
    return (
      <div className="mx-auto w-full max-w-[400px]">
        <div className="rounded-[var(--radius-card)] border border-line bg-surface p-5">
          <h2 className="text-lg font-semibold">两步验证</h2>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            输入验证器上的 6 位动态码；如果验证器不在身边，可以用一个恢复码代替。连续错 5 次会锁定 15 分钟。
          </p>

          <form onSubmit={submitCode} className="mt-4 space-y-3">
            <label className="block">
              <span className="mb-1.5 block text-xs text-muted">动态码或恢复码</span>
              <input
                className={`${INPUT} font-mono tracking-[0.18em]`}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                autoComplete="one-time-code"
                inputMode="text"
                autoFocus
                required
                maxLength={32}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? "mfa-error" : undefined}
              />
            </label>

            {error && (
              <p className="text-xs text-danger" role="alert" id="mfa-error">
                {error}
              </p>
            )}
            {notice && (
              <p className="text-xs text-accent" role="status">
                {notice}
              </p>
            )}

            <Button type="submit" variant="primary" disabled={busy || !code.trim()} className="w-full">
              {busy ? "验证中…" : "验证并登录"}
            </Button>

            <button
              type="button"
              onClick={() => {
                setStep("password");
                setError("");
                setCode("");
              }}
              className="w-full text-center text-xs text-muted hover:text-accent"
            >
              返回重新输入密码
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-[400px]">
      <form onSubmit={submitPassword} className="space-y-3">
        <label className="block">
          <span className="mb-1.5 block text-xs text-muted">邮箱或用户名</span>
          <input
            className={INPUT}
            value={account}
            onChange={(e) => setAccount(e.target.value)}
            autoComplete="username"
            autoFocus
            required
            aria-invalid={Boolean(error)}
            aria-describedby={error ? "login-error" : undefined}
          />
        </label>

        <label className="block">
          <span className="mb-1.5 block text-xs text-muted">密码</span>
          <input
            className={INPUT}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            required
            minLength={8}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? "login-error" : undefined}
          />
        </label>

        {error && (
          <p className="text-xs text-danger" role="alert" id="login-error">
            {error}
          </p>
        )}

        <Button type="submit" variant="primary" disabled={busy} className="w-full">
          {busy ? "登录中…" : "登录"}
        </Button>
      </form>

      <p className="mt-4 text-center text-xs text-faint">
        没有账号？
        <Link href="/register" className="ml-1 text-muted underline underline-offset-2 hover:text-accent">
          了解注册方式
        </Link>
      </p>

      {process.env.NODE_ENV !== "production" && (
        <p className="mt-2 text-center text-xs text-faint">
          本地演示账号已预填：demo@cindow.local / cindow1234
        </p>
      )}

      <p className="mt-6 text-center text-xs text-faint">
        <Link href="/" className="hover:text-accent">
          回到首页
        </Link>
      </p>
    </div>
  );
}

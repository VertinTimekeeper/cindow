import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 登录失败不能泄露账号是否存在。
 *
 * 覆盖点：
 * 1. 「账号不存在」与「密码错误」的状态码、响应体完全一致
 * 2. 账号不存在时仍然跑一次 scrypt（DUMMY_PASSWORD_HASH），避免用响应耗时做账号枚举
 * 3. 失败响应里不出现「不存在 / 未注册」这类差集文案
 */

const mocks = vi.hoisted(() => ({
  findFirst: vi.fn(),
  verifyPassword: vi.fn(),
  createSession: vi.fn(),
  issueChallenge: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  prisma: { user: { findFirst: mocks.findFirst } },
}));
vi.mock("@/lib/password", () => ({
  verifyPassword: mocks.verifyPassword,
}));
vi.mock("@/lib/auth", () => ({
  createSession: mocks.createSession,
}));
vi.mock("@/lib/mfa", () => ({
  issueChallenge: mocks.issueChallenge,
}));

const { POST } = await import("@/app/api/auth/login/route");

function loginRequest(account: string, password: string): Request {
  return new Request("http://localhost/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ account, password }),
  });
}

const existingUser = {
  id: "user-1",
  email: "real@example.com",
  username: "real",
  passwordHash: "scrypt$real-salt$real-hash",
  totpEnabled: false,
  mfaLockedUntil: null,
};

describe("POST /api/auth/login 失败分支", () => {
  beforeEach(() => {
    mocks.findFirst.mockReset();
    mocks.verifyPassword.mockReset();
    mocks.createSession.mockReset();
    mocks.issueChallenge.mockReset();
  });

  it("账号不存在与密码错误返回完全相同的 401 响应", async () => {
    mocks.findFirst.mockResolvedValue(null);
    mocks.verifyPassword.mockResolvedValue(false);
    const unknown = await POST(loginRequest("ghost@example.com", "wrong-password"));
    const unknownBody = await unknown.json();
    const dummyHashArg = mocks.verifyPassword.mock.calls[0]?.[1];

    mocks.verifyPassword.mockClear();
    mocks.findFirst.mockResolvedValue(existingUser);
    mocks.verifyPassword.mockResolvedValue(false);
    const wrongPassword = await POST(loginRequest("real@example.com", "wrong-password"));
    const wrongPasswordBody = await wrongPassword.json();

    expect(unknown.status).toBe(401);
    expect(wrongPassword.status).toBe(401);
    expect(unknownBody).toEqual(wrongPasswordBody);
    expect(unknownBody).toEqual({
      error: { code: "INVALID_CREDENTIALS", message: "账号或密码不正确" },
    });
    expect(JSON.stringify(unknownBody)).not.toMatch(/不存在|未注册|not\s*found/i);

    // 账号不存在也拿占位哈希跑了一次 scrypt，两条分支的耗时口径一致
    expect(typeof dummyHashArg).toBe("string");
    expect(dummyHashArg).toMatch(/^scrypt\$/);
    expect(dummyHashArg).not.toBe(existingUser.passwordHash);

    expect(mocks.createSession).not.toHaveBeenCalled();
    expect(mocks.issueChallenge).not.toHaveBeenCalled();
  });

  it("密码正确且未开 MFA 时才创建会话", async () => {
    mocks.findFirst.mockResolvedValue(existingUser);
    mocks.verifyPassword.mockResolvedValue(true);

    const response = await POST(loginRequest("real@example.com", "correct-password"));

    expect(response.status).toBe(200);
    expect(mocks.createSession).toHaveBeenCalledWith(existingUser.id);
    expect(mocks.issueChallenge).not.toHaveBeenCalled();
  });
});

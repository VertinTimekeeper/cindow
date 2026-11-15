-- 恢复码哈希从 HMAC-SHA256(AUTH_SECRET, code) 改为 scrypt（与密码哈希同参）。
-- 旧格式无法用新算法校验，统一清空，由用户在账号设置里重新生成。
-- 这不会把任何人锁在门外：TOTP 密钥与开关不变，验证器仍可登录；
-- 只是「恢复码」这个兜底手段暂时为空，接口会通过 needsRecoveryCodes=true 提示重新生成。
UPDATE "User"
SET "recovery_code_hashes" = ARRAY[]::TEXT[]
WHERE cardinality("recovery_code_hashes") > 0;

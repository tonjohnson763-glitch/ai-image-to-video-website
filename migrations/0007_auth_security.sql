-- 账号安全：邮箱验证 / 找回密码 / 登录限流 / 发信队列 / 会话版本
-- users.email_verified_at 为空=未验证（限制真实付费模型等敏感操作）
-- auth_version：改密/重置后 +1 并删全部会话，旧 cookie 失效
-- auth_tokens：32 字节随机 token 只存 SHA-256，一次性，验证24h/找回15min
-- auth_rate_limits：登录失败阶梯限流 + IP 维度计数
-- mail_jobs：Resend 发信队列，未填 RESEND_API_KEY 时 pending_no_key 待发

ALTER TABLE users ADD COLUMN email_verified_at TEXT;
ALTER TABLE users ADD COLUMN auth_version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE sessions ADD COLUMN auth_version INTEGER NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS auth_tokens (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, purpose TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE, expires_at TEXT NOT NULL,
  used_at TEXT, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auth_tokens_user ON auth_tokens(user_id, purpose, created_at);

CREATE TABLE IF NOT EXISTS auth_rate_limits (
  key TEXT PRIMARY KEY, fail_count INTEGER NOT NULL DEFAULT 0,
  window_start TEXT NOT NULL, blocked_until TEXT, updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mail_jobs (
  id TEXT PRIMARY KEY, to_email TEXT NOT NULL, purpose TEXT NOT NULL,
  subject TEXT NOT NULL, body_text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT, created_at TEXT NOT NULL, sent_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_mail_jobs_to ON mail_jobs(to_email, purpose, created_at);

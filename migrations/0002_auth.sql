-- 账号系统迁移：邮箱+密码注册/登录，会话 token 只存 SHA-256 哈希
-- 数据库：ai-image-to-video-db（Cloudflare D1，binding DB）/ Docker SQLite 同结构

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  credits INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

-- 生成任务绑定用户（游客任务 user_id 为空）
ALTER TABLE generation_tasks ADD COLUMN user_id TEXT;
CREATE INDEX IF NOT EXISTS idx_tasks_user ON generation_tasks(user_id, created_at);

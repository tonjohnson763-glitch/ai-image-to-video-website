-- 生成内容审核拦截日志：只存类别/入口/时间与脱敏截断预览，不存完整提示词原文。
CREATE TABLE IF NOT EXISTS moderation_logs (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL,
  entry TEXT NOT NULL,
  prompt_preview TEXT NOT NULL DEFAULT '',
  prompt_length INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_moderation_created ON moderation_logs(created_at);

-- 热门提示词 GitHub 实时同步状态（apimodels/muse-video-prompts，6 小时拉一次）
CREATE TABLE IF NOT EXISTS hot_prompts_sync (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  last_sync_at TEXT,
  total INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_hot_prompts_code ON hot_prompts(code);

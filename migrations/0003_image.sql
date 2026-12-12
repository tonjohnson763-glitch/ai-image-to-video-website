-- MJ 出图任务（第三方 BeatAPI / Midjourney V8.2）
-- 数据库：ai-image-to-video-db（Cloudflare D1，binding DB）/ Docker SQLite 同结构
-- mode: mock=演示占位（无密钥） / mj=真实 BeatAPI 任务
-- action: generate=四格图 / upscale=放大单张
-- images_json: 图片 URL 数组 JSON；BeatAPI 结果图 7 天后删除，需提示用户下载

CREATE TABLE IF NOT EXISTS image_tasks (
  id TEXT PRIMARY KEY,
  prompt TEXT NOT NULL DEFAULT '',
  aspect TEXT NOT NULL DEFAULT '9:16',
  speed TEXT NOT NULL DEFAULT 'relax',
  action TEXT NOT NULL DEFAULT 'generate',
  source_task_id TEXT,
  source_index INTEGER,
  mode TEXT NOT NULL DEFAULT 'mock',
  status TEXT NOT NULL DEFAULT 'queued',
  provider_task_id TEXT,
  images_json TEXT,
  error TEXT,
  user_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_image_tasks_user ON image_tasks(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_image_tasks_created ON image_tasks(created_at);

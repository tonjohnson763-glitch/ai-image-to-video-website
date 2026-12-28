-- 0030: store the real prompt on paid video jobs so history shows it
-- (previously /api/history returned resolution in the prompt field).
ALTER TABLE wan_jobs ADD COLUMN prompt TEXT NOT NULL DEFAULT '';

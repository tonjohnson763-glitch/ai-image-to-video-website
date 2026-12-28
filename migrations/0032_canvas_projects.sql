-- 0032: canvas cloud sync (Jordan approved 2026-12-28, do item 3 first).
-- One row per (account, project); data is the validated canvas JSON
-- (nodes/edges/viewport/projectName). version is the optimistic-concurrency
-- counter: PUT must present the version it based its edit on.
CREATE TABLE canvas_projects(
 id TEXT NOT NULL,
 user_id TEXT NOT NULL REFERENCES users(id),
 name TEXT NOT NULL DEFAULT '未命名项目',
 data TEXT NOT NULL,
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
 created_at INTEGER NOT NULL DEFAULT(unixepoch()),
 updated_at INTEGER NOT NULL DEFAULT(unixepoch()),
 PRIMARY KEY(user_id,id)
);
CREATE INDEX canvas_projects_user_updated
 ON canvas_projects(user_id,updated_at DESC);

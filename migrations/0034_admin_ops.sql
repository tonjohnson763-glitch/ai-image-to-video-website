-- 0034 admin ops todos/changelog (2026-12-30, Jordan approved; GPT
-- Keylife-Admin-Todos-Changelog-V1.0). Additive only: no existing table
-- is altered. History is permanent: DELETE is blocked by triggers and
-- by the API (405); records are archived/stopped/corrected, never removed.
-- Feature stays dark until OPS_MODE=read|write is set (default off);
-- this migration alone changes no user-visible behaviour.

CREATE TABLE IF NOT EXISTS ops_todos (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  priority TEXT NOT NULL DEFAULT 'P2' CHECK (priority IN ('P0','P1','P2','P3')),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','doing','blocked','testing','ready','done','archived','stopped')),
  blocked_reason TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT,
  archived_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_ops_todos_status ON ops_todos(status, priority, updated_at DESC);

CREATE TABLE IF NOT EXISTS ops_events (
  id TEXT PRIMARY KEY,
  todo_id TEXT REFERENCES ops_todos(id),
  kind TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  payload TEXT NOT NULL DEFAULT '{}',
  actor TEXT NOT NULL DEFAULT 'admin:console',
  idempotency_key TEXT UNIQUE,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ops_events_todo ON ops_events(todo_id, created_at DESC);

CREATE TABLE IF NOT EXISTS ops_changelog (
  id TEXT PRIMARY KEY,
  todo_id TEXT REFERENCES ops_todos(id),
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'release' CHECK (kind IN ('release','note','correction')),
  supersedes_id TEXT REFERENCES ops_changelog(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ops_changelog_created ON ops_changelog(created_at DESC);

CREATE TABLE IF NOT EXISTS ops_checks (
  id TEXT PRIMARY KEY,
  todo_id TEXT NOT NULL REFERENCES ops_todos(id),
  site TEXT NOT NULL CHECK (site IN ('keylife.cyou','hk.keylife.cyou')),
  kind TEXT NOT NULL DEFAULT 'production-verify',
  evidence TEXT NOT NULL,
  checked_at TEXT NOT NULL,
  created_by TEXT NOT NULL DEFAULT 'admin:console'
);
CREATE INDEX IF NOT EXISTS idx_ops_checks_todo ON ops_checks(todo_id, site);

CREATE TABLE IF NOT EXISTS ops_milestones (
  id TEXT PRIMARY KEY,
  todo_id TEXT NOT NULL REFERENCES ops_todos(id),
  title TEXT NOT NULL,
  done_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ops_milestones_todo ON ops_milestones(todo_id, created_at);

-- Read-only views for reporting; writes go through the API state machine.
CREATE VIEW IF NOT EXISTS ops_todos_readonly AS
  SELECT id, code, title, priority, status, blocked_reason, version,
         created_at, updated_at, completed_at, archived_at
    FROM ops_todos;
CREATE VIEW IF NOT EXISTS ops_changelog_readonly AS
  SELECT c.id, c.todo_id, t.code AS todo_code, c.title, c.body, c.kind,
         c.supersedes_id, c.created_at
    FROM ops_changelog c LEFT JOIN ops_todos t ON t.id = c.todo_id;

-- Permanent history: forbid physical deletion at the database layer too.
CREATE TRIGGER IF NOT EXISTS ops_todos_no_delete
BEFORE DELETE ON ops_todos
BEGIN SELECT RAISE(ABORT, 'ops history is permanent'); END;
CREATE TRIGGER IF NOT EXISTS ops_events_no_delete
BEFORE DELETE ON ops_events
BEGIN SELECT RAISE(ABORT, 'ops history is permanent'); END;
CREATE TRIGGER IF NOT EXISTS ops_changelog_no_delete
BEFORE DELETE ON ops_changelog
BEGIN SELECT RAISE(ABORT, 'ops history is permanent'); END;

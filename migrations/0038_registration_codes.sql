CREATE TABLE IF NOT EXISTS registration_codes (
  email TEXT PRIMARY KEY, reservation TEXT NOT NULL, reserved_at INTEGER NOT NULL,
  salt TEXT, digest TEXT, expires_at INTEGER, attempts INTEGER NOT NULL DEFAULT 0,
  consumed TEXT, requests TEXT NOT NULL
);

-- Additive only. Roll back by disabling ADMIN_USERS_MODE, retain evidence.
ALTER TABLE users ADD COLUMN last_seen_at INTEGER;
CREATE INDEX users_registered_page ON users(created_at DESC,id DESC);
CREATE INDEX users_activity_page ON users(last_seen_at DESC,id DESC);
CREATE INDEX users_credit_page ON users(credits DESC,id DESC);
CREATE INDEX users_mail_prefix ON users(email COLLATE NOCASE,id);
CREATE INDEX ledger_history ON credit_ledger(user_id,created DESC,id DESC);
CREATE INDEX audit_history ON admin_audit(user_id,created DESC,request_id DESC);
CREATE INDEX redemption_history ON redemption_codes(used_by,used_at DESC,id DESC);
CREATE INDEX wan_history ON wan_jobs(user_id,created DESC,id DESC);
CREATE INDEX eva_history ON eva_calls(user_id,created_at DESC,id DESC);
CREATE INDEX eva_daily ON eva_calls(created_at,business,state);

CREATE TABLE admin_user_receipts(
 request_id TEXT NOT NULL PRIMARY KEY REFERENCES admin_audit(request_id),
 principal TEXT NOT NULL DEFAULT 'admin:console' CHECK(principal='admin:console'),
 input_digest TEXT NOT NULL CHECK(length(input_digest)=64),
 was_disabled INTEGER NOT NULL CHECK(was_disabled IN (0,1)),
 now_disabled INTEGER NOT NULL CHECK(now_disabled IN (0,1)),
 before_t INTEGER, after_t INTEGER, frozen_t INTEGER,
 created INTEGER NOT NULL DEFAULT(unixepoch()),
 CHECK((before_t IS NULL AND after_t IS NULL AND frozen_t IS NULL) OR
 (typeof(before_t)='integer' AND typeof(after_t)='integer' AND typeof(frozen_t)='integer'
 AND min(before_t,after_t,frozen_t)>=0))
) WITHOUT ROWID;
CREATE TRIGGER receipt_no_change BEFORE UPDATE ON admin_user_receipts
 BEGIN SELECT RAISE(ABORT,'immutable'); END;
CREATE TRIGGER receipt_no_delete BEFORE DELETE ON admin_user_receipts
 BEGIN SELECT RAISE(ABORT,'immutable'); END;

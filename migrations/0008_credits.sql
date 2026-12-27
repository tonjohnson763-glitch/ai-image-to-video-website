-- users.credits is spendable. All mutations below share the caller's statement.
ALTER TABLE users ADD COLUMN frozen INTEGER NOT NULL DEFAULT 0 CHECK(frozen>=0);
CREATE TABLE credit_ledger(
 id INTEGER PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
 ref TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('grant','remove','opening','redeem','hold','settle','refund')),
 amount INTEGER NOT NULL CHECK(typeof(amount)='integer' AND amount>0),
 created INTEGER NOT NULL DEFAULT(unixepoch()), UNIQUE(ref,kind)
);
INSERT INTO credit_ledger(user_id,ref,kind,amount)
 SELECT id,id,'opening',credits FROM users WHERE credits>0;
CREATE TRIGGER immutable_update BEFORE UPDATE ON credit_ledger BEGIN
 SELECT RAISE(ABORT,'immutable');
END;
CREATE TRIGGER immutable_delete BEFORE DELETE ON credit_ledger BEGIN
 SELECT RAISE(ABORT,'immutable');
END;
CREATE TRIGGER adjust AFTER INSERT ON credit_ledger WHEN NEW.kind IN ('grant','remove') BEGIN
 UPDATE users SET credits=credits+CASE WHEN NEW.kind='grant' THEN NEW.amount ELSE -NEW.amount END
 WHERE id=NEW.user_id AND (NEW.kind='grant' OR credits>=NEW.amount);
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'balance') END;
END;
-- Same schema as the existing admin issuer.
CREATE TABLE IF NOT EXISTS redemption_codes(
 id TEXT PRIMARY KEY, code_hash TEXT NOT NULL UNIQUE, credits INTEGER NOT NULL,
 used_by TEXT, used_at TEXT, created_at TEXT NOT NULL);
CREATE TRIGGER redeem AFTER UPDATE OF used_by ON redemption_codes BEGIN
 SELECT CASE WHEN OLD.used_by IS NOT NULL OR OLD.used_at IS NOT NULL THEN RAISE(ABORT,'used') END;
 INSERT INTO credit_ledger(user_id,ref,kind,amount) VALUES(NEW.used_by,OLD.id,'redeem',OLD.credits);
 UPDATE users SET credits=credits+OLD.credits WHERE id=NEW.used_by AND email_verified_at IS NOT NULL;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'unverified') END;
END;
CREATE TABLE model_prices(model TEXT NOT NULL,resolution TEXT NOT NULL,duration INTEGER NOT NULL,
 credits INTEGER NOT NULL CHECK(credits>0),cost_fen INTEGER NOT NULL CHECK(cost_fen>0),
 PRIMARY KEY(model,resolution,duration));
-- Reserve conservatively until vendor rates are confirmed.
INSERT INTO model_prices VALUES ('happywan','480P',5,75,750),('happywan','720P',5,150,1500);
CREATE TABLE wan_jobs(
 id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),request_key TEXT NOT NULL,
 fingerprint TEXT NOT NULL,resolution TEXT NOT NULL CHECK(resolution IN ('480P','720P')),
 duration INTEGER NOT NULL CHECK(duration=5),credits INTEGER NOT NULL,cost_fen INTEGER NOT NULL,
 created INTEGER NOT NULL DEFAULT(unixepoch()),day TEXT NOT NULL DEFAULT(date('now','+8 hours')),
 state TEXT NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','sending','polling','completed','failed')),
 provider_id TEXT UNIQUE, next_poll INTEGER NOT NULL DEFAULT 0, UNIQUE(user_id,request_key)
);
CREATE INDEX wan_day ON wan_jobs(day);
CREATE INDEX wan_pending ON wan_jobs(state,created);
CREATE TRIGGER reserve AFTER INSERT ON wan_jobs BEGIN
 SELECT CASE WHEN (SELECT sum(cost_fen) FROM wan_jobs WHERE day=NEW.day)>3000
 THEN RAISE(ABORT,'budget') END;
 UPDATE users SET credits=credits-NEW.credits,frozen=frozen+NEW.credits
 WHERE id=NEW.user_id AND credits>=NEW.credits AND email_verified_at IS NOT NULL;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'balance') END;
 INSERT INTO credit_ledger(user_id,ref,kind,amount) VALUES(NEW.user_id,NEW.id,'hold',NEW.credits);
END;
CREATE TRIGGER lock_snapshot BEFORE UPDATE ON wan_jobs
 WHEN OLD.state IN ('completed','failed') OR OLD.credits<>NEW.credits OR OLD.cost_fen<>NEW.cost_fen
 OR OLD.user_id<>NEW.user_id OR OLD.resolution<>NEW.resolution OR OLD.day<>NEW.day
 BEGIN SELECT RAISE(ABORT,'locked'); END;
CREATE TRIGGER finish AFTER UPDATE OF state ON wan_jobs WHEN NEW.state IN ('completed','failed') BEGIN
 UPDATE users SET frozen=frozen-OLD.credits,
 credits=credits+CASE WHEN NEW.state='failed' THEN OLD.credits ELSE 0 END WHERE id=OLD.user_id;
 INSERT INTO credit_ledger(user_id,ref,kind,amount)
 VALUES(OLD.user_id,OLD.id,CASE WHEN NEW.state='failed' THEN 'refund' ELSE 'settle' END,OLD.credits);
END;
CREATE TABLE redemption_limits(
 user_id TEXT PRIMARY KEY REFERENCES users(id), minute INTEGER NOT NULL, attempts INTEGER NOT NULL
);

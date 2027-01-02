INSERT OR IGNORE INTO eva_test_limits VALUES
 ('eva-audio-byteplus-tts-2','audio',NULL,NULL,NULL,1000,0,10000,0,1),
 ('eva-audio-doubao-seed-tts-3.0','audio',NULL,NULL,NULL,1000,0,10000,0,1),
 ('eva-audio-indextts2-v1','audio',NULL,NULL,NULL,1000,0,10000,0,1),
 ('eva-audio-mimo-v2.5-audio','audio',NULL,NULL,NULL,1000,0,10000,0,1),
 ('eva-audio-sensevoice-small-int8','audio',NULL,NULL,NULL,1000,0,10000,0,1),
 ('eva-audio-minimax-music-v3.0-y','audio',NULL,NULL,NULL,1000,0,10000,0,1),
 ('eva-audio-suno_music-y','audio',NULL,NULL,NULL,1000,0,10000,0,1),
 ('eva-audio-suno-v6-music','audio',NULL,NULL,NULL,1000,0,10000,0,1),
 ('eva-audio-suno-v6-furina','audio',NULL,NULL,NULL,1000,0,10000,0,1),
 ('eva-audio-suno-v6-hutao','audio',NULL,NULL,NULL,1000,0,10000,0,1),
 ('eva-audio-suno-v6-ineffa','audio',NULL,NULL,NULL,1000,0,10000,0,1),
 ('eva-audio-suno-v6-nahida','audio',NULL,NULL,NULL,1000,0,10000,0,1),
 ('eva-audio-suno-v6-voice','audio',NULL,NULL,NULL,1000,0,10000,0,1),
 ('eva-audio-suno-v6-stems','audio',NULL,NULL,NULL,1000,0,10000,0,1),
 ('eva-audio-suno-v6-concat','audio',NULL,NULL,NULL,1000,0,10000,0,1),
 ('eva-audio-suno-v6-assets','audio',NULL,NULL,NULL,1000,0,10000,0,1),
 ('eva-audio-suno-v6','audio',NULL,NULL,NULL,1000,0,10000,0,1),
 ('eva-audio-suno-v6-mini','audio',NULL,NULL,NULL,1000,0,10000,0,1),
 ('eva-audio-suno-v6-wild','audio',NULL,NULL,NULL,1000,0,10000,0,1),
 ('eva-audio-suno-v6.1','audio',NULL,NULL,NULL,1000,0,10000,0,1),
 ('eva-audio-suno-v6.1-wild','audio',NULL,NULL,NULL,1000,0,10000,0,1),
 ('eva-audio-suno-add-instrumental','audio',NULL,NULL,NULL,1000,0,10000,0,1),
 ('eva-audio-suno-add-vocals','audio',NULL,NULL,NULL,1000,0,10000,0,1),
 ('eva-audio-suno-cover','audio',NULL,NULL,NULL,1000,0,10000,0,1),
 ('eva-audio-suno-adjust-speed','audio',NULL,NULL,NULL,1000,0,10000,0,1),
 ('eva-audio-suno-audio-crop','audio',NULL,NULL,NULL,1000,0,10000,0,1),
 ('eva-audio-suno-audio-fade','audio',NULL,NULL,NULL,1000,0,10000,0,1);

-- Preserve 0028 quotas and atomic settlement. Only free assets skip zero ledger entries.
DROP TRIGGER eva_calls_reserve;
CREATE TRIGGER eva_calls_reserve AFTER INSERT ON eva_calls BEGIN
 UPDATE eva_test_limits SET consumed_requests=consumed_requests+1,
  consumed_fen=consumed_fen+NEW.reserved_cost_fen
  WHERE model_id=NEW.model_id AND business=NEW.business AND enabled=1
   AND (resolution IS NULL OR resolution=NEW.resolution)
   AND (aspect IS NULL OR aspect=NEW.aspect)
   AND (duration IS NULL OR duration=NEW.duration)
   AND consumed_requests<max_requests
   AND consumed_fen+NEW.reserved_cost_fen<=budget_fen;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'unverified') END;
 UPDATE eva_business_budget SET consumed_fen=consumed_fen+NEW.reserved_cost_fen,
  consumed_requests=consumed_requests+1
  WHERE business=NEW.business
   AND consumed_fen+NEW.reserved_cost_fen<=budget_fen
   AND consumed_requests<max_requests;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'budget') END;
 UPDATE eva_budget SET consumed_fen=consumed_fen+NEW.reserved_cost_fen,
  consumed_requests=consumed_requests+1
  WHERE id=1 AND consumed_fen+NEW.reserved_cost_fen<=budget_fen
   AND consumed_requests<max_requests;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'budget') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.user_id
   AND disabled=0 AND email_verified_at IS NOT NULL) THEN RAISE(ABORT,'inactive') END;
 SELECT CASE WHEN (NEW.credits<=0 AND NOT (NEW.credits=0 AND NEW.business='audio'
     AND NEW.model_id='eva-audio-suno-v6-assets' AND NEW.reserved_cost_fen=0))
   OR NEW.state<>'held' OR NEW.held_credits IS NULL OR NEW.held_credits<>NEW.credits
   THEN RAISE(ABORT,'invalid hold') END;
 UPDATE users SET credits=round(credits-NEW.credits,1), frozen=round(frozen+NEW.credits,1)
   WHERE id=NEW.user_id AND round(credits,1)>=NEW.credits;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'balance') END;
 INSERT INTO credit_ledger(user_id,ref,kind,amount,reason)
   SELECT NEW.user_id,NEW.id,'hold',NEW.credits,NEW.model_id WHERE NEW.credits>0;
END;

DROP TRIGGER eva_finish;
CREATE TRIGGER eva_finish AFTER UPDATE OF state ON eva_calls
 WHEN NEW.state IN ('failed_refunded','succeeded') AND OLD.state<>NEW.state
 AND OLD.held_credits IS NOT NULL BEGIN
 SELECT CASE WHEN NEW.billed_credits IS NULL OR NEW.billed_credits<0
   OR NEW.billed_credits>OLD.held_credits
   OR (NEW.state='failed_refunded' AND NEW.billed_credits<>0)
   OR (NEW.state='succeeded' AND ((NEW.billed_credits=0 AND NOT (OLD.business='audio'
     AND OLD.model_id='eva-audio-suno-v6-assets' AND OLD.held_credits=0)) OR NEW.result_json IS NULL))
   THEN RAISE(ABORT,'invalid settlement') END;
 UPDATE users SET frozen=round(frozen-OLD.held_credits,1),
   credits=round(credits+OLD.held_credits-NEW.billed_credits,1)
   WHERE id=OLD.user_id AND round(frozen,1)>=OLD.held_credits;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'missing hold') END;
 INSERT INTO credit_ledger(user_id,ref,kind,amount,reason)
   SELECT OLD.user_id,OLD.id,'settle',NEW.billed_credits,OLD.model_id WHERE NEW.billed_credits>0;
 INSERT INTO credit_ledger(user_id,ref,kind,amount,reason)
   SELECT OLD.user_id,OLD.id,'refund',round(OLD.held_credits-NEW.billed_credits,1),OLD.model_id
   WHERE OLD.held_credits>NEW.billed_credits;
END;

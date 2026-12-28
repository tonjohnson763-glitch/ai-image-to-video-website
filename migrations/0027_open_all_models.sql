-- 0027 open-all (Jordan 2026-12-28, risk confirmed): every catalog
-- model (video per-second+per-request, image, language) enabled in
-- eva_test_limits with wildcard spec (NULL resolution/aspect/duration).
-- Per-model caps mirror the retained global budget (2000 fen/100 req);
-- eva_budget + eva_business_budget + internal account unchanged.
INSERT OR IGNORE INTO eva_test_limits VALUES
 ('eva-seedance-2-6-second-line-l','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-seedance-2-6-second-line-j','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-seedance-2-6-second-line-v','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-seedance-2-6-flash-second-line-js','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-seedance-2-6-flash-second-line-l','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-seedance-2-6-flash-second-line-j','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-seedance-2-6-flash-second-line-v','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-seedance-2-5-second-line-v','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-seedance-2-5-second-line-l','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-seedance-2-5-second-line-j','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-seedance-2-5-second-line-js','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-seedance-2-5-second-line-l-draft','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-seedance-2-5-flash-second-line-v','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-seedance-2-5-flash-second-line-j','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-seedance-2-5-flash-second-line-l','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-seedance-2-5-flash-second-line-js','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-seedance-2-0-second-line-j','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-seedance-2-0-second-line-l','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-seedance-2-0-second-line-v','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-seedance-2-0-fast-second-line-l','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-seedance-2-0-fast-second-line-j','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-seedance-2-0-fast-second-line-v','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-seedance-2-0-mini-second-line-l','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-seedance-2-0-mini-second-line-v','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-seedance-2-0-mini-second-special','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-muse-video-2','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-muse-video-v2-720p','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-muse-video-v2-1080p','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-muse-video-2-0-l','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-muse-video-2-0-edit-l','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-muse-video-2-0-extend-l','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-h3-full','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-h3-video-prism','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-h3-video-frames','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-h3-video-flex','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-h3-video','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-happywan-prime','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-happywan','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-happywan-second-line-j','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-happywan-nv','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-wan3-0-video-prime','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-wan3-0-video','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-grok-imagine-video','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-grok-imagine-video-1-5','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-grok-imagine-video-1-5-xai','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-grok-imagine-video-1-5-lite','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-kling-4-5-second-line-l','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-kling-4-5-preview-a','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-kling-4-5-preview','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-pixverse-v7','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-magi-2','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-video-recast','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-video-recast-lite','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-seedance-2-0-request-line-d','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-h3-30s-portrait','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-happywan-request','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-seedance-2-5-request-line-a','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-seedance-2-6-flash-request-line-l','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-h3-20s-landscape','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-muse-video-60s','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-h3-30s-landscape','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-h3-text-2k','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-h3-20s-portrait','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-h3-dialogue','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-h3-keyframes','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-veo3.1-lite-hd','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-seedance-2-6-flash-ac','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-viduq4-preview','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-seedance-2-5-special-ac','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-seedance-2-6-flash-limited-ac','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-happywan-720p','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-muse-video-20s','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-h3-reference','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-happywan-special-ac','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-veo3.1-lite','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-muse-video-10s','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-muse-video-40s','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-h3-atmosphere','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-happywan-nv-request-line-l','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-h3-enhance','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-seedance-2-6-request-line-p','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-seedance-2-6-flash-request-line-d','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-h3-action','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-wan3-720p-ac','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-gemini-omni-1.2-flash','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-h3-lip-sync','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-seedance-2-5-request-line-p','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-seedance-2-6-special-ac','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-seedance-2-5-flash-request-line-d','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-h3-enhance-fast','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-muse-video-30s','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-happywan-request-line-p','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-muse-video-50s','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-seedance-2-0-fast-request-line-d','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-req-o-magi-2','video',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-img-seedream-5.0-pro','image',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-img-gemini-3.1-flash-image','image',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-img-seedream-5.5','image',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-img-gemini-2.5-flash-image','image',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-img-grok-imagine-image','image',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-img-gpt-image-2.5-sunburst','image',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-img-seedream-5.5-overseas','image',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-img-seedream-5.0-pro-overseas','image',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-img-gemini-nano-banana-2.1','image',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-img-gemini-3.1-flash-lite-image','image',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-img-midjourney-v8.2-jm','image',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-img-doubao-seedream-5-0-pro-260628','image',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-img-gpt-image-2.5','image',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-img-gpt-image-2.6','image',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-img-gemini-nano-banana-3','image',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-img-midjourney-turbo','image',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-img-gpt-image-2.6-sunburst','image',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-img-gemini-3-pro-image','image',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-img-midjourney-fast','image',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-img-gpt-image-2','image',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-img-grok-imagine-image-2.0','image',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-img-gpt-image-2-fast','image',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-img-midjourney-v9','image',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-img-gpt-image-2.5-flare','image',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-img-gpt-image-2.6-flare','image',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-img-midjourney','image',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-img-midjourney-C','image',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-gemini-3.1-pro-preview-per-call','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-grok-4.6','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-deepseek-v4.1-flash-stable','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-kimi-k3-1-pro-261024','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-gemini-3.6-flash-per-call','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-gpt-6.2-astra','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-gpt-6.1-sol','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-grok-4.5','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-gemma-4-26b-a4b-it-per-call','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-gemini-4-neon','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-gpt-6-astra','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-gemini-3.8-flash-per-call','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-gemini-flash-lite-latest-per-call','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-doubao-seed-2-1-pro-260915','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-gpt-6-sol','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-gemini-3.5-flash-lite-per-call','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-grok-4.7','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-codex-auto-review-ultrafast','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-gpt-6.2-sol-ultrafast','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-gemini-3-flash-preview-per-call','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-gpt-6.1-terra','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-gemini-robotics-er-2-preview-per-call','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-gpt-6-astra-ultrafast','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-gpt-6.2-sol','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-gpt-5.6-sol','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-codex-auto-review','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-gemma-4-31b-it-per-call','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-gemini-4-hydrogen','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-gpt-5.6-terra','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-gemini-4-hydrogen-per-call','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-gemini-flash-latest-per-call','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-gemini-3.1-flash-lite-per-call','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-deepseek-v4.1-flash-1017','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-gemini-4-neon-per-call','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-glm-5.3','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-gpt-6.3-astra','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-gpt-6.1-sol-ultrafast','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-gpt-6.2-astra-ultrafast','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-doubao-seed-2-1-lite-260915','llm',NULL,NULL,NULL,100,0,2000,0,1);
UPDATE eva_test_limits SET enabled=1,resolution=NULL,aspect=NULL,duration=NULL,
 max_requests=max(max_requests,100),budget_fen=max(budget_fen,2000);
-- Video reserve trigger: wildcard spec rows match any spec.
DROP TRIGGER reserve;
CREATE TRIGGER reserve AFTER INSERT ON wan_jobs BEGIN
 SELECT CASE WHEN NEW.state<>'queued' OR NEW.cost_mode<>'first_frame' OR NEW.day<>date('now','+8 hours')
 OR (NEW.provider<>'eva' AND NOT EXISTS(SELECT 1 FROM wan_quotes WHERE model=NEW.model_id AND resolution=NEW.resolution AND credits=NEW.credits
 AND input_rate_fen=NEW.input_rate_fen AND output_rate_fen=NEW.output_rate_fen AND price_version=NEW.price_version
 AND overhead_bps=NEW.overhead_bps AND estimated_input_seconds=NEW.estimated_input_seconds
 AND estimated_model_cost_fen=NEW.estimated_model_cost_fen AND estimated_cost_fen=NEW.estimated_cost_fen
 AND estimated_cost_fen=NEW.reserved_cost_fen AND billing_type=NEW.billing_type AND billing_currency=NEW.billing_currency AND unit_cost_minor=NEW.unit_cost_minor AND fx_rate_bps=NEW.fx_rate_bps AND upstream_model_id=NEW.upstream_model_id))
 OR (NEW.provider='eva' AND (NEW.credits<=0 OR NEW.reserved_cost_fen<=0 OR NEW.upstream_model_id=''))
 THEN RAISE(ABORT,'quote') END;
 SELECT CASE WHEN NEW.provider='happywan' AND (SELECT paused FROM wan_health WHERE id=1)=1
 THEN RAISE(ABORT,'paused') END;
 SELECT CASE WHEN NEW.provider='xpivot' AND (SELECT paused FROM xpivot_health WHERE id=1)=1
 THEN RAISE(ABORT,'paused') END;
 UPDATE eva_test_limits SET consumed_requests=consumed_requests+1,
  consumed_fen=consumed_fen+NEW.reserved_cost_fen
  WHERE model_id=NEW.model_id AND business='video' AND enabled=1
   AND (resolution IS NULL OR resolution=NEW.resolution)
   AND (aspect IS NULL OR aspect=NEW.aspect)
   AND (duration IS NULL OR duration=NEW.duration)
   AND consumed_requests<max_requests
   AND consumed_fen+NEW.reserved_cost_fen<=budget_fen
   AND NEW.provider='eva';
 SELECT CASE WHEN NEW.provider='eva' AND changes()<>1
  THEN RAISE(ABORT,'unverified') END;
 UPDATE eva_business_budget SET consumed_fen=consumed_fen+NEW.reserved_cost_fen,
  consumed_requests=consumed_requests+1
  WHERE business='video' AND NEW.provider='eva'
   AND consumed_fen+NEW.reserved_cost_fen<=budget_fen
   AND consumed_requests<max_requests;
 SELECT CASE WHEN NEW.provider='eva' AND changes()<>1
  THEN RAISE(ABORT,'budget') END;
 SELECT CASE WHEN (SELECT count(*) FROM wan_jobs WHERE state NOT IN ('failed','completed'))>2
 OR (SELECT count(*) FROM wan_jobs WHERE user_id=NEW.user_id AND state NOT IN ('failed','completed'))>1
 OR (NEW.provider='xpivot' AND
     (SELECT count(*) FROM wan_jobs WHERE provider='xpivot' AND state NOT IN ('failed','completed'))>1)
 THEN RAISE(ABORT,'concurrency') END;
 SELECT CASE WHEN NEW.reserved_cost_fen>CASE
        WHEN NEW.model_id='xpivot-seedance25-720' THEN 600
        WHEN NEW.model_id='xpivot-seedance25-1080' THEN 840
        WHEN NEW.model_id='xpivot-seedance25-2k' THEN 960
        WHEN NEW.model_id='xpivot-seedance25-4k' THEN 1200
        WHEN NEW.model_id='xpivot-seedance25-480' THEN 2250
        WHEN NEW.provider='eva' THEN 3000
        WHEN NEW.provider='xpivot' THEN 400 ELSE 800 END
 OR (SELECT coalesce(sum(max(reserved_cost_fen,coalesce(actual_cost_fen,reserved_cost_fen))),0)
     FROM wan_jobs WHERE day=NEW.day)>3000
 OR (NEW.model_id LIKE 'xpivot-seedance25-%' AND
     (SELECT coalesce(sum(max(reserved_cost_fen,coalesce(actual_cost_fen,reserved_cost_fen))),0)
      FROM wan_jobs WHERE day=NEW.day
      AND model_id LIKE 'xpivot-seedance25-%')>3000)
 OR (NEW.provider='xpivot'
     AND NEW.model_id NOT LIKE 'xpivot-seedance25-%' AND
     (SELECT coalesce(sum(max(reserved_cost_fen,coalesce(actual_cost_fen,reserved_cost_fen))),0)
      FROM wan_jobs WHERE day=NEW.day AND provider='xpivot'
      AND model_id NOT LIKE 'xpivot-seedance25-%')>500)
 THEN RAISE(ABORT,'budget') END;
 UPDATE xpivot25_round SET consumed=consumed+1
  WHERE id=1 AND consumed<max_requests
  AND NEW.model_id LIKE 'xpivot-seedance25-%';
 SELECT CASE WHEN NEW.model_id LIKE 'xpivot-seedance25-%'
  AND changes()<>1 THEN RAISE(ABORT,'budget') END;
 UPDATE eva_budget SET consumed_fen=consumed_fen+NEW.reserved_cost_fen,
  consumed_requests=consumed_requests+1
  WHERE id=1 AND NEW.provider='eva'
   AND consumed_fen+NEW.reserved_cost_fen<=budget_fen
   AND consumed_requests<max_requests;
 SELECT CASE WHEN NEW.provider='eva' AND changes()<>1
  THEN RAISE(ABORT,'budget') END;
 UPDATE users SET credits=credits-NEW.credits,frozen=frozen+NEW.credits
 WHERE id=NEW.user_id AND disabled=0 AND credits>=NEW.credits AND email_verified_at IS NOT NULL;
 SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'balance') END;
 INSERT INTO credit_ledger(user_id,ref,kind,amount) VALUES(NEW.user_id,NEW.id,'hold',NEW.credits);
END;

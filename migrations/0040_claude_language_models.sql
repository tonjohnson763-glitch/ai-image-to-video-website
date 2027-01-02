-- 0040 Claude language models (Jordan 2027-01-02, all group keys
-- already available): 15 claude-* rows enabled in eva_test_limits
-- with wildcard spec, caps mirror 0027 (100 req / 2000 fen).
INSERT OR IGNORE INTO eva_test_limits VALUES
 ('eva-llm-claude-fable-5','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-claude-fable-5-1','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-claude-fable-5-2','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-claude-haiku-4-5','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-claude-haiku-5-5','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-claude-opus-4-6','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-claude-opus-4-7','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-claude-opus-4-8','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-claude-opus-5','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-claude-opus-5-5','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-claude-opus-5-6','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-claude-sonnet-4-6','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-claude-sonnet-5','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-claude-sonnet-5-5','llm',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-llm-claude-sonnet-5-6','llm',NULL,NULL,NULL,100,0,2000,0,1);

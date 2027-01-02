-- 0041 image catalog +7 (2027-01-02, Jordan: all group keys already
-- available, connect all). gpt-image-2-token,
-- gpt-image-2.6-sunburst-token (token-billed, hold-capped),
-- mango-4, mango-v3-pro, midjourney-v7, muse-image,
-- soul-2-standard. Same wildcard spec and caps as 0027 image rows.
INSERT OR IGNORE INTO eva_test_limits VALUES
 ('eva-img-gpt-image-2-token','image',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-img-gpt-image-2.6-sunburst-token','image',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-img-mango-4','image',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-img-mango-v3-pro','image',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-img-midjourney-v7','image',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-img-muse-image','image',NULL,NULL,NULL,100,0,2000,0,1),
 ('eva-img-soul-2-standard','image',NULL,NULL,NULL,100,0,2000,0,1);

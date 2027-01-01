# 音频批次审查

2027-01-02 06:24 HKT EVA 定价目录快照。原站 162 = 144 + 18（含已接 seed-audio-1.5），上游 216 = 144 + 72。差集 15 + 7 + 23 + 27。本批 27 条，接入目录 0 条，待确认 27 条。未真测，未开通新模型付费提交。

原式保留 EVA billing 计量名与系数，**系数币种及实际结算币种待复核**。仅以描述明确标注的 ¥ 人民币目录价计算，未标价的进货与积分均待复核，不套用历史汇率。每档进货元 × 1.8 × 10 = 理论积分，分档数字按单位栏顺序对应。按张、按条最终扣费沿用站内向上取至 0.1 积分。

全部仅 default，缺专用授权。现有 EVA_AUDIO_API_KEY 仅有 Seed Audio 接入证据。工具操作需独立交互与结果处理。

|上游 ID|分组|EVA billing 原式|单位及档位|进货元|理论积分|结论或缺项|
|---|---|---|---|---|---|---|
|byteplus-tts-2|default|`tier("characters", p * 16.43835616438356)`|字符|待复核|待复核|缺 audio-speech 协议适配|
|doubao-seed-tts-3.0|default|`tier("characters", p * 27.3972602739726027)`|字符|待复核|待复核|缺 audio-speech 协议适配|
|indextts2-v1|default|`tier("base", max(0.00684931506849315, u("seconds") * 0.0006849315068493151))`|秒（有最低消费）|待复核|待复核|缺 audio_tts 协议适配|
|mimo-v2.5-audio|default|`tier("base", u("seconds") * 0.000273972602739726)`|秒|待复核|待复核|缺 audio_mimo 协议适配|
|minimax-music-v3.0-y|default|`tier("base", u("total_tokens") * 1.3698630136986301 / 1000000)`|百万 token|10.00|180|缺 audio_music_aimxapi 协议适配|
|sensevoice-small-int8|default|`tier("base", u("seconds") * 0.000273972602739726)`|秒|待复核|待复核|缺素材、源任务或音色工具交互|
|suno-add-instrumental|default|`tier("base", u("requests") * 0.136986301369863)`|次|待复核|待复核|缺素材、源任务或音色工具交互|
|suno-add-vocals|default|`tier("base", u("requests") * 0.136986301369863)`|次|待复核|待复核|缺素材、源任务或音色工具交互|
|suno-adjust-speed|default|`tier("base", u("requests") * 0.009589041095890411)`|次|待复核|待复核|缺素材、源任务或音色工具交互|
|suno-audio-crop|default|`tier("base", u("requests") * 0.009589041095890411)`|次|待复核|待复核|缺素材、源任务或音色工具交互|
|suno-audio-fade|default|`tier("base", u("requests") * 0.009589041095890411)`|次|待复核|待复核|缺素材、源任务或音色工具交互|
|suno-cover|default|`tier("base", u("requests") * 0.136986301369863)`|次|待复核|待复核|缺素材、源任务或音色工具交互|
|suno-v6|default|`tier("base", u("requests") * 0.136986301369863)`|次|待复核|待复核|缺 audio_suno_new 协议适配|
|suno-v6-assets|default|`tier("base", u("batches") * 0)`|批|0|0|缺素材、源任务或音色工具交互|
|suno-v6-concat|default|`tier("base", u("batches") * 0.0547945205479452)`|首（批次映射待核）|0.40|7.2|缺素材、源任务或音色工具交互|
|suno-v6-furina|default|`tier("base", u("batches") * 0.3835616438356164)`|批|2.80|50.4|缺 audio_suno 协议适配|
|suno-v6-hutao|default|`tier("base", u("batches") * 0.3835616438356164)`|批|2.80|50.4|缺 audio_suno 协议适配|
|suno-v6-ineffa|default|`tier("base", u("batches") * 0.3835616438356164)`|批|2.80|50.4|缺 audio_suno 协议适配|
|suno-v6-mini|default|`tier("base", u("requests") * 0.136986301369863)`|次|待复核|待复核|缺 audio_suno_new 协议适配|
|suno-v6-music|default|`tier("base", u("batches") * 0.2054794520547945)`|批|待复核|待复核|缺 audio_suno 协议适配|
|suno-v6-nahida|default|`tier("base", u("batches") * 0.3835616438356164)`|批|2.80|50.4|缺 audio_suno 协议适配|
|suno-v6-stems|default|`tier("base", u("batches") * 0.3835616438356164)`|批|2.80|50.4|缺素材、源任务或音色工具交互|
|suno-v6-voice|default|`tier("base", u("batches") * 0.3835616438356164)`|批|2.80|50.4|缺素材、源任务或音色工具交互|
|suno-v6-wild|default|`tier("base", u("requests") * 0.136986301369863)`|次|待复核|待复核|缺 audio_suno_new 协议适配|
|suno-v6.1|default|`tier("base", u("requests") * 0.136986301369863)`|次|待复核|待复核|缺 audio_suno_new 协议适配|
|suno-v6.1-wild|default|`tier("base", u("requests") * 0.136986301369863)`|次|待复核|待复核|缺 audio_suno_new 协议适配|
|suno_music-y|default|`tier("base", u("tasks") * 0.3835616438356164)`|次|2.80|50.4|缺 audio_music_aimxapi 协议适配|

// EVA API (api.eveapis.com) video-per-second group catalog, verified
// 2026-12-27 from EVA public pricing. Rates are purchase cost ¥/second
// (reference-video surcharges vary by line; re-verify before opening).
// Sale = 1.8x cost, 1 yuan = 10 credits => credits/sec = rate*18.
export interface EvaModel { id:string; upstream:string; name:string; family:string; minDuration:number; maxDurationSec:number; rates:Record<string,number>; }
export const EVA_CATALOG: EvaModel[] = [
 {
  "id": "eva-seedance-2-6-second-line-l",
  "upstream": "seedance-2-6-second-line-l",
  "name": "Seedance 2.6 线路L",
  "family": "Seedance",
  "minDuration": 4,
  "maxDurationSec": 30,
  "rates": {
   "720P": 0.54,
   "1080P": 1.97,
   "4K": 3.07
  }
 },
 {
  "id": "eva-seedance-2-6-second-line-j",
  "upstream": "seedance-2-6-second-line-j",
  "name": "Seedance 2.6 线路J",
  "family": "Seedance",
  "minDuration": 4,
  "maxDurationSec": 30,
  "rates": {
   "720P": 0.52,
   "1080P": 1.3,
   "4K": 1.95
  }
 },
 {
  "id": "eva-seedance-2-6-second-line-v",
  "upstream": "seedance-2-6-second-line-v",
  "name": "Seedance 2.6 官转V",
  "family": "Seedance",
  "minDuration": 4,
  "maxDurationSec": 30,
  "rates": {
   "720P": 0.42,
   "1080P": 1.6,
   "4K": 2.52
  }
 },
 {
  "id": "eva-seedance-2-6-flash-second-line-js",
  "upstream": "seedance-2-6-flash-second-line-js",
  "name": "Seedance 2.6 Flash JS",
  "family": "Seedance",
  "minDuration": 4,
  "maxDurationSec": 30,
  "rates": {
   "720P": 0.23,
   "1080P": 0.57
  }
 },
 {
  "id": "eva-seedance-2-6-flash-second-line-l",
  "upstream": "seedance-2-6-flash-second-line-l",
  "name": "Seedance 2.6 Flash L",
  "family": "Seedance",
  "minDuration": 4,
  "maxDurationSec": 30,
  "rates": {
   "720P": 0.19,
   "1080P": 0.56
  }
 },
 {
  "id": "eva-seedance-2-6-flash-second-line-j",
  "upstream": "seedance-2-6-flash-second-line-j",
  "name": "Seedance 2.6 Flash J",
  "family": "Seedance",
  "minDuration": 4,
  "maxDurationSec": 30,
  "rates": {
   "480P": 0.065,
   "720P": 0.13,
   "1080P": 0.4
  }
 },
 {
  "id": "eva-seedance-2-6-flash-second-line-v",
  "upstream": "seedance-2-6-flash-second-line-v",
  "name": "Seedance 2.6 Flash 官转V",
  "family": "Seedance",
  "minDuration": 4,
  "maxDurationSec": 30,
  "rates": {
   "480P": 0.075,
   "720P": 0.15,
   "1080P": 0.47
  }
 },
 {
  "id": "eva-seedance-2-5-second-line-v",
  "upstream": "seedance-2-5-second-line-v",
  "name": "Seedance 2.5 官转V",
  "family": "Seedance",
  "minDuration": 4,
  "maxDurationSec": 30,
  "rates": {
   "480P": 0.25,
   "720P": 0.429,
   "1080P": 1.56,
   "4K": 3.731
  }
 },
 {
  "id": "eva-seedance-2-5-second-line-l",
  "upstream": "seedance-2-5-second-line-l",
  "name": "Seedance 2.5 线路L",
  "family": "Seedance",
  "minDuration": 4,
  "maxDurationSec": 30,
  "rates": {
   "480P": 0.26,
   "720P": 0.46,
   "1080P": 0.91,
   "4K": 2.21
  }
 },
 {
  "id": "eva-seedance-2-5-second-line-j",
  "upstream": "seedance-2-5-second-line-j",
  "name": "Seedance 2.5 线路J",
  "family": "Seedance",
  "minDuration": 4,
  "maxDurationSec": 30,
  "rates": {
   "480P": 0.21,
   "720P": 0.41,
   "1080P": 1.04,
   "4K": 1.56
  }
 },
 {
  "id": "eva-seedance-2-5-second-line-js",
  "upstream": "seedance-2-5-second-line-js",
  "name": "Seedance 2.5 线路JS",
  "family": "Seedance",
  "minDuration": 4,
  "maxDurationSec": 30,
  "rates": {
   "480P": 0.28,
   "720P": 0.448,
   "1080P": 1.526,
   "4K": 2.338
  }
 },
 {
  "id": "eva-seedance-2-5-second-line-l-draft",
  "upstream": "seedance-2-5-second-line-l-draft",
  "name": "Seedance 2.5 Draft L",
  "family": "Seedance",
  "minDuration": 4,
  "maxDurationSec": 30,
  "rates": {
   "480P": 0.27,
   "1080P": 2.295
  }
 },
 {
  "id": "eva-seedance-2-5-flash-second-line-v",
  "upstream": "seedance-2-5-flash-second-line-v",
  "name": "Seedance 2.5 Flash 官转V",
  "family": "Seedance",
  "minDuration": 4,
  "maxDurationSec": 30,
  "rates": {
   "480P": 0.28,
   "720P": 0.37
  }
 },
 {
  "id": "eva-seedance-2-5-flash-second-line-j",
  "upstream": "seedance-2-5-flash-second-line-j",
  "name": "Seedance 2.5 Flash J",
  "family": "Seedance",
  "minDuration": 4,
  "maxDurationSec": 30,
  "rates": {
   "480P": 0.18,
   "720P": 0.26
  }
 },
 {
  "id": "eva-seedance-2-5-flash-second-line-l",
  "upstream": "seedance-2-5-flash-second-line-l",
  "name": "Seedance 2.5 Flash L",
  "family": "Seedance",
  "minDuration": 4,
  "maxDurationSec": 30,
  "rates": {
   "480P": 0.145
  }
 },
 {
  "id": "eva-seedance-2-5-flash-second-line-js",
  "upstream": "seedance-2-5-flash-second-line-js",
  "name": "Seedance 2.5 Flash JS",
  "family": "Seedance",
  "minDuration": 4,
  "maxDurationSec": 30,
  "rates": {
   "480P": 0.19,
   "720P": 0.39
  }
 },
 {
  "id": "eva-seedance-2-0-second-line-j",
  "upstream": "seedance-2-0-second-line-j",
  "name": "Seedance 2.0 线路J",
  "family": "Seedance",
  "minDuration": 4,
  "maxDurationSec": 15,
  "rates": {
   "480P": 0.16,
   "720P": 0.32,
   "1080P": 0.52,
   "4K": 1.36
  }
 },
 {
  "id": "eva-seedance-2-0-second-line-l",
  "upstream": "seedance-2-0-second-line-l",
  "name": "Seedance 2.0 线路L",
  "family": "Seedance",
  "minDuration": 4,
  "maxDurationSec": 15,
  "rates": {
   "480P": 0.143,
   "720P": 0.26,
   "1080P": 0.81,
   "4K": 1.89
  }
 },
 {
  "id": "eva-seedance-2-0-second-line-v",
  "upstream": "seedance-2-0-second-line-v",
  "name": "Seedance 2.0 官转V",
  "family": "Seedance",
  "minDuration": 4,
  "maxDurationSec": 15,
  "rates": {
   "480P": 0.23,
   "720P": 0.32,
   "1080P": 0.79,
   "4K": 1.93
  }
 },
 {
  "id": "eva-seedance-2-0-fast-second-line-l",
  "upstream": "seedance-2-0-fast-second-line-l",
  "name": "Seedance 2.0 Fast L",
  "family": "Seedance",
  "minDuration": 5,
  "maxDurationSec": 15,
  "rates": {
   "480P": 0.11,
   "720P": 0.15
  }
 },
 {
  "id": "eva-seedance-2-0-fast-second-line-j",
  "upstream": "seedance-2-0-fast-second-line-j",
  "name": "Seedance 2.0 Fast J",
  "family": "Seedance",
  "minDuration": 4,
  "maxDurationSec": 15,
  "rates": {
   "480P": 0.07,
   "720P": 0.14
  }
 },
 {
  "id": "eva-seedance-2-0-fast-second-line-v",
  "upstream": "seedance-2-0-fast-second-line-v",
  "name": "Seedance 2.0 Fast 官转V",
  "family": "Seedance",
  "minDuration": 4,
  "maxDurationSec": 15,
  "rates": {
   "480P": 0.16,
   "720P": 0.21
  }
 },
 {
  "id": "eva-seedance-2-0-mini-second-line-l",
  "upstream": "seedance-2-0-mini-second-line-l",
  "name": "Seedance 2.0 Mini L",
  "family": "Seedance",
  "minDuration": 5,
  "maxDurationSec": 15,
  "rates": {
   "480P": 0.07,
   "720P": 0.12
  }
 },
 {
  "id": "eva-seedance-2-0-mini-second-line-v",
  "upstream": "seedance-2-0-mini-second-line-v",
  "name": "Seedance 2.0 Mini 官转V",
  "family": "Seedance",
  "minDuration": 4,
  "maxDurationSec": 15,
  "rates": {
   "480P": 0.11,
   "720P": 0.16
  }
 },
 {
  "id": "eva-seedance-2-0-mini-second-special",
  "upstream": "seedance-2-0-mini-second-special",
  "name": "Seedance 2.0 Mini 特价",
  "family": "Seedance",
  "minDuration": 4,
  "maxDurationSec": 15,
  "rates": {
   "480P": 0.06,
   "720P": 0.1
  }
 },
 {
  "id": "eva-muse-video-2",
  "upstream": "muse-video-2",
  "name": "Muse 2",
  "family": "Muse",
  "minDuration": 5,
  "maxDurationSec": 30,
  "rates": {
   "480P": 0.08,
   "720P": 0.08,
   "1080P": 0.08
  }
 },
 {
  "id": "eva-muse-video-v2-720p",
  "upstream": "muse-video-v2-720p",
  "name": "Muse 2 720P长时",
  "family": "Muse",
  "minDuration": 5,
  "maxDurationSec": 60,
  "rates": {
   "720P": 0.06
  }
 },
 {
  "id": "eva-muse-video-v2-1080p",
  "upstream": "muse-video-v2-1080p",
  "name": "Muse 2 1080P长时",
  "family": "Muse",
  "minDuration": 5,
  "maxDurationSec": 60,
  "rates": {
   "1080P": 0.06
  }
 },
 {
  "id": "eva-muse-video-2-0-l",
  "upstream": "muse-video-2.0-L",
  "name": "Muse 2.0 稳定版",
  "family": "Muse",
  "minDuration": 4,
  "maxDurationSec": 30,
  "rates": {
   "720P": 0.06
  }
 },
 {
  "id": "eva-muse-video-2-0-edit-l",
  "upstream": "muse-video-2.0-edit-L",
  "name": "Muse 2.0 编辑版",
  "family": "Muse",
  "minDuration": 4,
  "maxDurationSec": 30,
  "rates": {
   "720P": 0.06
  }
 },
 {
  "id": "eva-muse-video-2-0-extend-l",
  "upstream": "muse-video-2.0-extend-L",
  "name": "Muse 2.0 续写版",
  "family": "Muse",
  "minDuration": 4,
  "maxDurationSec": 30,
  "rates": {
   "720P": 0.06
  }
 },
 {
  "id": "eva-h3-full",
  "upstream": "H3满血版",
  "name": "MiniMax H3 满血",
  "family": "海螺H3",
  "minDuration": 4,
  "maxDurationSec": 30,
  "rates": {
   "480P": 0.0522,
   "720P": 0.0893,
   "1080P": 0.1341
  }
 },
 {
  "id": "eva-h3-video-prism",
  "upstream": "h3-video-prism",
  "name": "MiniMax H3 多参考",
  "family": "海螺H3",
  "minDuration": 4,
  "maxDurationSec": 30,
  "rates": {
   "480P": 0.0447,
   "720P": 0.0626,
   "1080P": 0.152
  }
 },
 {
  "id": "eva-h3-video-frames",
  "upstream": "h3-video-frames",
  "name": "MiniMax H3 首尾帧",
  "family": "海螺H3",
  "minDuration": 4,
  "maxDurationSec": 30,
  "rates": {
   "480P": 0.0268,
   "720P": 0.0626,
   "1080P": 0.152
  }
 },
 {
  "id": "eva-h3-video-flex",
  "upstream": "h3-video-flex",
  "name": "MiniMax H3 弹性",
  "family": "海螺H3",
  "minDuration": 4,
  "maxDurationSec": 30,
  "rates": {
   "480P": 0.0447,
   "720P": 0.0715,
   "1080P": 0.152
  }
 },
 {
  "id": "eva-h3-video",
  "upstream": "h3-video",
  "name": "MiniMax H3 通用",
  "family": "海螺H3",
  "minDuration": 4,
  "maxDurationSec": 30,
  "rates": {
   "480P": 0.0268,
   "720P": 0.0626,
   "1080P": 0.152
  }
 },
 {
  "id": "eva-happywan-prime",
  "upstream": "happywan-prime",
  "name": "HappyWan Prime",
  "family": "HappyWan/Wan",
  "minDuration": 4,
  "maxDurationSec": 45,
  "rates": {
   "480P": 0.24,
   "720P": 0.48,
   "1080P": 0.97
  }
 },
 {
  "id": "eva-happywan",
  "upstream": "happywan",
  "name": "HappyWan (EVA)",
  "family": "HappyWan/Wan",
  "minDuration": 4,
  "maxDurationSec": 45,
  "rates": {
   "480P": 0.14,
   "720P": 0.25,
   "1080P": 0.44
  }
 },
 {
  "id": "eva-happywan-second-line-j",
  "upstream": "happywan-second-line-j",
  "name": "HappyWan 线路J",
  "family": "HappyWan/Wan",
  "minDuration": 4,
  "maxDurationSec": 45,
  "rates": {
   "480P": 0.12,
   "720P": 0.25,
   "1080P": 0.42
  }
 },
 {
  "id": "eva-happywan-nv",
  "upstream": "happywan-nv",
  "name": "HappyWan NV",
  "family": "HappyWan/Wan",
  "minDuration": 4,
  "maxDurationSec": 45,
  "rates": {
   "480P": 0.105,
   "720P": 0.238,
   "1080P": 0.434
  }
 },
 {
  "id": "eva-wan3-0-video-prime",
  "upstream": "wan3.0-video-prime",
  "name": "Wan 3.0 Prime",
  "family": "HappyWan/Wan",
  "minDuration": 2,
  "maxDurationSec": 30,
  "rates": {
   "480P": 0.16,
   "720P": 0.32,
   "1080P": 0.63
  }
 },
 {
  "id": "eva-wan3-0-video",
  "upstream": "wan3.0-video",
  "name": "Wan 3.0",
  "family": "HappyWan/Wan",
  "minDuration": 2,
  "maxDurationSec": 30,
  "rates": {
   "480P": 0.11,
   "720P": 0.21,
   "1080P": 0.42
  }
 },
 {
  "id": "eva-grok-imagine-video",
  "upstream": "grok-imagine-video",
  "name": "Grok Imagine Video",
  "family": "其他",
  "minDuration": 4,
  "maxDurationSec": 15,
  "rates": {
   "480P": 0.05,
   "720P": 0.07
  }
 },
 {
  "id": "eva-grok-imagine-video-1-5",
  "upstream": "grok-imagine-video-1.5",
  "name": "Grok Imagine 1.5",
  "family": "其他",
  "minDuration": 4,
  "maxDurationSec": 15,
  "rates": {
   "480P": 0.07,
   "720P": 0.09,
   "1080P": 0.22
  }
 },
 {
  "id": "eva-grok-imagine-video-1-5-xai",
  "upstream": "grok-imagine-video-1.5-xai",
  "name": "Grok Imagine 1.5 XAI",
  "family": "其他",
  "minDuration": 4,
  "maxDurationSec": 15,
  "rates": {
   "480P": 0.09,
   "720P": 0.13,
   "1080P": 0.22
  }
 },
 {
  "id": "eva-grok-imagine-video-1-5-lite",
  "upstream": "grok-imagine-video-1.5-lite",
  "name": "Grok Imagine 1.5 Lite",
  "family": "其他",
  "minDuration": 4,
  "maxDurationSec": 15,
  "rates": {
   "480P": 0.06,
   "720P": 0.08,
   "1080P": 0.13
  }
 },
 {
  "id": "eva-kling-4-5-second-line-l",
  "upstream": "kling-4-5-second-line-l",
  "name": "可灵 Kling 4.5 L",
  "family": "其他",
  "minDuration": 4,
  "maxDurationSec": 45,
  "rates": {
   "480P": 0.22,
   "1080P": 0.64
  }
 },
 {
  "id": "eva-kling-4-5-preview-a",
  "upstream": "kling-4.5-preview-A",
  "name": "可灵 Kling 4.5 特价A",
  "family": "其他",
  "minDuration": 3,
  "maxDurationSec": 45,
  "rates": {
   "480P": 0.16,
   "1080P": 0.54
  }
 },
 {
  "id": "eva-kling-4-5-preview",
  "upstream": "kling-4.5-preview",
  "name": "可灵 Kling 4.5 Preview",
  "family": "其他",
  "minDuration": 4,
  "maxDurationSec": 45,
  "rates": {
   "480P": 0.27,
   "1080P": 0.7
  }
 },
 {
  "id": "eva-pixverse-v7",
  "upstream": "pixverse-v7",
  "name": "PixVerse V7",
  "family": "其他",
  "minDuration": 4,
  "maxDurationSec": 60,
  "rates": {
   "480P": 0.12,
   "720P": 0.18,
   "1080P": 0.3,
   "2K": 0.53
  }
 },
 {
  "id": "eva-magi-2",
  "upstream": "magi-2",
  "name": "Magi-2",
  "family": "其他",
  "minDuration": 4,
  "maxDurationSec": 30,
  "rates": {
   "1080P": 0.24
  }
 },
 {
  "id": "eva-video-recast",
  "upstream": "video-recast",
  "name": "Recast 标准版",
  "family": "其他",
  "minDuration": 4,
  "maxDurationSec": 30,
  "rates": {
   "480P": 0.34,
   "720P": 0.7,
   "1080P": 3.17
  }
 },
 {
  "id": "eva-video-recast-lite",
  "upstream": "video-recast-lite",
  "name": "Recast Lite",
  "family": "其他",
  "minDuration": 4,
  "maxDurationSec": 15,
  "rates": {
   "720P": 0.55,
   "1080P": 1.37
  }
 },
 {"id": "eva-kling-4-5-preview-j", "upstream": "kling-4.5-preview-J", "name": "可灵 Kling 4.5 Preview · 线路 J", "family": "其他", "minDuration": 4, "maxDurationSec": 45, "rates": {"480P": 0.16, "1080P": 0.54}},
 {"id": "eva-magi-2-5-video", "upstream": "magi-2.5-video", "name": "MAGI 2.5 · 1080P · 按秒", "family": "其他", "minDuration": 4, "maxDurationSec": 30, "rates": {"1080P": 0.31}},
 {"id": "eva-muse-video-2-official", "upstream": "muse-video-2-official", "name": "Muse 2 · 720P · 按秒", "family": "Muse", "minDuration": 4, "maxDurationSec": 30, "rates": {"720P": 0.06}},
 {"id": "eva-muse-video-2-0", "upstream": "muse-video-2.0", "name": "Muse Video 2.0 · 720P · 按秒", "family": "Muse", "minDuration": 4, "maxDurationSec": 30, "rates": {"720P": 0.06}},
 {"id": "eva-seedance-2-0-fast", "upstream": "seedance-2.0-fast", "name": "Seedance 2.0 Fast · 按秒", "family": "Seedance", "minDuration": 4, "maxDurationSec": 15, "rates": {"480P": 0.07, "720P": 0.13}},
 {"id": "eva-seedance-2-0-mini", "upstream": "seedance-2.0-mini", "name": "Seedance 2.0 Mini · 按秒", "family": "Seedance", "minDuration": 4, "maxDurationSec": 15, "rates": {"480P": 0.11, "720P": 0.13}}
];

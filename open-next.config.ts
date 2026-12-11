import { defineCloudflareConfig } from "@opennextjs/cloudflare";

// 演示版用默认配置即可；正式版如需 ISR/数据缓存持久化，再接 R2/KV 增量缓存。
export default defineCloudflareConfig();

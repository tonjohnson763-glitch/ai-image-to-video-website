import type { NextConfig } from "next";
import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";

const nextConfig: NextConfig = {
  /* config options here */
  // 注意：不要开 cacheComponents/partialPrefetching——与 API 路由的
  // force-dynamic 不兼容，OpenNext/Cloudflare 演示版也不需要实验性缓存。
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;

// 让本地 `next dev` 也能拿到 Cloudflare 绑定（演示版暂未用绑定）。
initOpenNextCloudflareForDev();

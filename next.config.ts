import type { NextConfig } from "next";
import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";

const nextConfig: NextConfig = {
  // Four 5 MiB images expand to ~27 MiB in chat JSON. Proxy defaults to 10 MiB.
  experimental: { proxyClientMaxBodySize: "30mb" },
  // 不暴露 X-Powered-By: Next.js 框架指纹。
  poweredByHeader: false,
  async headers() {
    return [{
      source: "/_next/static/:path*",
      headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
    }, {
      source: "/posters/:path*",
      headers: [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" }],
    }, {
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
        // 只禁用本站未使用的设备与广告追踪权限；麦克风/自动播放/全屏/剪贴板等在用能力不关。
        { key: "Permissions-Policy", value: "camera=(), geolocation=(), usb=(), serial=(), bluetooth=(), midi=(), magnetometer=(), gyroscope=(), accelerometer=(), browsing-topics=(), interest-cohort=(), attribution-reporting=(), join-ad-interest-group=(), run-ad-auction=(), private-state-token-issuance=(), private-state-token-redemption=()" },
        // 隔离跨源 opener 引用，防 window.opener 劫持；allow-popups 保留登录/支付弹窗回跳。
        { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
        // 按源隔离 agent cluster，防同站子域与本站共享进程。
        { key: "Origin-Agent-Cluster", value: "?1" },
        // 基础 CSP：只锁嵌入/base/插件，不限制脚本/样式/媒体，避免误伤 Turnstile 与媒体 CDN。
        { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'" },
      ],
    }];
  },
  // E-5.2: /assistant/ must 308 straight home via its route handler,
  // not via Next trailing-slash redirect to /assistant first.
  skipTrailingSlashRedirect: true,
  // Docker/香港服务器部署时 Dockerfile 设置 NEXT_OUTPUT=standalone；
  // Cloudflare OpenNext 构建不设置此变量，保持原有输出方式。
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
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

// 让本地 `next dev` 也能拿到 Cloudflare 绑定。只在 development 初始化：
// Docker standalone 生产环境若也初始化，会造出 miniflare 本地 D1 影子绑定，
// 盖住 src/lib/db.ts 的 SQLite 后端（实测 2026-12-12）。
if (process.env.NODE_ENV === "development") {
  initOpenNextCloudflareForDev();
}

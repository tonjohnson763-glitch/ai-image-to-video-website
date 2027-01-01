import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import { ManualCopy } from "@/components/FallbackDialog";
import Nav from "@/components/Nav";
import MotionEffects from "@/components/MotionEffects";
import InAppBrowserHint from "@/components/InAppBrowserHint";

// 注意：脚手架默认用 next/font/google 加载 Geist 字体，构建时要联网
// 访问 Google Fonts；离线 / 代理环境下会构建失败，所以这里改用系统字体，
// 不依赖任何外部字体服务，部署到国内服务器也更稳。

export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };

export const metadata: Metadata = {
  title: "视频创作 | keylife",
  description:
    "上传一张图片，选一个提示词预设和运镜，生成短视频。费用与可用状态请查看所选模型。",
  keywords: ["图生视频", "AI视频生成", "图片转视频", "可灵", "Kling", "短视频"],
  openGraph: {
    title: "视频创作 | keylife",
    description: "上传一张图片，写一句画面描述，生成一段短视频。",
    type: "website",
    locale: "zh_CN",
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN" className="h-full antialiased">
      <body className="min-h-full flex flex-col bg-[#F3F9F6] pb-[calc(60px+env(safe-area-inset-bottom))] text-[#132F2B] md:pb-0 md:pl-16">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-[#132F2B] focus:shadow-lg focus:outline-none focus:ring-2 focus:ring-[#132F2B]"
        >
          跳到主要内容
        </a>
        <MotionEffects />
        <ManualCopy />
        <InAppBrowserHint />
        <div id="main-content" tabIndex={-1} className="flex flex-1 flex-col outline-none">
          {children}
        </div>
        <Nav />
      </body>
    </html>
  );
}

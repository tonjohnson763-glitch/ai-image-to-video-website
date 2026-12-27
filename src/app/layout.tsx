import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import Nav from "@/components/Nav";
import MotionEffects from "@/components/MotionEffects";

// 注意：脚手架默认用 next/font/google 加载 Geist 字体，构建时要联网
// 访问 Google Fonts；离线 / 代理环境下会构建失败，所以这里改用系统字体，
// 不依赖任何外部字体服务，部署到国内服务器也更稳。


export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };

export const metadata: Metadata = {
  title: "AI 创作台 | 多模型图生视频与文生图",
  description:
    "上传一张图片，选一个提示词预设和运镜，生成短视频。Seedance 2.5 720P 已接密钥，90积分/次，生成开关关闭时不扣积分。",
  keywords: ["图生视频", "AI视频生成", "图片转视频", "可灵", "Kling", "短视频"],
  openGraph: {
    title: "图生视频 | AI 云端图生视频",
    description: "上传一张图片，写一句画面描述，生成一段短视频。Seedance 2.5 720P 90积分/次。",
    type: "website",
    locale: "zh_CN",
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN" className="h-full antialiased">
      <body className="min-h-full flex flex-col bg-[#0B0B0D] pb-[calc(60px+env(safe-area-inset-bottom))] text-neutral-100 md:pb-0 md:pl-16"><MotionEffects />{children}<Nav /></body>
    </html>
  );
}

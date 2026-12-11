import type { Metadata } from "next";
import "./globals.css";

// 注意：脚手架默认用 next/font/google 加载 Geist 字体，构建时要联网
// 访问 Google Fonts；离线 / 代理环境下会构建失败，所以这里改用系统字体，
// 不依赖任何外部字体服务，部署到国内服务器也更稳。


export const metadata: Metadata = {
  title: "图生视频 | AI 云端图生视频",
  description: "上传一张图片，写一句画面描述，生成一段短视频。免费版。",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="zh-CN" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}

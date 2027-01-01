import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "keylife 视频创作",
    short_name: "keylife",
    description: "上传一张图片，写一句画面描述，生成一段短视频。",
    lang: "zh-CN",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#F3F9F6",
    theme_color: "#132F2B",
    icons: [{ src: "/favicon.ico", sizes: "any", type: "image/x-icon" }],
  };
}

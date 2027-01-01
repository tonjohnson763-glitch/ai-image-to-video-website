import { ImageResponse } from "next/og";

// iOS 添加到主屏幕图标：此前只有 favicon.ico，iOS 会用页面截图代替。
export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#132F2B",
          color: "#F3F9F6",
          fontSize: 112,
          fontWeight: 700,
        }}
      >
        K
      </div>
    ),
    size,
  );
}

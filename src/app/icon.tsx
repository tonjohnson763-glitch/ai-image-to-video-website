import { ImageResponse } from "next/og";

// 通用高清图标：供 Android/桌面浏览器与安装提示使用，此前只有小尺寸 favicon.ico。
export const size = { width: 512, height: 512 };
export const contentType = "image/png";

export default function Icon() {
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
          fontSize: 320,
          fontWeight: 700,
          borderRadius: 96,
        }}
      >
        K
      </div>
    ),
    size,
  );
}

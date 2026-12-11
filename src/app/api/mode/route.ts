// GET /api/mode：告诉前端当前是演示模式还是真实 Kling 模式。
// 返回：{ mode: "mock" | "kling", model }

import { NextResponse } from "next/server";
import { getKlingConfig, getMode } from "@/lib/kling";

// 模式取决于运行时环境变量，不能在构建时静态预渲染，否则部署后加密钥也不生效。
export const dynamic = "force-dynamic";


export async function GET() {
  return NextResponse.json({
    mode: getMode(),
    model: getKlingConfig().model,
  });
}

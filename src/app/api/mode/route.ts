// GET /api/mode：告诉前端当前是演示模式还是真实 Kling 模式。
// 返回：{ mode: "mock" | "kling", model }

import { NextResponse } from "next/server";
import { getKlingConfig, getMode } from "@/lib/kling";


export async function GET() {
  return NextResponse.json({
    mode: getMode(),
    model: getKlingConfig().model,
  });
}

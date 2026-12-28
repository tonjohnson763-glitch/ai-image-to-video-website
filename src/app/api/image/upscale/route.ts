import { privateApi } from "@/lib/private-api";
// POST /api/image/upscale：旧 BeatAPI MJ 放大接口。
// P0-01 (2026-12-28): 该路径从未进入统一积分账本（无冻结/扣除/退款/预算），
// 已关死：无论 BEATAPI_API_KEY / MJ_ENABLED 如何配置都返回 410，
// 不再调用 createMjUpscale 真实供应商。图片放大改走 EVA 图片页能力。
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

async function handlePOST() {
  return NextResponse.json(
    { error: "旧放大接口已停用，请在图片页重新生成高清图", code: "legacy_upscale_disabled" },
    { status: 410 },
  );
}

export const POST = privateApi(handlePOST);

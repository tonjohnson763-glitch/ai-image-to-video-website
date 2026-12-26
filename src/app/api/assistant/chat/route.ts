// E-5.2: assistant chat API removed. Returns 410, never calls DeepSeek.
import { privateApi } from "@/lib/private-api";
import { NextResponse } from "next/server";
export const dynamic = "force-dynamic";
async function gone() {
  return NextResponse.json({ error: "assistant removed" }, { status: 410 });
}
export const GET = privateApi(gone);
export const POST = privateApi(gone);

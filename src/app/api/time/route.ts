import { privateApi } from "@/lib/private-api";
import { buildServerTimeReport } from "@/lib/server-time";
import { NextResponse } from "next/server";

// Clock-sync endpoint: never cache, or clients would correct against stale time.
export const dynamic = "force-dynamic";

export const GET = privateApi(async () => {
  return NextResponse.json(buildServerTimeReport());
});

export const HEAD = privateApi(async () => {
  return new NextResponse(null, { status: 200 });
});

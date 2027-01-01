import { buildVersionReport } from "@/lib/app-version";
import { privateApi } from "@/lib/private-api";
import { NextResponse } from "next/server";

// Deploy verification endpoint: never cache, only a sanitized version.
export const dynamic = "force-dynamic";

export const GET = privateApi(async () => {
  return NextResponse.json(buildVersionReport(process.env.NEXT_PUBLIC_APP_VERSION));
});

export const HEAD = privateApi(async () => {
  return new NextResponse(null, { status: 200 });
});

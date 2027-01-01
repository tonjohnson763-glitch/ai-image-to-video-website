import { API_NOT_FOUND_STATUS, apiNotFoundBody } from "@/lib/api-not-found";
import { privateApi } from "@/lib/private-api";
import { NextResponse } from "next/server";

// Catch-all for unknown /api/* paths. Concrete routes still win;
// only unmatched paths land here and get a parseable JSON 404.
export const dynamic = "force-dynamic";

const handler = privateApi(async () =>
  NextResponse.json(apiNotFoundBody(), { status: API_NOT_FOUND_STATUS }),
);

export const GET = handler;
export const POST = handler;
export const PUT = handler;
export const PATCH = handler;
export const DELETE = handler;
export const HEAD = handler;
export const OPTIONS = handler;

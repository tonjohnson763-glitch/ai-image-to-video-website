import { API_NOT_FOUND_STATUS, apiNotFoundBody } from "@/lib/api-not-found";
import { privateApi } from "@/lib/private-api";
import { NextResponse } from "next/server";

// The [...path] catch-all only covers /api/<something>; the bare /api
// root still fell through to the HTML 404 page. Answer the same JSON
// 404 here so every /api* response is parseable by fetch callers.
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

import { hasDatabase } from "@/lib/db";
import { buildHealthReport, healthHttpStatus } from "@/lib/health";
import { privateApi } from "@/lib/private-api";
import { NextResponse } from "next/server";

// Uptime-monitor endpoint: never cache, never expose configuration details.
export const dynamic = "force-dynamic";

async function report() {
  let database = false;
  try {
    database = Boolean(await hasDatabase());
  } catch {
    database = false;
  }
  return buildHealthReport(database);
}

export const GET = privateApi(async () => {
  const health = await report();
  return NextResponse.json(health, { status: healthHttpStatus(health) });
});

export const HEAD = privateApi(async () => {
  const health = await report();
  return new Response(null, { status: healthHttpStatus(health) });
});

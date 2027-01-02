import { privateApi } from "@/lib/private-api";
import { NextResponse } from "next/server";
import { bindings, paidSchemaReady, resources, storage } from "@/lib/paid-env";
import { VIDEO_MODELS, EVA_MODELS, EVA_TOKEN_MODELS, EVA_REQUEST_MODELS, } from "@/lib/models";
import { routeModel } from "@/lib/provider-router";
import { generationEnabled, isBailianConfigured } from "@/lib/bailian";
import { hasDatabase } from "@/lib/db";

import { xpivotRealEnabled, xpivot25RealEnabled, isXpivot25 } from "@/lib/xpivot";
import { getCurrentUser } from "@/lib/auth";
import { paidAccessAllowed } from "@/lib/paid-access";
import { topLevelMode } from "@/lib/mode-status";
import { sanitizePublicModel } from "@/lib/public-model";
import { evaLlmPublicModels, evaImagePublicModels, evaLlmRealEnabled, evaImageRealEnabled } from "@/lib/eva-llm";
import { audioOptions } from "@/lib/eva-audio-catalog";
import { evaAudioRealEnabled } from "@/lib/eva-audio";
import { modelLimit, stabilityNote } from "@/lib/model-limits";
import { evaRealEnabled, evaRequestRealEnabled, evaTokenRealEnabled, evaRequestUpstreamUnavailable, evaUpstreamUnavailable, evaVideoVerified, isEvaTokenModel } from "@/lib/eva";

// 模式取决于运行时环境变量，不能在构建时静态预渲染，否则部署后加密钥也不生效。
export const dynamic = "force-dynamic";

type PriceRow = {
  provider: string; model: string; resolution: string;
  credits: number; enabled: number;
};

// 2026-12-28 domestic speed test: /api/mode took ~1s because it ran five
// sequential D1 round trips per request. The DB-derived snapshot (prices,
// health pauses, test slots) changes rarely, so cache it in-isolate for
// 30s and fetch the queries in parallel on a miss. Display may lag a
// switch/price change by up to 30s; generation admission still re-checks
// server-side per order. Per-user access is never cached.
type ModeSnapshot = {
  schemaReady: boolean;
  prices: PriceRow[];
  wanPaused: boolean;
  xpivotPaused: boolean;
  testEnabled: Set<string>;
  database: boolean;
};
const SNAPSHOT_TTL_MS = 30_000;
let snapshotCache: { db: unknown; at: number; value: ModeSnapshot } | null = null;

// Test hook: production code never calls this; tests that mutate the DB
// between requests use it to simulate cache expiry.
export function __resetModeSnapshotCache() { snapshotCache = null; }

async function modeSnapshot(): Promise<ModeSnapshot> {
  const env = resources();
  const db = env.DB;
  // Keyed by the DB binding identity so a different database (tests,
  // preview) never reads another database's snapshot.
  if (snapshotCache && snapshotCache.db === db &&
      Date.now() - snapshotCache.at < SNAPSHOT_TTL_MS) {
    return snapshotCache.value;
  }
  const schemaReady = db ? await paidSchemaReady(db).catch(() => false) : false;
  let prices: PriceRow[] = [];
  let wanPaused = true;
  let xpivotPaused = true;
  // EVA-33: test-candidate availability comes from D1 (enabled row with
  // remaining slot), fail-closed when the table is unreadable.
  let testEnabled = new Set<string>();
  if (db && schemaReady) {
    const settle = async <T,>(run: () => Promise<T>, fallback: T): Promise<T> => {
      try { return await run(); } catch { return fallback; }
    };
    const [priceRows, wanRow, xpivotRow, testRows] = await Promise.all([
      settle(async () => (await db.prepare(
        "SELECT provider,model,resolution,credits,enabled FROM model_prices WHERE duration=5",
      ).bind().all<PriceRow>()).results, [] as PriceRow[]),
      settle(async () => db.prepare("SELECT paused FROM wan_health WHERE id=1").bind()
        .first<{ paused: number }>(), null),
      settle(async () => db.prepare("SELECT paused FROM xpivot_health WHERE id=1").bind()
        .first<{ paused: number }>(), null),
      settle(async () => (await db.prepare(
        "SELECT model_id FROM eva_test_limits WHERE business='video' AND enabled=1 AND consumed_requests<max_requests",
      ).bind().all<{ model_id: string }>()).results, [] as { model_id: string }[]),
    ]);
    prices = priceRows;
    wanPaused = wanRow?.paused !== 0;
    xpivotPaused = xpivotRow?.paused !== 0;
    testEnabled = new Set(testRows.map((r) => r.model_id));
  }
  const value: ModeSnapshot = {
    schemaReady, prices, wanPaused, xpivotPaused, testEnabled,
    database: await hasDatabase().catch(() => false),
  };
  snapshotCache = { db, at: Date.now(), value };
  return value;
}

async function handleGET(req: Request) {
  const env = resources();
  const { schemaReady, prices, wanPaused, xpivotPaused, testEnabled, database } =
    await modeSnapshot();
  const user = await getCurrentUser(req).catch(() => null);
  const access = paidAccessAllowed(user);
  // Per-model availability (E-5.3 P1-01): each real model is judged on its
  // own price-row enabled flag + provider health, so disabling Mini never
  // hides the standard model (or vice versa). Historical delivery does not
  // depend on this response at all.
  const videoModels = VIDEO_MODELS.map((model) => {
    const route = routeModel(model.id);
    if (!route) return { ...model, enabled: false };
    const row = prices.find(
      (p) => p.provider === route.provider && p.model === route.priceModel &&
        p.resolution === route.resolution,
    );
    const base = access && schemaReady && Boolean(bindings()) && row?.enabled === 1;
    const enabled = route.provider === "xpivot"
      ? base && (isXpivot25(route.priceModel) ? xpivot25RealEnabled() : xpivotRealEnabled()) && !xpivotPaused
      : base && generationEnabled() && isBailianConfigured() && Boolean(storage()) &&
        Boolean(env.WAN_QUEUE) && !wanPaused;
    return { ...model, credits5s: row?.credits ?? model.credits5s, enabled,
      demoLabel: model.provider === "wan" ? "演示模式" : "暂未开放" };
  });
  const wanReadyAny = videoModels.some((m) => m.provider === "wan" && m.enabled);
  const xpivotReadyAny = videoModels.some((m) => m.provider === "xpivot" && m.enabled);
  // E-5.4A: top-level mode must recognize XuanShu-only deployments too;
  // previously xpivot-only still reported mock/演示模式.
  const top = topLevelMode(wanReadyAny, xpivotReadyAny, evaRealEnabled() || evaRequestRealEnabled() || evaTokenRealEnabled());
  const scope = new URL(req.url).searchParams.get("scope");
  const want = (name: string) => !scope || scope === name;
  const pub = (m: Record<string, unknown>) => sanitizePublicModel({
    ...m, available: m.available === true || m.enabled === true,
    limit: modelLimit(String(m.id ?? "")), note: stabilityNote(String(m.id ?? "")),
  });
  return NextResponse.json({
    mode: top.mode === "mock" ? "mock" : "multi",
    videoUserId: user?.id ?? null,
    videoDemo: !env.DB && top.mode === "mock",
    label: top.label,
    database,
    generationOpen: evaRealEnabled() || evaTokenRealEnabled() || xpivotReadyAny,
    modelsSecond: !want("video") ? [] : [...EVA_MODELS, ...EVA_TOKEN_MODELS].map((m) => pub({ ...m,
      enabled: (isEvaTokenModel(m.id) ? evaTokenRealEnabled() : evaRealEnabled()) && access && (evaVideoVerified(m.id) || testEnabled.has(m.id)) && !evaUpstreamUnavailable(m.id) })),
    requestOpen: evaRequestRealEnabled(),
    modelsRequest: !want("video") ? [] : EVA_REQUEST_MODELS.map((m) => pub({ ...m,
      enabled: evaRequestRealEnabled() && access && (evaVideoVerified(m.id) || testEnabled.has(m.id)) && !evaRequestUpstreamUnavailable(m.id) })),
    llmOpen: evaLlmRealEnabled(),
    llmModels: want("language") ? evaLlmPublicModels().map((m) => pub({ ...m })) : [],
    imageOpen: evaImageRealEnabled(),
    audioOpen: evaAudioRealEnabled(),
    audioModels: want("audio") ? audioOptions() : [],
    imageModels: want("image") ? evaImagePublicModels().map((m) => pub({ ...m })) : [],
    videoModels: want("video") ? videoModels.map((m) => pub({ ...m })) : [],
  });
}

export const GET = privateApi(handleGET);

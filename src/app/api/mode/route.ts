import { privateApi } from "@/lib/private-api";
import { NextResponse } from "next/server";
import { bindings, paidSchemaReady, resources, storage } from "@/lib/paid-env";
import { VIDEO_MODELS, EVA_MODELS, EVA_REQUEST_MODELS, IMAGE_MODELS } from "@/lib/models";
import { routeModel } from "@/lib/provider-router";
import { generationEnabled, isBailianConfigured } from "@/lib/bailian";
import { hasDatabase } from "@/lib/db";
import { isMjConfigured } from "@/lib/mj";
import { xpivotRealEnabled, xpivot25RealEnabled, isXpivot25 } from "@/lib/xpivot";
import { getCurrentUser } from "@/lib/auth";
import { paidAccessAllowed } from "@/lib/paid-access";
import { topLevelMode } from "@/lib/mode-status";
import { evaLlmPublicModels, evaImagePublicModels, evaLlmRealEnabled, evaImageRealEnabled } from "@/lib/eva-llm";
import { evaRealEnabled, evaRequestRealEnabled, evaRequestUpstreamUnavailable, evaUpstreamUnavailable, evaVideoVerified } from "@/lib/eva";

// 模式取决于运行时环境变量，不能在构建时静态预渲染，否则部署后加密钥也不生效。
export const dynamic = "force-dynamic";

type PriceRow = {
  provider: string; model: string; resolution: string;
  credits: number; enabled: number;
};

async function handleGET(req: Request) {
  const env = resources();
  const db = env.DB;
  const schemaReady = db ? await paidSchemaReady(db).catch(() => false) : false;
  let prices: PriceRow[] = [];
  let wanPaused = true;
  let xpivotPaused = true;
  if (db && schemaReady) {
    try {
      prices = (await db
        .prepare("SELECT provider,model,resolution,credits,enabled FROM model_prices WHERE duration=5")
        .bind()
        .all<PriceRow>()).results;
      wanPaused = (await db.prepare("SELECT paused FROM wan_health WHERE id=1").bind()
        .first<{ paused: number }>())?.paused !== 0;
      xpivotPaused = (await db.prepare("SELECT paused FROM xpivot_health WHERE id=1").bind()
        .first<{ paused: number }>())?.paused !== 0;
    } catch {
      prices = [];
    }
  }
  // EVA-33: test-candidate availability comes from D1 (enabled row with
  // remaining slot), fail-closed when the table is unreadable.
  let testEnabled = new Set<string>();
  if (db && schemaReady) {
    try {
      const rows = (await db.prepare(
        "SELECT model_id FROM eva_test_limits WHERE business='video' AND enabled=1 AND consumed_requests<max_requests",
      ).bind().all<{ model_id: string }>()).results;
      testEnabled = new Set(rows.map((r) => r.model_id));
    } catch { testEnabled = new Set(); }
  }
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
    return { ...model, credits5s: row?.credits ?? model.credits5s, enabled };
  });
  const wanReadyAny = videoModels.some((m) => m.provider === "wan" && m.enabled);
  const xpivotReadyAny = videoModels.some((m) => m.provider === "xpivot" && m.enabled);
  // E-5.4A: top-level mode must recognize XuanShu-only deployments too;
  // previously xpivot-only still reported mock/演示模式.
  const top = topLevelMode(wanReadyAny, xpivotReadyAny, evaRealEnabled() || evaRequestRealEnabled());
  const scope = new URL(req.url).searchParams.get("scope");
  const want = (name: string) => !scope || scope === name;
  return NextResponse.json({
    mode: top.mode,
    label: top.label,
    providers: {
      seedance: false,
      apimodels: false,
      kling: false,
      wan: wanReadyAny,
      bailian: wanReadyAny,
      xpivot: xpivotReadyAny,
      eva: evaRealEnabled() || evaRequestRealEnabled(),
      mj: isMjConfigured(),
      // E-5.3: DeepSeek client removed from keylife; keep the field false
      // for old clients. The Cloudflare production Secret is untouched.
      deepseek: false,
    },
    database: await hasDatabase(),
    xpivot25GenerationOpen: xpivotReadyAny,
    evaGenerationOpen: evaRealEnabled(),
    evaModels: !want("video") ? [] : EVA_MODELS.map((m) => ({ ...m,
      enabled: evaRealEnabled() && access && (evaVideoVerified(m.id) || testEnabled.has(m.id)) && !evaUpstreamUnavailable(m.id),
      testSpec: null })),
    evaRequestOpen: evaRequestRealEnabled(),
    evaRequestModels: !want("video") ? [] : EVA_REQUEST_MODELS.map((m) => ({ ...m,
      enabled: evaRequestRealEnabled() && access && (evaVideoVerified(m.id) || testEnabled.has(m.id)) && !evaRequestUpstreamUnavailable(m.id),
      testSpec: null })),
    evaLlmOpen: evaLlmRealEnabled(),
    evaLlmModels: want("language") ? evaLlmPublicModels() : [],
    evaImageOpen: evaImageRealEnabled(),
    evaImageModels: want("image") ? evaImagePublicModels() : [],
    videoModels: want("video") ? videoModels : [],
    imageModels: want("image") ? IMAGE_MODELS : [],
  });
}

export const GET = privateApi(handleGET);

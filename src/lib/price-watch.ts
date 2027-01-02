// Per-minute price-sync watch (Jordan 2027-01-01: every minute, 24h).
// The Worker cron already fires "* * * * *". Each tick we look at model
// calls made in the last few minutes; if a user called a model we fetch
// the upstream public pricing catalog and compare that model's billing
// fingerprint with the stored baseline, and verify the downstream sale
// credits still equal purchase cost x1.8 (1 yuan = 10 credits).
// Anomaly (upstream price changed / model vanished / sale ratio drift):
// write a P1 ops todo + alert row + console.error, and POST to
// PRICE_ALERT_WEBHOOK when configured. That is the wake-up path for
// Muse's price-sync watch; no user balance is touched here.
import type { Bindings } from "./paid";

type WatchEnv = Pick<Bindings, "DB"> & { PRICE_ALERT_WEBHOOK?: string };
type UsageRow = { model_id: string; upstream_model_id?: string; credits: number; reserved_cost_fen: number };
type PriceEntry = Record<string, unknown> & { model_name: string };

const PRICING_URL = "https://www.eveapis.com/api/pricing";
const WINDOW_SECONDS = 180;

export function upstreamName(modelId: string): string {
  return modelId
    .replace(/^eva-llm-/, "")
    .replace(/^eva-img-/, "")
    .replace(/^eva-req-/, "")
    .replace(/^eva-/, "");
}

export function billingFingerprint(entry: Record<string, unknown>): string {
  const parts = [
    entry?.billing_mode ?? "",
    entry?.billing_expr ?? "",
    entry?.model_price ?? "",
    entry?.model_ratio ?? "",
    entry?.completion_ratio ?? "",
    JSON.stringify(entry?.billing_plugin_variants ?? []),
  ];
  return parts.join("|");
}

// credits should equal reserved_cost_fen * 0.18 (fen->yuan /100, x1.8, x10).
export function saleRatioOk(credits: number, reservedCostFen: number): boolean {
  if (!(credits > 0) || !(reservedCostFen > 0)) return true;
  const expected = reservedCostFen * 0.18;
  return Math.abs(credits - expected) <= Math.max(0.11, expected * 0.02);
}

async function ensureTables(db: Bindings["DB"]) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS price_watch_state(
      model_id TEXT PRIMARY KEY, upstream_name TEXT NOT NULL,
      fingerprint TEXT NOT NULL, last_checked INTEGER NOT NULL)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS price_watch_alerts(
      id TEXT PRIMARY KEY, model_id TEXT NOT NULL, kind TEXT NOT NULL,
      detail TEXT NOT NULL, created_at INTEGER NOT NULL, acked INTEGER NOT NULL DEFAULT 0)`),
  ]);
}

async function alert(env: WatchEnv, modelId: string, kind: string, detail: string, now: number) {
  const id = `pw-${modelId}-${kind}-${Math.floor(now / 86400)}`;
  await env.DB.prepare(
    `INSERT OR IGNORE INTO price_watch_alerts(id,model_id,kind,detail,created_at) VALUES(?,?,?,?,?)`,
  ).bind(id, modelId, kind, detail.slice(0, 500), now).run();
  // Wake-up: P1 ops todo (deduped per model/kind/day by code).
  try {
    const iso = new Date(now * 1000).toISOString();
    await env.DB.prepare(
      `INSERT OR IGNORE INTO ops_todos(id,code,title,description,priority,status,created_at,updated_at)
       VALUES(?,?,?,?, 'P1','pending',?,?)`,
    ).bind(
      id, `PRICE-${id}`.slice(0, 60),
      `价格同步异常: ${modelId} (${kind})`,
      `${detail} 服务端每分钟核价发现,请核对上游进货价与站内售价(x1.8)后同步改价。`,
      iso, iso,
    ).run();
  } catch { /* ops table optional */ }
  console.error(`PRICE_SYNC_ALERT model=${modelId} kind=${kind} ${detail}`);
  const hook = env.PRICE_ALERT_WEBHOOK;
  if (typeof hook === "string" && hook.startsWith("https://")) {
    try {
      await fetch(hook, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ type: "price_sync_alert", model: modelId, kind, detail, at: now }),
      });
    } catch { /* alert row already persisted */ }
  }
}

export async function checkPriceSync(env: WatchEnv, scheduledTimeMs?: number) {
  const now = Math.floor((scheduledTimeMs ?? Date.now()) / 1000);
  const sinceIso = new Date((now - WINDOW_SECONDS) * 1000).toISOString();
  const calls = new Map<string, { upstream: string; credits: number; fen: number }>();
  const eva = await env.DB.prepare(
    `SELECT model_id, credits, reserved_cost_fen FROM eva_calls WHERE created_at >= ? LIMIT 200`,
  ).bind(sinceIso).all<UsageRow>();
  for (const r of eva.results ?? [])
    calls.set(r.model_id, { upstream: upstreamName(r.model_id), credits: r.credits, fen: r.reserved_cost_fen });
  const wan = await env.DB.prepare(
    `SELECT model_id, upstream_model_id, credits, reserved_cost_fen FROM wan_jobs
     WHERE created >= ? AND provider='eva' LIMIT 200`,
  ).bind(now - WINDOW_SECONDS).all<UsageRow>();
  for (const r of wan.results ?? [])
    calls.set(r.model_id, {
      upstream: r.upstream_model_id || upstreamName(r.model_id),
      credits: r.credits, fen: r.reserved_cost_fen,
    });
  if (calls.size === 0) return { checked: 0, alerts: 0 };

  await ensureTables(env.DB);
  let alerts = 0;
  for (const [modelId, c] of calls) {
    if (!saleRatioOk(c.credits, c.fen)) {
      alerts++;
      await alert(env, modelId, "sale_ratio",
        `售价积分 ${c.credits} 与进货预留 ${c.fen} 分 x1.8 不符`, now);
    }
  }

  let catalog: PriceEntry[] = [];
  try {
    const res = await fetch(PRICING_URL, { headers: { accept: "application/json" } });
    if (!res.ok) throw new Error(`pricing ${res.status}`);
    catalog = (await res.json())?.data ?? [];
  } catch (e) {
    alerts++;
    await alert(env, "*", "pricing_unreachable", `上游价格目录拉取失败: ${e instanceof Error ? e.message : String(e)}`, now);
    return { checked: calls.size, alerts };
  }
  const byName = new Map(catalog.map(m => [m.model_name, m]));
  for (const [modelId, c] of calls) {
    const entry = byName.get(c.upstream);
    if (!entry) {
      alerts++;
      await alert(env, modelId, "upstream_missing",
        `上游目录查不到 ${c.upstream},可能已下线或改名`, now);
      continue;
    }
    const fp = billingFingerprint(entry);
    const prev = await env.DB.prepare(
      `SELECT fingerprint FROM price_watch_state WHERE model_id=?`,
    ).bind(modelId).first<{ fingerprint: string }>();
    if (prev && prev.fingerprint !== fp) {
      alerts++;
      await alert(env, modelId, "upstream_price_changed",
        `上游 ${c.upstream} 计费已变化,站内售价需按新进货价 x1.8 同步`, now);
    }
    await env.DB.prepare(
      `INSERT INTO price_watch_state(model_id,upstream_name,fingerprint,last_checked)
       VALUES(?,?,?,?) ON CONFLICT(model_id) DO UPDATE SET
       upstream_name=excluded.upstream_name, fingerprint=excluded.fingerprint,
       last_checked=excluded.last_checked`,
    ).bind(modelId, c.upstream, fp, now).run();
  }
  return { checked: calls.size, alerts };
}

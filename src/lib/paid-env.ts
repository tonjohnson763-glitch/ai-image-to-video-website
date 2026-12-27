import { getCloudflareContext } from "@opennextjs/cloudflare";
import { generationEnabled, isBailianConfigured } from "./bailian";
import type { Bindings } from "./paid";
import { storageFromEnv, type ObjectStore } from "./storage";
function workerEnv() {
  try {
    return getCloudflareContext().env as Partial<Bindings> & Record<string, unknown>;
  } catch {
    return undefined;
  }
}
export function resources(): Partial<Bindings> {
  return workerEnv() ?? {};
}
// B2 (free, no card) is the default store; a bound R2 VIDEOS bucket overrides.
export function storage(): ObjectStore | null {
  return storageFromEnv(workerEnv() ?? process.env);
}
export function bindings(): Bindings | null {
  const env = workerEnv();
  if (!env?.DB || !env.WAN_QUEUE) return null;
  const store = storageFromEnv(env);
  return store ? { ...env, DB: env.DB, WAN_QUEUE: env.WAN_QUEUE, VIDEOS: store } : null;
}
// Read-only probes: missing migrations are not permission to bootstrap a paid schema.
// Three separate gates (E-5): schema structure, per-model admission for NEW
// orders, and historical delivery. Disabling one model's price row must
// never lock owners out of already-paid videos or block the other model.
export async function paidSchemaReady(db: Bindings["DB"] | undefined) {
  if (!db) return false;
  const row = await db
    .prepare(
      `SELECT
    (SELECT count(*) FROM sqlite_master WHERE type='table' AND name IN
      ('wan_jobs','model_prices','wan_health','redemption_codes','redemption_limits',
       'redemption_ip_limits','credit_ledger','admin_audit','wan_cleanup_cursor','wan_resumes','xpivot_health','xpivot_resumes'))=12
    AND (SELECT count(*) FROM sqlite_master WHERE type='trigger' AND name IN
      ('redeem','redemption_active','reserve','finish','transition','delivery_clock','issue_audit'))=7
    AND EXISTS(SELECT 1 FROM sqlite_master WHERE type='view' AND name='wan_quotes')
    AND EXISTS(SELECT 1 FROM pragma_table_info('users') WHERE name='disabled')
    AND EXISTS(SELECT 1 FROM pragma_table_info('wan_jobs') WHERE name='video_expires_at')
    AND EXISTS(SELECT 1 FROM pragma_table_info('wan_jobs') WHERE name='provider')
    AND EXISTS(SELECT 1 FROM pragma_table_info('model_prices') WHERE name='provider')
    AND EXISTS(SELECT 1 FROM pragma_table_info('model_prices') WHERE name='enabled')
    AND EXISTS(SELECT 1 FROM pragma_table_info('wan_jobs') WHERE name='billing_type')
    AND EXISTS(SELECT 1 FROM pragma_table_info('wan_jobs') WHERE name='upstream_model_id')
    AND EXISTS(SELECT 1 FROM pragma_table_info('wan_jobs') WHERE name='aspect')
    AS ready`,
    )
    .bind()
    .first<{ ready: number }>();
  return row?.ready === 1;
}
// Back-compat alias: structural readiness only, no price-row coupling.
export const paidSchema = paidSchemaReady;
// Historical delivery: only the job table/columns the status, history and
// frame routes read. Independent of model prices and admission switches.
export async function deliveryReady(db: Bindings["DB"] | undefined) {
  if (!db) return false;
  const row = await db
    .prepare(
      `SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='wan_jobs')
    AND EXISTS(SELECT 1 FROM pragma_table_info('wan_jobs') WHERE name='video_expires_at')
    AND EXISTS(SELECT 1 FROM pragma_table_info('wan_jobs') WHERE name='provider')
    AND EXISTS(SELECT 1 FROM pragma_table_info('wan_jobs') WHERE name='model_id')
    AND EXISTS(SELECT 1 FROM pragma_table_info('wan_jobs') WHERE name='aspect')
    AS ready`,
    )
    .bind()
    .first<{ ready: number }>();
  return row?.ready === 1;
}
// New-order admission for one model: schema ready AND that model's own
// price row enabled. Other models' rows are irrelevant.
export async function modelAdmissionReady(
  db: Bindings["DB"] | undefined,
  provider: string,
  priceModel: string,
  resolution: string,
  duration = 5,
) {
  if (!(await paidSchemaReady(db).catch(() => false))) return false;
  const row = await db!
    .prepare(
      `SELECT EXISTS(SELECT 1 FROM model_prices WHERE provider=? AND model=?
      AND resolution=? AND duration=? AND enabled=1) AS ready`,
    )
    .bind(provider, priceModel, resolution, duration)
    .first<{ ready: number }>();
  return row?.ready === 1;
}
// Old databases may predate admin_audit. High-impact admin writes must not
// run unaudited; callers surface this as "database upgrade pending" (503).
export async function adminAuditReady(
  db: Bindings["DB"] | undefined | null,
): Promise<boolean> {
  if (!db) return false;
  const row = await db
    .prepare(
      "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='admin_audit') AS ready",
    )
    .bind()
    .first<{ ready: number }>();
  return row?.ready === 1;
}
export async function unavailable(route?: { provider: string; priceModel: string; resolution: string }) {
  const env = resources();
  if (!isBailianConfigured()) return "PROVIDER_NOT_CONFIGURED";
  if (!storage()) return "STORAGE_NOT_CONFIGURED";
  if (!env.WAN_QUEUE) return "QUEUE_NOT_CONFIGURED";
  const admitted = route
    ? await modelAdmissionReady(env.DB, route.provider, route.priceModel, route.resolution).catch(() => false)
    : await paidSchemaReady(env.DB).catch(() => false);
  if (!generationEnabled() || !admitted) return "GENERATION_UNAVAILABLE";
  return null;
}
export async function wanReady() {
  return !(await unavailable());
}

// Admin ops (todos + changelog) pure logic. GPT
// Keylife-Admin-Todos-Changelog-V1.0 (2026-12-30): status machine
// pending→doing→testing→ready→done→archived, blocked branch with a
// mandatory reason, done requires dual-site production evidence plus a
// recorded Jordan authorization. History is permanent (no DELETE).
// This module is import-free so node --test can exercise it directly.

export const OPS_STATUSES = [
  "pending", "doing", "blocked", "testing", "ready", "done", "archived", "stopped",
] as const;
export type OpsStatus = (typeof OPS_STATUSES)[number];

export const OPS_PRIORITIES = ["P0", "P1", "P2", "P3"] as const;
export type OpsPriority = (typeof OPS_PRIORITIES)[number];

export const OPS_SITES = ["keylife.cyou", "hk.keylife.cyou"] as const;
export type OpsSite = (typeof OPS_SITES)[number];

export type OpsMode = "off" | "read" | "write";

/** OPS_MODE=off|read|write, default off (feature dark until enabled). */
export function opsMode(env: Record<string, string | undefined> = process.env): OpsMode {
  const v = (env.OPS_MODE ?? "").trim().toLowerCase();
  return v === "read" || v === "write" ? v : "off";
}

export function opsImportEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return (env.OPS_IMPORT_ENABLED ?? "").trim() === "1";
}

// Legal transitions. done is only reachable through the complete gate
// (see completionMissing), never through a plain transition.
const TRANSITIONS: Record<OpsStatus, OpsStatus[]> = {
  pending: ["doing", "blocked", "stopped"],
  doing: ["testing", "blocked", "pending", "stopped"],
  blocked: ["doing", "pending", "stopped"],
  testing: ["ready", "doing", "blocked", "stopped"],
  ready: ["testing", "blocked", "stopped"],
  done: ["archived"],
  archived: [],
  stopped: ["pending"],
};

export function canTransition(from: string, to: string): boolean {
  if (!OPS_STATUSES.includes(from as OpsStatus)) return false;
  return TRANSITIONS[from as OpsStatus].includes(to as OpsStatus);
}

export interface TransitionInput {
  from: string;
  to: string;
  reason?: unknown;
}

export function validateTransition(
  input: TransitionInput,
): { ok: true } | { ok: false; status: number; error: string; missing?: string[] } {
  const { from, to } = input;
  if (!OPS_STATUSES.includes(to as OpsStatus))
    return { ok: false, status: 400, error: "未知状态" };
  if (to === "done")
    return {
      ok: false, status: 422,
      error: "完成必须走 complete 接口并提交双站验证证据与 Jordan 授权记录",
      missing: ["complete-endpoint"],
    };
  if (!canTransition(from, to))
    return { ok: false, status: 422, error: `状态不能从 ${from} 转到 ${to}` };
  if (to === "blocked") {
    const reason = typeof input.reason === "string" ? input.reason.trim() : "";
    if (!reason)
      return { ok: false, status: 422, error: "阻塞必须填写原因", missing: ["blocked_reason"] };
  }
  return { ok: true };
}

export interface OpsCheckInput {
  site?: unknown;
  evidence?: unknown;
}
export interface CompletionInput {
  status: string;
  checks?: OpsCheckInput[];
  existingCheckSites?: string[];
  authorization?: { by?: unknown; at?: unknown; note?: unknown } | null;
}

/** Missing pieces for the done gate; empty array means completable. */
export function completionMissing(input: CompletionInput): string[] {
  const missing: string[] = [];
  if (input.status !== "ready") missing.push("status:ready");
  const sites = new Set<string>(input.existingCheckSites ?? []);
  for (const c of input.checks ?? []) {
    if (
      typeof c.site === "string" &&
      OPS_SITES.includes(c.site as OpsSite) &&
      typeof c.evidence === "string" &&
      c.evidence.trim()
    )
      sites.add(c.site);
  }
  for (const site of OPS_SITES) if (!sites.has(site)) missing.push(`check:${site}`);
  const auth = input.authorization;
  if (!auth || auth.by !== "Jordan" || typeof auth.at !== "string" || !auth.at.trim())
    missing.push("authorization:jordan");
  return missing;
}

export function validPriority(v: unknown): v is OpsPriority {
  return typeof v === "string" && OPS_PRIORITIES.includes(v as OpsPriority);
}

/** Page size is fixed at 20 (GPT plan); page is 1-based. */
export function clampPage(v: unknown): { page: number; limit: number; offset: number } {
  const n = Math.trunc(Number(v));
  const page = Number.isSafeInteger(n) && n >= 1 ? Math.min(n, 10000) : 1;
  return { page, limit: 20, offset: (page - 1) * 20 };
}

export const OPS_BODY_LIMIT = 16 * 1024; // 16 KiB request body cap

export function bodyTooLarge(byteLength: number): boolean {
  return byteLength > OPS_BODY_LIMIT;
}

export function validCode(v: unknown): v is string {
  return typeof v === "string" && /^[A-Z0-9][A-Z0-9-]{2,63}$/.test(v);
}

/** First historical import record (Wan 3.0 price cut, already deployed). */
export const OPS_IMPORT_RECORD = {
  code: "KL-WAN3-20261230-105",
  title: "Wan 3.0 六档降价上线",
  description:
    "PR #105 合并 main a522838，双站验证新售价 Wan 3.0 2.0/3.8/7.6、Prime 2.9/5.8/11.3 积分/秒，目录仍 156。真测 EVA 实扣 ¥0.22/¥0.32。",
  priority: "P1" as OpsPriority,
  status: "done" as OpsStatus,
  changelog: {
    title: "Wan 3.0 降价",
    body: "Wan 3.0 与 Prime 六档售价按新进货价×1.8 下调 44–61%，双站已上线验证。",
  },
  checks: [
    { site: "keylife.cyou" as OpsSite, evidence: "双站 /api/mode 新售价一致，关键页 200（2026-12-30 部署验证）" },
    { site: "hk.keylife.cyou" as OpsSite, evidence: "双站 /api/mode 新售价一致，关键页 200（2026-12-30 部署验证）" },
  ],
  authorization: { by: "Jordan", at: "2026-12-30T16:03:59+08:00", note: "批准合并部署降价" },
};

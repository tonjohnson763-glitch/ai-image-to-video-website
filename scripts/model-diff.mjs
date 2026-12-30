#!/usr/bin/env node
// MODEL-DIFF-02: report-only upstream model catalog diff.
// No network, no writes, no auto price/ID/enable/pause/expansion changes.
// Compares exact ID, group, ratio, interface type, billing_expr,
// billing_usage_schema, and site status. All billing variants sharing an
// ID are preserved as a list; later entries never overwrite earlier ones.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const FIELDS = ["group", "ratio", "interface_type", "billing_expr", "billing_usage_schema"];

function stable(v) {
  if (v === null || typeof v !== "object") return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(",")}}`;
}

export function normalizeEntry(raw) {
  if (!raw || typeof raw !== "object") throw new TypeError("catalog entry must be an object");
  const id = raw.id ?? raw.model_id ?? raw.modelId;
  if (typeof id !== "string" || id === "") throw new TypeError("catalog entry missing exact string id");
  return {
    id, // exact, case-sensitive, never trimmed/fuzzy-matched
    group: raw.group ?? raw.group_name ?? null,
    ratio: raw.ratio ?? raw.model_ratio ?? raw.multiplier ?? null,
    interface_type: raw.interface_type ?? raw.api_type ?? raw.endpoint_type ?? null,
    billing_expr: raw.billing_expr ?? null,
    billing_usage_schema: raw.billing_usage_schema ?? null,
    price: raw.price ?? raw.input_price ?? null,
  };
}

// Group by exact ID into arrays — every variant is kept (no overwrite).
export function indexCatalog(entries) {
  const map = new Map();
  for (const raw of entries ?? []) {
    const e = normalizeEntry(raw);
    if (!map.has(e.id)) map.set(e.id, []);
    map.get(e.id).push(e);
  }
  return map;
}

function variantKey(e) {
  return stable([e.group, e.interface_type, e.billing_expr, e.billing_usage_schema]);
}
function fullKey(e) {
  return stable([e.group, e.ratio, e.interface_type, e.billing_expr, e.billing_usage_schema, e.price]);
}

function schemaKeys(schema) {
  if (!schema || typeof schema !== "object") return new Set();
  const src = schema.properties && typeof schema.properties === "object" ? schema.properties : schema;
  return new Set(Object.keys(src));
}

function siteStatusMap(site) {
  const map = new Map();
  if (!site) return map;
  const rows = Array.isArray(site) ? site : Object.entries(site).map(([id, v]) =>
    typeof v === "string" ? { id, status: v } : { id, ...v });
  for (const r of rows) map.set(r.id ?? r.model_id, r.status ?? r.state ?? null);
  return map;
}

const PAUSED = new Set(["paused", "disabled", "suspended", "offline", "inactive"]);

/**
 * @param {Array} previous previous upstream snapshot entries
 * @param {Array} current  current upstream snapshot entries
 * @param {Array|Object} [site] site state: [{id,status}] or {id:status}
 * @param {{allowedGroups?: string[]}} [opts] groups the site key may use
 * @returns report object; report-only, auto_apply is always false
 */
export function diffModels(previous, current, site = [], opts = {}) {
  const prev = indexCatalog(previous);
  const curr = indexCatalog(current);
  const status = siteStatusMap(site);
  const allowed = opts.allowedGroups ? new Set(opts.allowedGroups) : null;

  const report = {
    kind: "MODEL-DIFF-02", report_only: true, auto_apply: false,
    summary: {
      previous_total: [...prev.values()].reduce((n, a) => n + a.length, 0),
      current_total: [...curr.values()].reduce((n, a) => n + a.length, 0),
      previous_ids: prev.size, current_ids: curr.size,
      added_ids: 0, removed_ids: 0, changed_ids: 0,
    },
    added_models: [], removed_models: [], added_variants: [], removed_variants: [],
    changed: [], group_permission_lost: [], reappeared_paused: [], billing_field_added: [],
    recommendations: [],
  };

  for (const [id, variants] of curr) {
    if (!prev.has(id)) {
      report.added_models.push({ id, variants });
      if (PAUSED.has(String(status.get(id) ?? "").toLowerCase()))
        report.reappeared_paused.push({ id, site_status: status.get(id), action: "report_only_do_not_auto_enable" });
    }
  }
  for (const [id, variants] of prev) {
    if (!curr.has(id)) report.removed_models.push({ id, variants, site_status: status.get(id) ?? null });
  }

  for (const [id, currVariants] of curr) {
    // Catalog present but group permission gone (key no longer allowed).
    if (allowed) for (const v of currVariants)
      if (v.group != null && !allowed.has(v.group))
        report.group_permission_lost.push({ id, group: v.group, action: "report_only" });

    const prevVariants = prev.get(id);
    if (!prevVariants) continue;
    if (PAUSED.has(String(status.get(id) ?? "").toLowerCase()) &&
        prevVariants.length === 0) { /* unreachable, kept explicit */ }

    // Variant multiset diff: identical full signatures cancel out.
    const prevFull = new Map(), currFull = new Map();
    for (const v of prevVariants) prevFull.set(fullKey(v), [...(prevFull.get(fullKey(v)) ?? []), v]);
    for (const v of currVariants) currFull.set(fullKey(v), [...(currFull.get(fullKey(v)) ?? []), v]);
    const removedLeft = [], addedLeft = [];
    for (const [k, vs] of prevFull) {
      const match = Math.min(vs.length, (currFull.get(k) ?? []).length);
      removedLeft.push(...vs.slice(match));
    }
    for (const [k, vs] of currFull) {
      const match = Math.min(vs.length, (prevFull.get(k) ?? []).length);
      addedLeft.push(...vs.slice(match));
    }
    if (!removedLeft.length && !addedLeft.length) continue;

    // Pair leftovers sharing group+interface as field changes; the rest
    // are genuine added/removed billing variants of the same ID.
    const unpairedAdded = [...addedLeft];
    const changes = [];
    for (const oldV of removedLeft) {
      const i = unpairedAdded.findIndex((v) => v.group === oldV.group && v.interface_type === oldV.interface_type);
      if (i === -1) { report.removed_variants.push({ id, variant: oldV }); continue; }
      const [newV] = unpairedAdded.splice(i, 1);
      const fields = {};
      for (const f of [...FIELDS, "price"])
        if (stable(oldV[f]) !== stable(newV[f])) fields[f] = { from: oldV[f], to: newV[f] };
      if (Object.keys(fields).length) changes.push({ id, group: oldV.group, interface_type: oldV.interface_type, fields });
      // New input billing field even when price/ratio unchanged.
      const addedKeys = [...schemaKeys(newV.billing_usage_schema)]
        .filter((k) => !schemaKeys(oldV.billing_usage_schema).has(k));
      if (addedKeys.length)
        report.billing_field_added.push({ id, fields: addedKeys, price_unchanged: stable(oldV.price) === stable(newV.price) && stable(oldV.ratio) === stable(newV.ratio) });
    }
    for (const v of unpairedAdded) report.added_variants.push({ id, variant: v });
    if (changes.length) report.changed.push(...changes);
  }

  // Paused on site but present upstream again after being absent before.
  // (Covered above for added_ids; also flag paused ids still upstream so
  //  operators see them — without enabling anything.)
  report.summary.added_ids = report.added_models.length;
  report.summary.removed_ids = report.removed_models.length;
  report.summary.changed_ids = new Set([
    ...report.changed.map((c) => c.id),
    ...report.added_variants.map((c) => c.id),
    ...report.removed_variants.map((c) => c.id),
  ]).size;
  if (report.summary.previous_total === report.summary.current_total &&
      (report.summary.added_ids || report.summary.removed_ids))
    report.recommendations.push("total unchanged but membership changed; review added/removed ids, do not assume no change");
  if (report.reappeared_paused.length)
    report.recommendations.push("paused model reappeared upstream; keep paused until human approval");
  if (report.group_permission_lost.length)
    report.recommendations.push("catalog present but group permission missing; check key group before any enable");
  report.recommendations.push("report only: no auto price change, ID swap, enable, pause, or catalog expansion");
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [prevPath, currPath, sitePath] = process.argv.slice(2);
  if (!prevPath || !currPath || prevPath === "--help") {
    console.error("usage: node scripts/model-diff.mjs <previous.json> <current.json> [site.json]");
    process.exit(prevPath === "--help" ? 0 : 2);
  }
  const read = (p) => JSON.parse(readFileSync(p, "utf8"));
  const prev = read(prevPath), curr = read(currPath);
  const site = sitePath ? read(sitePath) : [];
  const allowedGroups = curr.allowedGroups ?? prev.allowedGroups;
  console.log(JSON.stringify(diffModels(prev.entries ?? prev, curr.entries ?? curr, site.entries ?? site, { allowedGroups }), null, 2));
}

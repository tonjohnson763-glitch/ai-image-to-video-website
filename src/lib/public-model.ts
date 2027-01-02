// Public-facing model identity: never expose upstream supplier names,
// channel aliases or internal ids in pages/APIs. Internal ids stay
// server-side; public ids are accepted back and mapped (legacy internal
// ids also still accepted for compatibility).
export function publicModelId(id: string): string {
  if (id.startsWith("eva-req-")) return "vr-" + id.slice(8);
  if (id.startsWith("eva-llm-")) return "llm-" + id.slice(8);
  if (id.startsWith("eva-img-")) return "img-" + id.slice(8);
  if (id.startsWith("eva-")) return "v-" + id.slice(4);
  if (id.startsWith("xpivot-")) return "v-" + id.slice(7);
  return id;
}
export function internalModelCandidates(id: string): string[] {
  if (id.startsWith("vr-")) return ["eva-req-" + id.slice(3), id];
  if (id.startsWith("llm-")) return ["eva-llm-" + id.slice(4), id];
  if (id.startsWith("img-")) return ["eva-img-" + id.slice(4), id];
  if (id.startsWith("v-")) return ["eva-" + id.slice(2), "xpivot-" + id.slice(2), id];
  return [id];
}
// Channel alias tokens -> neutral tier labels. Base model name kept.
const ALIASES: [RegExp, string][] = [
  [/线路\s*[A-Za-z]+/g, "档位"],
  [/官转\s*[A-Za-z]*/g, "档位"],
  [/特价\s*[A-Za-z]*/g, "档位"],
  [/满血/g, "档位"],
  [/海外版|overseas/gi, "国际版"],
  [/\bNV\b|\bAC\b/g, "档位"],
  [/Draft\s*[A-Za-z]*/gi, "档位"],
  [/\(EVA\)|EVA\s*/gi, ""],
  [/玄枢/g, ""],
];
export function cleanDisplayName(name: string): string {
  let out = name;
  for (const [re, rep] of ALIASES) out = out.replace(re, rep);
  return out.replace(/\s{2,}/g, " ").replace(/档位(?:\s*(?:·\s*)?档位)+/g, "档位").trim();
}
export function cleanDesc(desc: string): string {
  return desc
    .replace(/EVA按秒/g, "按秒计费").replace(/EVA按次/g, "按次计费")
    .replace(/EVA\s*/gi, "").replace(/上游/g, "服务");
}
export const round01 = (n: number) => Math.round(n * 10) / 10;
// Per-second sale prices keep 4-decimal precision: rounding them to 0.1
// made the client quote disagree with the server charge (409 on submit).
const round4 = (n: number) => Math.round(n * 1000000) / 1000000; // 6dp: token 预估每秒积分需更高精度与服务端报价一致
const PRICE_KEYS = new Set(["credits5s","credits","creditsPerImage","creditsPerCall","inputCreditsPerM","outputCreditsPerM"]);
const DROP_KEYS = new Set(["provider","upstreamUnavailable","testSpec","priceKnown","upstream"]);
export function sanitizePublicModel<T extends Record<string, unknown>>(m: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(m)) {
    if (DROP_KEYS.has(k)) continue;
    if (k === "id" && typeof v === "string") { out.id = publicModelId(v); continue; }
    if (k === "name" && typeof v === "string") { out.name = cleanDisplayName(v); continue; }
    if (k === "desc" && typeof v === "string") { out.desc = cleanDesc(v); continue; }
    if (k === "creditsPerSecond" && typeof v === "number") { out[k] = round4(v); continue; }
    if (PRICE_KEYS.has(k) && typeof v === "number") { out[k] = round01(v); continue; }
    if ((k === "creditsByResolution" || k === "creditsPerSecondByResolution") && v && typeof v === "object") {
      const round = k === "creditsPerSecondByResolution" ? round4 : round01;
      out[k] = Object.fromEntries(Object.entries(v as Record<string, number>).map(([r, n]) => [r, round(n)]));
      continue;
    }
    out[k] = v;
  }
  return out;
}
export function publicErrorCode(code: string): string {
  return code.replace(/^EVA_/, "MODEL_").replace(/^EVA$/, "MODEL");
}

// Top-level mode label shared by /api/mode and the admin overview (E-5.4A).
// Pure functions: callers decide per-provider readiness; this only maps the
// combination to a stable mode/label pair. No secrets, no env reads here.
export type TopLevelMode = "mock" | "bailian" | "xpivot" | "eva" | "multi";

export function topLevelMode(
  wanReady: boolean,
  xpivotReady: boolean,
  evaReady = false,
): { mode: TopLevelMode; label: string } {
  const ready = [wanReady, xpivotReady, evaReady].filter(Boolean).length;
  if (ready > 1) return { mode: "multi", label: "多模型可用" };
  if (evaReady) return { mode: "eva", label: "EVA 多模型 · 内测" };
  if (xpivotReady) return { mode: "xpivot", label: "玄枢 Seedance · 5 秒" };
  if (wanReady) return { mode: "bailian", label: "HappyWan · 5 秒" };
  return { mode: "mock", label: "演示模式" };
}

// Admin-facing XuanShu state. Deliberately independent of the internal
// allowlist: internal vs public is decided only by PAID_ACCESS, so an empty
// allowlist still reports "internal" (switches on, not yet public) instead
// of looking closed. "paused" covers health-paused and not-ready (schema /
// price row / bindings missing, e.g. production DB still on 0007).
export type XpivotAdminStatus = "closed" | "internal" | "public" | "paused";

export const XPIVOT_STATUS_LABELS: Record<XpivotAdminStatus, string> = {
  closed: "关闭",
  internal: "内部测试",
  public: "公开",
  paused: "暂停",
};

export function xpivotAdminStatus(input: {
  switchesOn: boolean;
  ready: boolean;
  paused: boolean;
  publicAccess: boolean;
}): XpivotAdminStatus {
  if (!input.switchesOn) return "closed";
  if (input.paused || !input.ready) return "paused";
  return input.publicAccess ? "public" : "internal";
}

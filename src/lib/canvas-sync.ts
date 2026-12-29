// Canvas cloud-sync payload validation (pure, unit-testable).
// Reuses the strict import validator so cloud data can never be a shape
// the canvas itself would refuse to import.
import { buildCanvasExport, parseCanvasImport } from "./canvas-history.ts";

export const CANVAS_SYNC_MAX_BYTES = 1_900_000; // Leave headroom for other D1 columns.
export const CANVAS_SYNC_WARNING_BYTES = CANVAS_SYNC_MAX_BYTES * 0.8;

export function canvasPayload(state: Parameters<typeof buildCanvasExport>[0]) {
  const file = buildCanvasExport(state);
  const data = JSON.stringify(file);
  const bytes = typeof TextEncoder === "undefined"
    ? new Blob([data]).size : new TextEncoder().encode(data).byteLength;
  return { file, data, bytes, oversized: bytes > CANVAS_SYNC_MAX_BYTES };
}
export const CANVAS_SYNC_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export interface CanvasSyncPayload {
  id: string;
  name: string;
  /** Serialized export-format JSON stored verbatim in D1. */
  data: string;
  baseVersion: number; // 0 = create
}

export type CanvasSyncResult =
  | { ok: true; payload: CanvasSyncPayload }
  | { ok: false; error: string; status: number };

export function validateCanvasSyncBody(body: unknown): CanvasSyncResult {
  if (!body || typeof body !== "object") return { ok: false, error: "请求格式不正确", status: 400 };
  const b = body as Record<string, unknown>;
  const id = typeof b.id === "string" ? b.id.trim() : "";
  if (!CANVAS_SYNC_ID_RE.test(id)) return { ok: false, error: "项目 id 不正确", status: 400 };
  const baseVersion = b.baseVersion;
  if (typeof baseVersion !== "number" || !Number.isInteger(baseVersion) || baseVersion < 0) {
    return { ok: false, error: "版本号不正确", status: 400 };
  }
  if (!b.state || typeof b.state !== "object") return { ok: false, error: "画布数据缺失", status: 400 };
  const state = b.state as { nodes?: unknown; edges?: unknown; viewport?: unknown; projectName?: unknown };
  if (!Array.isArray(state.nodes) || !Array.isArray(state.edges)) {
    return { ok: false, error: "画布数据结构不正确", status: 400 };
  }
  const { file, data, oversized } = canvasPayload({
    nodes: state.nodes as never[],
    edges: state.edges as never[],
    viewport: (state.viewport ?? { x: 0, y: 0, k: 1 }) as never,
    projectName: typeof state.projectName === "string" ? state.projectName : "未命名项目",
  });
  if (oversized) {
    return { ok: false, error: "画布数据超过 1,900,000 字节 云同步上限，请导出 JSON 本地保存", status: 413 };
  }
  const parsed = parseCanvasImport(data);
  if (!parsed.ok) return { ok: false, error: `画布数据校验失败：${parsed.error}`, status: 400 };
  const name = (typeof b.name === "string" && b.name.trim() ? b.name.trim() : file.projectName).slice(0, 80);
  return { ok: true, payload: { id, name, data, baseVersion } };
}

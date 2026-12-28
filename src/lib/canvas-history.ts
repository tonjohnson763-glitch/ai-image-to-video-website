// 画布撤销/重做历史栈 + 项目 JSON 导出/导入校验（纯逻辑，可单测）。
// 历史栈存变更前的完整画布快照；上限 50，超出丢弃最旧一条。
// 导入校验严格：结构不对直接拒绝，调用方不改动现有画布。

export const CANVAS_HISTORY_LIMIT = 50;
export const CANVAS_EXPORT_KIND = "keylife-canvas-project";
export const CANVAS_EXPORT_VERSION = 1;

export class UndoHistory<T> {
  private past: T[] = [];
  private future: T[] = [];
  private readonly limit: number;

  constructor(limit: number = CANVAS_HISTORY_LIMIT) {
    this.limit = Math.max(1, limit);
  }

  /** 记录一次变更前的快照；新变更使重做栈失效。 */
  push(snapshot: T): void {
    this.past.push(snapshot);
    if (this.past.length > this.limit) {
      this.past.splice(0, this.past.length - this.limit);
    }
    this.future = [];
  }

  /** 撤销：返回上一快照，当前状态进重做栈；无可撤销返回 null。 */
  undo(current: T): T | null {
    const prev = this.past.pop();
    if (prev === undefined) return null;
    this.future.push(current);
    return prev;
  }

  /** 重做：返回下一快照，当前状态回撤销栈；无可重做返回 null。 */
  redo(current: T): T | null {
    const next = this.future.pop();
    if (next === undefined) return null;
    this.past.push(current);
    if (this.past.length > this.limit) {
      this.past.splice(0, this.past.length - this.limit);
    }
    return next;
  }

  clear(): void {
    this.past = [];
    this.future = [];
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  get size(): number {
    return this.past.length;
  }
}

export type CanvasNodeKind = "text" | "script" | "image" | "video" | "audio";

export interface CanvasNodeLike {
  id: string;
  kind: CanvasNodeKind;
  x: number;
  y: number;
  data: Record<string, unknown>;
}

export interface CanvasEdgeLike {
  id: string;
  from: string;
  to: string;
}

export interface CanvasViewportLike {
  x: number;
  y: number;
  k: number;
}

export interface CanvasProjectState {
  nodes: CanvasNodeLike[];
  edges: CanvasEdgeLike[];
  viewport: CanvasViewportLike;
  projectName: string;
}

export interface CanvasExportFile extends CanvasProjectState {
  kind: typeof CANVAS_EXPORT_KIND;
  version: typeof CANVAS_EXPORT_VERSION;
  exportedAt: string;
}

export function buildCanvasExport(
  state: {
    nodes: readonly unknown[];
    edges: readonly unknown[];
    viewport: CanvasViewportLike;
    projectName?: string;
  },
  now: Date = new Date(),
): CanvasExportFile {
  return {
    kind: CANVAS_EXPORT_KIND,
    version: CANVAS_EXPORT_VERSION,
    exportedAt: now.toISOString(),
    projectName: state.projectName || "未命名项目",
    nodes: state.nodes as CanvasNodeLike[],
    edges: state.edges as CanvasEdgeLike[],
    viewport: state.viewport,
  };
}

const NODE_KINDS: ReadonlySet<string> = new Set([
  "text",
  "script",
  "image",
  "video",
  "audio",
]);

// 节点 data 只保留已知字段；taskId/status/progress/error 是生成中的
// 临时状态，导入后不恢复轮询，避免导入别人的任务号继续查状态。
const STRING_DATA_KEYS: ReadonlySet<string> = new Set([
  "text",
  "imageName",
  "prompt",
  "negativePrompt",
  "camera",
  "aspect",
  "speed",
  "model",
  "billingMode",
  "modelSecond",
  "modelRequest",
  "resolution",
  "imageModel",
  "videoUrl",
  "audioName",
]);
const DATA_URL_KEYS: ReadonlySet<string> = new Set(["imageDataUrl", "audioDataUrl"]);
const MAX_NODES = 500;
const MAX_EDGES = 1000;
const MAX_TEXT_LEN = 20000;
const MAX_DATA_URL_LEN = 16 * 1024 * 1024;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function sanitizeNodeData(raw: Record<string, unknown>): Record<string, unknown> | null {
  const data: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined || value === null) continue;
    if (DATA_URL_KEYS.has(key)) {
      if (typeof value !== "string" || value.length > MAX_DATA_URL_LEN) return null;
      data[key] = value;
    } else if (STRING_DATA_KEYS.has(key)) {
      if (typeof value !== "string" || value.length > MAX_TEXT_LEN) return null;
      data[key] = value;
    } else if (key === "duration") {
      if (!isFiniteNumber(value)) return null;
      data[key] = Math.min(30, Math.max(1, value));
    } else if (key === "demo") {
      if (typeof value !== "boolean") return null;
      data[key] = value;
    } else if (key === "images") {
      if (
        !Array.isArray(value) ||
        value.length > 16 ||
        value.some((v) => typeof v !== "string" || v.length > MAX_DATA_URL_LEN)
      ) {
        return null;
      }
      data[key] = value;
    }
    // 未知字段（含 taskId/status/progress/error）直接丢弃，不报错。
  }
  return data;
}

export type CanvasImportResult =
  | { ok: true; state: CanvasProjectState }
  | { ok: false; error: string };

/**
 * 解析并校验导入的画布 JSON。接受本应用导出的文件
 * （kind=keylife-canvas-project），也接受裸 {nodes,edges} 结构。
 * 任何结构问题都返回 ok:false，调用方保留现有画布不动。
 */
export function parseCanvasImport(text: string): CanvasImportResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: "文件不是有效的 JSON" };
  }
  if (!isRecord(parsed)) return { ok: false, error: "文件结构不正确" };
  if ("kind" in parsed && parsed.kind !== CANVAS_EXPORT_KIND) {
    return { ok: false, error: "不是本站导出的画布项目文件" };
  }
  if (
    "version" in parsed &&
    (!isFiniteNumber(parsed.version) || parsed.version > CANVAS_EXPORT_VERSION)
  ) {
    return { ok: false, error: "文件版本过新，请更新页面后再导入" };
  }
  if (!Array.isArray(parsed.nodes) || !Array.isArray(parsed.edges)) {
    return { ok: false, error: "文件缺少节点或连线数据" };
  }
  if (parsed.nodes.length > MAX_NODES) {
    return { ok: false, error: `节点太多（最多 ${MAX_NODES} 个）` };
  }
  if (parsed.edges.length > MAX_EDGES) {
    return { ok: false, error: `连线太多（最多 ${MAX_EDGES} 条）` };
  }

  const nodes: CanvasNodeLike[] = [];
  const ids = new Set<string>();
  for (const raw of parsed.nodes) {
    if (!isRecord(raw)) return { ok: false, error: "有节点结构不正确" };
    const { id, x, y } = raw;
    // 旧版 prompt 节点迁移为文本节点，与本地存档加载保持一致。
    const kind = raw.kind === "prompt" ? "text" : raw.kind;
    if (typeof id !== "string" || !id || ids.has(id)) {
      return { ok: false, error: "有节点编号缺失或重复" };
    }
    if (typeof kind !== "string" || !NODE_KINDS.has(kind)) {
      return { ok: false, error: "有节点类型不支持" };
    }
    if (!isFiniteNumber(x) || !isFiniteNumber(y)) {
      return { ok: false, error: "有节点位置不正确" };
    }
    if (!isRecord(raw.data)) return { ok: false, error: "有节点数据不正确" };
    const data = sanitizeNodeData(raw.data);
    if (!data) return { ok: false, error: "有节点数据字段不正确" };
    if (kind === "text" && typeof data.text !== "string") {
      data.text = typeof data.prompt === "string" ? data.prompt : "";
    }
    ids.add(id);
    nodes.push({ id, kind: kind as CanvasNodeKind, x, y, data });
  }

  const edges: CanvasEdgeLike[] = [];
  const edgeIds = new Set<string>();
  for (const raw of parsed.edges) {
    if (!isRecord(raw)) return { ok: false, error: "有连线结构不正确" };
    const { id, from, to } = raw;
    if (typeof id !== "string" || !id || edgeIds.has(id)) {
      return { ok: false, error: "有连线编号缺失或重复" };
    }
    if (
      typeof from !== "string" ||
      typeof to !== "string" ||
      !ids.has(from) ||
      !ids.has(to) ||
      from === to
    ) {
      return { ok: false, error: "有连线指向不存在的节点" };
    }
    edgeIds.add(id);
    edges.push({ id, from, to });
  }

  let viewport: CanvasViewportLike = { x: 0, y: 0, k: 1 };
  if (parsed.viewport !== undefined) {
    if (!isRecord(parsed.viewport)) return { ok: false, error: "视图数据不正确" };
    const { x, y, k } = parsed.viewport;
    if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(k) || k <= 0) {
      return { ok: false, error: "视图数据不正确" };
    }
    viewport = { x, y, k: Math.min(2.5, Math.max(0.2, k)) };
  }

  const projectName =
    typeof parsed.projectName === "string" && parsed.projectName.trim()
      ? parsed.projectName.slice(0, 100)
      : "未命名项目";

  return { ok: true, state: { nodes, edges, viewport, projectName } };
}

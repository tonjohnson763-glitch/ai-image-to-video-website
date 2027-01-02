// 无限画布（LibTV 式布局借鉴）：左竖排工具栏 + 顶栏项目/画布标签 +
// 深色点阵画布 + 双击创建节点菜单 + 中央空状态四卡与 AI 输入条。
// 只借鉴通用布局模式，不复制 LibTV 品牌/文案/素材。
// 节点：文本/脚本/图片/视频/音频，div 节点 + SVG 连线 + Pointer Events
// 平移缩放，不引 React Flow。生成复用现有接口：视频 /api/generate +
// /api/status/[id]，图片 /api/image/generate + /api/image/status/[id]；
// 无密钥时后端返回演示占位并明确标注。画布状态存 localStorage。

"use client";
import { usePanelFocus } from "@/lib/use-panel-focus";
import { withDeadline, upgradeMessage, RequestKeys } from "@/lib/generation-client";
import { prepareImage, uploadError } from "@/lib/image-upload";
import { AUDIO_ACCEPT, IMAGE_ACCEPT, copyText, safeStorage } from "@/lib/browser-compat";

import { canvasGestures } from "@/lib/canvas-gestures";
import { canvasPayload, CANVAS_SYNC_WARNING_BYTES, CANVAS_SYNC_MAX_BYTES } from "@/lib/canvas-sync";
import { canvasReplica, SyncFailure, type Remote } from "@/lib/canvas-replica";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState} from "react";
import { CAMERA_MOTIONS, DEFAULT_NEGATIVE_PROMPT, PROMPT_PRESETS} from "@/lib/presets";
import { useVideoMode } from "@/lib/use-video-mode";
import { ASPECT_LABELS, DURATION_PRESETS, resolutionOptions, defaultResolution, videoCredits, videoStartingPrice, billingModeOf, modelsForBilling, type BillingMode, type ImageModelPublic, canvasModelName, migrateLegacyModelId} from "@/lib/public-models";
import AuthBar, { type AuthUserInfo } from "@/components/AuthBar";
import { userStorageKey } from "@/lib/user-storage";
import { UndoHistory, buildCanvasExport, parseCanvasImport } from "@/lib/canvas-history";

const DAILY_LIMIT = 3;
const QUOTA_KEY = "i2v-quota";
const CANVAS_KEY = "i2v-canvas-v1"; // suffixed per account via userStorageKey
const HISTORY_KEY = "i2v-history";
const NODE_W = 300;

type NodeKind = "text" | "script" | "image" | "video" | "audio";
type TaskStatus = "queued" | "processing" | "completed" | "failed";

interface NodeData {
text?: string;
imageDataUrl?: string;
imageName?: string;
images?: string[];
prompt?: string;
negativePrompt?: string;
camera?: string;
duration?: number;
aspect?: string;
speed?: "relax" | "fast";
model?: string;
billingMode?: BillingMode;
modelSecond?: string;
modelRequest?: string;
resolution?: string;
imageModel?: string;
videoUrl?: string;
audioDataUrl?: string;
audioName?: string;
status?: TaskStatus | "succeeded";
progress?: number;
taskId?: string;
error?: string;
demo?: boolean;
}

interface CNode { id: string; kind: NodeKind; x: number; y: number; data: NodeData}
interface CEdge { id: string; from: string; to: string}
interface Viewport { x: number; y: number; k: number}
interface CanvasState { nodes: CNode[]; edges: CEdge[]; viewport: Viewport; projectName?: string}

const KIND_LABEL: Record<NodeKind, string> = {
text: "文本", script: "脚本", image: "图片", video: "视频", audio: "音频素材",
};
const KIND_ICON: Record<NodeKind, string> = {
text: "▤", script: "✎", image: "▦", video: "▶", audio: "♪",
};
const KIND_COLOR: Record<NodeKind, string> = {
text: "border-[#83E3BF]/60", script: "border-[#83E3BF]/60",
image: "border-[#83E3BF]/60", video: "border-emerald-500/60", audio: "border-[#83E3BF]/60",
};
const SCRIPT_TEMPLATES = [
{ name: "原创剧本", text: "夜景阳台，城市灯光虚化\n女主推开木门走进烛光摇曳的阁楼\n缓步向前，回眸微笑\n中近景缓慢推进\n无"},
{ name: "舞蹈分镜", text: "舞台暖光\n舞者居中\n转身、抬手、定格\n固定中景，轻微推近\n跟随音乐鼓点"},
{ name: "带货脚本", text: "产品特写推近\n展示使用效果\n手持产品微笑介绍\n品牌定格"},
];

function uid(): string {
return Math.random().toString(36).slice(2, 9) + Date.now().toString(36);
}
function todayStr(): string { return new Date().toISOString().slice(0, 10);}
function readQuotaUsed(): number {
try {
const raw = safeStorage.getItem(QUOTA_KEY);
if (!raw) return 0;
const p = JSON.parse(raw) as { date?: string; used?: number};
return p.date === todayStr()? (p.used?? 0): 0;
} catch { return 0;}
}

function emptyState(): CanvasState {
return { nodes: [], edges: [], viewport: { x: 0, y: 0, k: 1}, projectName: "未命名项目"};
}

function loadState(userId: string | null = null): CanvasState {
try {
const raw = safeStorage.getItem(userStorageKey(CANVAS_KEY, userId));
if (!raw) return emptyState();
const parsed = JSON.parse(raw) as CanvasState & { nodes: (CNode & { kind: string})[]};
if (!Array.isArray(parsed.nodes) ||!Array.isArray(parsed.edges)) return emptyState();
// 旧版 prompt 节点迁移为文本节点
const nodes = parsed.nodes.map((n) => ({
...n,
kind: ((n.kind as string) === "prompt" ? "text" : n.kind) as NodeKind,
data: (n.kind as string) === "prompt" ? {...n.data, text: n.data.text ?? n.data.prompt ?? ""} : n.data,
}));
return { nodes, edges: parsed.edges, viewport: parsed.viewport?? { x: 0, y: 0, k: 1}, projectName: parsed.projectName?? "未命名项目"};
} catch { return emptyState();}
}

function defaultData(kind: NodeKind): NodeData {
if (kind === "text") return { text: ""};
if (kind === "script") return { text: SCRIPT_TEMPLATES[0].text};
if (kind === "image") return { prompt: "", aspect: "9:16"};
if (kind === "video") return {
prompt: "", negativePrompt: DEFAULT_NEGATIVE_PROMPT,
camera: CAMERA_MOTIONS[1].name, duration: 5, aspect: "9:16", billingMode: "request", resolution: "720P",
};
return {};
}

interface HistoryItem { id: string; prompt: string; videoUrl: string | null; createdAt: string}
interface HotPrompt { title?: string; prompt?: string; category?: string; author?: string; sourceUrl?: string }

export default function CanvasPage() {
  const [user, setUser] = useState<AuthUserInfo | null>(null);
  // A new owner gets independent state, refs, undo history and async callbacks.
  return <OwnedCanvas key={user?.id ?? "guest"} user={user} setUser={setUser} />;
}

function OwnedCanvas({ user, setUser }: {
  user: AuthUserInfo | null;
  setUser: (next: AuthUserInfo | null) => void;
}) {
// Restore the owner-specific draft in the existing effect after hydration.
const [state, setState] = useState<CanvasState>(emptyState);
const [selected, setSelected] = useState<string | null>(null);
const [pendingFrom, setPendingFrom] = useState<string | null>(null);

const [quotaUsed, setQuotaUsed] = useState<number>(() =>
typeof window === "undefined"? 0: readQuotaUsed());
const [saveWarn, setSaveWarn] = useState(false);
const [notice, setNotice] = useState<string | null>(null);
const [syncStatus, setSyncStatus] = useState("正在读取画布…");
const [bytes, setBytes] = useState(0);
const oversized = bytes > CANVAS_SYNC_MAX_BYTES;
const synced = syncStatus === "已云同步" || syncStatus === "已从云端同步";
const [syncConflict, setSyncConflict] = useState<Remote<CanvasState> | null>(null);
const [localSaved, setLocalSaved] = useState(false);
const [syncRetry, setSyncRetry] = useState(false);
const replica = useRef<ReturnType<typeof canvasReplica<CanvasState>> | null>(null);
const recordEdit = useRef<((next: CanvasState) => void) | null>(null);
const [menu, setMenu] = useState<{ sx: number; sy: number; wx: number; wy: number} | null>(null);
usePanelFocus(menu, "#canvas-add-menu");
const [panel, setPanel] = useState<null | "nodes" | "square" | "assets" | "all" | "director" | "editor">(null);

const [trimStart, setTrimStart] = useState(0);
const [trimEnd, setTrimEnd] = useState(5);
const [playSpeed, setPlaySpeed] = useState(1);
const [aiInput, setAiInput] = useState("");
const [history, setHistory] = useState<HistoryItem[]>([]);
const [hot, setHot] = useState<HotPrompt[]>([]);

const containerRef = useRef<HTMLDivElement>(null);
const gestures = useRef<ReturnType<typeof canvasGestures> | null>(null);
const uploadRef = useRef<HTMLInputElement>(null);
const uploadPosRef = useRef<{ x: number; y: number} | null>(null);
const importRef = useRef<HTMLInputElement>(null);

const { nodes, edges, viewport} = state;
const remaining = Math.max(0, DAILY_LIMIT - quotaUsed);
const videoMode = useVideoMode(user);
const catalog = videoMode.catalog;
const secondModels = videoMode.secondModels;
const requestModels = videoMode.requestModels;
const otherModels = videoMode.otherModels;
const [imageModels, setImageModels] = useState<ImageModelPublic[]>([]);
useEffect(() => { let live = true; fetch("/api/mode?scope=image", { cache: "no-store" }).then((r) => r.json()).then((d) => { if (live && Array.isArray(d.imageModels)) setImageModels(d.imageModels); }).catch(() => {}); return () => { live = false; }; }, []);
// Migrate legacy saved model ids in canvas nodes to current public ids.
useEffect(() => {
  if (!catalog.length && !imageModels.length) return;
  const videoIds = new Set(catalog.map((m) => m.id));
  const imageIds = new Set(imageModels.map((m) => m.id));
  setState((prev) => {
    let changed = false;
    const nodes = prev.nodes.map((n) => {
      const data = { ...n.data };
      for (const field of ["model", "modelSecond", "modelRequest"] as const) {
        const migrated = migrateLegacyModelId(videoIds, data[field]);
        if (migrated !== data[field]) { data[field] = migrated; changed = true; }
      }
      const migratedImage = migrateLegacyModelId(imageIds, data.imageModel);
      if (migratedImage !== data.imageModel) { data.imageModel = migratedImage; changed = true; }
      return changed ? { ...n, data } : n;
    });
    return changed ? { ...prev, nodes } : prev;
  });
}, [catalog, imageModels, state]);

// 撤销/重做：节点/连线变更前把完整快照入栈（上限 50）；
// 拖拽一次只入栈一次，文本输入防抖合并为一次；生成状态轮询不入栈。
const historyRef = useRef(new UndoHistory<CanvasState>());
const [, setHistTick] = useState(0);
const stateRef = useRef(state);
useEffect(() => { stateRef.current = state; }, [state]);
const debounceRef = useRef<{ snapshot: CanvasState; timer: ReturnType<typeof setTimeout>} | null>(null);
const bumpHist = useCallback(() => setHistTick((t) => t + 1), []);
const flushDebounce = useCallback(() => {
const pending = debounceRef.current;
if (!pending) return;
clearTimeout(pending.timer);
debounceRef.current = null;
historyRef.current.push(pending.snapshot);
bumpHist();
}, [bumpHist]);
const pushHistory = useCallback(() => {
flushDebounce();
historyRef.current.push(stateRef.current);
bumpHist();
}, [flushDebounce, bumpHist]);
const pushHistoryDebounced = useCallback(() => {
if (!debounceRef.current) {
debounceRef.current = { snapshot: stateRef.current, timer: setTimeout(() => {
const pending = debounceRef.current;
debounceRef.current = null;
if (pending) { historyRef.current.push(pending.snapshot); bumpHist();}
}, 700)};
return;
}
clearTimeout(debounceRef.current.timer);
debounceRef.current.timer = setTimeout(() => {
const pending = debounceRef.current;
debounceRef.current = null;
if (pending) { historyRef.current.push(pending.snapshot); bumpHist();}
}, 700);
}, [bumpHist]);
const undoCanvas = useCallback(() => {
flushDebounce();
const prev = historyRef.current.undo(stateRef.current);
if (!prev) return;
setState({...prev, viewport: stateRef.current.viewport});
setSelected((sel) => sel && prev.nodes.some((n) => n.id === sel)? sel: null);
setPendingFrom(null);
bumpHist();
}, [flushDebounce, bumpHist]);
const redoCanvas = useCallback(() => {
flushDebounce();
const next = historyRef.current.redo(stateRef.current);
if (!next) return;
setState({...next, viewport: stateRef.current.viewport});
setSelected((sel) => sel && next.nodes.some((n) => n.id === sel)? sel: null);
setPendingFrom(null);
bumpHist();
}, [flushDebounce, bumpHist]);
const canUndo = historyRef.current.canUndo;
const canRedo = historyRef.current.canRedo;

useEffect(() => {
if (panel!== "square" || hot.length) return;
fetch("/api/hot-prompts").then((r) => r.json())
.then((d: { items?: HotPrompt[]} | HotPrompt[]) => {
setHot(Array.isArray(d)? d: (d.items?? []));
}).catch(() => {});
}, [panel, hot.length]);

// Account isolation: canvas project (incl. uploaded image data URLs) is
// stored per account; switching/logging out loads only that account's
// canvas (guest when logged out) and never writes the old state over it.
const userId = user?.id ?? null;
const loadedForRef = useRef<string | null | undefined>(undefined);
useEffect(() => {
  loadedForRef.current = undefined;
  historyRef.current.clear();
  if (debounceRef.current) { clearTimeout(debounceRef.current.timer); debounceRef.current = null; }
  const key = userStorageKey(CANVAS_KEY, userId);
  const initial = loadState(userId);
  stateRef.current = initial;
  let pristine = false;
  let localHistory: HistoryItem[] = [];
  try {
    pristine = safeStorage.getItem(key) === null;
    const raw = safeStorage.getItem(userStorageKey(HISTORY_KEY, userId));
    localHistory = raw ? (JSON.parse(raw) as HistoryItem[]) : [];
  } catch { localHistory = []; }

  // Capture the owner and immutable snapshot together; never flush A into B.
  let pending: CanvasState | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    clearTimeout(timer);
    if (!pending) return;
    try {
      const result = safeStorage.setItem(key, JSON.stringify(pending));
      if (result !== "persistent") { setSaveWarn(true); return; }
      pending = undefined;
      setLocalSaved(true);
      setSaveWarn(false);
    } catch { setSaveWarn(true); }
  };
  const hide = () => { if (document.hidden) flush(); };
  const local = (next: CanvasState) => {
    pending = next;
    setLocalSaved(false);
    clearTimeout(timer);
    timer = setTimeout(flush, 400);
  };
  const abort = new AbortController();
  const normalize = (v: CanvasState): CanvasState => ({
    nodes: v.nodes, edges: v.edges, viewport: v.viewport ?? { x: 0, y: 0, k: 1 },
    projectName: v.projectName || "未命名项目",
  });
  const send = (path: string, body?: string) => withDeadline(20000, abort.signal, async signal => {
    const response = await fetch(path, {
      method: body ? "PUT" : "GET", cache: "no-store",
      headers: { "Content-Type": "application/json", "X-Canvas-Owner": userId ?? "" },
      body, signal,
    });
    if (response.status === 401 || response.status === 412)
      throw new SyncFailure("登录已变化，请导出本地项目并重新登录");
    if (response.status === 413)
      throw new SyncFailure("超出云同步大小限制，请导出 JSON 或减少图片后重试");
    if (!response.ok && !(body && response.status === 409)) throw Error("sync");
    return { status: response.status, data: response.status === 409 ? null : await response.json() };
  });
  const sync = userId ? canvasReplica<CanvasState>({
    initial, pristine,
    oversized: value => canvasPayload(value).oversized,
    fingerprint: (value) => JSON.stringify(normalize(value)),
    read: async () => {
      const r = await send("/api/canvas/projects?id=default");
      const { project } = r.data;
      if (project === null) return null;
      if (!Number.isSafeInteger(project?.version) || project.version < 1 ||
          !Array.isArray(project.state?.nodes) || !Array.isArray(project.state?.edges))
        throw new SyncFailure("云端数据异常，请先导出本地项目");
      return { version: project.version, state: normalize(project.state) };
    },
    write: async (snapshot, baseVersion) => {
      const r = await send("/api/canvas/projects", JSON.stringify({
        id: "default", name: snapshot.projectName, state: snapshot, baseVersion,
      }));
      if (r.status === 409) return "conflict";
      if (r.data?.ok !== true) throw Error("Invalid canvas acknowledgement");
      return r.data.version;
    },
    status: (msg, retry) => { setSyncStatus(msg || "云同步失败，保留本地编辑"); setSyncRetry(retry); },
    conflict: (remote) => setSyncConflict(remote === undefined ? null : remote ?? { version: 0, state: emptyState() }),
    accept: (next, manual) => {
      if (manual) pushHistory();
      setSelected(null); setPendingFrom(null); setMenu(null);
      setState(next);
    },
  }) : null;
  replica.current = sync;
  const online = () => { void sync?.retry(); };
  recordEdit.current = (next) => {
    if (next === initial) return;
    local(next);
    sync?.change(next);
  };
  window.addEventListener("online", online);
  window.addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", hide);
  // Batch the storage snapshot and UI reset. A superseded owner's
  // effect must never restore its draft or start a stale cloud read.
  queueMicrotask(() => {
    if (abort.signal.aborted) return;
    setSelected(null); setPendingFrom(null); setMenu(null);
    setSyncConflict(null); setSyncRetry(false); setSaveWarn(safeStorage.inMemory(key)); setLocalSaved(!pristine && !safeStorage.inMemory(key));
    loadedForRef.current = userId;
    setState(initial);
    setHistory(localHistory);
    if (sync) void sync.start();
    else setSyncStatus("未登录（登录后云同步）");
  });
  return () => {
    loadedForRef.current = undefined;
    sync?.close();
    abort.abort();
    recordEdit.current = null;
    replica.current = null;
    window.removeEventListener("online", online);
    window.removeEventListener("pagehide", flush);
    document.removeEventListener("visibilitychange", hide);
    flush();
  };
}, [userId, pushHistory]);

useEffect(() => {
  if (loadedForRef.current === userId && stateRef.current === state) recordEdit.current?.(state);
}, [state, userId]);

// Keep large Data URL serialization off the pointermove path.
useEffect(() => {
  const timer = setTimeout(() => setBytes(canvasPayload(state).bytes), 250);
  return () => clearTimeout(timer);
}, [state]);

function resolveSyncConflict(useCloud: boolean) {
  if (!syncConflict) return;
  if (useCloud && syncConflict.version && !window.confirm("用所示云端版本替换当前画布？可先导出本地副本。")) return;
  if (!useCloud && !window.confirm(syncConflict.version
    ? "以当前本地画布覆盖所示云端版本？其他设备的修改可能丢失。"
    : "云端项目已不存在，确定用当前本地画布重新创建？")) return;
  void replica.current?.resolve(useCloud);
}

// hist: now=立即入栈（离散改动）；debounce=文本输入防抖入栈；
// none=生成状态/进度/报错等系统更新，不入栈。
const updateNode = useCallback((id: string, patch: Partial<NodeData>, hist: "now" | "debounce" | "none" = "now") => {
if (hist === "now") pushHistory();
else if (hist === "debounce") pushHistoryDebounced();
setState((s) => ({...s, nodes: s.nodes.map((n) => n.id === id? {...n, data: {...n.data,...patch}}: n)}));
}, [pushHistory, pushHistoryDebounced]);

// 轮询生成中的视频/图片节点
const genKey = nodes
.filter((n) => n.data.taskId && (n.data.status === "queued" || n.data.status === "processing"))
.map((n) => `${n.id}:${n.kind}:${n.data.taskId}`).join(",");
useEffect(() => {
if (!genKey) return;
let tickCount = 0;
const timer = setInterval(async () => {
tickCount++;
if (document.hidden && tickCount % 4 !== 0) return;
for (const part of genKey.split(",")) {
const [nodeId, kind, taskId] = part.split(":");
try {
if (kind === "video") {
const data = await (await fetch(`/api/status/${taskId}`)).json() as {
status?: TaskStatus; progress?: number; videoUrl?: string | null; error?: string | null; demo?: boolean;
};
updateNode(nodeId, {
status: data.status, progress: data.progress?? 0,
videoUrl: data.videoUrl?? undefined, demo: data.demo,
error: data.status === "failed"? (data.error?? "生成失败，请重试"): undefined,
}, "none");
} else if (kind === "image") {
const data = await (await fetch(`/api/image/status/${taskId}`)).json() as {
status?: string; images?: string[]; error?: string | null; demo?: boolean;
};
updateNode(nodeId, {
status: data.status === "succeeded"? "succeeded": data.status === "failed"? "failed": "processing",
images: data.images?.length? data.images: undefined,
imageDataUrl: data.images?.[0],
demo: data.demo,
error: data.status === "failed"? (data.error?? "出图失败，请重试"): undefined,
}, "none");
}
} catch { /* 下次轮询 */}
}
}, 8000);
return () => clearInterval(timer);
}, [genKey, updateNode]);

useEffect(() => {
function onKey(e: KeyboardEvent) {
if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
e.preventDefault();
if (e.shiftKey) redoCanvas(); else undoCanvas();
return;
}
if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
e.preventDefault();
redoCanvas();
return;
}
if (e.key === "Escape") { setMenu(null); setPanel(null); setPendingFrom(null); return;}
if ((e.key!== "Delete" && e.key!== "Backspace") ||!selected) return;
const t = e.target as HTMLElement | null;
if (t && ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName)) return;
deleteNode(selected);
}
window.addEventListener("keydown", onKey);
return () => window.removeEventListener("keydown", onKey);
// eslint-disable-next-line react-hooks/exhaustive-deps
}, [selected, undoCanvas, redoCanvas]);

function centerWorld() {
const el = containerRef.current;
return {
x: ((el?.clientWidth?? 900) / 2 - viewport.x) / viewport.k - NODE_W / 2,
y: ((el?.clientHeight?? 600) / 2 - viewport.y) / viewport.k - 140,
};
}

function addNode(kind: NodeKind, at?: { x: number; y: number}, data?: NodeData): string {
const c = at?? centerWorld();
const offset = at? 0: (nodes.length % 5) * 36;
const node: CNode = { id: uid(), kind, x: c.x + offset, y: c.y + offset, data: data?? defaultData(kind)};
// Only the new video and the camera move. Existing world coordinates and edges stay intact.
const el = containerRef.current;
let nextView = viewport;
if (kind === "video" && el) {
  const k = Math.min(viewport.k, Math.max(0.2, (el.clientWidth - 32) / NODE_W), 1);
  const left = Math.max(16, Math.min(node.x * k + viewport.x, el.clientWidth - NODE_W * k - 16));
  const top = Math.max(12, (el.clientHeight - 80 - 880 * k) / 2);
  nextView = { k, x: left - node.x * k, y: top - node.y * k };
  setPanel(null);
}
pushHistory();
setState((s) => ({...s, viewport: nextView, nodes: [...s.nodes, node]}));
setSelected(node.id);
setMenu(null);
return node.id;
}

function deleteNode(id: string) {
pushHistory();
setState((s) => ({
...s,
nodes: s.nodes.filter((n) => n.id!== id),
edges: s.edges.filter((e) => e.from!== id && e.to!== id),
}));
if (selected === id) setSelected(null);
if (pendingFrom === id) setPendingFrom(null);
}

function duplicateNode(node: CNode) {
const copy: CNode = {
id: uid(), kind: node.kind, x: node.x + 40, y: node.y + 40,
data: node.kind === "video"? {...defaultData("video"), prompt: node.data.prompt}: {...node.data, taskId: undefined, status: undefined},
};
pushHistory();
setState((s) => ({...s, nodes: [...s.nodes, copy]}));
setSelected(copy.id);
}

function clearCanvas() {
if (!window.confirm("确定清空整个画布吗？节点和连线都会删除（可撤销恢复）。")) return;
pushHistory();
setState((s) => ({...emptyState(), projectName: s.projectName}));
setSelected(null); setPendingFrom(null); setMenu(null);
}

function onPortClick(nodeId: string, side: "in" | "out") {
if (side === "out") { setPendingFrom(nodeId); setNotice("已选中输出端，再点目标节点左侧圆点完成连线"); return;}
if (!pendingFrom) { setNotice("先点源节点右侧圆点，再点目标节点左侧圆点"); return;}
if (pendingFrom === nodeId) { setPendingFrom(null); return;}
if (!stateRef.current.edges.some((e) => e.from === pendingFrom && e.to === nodeId)) pushHistory();
setState((s) => s.edges.some((e) => e.from === pendingFrom && e.to === nodeId)? s
: {...s, edges: [...s.edges, { id: uid(), from: pendingFrom, to: nodeId}]});
setPendingFrom(null);
setNotice("已连线");
}

function zoomBy(factor: number, cx?: number, cy?: number) {
setState((s) => {
const el = containerRef.current;
const px = cx?? (el?.clientWidth?? 900) / 2;
const py = cy?? (el?.clientHeight?? 600) / 2;
const k = Math.min(2.5, Math.max(0.2, s.viewport.k * factor));
const scale = k / s.viewport.k;
return {...s, viewport: { k, x: px - (px - s.viewport.x) * scale, y: py - (py - s.viewport.y) * scale}};
});
}

function fitView() {
if (!nodes.length) { setState((s) => ({...s, viewport: { x: 0, y: 0, k: 1}})); return;}
const el = containerRef.current;
const w = el?.clientWidth?? 900, h = el?.clientHeight?? 600;
const minX = Math.min(...nodes.map((n) => n.x)), minY = Math.min(...nodes.map((n) => n.y));
const maxX = Math.max(...nodes.map((n) => n.x + NODE_W)), maxY = Math.max(...nodes.map((n) => n.y + 340));
const k = Math.min(1.5, Math.max(0.2, Math.min(w / (maxX - minX + 80), h / (maxY - minY + 80))));
setState((s) => ({...s, viewport: { k, x: (w - (maxX - minX) * k) / 2 - minX * k, y: (h - (maxY - minY) * k) / 2 - minY * k}}));
}

useEffect(() => {
  const g = canvasGestures({
    view: () => stateRef.current.viewport,
    origin: () => {
      const rect = containerRef.current?.getBoundingClientRect();
      return { x: rect?.left ?? 0, y: rect?.top ?? 0 };
    },
    pan: viewport => setState(s => ({ ...s, viewport })),
    drag: (drag, dx, dy) => {
      if (!drag.moved && (dx !== 0 || dy !== 0)) { drag.moved = true; pushHistory();}
      if (!drag.moved) return;
      const { id } = drag;
      const x = drag.x + dx, y = drag.y + dy;
      setState(s => ({ ...s, nodes: s.nodes.map(n => n.id === id ? { ...n, x, y } : n) }));
    },
  });
  gestures.current = g;
  const hide = () => { if (document.hidden) g.reset(); };
  window.addEventListener("pointermove", g.move);
  window.addEventListener("pointerup", g.end);
  window.addEventListener("pointercancel", g.end);
  window.addEventListener("lostpointercapture", g.end);
  window.addEventListener("blur", g.reset);
  document.addEventListener("visibilitychange", hide);
  return () => {
    g.reset();
    gestures.current = null;
    window.removeEventListener("pointermove", g.move);
    window.removeEventListener("pointerup", g.end);
    window.removeEventListener("pointercancel", g.end);
    window.removeEventListener("lostpointercapture", g.end);
    window.removeEventListener("blur", g.reset);
    document.removeEventListener("visibilitychange", hide);
  };
}, [pushHistory]);

function onBgPointerDown(e: React.PointerEvent<HTMLDivElement>) {
  if ((e.target as HTMLElement).closest("[data-node],[data-ui]")) return;
  if (gestures.current?.down(e, e.currentTarget)) setSelected(null);
}
function onDoubleClick(e: React.MouseEvent) {
if ((e.target as HTMLElement).closest("[data-node],[data-ui]")) return;
const rect = containerRef.current?.getBoundingClientRect();
const sx = e.clientX - (rect?.left?? 0), sy = e.clientY - (rect?.top?? 0);
setMenu({ sx, sy, wx: (sx - viewport.x) / viewport.k, wy: (sy - viewport.y) / viewport.k});
}

function onNodeDragStart(e: React.PointerEvent<HTMLDivElement>, node: CNode) {
  e.stopPropagation();
  if (gestures.current?.down(e, e.currentTarget, node)) setSelected(node.id);
}

async function pickImage(nodeId: string, file: File | undefined | null) {
  if (!file) return;
  if (file.size > 10 * 1024 * 1024) { updateNode(nodeId, { error: "图片不能超过 10MB"}, "none"); return; }
  try {
    const result = await prepareImage(file, "canvas");
    const imageDataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = reject;
      reader.readAsDataURL(result.file);
    });
    updateNode(nodeId, { imageDataUrl, imageName: result.file.name, images: undefined, error: undefined });
  } catch (error) {
    updateNode(nodeId, { error: uploadError(error) }, "none");
  }
}

async function onUploadFile(file: File | undefined | null) {
if (!file) return;
const at = uploadPosRef.current?? centerWorld();
if (file.type.startsWith("image/") || /\.(jpe?g|png|webp|bmp|avif|heic|heif|gif)$/i.test(file.name)) {
const id = addNode("image", at);
await pickImage(id, file);
} else if (file.type.startsWith("audio/")) {
if (file.size > 8 * 1024 * 1024) { setNotice("音频不能超过 8MB（本地保存限制）"); return;}
const reader = new FileReader();
reader.onload = () => addNode("audio", at, { audioDataUrl: String(reader.result), audioName: file.name});
reader.readAsDataURL(file);
} else {
setNotice("只支持上传图片或音频");
}
uploadPosRef.current = null;
}

function connectedInputs(id: string): CNode[] {
return edges.filter((e) => e.to === id)
.map((e) => nodes.find((n) => n.id === e.from))
.filter((n): n is CNode => Boolean(n));
}

const nodeRequestKeys = useRef(new RequestKeys());
const submittingNodes = useRef(new Set<string>());
async function submitNode(node: CNode, submit: () => Promise<void>) {
  if (loadedForRef.current !== userId || submittingNodes.current.has(node.id)) return;
  submittingNodes.current.add(node.id);
  try { await submit(); }
  finally { submittingNodes.current.delete(node.id); }
}

async function generateImage(node: CNode) {
const promptText = (node.data.prompt?? "").trim()
|| connectedInputs(node.id).find((n) => n.kind === "text" || n.kind === "script")?.data.text?.trim()
|| "";
if (!promptText) { updateNode(node.id, { error: "请填写出图提示词，或连一个文本/脚本节点进来"}, "none"); return;}
updateNode(node.id, { error: undefined, taskId: undefined, status: "processing", images: undefined}, "none");
try {
const body = JSON.stringify({ model: node.data.imageModel?? imageModels[0]?.id,
  prompt: promptText.slice(0, 5000), aspect_ratio: node.data.aspect?? "9:16", expectedUserId: userId});
const intent = await nodeRequestKeys.current.acquire(node.id, body);
if (loadedForRef.current !== userId) return;
const res = await fetch("/api/gen/image", {
  method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": intent.key }, body,
});
const data = await res.json() as { id?: string; code?: string; status?: string; images?: string[]; error?: string; demo?: boolean};
if (!res.ok ||!data.id) {
  if (data.code === "MODEL_FAILED") intent.accept();
  updateNode(node.id, { status: "failed", error: data.error?? "出图提交失败"}, "none"); return;
}
intent.accept();
updateNode(node.id, {
taskId: data.id, demo: data.demo,
status: data.status === "succeeded"? "succeeded": "processing",
images: data.images?.length? data.images: undefined,
imageDataUrl: data.images?.[0]?? node.data.imageDataUrl,
}, "none");
} catch (error) { updateNode(node.id, { status: "failed", error: error instanceof Error && error.message === upgradeMessage ? upgradeMessage : "网络出错，请先核对历史记录"}, "none");}
}

async function generateVideo(node: CNode) {
const inputs = connectedInputs(node.id);
const images = inputs.filter((n) => {
  const url = n.data.imageDataUrl;
  return n.kind === "image" && typeof url === "string" &&
    /^(?:data:image\/[\w.+-]+;base64,\S|\/api\/image\/download\/[^/?#]|https?:\/\/[^/\s]|blob:\S)/i.test(url);
});
const image = images[0];
if (!image?.data.imageDataUrl) { updateNode(node.id, { error: "请先将需要使用的图片节点连接到此视频节点。"}, "none"); return;}
// 真首尾帧：支持的模型连第二张图片节点即作尾帧（双图输入）。
const flModel = catalog.find((m) => m.id === (node.data.model?? (requestModels[0]?.id ?? catalog[0]?.id ?? "")));
const availability = videoMode.status(flModel);
if (!videoMode.canSubmit(flModel)) { updateNode(node.id, { error: availability}, "none"); return;}
const lastImage = flModel?.supportsFirstLastFrame
? images.find((n) => n.id !== image.id)
: undefined;
const promptText = (node.data.prompt?? "").trim()
|| inputs.find((n) => n.kind === "text" || n.kind === "script")?.data.text?.trim()
|| "";
if (!promptText) { updateNode(node.id, { error: "请填写视频提示词，或连一个文本/脚本节点进来"}, "none"); return;}
const cameraSuffix = CAMERA_MOTIONS.find((c) => c.name === node.data.camera)?.suffix?? "";
try {
async function readFrame(url: string) {
  const response = await fetch(url).catch(() => null);
  if (!response?.ok) return null;
  const blob = await response.blob();
  return blob.size && blob.type.startsWith("image/") ? blob : null;
}
const blob = await readFrame(image.data.imageDataUrl);
const lastBlob = lastImage?.data.imageDataUrl ? await readFrame(lastImage.data.imageDataUrl) : null;
if (loadedForRef.current !== userId) return;
const stillConnected = (frame: CNode) => stateRef.current.edges.some(
  (edge) => edge.from === frame.id && edge.to === node.id
) && stateRef.current.nodes.some((n) => n.id === frame.id && n.data.imageDataUrl === frame.data.imageDataUrl);
if (!blob || !stillConnected(image) || (lastImage && (!lastBlob || !stillConnected(lastImage)))) {
  updateNode(node.id, { error: "请先将需要使用的图片节点连接到此视频节点。"}, "none");
  return;
}
updateNode(node.id, { error: undefined, taskId: undefined, status: "queued", progress: 0, videoUrl: undefined}, "none");
const form = new FormData();
form.append("image", blob, image.data.imageName?? "canvas-image.jpg");
if (lastImage && lastBlob) {
form.append("lastImage", lastBlob, lastImage.data.imageName?? "canvas-last-frame.jpg");
}
form.append("prompt", (promptText + cameraSuffix).slice(0, 5000));
form.append("negativePrompt", (node.data.negativePrompt?? "").trim());
form.append("duration", String(node.data.duration?? 5));
form.append("aspect", node.data.aspect?? "9:16");
form.append("model", node.data.model?? (requestModels[0]?.id ?? catalog[0]?.id ?? ""));
form.append("resolution", node.data.resolution?? defaultResolution(catalog, node.data.model?? (requestModels[0]?.id ?? catalog[0]?.id ?? "")));
form.append("expectedCredits", String(videoCredits(catalog, node.data.model?? (requestModels[0]?.id ?? catalog[0]?.id ?? ""), node.data.duration?? 5, node.data.resolution)));
if (userId) form.set("expectedUserId", userId);
const intent = await nodeRequestKeys.current.acquire(node.id + ":video",
  JSON.stringify([userId, image.data.imageDataUrl, lastImage?.data.imageDataUrl ?? null,
    ...Array.from(form.entries()).filter(([name]) => name !== "image" && name !== "lastImage")]));
if (loadedForRef.current !== userId) return;
const res = await fetch("/api/generate", { method: "POST", body: form, headers: { "Idempotency-Key": intent.key }});
const data = await res.json() as { id?: string; error?: string; mode?: string };
if (!res.ok ||!data.id) { updateNode(node.id, { status: "failed", error: data.error?? "提交失败，请重试"}, "none"); return;}
intent.accept();
if (data.mode === "mock") {
  const used = readQuotaUsed() + 1;
  try { safeStorage.setItem(QUOTA_KEY, JSON.stringify({ date: todayStr(), used})); } catch { setSaveWarn(true); }
  setQuotaUsed(used);
}
updateNode(node.id, { taskId: data.id, status: "processing", progress: 0}, "none");
} catch (error) { updateNode(node.id, { status: "failed", error: error instanceof Error && error.message === upgradeMessage ? upgradeMessage : "网络出错，请先核对历史记录"}, "none");}
}

function aiCreate() {
const text = aiInput.trim();
if (!text) return;
addNode("video", undefined, {...defaultData("video"), prompt: text});
setAiInput("");
setNotice("已创建视频节点并填入提示词，再连一个图片节点即可生成");
}

// 项目导出：下载 JSON 文件（含节点/连线/视图/项目名）。
function exportProject() {
const file = buildCanvasExport(stateRef.current);
const blob = new Blob([JSON.stringify(file, null, 2)], { type: "application/json"});
const url = URL.createObjectURL(blob);
const a = document.createElement("a");
const safeName = (stateRef.current.projectName || "画布项目").replace(/[\\/:*?"<>|]/g, "_").slice(0, 60);
a.href = url;
a.download = `${safeName}.keylife-canvas.json`;
a.click();
URL.revokeObjectURL(url);
setNotice(`已导出项目 JSON（${file.nodes.length} 个节点、${file.edges.length} 条连线）`);
}

// 项目导入：先校验结构，失败不改动现有画布；成功需二次确认覆盖，
// 覆盖前入历史栈，可用撤销恢复导入前的画布。
async function importProject(file: File | undefined | null) {
if (!file) return;
if (file.size > 20 * 1024 * 1024) { setNotice("导入失败：文件超过 20MB，当前画布未改动"); return;}
let text: string;
try { text = await file.text(); }
catch { setNotice("导入失败：文件读取出错，当前画布未改动"); return;}
const result = parseCanvasImport(text);
if (!result.ok) { setNotice(`导入失败：${result.error}，当前画布未改动`); return;}
const imported = result.state;
const warning = canvasPayload(imported).oversized
  ? "项目超过云同步上限（1,900,000 字节），只能在本机编辑，存储不足时请导出 JSON。"
  : "";
if (!window.confirm(`导入将覆盖当前画布（现有 ${stateRef.current.nodes.length} 个节点 → 导入 ${imported.nodes.length} 个节点、${imported.edges.length} 条连线）。${warning}确定继续吗？导入后可用撤销恢复。`)) {
setNotice("已取消导入，当前画布未改动");
return;
}
pushHistory();
setState({ nodes: imported.nodes as CNode[], edges: imported.edges, viewport: imported.viewport, projectName: imported.projectName});
setSelected(null); setPendingFrom(null); setMenu(null); setPanel(null);
setNotice(`导入成功：${imported.projectName}（${imported.nodes.length} 个节点、${imported.edges.length} 条连线）`);
}

const toolBtn = (active: boolean) =>
`flex w-full flex-col items-center gap-0.5 whitespace-nowrap rounded-xl px-0.5 py-1.5 text-[11px] ${active? "bg-[#14332B] text-white": "text-[#9DBFAF] hover:bg-[#14332B]/70 hover:text-[#DDEEE5]"}`;
const chip = (active: boolean) =>
`inline-flex min-h-11 items-center rounded-full px-3 py-2 text-sm whitespace-nowrap ${active? "bg-[#007F62] text-white": "bg-[#14332B] text-[#C4DCD2] hover:bg-[#1E4439]"}`;
const menuItem = "flex min-h-11 w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-[#DDEEE5] hover:bg-[#14332B]";

const addMenu = (at: { x: number; y: number} | null) => (
<div data-ui className="pointer-events-auto max-h-[70dvh] overscroll-contain touch-pan-y w-56 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-2xl border border-[#2A5246] bg-[#0E2A24]/95 p-2 shadow-2xl backdrop-blur">
<p className="px-3 pb-1 pt-1.5 text-xs text-[#6B8F81]">添加节点</p>
{(["text", "script", "image", "video"] as NodeKind[]).map((k) => (
<button key={k} type="button" className={menuItem} onClick={() => addNode(k, at?? undefined)}>
<span className="w-5 text-center">{KIND_ICON[k]}</span>{KIND_LABEL[k]}
</button>
))}
<button type="button" className={menuItem} onClick={() => { setMenu(null); setPanel("director");}}>
<span className="w-5 text-center">◎</span>导演台
<span className="rounded bg-[#007F62] px-1.5 py-0.5 text-[10px] font-bold text-white">NEW</span>
</button>
<button type="button" className={menuItem} onClick={() => { setMenu(null); setPanel("editor");}}>
<span className="w-5 text-center">✂</span>剪辑器
</button>
<button type="button" className={menuItem} onClick={() => addNode("audio", at?? undefined)}>
<span className="w-5 text-center">{KIND_ICON.audio}</span>上传音频
</button>
<div className="my-1.5 border-t border-[#23473D]" />
<p className="px-3 pb-1 text-xs text-[#6B8F81]">添加资源</p>
<button type="button" className={menuItem} onClick={() => { uploadPosRef.current = at; setMenu(null); uploadRef.current?.click();}}>
<span className="w-5 text-center">⇪</span>上传
</button>
<button type="button" className={menuItem} onClick={() => { setMenu(null); setPanel("assets");}}>
<span className="w-5 text-center">◷</span>从生成历史选择
</button>
</div>
);

return (
<main className="canvas-page flex h-[calc(100dvh-60px-env(safe-area-inset-bottom))] flex-col overflow-hidden bg-[#F3F9F6] text-[#132F2B] md:h-dvh">
<input ref={uploadRef} type="file" accept={IMAGE_ACCEPT + "," + AUDIO_ACCEPT} className="hidden"
onChange={(e) => { void onUploadFile(e.target.files?.[0]); e.target.value = "";}} />
<input ref={importRef} type="file" accept=".json,application/json" className="hidden" aria-label="导入画布项目 JSON"
onChange={(e) => { void importProject(e.target.files?.[0]); e.target.value = "";}} />

{/* 顶栏 */}
<header className="z-30 flex flex-wrap items-center gap-2 border-b border-[#23473D] bg-[#0E2A24] px-3 py-2 text-[#EAF6F0]">
<Link href="/" className="inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-full bg-[#14332B] px-3 py-2 text-sm hover:bg-[#1E4439]">← 首页</Link>
<input
value={state.projectName?? "未命名项目"}
onChange={(e) => { const projectName = e.target.value; pushHistoryDebounced(); setState((s) => ({...s, projectName}));}}
className="min-h-11 w-24 min-w-24 flex-1 bg-transparent text-base font-semibold outline-none focus:text-white sm:w-28 sm:flex-none"
aria-label="项目名"
/>
<span className="hidden whitespace-nowrap rounded-lg bg-[#14332B] px-3 py-1.5 text-xs sm:inline">▦ 画布 1</span>

<button type="button" className="flex h-11 w-11 items-center justify-center rounded-lg text-sm hover:bg-[#14332B]" title="新建画布（清空当前）" onClick={clearCanvas}>＋</button>
<button type="button" className="hidden min-h-11 shrink-0 items-center whitespace-nowrap rounded-lg px-3 py-2 text-sm hover:bg-[#14332B] sm:inline-flex" title="导出项目 JSON 文件" onClick={exportProject}>导出</button>
<button type="button" className="hidden min-h-11 shrink-0 items-center whitespace-nowrap rounded-lg px-3 py-2 text-sm hover:bg-[#14332B] sm:inline-flex" title="导入项目 JSON 文件（本地最多 20MB，云同步最多 1,900,000 字节）" onClick={() => importRef.current?.click()}>导入</button>
<div className="ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-2">
{videoMode.demo && <span className="hidden whitespace-nowrap rounded-full bg-[#14332B] px-3 py-1 text-xs sm:inline">仅演示 · 今日剩余 {remaining}/{DAILY_LIMIT} 次</span>}
<AuthBar user={user} onAuthChange={setUser} />
</div>
</header>

<div className="z-20 flex shrink-0 items-center gap-2 border-b border-[#23473D] bg-[#0A211C] px-3 py-1 text-xs text-[#C4DCD2]">
  <span className="min-w-0 flex-1 break-words" role="status">
    {syncStatus}
    {saveWarn ? (synced ? " · 未存本机" : " · 仅内存未保存，请导出 JSON")
      : localSaved ? (synced ? " · 已存本机" : " · 仅本地保存") : ""}
    {bytes >= CANVAS_SYNC_WARNING_BYTES && (
      <span className="text-[#83E3BF]"> · {oversized ? "超限，减少素材后可上传" : "云空间紧张"}（{bytes.toLocaleString()} / 1,900,000 字节）</span>
    )}
  </span>
  {syncRetry && <button type="button" className="min-h-11 shrink-0 px-2 text-[#83E3BF]"
    onClick={() => void replica.current?.retry()}>重试同步</button>}
  {(oversized || syncRetry || saveWarn || syncConflict) && <button type="button"
    className="min-h-11 shrink-0 px-2 text-[#83E3BF]" onClick={exportProject}>导出本地</button>}
</div>
{syncConflict && (
<div className="z-30 flex flex-wrap items-center gap-2 border-b border-[#007F62] bg-[#0E2A24] px-3 py-2 text-sm text-[#83E3BF]" role="alert">
<span>{syncConflict.version ? "云端版本 " + syncConflict.version : "云端已删除"} · 云端 {syncConflict.state.nodes.length} 个节点 / 本地 {state.nodes.length} 个节点，请先导出再选择</span>
<button type="button" className="min-h-11 rounded-lg bg-[#007F62] px-3 py-2" onClick={() => void resolveSyncConflict(true)}>{syncConflict.version ? "用云端" : "暂留本地"}</button>
<button type="button" className="min-h-11 rounded-lg bg-[#1E4439] px-3 py-2" onClick={() => void resolveSyncConflict(false)}>{syncConflict.version ? "用本地覆盖云端" : "重新创建"}</button>
</div>
)}
<div className="relative flex flex-1 overflow-hidden">
{/* 左竖排工具栏（桌面） */}
<nav className="z-30 hidden w-[68px] shrink-0 overflow-x-hidden overflow-y-auto flex-col items-center gap-0.5 border-r border-[#23473D] bg-[#0E2A24] px-1 py-3 md:flex">
<button type="button" className={toolBtn(panel === "nodes")} onClick={() => setPanel(panel === "nodes"? null: "nodes")}><span className="text-lg">⧉</span>节点列表</button>
<button type="button" className={toolBtn(panel === "square")} onClick={() => setPanel(panel === "square"? null: "square")}><span className="text-lg">✦</span>素材广场</button>
<button type="button" className={toolBtn(panel === "assets")} onClick={() => setPanel(panel === "assets"? null: "assets")}><span className="text-lg">▣</span>资产库</button>
<button type="button" className={toolBtn(Boolean(menu))} onClick={() => { const c = centerWorld(); setMenu(menu? null: { sx: 76, sy: 220, wx: c.x, wy: c.y});}}><span className="text-lg">✚</span>添加节点</button>
<button type="button" className={toolBtn(panel === "all")} onClick={() => setPanel(panel === "all"? null: "all")}><span className="text-lg">☰</span>全部功能</button>
<button type="button" className={toolBtn(panel === "director")} onClick={() => setPanel(panel === "director"? null: "director")}><span className="text-lg">◎</span>导演台</button>
<button type="button" className={toolBtn(panel === "editor")} onClick={() => setPanel(panel === "editor"? null: "editor")}><span className="text-lg">✂</span>剪辑器</button>
<button type="button" className={`${toolBtn(false)} disabled:cursor-not-allowed disabled:opacity-35`} disabled={!canUndo} title="撤销（Ctrl+Z）" onClick={undoCanvas}><span className="text-lg">↩</span>撤销</button>
<button type="button" className={`${toolBtn(false)} disabled:cursor-not-allowed disabled:opacity-35`} disabled={!canRedo} title="重做（Ctrl+Shift+Z / Ctrl+Y）" onClick={redoCanvas}><span className="text-lg">↪</span>重做</button>
<div className="sticky bottom-0 mt-auto flex flex-col items-center gap-1 bg-[#0E2A24] pb-1 text-[11px] text-[#6B8F81]">
<button type="button" aria-label="缩小" className="flex h-8 w-8 items-center justify-center rounded-lg text-base hover:bg-[#14332B]" onClick={() => zoomBy(0.8)}>−</button>
<span>{Math.round(viewport.k * 100)}%</span>
<button type="button" aria-label="放大" className="flex h-8 w-8 items-center justify-center rounded-lg text-base hover:bg-[#14332B]" onClick={() => zoomBy(1 / 0.8)}>＋</button>
</div>
</nav>

{/* 侧边面板 */}
{panel && (
<aside data-ui className="absolute inset-x-2 bottom-2 z-40 max-h-[72dvh] overflow-y-auto rounded-3xl border border-[#2A5246] bg-[#0E2A24]/95 p-3 pb-[calc(12px+env(safe-area-inset-bottom))] shadow-2xl backdrop-blur md:inset-x-auto md:bottom-3 md:left-[72px] md:top-2 md:max-h-none md:w-64 md:rounded-2xl md:pb-3">
<div className="mb-2 flex items-center justify-between">
<h2 className="text-sm font-semibold">
{panel === "nodes"? "节点列表": panel === "square"? "素材广场": panel === "assets"? "资产库 · 生成历史": panel === "director"? "导演台 · 镜头调度": panel === "editor"? "剪辑器 · 片段预览": "全部功能"}
</h2>
<button type="button" className="min-h-11 rounded px-3 py-2 text-sm hover:bg-[#14332B]" onClick={() => setPanel(null)}>关闭</button>
</div>
{panel === "nodes" && (
nodes.length === 0? <p className="text-xs text-[#6B8F81]">暂无节点，双击画布创建</p>:
<ul className="space-y-1">
{nodes.map((n) => (
<li key={n.id}>
<button type="button" className={`min-h-11 w-full rounded-lg px-2.5 py-2 text-left text-sm ${selected === n.id? "bg-[#007F62]/30": "hover:bg-[#14332B]"}`}
onClick={() => setSelected(n.id)}>
{KIND_ICON[n.kind]} {KIND_LABEL[n.kind]}节点
<span className="block truncate text-[#6B8F81]">{n.data.text || n.data.prompt || n.data.imageName || n.data.audioName || ""}</span>
</button>
</li>
))}
</ul>
)}
{panel === "square" && (
hot.length === 0? <p className="text-xs text-[#6B8F81]">热门提示词加载中…</p>:
<div>
<p className="mb-2 text-[11px] leading-4 text-[#6B8F81]">来源 GitHub apimodels/muse-video-prompts（CC BY 4.0，署名 apimodels.app）；提示词归原作者，本站仅作演示索引，商用请核对原帖。</p>
<ul className="space-y-1">
{hot.slice(0, 20).map((h, i) => (
<li key={i}>
<button type="button" className="min-h-11 w-full rounded-lg px-2.5 py-2 text-left text-sm hover:bg-[#14332B]"
onClick={() => { addNode("text", undefined, { text: h.prompt?? h.title?? ""}); setPanel(null);}}>
<span className="font-medium">{h.title?? h.category?? "热门提示词"}</span>
<span className="block truncate text-[#6B8F81]">{h.prompt?? ""}</span>
<span className="block text-[#6B8F81]">作者 {h.author || "未知"}{h.sourceUrl ? <> · <a href={h.sourceUrl} target="_blank" rel="noreferrer" className="text-[#007F62] hover:underline" onClick={(e) => e.stopPropagation()}>原帖 ↗</a></> : null}</span>
</button>
</li>
))}
</ul>
</div>
)}
{panel === "assets" && (
history.length === 0? <p className="text-xs text-[#6B8F81]">暂无生成历史，去首页或画布生成一条吧</p>:
<ul className="space-y-1">
{history.slice(0, 20).map((h) => (
<li key={h.id}>
<button type="button" className="min-h-11 w-full rounded-lg px-2.5 py-2 text-left text-sm hover:bg-[#14332B]"
onClick={() => {
addNode("video", undefined, {...defaultData("video"), prompt: h.prompt, videoUrl: h.videoUrl?? undefined, status: h.videoUrl? "completed": undefined});
setPanel(null);
}}>
▶ {h.prompt || "未命名视频"}
<span className="block text-[#6B8F81]">{h.createdAt?.slice(0, 10)}</span>
</button>
</li>
))}
</ul>
)}
{panel === "all" && (
<div className="space-y-1">
{addMenu(null)}
<button type="button" className={`${menuItem} disabled:cursor-not-allowed disabled:opacity-35`} disabled={!canUndo} onClick={undoCanvas}>↩ 撤销（Ctrl+Z）</button>
<button type="button" className={`${menuItem} disabled:cursor-not-allowed disabled:opacity-35`} disabled={!canRedo} onClick={redoCanvas}>↪ 重做（Ctrl+Shift+Z）</button>
<button type="button" className={menuItem} onClick={exportProject}>⬇ 导出项目 JSON</button>
<button type="button" className={menuItem} onClick={() => importRef.current?.click()}>⬆ 导入项目 JSON（覆盖当前）<small>本地最多 20MB，云同步最多 1,900,000 字节</small></button>
<button type="button" className={menuItem} onClick={fitView}>⛶ 适应全部节点</button>
<button type="button" className={menuItem} onClick={() => setState((s) => ({...s, viewport: { x: 0, y: 0, k: 1}}))}>⌂ 重置视图</button>
<button type="button" className={`${menuItem} text-red-300`} onClick={clearCanvas}>🗑 清空画布</button>
</div>
)}
{panel === "director" && (
<div className="space-y-3">
<p className="text-xs leading-5 text-[#6B8F81]">给每个视频节点定运镜、时长和画幅，改动直接写回节点，生成时生效。</p>
{nodes.filter((n) => n.kind === "video").length === 0 && (
<button type="button" className={menuItem} onClick={() => addNode("video")}>＋ 新建视频节点</button>)}
{nodes.filter((n) => n.kind === "video").map((n, i) => (
<div key={n.id} className="rounded-xl bg-[#0E2A24] p-3">
<button type="button" className="w-full text-left text-xs font-medium" onClick={() => setSelected(n.id)}>镜头 {i + 1} · {n.data.prompt || "未填提示词"}</button>
<label className="mt-2 block text-[11px] text-[#6B8F81]">运镜
<select value={n.data.camera ?? "不指定运镜"} onChange={(e) => updateNode(n.id, { camera: e.target.value })}
className="mt-1 min-h-11 w-full rounded-lg bg-[#14332B] px-2 text-sm text-[#EAF6F0]">
{CAMERA_MOTIONS.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
</select></label>
<div className="mt-2 grid grid-cols-2 gap-2">
<label className="block text-[11px] text-[#6B8F81]">时长（秒）
<input type="number" min={3} max={30} value={n.data.duration ?? 5}
onChange={(e) => updateNode(n.id, { duration: Math.min(30, Math.max(3, Number(e.target.value) || 5)) }, "debounce")}
className="mt-1 min-h-11 w-full rounded-lg bg-[#14332B] px-2 text-sm text-[#EAF6F0]" /></label>
<label className="block text-[11px] text-[#6B8F81]">画幅
<select value={n.data.aspect ?? "9:16"} onChange={(e) => updateNode(n.id, { aspect: e.target.value })}
className="mt-1 min-h-11 w-full rounded-lg bg-[#14332B] px-2 text-sm text-[#EAF6F0]">
{["9:16", "16:9", "1:1", "3:4", "4:3", "21:9"].map((a) => <option key={a} value={a}>{a}</option>)}
</select></label>
</div>
</div>))}
</div>
)}
{panel === "editor" && (
<div className="space-y-3">
<p className="text-xs leading-5 text-[#6B8F81]">选一条已生成视频，设定起止秒和倍速预览片段，可下载原片或复制剪辑参数。</p>
{nodes.filter((n) => n.kind === "video" && n.data.videoUrl).length === 0 && (
<p className="text-xs text-[#6B8F81]">暂无已生成的视频节点，先在画布生成一条。</p>)}
{nodes.filter((n) => n.kind === "video" && n.data.videoUrl).map((n, i) => (
<div key={n.id} className="rounded-xl bg-[#0E2A24] p-3">
<p className="truncate text-xs font-medium">片段 {i + 1} · {n.data.prompt || "未命名视频"}</p>
<video key={`${n.id}-${trimStart}-${trimEnd}`} src={`${n.data.videoUrl}#t=${trimStart},${Math.max(trimStart + 0.5, trimEnd)}`}
controls playsInline className="mt-2 w-full rounded-lg bg-black"
onLoadedMetadata={(e) => { e.currentTarget.playbackRate = playSpeed; }} />
<div className="mt-2 grid grid-cols-3 gap-2">
<label className="block text-[11px] text-[#6B8F81]">开始秒
<input type="number" min={0} step={0.5} value={trimStart} onChange={(e) => setTrimStart(Math.max(0, Number(e.target.value) || 0))}
className="mt-1 min-h-11 w-full rounded-lg bg-[#14332B] px-2 text-sm text-[#EAF6F0]" /></label>
<label className="block text-[11px] text-[#6B8F81]">结束秒
<input type="number" min={0.5} step={0.5} value={trimEnd} onChange={(e) => setTrimEnd(Math.max(0.5, Number(e.target.value) || 5))}
className="mt-1 min-h-11 w-full rounded-lg bg-[#14332B] px-2 text-sm text-[#EAF6F0]" /></label>
<label className="block text-[11px] text-[#6B8F81]">倍速
<select value={playSpeed} onChange={(e) => setPlaySpeed(Number(e.target.value))}
className="mt-1 min-h-11 w-full rounded-lg bg-[#14332B] px-2 text-sm text-[#EAF6F0]">
{[0.5, 0.75, 1, 1.25, 1.5, 2].map((v) => <option key={v} value={v}>{v}x</option>)}
</select></label>
</div>
<div className="mt-2 flex gap-2">
<a href={n.data.videoUrl} download className="flex min-h-11 flex-1 items-center justify-center rounded-lg bg-emerald-500 px-3 py-2 text-sm font-semibold text-white">下载原片</a>
<button type="button" className="min-h-11 flex-1 rounded-lg bg-[#14332B] px-3 py-2 text-sm"
onClick={async () => { if (await copyText(`ffmpeg -ss ${trimStart} -to ${trimEnd} -i input.mp4 -filter:v "setpts=${(1 / playSpeed).toFixed(3)}*PTS" -c:a aac output.mp4`)) setNotice("剪辑参数已复制"); }}>复制剪辑参数</button>
</div>
</div>))}
</div>
)}
</aside>
)}

{/* 画布区 */}
<div
ref={containerRef}
className="relative flex-1 overflow-hidden"
style={{
containerType: "size",
backgroundImage: "radial-gradient(circle, #2a2a2a 1px, transparent 1px)",
backgroundSize: `${24 * viewport.k}px ${24 * viewport.k}px`,
backgroundPosition: `${viewport.x}px ${viewport.y}px`,
cursor: "grab",
}}
onPointerDown={onBgPointerDown}
onDoubleClick={onDoubleClick}
onWheel={(e) => {
if ((e.target as HTMLElement).closest("[data-video-controls],[data-node],[data-ui]")) return;
const rect = containerRef.current?.getBoundingClientRect();
zoomBy(e.deltaY < 0? 1 / 0.9: 0.9, e.clientX - (rect?.left?? 0), e.clientY - (rect?.top?? 0));
}}
>
<div className="absolute inset-0 touch-none" />
<div className="absolute left-0 top-0 origin-top-left"
style={{ transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.k})`}}>
<style>{`
@keyframes kl-edge-flow { to { stroke-dashoffset: -28; } }
.kl-edge-flow { animation: kl-edge-flow 1.6s linear infinite; }
.kl-edge-flow-fast { animation: kl-edge-flow .55s linear infinite; }
@media (prefers-reduced-motion: reduce) {
  .kl-edge-flow, .kl-edge-flow-fast { animation: none; }
  .kl-edge-particle { display: none; }
}
`}</style>
<svg className="pointer-events-none absolute left-0 top-0 overflow-visible" width="1" height="1" aria-hidden="true">
<defs>
<linearGradient id="kl-edge-grad" x1="0%" y1="0%" x2="100%" y2="0%">
<stop offset="0%" stopColor="#007F62" />
<stop offset="100%" stopColor="#83E3BF" />
</linearGradient>
<linearGradient id="kl-edge-grad-active" x1="0%" y1="0%" x2="100%" y2="0%">
<stop offset="0%" stopColor="#83E3BF" />
<stop offset="100%" stopColor="#FFB348" />
</linearGradient>
</defs>
{edges.map((edge, edgeIndex) => {
const from = nodes.find((n) => n.id === edge.from);
const to = nodes.find((n) => n.id === edge.to);
if (!from ||!to) return null;
const x1 = from.x + NODE_W, y1 = from.y + 28, x2 = to.x, y2 = to.y + 28;
const bend = Math.max(60, Math.abs(x2 - x1) / 2);
const d = `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`;
const active = to.data.status === "queued" || to.data.status === "processing";
const highlighted = pendingFrom === edge.from || selected === edge.from || selected === edge.to;
// Performance guard: particles only on the first 40 edges, dash flow off beyond 80.
const showParticles = edgeIndex < 40;
const showFlow = edgeIndex < 80;
const particleDur = active ? "1.4s" : "3.6s";
return (
<g key={edge.id}>
<path d={d} fill="none" stroke={active ? "#FFB348" : "#007F62"}
strokeOpacity={active ? 0.35 : highlighted ? 0.4 : 0.22} strokeWidth={active ? 9 : 7} strokeLinecap="round" />
<path d={d} fill="none" stroke={`url(#${active ? "kl-edge-grad-active" : "kl-edge-grad"})`}
strokeOpacity={highlighted || active ? 1 : 0.85} strokeWidth={active ? 3.2 : 2.5} strokeLinecap="round" />
{showFlow && (
<path d={d} fill="none" stroke={active ? "#FFE3B3" : "#D9F7E9"} strokeOpacity={active ? 0.95 : 0.55}
strokeWidth={active ? 2 : 1.6} strokeLinecap="round" strokeDasharray="7 21"
className={active ? "kl-edge-flow-fast" : "kl-edge-flow"} />
)}
{showParticles && [0, 0.5].map((offset) => (
<circle key={offset} className="kl-edge-particle" r={active ? 4 : 3}
fill={active ? "#FFB348" : "#83E3BF"} opacity={active ? 1 : 0.9}>
<animateMotion dur={particleDur} begin={`${-(offset * (active ? 1.4 : 3.6) + (edgeIndex % 7) * 0.23)}s`}
repeatCount="indefinite" path={d} />
</circle>
))}
<circle cx={x2} cy={y2} r={active ? 5 : 4} fill={active ? "#FFB348" : "#83E3BF"} opacity={0.95} />
</g>
);
})}
</svg>

{nodes.map((node) => (
<section key={node.id} data-node={node.id}
onPointerDown={(e) => e.stopPropagation()}
onClick={() => setSelected(node.id)}
className={`absolute rounded-2xl border-2 bg-[#0E2A24] shadow-xl ${KIND_COLOR[node.kind]} ${selected === node.id? "ring-2 ring-[#83E3BF]": ""}`}
style={{ left: node.x, top: node.y, width: NODE_W}}>
<button type="button" aria-label="输入端" title="输入端"
style={{ "--hit": `${44 / viewport.k}px` } as React.CSSProperties}
onClick={(e) => { e.stopPropagation(); onPortClick(node.id, "in");}}
className="absolute -left-3.5 top-[14px] z-10 before:absolute before:left-1/2 before:top-1/2 before:size-[var(--hit)] before:-translate-x-1/2 before:-translate-y-1/2 h-7 w-7 rounded-full border-2 border-[#0A211C] bg-[#D5E1DE] hover:bg-[#83E3BF]" />
<button type="button" aria-label="输出端" title="输出端"
style={{ "--hit": `${44 / viewport.k}px` } as React.CSSProperties}
onClick={(e) => { e.stopPropagation(); onPortClick(node.id, "out");}}
className={`absolute -right-3.5 top-[14px] z-10 before:absolute before:left-1/2 before:top-1/2 before:size-[var(--hit)] before:-translate-x-1/2 before:-translate-y-1/2 h-7 w-7 rounded-full border-2 border-[#0A211C] hover:bg-[#83E3BF] ${pendingFrom === node.id? "bg-[#5ED6AC]": "bg-[#D5E1DE]"}`} />
<div className="flex cursor-move touch-none items-center justify-between rounded-t-2xl bg-[#14332B] px-3 py-2"
onPointerDown={(e) => onNodeDragStart(e, node)}
>
<span className="text-sm font-semibold">{KIND_ICON[node.kind]} {KIND_LABEL[node.kind]}</span>
<span className="flex gap-1" onPointerDown={(e) => e.stopPropagation()}>
<button type="button" className="min-h-11 rounded-lg px-3 text-sm hover:bg-[#1E4439] active:scale-95" onClick={() => duplicateNode(node)}>复制</button>
<button type="button" className="min-h-11 rounded-lg px-3 text-sm hover:bg-red-500/40 active:scale-95" onClick={() => deleteNode(node.id)}>删除</button>
</span>
</div>
<div className="space-y-3 p-3" data-video-controls={node.kind === "video" || undefined}
style={node.kind === "video" ? {
  // Reserve the 64px header and 73px footer outside the scrollport.
  maxHeight: `max(124px, calc((100cqh - 100px) / ${viewport.k} - 137px))`,
  overflowY: "auto", overscrollBehavior: "contain", touchAction: "pan-y",
} : undefined}>
{(node.kind === "text" || node.kind === "script") && (
<>
{node.kind === "script" && (
<div className="flex flex-wrap gap-1.5">
{SCRIPT_TEMPLATES.map((t) => (
<button key={t.name} type="button" className={chip(false)}
onClick={() => updateNode(node.id, { text: t.text})}>{t.name}</button>
))}
</div>
)}
<textarea value={node.data.text?? ""} rows={node.kind === "script"? 7: 5}
onChange={(e) => updateNode(node.id, { text: e.target.value}, "debounce")}
placeholder={node.kind === "script"? "写分镜脚本，连到图片/视频节点作为提示词": "输入文本/提示词，连到图片/视频节点"}
className="w-full resize-none rounded-xl border border-[#2A5246] bg-[#14332B] p-2.5 text-base outline-none focus:border-[#83E3BF]" />
{node.kind === "text" && (
<div className="space-y-1.5">
{PROMPT_PRESETS.map((g) => (
<div key={g.category} className="flex flex-wrap items-center gap-1.5">
<span className="text-[11px] text-[#6B8F81]">{g.category}</span>
{g.presets.map((p) => (
<button key={p.name} type="button" title={p.prompt}
onClick={() => updateNode(node.id, { text: p.prompt})}
className="inline-flex min-h-11 items-center rounded-full bg-[#14332B] px-3 py-1 text-xs hover:bg-[#007F62] hover:text-white active:scale-95">{p.name}</button>
))}
</div>
))}
</div>
)}
</>
)}

{node.kind === "image" && (
<>
<label className="flex min-h-32 cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-[#2A5246] p-3 text-center hover:border-[#5F8577]">
{node.data.imageDataUrl? (
// eslint-disable-next-line @next/next/no-img-element
<img src={node.data.imageDataUrl} alt="图片节点预览" className="max-h-52 rounded-lg object-contain" />
): (
<><span className="text-sm text-[#C4DCD2]">点击上传图片</span>
<span className="mt-1 text-xs text-[#6B8F81]">或在下方输入提示词生成</span></>
)}
<input type="file" accept={IMAGE_ACCEPT} className="hidden"
onChange={(e) => { void pickImage(node.id, e.target.files?.[0]); e.target.value = ""; }} />
</label>
{node.data.images && node.data.images.length > 1 && (
<div className="grid grid-cols-4 gap-1.5">
{node.data.images.map((src, i) => (
<button key={i} type="button" onClick={() => updateNode(node.id, { imageDataUrl: src})}
className={`overflow-hidden rounded-lg ${node.data.imageDataUrl === src? "ring-2 ring-[#83E3BF]": ""}`}>
{/* eslint-disable-next-line @next/next/no-img-element */}
<img src={src} alt={`生成图 ${i + 1}`} className="aspect-[3/4] w-full object-cover" />
</button>
))}
</div>
)}
<textarea value={node.data.prompt?? ""} rows={2} maxLength={5000}
onChange={(e) => updateNode(node.id, { prompt: e.target.value}, "debounce")}
placeholder="出图提示词（或连文本节点）"
className="w-full resize-none rounded-xl border border-[#2A5246] bg-[#14332B] p-2.5 text-base outline-none focus:border-[#83E3BF]" />
<div className="flex flex-wrap gap-1.5">
{["9:16", "1:1", "16:9"].map((a) => (
<button key={a} type="button" className={chip(node.data.aspect === a)}
onClick={() => updateNode(node.id, { aspect: a})}>{a}</button>
))}
<select value={node.data.imageModel?? imageModels[0]?.id} aria-label="生图模型"
onChange={(e) => updateNode(node.id, { imageModel: e.target.value})}
className="w-full rounded-xl border border-[#2A5246] bg-[#14332B] p-2.5 text-base outline-none">
{imageModels.map((m) => (
<option key={m.id} value={m.id}>{m.name} · {m.creditsPerImage != null? `${m.creditsPerImage}积分/张起`: "已开放"}</option>
))}
</select>
{imageModels.find((m) => m.id === (node.data.imageModel ?? imageModels[0]?.id))?.note && <p className="text-xs text-[#83E3BF]">{imageModels.find((m) => m.id === (node.data.imageModel ?? imageModels[0]?.id))?.note}</p>}
</div>
<button type="button" disabled={node.data.status === "processing"}
onClick={() => void submitNode(node, () => generateImage(node))}
className="min-h-12 w-full rounded-xl bg-[#007F62] py-2.5 text-[15px] font-semibold text-white hover:bg-[#83E3BF] disabled:bg-[#1E4439] disabled:text-[#9DBFAF]">
{node.data.status === "processing"? "出图中…": "生成图片 · 按所选模型扣费"}
</button>
{node.data.demo && node.data.images?.length? (
<p className="text-xs text-[#83E3BF]">生图已开放，全部可用。</p>
): null}
</>
)}

{node.kind === "video" && (
<>
{node.data.videoUrl && node.data.status === "completed"? (
<>
<video src={node.data.videoUrl} controls loop playsInline
className="mx-auto max-h-72 w-full rounded-xl bg-black object-contain" />
<a href={node.data.videoUrl} download={`图生视频-${(node.data.taskId?? node.id).slice(0, 8)}.mp4`}
className="flex min-h-11 items-center justify-center rounded-xl bg-emerald-500 py-2.5 text-center text-sm font-semibold text-white hover:bg-emerald-400">下载视频</a>
{node.data.demo && <p className="text-xs text-[#83E3BF]">示例视频，非 AI 生成。</p>}
</>
): (
<p className="text-xs text-[#9DBFAF]">连图片节点 + 文本/脚本节点，或直接填提示词生成。</p>
)}
<textarea value={node.data.prompt?? ""} rows={2} maxLength={5000}
onChange={(e) => updateNode(node.id, { prompt: e.target.value}, "debounce")}
placeholder="视频提示词（留空用连入的文本/脚本）"
className="w-full resize-none rounded-xl border border-[#2A5246] bg-[#14332B] p-2.5 text-base outline-none focus:border-[#83E3BF]" />
{(() => { const bm: BillingMode = node.data.billingMode?? billingModeOf(catalog, node.data.model?? (requestModels[0]?.id ?? catalog[0]?.id ?? "")); return (
<div className="flex rounded-full border border-[#2A5246] bg-[#14332B] p-1" role="tablist" aria-label="视频计费方式">
{(["second", "request"] as BillingMode[]).map((mode) => (
<button key={mode} type="button" role="tab" aria-selected={bm === mode}
onClick={() => { if (bm === mode) return;
const remembered = mode === "second"? node.data.modelSecond: node.data.modelRequest;
const pool = modelsForBilling(catalog, mode).filter((x) => !x.unavailable && videoMode.status(x) !== "暂不可用");
const target = pool.find((x) => x.id === remembered && (x.billing || videoMode.canSubmit(x)))?? pool.find((x) => videoMode.canSubmit(x))?? pool.find((x) => x.billing)?? pool[0];
updateNode(node.id, { billingMode: mode,
...(bm === "second"? { modelSecond: node.data.model}: { modelRequest: node.data.model}),
model: target.id, resolution: defaultResolution(catalog, target.id),
duration: Math.min(target.maxDurationSec, Math.max(target.minDuration, node.data.duration?? 5)),
aspect: target.aspects.includes(node.data.aspect?? "9:16")? node.data.aspect: "9:16"});}}
className={`min-h-11 flex-1 rounded-full px-3 py-2 text-sm ${bm === mode? "bg-[#007F62] font-semibold text-white": "text-[#C4DCD2] hover:text-white"}`}>
{mode === "second"? `按秒生成 · ${modelsForBilling(catalog, "second").length} 个`: `按次生成 · ${modelsForBilling(catalog, "request").length} 个`}
</button>))}
</div>); })()}
<select value={node.data.model?? (requestModels[0]?.id ?? catalog[0]?.id ?? "")}
onChange={(e) => { const m = catalog.find((x) => x.id === e.target.value); updateNode(node.id, { model: e.target.value, billingMode: billingModeOf(catalog, e.target.value), ...(billingModeOf(catalog, e.target.value) === "second"? { modelSecond: e.target.value}: { modelRequest: e.target.value}), resolution: defaultResolution(catalog, e.target.value),
duration: Math.min(m?.maxDurationSec?? 5, Math.max(m?.minDuration?? 5, node.data.duration?? 5)),
aspect: m && !m.aspects.includes(node.data.aspect?? "9:16")? "9:16": node.data.aspect});}}
className="w-full rounded-xl border border-[#2A5246] bg-[#14332B] p-2.5 text-base outline-none" aria-label="视频模型">
{(node.data.billingMode?? billingModeOf(catalog, node.data.model?? (requestModels[0]?.id ?? catalog[0]?.id ?? ""))) === "request" && (<>
<optgroup label="HappyWan（按次）">
{otherModels.map((m) => (
<option key={m.id} value={m.id} disabled={m.unavailable || videoMode.status(m) === "暂不可用"}>{canvasModelName(m)} · {videoStartingPrice(m)} · {videoMode.status(m)}</option>
))}
</optgroup>
<optgroup label="按次计费">
{requestModels.map((m) => (
<option key={m.id} value={m.id} disabled={m.unavailable || videoMode.status(m) === "暂不可用"}>{canvasModelName(m)} · {videoStartingPrice(m)} · {videoMode.status(m)}</option>
))}
</optgroup>
</>)}
{(node.data.billingMode?? billingModeOf(catalog, node.data.model?? (requestModels[0]?.id ?? catalog[0]?.id ?? ""))) === "second" && (
<optgroup label="按秒计费">
{secondModels.map((m) => (
<option key={m.id} value={m.id} disabled={m.unavailable || videoMode.status(m) === "暂不可用"}>{canvasModelName(m)} · {videoStartingPrice(m)} · {videoMode.status(m)}</option>
))}
</optgroup>
)}
</select>
{catalog.find((m) => m.id === (node.data.model ?? catalog[0]?.id))?.note && <p className="text-xs text-[#83E3BF]">{catalog.find((m) => m.id === (node.data.model ?? catalog[0]?.id))?.note}</p>}
<div className="flex flex-wrap items-center gap-1.5">
{(() => { const m = catalog.find((x) => x.id === (node.data.model?? (requestModels[0]?.id ?? catalog[0]?.id ?? ""))); return (<>
{(m?.maxDurationSec?? 5) > 5 ? (<>
<span className="text-sm text-[#C4DCD2]">{node.data.duration?? 5} 秒</span>
<input type="range" min={m?.minDuration?? 4} max={m?.maxDurationSec?? 30} step={1} value={node.data.duration?? 5} aria-label="视频时长（秒）"
onChange={(e) => updateNode(node.id, { duration: Number(e.target.value)}, "debounce")} className="h-11 w-32 accent-indigo-500" />
{DURATION_PRESETS.map((d) => (
<button key={d} type="button" className={chip(node.data.duration === d)}
onClick={() => updateNode(node.id, { duration: d})}>{d} 秒</button>
))}
</>) : <span className={chip(true)}>固定 5 秒</span>}
<span className="text-sm text-[#C4DCD2]">清晰度</span>
{resolutionOptions(catalog, node.data.model?? (requestModels[0]?.id ?? catalog[0]?.id ?? ""), node.data.duration?? 5).map((o) => (
<button key={o.resolution} type="button" disabled={!o.enabled}
title={o.enabled? `${o.resolution} · ${o.credits}积分`: `${o.resolution} 未接入/不支持`}
className={`${chip((node.data.resolution?? defaultResolution(catalog, node.data.model?? (requestModels[0]?.id ?? catalog[0]?.id ?? ""))) === o.resolution)} ${o.enabled? "": "cursor-not-allowed opacity-40 line-through"}`}
onClick={() => updateNode(node.id, { model: o.modelId, resolution: o.resolution})}>{o.resolution}{o.enabled? ` · ${o.credits}积分`: ""}</button>
))}
{(m?.aspects?? ["9:16", "16:9"]).map((a) => (
<button key={a} type="button" aria-pressed={node.data.aspect === a} className={chip(node.data.aspect === a)}
onClick={() => updateNode(node.id, { aspect: a})}>{a === "adaptive"? ASPECT_LABELS[a]: a}</button>
))}
</>); })()}
<select value={node.data.camera?? CAMERA_MOTIONS[1].name}
onChange={(e) => updateNode(node.id, { camera: e.target.value})}
className="min-h-11 rounded-full bg-[#14332B] px-3 py-1.5 text-sm outline-none" aria-label="运镜">
{CAMERA_MOTIONS.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
</select>
</div>
{(node.data.status === "queued" || node.data.status === "processing") && (
<div>
<p className="text-sm text-[#C4DCD2]">生成中… {node.data.progress?? 0}%</p>
<div className="mt-2 h-3 overflow-hidden rounded-full bg-[#14332B]">
<div className="h-full bg-[#007F62] transition-all" style={{ width: `${node.data.progress?? 0}%`}} />
</div>
</div>
)}
</>
)}

{node.kind === "audio" && (
<>
{node.data.audioDataUrl? (
<>
<audio src={node.data.audioDataUrl} controls className="w-full" />
<p className="truncate text-xs text-[#9DBFAF]">{node.data.audioName}</p>
</>
): (
<p className="text-xs text-[#9DBFAF]">上传音频素材，最多 8MB，项目超过 1,900,000 字节无法云同步。</p>
)}
<label className="flex min-h-11 cursor-pointer items-center justify-center rounded-xl bg-[#14332B] py-2.5 text-center text-sm hover:bg-[#1E4439]">
上传音频
<input type="file" accept="audio/mpeg,audio/wav,audio/x-wav,audio/mp4,audio/aac,audio/ogg,audio/webm,.mp3,.wav,.m4a,.aac,.ogg" className="hidden"
onChange={(e) => {
const f = e.target.files?.[0];
if (!f) return;
if (f.size > 8 * 1024 * 1024) { updateNode(node.id, { error: "音频不能超过 8MB"}); return;}
const r = new FileReader();
r.onload = () => updateNode(node.id, { audioDataUrl: String(r.result), audioName: f.name, error: undefined});
r.readAsDataURL(f);
}} />
</label>
</>
)}

{node.data.error && (
<p className="rounded-lg bg-red-500/15 px-3 py-2 text-sm text-red-300">{node.data.error}</p>
)}
</div>
{node.kind === "video" && (
<footer className="border-t border-[#2A5246] p-3">
<button type="button"
disabled={node.data.status === "queued" || node.data.status === "processing" || catalog.find((m) => m.id === (node.data.model?? (requestModels[0]?.id ?? catalog[0]?.id ?? "")))?.unavailable === true || videoMode.status(catalog.find((m) => m.id === (node.data.model?? (requestModels[0]?.id ?? catalog[0]?.id ?? "")))) === "暂不可用"}
onClick={() => void submitNode(node, () => generateVideo(node))}
className="min-h-12 w-full rounded-xl bg-[#007F62] py-2.5 text-[15px] font-semibold text-white hover:bg-[#5ED6AC] disabled:bg-[#1E4439] disabled:text-[#9DBFAF]">
{(catalog.find((m) => m.id === (node.data.model?? (requestModels[0]?.id ?? catalog[0]?.id ?? "")))?.unavailable || videoMode.status(catalog.find((m) => m.id === (node.data.model?? (requestModels[0]?.id ?? catalog[0]?.id ?? "")))) === "暂不可用")? "暂不可用，请重新选择模型": node.data.status === "queued" || node.data.status === "processing"? "生成中…": node.data.videoUrl? "重新生成": "生成视频"}
</button>
</footer>
)}
</section>
))}
</div>

{/* 双击添加节点菜单 */}
{menu && (
<div id="canvas-add-menu" role="dialog" aria-label="添加节点" data-ui className="absolute z-40 flex flex-col items-start [&>div]:min-h-0" style={{
  left: `clamp(8px, ${menu.sx}px, 100% - 14rem - 8px)`,
  top: `clamp(8px, ${menu.sy}px, 30% - 8px)`,
  bottom: "calc(8px + env(safe-area-inset-bottom, 0px))",
  pointerEvents: "none",
}}>
{addMenu({ x: menu.wx, y: menu.wy})}
</div>
)}

{/* 空状态：四卡 + AI 输入条 */}
{nodes.length === 0 && (
<div data-ui className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-5 p-4 [&_button]:pointer-events-auto [&_form]:pointer-events-auto">
<p className="text-center text-base font-semibold text-[#DDEEE5]">点下方卡片或「＋ 添加」创建节点<span className="mt-1 block text-xs font-normal text-[#6B8F81]">单指拖动画布 · 双指缩放 · 双击空白处也可添加</span></p>
<div className="grid w-full max-w-2xl grid-cols-2 gap-3 sm:grid-cols-4">
{[
{ label: "原创剧本", icon: "✎", kind: "script" as NodeKind},
{ label: "生成图片", icon: "▦", kind: "image" as NodeKind},
{ label: "生成视频", icon: "▶", kind: "video" as NodeKind},
{ label: "上传音频", icon: "♪", kind: "audio" as NodeKind},
].map((c) => (
<button key={c.label} type="button" onClick={() => addNode(c.kind)}
className="flex h-24 flex-col items-center justify-center gap-2 rounded-2xl active:scale-[0.98] sm:h-28 border border-[#2A5246] bg-[#14332B]/80 text-sm hover:border-[#83E3BF] hover:bg-[#14332B]">
<span className="text-2xl">{c.icon}</span>{c.label}
</button>
))}
</div>
<form className="flex w-full max-w-xl items-center gap-2 rounded-full border border-[#2A5246] bg-[#0E2A24] py-1.5 pl-4 pr-1.5"
onSubmit={(e) => { e.preventDefault(); aiCreate();}}>
<span className="text-[#5ED6AC]">✦</span>
<input value={aiInput} onChange={(e) => setAiInput(e.target.value)}
placeholder="帮我做一个10秒的创意视频"
className="min-h-11 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-[#6B8F81]" />
<button type="submit" aria-label="创建"
className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#007F62] font-bold text-white hover:bg-[#009B78]">↑</button>
</form>
</div>
)}

{/* 手机单手：右下添加节点 */}
<button type="button" data-ui aria-label="添加节点"
onClick={() => { const c = centerWorld(); setMenu(menu? null: { sx: 12, sy: 60, wx: c.x, wy: c.y});}}
className="absolute bottom-3 right-3 z-30 flex h-14 w-14 items-center justify-center rounded-full bg-[#007F62] text-2xl font-bold text-white shadow-2xl transition active:scale-95 md:hidden">＋</button>
{/* 左下缩放（桌面在工具栏，移动端浮动） */}
<div data-ui className="absolute bottom-3 left-3 z-30 flex items-center gap-1 rounded-full bg-[#0E2A24]/90 px-2 py-1 text-xs md:hidden">
<button type="button" aria-label="缩小" className="flex h-11 w-11 items-center justify-center" onClick={() => zoomBy(0.8)}>−</button>
<span>{Math.round(viewport.k * 100)}%</span>
<button type="button" aria-label="放大" className="flex h-11 w-11 items-center justify-center" onClick={() => zoomBy(1 / 0.8)}>＋</button>
<button type="button" className="min-h-11 px-2" onClick={fitView}>适应</button>
<button type="button" aria-label="撤销" className="flex h-11 w-11 items-center justify-center text-base disabled:opacity-35" disabled={!canUndo} onClick={undoCanvas}>↩</button>
<button type="button" aria-label="重做" className="flex h-11 w-11 items-center justify-center text-base disabled:opacity-35" disabled={!canRedo} onClick={redoCanvas}>↪</button>
</div>
</div>
</div>

{/* 移动端底部工具栏 */}
<nav aria-label="画布工具" className="z-30 flex items-stretch gap-1 overflow-x-auto border-t border-[#23473D] bg-[#0E2A24] px-1 pb-1.5 pt-1.5 md:hidden">
{[
{ label: "节点", icon: "⧉", fn: () => setPanel(panel === "nodes"? null: "nodes")},
{ label: "素材", icon: "✦", fn: () => setPanel(panel === "square"? null: "square")},
{ label: "添加", icon: "✚", fn: () => { const c = centerWorld(); setMenu(menu? null: { sx: 12, sy: 60, wx: c.x, wy: c.y});}},
{ label: "资产", icon: "▣", fn: () => setPanel(panel === "assets"? null: "assets")},
{ label: "导演台", icon: "◎", fn: () => setPanel(panel === "director"? null: "director")},
{ label: "剪辑器", icon: "✂", fn: () => setPanel(panel === "editor"? null: "editor")},
{ label: "全部", icon: "☰", fn: () => setPanel(panel === "all"? null: "all")},
].map((b) => (
<button key={b.label} type="button" onClick={b.fn}
className="flex min-h-12 min-w-[52px] flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 text-xs text-[#C4DCD2] hover:bg-[#14332B] active:scale-95">
<span className="text-base">{b.icon}</span>{b.label}
</button>
))}
</nav>

{(notice || saveWarn || pendingFrom) && (
<footer className="z-30 border-t border-[#23473D] bg-[#0E2A24] px-3 py-1.5 text-xs text-[#9DBFAF]">
{pendingFrom && <span className="text-[#83E3BF]">连线中：点目标节点左侧圆点完成。 </span>}
{notice && <span>{notice} </span>}
{saveWarn && !synced && <span className="text-[#83E3BF]">画布保存失败，可能超出浏览器存储上限，刷新可能丢失。</span>}
</footer>
)}
</main>
);
}

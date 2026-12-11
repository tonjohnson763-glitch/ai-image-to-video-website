// 无限画布：图片节点 + 提示词节点 -> 视频节点
// 自研轻量实现（div 节点 + SVG 连线 + transform 平移/缩放），不引入
// React Flow 等重依赖，避免增加包体积和 Cloudflare OpenNext 构建风险；
// 节点交互需求（拖拽、连线、缩放）用原生 Pointer Events 即可满足。
// 生成复用首页同一套接口 /api/generate + /api/status/[id]，演示/真实模式一致；
// 免费额度与首页共用同一个 localStorage 计数（每天 3 次）。
// 画布状态（节点/连线/位置/视口）存 localStorage，刷新后恢复；
// 图片会压缩到最长边 1024px 后以 data URL 保存，仍可能超出浏览器存储上限，
// 保存失败时页面会提示，不会崩溃。

"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  CAMERA_MOTIONS,
  DEFAULT_NEGATIVE_PROMPT,
  PROMPT_PRESETS,
} from "@/lib/presets";

const DAILY_LIMIT = 3;
const QUOTA_KEY = "i2v-quota";
const CANVAS_KEY = "i2v-canvas-v1";
const NODE_W = 300;

type NodeKind = "image" | "prompt" | "video";
type TaskStatus = "queued" | "processing" | "completed" | "failed";

interface NodeData {
  imageDataUrl?: string;
  imageName?: string;
  prompt?: string;
  negativePrompt?: string;
  camera?: string;
  duration?: 5 | 10;
  aspect?: "9:16" | "16:9";
  videoUrl?: string;
  status?: TaskStatus;
  progress?: number;
  taskId?: string;
  error?: string;
}

interface CNode {
  id: string;
  kind: NodeKind;
  x: number;
  y: number;
  data: NodeData;
}

interface CEdge {
  id: string;
  from: string;
  to: string;
}

interface Viewport {
  x: number;
  y: number;
  k: number;
}

interface CanvasState {
  nodes: CNode[];
  edges: CEdge[];
  viewport: Viewport;
}

function uid(): string {
  return Math.random().toString(36).slice(2, 9) + Date.now().toString(36);
}

function todayStr(): string {
  return new Date().toISOString().slice(0, 10);
}

function readQuotaUsed(): number {
  try {
    const raw = localStorage.getItem(QUOTA_KEY);
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as { date?: string; used?: number };
    return parsed.date === todayStr() ? (parsed.used ?? 0) : 0;
  } catch {
    return 0;
  }
}

function defaultState(): CanvasState {
  const img = uid();
  const pr = uid();
  const vid = uid();
  return {
    nodes: [
      { id: img, kind: "image", x: 40, y: 80, data: {} },
      {
        id: pr,
        kind: "prompt",
        x: 40,
        y: 380,
        data: {
          prompt: "",
          negativePrompt: DEFAULT_NEGATIVE_PROMPT,
          camera: CAMERA_MOTIONS[1].name,
          duration: 5,
          aspect: "9:16",
        },
      },
      { id: vid, kind: "video", x: 460, y: 200, data: {} },
    ],
    edges: [
      { id: uid(), from: img, to: vid },
      { id: uid(), from: pr, to: vid },
    ],
    viewport: { x: 0, y: 0, k: 1 },
  };
}

function loadState(): CanvasState {
  try {
    const raw = localStorage.getItem(CANVAS_KEY);
    if (!raw) return defaultState();
    const parsed = JSON.parse(raw) as CanvasState;
    if (!Array.isArray(parsed.nodes) || !Array.isArray(parsed.edges)) {
      return defaultState();
    }
    return {
      nodes: parsed.nodes,
      edges: parsed.edges,
      viewport: parsed.viewport ?? { x: 0, y: 0, k: 1 },
    };
  } catch {
    return defaultState();
  }
}

const KIND_LABEL: Record<NodeKind, string> = {
  image: "图片节点",
  prompt: "提示词节点",
  video: "视频节点",
};

const KIND_COLOR: Record<NodeKind, string> = {
  image: "border-sky-500/60",
  prompt: "border-violet-500/60",
  video: "border-emerald-500/60",
};

export default function CanvasPage() {
  const [state, setState] = useState<CanvasState>(() =>
    typeof window === "undefined" ? defaultState() : loadState(),
  );
  const [selected, setSelected] = useState<string | null>(null);
  const [pendingFrom, setPendingFrom] = useState<string | null>(null);
  const [mode, setMode] = useState<"mock" | "kling">("mock");
  const [modelLabel, setModelLabel] = useState(
    "Kling 3.0 Standard · 720p · 有音频",
  );
  const [quotaUsed, setQuotaUsed] = useState<number>(() =>
    typeof window === "undefined" ? 0 : readQuotaUsed(),
  );
  const [saveWarn, setSaveWarn] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const panRef = useRef<{ startX: number; startY: number; vp: Viewport } | null>(null);
  const pinchRef = useRef<{ dist: number; vp: Viewport; cx: number; cy: number } | null>(null);
  const dragRef = useRef<{ id: string; startX: number; startY: number; nx: number; ny: number } | null>(null);

  const { nodes, edges, viewport } = state;
  const remaining = Math.max(0, DAILY_LIMIT - quotaUsed);

  useEffect(() => {
    fetch("/api/mode")
      .then((r) => r.json())
      .then((d: { mode?: "mock" | "kling"; label?: string }) => {
        if (d.mode) setMode(d.mode);
        if (d.label) setModelLabel(d.label);
      })
      .catch(() => {});
  }, []);

  // 持久化（防抖；图片 data URL 太大时会超 localStorage 上限，提示但不崩溃）
  useEffect(() => {
    const t = setTimeout(() => {
      try {
        localStorage.setItem(CANVAS_KEY, JSON.stringify(state));
        setSaveWarn(false);
      } catch {
        setSaveWarn(true);
      }
    }, 400);
    return () => clearTimeout(t);
  }, [state]);

  const updateNode = useCallback((id: string, patch: Partial<NodeData>) => {
    setState((s) => ({
      ...s,
      nodes: s.nodes.map((n) =>
        n.id === id ? { ...n, data: { ...n.data, ...patch } } : n,
      ),
    }));
  }, []);

  // 轮询所有生成中的视频节点
  const generatingKey = nodes
    .filter((n) => n.kind === "video" && n.data.taskId &&
      (n.data.status === "queued" || n.data.status === "processing"))
    .map((n) => `${n.id}:${n.data.taskId}`)
    .join(",");
  useEffect(() => {
    if (!generatingKey) return;
    const timer = setInterval(async () => {
      for (const pair of generatingKey.split(",")) {
        const [nodeId, taskId] = pair.split(":");
        try {
          const res = await fetch(`/api/status/${taskId}`);
          const data = (await res.json()) as {
            status?: TaskStatus;
            progress?: number;
            videoUrl?: string | null;
            error?: string | null;
          };
          updateNode(nodeId, {
            status: data.status,
            progress: data.progress ?? 0,
            videoUrl: data.videoUrl ?? undefined,
            error: data.status === "failed" ? (data.error ?? "生成失败，请重试") : undefined,
          });
        } catch {
          // 网络抖动等下一次轮询
        }
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [generatingKey, updateNode]);

  // Delete 键删除选中节点（输入框里打字时不触发）
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.key !== "Delete" && e.key !== "Backspace") || !selected) return;
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      deleteNode(selected);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  function centerWorld(): { x: number; y: number } {
    const el = containerRef.current;
    const w = el?.clientWidth ?? 900;
    const h = el?.clientHeight ?? 600;
    return {
      x: (w / 2 - viewport.x) / viewport.k - NODE_W / 2,
      y: (h / 2 - viewport.y) / viewport.k - 120,
    };
  }

  function addNode(kind: NodeKind) {
    const c = centerWorld();
    const offset = (nodes.length % 5) * 36;
    const node: CNode = {
      id: uid(),
      kind,
      x: c.x + offset,
      y: c.y + offset,
      data:
        kind === "prompt"
          ? {
              prompt: "",
              negativePrompt: DEFAULT_NEGATIVE_PROMPT,
              camera: CAMERA_MOTIONS[1].name,
              duration: 5,
              aspect: "9:16",
            }
          : {},
    };
    setState((s) => ({ ...s, nodes: [...s.nodes, node] }));
    setSelected(node.id);
    setNotice(`已添加${KIND_LABEL[kind]}，拖动标题栏移动，点节点右侧圆点再点目标节点左侧圆点即可连线`);
  }

  function deleteNode(id: string) {
    setState((s) => ({
      ...s,
      nodes: s.nodes.filter((n) => n.id !== id),
      edges: s.edges.filter((e) => e.from !== id && e.to !== id),
    }));
    if (selected === id) setSelected(null);
    if (pendingFrom === id) setPendingFrom(null);
  }

  function duplicateNode(node: CNode) {
    const copy: CNode = {
      id: uid(),
      kind: node.kind,
      x: node.x + 40,
      y: node.y + 40,
      data:
        node.kind === "video"
          ? {}
          : { ...node.data },
    };
    setState((s) => ({ ...s, nodes: [...s.nodes, copy] }));
    setSelected(copy.id);
  }

  function clearCanvas() {
    if (!window.confirm("确定清空整个画布吗？节点和连线都会删除。")) return;
    setState({ nodes: [], edges: [], viewport: { x: 0, y: 0, k: 1 } });
    setSelected(null);
    setPendingFrom(null);
  }

  function onPortClick(nodeId: string, side: "in" | "out") {
    if (side === "out") {
      setPendingFrom(nodeId);
      setNotice("已选中输出端，再点目标节点左侧的圆点完成连线");
      return;
    }
    if (!pendingFrom) {
      setNotice("先点源节点右侧的圆点，再点目标节点左侧的圆点");
      return;
    }
    if (pendingFrom === nodeId) {
      setPendingFrom(null);
      return;
    }
    setState((s) => {
      if (s.edges.some((e) => e.from === pendingFrom && e.to === nodeId)) return s;
      return { ...s, edges: [...s.edges, { id: uid(), from: pendingFrom, to: nodeId }] };
    });
    setPendingFrom(null);
    setNotice("已连线");
  }

  function zoomBy(factor: number, cx?: number, cy?: number) {
    setState((s) => {
      const el = containerRef.current;
      const px = cx ?? (el?.clientWidth ?? 900) / 2;
      const py = cy ?? (el?.clientHeight ?? 600) / 2;
      const k = Math.min(2.5, Math.max(0.2, s.viewport.k * factor));
      const scale = k / s.viewport.k;
      return {
        ...s,
        viewport: {
          k,
          x: px - (px - s.viewport.x) * scale,
          y: py - (py - s.viewport.y) * scale,
        },
      };
    });
  }

  function fitView() {
    if (nodes.length === 0) {
      setState((s) => ({ ...s, viewport: { x: 0, y: 0, k: 1 } }));
      return;
    }
    const el = containerRef.current;
    const w = el?.clientWidth ?? 900;
    const h = el?.clientHeight ?? 600;
    const minX = Math.min(...nodes.map((n) => n.x));
    const minY = Math.min(...nodes.map((n) => n.y));
    const maxX = Math.max(...nodes.map((n) => n.x + NODE_W));
    const maxY = Math.max(...nodes.map((n) => n.y + 320));
    const k = Math.min(1.5, Math.max(0.2, Math.min(w / (maxX - minX + 80), h / (maxY - minY + 80))));
    setState((s) => ({
      ...s,
      viewport: {
        k,
        x: (w - (maxX - minX) * k) / 2 - minX * k,
        y: (h - (maxY - minY) * k) / 2 - minY * k,
      },
    }));
  }

  // 背景平移 + 双指缩放（Pointer Events，鼠标/触摸通用）
  function onBgPointerDown(e: React.PointerEvent) {
    if ((e.target as HTMLElement).closest("[data-node]")) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointersRef.current.size === 2) {
      const pts = [...pointersRef.current.values()];
      pinchRef.current = {
        dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y),
        vp: viewport,
        cx: (pts[0].x + pts[1].x) / 2,
        cy: (pts[0].y + pts[1].y) / 2,
      };
      panRef.current = null;
    } else {
      panRef.current = { startX: e.clientX, startY: e.clientY, vp: viewport };
    }
    setSelected(null);
  }

  function onBgPointerMove(e: React.PointerEvent) {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const rect = containerRef.current?.getBoundingClientRect();
    if (pinchRef.current && pointersRef.current.size === 2) {
      const pts = [...pointersRef.current.values()];
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const { vp, cx, cy } = pinchRef.current;
      const px = cx - (rect?.left ?? 0);
      const py = cy - (rect?.top ?? 0);
      const k = Math.min(2.5, Math.max(0.2, (vp.k * dist) / Math.max(1, pinchRef.current.dist)));
      const scale = k / vp.k;
      setState((s) => ({
        ...s,
        viewport: { k, x: px - (px - vp.x) * scale, y: py - (py - vp.y) * scale },
      }));
      return;
    }
    if (panRef.current) {
      const { startX, startY, vp } = panRef.current;
      setState((s) => ({
        ...s,
        viewport: { ...vp, x: vp.x + e.clientX - startX, y: vp.y + e.clientY - startY },
      }));
    }
  }

  function onBgPointerUp(e: React.PointerEvent) {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) pinchRef.current = null;
    if (pointersRef.current.size === 0) panRef.current = null;
  }

  function onWheel(e: React.WheelEvent) {
    const rect = containerRef.current?.getBoundingClientRect();
    zoomBy(e.deltaY < 0 ? 1.1 : 0.9, e.clientX - (rect?.left ?? 0), e.clientY - (rect?.top ?? 0));
  }

  function onNodeDragStart(e: React.PointerEvent, node: CNode) {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = { id: node.id, startX: e.clientX, startY: e.clientY, nx: node.x, ny: node.y };
    setSelected(node.id);
  }

  function onNodeDragMove(e: React.PointerEvent) {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = (e.clientX - drag.startX) / viewport.k;
    const dy = (e.clientY - drag.startY) / viewport.k;
    setState((s) => ({
      ...s,
      nodes: s.nodes.map((n) =>
        n.id === drag.id ? { ...n, x: drag.nx + dx, y: drag.ny + dy } : n,
      ),
    }));
  }

  async function pickImage(nodeId: string, file: File | undefined | null) {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      updateNode(nodeId, { error: "请选择一张图片（JPG / PNG / WebP）" });
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      updateNode(nodeId, { error: "图片不能超过 10MB" });
      return;
    }
    // 压缩到最长边 1024px 再保存，减小 localStorage 占用
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error("图片读取失败"));
        img.src = url;
      });
      const scale = Math.min(1, 1024 / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      canvas.getContext("2d")?.drawImage(img, 0, 0, canvas.width, canvas.height);
      updateNode(nodeId, {
        imageDataUrl: canvas.toDataURL("image/jpeg", 0.85),
        imageName: file.name,
        error: undefined,
      });
    } catch {
      updateNode(nodeId, { error: "图片读取失败，请换一张" });
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function findInputs(videoId: string): { image?: CNode; prompt?: CNode } {
    const incoming = edges.filter((e) => e.to === videoId).map((e) => nodes.find((n) => n.id === e.from));
    return {
      image: incoming.find((n) => n?.kind === "image") ?? nodes.find((n) => n.kind === "image" && n.data.imageDataUrl),
      prompt: incoming.find((n) => n?.kind === "prompt") ?? nodes.find((n) => n.kind === "prompt"),
    };
  }

  async function generateForVideo(video: CNode) {
    const { image, prompt: promptNode } = findInputs(video.id);
    if (!image?.data.imageDataUrl) {
      updateNode(video.id, { error: "请先给图片节点上传图片，并连线到这个视频节点" });
      return;
    }
    const promptText = (promptNode?.data.prompt ?? "").trim();
    if (!promptText) {
      updateNode(video.id, { error: "请先在提示词节点填写画面描述，并连线到这个视频节点" });
      return;
    }
    if (readQuotaUsed() >= DAILY_LIMIT) {
      updateNode(video.id, { error: `今日免费次数已用完（每天 ${DAILY_LIMIT} 次，与首页共用），明天再来` });
      return;
    }
    updateNode(video.id, { error: undefined, status: "queued", progress: 0, videoUrl: undefined });

    const cameraSuffix =
      CAMERA_MOTIONS.find((c) => c.name === promptNode?.data.camera)?.suffix ?? "";
    const blob = await (await fetch(image.data.imageDataUrl)).blob();
    const form = new FormData();
    form.append("image", blob, image.data.imageName ?? "canvas-image.jpg");
    form.append("prompt", (promptText + cameraSuffix).slice(0, 500));
    form.append("negativePrompt", (promptNode?.data.negativePrompt ?? "").trim());
    form.append("duration", String(promptNode?.data.duration ?? 5));
    form.append("aspect", promptNode?.data.aspect ?? "9:16");

    try {
      const res = await fetch("/api/generate", { method: "POST", body: form });
      const data = (await res.json()) as { id?: string; error?: string };
      if (!res.ok || !data.id) {
        updateNode(video.id, { status: "failed", error: data.error ?? "提交失败，请重试" });
        return;
      }
      const used = readQuotaUsed() + 1;
      localStorage.setItem(QUOTA_KEY, JSON.stringify({ date: todayStr(), used }));
      setQuotaUsed(used);
      updateNode(video.id, { taskId: data.id, status: "processing", progress: 0 });
    } catch {
      updateNode(video.id, { status: "failed", error: "网络出错，请检查后重试" });
    }
  }

  function generateFromPrompt(promptNode: CNode) {
    const video: CNode = {
      id: uid(),
      kind: "video",
      x: promptNode.x + 420,
      y: promptNode.y,
      data: {},
    };
    const image = nodes.find((n) => n.kind === "image" && n.data.imageDataUrl) ??
      nodes.find((n) => n.kind === "image");
    setState((s) => ({
      ...s,
      nodes: [...s.nodes, video],
      edges: [
        ...s.edges,
        ...(image ? [{ id: uid(), from: image.id, to: video.id }] : []),
        { id: uid(), from: promptNode.id, to: video.id },
      ],
    }));
    setSelected(video.id);
    // 等新节点进入状态后再生成（用最新数据直接调用，避免闭包里没有新节点）
    setTimeout(() => {
      setState((s) => {
        const v = s.nodes.find((n) => n.id === video.id);
        if (v) void generateForVideoWith(s, v);
        return s;
      });
    }, 50);
  }

  // generateForVideo 的状态快照版，供刚创建的视频节点使用
  async function generateForVideoWith(snapshot: CanvasState, video: CNode) {
    const incoming = snapshot.edges
      .filter((e) => e.to === video.id)
      .map((e) => snapshot.nodes.find((n) => n.id === e.from));
    const image = incoming.find((n) => n?.kind === "image");
    const promptNode = incoming.find((n) => n?.kind === "prompt");
    if (!image?.data.imageDataUrl || !promptNode || !(promptNode.data.prompt ?? "").trim()) {
      updateNode(video.id, {
        error: !image?.data.imageDataUrl
          ? "请先给图片节点上传图片"
          : "请先在提示词节点填写画面描述",
      });
      return;
    }
    // 复用主生成逻辑时需要最新 edges/nodes，临时借用闭包会拿到旧状态，
    // 所以这里直接按快照组装请求，其余与 generateForVideo 相同。
    if (readQuotaUsed() >= DAILY_LIMIT) {
      updateNode(video.id, { error: `今日免费次数已用完（每天 ${DAILY_LIMIT} 次，与首页共用）` });
      return;
    }
    updateNode(video.id, { error: undefined, status: "queued", progress: 0 });
    const cameraSuffix =
      CAMERA_MOTIONS.find((c) => c.name === promptNode.data.camera)?.suffix ?? "";
    const blob = await (await fetch(image.data.imageDataUrl)).blob();
    const form = new FormData();
    form.append("image", blob, image.data.imageName ?? "canvas-image.jpg");
    form.append("prompt", ((promptNode.data.prompt ?? "").trim() + cameraSuffix).slice(0, 500));
    form.append("negativePrompt", (promptNode.data.negativePrompt ?? "").trim());
    form.append("duration", String(promptNode.data.duration ?? 5));
    form.append("aspect", promptNode.data.aspect ?? "9:16");
    try {
      const res = await fetch("/api/generate", { method: "POST", body: form });
      const data = (await res.json()) as { id?: string; error?: string };
      if (!res.ok || !data.id) {
        updateNode(video.id, { status: "failed", error: data.error ?? "提交失败，请重试" });
        return;
      }
      const used = readQuotaUsed() + 1;
      localStorage.setItem(QUOTA_KEY, JSON.stringify({ date: todayStr(), used }));
      setQuotaUsed(used);
      updateNode(video.id, { taskId: data.id, status: "processing", progress: 0 });
    } catch {
      updateNode(video.id, { status: "failed", error: "网络出错，请检查后重试" });
    }
  }

  const btn =
    "rounded-full bg-neutral-800 px-3 py-2 text-xs text-neutral-200 hover:bg-neutral-700 whitespace-nowrap";
  const chip = (active: boolean) =>
    `rounded-full px-3 py-1.5 text-xs ${active ? "bg-indigo-500 text-white" : "bg-neutral-800 text-neutral-300 hover:bg-neutral-700"}`;

  return (
    <main className="flex h-dvh flex-col bg-neutral-950 text-neutral-100">
      {/* 工具栏 */}
      <header className="z-20 flex flex-wrap items-center gap-2 border-b border-neutral-800 bg-neutral-900 px-3 py-2">
        <Link href="/" className={btn}>← 返回首页</Link>
        <h1 className="text-lg font-bold">无限画布</h1>
        <span className={`rounded-full px-3 py-1 text-xs ${mode === "mock" ? "bg-amber-500/20 text-amber-300" : "bg-emerald-500/20 text-emerald-300"}`}>
          {mode === "mock"
            ? `演示模式 · ${modelLabel}（未接密钥）`
            : `真实模式 · ${modelLabel}`}
        </span>
        <span className="rounded-full bg-neutral-800 px-3 py-1 text-xs">
          今日剩余免费次数：{remaining} / {DAILY_LIMIT}
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={btn} onClick={() => addNode("image")}>+ 图片节点</button>
          <button type="button" className={btn} onClick={() => addNode("prompt")}>+ 提示词节点</button>
          <button type="button" className={btn} onClick={() => addNode("video")}>+ 视频节点</button>
          <button type="button" className={btn} onClick={() => zoomBy(1.2)} aria-label="放大">放大 +</button>
          <button type="button" className={btn} onClick={() => zoomBy(0.8)} aria-label="缩小">缩小 −</button>
          <button type="button" className={btn} onClick={() => setState((s) => ({ ...s, viewport: { x: 0, y: 0, k: 1 } }))}>重置视图</button>
          <button type="button" className={btn} onClick={fitView}>适应全部</button>
          <button type="button" className={`${btn} hover:bg-red-500/40`} onClick={clearCanvas}>清空画布</button>
        </div>
      </header>

      {/* 画布区 */}
      <div
        ref={containerRef}
        className="relative flex-1 touch-none overflow-hidden"
        style={{
          backgroundImage:
            "radial-gradient(circle, #262626 1px, transparent 1px)",
          backgroundSize: `${24 * viewport.k}px ${24 * viewport.k}px`,
          backgroundPosition: `${viewport.x}px ${viewport.y}px`,
          cursor: "grab",
        }}
        onPointerDown={onBgPointerDown}
        onPointerMove={onBgPointerMove}
        onPointerUp={onBgPointerUp}
        onPointerCancel={onBgPointerUp}
        onWheel={onWheel}
      >
        <div
          className="absolute left-0 top-0 origin-top-left"
          style={{ transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.k})` }}
        >
          {/* 连线层 */}
          <svg className="pointer-events-none absolute left-0 top-0 overflow-visible" width="1" height="1">
            {edges.map((edge) => {
              const from = nodes.find((n) => n.id === edge.from);
              const to = nodes.find((n) => n.id === edge.to);
              if (!from || !to) return null;
              const x1 = from.x + NODE_W;
              const y1 = from.y + 28;
              const x2 = to.x;
              const y2 = to.y + 28;
              const bend = Math.max(60, Math.abs(x2 - x1) / 2);
              return (
                <path
                  key={edge.id}
                  d={`M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`}
                  fill="none"
                  stroke={pendingFrom === edge.from ? "#818cf8" : "#6366f1"}
                  strokeWidth={2.5}
                />
              );
            })}
          </svg>

          {/* 节点层 */}
          {nodes.map((node) => (
            <section
              key={node.id}
              data-node={node.id}
              onPointerDown={(e) => e.stopPropagation()}
              className={`absolute rounded-2xl border-2 bg-neutral-900 shadow-xl ${KIND_COLOR[node.kind]} ${
                selected === node.id ? "ring-2 ring-indigo-400" : ""
              }`}
              style={{ left: node.x, top: node.y, width: NODE_W }}
              onClick={() => setSelected(node.id)}
            >
              {/* 输入/输出端口 */}
              <button
                type="button"
                aria-label={`${KIND_LABEL[node.kind]}输入端`}
                title="输入端：先点源节点右侧圆点，再点这里连线"
                onClick={(e) => { e.stopPropagation(); onPortClick(node.id, "in"); }}
                className="absolute -left-2.5 top-[18px] z-10 h-5 w-5 rounded-full border-2 border-neutral-950 bg-neutral-300 hover:bg-indigo-300"
              />
              <button
                type="button"
                aria-label={`${KIND_LABEL[node.kind]}输出端`}
                title="输出端：点这里，再点目标节点左侧圆点连线"
                onClick={(e) => { e.stopPropagation(); onPortClick(node.id, "out"); }}
                className={`absolute -right-2.5 top-[18px] z-10 h-5 w-5 rounded-full border-2 border-neutral-950 hover:bg-indigo-300 ${
                  pendingFrom === node.id ? "bg-indigo-400" : "bg-neutral-300"
                }`}
              />

              {/* 标题栏（拖拽把手） */}
              <div
                className="flex cursor-move touch-none items-center justify-between rounded-t-2xl bg-neutral-800 px-3 py-2"
                onPointerDown={(e) => onNodeDragStart(e, node)}
                onPointerMove={onNodeDragMove}
                onPointerUp={() => { dragRef.current = null; }}
                onPointerCancel={() => { dragRef.current = null; }}
              >
                <span className="text-sm font-semibold">{KIND_LABEL[node.kind]}</span>
                <span className="flex gap-1" onPointerDown={(e) => e.stopPropagation()}>
                  <button type="button" className="rounded px-2 py-1 text-xs hover:bg-neutral-700" onClick={() => duplicateNode(node)}>复制</button>
                  <button type="button" className="rounded px-2 py-1 text-xs hover:bg-red-500/40" onClick={() => deleteNode(node.id)}>删除</button>
                </span>
              </div>

              <div className="space-y-3 p-3">
                {node.kind === "image" && (
                  <>
                    <label className="flex min-h-36 cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-neutral-700 p-3 text-center hover:border-neutral-500">
                      {node.data.imageDataUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={node.data.imageDataUrl} alt="图片节点预览" className="max-h-52 rounded-lg object-contain" />
                      ) : (
                        <>
                          <span className="text-sm text-neutral-300">点击上传图片</span>
                          <span className="mt-1 text-xs text-neutral-500">JPG / PNG / WebP，10MB 以内，会压缩保存</span>
                        </>
                      )}
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => void pickImage(node.id, e.target.files?.[0])}
                      />
                    </label>
                    {node.data.imageName && (
                      <p className="truncate text-xs text-neutral-400">已选：{node.data.imageName}（点图可更换）</p>
                    )}
                  </>
                )}

                {node.kind === "prompt" && (
                  <>
                    <textarea
                      value={node.data.prompt ?? ""}
                      onChange={(e) => updateNode(node.id, { prompt: e.target.value })}
                      maxLength={500}
                      rows={4}
                      placeholder="例如：女孩在夜景阳台上轻轻转身，长发飘起"
                      className="w-full resize-none rounded-xl border border-neutral-700 bg-neutral-800 p-2.5 text-sm outline-none focus:border-indigo-400"
                    />
                    <div className="space-y-1.5">
                      {PROMPT_PRESETS.map((group) => (
                        <div key={group.category} className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] text-neutral-500">{group.category}</span>
                          {group.presets.map((preset) => (
                            <button
                              key={preset.name}
                              type="button"
                              title={preset.prompt}
                              onClick={() => updateNode(node.id, { prompt: preset.prompt })}
                              className="rounded-full bg-neutral-800 px-2.5 py-1 text-[11px] hover:bg-indigo-500 hover:text-white"
                            >
                              {preset.name}
                            </button>
                          ))}
                        </div>
                      ))}
                    </div>
                    <label className="block text-xs text-neutral-400">
                      运镜
                      <select
                        value={node.data.camera ?? CAMERA_MOTIONS[1].name}
                        onChange={(e) => updateNode(node.id, { camera: e.target.value })}
                        className="mt-1 w-full rounded-xl border border-neutral-700 bg-neutral-800 p-2.5 text-sm outline-none"
                      >
                        {CAMERA_MOTIONS.map((c) => (
                          <option key={c.name} value={c.name}>{c.name}</option>
                        ))}
                      </select>
                    </label>
                    <label className="block text-xs text-neutral-400">
                      负面提示词
                      <input
                        value={node.data.negativePrompt ?? ""}
                        onChange={(e) => updateNode(node.id, { negativePrompt: e.target.value })}
                        maxLength={200}
                        className="mt-1 w-full rounded-xl border border-neutral-700 bg-neutral-800 p-2.5 text-sm outline-none focus:border-indigo-400"
                      />
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {([5, 10] as const).map((d) => (
                        <button key={d} type="button" className={chip(node.data.duration === d)}
                          onClick={() => updateNode(node.id, { duration: d })}>{d} 秒</button>
                      ))}
                      {(["9:16", "16:9"] as const).map((a) => (
                        <button key={a} type="button" className={chip(node.data.aspect === a)}
                          onClick={() => updateNode(node.id, { aspect: a })}>
                          {a} {a === "9:16" ? "竖屏" : "横屏"}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => generateFromPrompt(node)}
                      className="w-full rounded-xl bg-indigo-500 py-2.5 text-sm font-semibold text-white hover:bg-indigo-400"
                    >
                      用此提示词生成视频
                    </button>
                  </>
                )}

                {node.kind === "video" && (
                  <>
                    {node.data.videoUrl && node.data.status === "completed" ? (
                      <>
                        <video
                          src={node.data.videoUrl}
                          controls
                          loop
                          playsInline
                          className="mx-auto max-h-72 w-full rounded-xl bg-black object-contain"
                        />
                        <a
                          href={node.data.videoUrl}
                          download={`图生视频-${(node.data.taskId ?? node.id).slice(0, 8)}.mp4`}
                          className="block rounded-xl bg-emerald-500 py-2.5 text-center text-sm font-semibold text-white hover:bg-emerald-400"
                        >
                          下载视频
                        </a>
                        {mode === "mock" && (
                          <p className="text-xs text-amber-300">演示模式：这是示例视频，不是 AI 生成的。</p>
                        )}
                      </>
                    ) : (
                      <p className="text-sm text-neutral-400">
                        把图片节点和提示词节点连到这里，点下方按钮生成。
                        {mode === "mock" ? "演示模式约 25 秒完成。" : "真实生成通常 1-3 分钟。"}
                      </p>
                    )}
                    {(node.data.status === "queued" || node.data.status === "processing") && (
                      <div>
                        <p className="text-sm text-neutral-300">生成中… {node.data.progress ?? 0}%</p>
                        <div className="mt-2 h-3 overflow-hidden rounded-full bg-neutral-800">
                          <div className="h-full bg-indigo-500 transition-all" style={{ width: `${node.data.progress ?? 0}%` }} />
                        </div>
                      </div>
                    )}
                    <button
                      type="button"
                      disabled={node.data.status === "queued" || node.data.status === "processing"}
                      onClick={() => void generateForVideo(node)}
                      className="w-full rounded-xl bg-indigo-500 py-2.5 text-sm font-semibold text-white hover:bg-indigo-400 disabled:cursor-not-allowed disabled:bg-neutral-700 disabled:text-neutral-400"
                    >
                      {node.data.status === "queued" || node.data.status === "processing"
                        ? "生成中…"
                        : node.data.videoUrl
                          ? "重新生成"
                          : "生成视频"}
                    </button>
                  </>
                )}

                {node.data.error && (
                  <p className="rounded-lg bg-red-500/15 px-3 py-2 text-sm text-red-300">{node.data.error}</p>
                )}
              </div>
            </section>
          ))}
        </div>

        {nodes.length === 0 && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-neutral-400">
            画布是空的。点上方「+ 图片节点」「+ 提示词节点」「+ 视频节点」开始，
            把图片和提示词连到视频节点就能生成。
          </div>
        )}
      </div>

      {/* 底部提示栏 */}
      <footer className="z-20 border-t border-neutral-800 bg-neutral-900 px-3 py-2 text-xs leading-relaxed text-neutral-400">
        <p>
          操作：拖背景平移 · 滚轮/双指缩放（当前 {Math.round(viewport.k * 100)}%）·
          拖节点标题栏移动 · 点源节点右侧圆点再点目标左侧圆点连线 ·
          选中节点按 Delete 删除 · 画布自动保存在本浏览器，刷新不丢失
        </p>
        {pendingFrom && <p className="text-indigo-300">连线中：再点目标节点左侧的圆点完成连线。</p>}
        {notice && <p className="text-neutral-300">{notice}</p>}
        {saveWarn && (
          <p className="text-amber-300">
            提醒：画布保存失败，可能是图片太多超出了浏览器存储上限，刷新后可能丢失。
            建议删掉一些图片节点，或把重要视频先下载保存。
          </p>
        )}
      </footer>
    </main>
  );
}

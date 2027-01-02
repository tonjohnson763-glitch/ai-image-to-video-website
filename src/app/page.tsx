// 首页：免费版图生视频
// 功能：上传图片（点选 / 拖放）→ 写提示词 → 选时长（2.5 为 4–30 秒）、比例（2.5 七种）
//      → 生成 → 轮询进度 → 播放 + 下载 → 历史记录（localStorage）。
// 免费额度：每个浏览器每天 3 次（localStorage 计数，免费版没有账号，
//      换浏览器/清缓存会重置；正式版要等账号系统 + 服务端按用户限流）。
// 演示模式：没配 Kling 密钥时，后端只模拟进度，返回的“视频”是 MDN 的
//      CC0 公开示例视频（公开地址），页面上会明确标注，不是 AI 生成的。

"use client";
import { usePanelFocus } from "@/lib/use-panel-focus";
import { secureUUID, withDeadline, upgradeMessage, requirePaymentCrypto, videoBatch } from "@/lib/generation-client";
import { prepareImage, uploadError } from "@/lib/image-upload";
import { formatLocalTime, IMAGE_ACCEPT, copyText, safeStorage } from "@/lib/browser-compat";

import { VideoFrameGate } from "@/lib/video-frame-gate";
import { ReferenceImages } from "./ReferenceImages";
import { trimExtras } from "@/lib/reference-draft";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  CAMERA_MOTIONS,
  DEFAULT_NEGATIVE_PROMPT,
  PROMPT_TIPS,
} from "@/lib/presets";
import { useVideoMode } from "@/lib/use-video-mode";
import { canvasModelName, ASPECT_LABELS, DURATION_PRESETS, videoCredits, batchPrice, videoStartingPrice, resolutionOptions, defaultResolution, billingModeOf, modelsForBilling, limitText, type BillingMode, type VideoModel } from "@/lib/public-models";
import AuthBar, { openAuth, type AuthUserInfo } from "@/components/AuthBar";
import Lightbox, { type LightboxMedia } from "@/components/Lightbox";
import { CLOSED_NOTICE, CREDIT_SHOP_URL } from "@/lib/shop";
import {
  clearVideoPromptDraft,
  readVideoPromptDraft,
  writeVideoPromptDraft,
} from "@/lib/prompt-draft";
import {
  HOT_PROMPTS_FALLBACK,
  HOT_PROMPTS_SOURCE,
  type HotPrompt,
} from "@/lib/hot-prompts";

const DAILY_LIMIT = 3;
const QUOTA_KEY = "i2v-quota";
const HISTORY_KEY = "i2v-history";

// VIDEO03 即梦风格：问候区模板卡 / 参考模式 / 效果预设（配色·风格）。
// 均为本站原创文案；选择后拼进提示词末尾，不改变后端接口与扣费。
const TEMPLATE_CARDS = [
  { title: "日系青春短片", desc: "清新柔光与胶片质感串联日常片段，呈现温柔、朦胧的青春故事。", prompt: "清新柔光与胶片质感，少女在日常场景中自然走动回眸，微风吹动发梢，画面温柔朦胧，青春短片氛围", aspect: "16:9", duration: 10 },
  { title: "高燃汉堡宣传视频", desc: "食材悬浮解构、烈焰炙烤与高速卡点，打造冲击力十足的美食大片。", prompt: "汉堡食材悬浮解构，芝士拉丝，烈焰炙烤牛肉饼，高速卡点剪辑，冲击力十足的美食广告大片", aspect: "16:9", duration: 10 },
  { title: "时尚换装快切短片", desc: "人物行走中无缝切换多套造型，搭配潮流 UI 与社交贴纸动效。", prompt: "人物自信向前行走，行走中无缝快切切换多套时尚造型，潮流 UI 与贴纸动效点缀，节奏明快", aspect: "9:16", duration: 10 },
];
const REFERENCE_MODES = [
  { name: "全能参考", beta: false, suffix: "", desc: "以参考图主体为准自由生成" },
  { name: "智能编辑", desc: "保持主体构图，只调动作氛围", beta: true, suffix: "，保持主体与构图不变，只按描述调整动作与氛围" },
  { name: "超长视频", desc: "长镜头连贯叙事", beta: true, suffix: "，长镜头连贯叙事，节奏舒缓，画面持续推进" },
  { name: "视频复刻", desc: "复刻动作节奏与运镜", beta: true, suffix: "，复刻参考的动作节奏与运镜方式，主体保持一致" },
];
const COLOR_PRESETS = [
  { name: "日系清新色调", suffix: "，日系清新色调，柔光低对比，空气感通透", dots: ["#e8f1f2", "#bcd6de", "#8fb4c4", "#5f8aa3", "#d9c8b8", "#f2e3d5"] },
  { name: "雾蓝米白色调", suffix: "，雾蓝与米白色调，画面干净克制，高级灰氛围", dots: ["#dfe7ea", "#b9c9d4", "#7e97a8", "#4d687c", "#e6ddcb", "#f4efe2"] },
  { name: "复古糖果色调", suffix: "，复古糖果色调，粉彩配色，怀旧胶片颗粒感", dots: ["#f3c6d3", "#f6dfae", "#cfc4e8", "#a8c8d8", "#7fa6b8", "#5b7d94"] },
  { name: "暖黄灰褐色调", suffix: "，暖黄灰褐色调，夕阳暖光，复古电影质感", dots: ["#f2c14e", "#e0a458", "#b98a5e", "#7d5a3c", "#4a3826", "#2e2118"] },
  { name: "冷青琥珀色调", suffix: "，冷青与琥珀撞色，青橙电影调色，对比鲜明", dots: ["#1f6f8b", "#123a4d", "#f2b33d", "#e07b39", "#c44b32", "#7a2e22"] },
  { name: "南法假日色调", suffix: "，南法假日色调，阳光明媚，橄榄绿与奶油黄，度假氛围", dots: ["#e9e4b8", "#cfd8a4", "#9db380", "#6b7f52", "#f4ead2", "#d9b98a"] },
];
const STYLE_PRESETS = [
  { name: "电影感", suffix: "，电影级光影与色彩，浅景深，质感细腻" },
  { name: "实拍感", suffix: "，手机后置摄像头实拍感，真实自然光，轻微手持感" },
  { name: "广告大片", suffix: "，商业广告大片质感，布光精致，画面干净高级" },
  { name: "动漫风", suffix: "，精致动漫风格，线条干净，色彩明快" },
  { name: "纪录片", suffix: "，纪录片式真实记录，自然光，观察式镜头" },
  { name: "MV 氛围", suffix: "，音乐 MV 氛围，节奏感剪辑，氛围光影" },
];

type TaskStatus = "queued" | "processing" | "completed" | "failed" | "unknown";

interface HistoryItem {
  id: string;
  prompt: string;
  duration: number;
  aspect: string;
  videoUrl: string | null;
  mode: string;
  status?: string; expiresAt?:number|null;
  createdAt: string;
}

function todayStr(): string {
  return new Date().toISOString().slice(0, 10);
}

function readQuotaUsed(): number {
  try {
    const raw = safeStorage.getItem(QUOTA_KEY);
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as { date?: string; used?: number };
    return parsed.date === todayStr() ? (parsed.used ?? 0) : 0;
  } catch {
    return 0;
  }
}

function readHistory(): HistoryItem[] {
  try {
    const raw = safeStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as HistoryItem[]) : [];
  } catch {
    return [];
  }
}

function Cover({ src, title, aspect }: { src?: string; title: string; aspect: string }) {
  const [state, setState] = useState(src ? "loading" : "missing");
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    if (state !== "loading") return;
    if (image.current?.complete) {
      setState(image.current.naturalWidth ? "ready" : "missing");
      return;
    }
    const timer = setTimeout(() => setState("missing"), 8000);
    return () => clearTimeout(timer);
  }, [state]);
  return (
    <div className={`relative flex ${aspect} w-full items-center justify-center bg-gradient-to-br from-[#1C4036] to-[#0E2A24] text-sm text-[#BFD4CB]`}>
      {state === "loading" ? "封面加载中" : state === "missing" ? "暂无封面" : null}
      {src && state !== "missing" && (
        // eslint-disable-next-line @next/next/no-img-element
        <img ref={image} src={src} alt={title} decoding="async"
          onLoad={() => setState("ready")} onError={() => setState("missing")}
          className={`absolute inset-0 h-full w-full object-cover ${state === "ready" ? "" : "opacity-0"}`} />
      )}
    </div>
  );
}

export default function Home() {
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [extras, setExtras] = useState<File[]>([]);
  const [referenceNotice, setReferenceNotice] = useState("");
  const [lastImageFile, setLastImageFile] = useState<File | null>(null);
  const [lastPreview, setLastPreview] = useState<string | null>(null);
  const lastInputRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [prompt, setPrompt] = useState(() =>
    typeof window === "undefined" ? "" : (new URLSearchParams(window.location.search).get("prompt") ?? ""));
  const [negativePrompt, setNegativePrompt] = useState(DEFAULT_NEGATIVE_PROMPT);
  // 默认不指定运镜：不自动往提示词拼运镜词，用户主动选择才加。
  const [camera, setCamera] = useState("不指定运镜");
  const [imageDims, setImageDims] = useState<{ w: number; h: number } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<LightboxMedia | null>(null);
  const [duration, setDuration] = useState(5);
  const [aspect, setAspect] = useState("9:16");
  const [modelId, setModelId] = useState("v-muse-video-2");
  const [salesOpen, setSalesOpen] = useState(false);
  const [user, setUser] = useState<AuthUserInfo | null>(null);
  const [authResolved, setAuthResolved] = useState(false);
  const videoMode = useVideoMode(user, authResolved);
  const catalog = videoMode.catalog;
  const secondModels = videoMode.secondModels;
  const requestModels = videoMode.requestModels;
  const [secondFamily, setSecondFamily] = useState("全部");
  const [requestFamily, setRequestFamily] = useState("全部");
  // VIDEO04: 底部常驻并排分段按钮，默认按秒 + Muse2 已验证规格；
  // 切换只换模型列表不扣费，两类各自记住上次模型。
  const [billingMode, setBillingMode] = useState<BillingMode>("second");
  const lastModelByBilling = useRef<Partial<Record<BillingMode, string>>>({});
  const [restored, setRestored] = useState(false);
  const preferenceKey = "video-model-v1";
  function available(m: VideoModel) {
    const row = videoMode.row(m.id);
    return !m.unavailable && !!videoMode.snapshot && !!row;
  }
  function preferred(mode: BillingMode) {
    const options = modelsForBilling(catalog, mode).filter(available);
    const saved = options.find(m => m.id === lastModelByBilling.current[mode]);
    if (saved && (saved.billing || videoMode.canSubmit(saved))) return saved;
    return options.find(videoMode.canSubmit) ?? options.find(m => m.billing) ?? options[0];
  }
  function pickModel(m: VideoModel) {
    const kept = trimExtras(extras, m.referenceLimit ?? 1);
    if (kept.length < extras.length) {
      setReferenceNotice("切换模型后已按新上限移除最后 " + (extras.length - kept.length) + " 张参考图");
      setExtras(kept);
    }
    setModelId(m.id);
    setResolution(defaultResolution(catalog, m.id));
    setDuration((d) => Math.min(m.maxDurationSec, Math.max(m.minDuration, d)));
    if (!m.aspects.includes(aspect)) setAspect(m.aspects[0] ?? "9:16");
  }
  function switchBilling(mode: BillingMode) {
    if (mode === billingMode) return;
    setModelQuery("");
    if (mode === "second") setSecondFamily("全部");
    else setRequestFamily("全部");
    lastModelByBilling.current[billingMode] = modelId;
    const target = preferred(mode);
    if (target) {
      setBillingMode(mode);
      pickModel(target);
    }
  }
  const [resolution, setResolution] = useState("720P");
  const [stats, setStats] = useState<{ modelId: string; label: string }[] | null>(null);
  const statsLabel = stats
    ? (stats.find(item => item.modelId === modelId)?.label ?? "近24小时 · 暂无样本（0单）")
    : "";
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/models/stats?scope=video", { signal: controller.signal })
      .then(r => r.ok ? r.json() : null)
      .then(d => { if (Array.isArray(d?.items)) setStats(d.items); })
      .catch(() => {});
    return () => controller.abort();
  }, []);
  const selectedModel = catalog.find((m) => m.id === modelId);
  useEffect(() => {
    try {
      const saved = JSON.parse(safeStorage.getItem(preferenceKey) ?? "{}");
      const mode = saved.mode === "request" ? "request" : "second";
      lastModelByBilling.current = { second: saved.second, request: saved.request };
      const model = preferred(mode);
      if (model && saved[mode]) {
        // Browser storage is unavailable during server rendering.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setBillingMode(mode);
        pickModel(model);
      }
    } catch { /* Ignore malformed preferences. */ }
    setRestored(true);
    // Read browser preferences once, before persisting any selection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!restored || !selectedModel) return;
    if (!available(selectedModel)) {
      const fallback = preferred(billingMode) ?? preferred(billingMode === "second" ? "request" : "second");
      if (fallback) {
        // Reconcile a removed model with the newly received server catalog.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setBillingMode(billingModeOf(catalog, fallback.id));
        pickModel(fallback);
      }
      return;
    }
    lastModelByBilling.current[billingMode] = modelId;
    safeStorage.setItem(preferenceKey, JSON.stringify({ mode: billingMode, ...lastModelByBilling.current }));
    // Only catalog changes or a new selection require validation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restored, modelId, billingMode, selectedModel, videoMode.snapshot]);

  const ready = restored && authResolved && videoMode.snapshot !== undefined;
  const priced = extras.length === 0 && ready && !!selectedModel && available(selectedModel) && !!videoMode.row(modelId);
  const unavailableLabel = ready ? videoMode.status(selectedModel) : "配置加载中";
  const selectedEnabled = videoMode.canSubmit(selectedModel);
  const flSupported = Boolean(selectedModel?.supportsFirstLastFrame);

  function quote(id:string, seconds:number, res?:string) {
    const m = catalog.find((x) => x.id === id);
    if (m?.billing) return videoCredits(catalog, id, seconds, res ?? resolution);
    return videoMode.row(id)?.credits5s ?? videoCredits(catalog, id, seconds, res);
  }
  const pendingVideo = useRef<{ key: string; index: number; count: number; owner?: string } | null>(null);
  const batch = useRef<ReturnType<typeof videoBatch> | null>(null);
  const [batchLabel, setBatchLabel] = useState("");
  useEffect(() => () => { batch.current?.stop(); }, []);

  const [generating, renderGenerating] = useState(false);
  const submitting = useRef(false);
  const setGenerating = useCallback((busy: boolean) => {
    submitting.current = busy;
    renderGenerating(busy);
  }, []);
  const frames = useRef(new VideoFrameGate());
  const [preparing, setPreparing] = useState(false);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  useEffect(() => () => { if (lastPreview) URL.revokeObjectURL(lastPreview); }, [lastPreview]);
  useEffect(() => {
    const gate = frames.current;
    return () => { gate.cancel("first"); gate.cancel("last"); };
  }, []);
  function clearTail() {
    frames.current.cancel("last");
    setPreparing(frames.current.busy);
    setLastImageFile(null);
    setLastPreview(null);
    if (lastInputRef.current) lastInputRef.current.value = "";
  }
  const [taskId, setTaskId] = useState<string | null>(null);
  const [status, setStatus] = useState<TaskStatus | null>(null);
  const [progress, setProgress] = useState(0);
  const [stageText, setStageText] = useState("");
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // 额度与历史直接在 state 初始化时读 localStorage（惰性初始化），
  // 不要在 useEffect 里同步 setState（eslint react-hooks/set-state-in-effect 会报错）。
  const [quotaUsed, setQuotaUsed] = useState<number>(() =>
    typeof window === "undefined" ? 0 : readQuotaUsed(),
  );
  const [history, setHistory] = useState<HistoryItem[]>(() =>
    typeof window === "undefined" ? [] : readHistory(),
  );
  const [dragOver, setDragOver] = useState(false);
  const [uploadNote, setUploadNote] = useState("");
  const [hotPrompts, setHotPrompts] = useState<HotPrompt[]>(HOT_PROMPTS_FALLBACK);
  const userRef = useRef<AuthUserInfo | null>(null);


  const [toast, setToast] = useState<{msg:string;kind:"info"|"error"}|null>(null);
  // VIDEO03 即梦式创作坞：底部控件行各弹窗（同一时间只开一个）
  const [openPanel, setOpenPanel] = useState<null | "model" | "reference" | "frame" | "count" | "duration" | "effect" | "at">(null);
  const [modelQuery, setModelQuery] = useState("");
  const [referenceMode, setReferenceMode] = useState("全能参考");
  const [effectTab, setEffectTab] = useState<"配色" | "风格" | "运镜">("配色");
  const [colorPreset, setColorPreset] = useState("");
  const [stylePreset, setStylePreset] = useState("");
  const [count, setCount] = useState(1);
  const [fromMobileBar, setFromMobileBar] = useState(false);
  const togglePanel = (p: NonNullable<typeof openPanel>, mobile = false) => {
    setFromMobileBar(mobile);
    setOpenPanel(cur => cur === p ? null : p);
  };
  useEffect(()=>{ const onKey=(e:KeyboardEvent)=>{ if(e.key==="Escape") setOpenPanel(null); }; window.addEventListener("keydown",onKey); return ()=>window.removeEventListener("keydown",onKey); },[]);
  usePanelFocus(openPanel, "[data-video-panel]", fromMobileBar
    ? '.video-actions [aria-controls="video-picker"]'
    : 'main button[aria-expanded="true"]');
  useEffect(()=>{ if(!toast) return; const t=setTimeout(()=>setToast(null), toast.kind==="error"?6000:3200); return ()=>clearTimeout(t); },[toast]);

  // 登录后历史从云端加载（跨设备）；退出恢复本浏览器 localStorage 记录。
  // 本地旧记录不强制迁移到账号。
  const historyRead = useRef(0);
  const loadCloudHistory = useCallback(async () => {
    const owner = userRef.current?.id;
    const read = ++historyRead.current;
    try {
      const res = await fetch("/api/history");
      if (!res.ok) return;
      const data = (await res.json()) as { items?: HistoryItem[] };
      if (owner && owner === userRef.current?.id && historyRead.current === read && Array.isArray(data.items)) setHistory(data.items);
    } catch { /* 网络抖动保留现有列表 */ }
  }, [setHistory]);

  const accountEpoch = useRef(0);
  const handleAuthChange = useCallback((next: AuthUserInfo | null) => {
    if (userRef.current?.id !== next?.id) {
      ++historyRead.current;
      ++accountEpoch.current;
      batch.current?.stop();
      setGenerating(false);
      setTaskId(null);
      setVideoUrl(null);
      setStatus(null);
      setBatchLabel("");
      if (userRef.current) {
        frames.current.cancel("first"); frames.current.cancel("last");
        setExtras([]); setReferenceNotice(""); setImageFile(null); setLastImageFile(null);
        setPreview(null); setLastPreview(null); setPreparing(false);
      }
      setHistory([]);
      setLightbox(null);
    }
    setAuthResolved(true);
    setUser(next);
    userRef.current = next;
    if (next) {
      loadCloudHistory();
    } else {
      setHistory(readHistory());
    }
  }, [loadCloudHistory, setHistory, setUser, setGenerating]);
  const inputRef = useRef<HTMLInputElement>(null);

  // 提示词草稿保护：按账号存 localStorage，刷新/切页/切账号后恢复
  // 各自草稿；生成成功不清草稿，只有用户点「清空提示词」才清。
  // 带 ?prompt= 打开时以链接提示词为准，并存为当前账号草稿。
  const draftUserId = user?.id ?? null;
  const [loadedOwner, setLoadedOwner] = useState<string | null | undefined>();
  const urlPrompt = useRef(prompt);
  useEffect(() => {
    if (loadedOwner === draftUserId || (!authResolved && urlPrompt.current)) return;
    let live = true;
    queueMicrotask(() => {
    if (!live) return;
    const initial = urlPrompt.current || readVideoPromptDraft(safeStorage, draftUserId);
    // 语言页预设带参导入：只建草稿不自动生成，规格回显待用户选对应模型/补图
    try { const q = new URLSearchParams(window.location.search);
      const d = Number(q.get("duration")); if (d >= 4 && d <= 45) setDuration(d);
      const a = q.get("aspect"); if (a) setAspect(a);
      const r = q.get("resolution"); if (r) setResolution(r);
      const pm = q.get("presetModel"); if (pm) setError(`已导入 ${pm} 提示词草稿（${d || ""}秒 ${a ?? ""} ${r ?? ""}），请选择对应视频模型并补参考图后生成，不会自动扣费`);
    } catch {}
    urlPrompt.current = "";
    setPrompt(initial);
    setLoadedOwner(draftUserId);
    });
    return () => { live = false; };
  }, [loadedOwner, draftUserId, authResolved]);

  const pendingDraft = useRef<(() => void) | null>(null);
  useEffect(() => () => { pendingDraft.current?.(); }, [draftUserId]);
  useEffect(() => {
    if (loadedOwner !== draftUserId) return;
    const flush = () => {
      if (pendingDraft.current !== flush) return;
      pendingDraft.current = null;
      writeVideoPromptDraft(safeStorage, draftUserId, prompt);
    };
    pendingDraft.current = flush;
    const timer = setTimeout(flush, 300);
    window.addEventListener("pagehide", flush);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pagehide", flush);
    };
  }, [loadedOwner, draftUserId, prompt]);

  function clearPromptDraft() {
    pendingDraft.current = null;
    setPrompt("");
    clearVideoPromptDraft(safeStorage, draftUserId);
    document.getElementById("prompt-input")?.focus();
  }

  // 热门提示词栏：优先读 /api/hot-prompts（D1），失败/为空保留静态兜底
  useEffect(() => {
    fetch("/api/hot-prompts", { signal: AbortSignal.timeout(8000) })
      .then((r) => r.json())
      .then((d: { items?: HotPrompt[] }) => {
        if (Array.isArray(d.items) && d.items.length > 0) setHotPrompts(d.items.map(item => ({
          ...item,
          posterUrl: item.posterUrl || HOT_PROMPTS_FALLBACK.find(p => p.code === item.code)?.posterUrl || "",
        })));
      })
      .catch(() => {});
  }, []);

  function applyHotPrompt(item: HotPrompt) {
    setPrompt(item.prompt.slice(0, 5000));
    setDuration(Math.min(30, Math.max(4, item.duration || 10)));
    setAspect(item.aspect || "9:16");
    const hotModel = item.modelId && catalog.some((m) => m.id === item.modelId) ? catalog.find((m) => m.id === item.modelId) : undefined;
    if (hotModel && available(hotModel)) { pickModel(hotModel); setBillingMode(billingModeOf(catalog, hotModel.id)); setError(null); }
    else if (item.modelId) setError("该热门提示词的原模型暂不可用，请重新选择模型（不会自动换模型）");
    else setError(null);
    document
      .getElementById("prompt-input")
      ?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  const pickFile = useCallback(async (raw: File | undefined | null) => {
    if (!raw) return;
    const ticket = frames.current.begin("first");
    setPreparing(true);
    try {
      setError(null);
      setUploadNote("正在本地压缩图片…");
      const { file, note } = await prepareImage(raw, "video");
      if (!ticket.current()) return;
      if (file.size > 10 * 1024 * 1024) {
        setUploadNote("");
        setError("图片压缩后仍超过 10MB，请换一张更小的图片");
        return;
      }
      setUploadNote(note);
      setImageFile(file);
      // 读图片尺寸，给竖图/横图与所选比例是否匹配一个提示（不拦截生成）
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        if (ticket.current()) setImageDims({ w: img.naturalWidth, h: img.naturalHeight });
        URL.revokeObjectURL(url);
      };
      img.onerror = () => { if (ticket.current()) setImageDims(null); URL.revokeObjectURL(url); };
      img.src = url;
      setPreview(URL.createObjectURL(file));
    } catch (error) {
      if (ticket.current()) {
        setUploadNote("");
        setError(uploadError(error));
      }
    } finally {
      if (ticket.current()) {
        ticket.finish();
        setPreparing(frames.current.busy);
      }
    }
  }, [setError]);

  // SPEED-A: adaptive status polling — 8s foreground, 30s hidden,
  // immediate check when the tab becomes visible again.
  useEffect(() => {
    if (!taskId || !generating) return;
    const epoch = accountEpoch.current;
    let stopped = false;
    let checking = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      if (stopped || checking) return;
      checking = true;
      try {
        const res = await fetch(`/api/status/${taskId}`);
        const data = (await res.json()) as {
          status?: TaskStatus | "unknown";
          progress?: number;
          videoUrl?: string | null;
          error?: string | null;
          prompt?: string;
          duration?: number;
          aspect?: string;
          mode?: string;
          createdAt?: string;
          stageText?: string;
        };
        if (stopped || epoch !== accountEpoch.current) return;
        if(data.status==="completed" || data.status==="failed")
          void fetch("/api/auth/me").then(r=>r.json()).then(d=>{ if (epoch === accountEpoch.current && d.user?.id === userRef.current?.id) handleAuthChange(d.user); }).catch(()=>{});
        if(data.status==="unknown"){
          batch.current?.stop();
          setStatus("unknown");setGenerating(false);setError("提交异常待核账，积分仍冻结，请勿重复提交");return;
        }
        if (data.status) setStatus(data.status);
        if (typeof data.progress === "number") setProgress(data.progress);
        if (data.stageText) setStageText(data.stageText);
        if (data.status === "completed") {
          stopped = true;
          if (data.videoUrl) {
            setVideoUrl(data.videoUrl);
            const item: HistoryItem = {
              id: taskId,
              prompt: data.prompt ?? prompt,
              duration: data.duration ?? duration,
              aspect: data.aspect ?? aspect,
              videoUrl: data.videoUrl,
              mode: data.mode ?? (selectedEnabled ? "real" : "mock"),
              createdAt: data.createdAt ?? new Date().toISOString(),
            };
            if (userRef.current) {
              loadCloudHistory();
            } else {
              setHistory((old) => {
                const next = [item, ...old].slice(0, 10);
                safeStorage.setItem(HISTORY_KEY, JSON.stringify(next));
                return next;
              });
            }
          }
          if (batch.current?.complete(taskId)) return;
          setGenerating(false); setToast({msg:"生成完成，可下载",kind:"info"});
        } else if (data.status === "failed") {
          batch.current?.stop();
          setGenerating(false); setToast({msg:data.error ?? "生成失败，请重试",kind:"error"});
          setError(data.error ?? "生成失败，请重试");
        }
      } catch {
        // 网络抖动就等下一次轮询，不直接报错
      }
      checking = false;
      if (!stopped) timer = setTimeout(tick, document.hidden ? 30000 : 8000);
    };
    timer = setTimeout(tick, 8000);
    const onVisible = () => {
      if (!document.hidden && !stopped) { clearTimeout(timer); void tick(); }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => { stopped = true; clearTimeout(timer); document.removeEventListener("visibilitychange", onVisible); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId, generating]);

  const pickLastFile = useCallback(async (raw: File | undefined | null) => {
    if (!raw) return;
    const ticket = frames.current.begin("last");
    setPreparing(true);
    try {
      const { file } = await prepareImage(raw, "video");
      if (!ticket.current()) return;
      if (file.size > 10 * 1024 * 1024) { setError("尾帧图片压缩后仍超过 10MB，请换一张更小的图片"); return; }
      setError(null);
      setLastImageFile(file);
      setLastPreview(URL.createObjectURL(file));
    } catch (error) {
      if (ticket.current()) {
        setError(uploadError(error));
      }
    } finally {
      if (ticket.current()) {
        ticket.finish();
        setPreparing(frames.current.busy);
      }
    }
  }, [setError]);

  const remaining = Math.max(0, DAILY_LIMIT - quotaUsed);

  async function handleGenerate() {
    if (generating || submitting.current || frames.current.busy) return;
    if (extras.length) {
      setError("多图收费待确认，请删除额外参考图后提交，未扣积分");
      return;
    }
    const paidMode = Boolean(selectedModel) && selectedEnabled;
    if (!paidMode) {
      if (!user) { openAuth("login"); return; }
      setToast({ msg: unavailableLabel, kind: "error" });
      return;
    }
    if (!imageFile) {
      setError("请先上传一张参考图片");
      inputRef.current?.click();
      return;
    }
    if (!prompt.trim()) {
      setError("请填写画面描述（提示词）");
      document.getElementById("prompt-input")?.focus();
      return;
    }
    if (!paidMode && remaining < count) {
      setError(`今日演示次数不足（每天 ${DAILY_LIMIT} 次，剩 ${remaining} 次），明天再来`);
      return;
    }
    setError(null);
    setVideoUrl(null);
    setProgress(0);
    setTaskId(null);
    setStatus("queued");
    try { requirePaymentCrypto(); } catch { setStatus(null); setError(upgradeMessage); return; }
    const epoch = accountEpoch.current;
    setGenerating(true);

    const cameraSuffix =
      CAMERA_MOTIONS.find((c) => c.name === camera)?.suffix ?? "";
    const referenceSuffix = (flSupported && lastImageFile) ? "" : (REFERENCE_MODES.find((m) => m.name === referenceMode)?.suffix ?? "");
    const colorSuffix = COLOR_PRESETS.find((c) => c.name === colorPreset)?.suffix ?? "";
    const styleSuffix = STYLE_PRESETS.find((s) => s.name === stylePreset)?.suffix ?? "";
    const finalPrompt = (prompt.trim() + referenceSuffix + colorSuffix + styleSuffix + cameraSuffix).slice(0, 5000);
    const buildForm = () => {
      const form = new FormData();
      form.append("image", imageFile);
      if (flSupported && lastImageFile) form.append("lastImage", lastImageFile);
      form.append("prompt", finalPrompt);
      form.append("negativePrompt", negativePrompt.trim());
      form.append("duration", String(duration));
      form.append("aspect", aspect);
      form.append("model", modelId);
      form.append("resolution", resolution);
      form.append("mode", selectedEnabled ? "real" : "demo");
      form.append("expectedCredits", String(paidMode?quote(modelId,duration,resolution):0));
      return form;
    };

    // Capture the quoted inputs for the entire batch. Never submit a later
    // item while the previous order is pending, failed or under review.
    const owner = userRef.current?.id;
    // An acknowledgement lost on item 3 must resume at 3, never order
    // another full batch. If quantity changed, only resolve the lost item.
    const retry = pendingVideo.current?.owner === owner ? pendingVideo.current : null;
    const first = retry ? (retry.count === count ? retry.index : count) : 1;
    batch.current = videoBatch(count, async (index) => {
      setBatchLabel(count > 1 ? `第 ${index}/${count} 条` : "");
      setTaskId(null); setVideoUrl(null); setProgress(0); setStatus("queued");
      try {
        if (owner !== userRef.current?.id) throw Error("account changed");
        const key = (index === first && retry) ? retry.key : secureUUID();
        pendingVideo.current = { key, index, count, owner };
        const form = buildForm();
        if (owner) form.set("expectedUserId", owner);
        const { res, data } = await withDeadline(60000, undefined, async signal => {
          const res = await fetch("/api/generate", { method: "POST", body: form,
            headers:{"Idempotency-Key":key}, signal });
          const data = (await res.json()) as { id?: string; error?: string; mode?: string };
          return { res, data };
        });
        if (epoch !== accountEpoch.current) return null;
        if (data.id || (!res.ok && res.status < 500 && res.status !== 409)) pendingVideo.current = null;
        if (!res.ok || !data.id) {
          setGenerating(false); setStatus(null);
          setError(`第 ${index} 条提交失败，后续已停止：${data.error ?? "请检查历史记录"}`);
          return null;
        }
        if (data.mode === "mock") {
          const used = readQuotaUsed() + 1;
          safeStorage.setItem(QUOTA_KEY, JSON.stringify({ date: todayStr(), used }));
          setQuotaUsed(used);
        }
        setTaskId(data.id);
        return data.id;
      } catch {
        if (epoch !== accountEpoch.current) return null;
        setGenerating(false); setStatus(null);
        setError(`第 ${index} 条提交结果待确认，后续已停止，请先查看历史记录`);
        return null;
      }
    }, first);
    await batch.current.start();
  }

  const statusText = generating && !taskId ? "正在提交任务…"
    : status === "queued" && taskId ? "已排队，等待生成…"
    : status === "processing" ? (stageText || `生成中… ${progress}%`)
    : status === "completed" ? "生成完成"
    : status === "unknown" ? "提交异常待核账，积分仍冻结，请勿重复提交"
    : status === "failed" ? "生成失败，确认后积分自动退回；参数已保留，可换模型重试，仍失败请到客服页申诉"
    : extras.length ? "多图仅预览，收费待确认" : !imageFile ? "请先上传图片" : "已就绪，点生成开始";

  const batchCost = batchPrice(quote(modelId, duration, resolution), count);
  const totalQuote = priced ? batchCost.total : "—";
  const priceLabel = priced ? batchCost.label : "—";
  const displayName = selectedModel ? canvasModelName(selectedModel) : modelId;
  const pickerLabel = priced && selectedModel?.name.startsWith("HappyWan") && selectedModel.resolutions?.length === 1
    ? displayName + " · " + quote(modelId, duration, resolution) + "积分"
    : displayName;
  const familyFilter = billingMode === "second" ? secondFamily : requestFamily;
  const setFamilyFilter = billingMode === "second" ? setSecondFamily : setRequestFamily;
  const familyOptions = billingMode === "second"
    ? ["全部", "Seedance", "Muse", "海螺H3", "HappyWan/Wan", "其他"]
    : ["全部", "Seedance", "Muse", "MiniMax", "HappyWan", "其他"];
  const visibleModels = modelsForBilling(catalog, billingMode).filter((m) =>
    (familyFilter === "全部" || m.family === familyFilter ||
      (!m.family && m.name.toLowerCase().includes(familyFilter.toLowerCase())) ||
      (familyFilter === "其他" && !["Seedance", "Muse", "MiniMax", "HappyWan", "海螺H3", "HappyWan/Wan"].includes(m.family ?? "") && !m.name.includes("Seedance") && !m.name.includes("HappyWan"))) &&
    (!modelQuery.trim() || m.name.toLowerCase().includes(modelQuery.trim().toLowerCase())));

  return (
    <main className="min-h-screen bg-[#F3F9F6] text-[#132F2B]">
      {/* 顶栏：项目名 / 模式 / 额度 / 账号（LibTV 式：左项目、右积分与头像） */}
      <header className="relative z-40 flex flex-wrap min-h-14 items-center justify-between gap-2 border-b border-[#D5E1DE] bg-[#F3F9F6] px-3 py-2 md:min-h-16 md:px-6 lg:px-8">
        <div className="flex min-w-0 items-center gap-2.5">
          <span aria-label="Keylife" className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[#007F62] to-[#0B3D32] shadow-md shadow-[#007F62]/25 ring-1 ring-[#83E3BF]/50 text-lg font-black tracking-tight text-white"><span aria-hidden="true" className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-[#FFB348]" />K</span>
          <div>
            <h1 className="truncate text-[15px] font-bold leading-tight tracking-tight md:text-lg"><span className="text-[#007F62]">Keylife</span> 视频生成</h1>
            <p className="hidden text-xs text-[#7FA393] sm:block">多模型聚合创作台</p>
          </div>
        </div>
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-2 max-sm:w-full max-sm:justify-between">
          <span className={`hidden rounded-full px-3 py-1 text-xs font-medium xl:inline-flex ${!selectedEnabled ? "bg-[#FCE8E8] text-[#9B2226]" : "bg-[#D9F2E4] text-[#0B5C46]"}`}>
            {selectedEnabled
              ? `真实模式 · ${displayName} · ${resolution} · ${priceLabel}`
              : <>{displayName} · {resolution} · {unavailableLabel} · {priceLabel}</>}
          </span>
          <a href={CREDIT_SHOP_URL}
            className="inline-flex min-h-11 shrink-0 items-center rounded-full bg-emerald-400 px-3 py-2 text-sm font-semibold text-[#132F2B] hover:bg-emerald-300 sm:px-4">
            {salesOpen ? "购买积分" : "积分与兑换"}
          </a>
          {user && <button type="button" className="min-h-11 min-w-11 text-sm" onClick={async()=>{
            const code=window.prompt("输入一次性积分兑换码（1 元 = 10 积分）");
            if(!code) return;
            try {
              const res=await fetch("/api/credits",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({code})});
              const data=await res.json();
              if(!res.ok) return setToast({msg:data.error,kind:"error"});
              const refreshed = (await (await fetch("/api/auth/me")).json()).user;
              if (refreshed?.id === user.id && userRef.current?.id === user.id) handleAuthChange(refreshed);
              setToast({msg:"兑换已确认",kind:"info"});
            } catch {setToast({msg:"请用相同兑换码重试",kind:"error"});}
          }}>兑换</button>}
          <AuthBar compact onSalesChange={setSalesOpen} user={user} onAuthChange={handleAuthChange} />
        </div>
      </header>

      {toast && <div role={toast.kind==="error"?"alert":"status"} aria-live="polite" className={`kl-toast fixed bottom-24 left-1/2 z-50 -translate-x-1/2 rounded-full px-5 py-3 text-sm font-medium shadow-2xl ${toast.kind==="error"?"bg-[#EF4444] text-white":"bg-[#22C55E] text-white"}`}>{toast.msg}</div>}

      {/* VIDEO03 即梦式创作坞：上传 + 提示词 + 底部控件行 + 弹窗 */}
      <section className="mx-auto w-full max-w-[1280px] px-3 pb-4 pt-3 sm:px-4 md:px-6 lg:px-8">
        <div className="mb-2 flex items-center justify-between gap-2 px-1">
          <h2 className="text-base font-semibold md:text-lg">图生视频创作</h2>
          <p className="truncate text-xs text-[#7FA393]" role="status" aria-live="polite">{statusText}</p>
        </div>
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_400px]">
        <div
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => { e.preventDefault(); setDragOver(false); void pickFile(e.dataTransfer.files?.[0]); }}
          className={`relative rounded-3xl border bg-[#122E27] p-3 shadow-2xl transition sm:p-4 ${dragOver ? "border-[#007F62]" : "border-[#23473D]"}`}
        >
          <div className="flex gap-3">
            <button type="button" onClick={() => inputRef.current?.click()} aria-label="上传参考图片"
              className="flex h-24 w-16 shrink-0 flex-col items-center justify-center gap-1 overflow-hidden rounded-2xl border border-dashed border-[#2A5246] bg-white/5 text-2xl text-[#C4DCD2] transition hover:bg-white/10 active:scale-[0.98]">
              {preview ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={preview} alt="参考图预览" className="h-full w-full object-cover" />
              ) : (<><span aria-hidden="true">＋</span><span className="text-[11px] leading-none text-[#7FA393]">参考图</span></>)}
            </button>
            <input ref={inputRef} type="file" accept={IMAGE_ACCEPT} className="hidden" onChange={(e) => { void pickFile(e.target.files?.[0]); e.target.value = ""; }} />
            <textarea
              id="prompt-input" value={prompt} onChange={(e) => setPrompt(e.target.value)}
              maxLength={5000} rows={3}
              placeholder="上传一张参考图，输入画面描述；点 @ 可插入 @图片1 引用参考图。例如：@图片1 中的人物在雪地里旋转跳舞，裙摆展开。"
              className="min-h-[84px] w-full resize-none bg-transparent p-1 text-base leading-relaxed outline-none placeholder:text-[#7FA393] md:text-[15px]"
            />
          </div>
          {limitText(selectedModel) && <p className="mt-1 pl-[68px] text-xs leading-5 text-[#7FA393]">模型限制：{limitText(selectedModel, flSupported)}</p>}
          {selectedModel?.note && <p className="mt-1 text-xs text-[#83E3BF]">{selectedModel.note}</p>}
          {referenceNotice && <p role="status" className="text-xs text-[#83E3BF]">{referenceNotice}</p>}
          {imageFile && (selectedModel?.referenceLimit ?? 1) > 1 && (
            <ReferenceImages files={extras} limit={selectedModel!.referenceLimit!}
              blocked={Boolean(lastImageFile) || preparing} change={setExtras} notice={setReferenceNotice} />
          )}
          {!flSupported && <p className="text-xs text-[#B7D3C7]">当前线路不支持首尾帧。智能多帧暂不支持。</p>}
          {!flSupported && lastImageFile && (
            <div className="flex items-center gap-3 text-xs text-[#83E3BF]" role="status">
              当前不提交尾帧，切回支持的模型会恢复。
              <button type="button" onClick={clearTail} className="min-h-11 shrink-0 underline">删除尾帧</button>
            </div>
          )}
          {flSupported && (
            <div className="mt-2 flex flex-wrap items-center gap-2 sm:pl-[68px] text-xs text-[#B7D3C7]">
              <span className="rounded-full bg-emerald-500/15 px-2 py-1 text-emerald-300">支持首尾帧双图输入</span>
              <span>参考图为首帧，再上传尾帧图（与参考素材互斥）</span>
              <button type="button" disabled={extras.length > 0} onClick={() => lastInputRef.current?.click()} aria-label="上传尾帧图片"
                className="flex min-h-11 min-w-0 max-w-full items-center gap-2 rounded-xl border border-dashed border-[#2A5246] bg-white/5 px-3 py-1.5 text-[#DDEEE5] hover:bg-white/10">
                {lastPreview ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={lastPreview} alt="尾帧预览" className="h-9 w-7 rounded object-cover" />
                ) : <span aria-hidden="true">＋</span>}
                <span className="truncate">{lastImageFile ? `尾帧：${lastImageFile.name}` : "上传尾帧图"}</span>
              </button>
              {lastImageFile && (
                <button type="button" className="min-h-11 text-red-300 hover:underline"
                  onClick={clearTail}>
                  删除尾帧
                </button>
              )}
              <input ref={lastInputRef} type="file" accept={IMAGE_ACCEPT} className="hidden" onChange={(e) => { void pickLastFile(e.target.files?.[0]); e.target.value = ""; }} />
            </div>
          )}
          {imageFile && (
            <p className="mt-1 pl-[68px] text-xs text-[#B7D3C7]">
              已选参考图：{imageFile.name}{imageDims ? ` · ${imageDims.w}×${imageDims.h}` : ""}{uploadNote ? ` · ${uploadNote}` : ""}
              <button type="button" onClick={() => { frames.current.cancel("first"); clearTail(); setExtras([]); setReferenceNotice(""); setImageFile(null); setPreview(null); setImageDims(null); setUploadNote(""); if (inputRef.current) inputRef.current.value = ""; }} className="ml-2 min-h-11 text-red-300 hover:underline">{extras.length ? "删除全部参考图" : lastImageFile ? "删除参考图及尾帧" : "删除参考图"}</button>
              {imageDims && ((aspect === "9:16" && imageDims.w > imageDims.h) || (aspect === "16:9" && imageDims.h > imageDims.w)) ? (
                <span className="text-[#83E3BF]"> · 提醒：图片方向与所选比例不一致，可能裁切</span>
              ) : null}
            </p>
          )}
          {(colorPreset || stylePreset || camera !== "不指定运镜" || referenceMode !== "全能参考") && (
            <div className="mt-2 flex flex-wrap gap-2 pl-[68px] text-xs">
              {referenceMode !== "全能参考" && <button type="button" onClick={() => setReferenceMode("全能参考")} className="min-h-11 rounded-full bg-white/10 px-3 py-1.5 text-[#DDEEE5]">参考 · {referenceMode} ✕</button>}
              {colorPreset && <button type="button" onClick={() => setColorPreset("")} className="min-h-11 rounded-full bg-white/10 px-3 py-1.5 text-[#DDEEE5]">配色 · {colorPreset} ✕</button>}
              {stylePreset && <button type="button" onClick={() => setStylePreset("")} className="min-h-11 rounded-full bg-white/10 px-3 py-1.5 text-[#DDEEE5]">风格 · {stylePreset} ✕</button>}
              {camera !== "不指定运镜" && <button type="button" onClick={() => setCamera("不指定运镜")} className="min-h-11 rounded-full bg-white/10 px-3 py-1.5 text-[#DDEEE5]">运镜 · {camera} ✕</button>}
            </div>
          )}

          {openPanel && <button type="button" aria-label="关闭面板" onClick={() => setOpenPanel(null)} className="fixed inset-0 z-30 cursor-default bg-transparent" />}
          {/* 弹窗层 */}
          {openPanel === "model" && (
            <div id="video-picker" data-video-panel role="region" aria-label="选择视频模型"
              className="video-picker fixed inset-x-2 bottom-[calc(68px+env(safe-area-inset-bottom))] z-[46] mx-auto flex max-h-[min(75dvh,calc(100dvh-92px-env(safe-area-inset-bottom)))] max-w-[560px] flex-col overflow-y-auto overscroll-contain lg:bottom-auto lg:top-1/2 lg:max-h-[70dvh] lg:w-[min(560px,calc(100vw-32px))] rounded-2xl border border-[#2A5246] bg-[#122E27] p-3 shadow-2xl">
              <div className="flex shrink-0 items-center gap-2 rounded-xl bg-black/30 px-3">
                <span aria-hidden="true" className="text-[#9DBFAF]">⌕</span>
                <input value={modelQuery} onChange={(e) => setModelQuery(e.target.value)} placeholder="搜索模型" aria-label="搜索模型"
                  className="min-h-11 min-w-0 w-full bg-transparent text-sm outline-none placeholder:text-[#7FA393]" />
                <button type="button" onClick={() => setOpenPanel(null)} aria-label="关闭模型选择" className="min-h-11 px-2 text-[#9DBFAF] hover:text-white">✕</button>
              </div>
              <div className="mt-2 flex shrink-0 gap-1 lg:hidden" role="group" aria-label="模型计费方式">
                {(["second", "request"] as const).map((mode) => (
                  <button key={mode} type="button" aria-pressed={mode === billingMode}
                    onClick={() => switchBilling(mode)}
                    className="min-h-11 flex-1 rounded-xl bg-white/5 text-sm aria-pressed:bg-[#007F62]">
                    {mode === "second" ? "按秒生成" : "按次生成"}
                  </button>
                ))}
              </div>
              <p className="mt-2 shrink-0 text-xs text-[#7FA393]">
                {billingMode === "second" && (<>视频模型（按秒 {secondModels.filter(m => m.billing !== "token").length} 个 · 按 Token {secondModels.filter(m => m.billing === "token").length} 个）</>)}
                {billingMode === "request" && (<>按次模型 {requestModels.length} 个 + 其他模型 {modelsForBilling(catalog, "request").length - requestModels.length} 个</>)} · 本栏共 {modelsForBilling(catalog, billingMode).length} 项 · 1 元 = 10 积分
              </p>
              <div className="mt-2 flex shrink-0 gap-1.5 overflow-x-auto whitespace-nowrap py-1 lg:flex-wrap">
                {familyOptions.map((f) => (
                  <button key={f} type="button" aria-pressed={familyFilter === f} onClick={() => setFamilyFilter(f)}
                    className={`min-h-11 shrink-0 rounded-full px-3 py-1.5 text-[13px] ${familyFilter === f ? "bg-[#007F62] font-semibold text-white" : "bg-white/5 text-[#C4DCD2] hover:bg-white/10"}`}>{f}</button>
                ))}
              </div>
              <div className="mt-2 grid min-h-28 flex-1 auto-rows-max grid-cols-1 gap-1 overflow-y-auto pr-1">
                {visibleModels.map((m) => (
                  <button key={m.id} type="button" disabled={!available(m)} onClick={() => { pickModel(m); setOpenPanel(null); }}
                    className={`flex min-h-11 items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition ${!available(m) ? "cursor-not-allowed opacity-40" : modelId === m.id ? "bg-white/10" : "hover:bg-white/5"}`}>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium text-[#EAF6F0]">{canvasModelName(m)}{m.badge ? <span className="ml-2 rounded bg-[#007F62]/20 px-1.5 py-0.5 text-[11px] text-[#83E3BF]">{m.badge}</span> : null}</span>
                      <span className="mt-0.5 block text-xs text-[#7FA393]">{m.minDuration}–{m.maxDurationSec}s · {m.resolutions?.length === 1 && m.name.endsWith(m.resolutions[0]) ? "" : `${m.resolutions?.join("/") ?? ""} · `}{ready && videoMode.row(m.id) && available(m) && `${m.billing ? videoStartingPrice(m) : quote(m.id, 5) + "积分/次"} · `}{videoMode.status(m)}{m.supportsFirstLastFrame ? " · 首尾帧" : ""}</span>
                    </span>
                    {modelId === m.id && <span className="shrink-0 text-white">✓</span>}
                  </button>
                ))}
                {visibleModels.length === 0 && <p className="px-3 py-4 text-sm text-[#7FA393]">没有匹配的模型，换个关键词试试</p>}
              </div>
            </div>
          )}
          {openPanel === "reference" && (
            <div data-video-panel role="dialog" aria-label="选择参考模式" className="video-panel fixed z-40 mx-auto w-[min(320px,calc(100vw-16px))] overflow-y-auto overscroll-contain rounded-2xl border border-[#2A5246] bg-[#122E27] p-2 shadow-2xl">
              {REFERENCE_MODES.map((m) => (
                <button key={m.name} type="button" onClick={() => { setReferenceMode(m.name); setOpenPanel(null); }}
                  className={`flex min-h-11 w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-sm ${referenceMode === m.name ? "bg-white/10 font-semibold text-white" : "text-[#C4DCD2] hover:bg-white/5"}`}>
                  <span>{m.name}<span className="block text-xs font-normal text-[#7FA393]">{m.desc} · 选择后拼入提示词</span>{m.beta && <span className="ml-2 rounded bg-[#007F62]/25 px-1.5 py-0.5 text-[11px] text-[#83E3BF]">Beta</span>}</span>
                  {referenceMode === m.name && <span>✓</span>}
                </button>
              ))}
            </div>
          )}
          {openPanel === "frame" && (
            <div data-video-panel role="dialog" aria-label="选择画幅和分辨率" className="video-panel fixed z-40 mx-auto w-[min(420px,calc(100vw-16px))] overflow-y-auto overscroll-contain rounded-2xl border border-[#2A5246] bg-[#122E27] p-4 shadow-2xl">
              <p className="text-sm text-[#C4DCD2]">画面比例</p>
              <div className="mt-2 grid grid-cols-6 gap-1 rounded-2xl bg-black/30 p-1">
                {(selectedModel?.aspects ?? ["9:16", "16:9"]).slice(0, 6).map((a) => (
                  <button key={a} type="button" onClick={() => setAspect(a)}
                    className={`flex min-h-11 flex-col items-center justify-center rounded-xl px-1 py-2 text-[13px] ${aspect === a ? "bg-white/15 font-semibold text-white" : "text-[#C4DCD2] hover:bg-white/5"}`}>
                    <span aria-hidden="true" className="mb-1 block rounded-[3px] border border-current" style={{ width: a === "21:9" ? 22 : a === "16:9" ? 20 : a === "4:3" ? 16 : a === "1:1" ? 13 : a === "3:4" ? 11 : 9, height: a === "21:9" ? 9 : a === "16:9" ? 11 : a === "4:3" ? 12 : a === "1:1" ? 13 : a === "3:4" ? 15 : 16 }} />
                    {a === "adaptive" ? "自适应" : a}
                  </button>
                ))}
              </div>
              {(selectedModel?.aspects?.length ?? 0) > 6 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {(selectedModel?.aspects ?? []).slice(6).map((a) => (
                    <button key={a} type="button" onClick={() => setAspect(a)}
                      className={`min-h-11 shrink-0 rounded-full px-3 py-1.5 text-[13px] ${aspect === a ? "bg-white/15 font-semibold text-white" : "bg-white/5 text-[#C4DCD2] hover:bg-white/10"}`}>{a === "adaptive" ? ASPECT_LABELS[a] : a}</button>
                  ))}
                </div>
              )}
              <p className="mt-4 text-sm text-[#C4DCD2]">分辨率</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {resolutionOptions(catalog, modelId, duration).map((o) => (
                  <button key={o.resolution} type="button" disabled={!o.enabled}
                    title={o.enabled ? `${o.resolution} · ${priced && videoMode.row(o.modelId) ? quote(o.modelId, duration, o.resolution) : "—"}积分` : `${o.resolution} 未接入/不支持`}
                    onClick={() => { setModelId(o.modelId); setResolution(o.resolution); }}
                    className={`min-h-11 flex-1 rounded-xl px-3 py-2.5 text-sm ${!o.enabled ? "cursor-not-allowed bg-white/5 text-[#4E6E62] line-through" : resolution === o.resolution ? "bg-white/15 font-semibold text-white" : "bg-white/5 text-[#C4DCD2] hover:bg-white/10"}`}>
                    {o.resolution}{o.enabled ? <span className="ml-1 text-xs text-[#83E3BF]">✦{priced && videoMode.row(o.modelId) ? quote(o.modelId, duration, o.resolution) : "—"}</span> : ""}
                  </button>
                ))}
              </div>
              <button type="button" onClick={() => setOpenPanel(null)} className="mt-4 min-h-11 w-full rounded-xl bg-[#007F62] py-2.5 text-sm font-semibold text-white">确定 · {aspect === "adaptive" ? "自适应" : aspect} · {resolution}</button>
            </div>
          )}
          {openPanel === "count" && (
            <div data-video-panel role="dialog" aria-label="选择生成数量" className="video-panel fixed z-40 mx-auto w-[min(360px,calc(100vw-16px))] overflow-y-auto overscroll-contain rounded-2xl border border-[#2A5246] bg-[#122E27] p-4 shadow-2xl">
              <p className="text-sm text-[#C4DCD2]">选择生成数量</p>
              <div className="mt-2 grid grid-cols-4 gap-1 rounded-2xl bg-black/30 p-1">
                {[1, 2, 3, 4].map((n) => (
                  <button key={n} type="button" onClick={() => { setCount(n); setOpenPanel(null); }}
                    className={`min-h-11 rounded-xl py-2.5 text-sm ${count === n ? "bg-white/15 font-semibold text-white" : "text-[#C4DCD2] hover:bg-white/5"}`}>{n}</button>
                ))}
              </div>
              <p className="mt-2 text-xs text-[#7FA393]">逐条完成后再提交下一条，离开页面将停止后续提交。每条独立扣费。{priceLabel}</p>
            </div>
          )}
          {openPanel === "duration" && (
            <div data-video-panel role="dialog" aria-label="选择视频生成时长" className="video-panel fixed z-40 mx-auto w-[min(420px,calc(100vw-16px))] overflow-y-auto overscroll-contain rounded-2xl border border-[#2A5246] bg-[#122E27] p-4 shadow-2xl">
              <p className="text-sm text-[#C4DCD2]">选择视频生成时长</p>
              {(selectedModel?.maxDurationSec ?? 5) > (selectedModel?.minDuration ?? 5) ? (
                <>
                  <div className="mt-3 flex items-center gap-3">
                    <input type="range" min={selectedModel?.minDuration ?? 4} max={selectedModel?.maxDurationSec ?? 30} step={1} value={duration} aria-label="视频时长（秒）"
                      onChange={(e) => setDuration(Number(e.target.value))} className="h-11 flex-1 accent-white" />
                    <span className="flex min-h-11 items-center gap-1 rounded-xl bg-black/30 px-3 text-sm"><b>{duration}</b><span className="text-[#7FA393]">s</span></span>
                  </div>
                  <div className="flex justify-between text-xs text-[#7FA393]"><span>{selectedModel?.minDuration ?? 4}</span><span>{selectedModel?.maxDurationSec ?? 30}</span></div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {DURATION_PRESETS.filter((d) => d >= (selectedModel?.minDuration ?? 4) && d <= (selectedModel?.maxDurationSec ?? 30)).map((d) => (
                      <button key={d} type="button" onClick={() => setDuration(d)}
                        className={`min-h-11 rounded-full px-3.5 py-1.5 text-sm ${duration === d ? "bg-white/15 font-semibold text-white" : "bg-white/5 text-[#C4DCD2] hover:bg-white/10"}`}>{d} 秒</button>
                    ))}
                  </div>
                </>
              ) : (
                <p className="mt-2 text-sm text-[#C4DCD2]">该模型固定 {selectedModel?.maxDurationSec ?? 5} 秒</p>
              )}
              <button type="button" onClick={() => setOpenPanel(null)} className="mt-3 min-h-11 w-full rounded-xl bg-[#007F62] py-2.5 text-sm font-semibold text-white">确定 · {duration} 秒</button>
              <p className="mt-2 text-xs text-[#7FA393]">{selectedModel?.billing === "token" ? `按Token计费 · 本次预估约 ${priced ? quote(modelId, duration, resolution) : "—"} 积分/条（预冻结1.2倍，实际用量结算退差）` : billingMode === "second" ? `按秒计费 · 本次约 ${priced ? quote(modelId, duration, resolution) : "—"} 积分/条` : `按次计费时长不加价 · 本次 ${priced ? quote(modelId, duration, resolution) : "—"} 积分/条`}</p>
            </div>
          )}
          {openPanel === "effect" && (
            <div data-video-panel role="dialog" aria-label="效果预设" className="video-panel fixed z-40 mx-auto flex w-[min(760px,calc(100vw-16px))] flex-col overflow-hidden rounded-3xl border border-[#2A5246] bg-[#122E27] p-4 shadow-2xl">
              <div className="flex items-center gap-2">
                {(["配色", "风格", "运镜"] as const).map((t) => (
                  <button key={t} type="button" onClick={() => setEffectTab(t)}
                    className={`min-h-11 rounded-xl px-4 py-2 text-sm ${effectTab === t ? "bg-white/12 font-semibold text-white" : "text-[#C4DCD2] hover:bg-white/5"}`}>{t}</button>
                ))}
                <button type="button" onClick={() => setOpenPanel(null)} aria-label="关闭效果预设" className="ml-auto min-h-11 px-2 text-[#9DBFAF] hover:text-white">✕</button>
              </div>
              <div className="mt-3 overflow-y-auto pr-1">
                {effectTab === "配色" && (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <button type="button" onClick={() => setColorPreset("")} className="text-left">
                      <span className={`flex aspect-[16/10] items-center justify-center rounded-2xl bg-white/5 text-xl text-[#9DBFAF] ${!colorPreset ? "ring-2 ring-white" : ""}`}>⊘</span>
                      <span className="mt-1.5 block text-center text-[13px] text-[#C4DCD2]">空</span>
                    </button>
                    {COLOR_PRESETS.map((c) => (
                      <button key={c.name} type="button" onClick={() => setColorPreset(c.name)} className="text-left">
                        <span className={`block aspect-[16/10] rounded-2xl ${colorPreset === c.name ? "ring-2 ring-white" : ""}`}
                          style={{ background: `linear-gradient(135deg, ${c.dots[0]}, ${c.dots[2]} 55%, ${c.dots[4]})` }} />
                        <span className="mt-1.5 flex justify-center gap-1">{c.dots.map((d) => <span key={d} className="h-3 w-3 rounded-full" style={{ background: d }} />)}</span>
                        <span className="mt-1 block text-center text-[13px] text-[#C4DCD2]">{c.name}</span>
                      </button>
                    ))}
                  </div>
                )}
                {effectTab === "风格" && (
                  <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={() => setStylePreset("")}
                      className={`min-h-11 rounded-full px-4 py-2 text-sm ${!stylePreset ? "bg-white/15 font-semibold text-white" : "bg-white/5 text-[#C4DCD2] hover:bg-white/10"}`}>空</button>
                    {STYLE_PRESETS.map((s) => (
                      <button key={s.name} type="button" onClick={() => setStylePreset(s.name)}
                        className={`min-h-11 rounded-full px-4 py-2 text-sm ${stylePreset === s.name ? "bg-white/15 font-semibold text-white" : "bg-white/5 text-[#C4DCD2] hover:bg-white/10"}`}>{s.name}</button>
                    ))}
                  </div>
                )}
                {effectTab === "运镜" && (
                  <div className="flex flex-wrap gap-2">
                    {CAMERA_MOTIONS.map((c) => (
                      <button key={c.name} type="button" onClick={() => setCamera(c.name)}
                        className={`min-h-11 rounded-full px-4 py-2 text-sm ${camera === c.name ? "bg-white/15 font-semibold text-white" : "bg-white/5 text-[#C4DCD2] hover:bg-white/10"}`}>{c.name}</button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {openPanel === "at" && (
            <div data-video-panel role="dialog" aria-label="插入参考标记" className="video-panel fixed z-40 mx-auto w-[min(320px,calc(100vw-16px))] overflow-y-auto overscroll-contain rounded-2xl border border-[#2A5246] bg-[#122E27] p-2 shadow-2xl">
              <button type="button" className="flex min-h-11 w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-sm text-[#DDEEE5] hover:bg-white/5"
                onClick={() => { setOpenPanel(null); if (!imageFile) { setError("先上传参考图，再用 @图片1 引用它"); inputRef.current?.click(); return; } setPrompt((p) => (p ? `${p} @图片1 ` : "@图片1 ")); document.getElementById("prompt-input")?.focus(); }}>
                <span>@图片1<span className="block text-xs text-[#7FA393]">{imageFile ? "在提示词中引用已上传的参考图" : "尚未上传参考图，点此先上传"}</span></span>
              </button>
              <button type="button" className="flex min-h-11 w-full items-center rounded-xl px-3 py-2.5 text-left text-sm text-[#DDEEE5] hover:bg-white/5"
                onClick={() => { setEffectTab("运镜"); setOpenPanel("effect"); }}>运镜<span className="ml-2 text-xs text-[#7FA393]">选择镜头运动方式</span></button>
              <button type="button" className="flex min-h-11 w-full items-center rounded-xl px-3 py-2.5 text-left text-sm text-[#DDEEE5] hover:bg-white/5"
                onClick={() => { setEffectTab("配色"); setOpenPanel("effect"); }}>效果预设<span className="ml-2 text-xs text-[#7FA393]">配色 / 风格 / 运镜</span></button>
            </div>
          )}

          {/* 底部控件行（即梦式 pill 栏） */}
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <div className="flex items-center rounded-full bg-white/5 p-0.5" role="tablist" aria-label="视频计费方式">
              <button type="button" role="tab" aria-selected={billingMode === "second"} onClick={() => switchBilling("second")}
                className={`min-h-11 rounded-full px-3 py-2 text-sm transition ${billingMode === "second" ? "bg-[#007F62] font-semibold text-white" : "text-[#C4DCD2] hover:bg-white/5"}`}>按秒生成</button>
              <button type="button" role="tab" aria-selected={billingMode === "request"} onClick={() => switchBilling("request")}
                className={`min-h-11 rounded-full px-3 py-2 text-sm transition ${billingMode === "request" ? "bg-[#007F62] font-semibold text-white" : "text-[#C4DCD2] hover:bg-white/5"}`}>按次生成</button>
            </div>
            <button type="button" onClick={() => togglePanel("model")} aria-expanded={openPanel === "model"}
              className="flex min-h-11 max-w-[240px] items-center gap-1.5 rounded-full px-3 py-2 text-sm text-[#EAF6F0] transition hover:bg-white/5">
              <span aria-hidden="true">⬡</span><span className="truncate">{pickerLabel}</span><span className="text-[#83E3BF]">✦</span>
            </button>
            <button type="button" onClick={() => togglePanel("reference")} aria-expanded={openPanel === "reference"}
              className="flex min-h-11 items-center gap-1.5 rounded-full px-3 py-2 text-sm text-[#EAF6F0] transition hover:bg-white/5">
              <span aria-hidden="true">⛶</span>{referenceMode}
            </button>
            <button type="button" aria-label="选择画幅和分辨率" onClick={() => togglePanel("frame")} aria-expanded={openPanel === "frame"}
              className="flex min-h-11 items-center gap-1.5 rounded-full px-3 py-2 text-sm text-[#EAF6F0] transition hover:bg-white/5">
              <span aria-hidden="true">▭</span>{aspect === "adaptive" ? "自适应" : aspect} · {resolution}<span className="text-[#83E3BF]">✦</span>
            </button>
            <button type="button" onClick={() => togglePanel("count")} aria-expanded={openPanel === "count"} aria-label="选择生成数量"
              className="flex min-h-11 items-center gap-1.5 rounded-full px-3 py-2 text-sm text-[#EAF6F0] transition hover:bg-white/5">
              <span aria-hidden="true">▦</span>{count}个
            </button>
            <button type="button" onClick={() => togglePanel("duration")} aria-expanded={openPanel === "duration"} aria-label="选择视频生成时长"
              className="flex min-h-11 items-center gap-1.5 rounded-full px-3 py-2 text-sm text-[#EAF6F0] transition hover:bg-white/5">
              <span aria-hidden="true">◷</span>{duration}s
            </button>
            <button type="button" onClick={() => togglePanel("effect")} aria-expanded={openPanel === "effect"}
              className={`flex min-h-11 items-center gap-1.5 rounded-full px-3 py-2 text-sm transition ${colorPreset || stylePreset || camera !== "不指定运镜" ? "bg-white/12 font-semibold text-white" : "text-[#EAF6F0] hover:bg-white/5"}`}>
              <span aria-hidden="true">◐</span>效果预设
            </button>
            <button type="button" aria-label="插入参考标记" title="插入 @图片1 / 运镜 / 效果" aria-expanded={openPanel === "at"}
              onClick={() => togglePanel("at")}
              className="flex min-h-11 min-w-11 items-center justify-center rounded-full px-3 py-2 text-sm text-[#EAF6F0] transition hover:bg-white/5">@</button>
            <span className="ml-auto flex items-center gap-2 text-sm text-[#DDEEE5]" aria-live="polite" title="本次消耗积分">
              <span className="text-[#83E3BF]">✦</span>{priceLabel}
              {!selectedEnabled && <span className="text-xs text-[#7FA393]">{unavailableLabel}</span>}
            </span>
            <button type="button" onClick={handleGenerate} aria-busy={generating || preparing} aria-label="生成视频"
              disabled={generating || preparing || !priced}
              title={selectedEnabled ? "生成视频" : unavailableLabel}
              className={`flex min-h-12 flex-1 shrink-0 items-center justify-center gap-1 rounded-full px-5 text-[15px] font-semibold transition active:scale-[0.98] sm:flex-none ${status === "completed" ? "kl-success" : status === "failed" ? "kl-error" : ""} ${generating ? "cursor-not-allowed bg-[#1E4439] text-[#B7D3C7]" : "bg-[#007F62] text-white hover:bg-[#009B78]"}`}>
              {extras.length ? "多图收费待确认，移除额外图片后可生成" : preparing ? "处理图片…" : generating ? "生成中…" : selectedEnabled ? `生成视频 · ${totalQuote} 积分${priced ? `（约 ¥${(Number(totalQuote)/10).toFixed(2)}）` : ""}` : `${unavailableLabel} · ${totalQuote} 积分`}
            </button>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#7FA393]">
            <span>{selectedModel?.desc} · {unavailableLabel}</span>
            <span>{prompt.length} / 5000</span>
            {prompt && (
              <>
                <span>草稿自动保存</span>
                <button type="button" onClick={clearPromptDraft}
                  className="min-h-11 rounded-full px-2 text-red-300 hover:underline">清空提示词</button>
              </>
            )}
            <span>{statsLabel}</span><span>{selectedEnabled ? "提交后先冻结积分，成功按规则结算，确认失败自动退回；结果待核对请勿重复提交 · 1 元 = 10 积分" : unavailableLabel}</span>
            <details className="w-full sm:w-auto">
              <summary className="cursor-pointer text-[#B7D3C7]">负面提示词</summary>
              <input value={negativePrompt} onChange={(e) => setNegativePrompt(e.target.value)} maxLength={200} aria-label="负面提示词（不想出现的画面）"
                className="mt-1 min-h-11 w-full rounded-xl border border-[#23473D] bg-black/40 p-3 text-base text-[#EAF6F0] outline-none focus:border-[#007F62] sm:w-96" />
            </details>
          </div>
          {error && <p role="alert" className="mt-3 rounded-lg bg-red-500/15 px-3 py-2 text-sm text-red-300">{error}</p>}
        </div>

        {/* 生成结果区 */}
        {(taskId || generating) && (
          <div className="mt-4 rounded-3xl border border-[#23473D] bg-[#0E2A24] p-4 shadow-2xl sm:p-5">
            {status !== "completed" && (
              <div>
                <p className="text-sm text-[#DDEEE5]">{statusText}</p>
                {status === "failed" && error && <p className="mt-2 rounded-lg bg-red-500/15 px-3 py-2 text-sm text-red-300">{error}</p>}
                <div className="mt-3 h-3 overflow-hidden rounded-full bg-[#14332B]" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
                  <div className="h-full bg-[#007F62] transition-all" style={{ width: `${progress}%` }} />
                </div>
                {taskId && <p className="mt-2 text-xs text-[#7FA393]">任务号：{taskId}{batchLabel ? ` · ${batchLabel}，请保持页面打开，离开后不再提交后续任务` : " · 真实生成通常 3-12 分钟，可稍后在记录查看"}</p>}
              </div>
            )}
            {status === "completed" && videoUrl && (
              <div>
                <p className="mb-3 text-sm text-emerald-300">生成完成</p>
                <video src={videoUrl} controls loop playsInline className="mx-auto max-h-[80vh] w-auto max-w-full rounded-xl bg-black object-contain" />
                <a href={videoUrl} download={`图生视频-${(taskId ?? "").slice(0, 8)}.mp4`} className="mt-4 flex min-h-11 items-center justify-center rounded-xl bg-emerald-500 py-3 text-center font-semibold text-white hover:bg-emerald-400">下载视频</a>
                {videoMode.demo && (
                  <p className="mt-3 text-xs leading-relaxed text-[#83E3BF]">示例视频提示：这段是公开示例视频，不是 AI 生成结果。</p>
                )}
              </div>
            )}
          </div>
        )}
        {/* 右侧预览（桌面常驻 / 手机在创作坞下方） */}
        <aside aria-label="预览与规格" className="rounded-3xl border border-[#23473D] bg-[#0E2A24] p-4 lg:sticky lg:top-20">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-semibold">{status === "completed" && videoUrl ? "生成结果" : generating ? "生成进度" : "画幅预览"}</h3>
            <span className="min-w-0 truncate text-xs text-[#7FA393]">{displayName} · {aspect === "adaptive" ? "自适应" : aspect} · {resolution} · {duration}s</span>
          </div>
          {status === "completed" && videoUrl ? (
            <div className="mt-3">
              <video src={videoUrl} controls autoPlay muted loop playsInline className="mx-auto max-h-[60vh] w-auto max-w-full rounded-xl bg-black object-contain" />
              <button type="button" onClick={() => setLightbox({ kind: "video", src: videoUrl })}
                className="mt-2 flex min-h-11 w-full items-center justify-center rounded-xl bg-white/5 text-sm text-[#83E3BF] hover:bg-white/10">▶ 放大播放</button>
            </div>
          ) : preview ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={preview} alt="参考图大图预览" className="mx-auto mt-3 max-h-[52vh] w-auto max-w-full rounded-xl object-contain" />
          ) : (
            <div className="mt-3 grid h-44 place-items-center rounded-xl border border-dashed border-[#2A5246] bg-black/20 px-4 text-center text-sm text-[#7FA393] lg:h-72">
              上传参考图后在这里预览<br />生成结果也会显示在这里
            </div>
          )}
          <dl className="mt-3 grid grid-cols-2 gap-2 text-xs text-[#B7D3C7]">
            <div className="rounded-xl bg-black/25 px-3 py-2">计费方式<br /><b className="text-sm text-[#EAF6F0]">{selectedModel?.billing === "token" ? "按 Token 结算" : billingMode === "second" ? "按秒生成" : "按次生成"}</b></div>
            <div className="rounded-xl bg-black/25 px-3 py-2">本次消耗<br /><b className="text-sm text-[#83E3BF]">✦ {totalQuote} 积分</b>{count > 1 ? `（${count} 条）` : ""}</div>
            <div className="rounded-xl bg-black/25 px-3 py-2">余额<br /><b className="text-sm text-[#EAF6F0]">{!authResolved ? "—" : user ? `${user.credits} 积分` : "登录后查看"}</b></div>
            <div className="rounded-xl bg-black/25 px-3 py-2">状态<br /><b className="text-sm text-[#EAF6F0]">{statusText}</b></div>
          </dl>
          <a href="#my-projects" className="mt-3 flex min-h-11 items-center justify-center rounded-xl bg-white/5 text-sm text-[#83E3BF] hover:bg-white/10">最近生成 ↓</a>
        </aside>
        </div>
      </section>

      {/* VIDEO03 即梦风格：问候 + 模板卡 */}
      <section className="mx-auto w-full max-w-[1120px] px-4 pt-6 md:px-6 md:pt-8 lg:px-8">
        <h2 className="text-center text-2xl font-semibold tracking-wide md:text-[28px]">你好，想创作什么？</h2>
        <div className="-mx-4 mt-4 flex snap-x gap-3 overflow-x-auto px-4 pb-2 sm:mx-0 sm:grid sm:grid-cols-3 sm:overflow-visible sm:px-0 md:mt-6">
          {TEMPLATE_CARDS.map((card, i) => (
            <article key={card.title} className="w-64 shrink-0 snap-start overflow-hidden rounded-2xl border border-[#23473D] bg-[#0E2A24] sm:w-auto">
              <div className="relative">
                <Cover key={hotPrompts[i]?.posterUrl} src={hotPrompts[i]?.posterUrl} title={card.title} aspect="aspect-[16/10]" />
                <span className="absolute right-3 top-3 flex h-7 w-7 items-center justify-center rounded-full bg-black/50 text-xs text-white">▶</span>
                <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-2 bg-gradient-to-t from-black/80 to-transparent p-3 pt-8">
                  <h3 className="text-[15px] font-semibold text-white">{card.title}</h3>
                  <button type="button" onClick={() => { setPrompt(card.prompt); setAspect(card.aspect); setDuration(card.duration); setError(null); document.getElementById("prompt-input")?.focus(); }}
                    className="min-h-11 shrink-0 rounded-lg border border-white/50 px-3 py-1.5 text-sm text-white transition hover:bg-white/15">试一试</button>
                </div>
              </div>
              <p className="p-3 text-[13px] leading-5 text-[#B7D3C7]">{card.desc}</p>
            </article>
          ))}
        </div>
        <p className="mt-4 text-center text-xs text-[#7FA393]" role="status" aria-live="polite">{statusText}</p>
      </section>

      {/* 创作精选：热门提示词网格 */}
      <section className="mx-auto max-w-[1120px] px-4 py-10 md:px-6 lg:px-8">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
          <h2 className="text-lg font-semibold">创作精选 · 热门提示词</h2>
          <p className="max-w-2xl text-xs leading-5 text-[#7FA393]">
            提示词来源 <a href={HOT_PROMPTS_SOURCE.url} target="_blank" rel="noreferrer" className="text-[#007F62] hover:underline">GitHub {HOT_PROMPTS_SOURCE.name}</a>
            （整理材料 CC BY 4.0，署名 <a href="https://apimodels.app" target="_blank" rel="noreferrer" className="text-[#007F62] hover:underline">{HOT_PROMPTS_SOURCE.credit}</a>）；
            每条提示词与封面版权归原作者，本站仅作演示索引，商用请先点「原帖」核对并联系原作者 · 点卡片填入生成面板
          </p>
        </div>
        <div className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-2 sm:mx-0 sm:grid sm:grid-cols-2 sm:overflow-visible sm:px-0 md:grid-cols-2 lg:grid-cols-4">
          {hotPrompts.map((item) => (
            <article key={`${item.rank}-${item.code}`} role="button" tabIndex={0} title="点击填入生成面板"
              onClick={() => applyHotPrompt(item)}
              onKeyDown={(e) => { if (e.key === "Enter") applyHotPrompt(item); }}
              className="w-40 shrink-0 cursor-pointer snap-start overflow-hidden rounded-2xl border border-[#23473D] bg-[#0E2A24] transition hover:border-[#007F62]/60 sm:w-auto">
              <div className="relative">
                <Cover key={item.posterUrl} src={item.posterUrl} title={item.title} aspect="aspect-[4/5]" />
                <span className="absolute left-2 top-2 rounded-full bg-black/70 px-2 py-0.5 text-xs font-bold text-[#83E3BF]">#{item.rank}</span>
                <span className="absolute bottom-2 right-2 rounded-full bg-black/70 px-2 py-0.5 text-[11px] text-[#DDEEE5]">{item.duration}秒 · {item.aspect}</span>
              </div>
              <div className="space-y-1 p-3">
                <h3 className="line-clamp-2 min-h-10 text-sm font-medium leading-5">{item.title}</h3>
                <p className="text-xs text-[#B7D3C7]">{item.category} · {item.code}</p>
                <p className="flex items-center justify-between text-xs text-[#7FA393]">
                  <span className="truncate">作者 {item.author || "未知"}</span>
                  <span>{item.uses.toLocaleString()} 次使用</span>
                </p>
                {item.sourceUrl && (
                  <a href={item.sourceUrl} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="inline-flex min-h-11 items-center text-sm text-[#007F62] hover:underline">原帖 ↗</a>
                )}
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* 历史记录 */}
      <section className="mx-auto max-w-[1120px] px-4 pb-40 lg:pb-10 md:px-6 lg:px-8">
        <div className="rounded-3xl border border-[#23473D] bg-[#0E2A24] p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 id="my-projects" className="scroll-mt-20 text-lg font-semibold">{!authResolved ? "我的项目" : user ? "我的项目 · 生成记录（云端保存）" : "我的项目 · 最近生成（本浏览器）"}</h2>
            {authResolved && !user && history.length > 0 && (
              <button type="button" onClick={() => { setHistory([]); safeStorage.removeItem(HISTORY_KEY); }} className="text-xs text-[#B7D3C7] hover:text-red-300">清空记录</button>
            )}
          </div>
          {!authResolved ? <p>加载中…</p> : history.length === 0 ? (
            <p className="text-sm text-[#B7D3C7]">{user ? "暂无云端记录，生成完成后保存在这里，换设备登录也能看。" : "暂无记录。登录账号后记录保存在云端，换设备也能看。"}</p>
          ) : (
            <ul className="space-y-3">
              {history.map((item) => (
                <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-black/30 px-4 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm">{item.prompt}</p>
                    <p className="mt-1 text-xs text-[#7FA393]">
                      {item.duration} 秒 · {item.aspect} · {item.mode === "mock" ? "演示" : "生成"}
                      {item.expiresAt && <span>下载到期 {formatLocalTime(item.expiresAt * 1000)} {!item.videoUrl && "（已过期）"} · </span>}
                      {item.status==="unknown"?"待核查":item.status && item.status !== "completed" ? ` · ${item.status === "failed" ? "失败" : "生成中"}` : ""} · {formatLocalTime(item.createdAt)}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    <button type="button" onClick={() => { setPrompt(item.prompt); window.scrollTo({ top: 0, behavior: "smooth" }); }} className="inline-flex min-h-11 items-center rounded-full bg-white/10 px-3 py-2 text-sm hover:bg-white/20">复用提示词</button>
                    <button type="button" onClick={async () => { if (await copyText(item.prompt)) setCopiedId(item.id); }} className="inline-flex min-h-11 items-center rounded-full bg-white/10 px-3 py-2 text-sm hover:bg-white/20">{copiedId === item.id ? "已复制" : "复制提示词"}</button>
                    {item.videoUrl && <button type="button" onClick={() => setLightbox({ kind: "video", src: item.videoUrl! })} className="inline-flex min-h-11 items-center rounded-full bg-white/10 px-3 py-2 text-sm hover:bg-white/20">▶ 放大播放</button>}
                    {item.videoUrl && <a href={item.videoUrl} download={`图生视频-${item.id.slice(0, 8)}.mp4`} className="inline-flex min-h-11 items-center rounded-full bg-white/10 px-3 py-2 text-sm hover:bg-white/20">下载</a>}
                    <button type="button" onClick={async () => {
                      if (!window.confirm("删除这条生成记录？视频将一并删除，不可恢复。")) return;
                      if (user) {
                        const r = await fetch(`/api/history?id=${encodeURIComponent(item.id)}`, { method: "DELETE" }).catch(() => null);
                        if (!r?.ok || userRef.current?.id !== user.id) return;
                        setHistory((old) => old.filter((h) => h.id !== item.id));
                      } else {
                        setHistory((old) => { const next = old.filter((h) => h.id !== item.id); safeStorage.setItem(HISTORY_KEY, JSON.stringify(next)); return next; });
                      }
                    }} className="inline-flex min-h-11 items-center rounded-full bg-white/10 px-3 py-2 text-sm hover:bg-red-500/40">删除</button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <details className="mt-5">
            <summary className="cursor-pointer text-sm text-[#C4DCD2]">怎么写效果更好</summary>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-relaxed text-[#B7D3C7]">
              {PROMPT_TIPS.map((tip) => <li key={tip}>{tip}</li>)}
            </ul>
          </details>
        </div>
        <footer className="mt-6 text-center text-xs leading-relaxed text-[#9DBFAF]">
          费用随模型和规格变化，请在生成前确认积分与可用状态 ·{" "}
          <a href={CREDIT_SHOP_URL} className="inline-flex min-h-11 items-center text-[#5ED6AC] hover:underline">{salesOpen ? "购买积分" : "积分与兑换"}</a>
          {!authResolved ? null : salesOpen ? "，付款后凭兑换码回本站兑换" : CLOSED_NOTICE}
        </footer>
      </section>
      {/* 手机单手：底部常驻生成栏（避开底部导航与安全区） */}
      {!openPanel && !lightbox && (
      <div className="video-actions fixed inset-x-3 bottom-[calc(68px+env(safe-area-inset-bottom))] z-40 flex items-center gap-2 rounded-2xl border border-[#2A5246] bg-[#122E27]/95 p-2 shadow-2xl backdrop-blur lg:hidden">
        <button type="button" aria-controls="video-picker" aria-label={"选择模型，" + (billingMode === "second" ? "按秒" : "按次") + pickerLabel}
          onClick={() => togglePanel("model", true)} className="min-h-11 min-w-0 flex-1 rounded-xl px-1 text-left text-sm text-[#EAF6F0]">
          <span className="block truncate">{billingMode === "second" ? "按秒" : "按次"} · {pickerLabel}</span>
          <span className="block truncate text-xs text-[#B7D3C7]">{resolution} · {duration}s · {aspect === "adaptive" ? "自适应" : aspect}{lastImageFile ? (flSupported ? " · 首尾帧" : " · 尾帧停用") : ""}</span>
        </button>
        <button type="button" className="min-h-11 min-w-11 rounded-xl bg-white/5 text-sm"
          onClick={() => document.getElementById("prompt-input")?.scrollIntoView({ block: "center" })}>编辑</button>
        <button type="button" onClick={handleGenerate} disabled={generating || preparing || !priced} aria-busy={generating || preparing}
          className={`min-h-12 shrink-0 rounded-xl px-3 text-sm font-semibold ${generating ? "cursor-not-allowed bg-[#1E4439] text-[#B7D3C7]" : "bg-[#007F62] text-white active:scale-[0.98]"}`}>
          {extras.length ? "多图仅预览" : preparing ? "处理图片…" : generating ? batchLabel || "生成中…" : (
            <>{!selectedEnabled ? unavailableLabel : count > 1 ? "生成 " + count + " 条" : "生成"}<span className="block text-xs">共 {totalQuote} 积分</span></>
          )}
        </button>
      </div>
      )}
      <div aria-hidden="true" className="h-20 lg:hidden" />
      {lightbox && <Lightbox media={lightbox} onClose={() => setLightbox(null)} />}
    </main>
  );
}

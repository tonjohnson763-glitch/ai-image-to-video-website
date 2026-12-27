// 首页：免费版图生视频
// 功能：上传图片（点选 / 拖放）→ 写提示词 → 选时长（2.5 为 4–30 秒）、比例（2.5 七种）
//      → 生成 → 轮询进度 → 播放 + 下载 → 历史记录（localStorage）。
// 免费额度：每个浏览器每天 3 次（localStorage 计数，免费版没有账号，
//      换浏览器/清缓存会重置；正式版要等账号系统 + 服务端按用户限流）。
// 演示模式：没配 Kling 密钥时，后端只模拟进度，返回的“视频”是 MDN 的
//      CC0 公开示例视频（公开地址），页面上会明确标注，不是 AI 生成的。

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  CAMERA_MOTIONS,
  DEFAULT_NEGATIVE_PROMPT,
  PROMPT_PRESETS,
  PROMPT_TIPS,
} from "@/lib/presets";
import { VIDEO_MODELS, EVA_MODELS, EVA_REQUEST_MODELS, ALL_VIDEO_MODELS, ASPECT_LABELS, DURATION_PRESETS, generateMode, videoCredits, resolutionOptions, defaultResolution, billingModeOf, modelsForBilling, type BillingMode, type VideoModel } from "@/lib/models";
import AuthBar, { type AuthUserInfo } from "@/components/AuthBar";
import {
  HOT_PROMPTS_FALLBACK,
  HOT_PROMPTS_SOURCE,
  type HotPrompt,
} from "@/lib/hot-prompts";

const DAILY_LIMIT = 3;
const QUOTA_KEY = "i2v-quota";
const HISTORY_KEY = "i2v-history";

type TaskStatus = "queued" | "processing" | "completed" | "failed";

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
    const raw = localStorage.getItem(QUOTA_KEY);
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as { date?: string; used?: number };
    return parsed.date === todayStr() ? (parsed.used ?? 0) : 0;
  } catch {
    return 0;
  }
}

function readHistory(): HistoryItem[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as HistoryItem[]) : [];
  } catch {
    return [];
  }
}

// 上传前本地压缩：长边 ≤1920、JPEG 0.85；失败回退原图，不阻断上传。
async function compressImage(file: File): Promise<{ file: File; note: string }> {
  const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)}MB`;
  try {
    if (file.type === "image/gif") return { file, note: "" };
    const url = URL.createObjectURL(file);
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("decode"));
      img.src = url;
    });
    URL.revokeObjectURL(url);
    const scale = Math.min(1, 1920 / Math.max(img.naturalWidth, img.naturalHeight));
    if (scale === 1 && file.size <= 2 * 1024 * 1024) return { file, note: "" };
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return { file, note: "" };
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    if (!blob) return { file, note: "" };
    if (blob.size >= file.size && scale === 1) return { file, note: "" };
    const name = file.name.replace(/\.[^.]+$/, "") + ".jpg";
    return {
      file: new File([blob], name, { type: "image/jpeg" }),
      note: `已本地压缩 ${mb(file.size)} → ${mb(blob.size)}（长边 ${Math.max(canvas.width, canvas.height)}px）`,
    };
  } catch {
    return { file, note: "" };
  }
}

export default function Home() {
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [prompt, setPrompt] = useState(() =>
    typeof window === "undefined" ? "" : (new URLSearchParams(window.location.search).get("prompt") ?? ""));
  const [negativePrompt, setNegativePrompt] = useState(DEFAULT_NEGATIVE_PROMPT);
  const [camera, setCamera] = useState(CAMERA_MOTIONS[1].name);
  const [imageDims, setImageDims] = useState<{ w: number; h: number } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [duration, setDuration] = useState(5);
  const [aspect, setAspect] = useState("9:16");
  const [modelId, setModelId] = useState("xpivot-seedance25-720");
  // E-5.3: per-model availability from /api/mode (Mini off must not hide
  // the standard model). Real paid models display only when enabled.
  const [modelEnabled, setModelEnabled] = useState<Record<string,boolean>>({});
  const selectedProvider = ALL_VIDEO_MODELS.find(m=>m.id===modelId)?.provider ?? "seedance";
  const [evaFamily, setEvaFamily] = useState("全部");
  const [evaReqFamily, setEvaReqFamily] = useState("全部");
  // VIDEO02: 按秒生成 / 按次生成 分类开关，切换弹出对应模型界面；
  // 两类各自记住上次选的模型，切回不丢失。默认按次（默认模型玄枢 2.5）。
  const [billingMode, setBillingMode] = useState<BillingMode>("request");
  const lastModelByBilling = useRef<Partial<Record<BillingMode, string>>>({});
  function pickModel(m: VideoModel) {
    setModelId(m.id);
    setResolution(defaultResolution(m.id));
    setDuration((d) => Math.min(m.maxDurationSec, Math.max(m.minDuration, d)));
    if (!m.aspects.includes(aspect)) setAspect("9:16");
  }
  function switchBilling(mode: BillingMode) {
    if (mode === billingMode) return;
    lastModelByBilling.current[billingMode] = modelId;
    setBillingMode(mode);
    const remembered = lastModelByBilling.current[mode];
    const target = modelsForBilling(mode).find((m) => m.id === remembered) ?? modelsForBilling(mode)[0];
    if (target) pickModel(target);
  }
  const [resolution, setResolution] = useState("720P");
  const selectedEnabled = modelEnabled[modelId] ?? false;
  const mode = selectedEnabled ? selectedProvider : "mock";
  const [prices,setPrices] = useState<Record<string,number>>({});
  function quote(id:string, seconds:number, res?:string) {
    const m = ALL_VIDEO_MODELS.find((x) => x.id === id);
    if (m?.provider === "eva") return videoCredits(id, seconds, res ?? resolution);
    return prices[id] ?? videoCredits(id, seconds, res);
  }
  const requestKey = useRef("");

  const [generating, setGenerating] = useState(false);
  const [taskId, setTaskId] = useState<string | null>(null);
  const [status, setStatus] = useState<TaskStatus | null>(null);
  const [progress, setProgress] = useState(0);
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
  const [user, setUser] = useState<AuthUserInfo | null>(null);
  const [toast, setToast] = useState<{msg:string;kind:"info"|"error"}|null>(null);
  useEffect(()=>{ if(!toast) return; const t=setTimeout(()=>setToast(null), toast.kind==="error"?6000:3200); return ()=>clearTimeout(t); },[toast]);

  // 登录后历史从云端加载（跨设备）；退出恢复本浏览器 localStorage 记录。
  // 本地旧记录不强制迁移到账号。
  const loadCloudHistory = useCallback(async () => {
    try {
      const res = await fetch("/api/history");
      if (!res.ok) return;
      const data = (await res.json()) as { items?: HistoryItem[] };
      if (Array.isArray(data.items)) setHistory(data.items);
    } catch { /* 网络抖动保留现有列表 */ }
  }, []);

  const handleAuthChange = useCallback((next: AuthUserInfo | null) => {
    setUser(next);
    userRef.current = next;
    if (next) {
      loadCloudHistory();
    } else {
      setHistory(readHistory());
    }
  }, [loadCloudHistory]);
  const inputRef = useRef<HTMLInputElement>(null);
  const userRef = useRef<AuthUserInfo | null>(null);

  // 只读运行模式（异步请求后才 setState，不触发 lint 规则）
  useEffect(() => {
    fetch("/api/mode")
      .then((r) => r.json())
      .then((d: { videoModels?: (typeof VIDEO_MODELS[number] & {enabled?:boolean})[]; evaModels?: {id:string;enabled?:boolean}[]; evaRequestModels?: {id:string;enabled?:boolean}[]; providers?: {seedance:boolean;kling:boolean;wan:boolean;xpivot?:boolean}; }) => {
        if (d.videoModels) {
          setPrices(Object.fromEntries(d.videoModels.map(m=>[m.id,m.credits5s])));
          const enabled = Object.fromEntries([...d.videoModels, ...(d.evaModels??[]), ...(d.evaRequestModels??[])].map(m=>[m.id,!!m.enabled]));
          setModelEnabled(enabled);
          // If the selected real model just became unavailable, fall back.
          setModelId((prev) => {
            const def = VIDEO_MODELS.find((m) => m.id === prev);
            return def && (def.provider === "wan" || def.provider === "xpivot") && !enabled[prev]
              ? "xpivot-seedance25-720" : prev;
          });
        }
      })
      .catch(() => {});
  }, [user?.id]);

  // 热门提示词栏：优先读 /api/hot-prompts（D1），失败/为空保留静态兜底
  useEffect(() => {
    fetch("/api/hot-prompts")
      .then((r) => r.json())
      .then((d: { items?: HotPrompt[] }) => {
        if (Array.isArray(d.items) && d.items.length > 0) setHotPrompts(d.items);
      })
      .catch(() => {});
  }, []);

  function applyHotPrompt(item: HotPrompt) {
    setPrompt(item.prompt.slice(0, 500));
    setDuration(Math.min(30, Math.max(4, item.duration || 10)));
    setAspect(item.aspect || "9:16");
    if (item.modelId) { setModelId(item.modelId); setBillingMode(billingModeOf(item.modelId)); }
    setError(null);
    document
      .getElementById("prompt-input")
      ?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  const pickFile = useCallback(async (raw: File | undefined | null) => {
    if (!raw) return;
    if (!raw.type.startsWith("image/")) {
      setError("请选择一张图片（JPG / PNG / WebP）");
      return;
    }
    setError(null);
    setUploadNote("正在本地压缩图片…");
    const { file, note } = await compressImage(raw);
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
      setImageDims({ w: img.naturalWidth, h: img.naturalHeight });
      URL.revokeObjectURL(url);
    };
    img.onerror = () => { setImageDims(null); URL.revokeObjectURL(url); };
    img.src = url;
    setPreview((old) => {
      if (old) URL.revokeObjectURL(old);
      return URL.createObjectURL(file);
    });
  }, []);

  // 生成中每 2 秒轮询一次任务状态
  useEffect(() => {
    if (!taskId || !generating) return;
    const timer = setInterval(async () => {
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
        };
        if((taskId.startsWith("hw-")||taskId.startsWith("xp-")) && (data.status==="completed" || data.status==="failed"))
          void fetch("/api/auth/me").then(r=>r.json()).then(d=>handleAuthChange(d.user)).catch(()=>{});
        if(data.status==="unknown"){
          setGenerating(false);setError("任务待核查，积分仍冻结，请勿重复提交");return;
        }
        if (data.status) setStatus(data.status);
        if (typeof data.progress === "number") setProgress(data.progress);
        if (data.status === "completed") {
          setGenerating(false); setToast({msg:"生成完成，可下载",kind:"info"});
          if (data.videoUrl) {
            setVideoUrl(data.videoUrl);
            const item: HistoryItem = {
              id: taskId,
              prompt: data.prompt ?? prompt,
              duration: data.duration ?? duration,
              aspect: data.aspect ?? aspect,
              videoUrl: data.videoUrl,
              mode: data.mode ?? mode,
              createdAt: data.createdAt ?? new Date().toISOString(),
            };
            if (userRef.current) {
              loadCloudHistory();
            } else {
              setHistory((old) => {
                const next = [item, ...old].slice(0, 10);
                localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
                return next;
              });
            }
          }
        } else if (data.status === "failed") {
          setGenerating(false); setToast({msg:data.error ?? "生成失败，请重试",kind:"error"});
          setError(data.error ?? "生成失败，请重试");
        }
      } catch {
        // 网络抖动就等下一次轮询，不直接报错
      }
    }, 2000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId, generating]);

  const remaining = Math.max(0, DAILY_LIMIT - quotaUsed);

  async function handleGenerate() {
    if (generating) return;
    if (!imageFile) {
      setError("请先上传一张图片");
      return;
    }
    if (!prompt.trim()) {
      setError("请填写画面描述（提示词）");
      return;
    }
    const paidProvider = selectedProvider === "wan" || selectedProvider === "xpivot" || selectedProvider === "eva";
    // Server (/api/mode) decides real paid availability for this user.
    const paidMode = paidProvider && selectedEnabled;
    if (paidProvider && !paidMode) {
      setError("该真实模型暂未开放（内部测试中），未扣积分");
      return;
    }
    if (!paidMode && remaining <= 0) {
      setError(`今日免费次数已用完（每天 ${DAILY_LIMIT} 次），明天再来`);
      return;
    }
    setError(null);
    setVideoUrl(null);
    setProgress(0);
    setTaskId(null);
    setStatus("queued");
    setGenerating(true);

    const cameraSuffix =
      CAMERA_MOTIONS.find((c) => c.name === camera)?.suffix ?? "";
    const finalPrompt = (prompt.trim() + cameraSuffix).slice(0, 500);
    const form = new FormData();
    form.append("image", imageFile);
    form.append("prompt", finalPrompt);
    form.append("negativePrompt", negativePrompt.trim());
    form.append("duration", String(duration));
    form.append("aspect", aspect);
    form.append("model", modelId);
    form.append("resolution", resolution);
    form.append("mode", generateMode(selectedProvider, selectedEnabled));
    form.append("expectedCredits", String(paidMode?quote(modelId,duration,resolution):0));

    try {
      requestKey.current ||= crypto.randomUUID();
      const res = await fetch("/api/generate", { method: "POST", body: form,
        headers:{"Idempotency-Key":requestKey.current} });
      const data = (await res.json()) as { id?: string; error?: string };
      if(res.status<500) requestKey.current="";
      if (!res.ok || !data.id) {
        setGenerating(false);
        setError(data.error ?? "提交失败，请重试");
        return;
      }
      const respMode = (data as { mode?: string }).mode;
      if (data.id.startsWith("hw-") || data.id.startsWith("xp-") || respMode === "bailian" || respMode === "xpivot") {
        setTaskId(data.id);
        return;
      }
      // 提交成功才扣一次免费额度
      const used = readQuotaUsed() + 1;
      localStorage.setItem(
        QUOTA_KEY,
        JSON.stringify({ date: todayStr(), used }),
      );
      setQuotaUsed(used);
      setTaskId(data.id);
    } catch {
      setGenerating(false);
      setError("网络出错，请检查后重试");
    }
  }

  const statusText = generating && !taskId ? "正在提交任务…"
    : status === "queued" ? "已排队，等待生成…"
    : status === "processing" ? `生成中… ${progress}%`
    : status === "completed" ? "生成完成"
    : status === "failed" ? "生成失败，参数已保留，可重新生成"
    : !imageFile ? "请先上传图片" : "已就绪，点生成开始";
  const stepIndex = status === "completed" ? 3 : generating ? 2 : imageFile ? 1 : 0;

  const selectedModel = ALL_VIDEO_MODELS.find((m) => m.id === modelId);

  return (
    <main className="min-h-screen bg-[#0B0B0D] text-neutral-100">
      {/* 顶栏：项目名 / 模式 / 额度 / 账号（LibTV 式：左项目、右积分与头像） */}
      <header className="sticky top-0 z-40 flex h-14 items-center justify-between gap-2 border-b border-[#303034] bg-[#0B0B0D]/90 px-4 backdrop-blur md:h-16 md:px-6 lg:px-8">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#FFAA0A] text-lg font-black text-black">K</span>
          <div>
            <h1 className="truncate text-[15px] font-semibold leading-tight md:text-lg">未命名项目 · 图生视频</h1>
            <p className="hidden text-xs text-[#85858B] sm:block">多模型聚合创作台 · 兑换积分，未接支付</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className={`hidden rounded-full px-3 py-1 text-xs font-medium lg:inline-flex ${mode === "mock" ? "bg-[#FFAA0A]/20 text-amber-300" : "bg-emerald-500/20 text-emerald-300"}`}>
            {selectedEnabled
              ? `真实模式 · ${selectedModel?.name} · ${resolution} · ${quote(modelId, duration, resolution)}积分`
              : modelId.startsWith("xpivot-seedance25-")
                ? `${selectedModel?.name} · ${resolution} · 待开启 · 生成开关关闭 · ${quote(modelId, duration, resolution)}积分`
                : `${selectedModel?.name} · ${resolution} · 未开放 · ${quote(modelId, duration, resolution)}积分`}
          </span>
          <span className="hidden rounded-full bg-white/10 px-3 py-1 text-xs text-neutral-200 md:inline-flex">
            ⚡ 今日免费 {remaining} / {DAILY_LIMIT}
          </span>
          {user && <button type="button" onClick={async()=>{
            const code=window.prompt("输入一次性积分兑换码（1 元 = 10 积分）");
            if(!code) return;
            try {
              const res=await fetch("/api/credits",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({code})});
              const data=await res.json();
              if(!res.ok) return setToast({msg:data.error,kind:"error"});
              handleAuthChange((await (await fetch("/api/auth/me")).json()).user);
              setToast({msg:"兑换已确认",kind:"info"});
            } catch {setToast({msg:"请用相同兑换码重试",kind:"error"});}
          }}>兑换</button>}
          <AuthBar user={user} onAuthChange={handleAuthChange} />
        </div>
      </header>

      <nav aria-label="生成步骤" className="mx-auto flex max-w-[1120px] flex-wrap gap-2 px-4 pt-4 text-sm text-[#85858B] md:px-6 lg:px-8">
        {["上传图片","设置参数","生成视频","完成作品"].map((label,i)=>(
          <span key={label} className="kl-step" aria-current={i===stepIndex?"step":undefined}>{i+1}. {label}{i<3?" →":""}</span>))}
        <span className="ml-auto" role="status" aria-live="polite">{statusText}</span>
      </nav>
      {toast && <div role={toast.kind==="error"?"alert":"status"} aria-live="polite" className={`kl-toast fixed bottom-24 left-1/2 z-50 -translate-x-1/2 rounded-full px-5 py-3 text-sm font-medium shadow-2xl ${toast.kind==="error"?"bg-[#EF4444] text-white":"bg-[#22C55E] text-white"}`}>{toast.msg}</div>}
      {/* 中央画布区：点阵背景 + 图片节点 → 视频节点 */}
      <section
        className="relative px-4 py-4 md:px-6 md:py-8 lg:px-8"
        style={{ backgroundImage: "radial-gradient(circle, rgba(255,255,255,0.13) 1px, transparent 1px)", backgroundSize: "22px 22px" }}
      >
        <div className="mx-auto flex max-w-[1120px] flex-col items-stretch justify-center gap-3 md:flex-row md:items-center md:gap-16 lg:gap-20">
          {/* 图片节点 */}
          <div className="w-full shrink-0 rounded-2xl border border-[#303034] bg-[#171719] shadow-2xl md:w-[340px] lg:w-[360px]">
            <div className="flex items-center justify-between border-b border-[#303034] px-3 py-2 md:px-4 md:py-2.5">
              <span className="text-sm font-medium">🖼 图片节点</span>
              <span className="text-xs text-[#85858B]">首帧参考</span>
            </div>
            <div className="p-3 md:p-4">
              <div
                role="button" tabIndex={0}
                onClick={() => inputRef.current?.click()}
                onKeyDown={(e) => { if (e.key === "Enter") inputRef.current?.click(); }}
                onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => { e.preventDefault(); setDragOver(false); void pickFile(e.dataTransfer.files?.[0]); }}
                className={`flex min-h-40 cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-3 md:min-h-52 md:p-4 text-center transition ${dragOver ? "border-[#FFAA0A] bg-[#FFAA0A]/10" : "border-neutral-700 hover:border-neutral-500"}`}
              >
                {preview ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={preview} alt="上传的图片预览" className="max-h-56 rounded-lg md:max-h-72 object-contain" />
                ) : (
                  <>
                    <p className="text-3xl">＋</p>
                    <p className="mt-2 text-sm text-neutral-300">点击或拖放图片到画布</p>
                    <p className="mt-1 text-xs text-[#85858B]">JPG / PNG / WebP，上传前本地压缩到长边 1920px</p>
                  </>
                )}
                <input ref={inputRef} type="file" accept="image/*" className="hidden" onChange={(e) => void pickFile(e.target.files?.[0])} />
              </div>
              {imageFile && (
                <p className="mt-2 text-xs text-[#a7a7ad]">
                  已选：{imageFile.name}{imageDims ? ` · ${imageDims.w}×${imageDims.h}` : ""}（点击上方更换）{uploadNote ? ` · ${uploadNote}` : ""}
                  {imageDims && ((aspect === "9:16" && imageDims.w > imageDims.h) || (aspect === "16:9" && imageDims.h > imageDims.w)) ? (
                    <span className="text-amber-300"> · 提醒：图片方向与所选比例不一致，可能裁切</span>
                  ) : null}
                </p>
              )}
            </div>
          </div>

          {/* 连线箭头 */}
          <div className="flex items-center justify-center text-[#FFAA0A]">
            <span className="hidden text-3xl md:inline">⟶</span>
            <span className="text-lg leading-none md:hidden">↓</span>
          </div>

          {/* 视频节点 */}
          <div className="w-full shrink-0 rounded-2xl border border-[#303034] bg-[#171719] shadow-2xl md:w-[340px] lg:w-[360px]">
            <div className="flex items-center justify-between border-b border-[#303034] px-3 py-2 md:px-4 md:py-2.5">
              <span className="text-sm font-medium">🎬 视频节点</span>
              <span className="text-xs text-[#85858B]">{selectedModel?.name} · {duration}秒 · {aspect}</span>
            </div>
            <div className="p-3 md:p-4">
              {!taskId && !generating && (
                <div className="flex min-h-24 flex-col items-center justify-center rounded-xl bg-black/40 p-3 md:min-h-52 md:p-4 text-center">
                  <p className="text-3xl">▶</p>
                  <p className="mt-2 text-sm text-[#a7a7ad]">在下方生成面板写好提示词，点「生成」后成片出现在这里</p>
                  <a href="/canvas" className="mt-3 hidden min-h-11 items-center rounded-full bg-white/10 px-4 py-2 text-sm font-medium hover:bg-white/20 sm:inline-flex">打开无限画布工作流 →</a>
                </div>
              )}
              {taskId && status && status !== "completed" && (
                <div className="flex min-h-40 flex-col justify-center md:min-h-52">
                  <div className="hm-skeleton mb-3 h-28 w-full" aria-hidden="true" /><p className="text-sm text-neutral-300">{statusText}</p>
                  <div className="mt-3 h-3 overflow-hidden rounded-full bg-neutral-800" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
                    <div className="h-full bg-[#FFAA0A] transition-all" style={{ width: `${progress}%` }} />
                  </div>
                  <p className="mt-2 text-xs text-[#85858B]">
                    任务号：{taskId}{mode === "mock" ? " · 演示模式约 25 秒完成" : " · 真实生成通常 1-3 分钟，请勿关闭页面"}
                  </p>
                </div>
              )}
              {status === "completed" && videoUrl && (
                <div>
                  <p className="mb-3 text-sm text-emerald-300">生成完成</p>
                  <video src={videoUrl} controls loop playsInline className={`mx-auto w-full rounded-xl bg-black object-contain ${aspect === "9:16" ? "aspect-[9/16] max-w-60" : aspect === "3:4" ? "aspect-[3/4] max-w-80" : aspect === "1:1" ? "aspect-square max-w-96" : aspect === "4:3" ? "aspect-[4/3]" : aspect === "21:9" ? "aspect-[21/9]" : "aspect-video"}`} />
                  <a href={videoUrl} download={`图生视频-${(taskId ?? "").slice(0, 8)}.mp4`} className="mt-4 flex min-h-11 items-center justify-center rounded-xl bg-emerald-500 py-3 text-center font-semibold text-white hover:bg-emerald-400">下载视频</a>
                  {mode === "mock" && (
                    <p className="mt-3 text-xs leading-relaxed text-amber-300">示例视频提示：这段是公开示例视频，不是 AI 生成结果。</p>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
        <p className="mx-auto mt-5 hidden max-w-[1120px] text-center text-xs text-[#85858B] sm:block">画布式创作：图片节点 → 视频节点 · 更多节点编排去左侧「无限画布」</p>
      </section>

      {/* 底部生成面板（LibTV 式浮动控制坞） */}
      <section className="mx-auto w-full max-w-[1120px] px-4 md:px-6 lg:px-8">
        <div className="scroll-mb-24 rounded-3xl border border-[#303034] bg-[#171719] p-3 shadow-2xl sm:p-5">
          {/* VIDEO02 计费分类开关：按秒生成 / 按次生成，切换弹出不同模型界面 */}
          <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="视频计费方式">
            <span className="text-sm font-semibold text-neutral-200">视频项目</span>
            <div className="flex rounded-full border border-[#303034] bg-black/40 p-1">
              <button type="button" role="tab" aria-selected={billingMode === "second"} onClick={() => switchBilling("second")}
                className={`min-h-11 rounded-full px-4 py-2 text-sm transition ${billingMode === "second" ? "bg-[#FFAA0A] font-semibold text-black" : "text-neutral-300 hover:text-white"}`}>按秒生成 · {modelsForBilling("second").length} 个</button>
              <button type="button" role="tab" aria-selected={billingMode === "request"} onClick={() => switchBilling("request")}
                className={`min-h-11 rounded-full px-4 py-2 text-sm transition ${billingMode === "request" ? "bg-[#FFAA0A] font-semibold text-black" : "text-neutral-300 hover:text-white"}`}>按次生成 · {modelsForBilling("request").length} 个</button>
            </div>
            <span className="text-xs text-[#85858B]">{billingMode === "second" ? "按秒计费：时长越长积分越多，短片更划算" : "按次计费：一条固定价，时长不加价，长片更划算"}</span>
          </div>
          {billingMode === "request" && (<>
          <div className="mt-3 -mx-3 flex flex-nowrap gap-2 overflow-x-auto px-3 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0">
            {VIDEO_MODELS.map((m) => (
              <button key={m.id} type="button" onClick={() => {setModelId(m.id); setResolution(defaultResolution(m.id)); setDuration((d) => Math.min(m.maxDurationSec, Math.max(m.minDuration, d))); if (!m.aspects.includes(aspect)) setAspect("9:16");}}
                className={`min-h-11 shrink-0 rounded-full border px-3.5 py-2 text-sm transition ${modelId === m.id ? "border-[#FFAA0A] bg-[#3a2a08] font-semibold text-amber-100" : "border-[#303034] bg-white/5 text-[#85858B] hover:border-white/30 hover:text-neutral-200"}`}>
                {m.name}{m.badge ? ` · ${m.badge}` : ""}{modelEnabled[m.id] ? " · 已开放" : m.id.startsWith("xpivot-seedance25-") ? " · 待开启" : " · 未开放"} · {quote(m.id, 5)}积分/次
              </button>
            ))}
          </div>
          </>)}
          {billingMode === "second" && (
          <div className="mt-3 border-t border-[#303034] pt-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-neutral-200">EVA API 视频项目（按秒 · 54 个）</span>
              {["全部","Seedance","Muse","海螺H3","HappyWan/Wan","其他"].map((f) => (
                <button key={f} type="button" onClick={() => setEvaFamily(f)}
                  className={`min-h-11 rounded-full px-3 py-2 text-sm ${evaFamily === f ? "bg-[#FFAA0A] text-black font-semibold" : "bg-white/5 text-neutral-300 hover:bg-white/10"}`}>{f}</button>
              ))}
              <span className="text-xs text-[#85858B]">售价积分已标注 · 1 元 = 10 积分</span>
            </div>
            <div className="mt-2 grid max-h-56 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3">
              {EVA_MODELS.filter((m) => evaFamily === "全部" || m.family === evaFamily).map((m) => (
                <button key={m.id} type="button" onClick={() => { setModelId(m.id); setDuration((d) => Math.min(m.maxDurationSec, Math.max(m.minDuration, d))); setResolution(m.resolutions?.includes("720P") ? "720P" : (m.resolutions?.[0] ?? "720P")); if (!m.aspects.includes(aspect)) setAspect("9:16"); }}
                  className={`min-h-11 rounded-2xl border px-3 py-2 text-left text-sm transition ${modelId === m.id ? "border-[#FFAA0A] bg-[#3a2a08] text-amber-100" : "border-[#303034] bg-white/5 text-neutral-300 hover:border-white/30"}`}>
                  <span className="font-medium">{m.name}</span>
                  <span className="block text-xs text-[#85858B]">{m.resolutions?.join("/")} · {m.maxDuration} · 约{m.credits5s}积分/5秒 · {modelEnabled[m.id] ? "已开放" : "待开启"}</span>
                </button>
              ))}
            </div>
          </div>
          )}
          {billingMode === "request" && (
          <div className="mt-3 border-t border-[#303034] pt-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-neutral-200">EVA API 视频项目（按次 · 42 个）</span>
              {["全部","Seedance","Muse","MiniMax","HappyWan","其他"].map((f) => (
                <button key={f} type="button" onClick={() => setEvaReqFamily(f)}
                  className={`min-h-11 rounded-full px-3 py-2 text-sm ${evaReqFamily === f ? "bg-[#FFAA0A] text-black font-semibold" : "bg-white/5 text-neutral-300 hover:bg-white/10"}`}>{f}</button>
              ))}
              <span className="text-xs text-[#85858B]">售价积分/条已标注 · 1 元 = 10 积分</span>
            </div>
            <div className="mt-2 grid max-h-56 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3">
              {EVA_REQUEST_MODELS.filter((m) => evaReqFamily === "全部" || m.family === evaReqFamily || (evaReqFamily === "其他" && !["Seedance","Muse","MiniMax","HappyWan"].includes(m.family ?? ""))).map((m) => (
                <button key={m.id} type="button" onClick={() => { setModelId(m.id); setDuration((d) => Math.min(m.maxDurationSec, Math.max(m.minDuration, d))); setResolution(m.resolutions?.includes("720P") ? "720P" : (m.resolutions?.[0] ?? "720P")); if (!m.aspects.includes(aspect)) setAspect("9:16"); }}
                  className={`min-h-11 rounded-2xl border px-3 py-2 text-left text-sm transition ${modelId === m.id ? "border-[#FFAA0A] bg-[#3a2a08] text-amber-100" : "border-[#303034] bg-white/5 text-neutral-300 hover:border-white/30"}`}>
                  <span className="font-medium">{m.name}</span>
                  <span className="block text-xs text-[#85858B]">{m.resolutions?.join("/")} · {m.maxDuration} · {m.credits5s}积分/条起 · {modelEnabled[m.id] ? "已开放" : "待开启"}</span>
                </button>
              ))}
            </div>
          </div>
          )}
          <p className="mt-2 text-xs text-[#85858B]">{selectedModel?.desc} · {selectedModel?.maxDuration} · {(selectedEnabled)?"先冻结积分，成功扣除，异常待核查":"该线路待开启，不扣积分"}</p>

          <textarea
            id="prompt-input" value={prompt} onChange={(e) => setPrompt(e.target.value)}
            maxLength={500} rows={3}
            placeholder="描述画面怎么动：例如 女孩在夜景阳台上轻轻转身，长发飘起，镜头缓慢推进"
            className="mt-3 h-[112px] w-full resize-none rounded-2xl border border-[#303034] bg-black/40 p-3.5 text-base leading-relaxed outline-none focus:border-[#FFAA0A] md:mt-4 md:h-[104px] md:text-sm"
          />
          <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
            <div className="-mx-3 flex flex-nowrap items-center gap-2 overflow-x-auto px-3 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0">
              {PROMPT_PRESETS.map((group) => (
                <span key={group.category} className="flex shrink-0 flex-nowrap items-center gap-1.5 sm:flex-wrap">
                  <span className="text-xs text-[#85858B]">{group.category}</span>
                  {group.presets.map((preset) => (
                    <button key={preset.name} type="button" title={preset.prompt}
                      onClick={() => { setPrompt(preset.prompt); setError(null); }}
                      className="min-h-11 shrink-0 rounded-full bg-white/5 px-3 py-2 text-sm text-neutral-200 hover:bg-white/15 hover:text-white">
                      {preset.name}
                    </button>
                  ))}
                </span>
              ))}
            </div>
            <span className="text-xs text-[#85858B]">{prompt.length} / 500</span>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            {(selectedModel?.maxDurationSec ?? 5) > 5 ? (<>
              <span className="text-sm text-neutral-300">时长 <b className="text-amber-200">{duration} 秒</b></span>
              <input type="range" min={selectedModel?.minDuration ?? 4} max={selectedModel?.maxDurationSec ?? 30} step={1} value={duration} aria-label="视频时长（秒）"
                onChange={(e) => setDuration(Number(e.target.value))}
                className="h-11 w-44 accent-[#FFAA0A]" />
              {DURATION_PRESETS.filter((d) => d >= (selectedModel?.minDuration ?? 4) && d <= (selectedModel?.maxDurationSec ?? 30)).map((d) => (
                <button key={d} type="button" onClick={() => setDuration(d)}
                  className={`min-h-11 rounded-full px-3.5 py-2 text-sm ${duration === d ? "bg-[#FFAA0A] text-black font-semibold" : "bg-white/5 text-neutral-300 hover:bg-white/10"}`}>{d} 秒</button>
              ))}
              <span className="text-xs text-[#85858B]">{selectedProvider === "eva" ? (selectedModel?.billing === "request" ? `${selectedModel?.minDuration}–${selectedModel?.maxDurationSec} 秒 · 按次计费时长不加价 · 本次 ${quote(modelId, duration, resolution)} 积分` : `${selectedModel?.minDuration}–${selectedModel?.maxDurationSec} 秒 · 按秒计费 · 本次约 ${quote(modelId, duration, resolution)} 积分`) : "4–30 秒任意整数 · 按次计费，时长不加价"}</span>
            </>) : (
              <span className="min-h-11 rounded-full bg-[#FFAA0A] px-4 py-2.5 text-sm font-semibold text-black">固定 5 秒</span>
            )}
            <span className="text-sm text-neutral-300">清晰度</span>
            {resolutionOptions(modelId, duration).map((o) => (
              <button key={o.resolution} type="button" disabled={!o.enabled}
                title={o.enabled ? `${o.resolution} · ${o.credits}积分` : `${o.resolution} 未接入/不支持`}
                onClick={() => { setModelId(o.modelId); setResolution(o.resolution); }}
                className={`min-h-11 rounded-full px-4 py-2 text-sm ${!o.enabled ? "cursor-not-allowed bg-white/5 text-neutral-600 line-through" : resolution === o.resolution ? "bg-emerald-500 text-black font-semibold" : "bg-white/5 text-neutral-300 hover:bg-white/10"}`}>{o.resolution}{o.enabled ? ` · ${o.credits}积分` : ""}</button>
            ))}
            {(selectedModel?.aspects ?? ["9:16", "16:9"]).map((a) => (
              <button key={a} type="button" onClick={() => setAspect(a)}
                className={`min-h-11 rounded-full px-4 py-2 text-sm ${aspect === a ? "bg-[#FFAA0A] text-black font-semibold" : "bg-white/5 text-neutral-300 hover:bg-white/10"}`}>{a === "adaptive" ? ASPECT_LABELS[a] : `${a} ${ASPECT_LABELS[a] ?? ""}`}</button>
            ))}
            <span className="mx-1 hidden text-neutral-700 sm:inline">|</span>
            {CAMERA_MOTIONS.map((c) => (
              <button key={c.name} type="button" onClick={() => setCamera(c.name)}
                className={`min-h-11 rounded-full px-3 py-2 text-sm ${camera === c.name ? "border border-[#FFAA0A] bg-[#3a2a08] text-amber-100 font-semibold" : "bg-white/5 text-neutral-300 hover:bg-white/10"}`}>{c.name}</button>
            ))}
          </div>

          <label className="mt-4 block text-xs text-[#a7a7ad]">
            负面提示词（不想出现的画面）
            <input value={negativePrompt} onChange={(e) => setNegativePrompt(e.target.value)} maxLength={200}
              className="mt-1 w-full rounded-xl border border-[#303034] min-h-11 bg-black/40 p-3 text-base outline-none focus:border-[#FFAA0A]" />
          </label>

          <div className="sticky bottom-[calc(68px+env(safe-area-inset-bottom))] z-30 mt-4 flex flex-wrap items-center gap-3 rounded-full bg-[#171719]/90 p-1 backdrop-blur sm:static sm:bg-transparent sm:p-0 md:mt-5 md:gap-4">
            <button type="button" onClick={handleGenerate} aria-busy={generating} disabled={generating || !selectedEnabled}
              className={`h-12 w-full rounded-full bg-[#FFAA0A] ${status==="completed"?"kl-success":status==="failed"?"kl-error":""} px-10 text-sm font-semibold text-black shadow-[0_8px_24px_rgba(255,170,10,0.25)] transition hover:bg-[#ffb52e] sm:w-auto disabled:cursor-not-allowed disabled:bg-neutral-700 disabled:text-[#a7a7ad]`}>
              {generating ? "生成中…" : (!selectedEnabled && remaining <= 0) ? "今日免费次数已用完" : !selectedEnabled?`待开启 · ${resolution} · ${quote(modelId, duration, resolution)}积分`:`✦ 真实生成 · ${resolution} · ${quote(modelId, duration, resolution)}积分`}
            </button>
            <p className="hidden text-xs text-[#85858B] sm:block">{selectedEnabled?"1 元 = 10 积分":"本次消耗 1 次免费次数 · 返回示例视频"}</p>
          </div>
          {error && <p className="mt-3 rounded-lg bg-red-500/15 px-3 py-2 text-sm text-red-300">{error}</p>}
        </div>
      </section>


      {/* 创作精选：热门提示词网格 */}
      <section className="mx-auto max-w-[1120px] px-4 py-10 md:px-6 lg:px-8">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
          <h2 className="text-lg font-semibold">创作精选 · 热门提示词</h2>
          <p className="max-w-2xl text-xs leading-5 text-[#85858B]">
            提示词来源 <a href={HOT_PROMPTS_SOURCE.url} target="_blank" rel="noreferrer" className="text-[#FFAA0A] hover:underline">GitHub {HOT_PROMPTS_SOURCE.name}</a>
            （整理材料 CC BY 4.0，署名 <a href="https://apimodels.app" target="_blank" rel="noreferrer" className="text-[#FFAA0A] hover:underline">{HOT_PROMPTS_SOURCE.credit}</a>）；
            每条提示词与封面版权归原作者，本站仅作演示索引，商用请先点「原帖」核对并联系原作者 · 点卡片填入生成面板
          </p>
        </div>
        <div className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-2 sm:mx-0 sm:grid sm:grid-cols-2 sm:overflow-visible sm:px-0 md:grid-cols-2 lg:grid-cols-4">
          {hotPrompts.map((item) => (
            <article key={`${item.rank}-${item.code}`} role="button" tabIndex={0} title="点击填入生成面板"
              onClick={() => applyHotPrompt(item)}
              onKeyDown={(e) => { if (e.key === "Enter") applyHotPrompt(item); }}
              className="w-40 shrink-0 cursor-pointer snap-start overflow-hidden rounded-2xl border border-[#303034] bg-[#171719] transition hover:border-[#FFAA0A]/60 sm:w-auto">
              <div className="relative">
                {item.posterUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={item.posterUrl} alt={item.title} loading="lazy" decoding="async" className="aspect-[4/5] w-full object-cover" />
                ) : (
                  <div className="flex aspect-[4/5] w-full items-center justify-center bg-neutral-800 text-3xl">🎬</div>
                )}
                <span className="absolute left-2 top-2 rounded-full bg-black/70 px-2 py-0.5 text-xs font-bold text-amber-300">#{item.rank}</span>
                <span className="absolute bottom-2 right-2 rounded-full bg-black/70 px-2 py-0.5 text-[11px] text-neutral-200">{item.duration}秒 · {item.aspect}</span>
              </div>
              <div className="space-y-1 p-3">
                <h3 className="line-clamp-2 min-h-10 text-sm font-medium leading-5">{item.title}</h3>
                <p className="text-xs text-[#a7a7ad]">{item.category} · {item.code}</p>
                <p className="flex items-center justify-between text-xs text-[#85858B]">
                  <span className="truncate">作者 {item.author || "未知"}</span>
                  <span>{item.uses.toLocaleString()} 次使用</span>
                </p>
                {item.sourceUrl && (
                  <a href={item.sourceUrl} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="inline-flex min-h-11 items-center text-sm text-[#FFAA0A] hover:underline">原帖 ↗</a>
                )}
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* 历史记录 */}
      <section className="mx-auto max-w-[1120px] px-4 pb-10 md:px-6 lg:px-8">
        <div className="rounded-3xl border border-[#303034] bg-[#171719] p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 id="my-projects" className="scroll-mt-20 text-lg font-semibold">{user ? "我的项目 · 生成记录（云端保存）" : "我的项目 · 最近生成（本浏览器）"}</h2>
            {!user && history.length > 0 && (
              <button type="button" onClick={() => { setHistory([]); localStorage.removeItem(HISTORY_KEY); }} className="text-xs text-[#a7a7ad] hover:text-red-300">清空记录</button>
            )}
          </div>
          {history.length === 0 ? (
            <p className="text-sm text-[#a7a7ad]">{user ? "暂无云端记录，生成完成后保存在这里，换设备登录也能看。" : "暂无记录。登录账号后记录保存在云端，换设备也能看。"}</p>
          ) : (
            <ul className="space-y-3">
              {history.map((item) => (
                <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-black/30 px-4 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm">{item.prompt}</p>
                    <p className="mt-1 text-xs text-[#85858B]">
                      {item.duration} 秒 · {item.aspect} · {item.mode === "mock" ? "演示" : item.mode}
                      {item.expiresAt && <span>下载到期 {new Date(item.expiresAt*1000).toLocaleString("zh-CN")} {!item.videoUrl && "（已过期）"} · </span>}
                      {item.status==="unknown"?"待核查":item.status && item.status !== "completed" ? ` · ${item.status === "failed" ? "失败" : "生成中"}` : ""} · {new Date(item.createdAt).toLocaleString("zh-CN")}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    <button type="button" onClick={() => { setPrompt(item.prompt); window.scrollTo({ top: 0, behavior: "smooth" }); }} className="inline-flex min-h-11 items-center rounded-full bg-white/10 px-3 py-2 text-sm hover:bg-white/20">复用提示词</button>
                    <button type="button" onClick={async () => { try { await navigator.clipboard.writeText(item.prompt); setCopiedId(item.id); } catch {} }} className="inline-flex min-h-11 items-center rounded-full bg-white/10 px-3 py-2 text-sm hover:bg-white/20">{copiedId === item.id ? "已复制" : "复制提示词"}</button>
                    {item.videoUrl && <a href={item.videoUrl} download={`图生视频-${item.id.slice(0, 8)}.mp4`} className="inline-flex min-h-11 items-center rounded-full bg-white/10 px-3 py-2 text-sm hover:bg-white/20">下载</a>}
                    {!user && (
                      <button type="button" onClick={() => setHistory((old) => { const next = old.filter((h) => h.id !== item.id); localStorage.setItem(HISTORY_KEY, JSON.stringify(next)); return next; })} className="inline-flex min-h-11 items-center rounded-full bg-white/10 px-3 py-2 text-sm hover:bg-red-500/40">删除</button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
          <details className="mt-5">
            <summary className="cursor-pointer text-sm text-neutral-300">怎么写效果更好</summary>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-relaxed text-[#a7a7ad]">
              {PROMPT_TIPS.map((tip) => <li key={tip}>{tip}</li>)}
            </ul>
          </details>
        </div>
        <footer className="mt-6 text-center text-xs leading-relaxed text-neutral-600">
          Seedance 2.5 720P · 90积分/次 · 1080P 126 · 2K 144 · 4K 180积分/次 · 1 元 = 10 积分 · 未接在线支付
        </footer>
      </section>
    </main>
  );
}

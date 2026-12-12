// 首页：免费版图生视频
// 功能：上传图片（点选 / 拖放）→ 写提示词 → 选时长 5s/10s、比例 9:16/16:9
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
import { VIDEO_MODELS, videoCredits } from "@/lib/models";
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
  status?: string;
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

export default function Home() {
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [prompt, setPrompt] = useState(() =>
    typeof window === "undefined" ? "" : (new URLSearchParams(window.location.search).get("prompt") ?? localStorage.getItem("assistant-prompt") ?? ""));
  const [negativePrompt, setNegativePrompt] = useState(DEFAULT_NEGATIVE_PROMPT);
  const [camera, setCamera] = useState(CAMERA_MOTIONS[1].name);
  const [imageDims, setImageDims] = useState<{ w: number; h: number } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [duration, setDuration] = useState<5 | 10>(5);
  const [aspect, setAspect] = useState<"9:16" | "16:9">("9:16");
  const [modelId, setModelId] = useState("seedance-2.5");
  const [providers, setProviders] = useState<{seedance:boolean;kling:boolean;wan:boolean}>({seedance:false,kling:false,wan:false});
  const selectedProvider = VIDEO_MODELS.find(m=>m.id===modelId)?.provider ?? "seedance";
  const mode: "mock" | "kling" | "seedance" = providers[selectedProvider] && selectedProvider!=="wan" ? selectedProvider : "mock";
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
  const [hotPrompts, setHotPrompts] = useState<HotPrompt[]>(HOT_PROMPTS_FALLBACK);
  const [user, setUser] = useState<AuthUserInfo | null>(null);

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
      .then((d: { mode?: "mock" | "kling"; label?: string; providers?: {seedance:boolean;kling:boolean;wan:boolean} }) => {
        if (d.providers) setProviders(d.providers);
      })
      .catch(() => {});
  }, []);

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
    setDuration(item.duration === 5 ? 5 : 10);
    setAspect(item.aspect === "16:9" ? "16:9" : "9:16");
    if (item.modelId) setModelId(item.modelId);
    setError(null);
    document
      .getElementById("prompt-input")
      ?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  const pickFile = useCallback((file: File | undefined | null) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setError("请选择一张图片（JPG / PNG / WebP）");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError("图片不能超过 10MB");
      return;
    }
    setError(null);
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
          status?: TaskStatus;
          progress?: number;
          videoUrl?: string | null;
          error?: string | null;
          prompt?: string;
          duration?: number;
          aspect?: string;
          mode?: string;
          createdAt?: string;
        };
        if (data.status) setStatus(data.status);
        if (typeof data.progress === "number") setProgress(data.progress);
        if (data.status === "completed") {
          setGenerating(false);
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
          setGenerating(false);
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
    if (remaining <= 0) {
      setError(`今日免费次数已用完（每天 ${DAILY_LIMIT} 次），明天再来`);
      return;
    }
    setError(null);
    setVideoUrl(null);
    setProgress(0);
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

    try {
      const res = await fetch("/api/generate", { method: "POST", body: form });
      const data = (await res.json()) as { id?: string; error?: string };
      if (!res.ok || !data.id) {
        setGenerating(false);
        setError(data.error ?? "提交失败，请重试");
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

  const statusText =
    status === "queued"
      ? "已排队，正在提交…"
      : status === "processing"
        ? `生成中… ${progress}%`
        : status === "completed"
          ? "生成完成"
          : status === "failed"
            ? "生成失败"
            : "";

  return (
    <main className="min-h-screen bg-[#12100d] text-neutral-100">
      <div className="mx-auto max-w-5xl px-4 py-8">
        {/* 顶栏 */}
        <header className="mb-8 flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs tracking-[0.3em] text-amber-400">VIDEO / 生成</p>
            <h1 className="mt-1 text-3xl font-bold">让画面动起来</h1>
            <p className="mt-1 text-sm text-neutral-400">
              多模型聚合创作台：选模型、传图片、写提示词，生成短视频 · 演示定价，未接支付
            </p>
            <a
              href="/canvas"
              className="mt-3 inline-block rounded-full bg-amber-500 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-400"
            >
              打开无限画布 →
            </a>
          </div>
          <div className="flex flex-col items-end gap-2">
            <AuthBar user={user} onAuthChange={handleAuthChange} />
            <span
              className={`rounded-full px-3 py-1 text-xs font-medium ${
                mode === "mock"
                  ? "bg-amber-500/20 text-amber-300"
                  : "bg-emerald-500/20 text-emerald-300"
              }`}
            >
              {providers[VIDEO_MODELS.find(m=>m.id===modelId)?.provider ?? "seedance"]
                ? `真实模式 · ${VIDEO_MODELS.find(m=>m.id===modelId)?.name}`
                : `演示模式 · ${VIDEO_MODELS.find(m=>m.id===modelId)?.name}（未接密钥，返回示例视频）`}
            </span>
            <span className="rounded-full bg-neutral-800 px-3 py-1 text-xs text-neutral-300">
              今日剩余免费次数：{remaining} / {DAILY_LIMIT}
            </span>
          </div>
        </header>

        {/* 热门提示词栏：内容来自 GitHub apimodels/muse-video-prompts，保留作者与原帖 */}
        <section className="mb-6">
          <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
            <h2 className="text-lg font-semibold">🔥 热门提示词</h2>
            <p className="text-xs text-neutral-500">
              来源{" "}
              <a
                href={HOT_PROMPTS_SOURCE.url}
                target="_blank"
                rel="noreferrer"
                className="text-amber-400 hover:underline"
              >
                GitHub {HOT_PROMPTS_SOURCE.name}
              </a>
              （{HOT_PROMPTS_SOURCE.credit}），提示词归原作者，商用前请核对原帖
            </p>
          </div>
          <div className="flex gap-3 overflow-x-auto pb-2">
            {hotPrompts.map((item) => (
              <article
                key={`${item.rank}-${item.code}`}
                role="button"
                tabIndex={0}
                title="点击填入生成表单"
                onClick={() => applyHotPrompt(item)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") applyHotPrompt(item);
                }}
                className="w-44 shrink-0 cursor-pointer overflow-hidden rounded-2xl border border-white/10 bg-[#1a1712] transition hover:border-amber-400/60"
              >
                <div className="relative">
                  {item.posterUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={item.posterUrl}
                      alt={item.title}
                      loading="lazy"
                      decoding="async"
                      className="h-28 w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-28 w-full items-center justify-center bg-neutral-800 text-2xl">🎬</div>
                  )}
                  <span className="absolute left-2 top-2 rounded-full bg-black/70 px-2 py-0.5 text-xs font-bold text-amber-300">
                    #{item.rank}
                  </span>
                  <span className="absolute bottom-2 right-2 rounded-full bg-black/70 px-2 py-0.5 text-[11px] text-neutral-200">
                    {item.duration}秒 · {item.aspect}
                  </span>
                </div>
                <div className="space-y-1 p-3">
                  <h3 className="line-clamp-2 min-h-10 text-sm font-medium leading-5">{item.title}</h3>
                  <p className="text-xs text-neutral-400">
                    {item.category} · {item.code}
                  </p>
                  <p className="flex items-center justify-between text-xs text-neutral-500">
                    <span className="truncate">{item.author}</span>
                    <span>{item.uses.toLocaleString()} 次使用</span>
                  </p>
                  {item.sourceUrl && (
                    <a
                      href={item.sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className="inline-block text-xs text-amber-400 hover:underline"
                    >
                      原帖 ↗
                    </a>
                  )}
                </div>
              </article>
            ))}
          </div>
          <p className="text-xs text-neutral-500">点卡片把提示词、时长和比例填入下方表单，再上传图片即可生成。</p>
        </section>

        <div className="grid gap-6 md:grid-cols-2">
          {/* 左：输入区 */}
          <section className="rounded-2xl border border-white/10 bg-[#1a1712] p-5">
            <h2 className="mb-1 font-semibold">选择模型</h2>
            <p className="mb-3 text-xs text-neutral-500">积分⚡为演示标价，未接支付不扣费；真实成本以各官方控制台为准。</p>
            <div className="space-y-2">
              {VIDEO_MODELS.map(m=>(
                <button key={m.id} type="button" onClick={()=>setModelId(m.id)}
                  className={`w-full rounded-xl border p-3 text-left transition ${modelId===m.id?"border-amber-400 bg-amber-400/10":"border-white/10 bg-neutral-900 hover:border-white/30"}`}>
                  <span className="flex items-center justify-between">
                    <span className="font-medium">{m.name}{m.badge?` · ${m.badge}`:""}{providers[m.provider]?" · 已接通":""}</span>
                    <span className="text-amber-400">{videoCredits(m.id,duration)} ⚡/{duration}秒</span>
                  </span>
                  <span className="mt-1 block text-xs text-neutral-400">{m.desc} · {m.maxDuration}</span>
                </button>))}
            </div>
            <h2 className="mb-3 mt-6 font-semibold">1. 上传图片</h2>
            <div
              role="button"
              tabIndex={0}
              onClick={() => inputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === "Enter") inputRef.current?.click();
              }}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                pickFile(e.dataTransfer.files?.[0]);
              }}
              className={`flex min-h-44 cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-4 text-center transition ${
                dragOver
                  ? "border-indigo-400 bg-amber-500/10"
                  : "border-neutral-700 hover:border-neutral-500"
              }`}
            >
              {preview ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={preview}
                  alt="上传的图片预览"
                  className="max-h-64 rounded-lg object-contain"
                />
              ) : (
                <>
                  <p className="text-neutral-300">点击选择图片，或拖放到这里</p>
                  <p className="mt-1 text-xs text-neutral-500">
                    JPG / PNG / WebP，10MB 以内
                  </p>
                </>
              )}
              <input
                ref={inputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => pickFile(e.target.files?.[0])}
              />
            </div>
            {imageFile && (
              <p className="mt-2 text-xs text-neutral-400">
                已选：{imageFile.name}
                {imageDims ? ` · ${imageDims.w}×${imageDims.h}` : ""}
                （点击上方区域可更换）
                {imageDims &&
                ((aspect === "9:16" && imageDims.w > imageDims.h) ||
                  (aspect === "16:9" && imageDims.h > imageDims.w)) ? (
                  <span className="text-amber-300">
                    {" "}· 提醒：图片方向与所选比例不一致，生成时可能裁切画面
                  </span>
                ) : null}
              </p>
            )}

            <h2 className="mb-3 mt-6 font-semibold">2. 画面描述</h2>
            <textarea
              id="prompt-input"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              maxLength={500}
              rows={4}
              placeholder="例如：女孩在夜景阳台上轻轻转身，长发飘起，镜头缓慢推进"
              className="w-full resize-none rounded-xl border border-neutral-700 bg-neutral-800 p-3 text-sm outline-none focus:border-amber-400"
            />
            <p className="mt-1 text-right text-xs text-neutral-500">
              {prompt.length} / 500
            </p>
            <div className="mt-2 space-y-2">
              {PROMPT_PRESETS.map((group) => (
                <div key={group.category} className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-neutral-500">{group.category}</span>
                  {group.presets.map((preset) => (
                    <button
                      key={preset.name}
                      type="button"
                      title={preset.prompt}
                      onClick={() => { setPrompt(preset.prompt); setError(null); }}
                      className="rounded-full bg-neutral-800 px-3 py-1.5 text-xs text-neutral-200 hover:bg-amber-500 hover:text-white"
                    >
                      {preset.name}
                    </button>
                  ))}
                </div>
              ))}
              <p className="text-xs text-neutral-500">点预设填入提示词，可再自己改。</p>
            </div>
            <label className="mt-4 block text-xs text-neutral-400">
              负面提示词（不想出现的画面，真实模式时发送给可灵）
              <input
                value={negativePrompt}
                onChange={(e) => setNegativePrompt(e.target.value)}
                maxLength={200}
                className="mt-1 w-full rounded-xl border border-neutral-700 bg-neutral-800 p-3 text-sm outline-none focus:border-amber-400"
              />
            </label>

            <h2 className="mb-3 mt-6 font-semibold">3. 时长与比例</h2>
            <div className="flex flex-wrap gap-2">
              {([5, 10] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDuration(d)}
                  className={`rounded-full px-4 py-2 text-sm ${
                    duration === d
                      ? "bg-amber-500 text-white"
                      : "bg-neutral-800 text-neutral-300 hover:bg-neutral-700"
                  }`}
                >
                  {d} 秒
                </button>
              ))}
              <span className="mx-1 text-neutral-700">|</span>
              {(["9:16", "16:9"] as const).map((a) => (
                <button
                  key={a}
                  type="button"
                  onClick={() => setAspect(a)}
                  className={`rounded-full px-4 py-2 text-sm ${
                    aspect === a
                      ? "bg-amber-500 text-white"
                      : "bg-neutral-800 text-neutral-300 hover:bg-neutral-700"
                  }`}
                >
                  {a} {a === "9:16" ? "竖屏" : "横屏"}
                </button>
              ))}
            </div>

            <h2 className="mb-3 mt-6 font-semibold">4. 运镜</h2>
            <div className="flex flex-wrap gap-2">
              {CAMERA_MOTIONS.map((c) => (
                <button
                  key={c.name}
                  type="button"
                  onClick={() => setCamera(c.name)}
                  className={`rounded-full px-3 py-2 text-sm ${
                    camera === c.name
                      ? "bg-amber-500 text-white"
                      : "bg-neutral-800 text-neutral-300 hover:bg-neutral-700"
                  }`}
                >
                  {c.name}
                </button>
              ))}
            </div>
            <p className="mt-3 text-xs text-neutral-500">
              {`本次演示标价 ${videoCredits(modelId,duration)} ⚡（未接支付不扣费）。未接对应模型密钥时为演示模式，返回示例视频；接通后按官方 API 成本计费。`}
              {" "}本次将消耗 1 次免费次数。
            </p>

            <button
              type="button"
              onClick={handleGenerate}
              disabled={generating || remaining <= 0}
              className="mt-6 w-full rounded-xl bg-amber-500 py-3 font-semibold text-white transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:bg-neutral-700 disabled:text-neutral-400"
            >
              {generating
                ? "生成中…"
                : remaining <= 0
                  ? "今日免费次数已用完"
                  : "生成视频"}
            </button>
            {error && (
              <p className="mt-3 rounded-lg bg-red-500/15 px-3 py-2 text-sm text-red-300">
                {error}
              </p>
            )}
          </section>

          {/* 右：结果区 */}
          <section className="rounded-2xl bg-[#1a1712] p-5">
            <h2 className="mb-3 font-semibold">生成结果</h2>
            {!taskId && !generating && (
              <p className="text-sm text-neutral-400">
                还没有生成任务。上传图片、写好描述后点「生成视频」，这里会显示进度和成片。
              </p>
            )}
            {taskId && status && status !== "completed" && (
              <div>
                <p className="text-sm text-neutral-300">{statusText}</p>
                <div className="mt-3 h-3 overflow-hidden rounded-full bg-neutral-800">
                  <div
                    className="h-full bg-amber-500 transition-all"
                    style={{ width: `${progress}%` }}
                  />
                </div>
                <p className="mt-2 text-xs text-neutral-500">
                  任务号：{taskId}
                  {mode === "mock" ? " · 演示模式约 25 秒完成" : " · 真实生成通常需要 1-3 分钟，请勿关闭页面"}
                </p>
              </div>
            )}
            {status === "completed" && videoUrl && (
              <div>
                <p className="mb-3 text-sm text-emerald-300">生成完成</p>
                <video
                  src={videoUrl}
                  controls
                  loop
                  playsInline
                  className={`mx-auto w-full rounded-xl bg-black ${
                    aspect === "9:16" ? "max-w-60" : ""
                  }`}
                />
                <a
                  href={videoUrl}
                  download={`图生视频-${(taskId ?? "").slice(0, 8)}.mp4`}
                  className="mt-4 block rounded-xl bg-emerald-500 py-3 text-center font-semibold text-white hover:bg-emerald-400"
                >
                  下载视频
                </a>
                {mode === "mock" && (
                  <p className="mt-3 text-xs leading-relaxed text-amber-300">
                    演示模式提示：这段是本地公开示例视频，不是 AI 生成的。
                    配置 Seedance / Kling 密钥后，这里会显示真实生成的视频。
                  </p>
                )}
              </div>
            )}
          </section>
        </div>

        <section className="mt-6 rounded-2xl bg-[#1a1712] p-5">
          <h2 className="mb-3 font-semibold">怎么写效果更好</h2>
          <ul className="list-disc space-y-1 pl-5 text-sm leading-relaxed text-neutral-300">
            {PROMPT_TIPS.map((tip) => <li key={tip}>{tip}</li>)}
          </ul>
        </section>

        {/* 历史记录 */}
        <section className="mt-6 rounded-2xl bg-[#1a1712] p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-semibold">
              {user ? "我的生成记录（云端保存，跨设备）" : "最近生成（保存在本浏览器）"}
            </h2>
            {!user && history.length > 0 && (
              <button type="button" onClick={() => { setHistory([]); localStorage.removeItem(HISTORY_KEY); }}
                className="text-xs text-neutral-400 hover:text-red-300">清空记录</button>
            )}
          </div>
          {history.length === 0 ? (
            <p className="text-sm text-neutral-400">
              {user ? "暂无云端记录，生成完成后会保存在这里，换设备登录也能看到。" : "暂无记录，生成完成后会显示在这里。登录账号后记录保存在云端，换设备也能看。"}
            </p>
          ) : (
            <ul className="space-y-3">
              {history.map((item) => (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-neutral-800 px-4 py-3"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm">{item.prompt}</p>
                    <p className="mt-1 text-xs text-neutral-500">
                      {item.duration} 秒 · {item.aspect} ·{" "}
                      {item.mode === "mock" ? "演示" : item.mode}
                      {item.status && item.status !== "completed" ? ` · ${item.status === "failed" ? "失败" : "生成中"}` : ""} ·{" "}
                      {new Date(item.createdAt).toLocaleString("zh-CN")}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    <button type="button"
                      onClick={() => { setPrompt(item.prompt); window.scrollTo({ top: 0, behavior: "smooth" }); }}
                      className="rounded-full bg-neutral-700 px-3 py-2 text-xs hover:bg-neutral-600">复用提示词</button>
                    <button type="button"
                      onClick={async () => { try { await navigator.clipboard.writeText(item.prompt); setCopiedId(item.id); } catch {} }}
                      className="rounded-full bg-neutral-700 px-3 py-2 text-xs hover:bg-neutral-600">
                      {copiedId === item.id ? "已复制" : "复制提示词"}</button>
                    {item.videoUrl && (
                      <a href={item.videoUrl} download={`图生视频-${item.id.slice(0, 8)}.mp4`}
                        className="rounded-full bg-neutral-700 px-3 py-2 text-xs hover:bg-neutral-600">下载</a>
                    )}
                    {!user && (
                      <button type="button"
                        onClick={() => setHistory((old) => { const next = old.filter((h) => h.id !== item.id); localStorage.setItem(HISTORY_KEY, JSON.stringify(next)); return next; })}
                        className="rounded-full bg-neutral-700 px-3 py-2 text-xs hover:bg-red-500/40">删除</button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <footer className="mt-6 text-center text-xs leading-relaxed text-neutral-500">
          多模型演示版 · 已支持账号登录、云端保存记录 · 未接支付 · 演示模式不产生任何费用 · 接通模型后按官方计价，付款前请先核对价格
        </footer>
      </div>
    </main>
  );
}

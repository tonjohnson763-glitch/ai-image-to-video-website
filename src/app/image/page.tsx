"use client";
import { upgradeMessage, RequestKeys, submitImage } from "@/lib/generation-client";
import { FallbackDialog } from "@/components/FallbackDialog";
import { safeStorage } from "@/lib/browser-compat";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ImageModelPublic } from "@/lib/public-models";
import { formatCredits } from "@/lib/credits";
import { CLOSED_NOTICE, CREDIT_SHOP_URL } from "@/lib/shop";
import AuthBar, { openAuth, type AuthUserInfo } from "@/components/AuthBar";
import { userStorageKey } from "@/lib/user-storage";
import Lightbox, { type LightboxMedia } from "@/components/Lightbox";

interface ImgTask {
  id: string;
  prompt: string;
  aspect: string;
  speed: string;
  action: string;
  mode: string;
  status: string;
  images: string[];
  error: string | null;
  createdAt: string;
  demo: boolean;
}
const KEY = "image-history-v2"; // suffixed per account via userStorageKey
// Same-origin attachment download: originals are cross-origin signed
// URLs where the browser ignores `download` and only opens the image.
const downloadHref = (taskId: string, index: number) =>
  `/api/image/download/${encodeURIComponent(taskId)}?index=${index}`;
function readLocal(userId: string | null): ImgTask[] {
  try {
    const p = JSON.parse(safeStorage.getItem(userStorageKey(KEY, userId)) ?? "[]");
    return Array.isArray(p) ? p : [];
  } catch {
    return [];
  }
}

const RATIOS = ["9:16", "16:9", "1:1", "3:4", "4:3", "21:9", "2:3", "3:2", "4:5", "5:4"];
const names = ["手机竖屏", "横屏", "方形", "竖版", "横版", "宽银幕", "竖版", "横版", "竖版", "横版"];
type Model = ImageModelPublic;
const ready = (m: Model) => Boolean(m.available && m.creditsPerImage != null);
const tile = "min-h-11 rounded-xl bg-[#14332B] px-3 text-sm text-[#DDEEE5] hover:bg-[#1E4439]";
const panel = "min-w-0 rounded-2xl border border-white/10 bg-[#0E2A24] p-4 sm:p-5";

function Ratio({ value }: { value: string }) {
  const [w, h] = value.split(":").map(Number);
  return (
    <span className="grid size-5 shrink-0 place-items-center" aria-hidden>
      <span
        className="rounded-[2px] border-[1.5px] border-current"
        style={{ width: (18 * w) / Math.max(w, h), height: (18 * h) / Math.max(w, h) }}
      />
    </span>
  );
}

function ModelPicker({
  models: catalog,
  current,
  choose,
  disabled,
}: {
  models: Model[];
  current?: Model;
  choose: (id: string) => void;
  disabled: boolean;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const [fallback, setFallback] = useState(false);
  const close = () => {
    if (fallback) setFallback(false);
    else modal.current?.close();
  };
  const [family, setFamily] = useState("全部");
  const [query, setQuery] = useState("");
  const families = ["全部", ...Array.from(new Set(catalog.map((m) => m.family)))];
  const models = catalog.filter(
    (m) => (family === "全部" || family === m.family) && m.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const panel = (
        <div className="flex max-h-[89dvh] flex-col gap-3 p-4 pb-[calc(16px+env(safe-area-inset-bottom))]">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 className="font-semibold">选择模型</h2>
              <p className="truncate text-xs text-[#83E3BF]">当前使用 {current?.name}</p>
            </div>
            <button type="button" className={tile} onClick={() => close()}>
              关闭
            </button>
          </div>
          <input
            type="search"
            placeholder="搜索模型名称"
            aria-label="搜索模型名称"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="min-h-11 shrink-0 rounded-xl border border-white/10 bg-[#0E2A24] px-3 outline-blue-400"
          />
          <div className="flex shrink-0 flex-wrap gap-1">
            {families.map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={family === f}
                onClick={() => setFamily(f)}
                className="min-h-11 rounded-xl bg-[#14332B] px-2.5 text-xs aria-pressed:bg-[#007F62]"
              >
                {f}
              </button>
            ))}
          </div>
          <div key={family + ":" + query} className="min-h-0 space-y-1 overflow-y-auto overscroll-contain">
            {models.length === 0 && (
              <p className="py-4 text-sm text-[#C4DCD2]">没有匹配的模型，请修改搜索词或切换分类。</p>
            )}
            {models.map((m) => (
              <button
                type="button"
                key={m.id}
                disabled={!ready(m)}
                onClick={() => {
                  choose(m.id);
                  close();
                }}
                aria-pressed={m.id === current?.id}
                className="flex min-h-14 w-full items-center justify-between gap-2 rounded-xl border border-transparent bg-[#0E2A24] p-3 text-left text-sm aria-pressed:border-[#83E3BF] disabled:opacity-60"
              >
                <span className="min-w-0 break-all">
                  {m.name}
                  {m.id === current?.id && " ✓"}
                </span>
                <span className="shrink-0 text-xs text-[#83E3BF]">
                  {ready(m) ? `${m.creditsPerImage} 积分/次` : "暂不可用"}
                </span>
              </button>
            ))}
          </div>
        </div>
  );
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={`选择模型，当前 ${current?.name ?? "未选择"}`}
        disabled={disabled}
        onClick={() => {
          setQuery("");
          setFamily("全部");
          const dialog = modal.current;
          if (!dialog?.showModal || !dialog.close) { setFallback(true); return; }
          try {
            dialog.showModal();
            dialog.querySelector("button")?.focus();
          } catch { setFallback(true); }
        }}
        className="flex min-h-12 w-full items-center gap-3 rounded-xl border border-white/10 bg-[#0E2A24] px-3 text-left hover:border-[#83E3BF]"
      >
        <svg
          width="19"
          height="19"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinejoin="round"
          aria-hidden
          className="shrink-0 text-[#5ED6AC]"
        >
          <path d="m2 7 10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5" />
        </svg>
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{current?.name ?? "选择模型"}</span>
        <span className="text-xs text-[#83E3BF]">切换 ▾</span>
      </button>
      <dialog
        ref={modal}
        aria-label="选择生图模型"
        onClick={(e) => {
          if (e.target === e.currentTarget) modal.current?.close();
        }}
        className="fixed inset-0 mx-auto mt-auto mb-0 w-full max-w-lg max-h-[90dvh] rounded-t-3xl bg-[#0E2A24] text-[#EAF6F0] backdrop:bg-black/65 sm:my-auto sm:rounded-2xl"
      >
        {fallback ? null : panel}
      </dialog>
      {fallback && <FallbackDialog label="选择生图模型" close={close}>{panel}</FallbackDialog>}
    </>
  );
}

export default function ImagePage() {
  const [imageModels, setImageModels] = useState<Model[]>([]);
  const [modelId, setModelId] = useState<string>("img-gemini-nano-banana-2.1");
  useEffect(() => { let live = true; fetch("/api/mode?scope=image", { cache: "no-store" }).then((r) => r.json()).then((d) => { if (!live || !Array.isArray(d.imageModels)) return; setImageModels(d.imageModels); setModelId((cur) => d.imageModels.some((m: Model) => m.id === cur && ready(m)) ? cur : (d.imageModels.find((m: Model) => m.id === "img-gemini-nano-banana-2.1" && ready(m))?.id ?? d.imageModels.find(ready)?.id ?? d.imageModels[0]?.id ?? "")); }).catch(() => {}); return () => { live = false; }; }, []);
  const [accountOpen, setAccountOpen] = useState(false);
  const [more, setMore] = useState(false);
  const editor = useRef<HTMLTextAreaElement>(null);
  const [prompt, setPrompt] = useState("");
  useEffect(() => {
    const initial = new URLSearchParams(window.location.search).get("prompt");
    if (!initial) return;
    const frame = requestAnimationFrame(() => setPrompt((old) => old || initial));
    return () => cancelAnimationFrame(frame);
  }, []);
  const [aspect, setAspect] = useState("9:16");
  const [busy, setBusy] = useState(false);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [task, setTask] = useState<ImgTask | null>(null);
  const [history, setHistory] = useState<ImgTask[]>([]);
  const [cloudHistory, setCloudHistory] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<LightboxMedia | null>(null);
  const [salesOpen, setSalesOpen] = useState(false);
  const [user, setUser] = useState<AuthUserInfo | null>(null);
  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requests = useRef(new RequestKeys());

  // Account isolation: on login/logout/switch, drop the previous
  // account's task + history and reload for the current account only.
  const userId = user?.id ?? null;
  const epoch = useRef(0);
  const pending = useRef(false);
  const [authReady, setAuthReady] = useState(false);
  function authChanged(next: AuthUserInfo | null) {
    setAuthReady(true);
    if (!next && !userId) setHistory(readLocal(null));
    if (userId !== (next?.id ?? null)) {
      setAccountOpen(false);
      epoch.current++;
      if (pollRef.current) clearTimeout(pollRef.current);
      pending.current = false;
      requests.current = new RequestKeys();
      setTask(null);
      setPreview(null);
      setHistory(readLocal(next?.id ?? null));
      setCloudHistory(false);
      setError(null);
      setBusy(false);
      setStatusText(null);
      if (userId) {
        setPrompt("");
        setAspect("9:16");
        setMore(false);
        setModelId(imageModels.find(ready)?.id ?? "");
      }
    }
    setUser(next);
  }
  useEffect(() => {
    const session = epoch.current;
    if (!userId) return;
    let cancelled = false;
    fetch("/api/image/history")
      .then(async (r) => {
        if (!r.ok || cancelled) return;
        const d = await r.json();
        if (!cancelled && session === epoch.current && Array.isArray(d.items)) {
          setHistory(d.items);
          setCloudHistory(true);
        }
      })
      .catch(() => {
        /* 云端不可用走本账号本地历史 */
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);
  useEffect(
    () => () => {
      epoch.current++;
      if (pollRef.current) clearTimeout(pollRef.current);
    },
    [],
  );

  const remember = useCallback(
    (t: ImgTask) => {
      setHistory((old) => {
        const next = [t, ...old.filter((h) => h.id !== t.id)].slice(0, 20);
        if (!cloudHistory) {
          try {
            safeStorage.setItem(userStorageKey(KEY, userId), JSON.stringify(next));
          } catch {
            /* 忽略 */
          }
        }
        return next;
      });
    },
    [cloudHistory, userId],
  );

  const removeHistory = useCallback(
    async (h: ImgTask) => {
      if (!window.confirm("删除这条生成记录？图片将一并删除，不可恢复。")) return;
      const session = epoch.current;
      if (cloudHistory) {
        const r = await fetch(`/api/image/history?id=${encodeURIComponent(h.id)}`, { method: "DELETE" }).catch(
          () => null,
        );
        if (session !== epoch.current) return;
        if (!r?.ok) {
          setError("删除失败，请稍后重试");
          return;
        }
      }
      setHistory((old) => {
        const next = old.filter((x) => x.id !== h.id);
        if (!cloudHistory) {
          try {
            safeStorage.setItem(userStorageKey(KEY, userId), JSON.stringify(next));
          } catch {
            /* 忽略 */
          }
        }
        return next;
      });
      setTask((t) => (t?.id === h.id ? null : t));
    },
    [cloudHistory, userId],
  );

  const poll = useCallback(
    (id: string, onDone: (t: ImgTask) => void) => {
      const session = epoch.current;
      const tick = async () => {
        if (session !== epoch.current) return;
        try {
          const r = await fetch(`/api/image/status/${id}`);
          const d = await r.json();
          if (session !== epoch.current) return;
          if (!r.ok) {
            if (r.status >= 500 || r.status === 429) {
              setStatusText("正在重新查询…");
              pollRef.current = setTimeout(tick, 8000);
              return;
            }
            pending.current = false;
            setError(d.error ?? "状态待核对，请先查看最近生成");
            setBusy(false);
            setStatusText(null);
            return;
          }
          if (d.status === "succeeded" || d.status === "failed") pending.current = false;
          if (d.status === "succeeded") {
            onDone(d);
            setBusy(false);
            setStatusText(null);
            remember(d);
            return;
          }
          if (d.status === "failed") {
            setError(d.error ?? "生成失败，请查看任务记录");
            setBusy(false);
            setStatusText(null);
            return;
          }
          setStatusText(d.status === "queued" ? "排队中…" : "生成中…");
          pollRef.current = setTimeout(tick, Math.max(3, Number(d.pollAfterSeconds ?? 5)) * 1000);
        } catch {
          if (session === epoch.current) {
            setStatusText("正在重新查询…");
            pollRef.current = setTimeout(tick, 6000);
          }
        }
      };
      pollRef.current = setTimeout(tick, 4000);
    },
    [remember],
  );

  async function generate() {
    if (pending.current || !selectedModel || !ready(selectedModel) || prompt.trim().length > 5000) return;
    if (!prompt.trim()) {
      setError("请填写提示词");
      return;
    }
    if (imageModels.find((m) => m.id === modelId)?.family === "midjourney" && prompt.trim().length > 1024) {
      setError("Midjourney提示词最多1024字，请删减后重试（未扣积分）");
      return;
    }
    if (!userId) {
      openAuth("login");
      return;
    }
    pending.current = true;
    const session = epoch.current;
    setTask(null);
    setError(null);
    setBusy(true);
    setStatusText("提交中…");
    await submitImage(
      async () => {
        try {
          const body = JSON.stringify({ model: modelId, prompt: prompt.trim(), aspect_ratio: aspect, expectedUserId: userId });
          const intent = await requests.current.acquire("image", body);
          if (session !== epoch.current) return false;
          const r = await fetch("/api/gen/image", {
            method: "POST",
            headers: { "Content-Type": "application/json", "Idempotency-Key": intent.key },
            body,
          });
          const d = await r.json().catch(() => ({}));
          if (session !== epoch.current) return false;
          if (r.status === 401) {
            setError("请先登录后生成，未扣积分");
            openAuth("login");
            return false;
          }
          if ((r.ok && d.id) || d.code === "MODEL_FAILED") intent.accept();
          if (r.status === 202 && d.id) {
            setStatusText("生成中…");
            poll(d.id, (t) => {
              setTask(t);
              setError(null);
            });
            return true;
          }
          if (r.ok && Array.isArray(d.images) && d.images.length) {
            const t: ImgTask = {
              id: d.id,
              prompt: prompt.trim(),
              aspect,
              speed: d.model ?? imageModels.find((m) => m.id === modelId)?.name ?? "model",
              action: "generate",
              mode: "real",
              status: "succeeded",
              images: d.images,
              error: null,
              createdAt: d.createdAt ?? new Date().toISOString(),
              demo: false,
            };
            setTask(t);
            remember(t);
            setError(null);
          } else setError(d.error ?? "提交结果待确认，请先检查历史记录");
        } catch (error) {
          if (session === epoch.current) setError(error instanceof Error && error.message === upgradeMessage ? upgradeMessage : "网络中断，结果待核对。请先查看最近生成。");
        }
        return false;
      },
      () => {
        if (session === epoch.current) {
          pending.current = false;
          setBusy(false);
          setStatusText(null);
        }
      },
    );
  }

  const selectedModel = imageModels.find((m) => m.id === modelId);
  const limit = selectedModel?.family === "midjourney" ? 1024 : 5000;
  const length = prompt.trim().length;
  const enabled = selectedModel && ready(selectedModel);
  const [w, h] = aspect.split(":").map(Number);
  const modelNote = (selectedModel?.limit ?? "")
    .split(" · ")
    .filter((t) => !/参考图|每组|每次|提示词/.test(t))
    .join(" · ");
  function edit() {
    editor.current?.focus({ preventScroll: true });
    editor.current?.scrollIntoView({ block: "center" });
  }
  function reuse(item: ImgTask) {
    if (prompt.trim() && prompt !== item.prompt && !window.confirm("用这条记录替换当前提示词和画幅？")) return;
    setPrompt(item.prompt);
    if (RATIOS.includes(item.aspect)) setAspect(item.aspect);
    setError(null);
    edit();
  }
  return (
    <main className="min-h-[calc(100dvh-60px)] bg-[#F3F9F6] text-[#132F2B] md:min-h-screen">
      <div className="mx-auto max-w-7xl px-3 pb-8 sm:px-6 lg:px-8">
        <header className="flex flex-wrap items-center justify-between gap-2 py-3 sm:py-5">
          <div className="flex items-center gap-2.5"><span aria-label="Keylife" className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[#007F62] to-[#0B3D32] shadow-md shadow-[#007F62]/25 ring-1 ring-[#83E3BF]/50 text-lg font-black tracking-tight text-white"><span aria-hidden="true" className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-[#FFB348]" />K</span><h1 className="text-xl font-bold tracking-tight sm:text-2xl"><span className="text-[#007F62]">Keylife</span> 图片创作</h1></div>
          {user && (
            <button
              type="button"
              className={tile + " md:hidden"}
              aria-controls="image-account"
              aria-expanded={accountOpen}
              onClick={() => setAccountOpen((v) => !v)}
            >
              {formatCredits(user.credits)} 积分 · {user.emailVerified ? "账号" : "待验证"}{" "}
              {accountOpen ? "︿" : "﹀"}
            </button>
          )}
          <div
            id="image-account"
            className={user ? `w-full md:w-auto md:block ${accountOpen ? "block" : "hidden"}` : ""}
          >
            <AuthBar onSalesChange={setSalesOpen} user={user} onAuthChange={authChanged} />
          </div>
        </header>
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(400px,0.9fr)_minmax(0,1.1fr)] lg:gap-6">
          <section className={panel} aria-label="创作设置">
            <div className="mb-2 flex items-center justify-between gap-2">
              <label htmlFor="image-prompt" className="font-semibold">
                提示词
              </label>
              {!busy && task && (
                <a
                  className="ml-auto flex min-h-11 items-center text-sm text-[#83E3BF] lg:hidden"
                  href="#image-result"
                >
                  看结果 ↓
                </a>
              )}
              <a href="#recent" className="flex min-h-11 items-center text-sm text-[#83E3BF]">
                最近生成 ↓
              </a>
            </div>
            <textarea
              ref={editor}
              id="image-prompt"
              value={prompt}
              rows={5}
              onChange={(e) => setPrompt(e.target.value)}
              aria-invalid={length > limit}
              aria-describedby="image-count"
              placeholder="描述想画的内容，例如雪山脚下的木屋，窗内透出暖光，远处有薄雾…"
              className="block min-h-28 max-h-[42dvh] w-full resize-y rounded-xl border border-white/10 bg-[#0E2A24] p-3 text-base leading-6 placeholder:text-[#9DBFAF] focus:outline-2 focus:outline-blue-400"
            />
            <div
              id="image-count"
              className={`mt-1 flex flex-wrap justify-between gap-1 text-xs ${length > limit ? "text-red-300" : "text-[#9DBFAF]"}`}
            >
              <span>
                {length > limit ? `已超过上限 ${length - limit} 字，请删减或换模型` : `模型限制：${selectedModel?.family === "midjourney" ? "Midjourney 上限 1024 字 · " : ""}${modelNote || "文字生成图片"}`}
              </span>
              <span>
                {length} / {limit}
              </span>
            </div>
            <h2 className="mt-5 mb-2 text-sm font-medium">生图模型 · {imageModels.length} 个</h2>
            <ModelPicker
              models={imageModels}
              disabled={busy}
              current={selectedModel}
              choose={(id) => {
                setModelId(id);
                setError(null);
                const picked = imageModels.find((m) => m.id === id);
                if (picked?.aspects && !picked.aspects.includes(aspect))
                  setAspect(picked.aspects.includes("9:16") ? "9:16" : picked.aspects[0]);
              }}
            />
            {selectedModel?.note && <p className="mt-2 text-xs text-[#83E3BF]">{selectedModel.note}</p>}
            {selectedModel?.billingNote && <p className="mt-2 text-xs text-[#83E3BF]">{selectedModel.billingNote}</p>}
            <div className="mt-3 flex items-center justify-between">
              <h2 className="text-sm font-medium">画面比例</h2>
              <button
                type="button"
                aria-expanded={more}
                aria-controls="image-ratios"
                onClick={() => setMore((v) => !v)}
                className="min-h-11 px-1 text-sm text-[#83E3BF]"
              >
                {more ? "收起 ↑" : "更多比例 ▾"}
              </button>
            </div>
            <div
              id="image-ratios"
              className={`grid gap-2 ${!more && RATIOS.indexOf(aspect) >= 3 ? "grid-cols-4" : "grid-cols-3"}`}
            >
              {RATIOS.map(
                (a, i) =>
                  (more || i < 3 || a === aspect) && (
                    <button
                      type="button"
                      key={a}
                      aria-pressed={a === aspect}
                      disabled={busy || Boolean(selectedModel?.aspects && !selectedModel.aspects.includes(a))}
                      title={selectedModel?.aspects && !selectedModel.aspects.includes(a) ? "该模型不支持此画幅" : undefined}
                      onClick={() => {
                        setAspect(a);
                        setMore(false);
                      }}
                      className="flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl border border-white/10 bg-[#14332B] text-sm aria-pressed:border-[#83E3BF] aria-pressed:bg-[#83E3BF]/10 aria-pressed:text-[#83E3BF] disabled:cursor-not-allowed disabled:opacity-35 sm:min-h-16"
                    >
                      <span className="flex items-center gap-1 text-xs sm:text-sm">
                        <Ratio value={a} />
                        {a}
                      </span>
                      <span className="text-xs">{names[i]}</span>
                    </button>
                  ),
              )}
            </div>
            <div className="mt-5 border-t border-white/10 pt-4">
              {!busy && task && (
                <a
                  href="#image-result"
                  className="mb-2 flex min-h-11 items-center justify-center rounded-xl bg-emerald-500/15 text-sm text-emerald-300 lg:hidden"
                >
                  已生成 · 查看图片 ↓
                </a>
              )}
              {error && (
                <p role="alert" className="mb-3 rounded-xl bg-red-500/10 p-3 text-sm text-red-300">
                  {error}
                </p>
              )}
              <button
                type="button"
                onClick={generate}
                disabled={!authReady || busy || !enabled || length === 0 || length > limit}
                aria-busy={busy}
                className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#007F62] px-3 py-2 font-semibold text-white hover:bg-[#007F62] disabled:bg-[#1E4439] disabled:text-[#C4DCD2]"
              >
                {!authReady ? "加载中…" : busy
                  ? (statusText ?? "生成中…")
                  : !enabled
                    ? "请选择可用模型"
                    : selectedModel.holdCredits
                      ? `${userId ? "生成图片" : "登录后生成"} · 预估 ${selectedModel.creditsPerImage} 积分/次（按Token结算，冻结${selectedModel.holdCredits}封顶）`
                      : `${userId ? "生成图片" : "登录后生成"} · ${selectedModel.creditsPerImage} 积分/次（约 ¥${((selectedModel.creditsPerImage ?? 0)/10).toFixed(2)}）`}
              </button>
              <div className="mt-1 flex items-start justify-between gap-2 text-xs text-[#9DBFAF]">
                <details className="flex-1">
                  <summary className="min-h-11 cursor-pointer py-3.5">计费说明</summary>1 元 = 10 积分，单次最低
                  0.1 积分。提交后先冻结，确认失败自动退回，结果待核对请勿重复提交。按单次任务报价，实际以服务端结算为准。{!authReady ? null : salesOpen ? "付款后凭兑换码回首页兑换。" : CLOSED_NOTICE}
                </details>
                <a href={CREDIT_SHOP_URL} className="flex min-h-11 items-center text-[#83E3BF]">
                  {salesOpen ? "购买积分" : "积分与兑换"}
                </a>
              </div>
            </div>
          </section>
          <section id="image-result" aria-label="预览与结果" className={panel}>
            <div className="mb-3 flex min-h-11 items-center justify-between gap-2">
              <h2 className="font-semibold">{busy ? "生成进度" : task ? "生成结果" : "画幅预览"}</h2>
              <span className="min-w-0 truncate text-sm text-[#C4DCD2]">
                {!busy && task ? task.speed : selectedModel?.name} · {!busy && task ? task.aspect : aspect}
              </span>
            </div>
            <div role="status" className="sr-only">
              {busy ? statusText : task ? "生成完成" : ""}
            </div>
            {!busy && task && task.images.length > 0 ? (
              <>
                <div className={`grid gap-3 ${task.images.length === 1 ? "grid-cols-1" : "grid-cols-2"}`}>
                  {task.images.map((img, i) => (
                    <div key={i} className="flex flex-col rounded-xl bg-[#0E2A24]">
                      <button
                        type="button"
                        title="点击放大预览"
                        onClick={() => setPreview({ kind: "image", src: img, alt: `生成图 ${i + 1}` })}
                        className="flex w-full flex-1 cursor-zoom-in items-center justify-center"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={img}
                          alt={`生成图 ${i + 1}`}
                          className="max-h-[80vh] w-auto max-w-full object-contain rounded-xl"
                        />
                      </button>
                      <a
                        href={downloadHref(task.id, i)}
                        download
                        className="m-2 flex min-h-11 items-center justify-center rounded-xl bg-emerald-500/15 text-sm font-medium text-emerald-300"
                      >
                        下载原图{task.images.length > 1 ? i + 1 : ""}
                      </a>
                    </div>
                  ))}
                </div>
                <p className="mt-3 text-xs text-[#9DBFAF]">
                  {task.demo ? "演示模式 · 占位图" : "图片链接 7 天后失效，请及时下载保存。"}
                </p>
              </>
            ) : (
              <div
                className="grid h-52 place-items-center rounded-xl border border-white/5 bg-[#0E2A24] lg:h-[432px]"
                style={{
                  containerType: "size",
                  backgroundImage: "radial-gradient(#33415588 1px, transparent 1px)",
                  backgroundSize: "18px 18px",
                }}
              >
                <div
                  className={`image-placeholder relative grid place-items-center rounded-lg border border-[#83E3BF]/50 bg-[#83E3BF]/10 text-[#83E3BF] ${busy ? "animate-pulse" : ""}`}
                  style={{ width: `min(82cqw, ${(82 * w) / h}cqh)`, aspectRatio: `${w} / ${h}` }}
                >
                  <span aria-hidden className="absolute inset-y-0 inset-x-1/3 border-x border-[#83E3BF]/20" />
                  <span aria-hidden className="absolute inset-x-0 inset-y-1/3 border-y border-[#83E3BF]/20" />
                  <span className="absolute whitespace-nowrap rounded-lg bg-[#0E2A24]/90 px-2 py-1 text-sm">
                    {busy ? statusText : aspect}
                  </span>
                </div>
              </div>
            )}
            <div className="mt-3 flex items-center justify-between gap-2 text-sm">
              <span className="text-[#9DBFAF]">
                {busy ? "请稍候，无需重复提交" : task ? "点击图片可放大" : "选择比例，预览画面构图"}
              </span>
              <button className={tile} type="button" onClick={edit}>
                编辑提示词
              </button>
            </div>
          </section>
        </div>
        <section id="recent" className={`${panel} mt-4 scroll-mt-3 lg:mt-6`}>
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-semibold">
              最近生成{" "}
              <span className="text-xs font-normal text-[#9DBFAF]">{cloudHistory ? "云端" : "本浏览器"}</span>
            </h2>
            <button type="button" className="min-h-11 text-sm text-[#83E3BF]" onClick={edit}>
              返回编辑 ↑
            </button>
          </div>
          {history.length === 0 ? (
            <p className="py-2 text-sm text-[#9DBFAF]">{!authReady ? "加载中…" : userId ? "暂无记录" : "登录后可查看云端历史记录。"}</p>
          ) : (
            <ul className="mt-2 grid gap-3 lg:grid-cols-2">
              {history.map((h) => (
                <li key={h.id} className="min-w-0 rounded-xl bg-[#0E2A24] p-3">
                  <div className="flex items-center gap-3">
                    {h.images[0] && (
                      <button
                        type="button"
                        title="点击放大预览"
                        onClick={() => setPreview({ kind: "image", src: h.images[0], alt: h.prompt })}
                        className="shrink-0 cursor-zoom-in"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={h.images[0]}
                          loading="lazy"
                          alt="历史图片"
                          className="size-14 rounded-lg object-cover"
                        />
                      </button>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm">{h.prompt}</p>
                      <p className="mt-1 break-all text-xs text-[#9DBFAF]">
                        {h.aspect} · {h.action === "upscale" ? "放大" : h.speed}
                        {h.demo ? " · 演示" : ""}
                      </p>
                      {h.status !== "succeeded" && (
                        <p className="text-xs text-[#C4DCD2]">
                          {h.status === "failed"
                            ? "生成失败"
                            : h.status === "queued"
                              ? "排队中"
                              : h.status === "processing"
                                ? "生成中"
                                : h.status}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button type="button" className={tile} disabled={busy} onClick={() => reuse(h)}>
                      复用词和比例
                    </button>
                    {h.status === "succeeded" &&
                      h.images.map((_, i) => (
                        <a
                          key={i}
                          href={downloadHref(h.id, i)}
                          download
                          className="flex min-h-11 items-center rounded-xl bg-emerald-500/15 px-3 text-sm text-emerald-300"
                        >
                          下载{h.images.length > 1 ? i + 1 : ""}
                        </a>
                      ))}
                    <button
                      type="button"
                      className="ml-auto min-h-11 px-2 text-sm text-[#9DBFAF] hover:text-red-300"
                      onClick={() => removeHistory(h)}
                    >
                      删除
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      {preview && <Lightbox media={preview} onClose={() => setPreview(null)} />}
    </main>
  );
}

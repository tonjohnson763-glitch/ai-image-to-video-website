"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { RequestKeys, submitImage } from "@/lib/generation-client";
import { EVA_IMAGE_PUBLIC } from "@/lib/eva-public-catalog";
import { modelLimit } from "@/lib/model-limits";
import { CREDIT_SHOP_URL } from "@/lib/shop";
import AuthBar, { openAuth, type AuthUserInfo } from "@/components/AuthBar";
import { userStorageKey } from "@/lib/user-storage";
import Lightbox, { type LightboxMedia } from "@/components/Lightbox";

interface ImgTask {
  id: string; prompt: string; aspect: string; speed: string; action: string;
  mode: string; status: string; images: string[]; error: string | null;
  createdAt: string; demo: boolean;
}
const KEY = "image-history-v2"; // suffixed per account via userStorageKey
// Same-origin attachment download: EVA originals are cross-origin signed
// URLs where the browser ignores `download` and only opens the image.
const downloadHref = (taskId: string, index: number) =>
  `/api/image/download/${encodeURIComponent(taskId)}?index=${index}`;
function readLocal(userId: string | null): ImgTask[] {
  try { const p = JSON.parse(localStorage.getItem(userStorageKey(KEY, userId)) ?? "[]"); return Array.isArray(p) ? p : []; } catch { return []; }
}

export default function ImagePage() {
  const [evaId, setEvaId] = useState<string>(EVA_IMAGE_PUBLIC.find(m => m.available)?.id ?? EVA_IMAGE_PUBLIC[0]?.id ?? "");
  const [family, setFamily] = useState("全部");
  const [prompt, setPrompt] = useState(() =>
    typeof window === "undefined" ? "" :
    (new URLSearchParams(window.location.search).get("prompt") ?? ""));
  const [aspect, setAspect] = useState("9:16");
  const [busy, setBusy] = useState(false);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [task, setTask] = useState<ImgTask | null>(null);
  const [history, setHistory] = useState<ImgTask[]>(() => typeof window === "undefined" ? [] : readLocal(null));
  const [cloudHistory, setCloudHistory] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<LightboxMedia | null>(null);
  const [user, setUser] = useState<AuthUserInfo | null>(null);
  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requests = useRef(new RequestKeys());

  // Account isolation: on login/logout/switch, drop the previous
  // account's task + history and reload for the current account only.
  const userId = user?.id ?? null;
  const loadedFor = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (loadedFor.current === userId) return;
    loadedFor.current = userId;
    setTask(null); setError(null); setHistory(readLocal(userId)); setCloudHistory(false);
    if (!userId) return;
    let cancelled = false;
    fetch("/api/image/history").then(async r => {
      if (!r.ok || cancelled) return;
      const d = await r.json();
      if (!cancelled && Array.isArray(d.items)) { setHistory(d.items); setCloudHistory(true); }
    }).catch(() => { /* 云端不可用走本账号本地历史 */ });
    return () => { cancelled = true; };
  }, [userId]);
  useEffect(() => () => { if (pollRef.current) clearTimeout(pollRef.current); }, []);

  const remember = useCallback((t: ImgTask) => {
    setHistory(old => {
      const next = [t, ...old.filter(h => h.id !== t.id)].slice(0, 20);
      if (!cloudHistory) { try { localStorage.setItem(userStorageKey(KEY, userId), JSON.stringify(next)); } catch { /* 忽略 */ } }
      return next;
    });
  }, [cloudHistory, userId]);

  const removeHistory = useCallback(async (h: ImgTask) => {
    if (!window.confirm("删除这条生成记录？图片将一并删除，不可恢复。")) return;
    if (cloudHistory) {
      const r = await fetch(`/api/image/history?id=${encodeURIComponent(h.id)}`, { method: "DELETE" }).catch(() => null);
      if (!r?.ok) { setError("删除失败，请稍后重试"); return; }
    }
    setHistory(old => {
      const next = old.filter(x => x.id !== h.id);
      if (!cloudHistory) { try { localStorage.setItem(userStorageKey(KEY, userId), JSON.stringify(next)); } catch { /* 忽略 */ } }
      return next;
    });
    setTask(t => (t?.id === h.id ? null : t));
  }, [cloudHistory, userId]);

  const poll = useCallback((id: string, onDone: (t: ImgTask) => void) => {
    const tick = async () => {
      try {
        const r = await fetch(`/api/image/status/${id}`);
        const d = await r.json();
        if (!r.ok) { setError(d.error ?? "查询状态失败"); setBusy(false); setStatusText(null); return; }
        if (d.status === "succeeded") { onDone(d); setBusy(false); setStatusText(null); remember(d); return; }
        if (d.status === "failed") { setError(d.error ?? "生成失败，未扣费"); setBusy(false); setStatusText(null); return; }
        setStatusText(d.status === "queued" ? "排队中… MJ 出图约 1-2 分钟，请稍等" : "生成中… MJ 出图约 1-2 分钟，请稍等");
        pollRef.current = setTimeout(tick, Math.max(3, Number(d.pollAfterSeconds ?? 5)) * 1000);
      } catch { pollRef.current = setTimeout(tick, 6000); }
    };
    pollRef.current = setTimeout(tick, 4000);
  }, [remember]);

  async function generate() {
    if (!prompt.trim()) { setError("请填写提示词"); return; }
    if (EVA_IMAGE_PUBLIC.find(m => m.id === evaId)?.family === "midjourney" && prompt.trim().length > 1024) {
      setError("Midjourney提示词最多1024字，请删减后重试（未扣积分）"); return;
    }
    setError(null); setBusy(true); setStatusText("提交中…");
    await submitImage(async () => {
      try {
        const body = JSON.stringify({ model: evaId, prompt: prompt.trim(), aspect_ratio: aspect });
        const intent = await requests.current.acquire("image", body);
        const r = await fetch("/api/eva-image/generate", {
          method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": intent.key },
          body,
        });
        const d = await r.json().catch(() => ({}));
        if (r.status === 401) { setError("请先登录后生成，未扣积分"); openAuth("login"); return false; }
        if ((r.ok && d.id) || d.code === "EVA_UPSTREAM_FAILED") intent.accept();
        if (r.status === 202 && d.id) {
          setStatusText("生成中…");
          poll(d.id, t => { setTask(t); setError(null); });
          return true;
        }
        if (r.ok && Array.isArray(d.images) && d.images.length) {
          const t: ImgTask = { id: d.id, prompt: prompt.trim(), aspect, speed: d.model ?? EVA_IMAGE_PUBLIC.find(m => m.id === evaId)?.name ?? "eva", action: "generate",
            mode: "eva", status: "succeeded", images: d.images, error: null,
            createdAt: d.createdAt ?? new Date().toISOString(), demo: false };
          setTask(t); remember(t); setError(null);
        } else setError(d.error ?? "提交结果待确认，请先检查历史记录");
      } catch { setError("网络出错，请使用相同内容重试"); }
      return false;
    }, () => { setBusy(false); setStatusText(null); });
  }


  const evaModel = EVA_IMAGE_PUBLIC.find(m => m.id === evaId) ?? null;
  const families = ["全部", ...Array.from(new Set(EVA_IMAGE_PUBLIC.map(m => m.family)))];
  return <main className="min-h-screen bg-[#0A1222] text-slate-100"><div className="mx-auto max-w-5xl px-4 py-8 md:px-6 lg:px-8">
    <div className="flex flex-wrap items-start justify-between gap-3"><div>
    <p className="text-xs tracking-[0.3em] text-blue-400">IMAGE / 生成</p>
    <h1 className="mt-1 text-3xl font-bold">把画面画出来</h1>
    <p className="mt-1 text-sm text-slate-400">
      EVA 生图模型（27 个）在此选择。售价积分/张已标注，1 元 = 10 积分，单次最低 0.1 积分；全部可用。
      积分不足可<a href={CREDIT_SHOP_URL} className="text-blue-400 hover:underline">购买积分</a>，付款后凭兑换码回首页兑换。
    </p></div><AuthBar user={user} onAuthChange={setUser} /></div>
    <section className="mt-6 rounded-2xl border border-white/10 bg-[#0D1830] p-5">
      <h2 className="mb-3 font-semibold">选择模型</h2>
      <h3 className="mb-2 text-sm font-semibold text-slate-300">EVA 生图模型 · 27 个 · 全部可用</h3>
      <div className="mb-2 flex flex-wrap gap-2">{families.map(f => (
        <button key={f} type="button" onClick={() => setFamily(f)}
          className={`min-h-11 rounded-full px-3 py-1.5 text-xs ${family === f ? "bg-blue-500 text-white" : "bg-slate-800"}`}>{f}</button>))}</div>
      <div className="grid max-h-72 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
        {[...EVA_IMAGE_PUBLIC].sort((a, b) => Number(b.available ?? false) - Number(a.available ?? false)).filter(m => family === "全部" || m.family === family).map(m => (
          <button key={m.id} type="button" onClick={() => setEvaId(m.id)}
            className={`min-h-11 rounded-xl border p-3 text-left ${evaId === m.id ? "border-blue-400 bg-blue-400/10" : "border-white/10 bg-slate-900"}`}>
            <span className="flex justify-between gap-2"><span className="font-medium">{m.name}</span>
            <span className="shrink-0 text-blue-400">{m.priceKnown ? `${m.creditsPerImage} ⚡/张起` : "已开放"}</span></span>
            <span className="mt-1 block text-xs text-slate-400">{m.family} · 可用</span>
          </button>))}
      </div>
      <h2 className="mb-2 mt-6 font-semibold">提示词{evaModel?.family === "midjourney" &&
        <span className={`ml-2 text-xs font-normal ${prompt.trim().length > 1024 ? "text-red-300" : "text-slate-400"}`}>
          Midjourney 上限 1024 字 · 当前 {prompt.trim().length} 字{prompt.trim().length > 1024 ? "，已超限请删减" : ""}</span>}</h2>
      <textarea value={prompt} onChange={e => setPrompt(e.target.value)} maxLength={5000} rows={4}
        placeholder="例如：黄昏旧城区屋顶，晾衣绳上挂着白衬衫，胶片颗粒，浅景深"
        className="w-full resize-none rounded-xl border border-white/10 bg-slate-900 p-3 text-base outline-none focus:border-blue-400" />
      {modelLimit(evaId) && <p className="mt-1 text-xs text-slate-400">模型限制：{modelLimit(evaId)}</p>}
      <div className="mt-3 flex flex-wrap gap-2">{["9:16", "16:9", "1:1", "3:4", "4:3", "21:9", "2:3", "3:2", "4:5", "5:4"].map(a => (
        <button key={a} type="button" onClick={() => setAspect(a)}
          className={`min-h-11 rounded-full px-4 py-2 text-sm ${aspect === a ? "bg-blue-500 text-white" : "bg-slate-800"}`}>{a}</button>))}</div>
      <button type="button" onClick={generate} disabled={busy}
        className="mt-5 min-h-11 w-full rounded-xl bg-blue-500 py-3 font-semibold text-white disabled:bg-slate-700 disabled:text-slate-400">
        {busy ? (statusText ?? "生成中…") : `生成图片 · ${evaModel?.name ?? "EVA"} · ${evaModel?.priceKnown ? evaModel.creditsPerImage + " 积分/张" : "已开放"}`}</button>
      
      {error && <p className="mt-3 rounded-lg bg-red-500/15 px-3 py-2 text-sm text-red-300">{error}</p>}
      {task && task.images.length > 0 && <div className="mt-5">
        <div className={`grid gap-3 ${task.images.length === 1 ? "grid-cols-1" : "grid-cols-2"}`}>{task.images.map((img, i) => (
          <div key={i} className="overflow-hidden rounded-xl border border-white/10 bg-slate-900">
            <button type="button" title="点击放大预览" onClick={() => setPreview({ kind: "image", src: img, alt: `生成图 ${i + 1}` })} className="block w-full cursor-zoom-in">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={img} alt={`生成图 ${i + 1}`} className="mx-auto max-h-[80vh] w-auto max-w-full object-contain" />
            </button>
            <div className="flex gap-2 p-2">
              <a href={downloadHref(task.id, i)} download
                className="flex min-h-11 flex-1 items-center justify-center rounded-lg bg-emerald-500 py-2 text-center text-sm font-semibold text-white">下载</a>
            </div>
          </div>))}</div>
        {task.demo
          ? <p className="mt-2 text-xs text-blue-300">演示模式：这是本地生成的占位图，不是 AI 绘图结果。开启后显示真实图片。</p>
          : <p className="mt-2 text-xs text-slate-400">图片链接 7 天后失效，请及时下载保存。</p>}
      </div>}
    </section>
    <section className="mt-6 rounded-2xl border border-white/10 bg-[#0D1830] p-5">
      <h2 className="mb-3 font-semibold">最近生成{cloudHistory ? "（云端）" : "（本浏览器）"}</h2>
      {history.length === 0 ? <p className="text-sm text-slate-400">暂无记录。登录后历史记录云端保存，换设备也能看。</p> :
      <ul className="space-y-2">{history.map(h => <li key={h.id} className="flex items-center gap-3 rounded-xl bg-slate-900 px-4 py-3 text-sm">
        {h.images[0]
          // eslint-disable-next-line @next/next/no-img-element
          ? <button type="button" title="点击放大预览" onClick={() => setPreview({ kind: "image", src: h.images[0], alt: h.prompt })} className="shrink-0 cursor-zoom-in">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={h.images[0]} alt="" className="h-12 w-12 rounded-lg object-cover" /></button>
          : <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-slate-800 text-xs text-slate-500">{h.status}</span>}
        <span className="min-w-0 flex-1 truncate">{h.prompt}</span>
        <button type="button" onClick={() => { setPrompt(h.prompt); setAspect(h.aspect); window.scrollTo({ top: 0, behavior: "smooth" }); }}
          className="inline-flex min-h-11 shrink-0 items-center rounded-full bg-white/10 px-3 py-2 text-sm hover:bg-white/20">复用</button>
        <span className="shrink-0 text-xs text-slate-500">{h.aspect} · {h.action === "upscale" ? "放大" : h.speed}{h.demo ? " · 演示" : ""}</span>
        {h.status === "succeeded" && h.images.map((_, i) => (
          <a key={i} href={downloadHref(h.id, i)} download
            className="inline-flex min-h-11 shrink-0 items-center rounded-full bg-emerald-500/15 px-3 py-2 text-sm font-semibold text-emerald-300 hover:bg-emerald-500/25">
            下载{h.images.length > 1 ? i + 1 : ""}</a>))}
        <button type="button" onClick={() => removeHistory(h)}
          className="inline-flex min-h-11 shrink-0 items-center rounded-full bg-white/10 px-3 py-2 text-sm hover:bg-red-500/40">删除</button>
      </li>)}</ul>}
    </section>
  </div>{preview && <Lightbox media={preview} onClose={() => setPreview(null)} />}</main>;
}

"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { IMAGE_MODELS } from "@/lib/models";
import { EVA_IMAGE_PUBLIC } from "@/lib/eva-public-catalog";

interface ImgTask {
  id: string; prompt: string; aspect: string; speed: string; action: string;
  mode: string; status: string; images: string[]; error: string | null;
  createdAt: string; demo: boolean;
}
const KEY = "image-history-v2";
const QUOTA_KEY = "free-quota";
function readLocal(): ImgTask[] {
  try { const p = JSON.parse(localStorage.getItem(KEY) ?? "[]"); return Array.isArray(p) ? p : []; } catch { return []; }
}
function quotaUsed(): number {
  try {
    const q = JSON.parse(localStorage.getItem(QUOTA_KEY) ?? "{}");
    return q.date === new Date().toISOString().slice(0, 10) ? Number(q.used ?? 0) : 0;
  } catch { return 0; }
}
function bumpQuota() {
  try { localStorage.setItem(QUOTA_KEY, JSON.stringify({ date: new Date().toISOString().slice(0, 10), used: quotaUsed() + 1 })); } catch { /* 忽略 */ }
}

export default function ImagePage() {
  const [speed, setSpeed] = useState<"relax" | "fast">("relax");
  const [evaId, setEvaId] = useState<string | null>(null);
  const [family, setFamily] = useState("全部");
  const [prompt, setPrompt] = useState(() =>
    typeof window === "undefined" ? "" :
    (new URLSearchParams(window.location.search).get("prompt") ?? ""));
  const [aspect, setAspect] = useState("9:16");
  const [busy, setBusy] = useState(false);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [task, setTask] = useState<ImgTask | null>(null);
  const [upscaled, setUpscaled] = useState<ImgTask | null>(null);
  const [upBusy, setUpBusy] = useState<number | null>(null);
  const [history, setHistory] = useState<ImgTask[]>(() => typeof window === "undefined" ? [] : readLocal());
  const [cloudHistory, setCloudHistory] = useState(false);
  const [mjReady, setMjReady] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    fetch("/api/mode").then(r => r.json()).then(d => setMjReady(Boolean(d?.providers?.mj))).catch(() => setMjReady(false));
    fetch("/api/image/history").then(async r => {
      if (!r.ok) return;
      const d = await r.json();
      if (Array.isArray(d.items)) { setHistory(d.items); setCloudHistory(true); }
    }).catch(() => { /* 未登录走本地历史 */ });
    return () => { if (pollRef.current) clearTimeout(pollRef.current); };
  }, []);

  const remember = useCallback((t: ImgTask) => {
    setHistory(old => {
      const next = [t, ...old.filter(h => h.id !== t.id)].slice(0, 20);
      if (!cloudHistory) { try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* 忽略 */ } }
      return next;
    });
  }, [cloudHistory]);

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
    if (evaId) {
      setError(null); setBusy(true); setStatusText("提交中…");
      try {
        const r = await fetch("/api/eva-image/generate", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ model: evaId, prompt: prompt.trim(), aspect_ratio: aspect }),
        });
        const d = await r.json().catch(() => ({}));
        setError(r.ok ? "已提交" : (d.error ?? "生成失败，未扣积分"));
      } catch { setError("网络出错，请稍后重试"); }
      setBusy(false); setStatusText(null); return;
    }
    if (quotaUsed() >= 3) { setError("今日免费次数已用完（每天 3 次），明天再来"); return; }
    setError(null); setBusy(true); setTask(null); setUpscaled(null);
    setStatusText("提交中…");
    try {
      const r = await fetch("/api/image/generate", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: prompt.trim(), aspect_ratio: aspect, speed }),
      });
      const d = await r.json();
      if (!r.ok) { setError(d.error ?? "生成失败"); setBusy(false); setStatusText(null); return; }
      bumpQuota();
      if (d.status === "succeeded") { setTask(d); setBusy(false); setStatusText(null); remember(d); return; }
      setStatusText("生成中… MJ 出图约 1-2 分钟，请稍等");
      poll(d.id, t => setTask(t));
    } catch { setError("网络出错，请稍后重试"); setBusy(false); setStatusText(null); }
  }

  async function upscale(index: number) {
    if (!task) return;
    setUpBusy(index); setError(null);
    try {
      const r = await fetch("/api/image/upscale", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source_task_id: task.id, index }),
      });
      const d = await r.json();
      if (!r.ok) { setError(d.error ?? "放大失败"); setUpBusy(null); return; }
      if (d.status === "succeeded") { setUpscaled(d); setUpBusy(null); remember(d); return; }
      setStatusText("放大中… 约 1 分钟");
      poll(d.id, t => { setUpscaled(t); setUpBusy(null); });
    } catch { setError("网络出错，请稍后重试"); setUpBusy(null); }
  }

  const model = IMAGE_MODELS.find(m => m.id === `mj-${speed}`) ?? IMAGE_MODELS[0];
  const evaModel = EVA_IMAGE_PUBLIC.find(m => m.id === evaId) ?? null;
  const families = ["全部", ...Array.from(new Set(EVA_IMAGE_PUBLIC.map(m => m.family)))];
  return <main className="min-h-screen bg-[#12100d] text-neutral-100"><div className="mx-auto max-w-5xl px-4 py-8 md:px-6 lg:px-8">
    <p className="text-xs tracking-[0.3em] text-amber-400">IMAGE / 生成</p>
    <h1 className="mt-1 text-3xl font-bold">把画面画出来</h1>
    <p className="mt-1 text-sm text-neutral-400">
      Midjourney V8.2 与 EVA 生图模型（27 个）统一在此选择。MJ 一次 4 张可放大；EVA 模型待开启，开关关闭时不扣积分。
      {mjReady === false && <span className="text-amber-300"> 当前为演示模式：返回占位图，不是 AI 生成，充值接入后显示真实图片。</span>}
      {mjReady === true && <span className="text-emerald-300"> 接口已接通。</span>}
    </p>
    <section className="mt-6 rounded-2xl border border-white/10 bg-[#1a1712] p-5">
      <h2 className="mb-3 font-semibold">选择模型</h2>
      <div className="space-y-2">{IMAGE_MODELS.map(m => {
        const s = m.id === "mj-fast" ? "fast" : "relax";
        return <button key={m.id} type="button" onClick={() => { setSpeed(s); setEvaId(null); }}
          className={`w-full rounded-xl border p-3 text-left ${!evaId && speed === s ? "border-amber-400 bg-amber-400/10" : "border-white/10 bg-neutral-900"}`}>
          <span className="flex justify-between"><span className="font-medium">{m.name}{m.badge ? ` · ${m.badge}` : ""}</span>
          <span className="text-amber-400">{m.credits} ⚡/次</span></span>
          <span className="mt-1 block text-xs text-neutral-400">{m.desc}</span>
        </button>;
      })}</div>
      <h3 className="mb-2 mt-5 text-sm font-semibold text-neutral-300">EVA 生图模型 · 27 个 · 待开启</h3>
      <div className="mb-2 flex flex-wrap gap-2">{families.map(f => (
        <button key={f} type="button" onClick={() => setFamily(f)}
          className={`min-h-11 rounded-full px-3 py-1.5 text-xs ${family === f ? "bg-amber-500 text-black" : "bg-neutral-800"}`}>{f}</button>))}</div>
      <div className="grid max-h-72 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
        {EVA_IMAGE_PUBLIC.filter(m => family === "全部" || m.family === family).map(m => (
          <button key={m.id} type="button" onClick={() => setEvaId(m.id)}
            className={`min-h-11 rounded-xl border p-3 text-left ${evaId === m.id ? "border-amber-400 bg-amber-400/10" : "border-white/10 bg-neutral-900"}`}>
            <span className="flex justify-between gap-2"><span className="font-medium">{m.name}</span>
            <span className="shrink-0 text-amber-400">{m.priceKnown ? `${m.creditsPerImage} ⚡/张起` : "价格待核实"}</span></span>
            <span className="mt-1 block text-xs text-neutral-400">{m.family} · 待开启{m.priceKnown ? "" : " · 未开放收费"}</span>
          </button>))}
      </div>
      <h2 className="mb-2 mt-6 font-semibold">提示词</h2>
      <textarea value={prompt} onChange={e => setPrompt(e.target.value)} maxLength={1000} rows={4}
        placeholder="例如：黄昏旧城区屋顶，晾衣绳上挂着白衬衫，胶片颗粒，浅景深（支持 MJ 参数如 --s 250 --no text）"
        className="w-full resize-none rounded-xl border border-white/10 bg-neutral-900 p-3 text-base outline-none focus:border-amber-400" />
      <div className="mt-3 flex flex-wrap gap-2">{["9:16", "16:9", "1:1", "3:4", "4:3", "21:9", "2:3", "3:2", "4:5", "5:4"].map(a => (
        <button key={a} type="button" onClick={() => setAspect(a)}
          className={`min-h-11 rounded-full px-4 py-2 text-sm ${aspect === a ? "bg-amber-500 text-black" : "bg-neutral-800"}`}>{a}</button>))}</div>
      <button type="button" onClick={generate} disabled={busy}
        className="mt-5 min-h-11 w-full rounded-xl bg-amber-500 py-3 font-semibold text-black disabled:bg-neutral-700 disabled:text-neutral-400">
        {busy ? (statusText ?? "生成中…") : evaModel ? `生成图片 · ${evaModel.name} · 待开启` : `生成图片 · ${model.name}${mjReady === false ? "（演示）" : ""}`}</button>
      {busy && <p className="mt-2 text-center text-xs text-neutral-400">MJ 出图需要 1-2 分钟，不要关闭页面</p>}
      {error && <p className="mt-3 rounded-lg bg-red-500/15 px-3 py-2 text-sm text-red-300">{error}</p>}
      {task && task.images.length > 0 && <div className="mt-5">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-2 lg:grid-cols-4">{task.images.map((img, i) => (
          <div key={i} className="overflow-hidden rounded-xl border border-white/10 bg-neutral-900">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={img} alt={`生成图 ${i + 1}`} className="aspect-[9/16] w-full object-cover" />
            <div className="flex gap-2 p-2">
              <a href={img} download={`mj-${i + 1}.png`} target="_blank" rel="noreferrer"
                className="flex min-h-11 flex-1 items-center justify-center rounded-lg bg-emerald-500 py-2 text-center text-sm font-semibold text-white">下载</a>
              <button type="button" onClick={() => upscale(i + 1)} disabled={upBusy !== null}
                className="min-h-11 flex-1 rounded-lg bg-neutral-800 py-2 text-sm font-semibold disabled:text-neutral-500">
                {upBusy === i + 1 ? "放大中…" : "放大"}</button>
            </div>
          </div>))}</div>
        {task.demo
          ? <p className="mt-2 text-xs text-amber-300">演示模式：这是本地生成的占位图，不是 AI 绘图结果。接通 MJ 接口后显示真实图片。</p>
          : <p className="mt-2 text-xs text-neutral-400">图片链接 7 天后失效，请及时下载保存。</p>}
      </div>}
      {upscaled && upscaled.images[0] && <div className="mt-5">
        <h3 className="mb-2 font-semibold">放大结果</h3>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={upscaled.images[0]} alt="放大图" className="mx-auto max-h-[640px] rounded-xl" />
        <a href={upscaled.images[0]} download="mj-upscale.png" target="_blank" rel="noreferrer"
          className="mt-4 flex min-h-11 items-center justify-center rounded-xl bg-emerald-500 py-3 text-center font-semibold text-white">下载大图</a>
      </div>}
    </section>
    <section className="mt-6 rounded-2xl border border-white/10 bg-[#1a1712] p-5">
      <h2 className="mb-3 font-semibold">最近生成{cloudHistory ? "（云端）" : "（本浏览器）"}</h2>
      {history.length === 0 ? <p className="text-sm text-neutral-400">暂无记录。登录后历史记录云端保存，换设备也能看。</p> :
      <ul className="space-y-2">{history.map(h => <li key={h.id} className="flex items-center gap-3 rounded-xl bg-neutral-900 px-4 py-3 text-sm">
        {h.images[0]
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={h.images[0]} alt="" className="h-12 w-12 shrink-0 rounded-lg object-cover" />
          : <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-neutral-800 text-xs text-neutral-500">{h.status}</span>}
        <span className="min-w-0 flex-1 truncate">{h.prompt}</span>
        <span className="shrink-0 text-xs text-neutral-500">{h.aspect} · {h.action === "upscale" ? "放大" : h.speed}{h.demo ? " · 演示" : ""}</span>
      </li>)}</ul>}
    </section>
  </div></main>;
}

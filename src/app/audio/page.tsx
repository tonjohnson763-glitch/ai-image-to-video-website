"use client";
import { useEffect, useState } from "react";
import { History, useHistory } from "./History";
export default function AudioPage() {
  const [prompt, setPrompt] = useState("");
  const [cap, setCap] = useState(4);
  const [busy, setBusy] = useState(false);
  const [version, refresh] = useState(0);
  const history = useHistory(version);
  const [msg, setMsg] = useState("");
  const [audioUrl, setAudioUrl] = useState("");
  const [audioOpen, setAudioOpen] = useState<boolean | null>(null);
  useEffect(() => { fetch("/api/mode?scope=audio", { cache: "no-store" }).then((r) => r.json()).then((d) => setAudioOpen(d.audioOpen === true)).catch(() => setAudioOpen(false)); }, []);
  async function generate() {
    if (!prompt.trim() || busy) return;
    setBusy(true); setMsg("生成中…"); setAudioUrl("");
    try {
      const fp = JSON.stringify({ prompt: prompt.trim(), cap });
      let intentKey = "";
      try { const saved = JSON.parse(sessionStorage.getItem("keylife-audio-intent") || "null"); if (saved?.fp === fp && saved?.key) intentKey = saved.key; } catch {}
      if (!intentKey) { intentKey = crypto.randomUUID(); try { sessionStorage.setItem("keylife-audio-intent", JSON.stringify({ fp, key: intentKey })); } catch {} }
      const clearIntent = () => { try { sessionStorage.removeItem("keylife-audio-intent"); } catch {} };
      const r = await fetch("/api/gen/audio", {
        method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": intentKey },
        body: JSON.stringify({ prompt, seconds: cap }),
      });
      const d = await r.json();
      if (!r.ok && r.status !== 202) { if (r.status !== 503) clearIntent(); setMsg(d.error ?? "生成失败"); return; }
      const id = d.id;
      history.show(0);
      for (let i = 0; i < 60; i++) {
        await new Promise((s) => setTimeout(s, 5000));
        const sr = await fetch(`/api/gen/audio/status/${id}`, { cache: "no-store" });
        const sd = await sr.json();
        if (sd.status === "succeeded") { clearIntent(); setAudioUrl(sd.audioUrl); setMsg(`完成，扣 ${sd.credits} 积分`); return; }
        if (sd.status === "failed") { clearIntent(); setMsg(sd.error ?? "生成失败，已退积分"); return; }
      }
      setMsg("仍在生成，请稍后重试查看");
    } catch { setMsg("网络异常，请重试"); } finally { refresh(n => n + 1); setBusy(false); }
  }
  return (
    <main className="mx-auto max-w-2xl px-4 pb-24 pt-6 text-[#132F2B] md:pl-20">
      <div className="flex items-center gap-2.5"><span aria-label="Keylife" className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[#007F62] to-[#0B3D32] shadow-md shadow-[#007F62]/25 ring-1 ring-[#83E3BF]/50 text-lg font-black tracking-tight text-white"><span aria-hidden="true" className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-[#FFB348]" />K</span><h1 className="text-xl font-bold tracking-tight sm:text-2xl"><span className="text-[#007F62]">Keylife</span> 音频 · 配音+音效</h1></div>
      <p className="mt-1 text-sm text-[#6B8F81]">Seed Audio 1.5 · 0.3 积分/秒，按实际时长结算，失败退积分</p>
      <p className="mt-2 rounded-xl bg-[#E6F4EE] px-3 py-2 text-sm text-[#132F2B]">配音与动作音效可同时生成，用提示词区分：写台词和音色生成配音，写动作声、环境声生成音效，也可同一段一起写。</p>
      <div className="my-4 flex flex-wrap justify-between gap-2 rounded-xl bg-[#E8F6EF] px-4 py-3 text-sm" role="status">
        {history.data ? <><span className="break-all">{history.data.email}</span><strong>余额 {history.data.credits} 积分</strong></> : history.notice}
      </div>
      {audioOpen === false && <p role="alert" className="mt-3 rounded-xl bg-[#FFF3E0] px-3 py-2 text-sm text-[#8A5A00]">音频待开启：专用密钥未配置，暂不能生成，不会扣积分。开启后此提示自动消失。</p>}
      <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} rows={6} maxLength={10000}
        placeholder="描述台词、音色、音效和氛围，例如：少女剑客冷声说「雪落神殿，剑鸣未止」，伴随风雪声与剑鸣"
        className="mt-4 w-full rounded-2xl border border-[#D5E1DE] bg-white p-3 text-sm outline-none focus:border-[#007F62]" />
      <div className="mt-3 flex flex-wrap items-center gap-3 rounded-2xl bg-[#E6F4EE] p-3">
        <label className="text-sm font-medium">时长
          <input type="number" min={1} max={60} step={1} value={cap} onChange={(e) => setCap(Math.min(60, Math.max(1, Math.round(Number(e.target.value) || 1))))} className="ml-2 w-20 rounded-xl border border-[#D5E1DE] bg-white px-3 py-2" /> 秒
        </label>
        <input aria-label="音频秒数" type="range" min={1} max={60} step={1} value={cap} onChange={(e) => setCap(Number(e.target.value))} className="min-w-40 flex-1 accent-[#007F62]" />
        <span className="text-sm">0.3积分/秒 · 冻结{Math.ceil(0.3 * cap * 1.5 * 10) / 10}积分，按实际秒结算</span>
      </div>
      <button type="button" onClick={generate} disabled={busy || !prompt.trim() || audioOpen !== true}
        className="mt-4 min-h-11 w-full rounded-xl bg-[#007F62] text-white disabled:opacity-50">
        {busy ? "生成中…" : audioOpen === null ? "检查状态…" : audioOpen ? "生成音频" : "音频待开启"}
      </button>
      {msg && <p className="mt-3 text-sm text-[#4E6E62]" role="status">{msg}</p>}
      {audioUrl && <audio controls src={audioUrl} className="mt-4 w-full" />}
      <History {...history} />
    </main>
  );
}

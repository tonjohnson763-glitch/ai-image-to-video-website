"use client";
import { useEffect, useState } from "react";
import { audioHold, settleAudio, type AudioOption } from "@/lib/audio-catalog";
import type { AudioDelivery } from "@/lib/audio-media";
import { History, Output, useHistory } from "./History";

const field = "mt-1 block min-h-11 w-full min-w-0 rounded-xl border border-[#BFD4CB] bg-white px-3 py-2 text-base focus:border-[#007F62]";
export default function AudioPage() {
  const [models, setModels] = useState<AudioOption[]>([]);
  const [id, select] = useState("");
  const model = models.find(m => m.id === id) ?? models[0];
  const [prompt, setPrompt] = useState("");
  const [cap, setCap] = useState(4);
  const [busy, setBusy] = useState(false);
  const [version, refresh] = useState(0);
  const history = useHistory(version);
  const [msg, setMsg] = useState("");
  const [result, setResult] = useState<AudioDelivery>();
  const [audioOpen, setAudioOpen] = useState<boolean | null>(null);
  useEffect(() => {
    fetch("/api/mode?scope=audio", { cache: "no-store" }).then(r => r.json()).then(d => {
      setModels(d.audioModels ?? []);
      setAudioOpen(d.audioOpen === true);
    }).catch(() => setAudioOpen(false));
  }, []);

  async function generate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !model) return;
    const data = new FormData(event.currentTarget);
    const fields: Record<string, string | number> = {};
    for (const [key, value] of data) {
      fields[key] = ["speed","start","end","fadeIn","fadeOut"].includes(key) ? Number(value) : String(value).trim();
    }
    const request = { ...fields, model: model.id, seconds: cap, expectedUserId: history.data?.userId };
    setBusy(true); setMsg("处理中…"); setResult(undefined);
    try {
      // Keep prompts and signed source URLs out of browser storage.
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(request)));
      const fp = Array.from(new Uint8Array(digest)).join("-");
      const storageKey = "keylife-audio-intent";
      let intentKey = "";
      try {
        const saved = JSON.parse(sessionStorage.getItem(storageKey) || "null");
        if (saved?.fp === fp && saved?.key) intentKey = saved.key;
      } catch {}
      if (!intentKey) {
        intentKey = crypto.randomUUID();
        try { sessionStorage.setItem(storageKey, JSON.stringify({ fp, key: intentKey })); } catch {}
      }
      const clearIntent = () => { try { sessionStorage.removeItem(storageKey); } catch {} };
      const r = await fetch("/api/gen/audio", {
        method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": intentKey },
        body: JSON.stringify(request),
      });
      let d = await r.json();
      if (!r.ok) {
        if (r.status < 500) clearIntent();
        setMsg(d.error ?? "提交失败"); return;
      }
      const ref = d.id;
      history.show(0);
      for (let i = 0; i < 170; i++) {
        if (d.status === "succeeded") {
          clearIntent(); setResult(d); setMsg(`完成，扣 ${d.credits} 积分`); return;
        }
        if (d.status === "failed") { clearIntent(); setMsg(d.error ?? "生成失败"); return; }
        await new Promise(s => setTimeout(s, 5000));
        const sr = await fetch("/api/gen/audio/status/" + encodeURIComponent(ref), { cache: "no-store" });
        if (sr.ok) d = await sr.json();
        else if (sr.status < 500) break;
      }
      setMsg("请在我的音频中查询进度");
    } catch { setMsg("网络异常，请重试"); } finally { refresh(n => n + 1); setBusy(false); }
  }
  const kind = model?.input;
  const text = ["speech", "prompt", "edit", "reference"].includes(kind);
  const groups = Array.from(new Set(models.map(m => m.group)));
  return (
    <main className="mx-auto max-w-2xl px-4 pb-28 pt-6 text-[#132F2B] md:pl-20">
      <h1 className="text-xl font-bold tracking-tight sm:text-2xl"><span className="text-[#007F62]">Keylife</span> 音频工作台</h1>
      <div className="my-4 flex flex-wrap justify-between gap-2 rounded-xl bg-[#E8F6EF] px-4 py-3 text-sm" role="status">
        {history.data ? <><span className="break-all">{history.data.email}</span><strong>余额 {history.data.credits} 积分</strong></> : history.notice}
      </div>
      {audioOpen === false && <p role="alert">音频待开启，暂不能生成，不会扣积分。</p>}
      <form onSubmit={generate}>
        <fieldset disabled={busy} className="min-w-0 space-y-4 text-sm">
          <label className="block font-medium">音频模型 · {models.length} 个
            <select className={field} value={model?.id ?? ""} onChange={e => {
              select(e.target.value); setMsg(""); setResult(undefined);
            }}>
              {groups.map(g => <optgroup key={g} label={g}>
                {models.filter(m => m.group === g).map(m =>
                  <option key={m.id} value={m.id}>{m.name} · {m.rate} 积分/{m.unit}</option>)}
              </optgroup>)}
            </select>
          </label>
          {model && <div key={model.id} className="space-y-3">
            {model.name === "Seed Audio 1.5" && <p>配音与动作音效可同时生成，用提示词区分台词、音色和环境声，也可同一段一起写。</p>}
            {text && <label className="block">{kind === "speech" || kind === "reference" ? "朗读文本" : "创作描述"}
              <textarea required className={field} name="prompt" value={prompt} rows={4} maxLength={10000} onChange={e => setPrompt(e.target.value)} />
            </label>}
            {kind === "speech" && <label className="block">音色 ID（选填）<input className={field} name="voice" maxLength={128} /></label>}
            {kind !== "prompt" && kind !== "speech" && <label className="block">
              {kind === "concat" ? "第一条音轨 ID" : kind === "reference" ? "参考音频 HTTPS 地址" :
                model.group === "语音识别" ? "待转写音频 HTTPS 地址" : "音频 HTTPS 地址或音轨 ID"}
              <input required className={field} name="source" maxLength={8192} />
            </label>}
            {kind === "concat" && <label className="block">第二条音轨 ID<input required className={field} name="secondSource" /></label>}
            {kind === "speed" && <label className="block">播放倍速<input className={field} name="speed" type="number" required min={0.5} max={2} step={0.01} defaultValue={1.25} /></label>}
            {(kind === "crop" || kind === "fade") && <div className="grid grid-cols-2 gap-3">
              <label>{kind === "crop" ? "起点" : "淡入"}（秒）<input name={kind === "crop" ? "start" : "fadeIn"} type="number" required min={0} step={0.1} defaultValue={kind === "crop" ? 0 : 1} className={field} /></label>
              <label>{kind === "crop" ? "终点" : "淡出"}（秒）<input name={kind === "crop" ? "end" : "fadeOut"} type="number" required min={0} step={0.1} defaultValue={kind === "crop" ? 10 : 1} className={field} /></label>
            </div>}
            {model.unit === "秒" && <label className="block">{model.group === "语音识别" ? "预计音频时长" : "目标时长"} · {cap} 秒
              <input aria-label="音频秒数" type="range" min={1} max={60} step={1} value={cap} onChange={e => setCap(Number(e.target.value))} className="block h-11 w-full accent-[#007F62]" />
            </label>}
            <div className="rounded-xl bg-[#E6F4EE] px-3 py-3">
              {model.rate ? <>{model.rate} 积分/{model.unit} · 最低 {model.minimum ?? 0.1} 积分
                {model.unit === "秒" && <p>按 {cap} 秒预计扣 {settleAudio(model, audioHold(model, prompt, cap), cap)} 积分。冻结额含 50% 时长预留，按 0.1 积分向上取整，适用最低价。</p>}
                <p className="mt-1 font-semibold">冻结 {audioHold(model, prompt, cap)} 积分{(model.unit === "秒" || model.tokenHold) && "，按实际用量结算，退还差额"}</p></> : "免费 · 不冻结积分"}
            </div>
            <button type="submit" disabled={audioOpen !== true || (text && !prompt.trim())}
              className="min-h-12 w-full rounded-xl bg-[#007F62] font-medium text-white disabled:opacity-50">
              {busy ? "处理中…" : model.group === "语音识别" ? "转写音频" : kind === "prompt" || kind === "speech" || kind === "reference" ? "生成音频" : "处理音频"}
            </button>
          </div>}
        </fieldset>
      </form>
      {msg && <p className="mt-3 text-sm text-[#4E6E62]" role="status">{msg}</p>}
      {result && <Output {...result} />}
      <History {...history} />
    </main>
  );
}

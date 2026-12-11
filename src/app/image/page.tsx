"use client";
import { useState } from "react";
import { IMAGE_MODELS } from "@/lib/models";

interface Item { id:string; prompt:string; aspect:string; model:string; img:string; createdAt:string; }
const KEY="image-history";
function readHistory():Item[]{ try{const r=localStorage.getItem(KEY);const p=r?JSON.parse(r):[];return Array.isArray(p)?p:[];}catch{return[];} }
function demoImage(prompt:string, aspect:string){
  const [w,h]=aspect==="9:16"?[540,960]:aspect==="1:1"?[800,800]:[960,540];
  const text=prompt.slice(0,40).replace(/[<>&"]/g,"");
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2a2118"/><stop offset="1" stop-color="#0f2a2e"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><circle cx="${w*0.7}" cy="${h*0.3}" r="${w*0.16}" fill="#e8b34b" opacity="0.85"/><text x="40" y="${h-90}" fill="#f5efe6" font-size="30" font-family="sans-serif">${text}</text><text x="40" y="${h-45}" fill="#e8b34b" font-size="22" font-family="sans-serif">演示占位图 · 非 AI 生成</text></svg>`;
  return "data:image/svg+xml;charset=utf-8,"+encodeURIComponent(svg);
}
export default function ImagePage(){
  const [modelId,setModelId]=useState("image-fast");
  const [prompt,setPrompt]=useState(()=>typeof window==="undefined"?"":(new URLSearchParams(window.location.search).get("prompt")??localStorage.getItem("assistant-prompt")??""));
  const [aspect,setAspect]=useState("9:16");
  const [busy,setBusy]=useState(false);
  const [result,setResult]=useState<string|null>(null);
  const [history,setHistory]=useState<Item[]>(()=>typeof window==="undefined"?[]:readHistory());
  const [error,setError]=useState<string|null>(null);
  function generate(){
    if(!prompt.trim()){setError("请填写提示词");return;}
    setError(null);setBusy(true);setResult(null);
    setTimeout(()=>{
      const img=demoImage(prompt.trim(),aspect);
      setResult(img);setBusy(false);
      const item:Item={id:String(Date.now()),prompt:prompt.trim(),aspect,model:modelId,img,createdAt:new Date().toISOString()};
      setHistory(old=>{const next=[item,...old].slice(0,10);try{localStorage.setItem(KEY,JSON.stringify(next));}catch{}return next;});
    },1500);
  }
  return <main className="min-h-screen bg-[#12100d] text-neutral-100"><div className="mx-auto max-w-3xl px-4 py-8">
    <p className="text-xs tracking-[0.3em] text-amber-400">IMAGE / 生成</p>
    <h1 className="mt-1 text-3xl font-bold">把画面画出来</h1>
    <p className="mt-1 text-sm text-neutral-400">写清主体、构图和光线，剩下的交给模型。演示模式返回占位图，不是 AI 生成，也不是 MidJourney 官方服务。</p>
    <section className="mt-6 rounded-2xl border border-white/10 bg-[#1a1712] p-5">
      <h2 className="mb-3 font-semibold">选择模型</h2>
      <div className="space-y-2">{IMAGE_MODELS.map(m=>(
        <button key={m.id} type="button" onClick={()=>setModelId(m.id)}
          className={`w-full rounded-xl border p-3 text-left ${modelId===m.id?"border-amber-400 bg-amber-400/10":"border-white/10 bg-neutral-900"}`}>
          <span className="flex justify-between"><span className="font-medium">{m.name}{m.badge?` · ${m.badge}`:""}</span>
          <span className="text-amber-400">{m.credits} ⚡/次</span></span>
          <span className="mt-1 block text-xs text-neutral-400">{m.desc}</span>
        </button>))}</div>
      <h2 className="mb-2 mt-6 font-semibold">提示词</h2>
      <textarea value={prompt} onChange={e=>setPrompt(e.target.value)} maxLength={500} rows={4}
        placeholder="例如：黄昏旧城区屋顶，晾衣绳上挂着白衬衫，胶片颗粒，浅景深"
        className="w-full resize-none rounded-xl border border-white/10 bg-neutral-900 p-3 text-sm outline-none focus:border-amber-400"/>
      <div className="mt-3 flex gap-2">{["9:16","1:1","16:9"].map(a=>(
        <button key={a} type="button" onClick={()=>setAspect(a)}
          className={`rounded-full px-4 py-2 text-sm ${aspect===a?"bg-amber-500 text-black":"bg-neutral-800"}`}>{a}</button>))}</div>
      <button type="button" onClick={generate} disabled={busy}
        className="mt-5 w-full rounded-xl bg-amber-500 py-3 font-semibold text-black disabled:bg-neutral-700 disabled:text-neutral-400">
        {busy?"生成中…":"生成图片（演示）"}</button>
      {error&&<p className="mt-3 rounded-lg bg-red-500/15 px-3 py-2 text-sm text-red-300">{error}</p>}
      {result&&<div className="mt-5">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={result} alt="演示占位图" className="mx-auto max-h-[520px] rounded-xl"/>
        <a href={result} download="演示图片.svg" className="mt-4 block rounded-xl bg-emerald-500 py-3 text-center font-semibold text-white">下载图片</a>
        <p className="mt-2 text-xs text-amber-300">演示模式：这是本地生成的占位图，不是 AI 绘图结果。接通文生图 API 后显示真实图片。</p>
      </div>}
    </section>
    <section className="mt-6 rounded-2xl border border-white/10 bg-[#1a1712] p-5">
      <h2 className="mb-3 font-semibold">最近生成（本浏览器）</h2>
      {history.length===0?<p className="text-sm text-neutral-400">暂无记录。</p>:
      <ul className="space-y-2">{history.map(h=><li key={h.id} className="flex justify-between gap-3 rounded-xl bg-neutral-900 px-4 py-3 text-sm">
        <span className="truncate">{h.prompt}</span><span className="shrink-0 text-xs text-neutral-500">{h.aspect} · 演示</span></li>)}</ul>}
    </section>
  </div></main>;
}

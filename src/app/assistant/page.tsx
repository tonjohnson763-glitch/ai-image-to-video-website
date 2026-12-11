"use client";
import { useState } from "react";
import Link from "next/link";

const TYPES=[
 {id:"dance",label:"舞蹈视频",tpl:(s:string)=>`${s}随着轻快节奏自然律动，肩膀手臂动作流畅，发丝轻轻摆动，表情放松微笑，背景保持不变，镜头缓慢推进，竖屏 9:16，画面稳定清晰`},
 {id:"commerce",label:"带货产品",tpl:(s:string)=>`${s}在干净台面上缓慢旋转展示，表面光泽流动，双手自然拿起使用，背景简洁明亮，突出质感细节，镜头环绕特写`},
 {id:"drama",label:"短剧分镜",tpl:(s:string)=>`${s}，电影感光影，人物表情细腻，动作连贯，背景有纵深层次，镜头缓慢推进，音画同步，台词清晰`},
 {id:"landscape",label:"风景氛围",tpl:(s:string)=>`${s}，云雾缓缓流动，阳光洒下光束，远景层层叠叠，画面宁静辽阔，镜头缓慢拉远`},
 {id:"image",label:"文生图",tpl:(s:string)=>`${s}，主体清晰，构图讲究，柔和光线，胶片颗粒，浅景深，高细节`},
];
export default function AssistantPage(){
  const [type,setType]=useState("dance");
  const [subject,setSubject]=useState("");
  const [output,setOutput]=useState("");
  const [copied,setCopied]=useState(false);
  function build(){
    const s=subject.trim()||"一位年轻创作者在夜景阳台上";
    setOutput(TYPES.find(t=>t.id===type)!.tpl(s));setCopied(false);
  }
  function save(){ if(output) localStorage.setItem("assistant-prompt",output); }
  return <main className="min-h-screen bg-[#12100d] text-neutral-100"><div className="mx-auto max-w-3xl px-4 py-8">
    <p className="text-xs tracking-[0.3em] text-amber-400">ASSISTANT / 助手</p>
    <h1 className="mt-1 text-3xl font-bold">提示词助手</h1>
    <p className="mt-1 text-sm text-neutral-400">本地模板生成，不调外部接口、不花钱。选类型、写主体，一键拼出可用的视频/图片提示词。</p>
    <section className="mt-6 rounded-2xl border border-white/10 bg-[#1a1712] p-5">
      <div className="flex flex-wrap gap-2">{TYPES.map(t=>(
        <button key={t.id} type="button" onClick={()=>setType(t.id)}
          className={`rounded-full px-4 py-2 text-sm ${type===t.id?"bg-amber-500 text-black":"bg-neutral-800"}`}>{t.label}</button>))}</div>
      <textarea value={subject} onChange={e=>setSubject(e.target.value)} rows={3} maxLength={200}
        placeholder="写主体，例如：黑长发女孩穿酒红丝绒裙在夜景阳台 / 一瓶香水在晨光窗台"
        className="mt-4 w-full resize-none rounded-xl border border-white/10 bg-neutral-900 p-3 text-sm outline-none focus:border-amber-400"/>
      <button type="button" onClick={build} className="mt-4 w-full rounded-xl bg-amber-500 py-3 font-semibold text-black">生成提示词</button>
      {output&&<div className="mt-5">
        <p className="rounded-xl bg-neutral-900 p-4 text-sm leading-relaxed">{output}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" onClick={async()=>{try{await navigator.clipboard.writeText(output);setCopied(true);}catch{}}}
            className="rounded-full bg-neutral-800 px-4 py-2 text-sm">{copied?"已复制":"复制提示词"}</button>
          <Link href="/" onClick={save} className="rounded-full bg-amber-500 px-4 py-2 text-sm font-semibold text-black">带到视频页生成</Link>
          <Link href="/image" onClick={save} className="rounded-full bg-neutral-800 px-4 py-2 text-sm">带到图片页生成</Link>
        </div>
      </div>}
      <ul className="mt-6 list-disc space-y-1 pl-5 text-sm text-neutral-400">
        <li>主体 + 动作 + 环境 + 光线 + 运镜，五段写全效果最稳。</li>
        <li>舞蹈类写清节奏和身体部位，带货类写清产品材质和特写。</li>
        <li>生成后到视频页选 Seedance 2.5，人物一致性通常更好。</li>
      </ul>
    </section>
  </div></main>;
}

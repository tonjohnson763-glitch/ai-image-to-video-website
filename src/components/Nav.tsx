"use client";
import { usePathname } from "next/navigation";
const ITEMS=[
  {href:"/",label:"视频",icon:"▶"},
  {href:"/image",label:"图片",icon:"▣"},
  {href:"/assistant",label:"助手",icon:"✦"},
  {href:"/canvas",label:"无限画布",icon:"⬡"},
];
export default function Nav(){
  const path=usePathname();
  if(path==="/canvas") return null;
  return (
    <nav className="fixed inset-x-0 bottom-0 z-50 border-t border-white/10 bg-[#12100d]/95 backdrop-blur">
      <div className="mx-auto grid max-w-xl grid-cols-4">
        {ITEMS.map(i=>{
          const active=path===i.href;
          return <a key={i.href} href={i.href}
            className={`flex flex-col items-center gap-0.5 py-2.5 text-xs ${active?"text-amber-400":"text-neutral-400 hover:text-neutral-200"}`}>
            <span className="text-base leading-none">{i.icon}</span>{i.label}</a>;
        })}
      </div>
    </nav>
  );
}

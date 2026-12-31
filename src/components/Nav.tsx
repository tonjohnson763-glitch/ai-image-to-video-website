"use client";
import { usePathname } from "next/navigation";
// LibTV 式导航：桌面端左侧竖排工具栏，手机端底部导航
const ITEMS = [
  { href: "/", label: "视频", icon: "▶" },
  { href: "/image", label: "图片", icon: "▣" },
  { href: "/language", label: "语言", icon: "✎" },
  { href: "/audio", label: "音频", icon: "♪" },
  { href: "/canvas", label: "无限画布", icon: "⬡" },
  { href: "/#my-projects", label: "我的作品", icon: "★" },
];
export default function Nav() {
  const path = usePathname();
  if (path === "/canvas") return null;
  return (
    <nav className="site-nav fixed z-50 border-slate-200 bg-[#FFFFFF]/95 pb-[env(safe-area-inset-bottom)] backdrop-blur inset-x-0 bottom-0 border-t md:inset-x-auto md:bottom-auto md:left-0 md:top-0 md:h-full md:w-16 md:border-r md:border-t-0 md:pb-0">
      <div className="mx-auto grid h-[60px] max-w-xl grid-cols-6 md:h-auto md:flex md:h-full md:flex-col md:items-center md:gap-1 md:pt-4">
        <span className="mb-3 hidden h-10 w-10 items-center justify-center rounded-xl bg-[#2563EB] text-lg font-black text-white md:flex">K</span>
        {ITEMS.map((i) => {
          const active = path === i.href.split("#")[0] && !i.href.includes("#");
          return (
            <a key={i.href} href={i.href} title={i.label} aria-current={active ? "page" : undefined}
              className={`hm-nav-item flex min-h-11 flex-col items-center justify-center gap-0.5 py-1.5 text-[11px] md:w-14 md:rounded-xl md:py-3 ${active ? "text-[#2563EB] md:bg-[#2563EB]/10" : "text-[#64748B] hover:text-slate-900 md:hover:bg-slate-100"}`}>
              <span className="text-[18px] leading-none">{i.icon}</span>
              <span className="md:text-[10px]">{i.label}</span>
            </a>
          );
        })}
      </div>
    </nav>
  );
}

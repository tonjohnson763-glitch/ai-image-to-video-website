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
  { href: "/buy#support", label: "客服", icon: "☎" },
];
export default function Nav() {
  const path = usePathname();
  if (path === "/canvas") return null;
  return (
    <nav className="site-nav fixed z-50 border-[#D5E1DE] bg-[#F3F9F6]/95 pb-[env(safe-area-inset-bottom)] backdrop-blur inset-x-0 bottom-0 border-t md:inset-x-auto md:bottom-auto md:left-0 md:top-0 md:h-full md:w-16 md:border-r md:border-t-0 md:pb-0">
      <div className="mx-auto grid h-[60px] max-w-xl grid-cols-7 md:h-auto md:flex md:h-full md:flex-col md:items-center md:gap-1 md:pt-4">
        <span aria-label="Keylife" className="relative mb-3 hidden h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-[#007F62] to-[#0B3D32] shadow-md shadow-[#007F62]/25 ring-1 ring-[#83E3BF]/50 text-lg font-black tracking-tight text-white md:flex"><span aria-hidden="true" className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-[#FFB348]" />K</span>
        {ITEMS.map((i) => {
          const active = path === i.href.split("#")[0] && !i.href.includes("#");
          return (
            <a key={i.href} href={i.href} title={i.label} aria-current={active ? "page" : undefined}
              className={`hm-nav-item flex min-h-11 flex-col items-center justify-center gap-0.5 py-1.5 text-[11px] md:w-14 md:rounded-xl md:py-3 ${active ? "text-[#007F62] md:bg-[#007F62]/10" : "text-[#5F7A70] hover:text-[#132F2B] md:hover:bg-[#E6F4EE]"}`}>
              <span className="text-[18px] leading-none">{i.icon}</span>
              <span className="md:text-[10px]">{i.label}</span>
            </a>
          );
        })}
      </div>
    </nav>
  );
}

import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "离线 · keylife",
  robots: { index: false, follow: false },
};

// Static offline fallback: safe to precache later by a service worker.
// No data fetching, so it renders even when the network is gone.
export default function OfflinePage() {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center gap-4 px-6 py-16 text-center">
      <p className="text-5xl" aria-hidden="true">📡</p>
      <h1 className="text-2xl font-semibold">当前处于离线状态</h1>
      <p className="text-sm opacity-70">
        网络连接已中断，生成与同步暂时不可用。请检查网络后重试，已打开的页面内容不会丢失。
      </p>
      <nav className="flex flex-wrap justify-center gap-3" aria-label="离线导航">
        <Link href="/" className="rounded-full bg-[#132F2B] px-5 py-2 text-sm text-white">
          回到首页重试
        </Link>
        <Link href="/canvas" className="rounded-full border border-[#132F2B]/30 px-5 py-2 text-sm">
          打开画布
        </Link>
        <Link href="/image" className="rounded-full border border-[#132F2B]/30 px-5 py-2 text-sm">
          图片创作
        </Link>
      </nav>
    </main>
  );
}

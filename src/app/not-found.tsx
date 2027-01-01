import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "页面不存在 | keylife" };

export default function NotFound() {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center px-6 py-20 text-center">
      <p className="text-sm font-semibold tracking-widest text-emerald-700">404</p>
      <h1 className="mt-3 text-3xl font-bold">页面不存在</h1>
      <p className="mt-3 text-sm leading-6 opacity-70">链接可能已失效，或页面已经移动。回到创作台继续生成你的作品。</p>
      <div className="mt-8 flex flex-wrap justify-center gap-3">
        <Link href="/" className="rounded-full bg-[#132F2B] px-5 py-2.5 text-sm font-semibold text-white">回到视频创作</Link>
        <Link href="/image" className="rounded-full border border-[#132F2B]/20 px-5 py-2.5 text-sm font-semibold">去图片创作</Link>
        <Link href="/canvas" className="rounded-full border border-[#132F2B]/20 px-5 py-2.5 text-sm font-semibold">打开无限画布</Link>
      </div>
    </main>
  );
}

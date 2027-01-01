"use client";

import Link from "next/link";

// Error boundary: offer recovery without leaking error details to users.
export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center px-6 py-20 text-center">
      <p className="text-sm font-semibold tracking-widest text-red-600">出错了</p>
      <h1 className="mt-3 text-3xl font-bold">页面暂时无法加载</h1>
      <p className="mt-3 text-sm leading-6 opacity-70">请稍后重试；如果问题持续，请回到首页重新开始。你的已保存内容不会因此被删除。</p>
      <div className="mt-8 flex flex-wrap justify-center gap-3">
        <button type="button" onClick={() => reset()} className="rounded-full bg-[#132F2B] px-5 py-2.5 text-sm font-semibold text-white">重试</button>
        <Link href="/" className="rounded-full border border-[#132F2B]/20 px-5 py-2.5 text-sm font-semibold">回到首页</Link>
      </div>
    </main>
  );
}

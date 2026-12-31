"use client";
// 邮箱验证落地页：打开页面不消费 token（防邮件扫描器预取），点按钮才 POST 消费。
import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";

function VerifyInner() {
  const token = useSearchParams().get("token") ?? "";
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [msg, setMsg] = useState("");
  async function submit() {
    setState("busy");
    try {
      const res = await fetch("/api/auth/verify-email", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const d = (await res.json()) as { message?: string; error?: string };
      if (res.ok) { setState("done"); setMsg(d.message ?? "验证成功"); }
      else { setState("error"); setMsg(d.error ?? "链接无效或已过期，请重新申请"); }
    } catch { setState("error"); setMsg("网络出错，请重试"); }
  }
  return (
    <main className="mx-auto max-w-md px-4 py-16 text-slate-900">
      <h1 className="text-xl font-bold">验证邮箱</h1>
      <p className="mt-3 text-sm leading-6 text-slate-400">
        点击下方按钮完成验证（链接 24 小时内有效，只能用一次）。
      </p>
      {state === "done" ? (
        <p className="mt-6 rounded-xl bg-emerald-500/15 px-4 py-3 text-sm text-emerald-300">
          {msg}。<Link className="underline" href="/">回首页登录</Link>
        </p>
      ) : (
        <>
          <button type="button" onClick={submit} disabled={state === "busy" || !token}
            className="mt-6 min-h-11 w-full rounded-xl bg-[#2563EB] py-3 text-sm font-semibold text-white disabled:bg-slate-700 disabled:text-slate-400">
            {state === "busy" ? "验证中…" : "确认验证邮箱"}
          </button>
          {msg && <p className="mt-3 rounded-lg bg-red-500/15 px-3 py-2 text-sm text-red-300">{msg}</p>}
        </>
      )}
    </main>
  );
}

export default function VerifyPage() {
  return <Suspense fallback={<main className="p-16 text-slate-300">加载中…</main>}><VerifyInner /></Suspense>;
}

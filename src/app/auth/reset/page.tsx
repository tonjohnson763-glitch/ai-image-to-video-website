"use client";
// 重置密码落地页：打开页面不消费 token，提交新密码才 POST 消费；成功后不自动登录。
import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";

function ResetInner() {
  const token = useSearchParams().get("token") ?? "";
  const [password, setPassword] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [msg, setMsg] = useState("");
  async function submit() {
    setState("busy"); setMsg("");
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password }),
      });
      const d = (await res.json()) as { message?: string; error?: string };
      if (res.ok) { setState("done"); setMsg(d.message ?? "密码已重置"); }
      else { setState("error"); setMsg(d.error ?? "链接无效或已过期，请重新申请"); }
    } catch { setState("error"); setMsg("网络出错，请重试"); }
  }
  return (
    <main className="mx-auto max-w-md px-4 py-16 text-[#132F2B]">
      <h1 className="text-xl font-bold">重置密码</h1>
      <p className="mt-3 text-sm leading-6 text-[#9DBFAF]">
        设置新密码（链接 15 分钟内有效，只能用一次）。重置后全部设备会退出登录。
      </p>
      {state === "done" ? (
        <p className="mt-6 rounded-xl bg-emerald-500/15 px-4 py-3 text-sm text-emerald-300">
          {msg}。<Link className="underline" href="/">回首页登录</Link>
        </p>
      ) : (
        <>
          <label className="mt-6 block text-xs text-[#9DBFAF]">
            新密码（至少 8 位）
            <input type="password" autoComplete="new-password" value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 min-h-11 w-full rounded-xl border border-[#2A5246] bg-[#14332B] p-3 text-base text-[#EAF6F0] outline-none focus:border-[#83E3BF]" />
          </label>
          <button type="button" onClick={submit} disabled={state === "busy" || !token || password.length < 8}
            className="mt-4 min-h-11 w-full rounded-xl bg-[#007F62] py-3 text-sm font-semibold text-white disabled:bg-[#1E4439] disabled:text-[#9DBFAF]">
            {state === "busy" ? "提交中…" : "确认重置密码"}
          </button>
          {msg && <p className="mt-3 rounded-lg bg-red-500/15 px-3 py-2 text-sm text-red-300">{msg}</p>}
        </>
      )}
    </main>
  );
}

export default function ResetPage() {
  return <Suspense fallback={<main className="p-16 text-[#C4DCD2]">加载中…</main>}><ResetInner /></Suspense>;
}

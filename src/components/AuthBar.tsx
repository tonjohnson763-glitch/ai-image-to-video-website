// 顶部账号入口：登录/注册弹窗、登录状态、退出。
// 登录成功后通过 onAuthChange 通知首页加载云端历史；退出后恢复本地历史。
"use client";

import { useEffect, useState } from "react";

export interface AuthUserInfo {
  id: string;
  email: string;
  credits: number;
  createdAt: string;
}

export default function AuthBar({
  user,
  onAuthChange,
}: {
  user: AuthUserInfo | null;
  onAuthChange: (user: AuthUserInfo | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 首次加载查登录状态（异步请求后 setState，不触发 lint 规则）
  useEffect(() => {
    fetch("/api/auth/me")
      .then((r) => r.json())
      .then((d: { user?: AuthUserInfo | null }) => onAuthChange(d.user ?? null))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function submit() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/auth/${tab}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), password }),
      });
      const data = (await res.json()) as { user?: AuthUserInfo; error?: string };
      if (!res.ok || !data.user) {
        setError(data.error ?? "操作失败，请重试");
        return;
      }
      onAuthChange(data.user);
      setOpen(false);
      setPassword("");
    } catch {
      setError("网络出错，请检查后重试");
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    onAuthChange(null);
  }

  if (user) {
    return (
      <div className="flex flex-wrap items-center justify-end gap-2">
        <span className="max-w-56 truncate rounded-full bg-neutral-800 px-3 py-1 text-xs text-neutral-200" title={user.email}>
          👤 {user.email}
        </span>
        <span className="rounded-full bg-neutral-800 px-3 py-1 text-xs text-amber-300">
          {user.credits} ⚡
        </span>
        <button
          type="button"
          onClick={logout}
          className="min-h-11 rounded-full bg-neutral-800 px-4 py-2 text-sm text-neutral-300 hover:bg-neutral-700"
        >
          退出登录
        </button>
      </div>
    );
  }

  return (
    <>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => { setTab("login"); setError(null); setOpen(true); }}
          className="min-h-11 rounded-full bg-neutral-800 px-3 py-2 text-sm font-medium sm:px-4 text-neutral-100 hover:bg-neutral-700"
        >
          登录
        </button>
        <button
          type="button"
          onClick={() => { setTab("register"); setError(null); setOpen(true); }}
          className="min-h-11 rounded-full bg-[#FFAA0A] px-3 py-2 text-sm font-semibold text-black hover:bg-[#ffb52e] sm:px-4"
        >
          注册
        </button>
      </div>
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          onClick={() => setOpen(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#171719] p-6 text-neutral-100"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-semibold">
                {tab === "login" ? "登录账号" : "注册账号"}
              </h2>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="flex h-11 w-11 items-center justify-center rounded-full bg-neutral-800 text-sm text-neutral-300 hover:bg-neutral-700"
                aria-label="关闭"
              >
                ✕
              </button>
            </div>
            <p className="mb-4 text-xs leading-relaxed text-neutral-400">
              登录后生成记录保存在云端，换手机、换电脑也能查看。
            </p>
            <label className="mb-3 block text-xs text-neutral-400">
              邮箱
              <input
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="mt-1 min-h-11 w-full rounded-xl border border-neutral-700 bg-neutral-800 p-3 text-base text-neutral-100 outline-none focus:border-amber-400"
              />
            </label>
            <label className="mb-4 block text-xs text-neutral-400">
              密码{tab === "register" ? "（至少 8 位）" : ""}
              <input
                type="password"
                autoComplete={tab === "register" ? "new-password" : "current-password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") submit(); }}
                placeholder="请输入密码"
                className="mt-1 min-h-11 w-full rounded-xl border border-neutral-700 bg-neutral-800 p-3 text-base text-neutral-100 outline-none focus:border-amber-400"
              />
            </label>
            {error && (
              <p className="mb-3 rounded-lg bg-red-500/15 px-3 py-2 text-sm text-red-300">{error}</p>
            )}
            <button
              type="button"
              onClick={submit}
              disabled={busy || !email.trim() || !password}
              className="w-full rounded-xl bg-[#FFAA0A] py-3 text-sm font-semibold text-black transition hover:bg-[#ffb52e] disabled:cursor-not-allowed disabled:bg-neutral-700 disabled:text-neutral-400"
            >
              {busy ? "请稍候…" : tab === "login" ? "登录" : "注册并登录"}
            </button>
            <p className="mt-4 text-center text-xs text-neutral-400">
              {tab === "login" ? "还没有账号？" : "已经有账号？"}
              <button
                type="button"
                onClick={() => { setTab(tab === "login" ? "register" : "login"); setError(null); }}
                className="ml-1 text-amber-400 hover:underline"
              >
                {tab === "login" ? "去注册" : "去登录"}
              </button>
            </p>
          </div>
        </div>
      )}
    </>
  );
}

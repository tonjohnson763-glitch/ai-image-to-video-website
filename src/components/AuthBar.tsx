// 顶部账号入口：登录/注册/找回密码弹窗、登录状态、退出、重发验证信、改密。
// 注册/找回统一 202 防枚举，前端只显示统一提示；Turnstile 配了 site key 才加载。
"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { formatCredits } from "@/lib/credits";

export interface AuthUserInfo {
  id: string;
  email: string;
  credits: number;
  createdAt: string;
  emailVerified?: boolean;
}

declare global {
  interface Window {
    turnstile?: {
      render: (el: HTMLElement, opts: Record<string, unknown>) => string;
      reset: (id?: string) => void;
      remove?: (id?: string) => void;
    };
  }
}

const verificationFailure = "安全验证暂时无法加载，请检查网络后重新验证。如果你正在微信、QQ 或抖音中使用，请尝试在系统浏览器中打开。";

// Any page/control can open the login/register modal (e.g. clicking
// 生成 while logged out) without prop drilling.
export function openAuth(tab: "login" | "register" = "login") {
  window.dispatchEvent(new CustomEvent("keylife:open-auth", { detail: { tab } }));
}

export default function AuthBar({
  user,
  onAuthChange,
  onSalesChange,
  compact = false,
}: {
  compact?: boolean;
  user: AuthUserInfo | null;
  onSalesChange?: (enabled: boolean) => void;
  onAuthChange: (user: AuthUserInfo | null) => void;
}) {
  const [session, setSession] = useState<"pending" | "ready" | "failed">("pending");
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"login" | "register" | "forgot" | "code">("login");
  const [code, setCode] = useState("");
  const [codeSentEmail, setCodeSentEmail] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [siteKey, setSiteKey] = useState<string | null>();
  const [verificationError, setVerificationError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [loginChallenge, setLoginChallenge] = useState(false);
  const [resendChallenge, setResendChallenge] = useState(false);
  const pendingResend = useRef(false);
  const [turnstileToken, setTurnstileToken] = useState("");
  const turnstileRef = useRef<HTMLDivElement>(null);
  const authRevision = useRef(0);
  const widgetId = useRef<string | null>(null);

  useEffect(() => {
    const onOpen = (e: Event) => {
      const tab = (e as CustomEvent<{ tab?: string }>).detail?.tab;
      setTab(tab === "register" ? "register" : "login");
      setError(null); setNotice(null); setOpen(true);
    };
    window.addEventListener("keylife:open-auth", onOpen);
    return () => window.removeEventListener("keylife:open-auth", onOpen);
  }, []);

  useEffect(() => {
    const revision = ++authRevision.current;
    const controller = new AbortController();
    let timedOut = false;
    const timeout = window.setTimeout(() => { timedOut = true; controller.abort(); }, 8000);
    fetch("/api/auth/me", { cache: "no-store", signal: controller.signal })
      .then(async (r) => {
        const data = await r.json();
        if (!r.ok || !("user" in data)) throw Error();
        return data;
      })
      .then((d: { user?: AuthUserInfo | null; manualPaymentEnabled?: boolean }) => {
        if (controller.signal.aborted || authRevision.current !== revision) return;
        setSession("ready");
        onSalesChange?.(d.manualPaymentEnabled === true);
        onAuthChange(d.user ?? null);
      })
      .catch(() => {
        // Edge/network stall or failure must not block the page forever:
        // resolve as guest so content renders; login can be retried.
        if (authRevision.current === revision && (!controller.signal.aborted || timedOut)) {
          setSession("failed");
          onAuthChange(null);
        }
      })
      .finally(() => clearTimeout(timeout));
    return () => { clearTimeout(timeout); controller.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!open || siteKey !== undefined) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      controller.abort();
      setVerificationError(verificationFailure);
    }, 10_000);
    fetch("/api/auth/config", { signal: controller.signal })
      .then(async (r) => {
        if (!r.ok) throw Error("config");
        const data = await r.json();
        if (data.turnstileSiteKey !== null && (typeof data.turnstileSiteKey !== "string" || !data.turnstileSiteKey.trim())) throw Error("config");
        if (!controller.signal.aborted) {
          setVerificationError("");
          setSiteKey(data.turnstileSiteKey);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setVerificationError(verificationFailure);
      })
      .finally(() => clearTimeout(timeout));
    return () => { clearTimeout(timeout); controller.abort(); };
  }, [open, siteKey, attempt]);

  const needVerification = tab === "register" || tab === "forgot" || loginChallenge || resendChallenge;

  useEffect(() => {
    if (!open || !needVerification || !siteKey || !turnstileRef.current) return;
    const host = turnstileRef.current;
    let active = true;
    let generation = 0;
    let autoRetries = 0;
    let retryTimer: number | undefined;
    let compact = host.clientWidth < 300;
    const destroy = () => {
      generation++;
      if (widgetId.current !== null && window.turnstile?.remove) {
        try { window.turnstile.remove(widgetId.current); } catch { /* 已卸载 */ }
      }
      widgetId.current = null;
      setTurnstileToken("");
      host.replaceChildren();
    };
    const render = () => {
      if (!active || widgetId.current !== null) return;
      const current = ++generation;
      let renderFailed = false;
      const fail = (message: string) => {
        renderFailed = true;
        if (current !== generation) return;
        setTurnstileToken("");
        setVerificationError(message);
      };
      try {
        if (!window.turnstile) throw Error("script");
        widgetId.current = window.turnstile.render(host, {
          sitekey: siteKey,
          size: compact ? "compact" : "flexible",
          appearance: "interaction-only",
          callback: (t: string) => {
            if (current === generation) { setVerificationError(""); setTurnstileToken(t); }
          },
          "expired-callback": () => fail("验证已过期"),
          "timeout-callback": () => fail("验证超时"),
          "error-callback": (code?: string) => {
            if (current !== generation) return;
            renderFailed = true;
            // Tablet / in-app browsers often fail the first challenge load
            // (network to challenges.cloudflare.com). Retry twice before
            // giving up, and surface the error code for diagnosis.
            if (autoRetries < 2) {
              autoRetries++;
              setTurnstileToken("");
              setVerificationError("安全验证加载失败，正在自动重试…");
              retryTimer = window.setTimeout(() => {
                if (!active) return;
                destroy();
                render();
              }, 1500);
              return;
            }
            fail(code ? verificationFailure + "（错误码 " + code + "）" : verificationFailure);
          },
        });
        // A successful retry renders the checkbox before a token exists.
        // Clear the previous "retrying" notice so it does not linger beside it.
        if (current === generation && !renderFailed) setVerificationError("");
      } catch { fail(verificationFailure); }
    };
    const observer = new ResizeObserver(() => {
      if (!active || compact === (host.clientWidth < 300)) return;
      compact = host.clientWidth < 300;
      if (widgetId.current !== null) { destroy(); render(); }
    });
    observer.observe(host);

    // Keep a pending download across dialog closes. Only script loading is timed.
    const src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    const script = document.querySelector<HTMLScriptElement>("script[data-keylife-turnstile]") ?? document.createElement("script");
    let timeout: number | undefined;
    const detach = () => {
      clearTimeout(timeout);
      script.removeEventListener("load", loaded);
      script.removeEventListener("error", failed);
    };
    const failed = () => {
      detach();
      script.remove();
      if (active) setVerificationError(verificationFailure);
    };
    const loaded = () => {
      detach();
      if (window.turnstile) render();
      else failed();
    };
    if (window.turnstile) render();
    else {
      timeout = window.setTimeout(failed, 15_000);
      script.addEventListener("load", loaded);
      script.addEventListener("error", failed);
      if (!script.isConnected) {
        // Removed scripts may still be downloading. Avoid coalescing a retry
        // with a stalled request, but reuse any connected script on reopen.
        script.dataset.keylifeTurnstile = "";
        script.src = attempt ? src + "&retry=" + attempt : src;
        script.async = true;
        script.onerror = () => script.remove();
        document.head.appendChild(script);
      }
    }
    return () => {
      active = false;
      clearTimeout(retryTimer);
      detach();
      observer.disconnect();
      destroy();
      setVerificationError("");
    };
  }, [open, needVerification, siteKey, attempt]);

  const waitingForVerification = (tab === "register" || tab === "forgot" || loginChallenge) &&
    (siteKey === undefined || Boolean(siteKey && !turnstileToken));

  async function post(path: string, body: Record<string, unknown>) {
    // hk reverse proxy + mobile network can stall a request indefinitely;
    // without a timeout the button stays on 请稍候 forever. Abort at 15s
    // and surface a clear retry message instead of hanging.
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15_000);
    try {
      const res = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, turnstileToken }),
        signal: controller.signal,
      });
      const data = (await res.json().catch(() => ({}))) as {
        user?: AuthUserInfo; error?: string; message?: string; state?: string; turnstileRequired?: boolean;
      };
      return { res, data };
    } catch (e) {
      if (controller.signal.aborted) throw Error("网络超时，请检查网络后重试");
      throw e;
    } finally {
      clearTimeout(timeout);
    }
  }

  async function submit() {
    if (busy) return;
    if (!email.trim()) {
      setNotice(null);
      setError("请先填写邮箱");
      return;
    }
    if (waitingForVerification) return;
    setBusy(true); setError(null); setNotice(null);
    try {
      if (tab === "forgot") {
        const { data } = await post("/api/auth/forgot-password", { email: email.trim() });
        setNotice(data.message ?? "如果该邮箱已注册，重置邮件已发送（或待发）");
        return;
      }
      if (tab === "register") {
        const { res, data } = await post("/api/auth/register", { email: email.trim(), password });
        if (data.state === "verified") {
          setCodeSentEmail(""); setCode(""); setPassword("");
          setNotice(data.message ?? "\u8be5\u90ae\u7bb1\u5df2\u9a8c\u8bc1\u6210\u529f\uff0c\u65e0\u9700\u518d\u6b21\u53d1\u9001\u9a8c\u8bc1\u7801\uff0c\u8bf7\u76f4\u63a5\u767b\u5f55");
          setTab("login");
          return;
        }
        if (!res.ok) { setError(data.error ?? "操作失败，请重试"); return; }
        if (data.state && data.state !== "sent" && data.state !== "accepted") {
          setCodeSentEmail("");
          setNotice(data.message ?? "");
          setTab("code"); setPassword(""); setCode("");
          return;
        }
        setCodeSentEmail(email.trim().toLowerCase());
        setNotice("验证码已发送到邮箱（15 分钟内有效，请用最新一封；没收到请查垃圾箱/广告邮件并搜索 Keylife），输入验证码完成注册");
        setTab("code"); setPassword(""); setCode("");
        return;
      }
      if (tab === "code") {
        const { res, data } = await post("/api/auth/verify-code", { email: email.trim(), code: code.trim() });
        if (!res.ok) { setError(data.error ?? "验证码错误或已过期，请重新获取"); return; }
        setNotice("注册完成，请重新登录账号");
        setTab("login"); setCode(""); setPassword("");
        return;
      }
      const { res, data } = await post("/api/auth/login", { email: email.trim(), password });
      if (!res.ok || !data.user) {
        if (data.turnstileRequired) setLoginChallenge(true);
        setError(data.error ?? "操作失败，请重试"); return;
      }
      authRevision.current++;
      setSession("ready");
      onAuthChange(data.user);
      setOpen(false); setPassword("");
    } catch (e) {
      setError(e instanceof Error && e.message.includes("超时") ? e.message : "网络出错，请检查后重试");
    } finally {
      setBusy(false);
      setTurnstileToken("");
      if (widgetId.current !== null && window.turnstile) {
        try { window.turnstile.reset(widgetId.current); }
        catch { setAttempt((n) => n + 1); }
      }
    }
  }

  async function resendVerify() {
    const target = user?.email ?? email.trim();
    if (!target) { setNotice(null); setError("请先填写邮箱"); return; }
    if (!user && siteKey !== null && !turnstileToken) {
      pendingResend.current = true;
      setResendChallenge(true);
      setError(null);
      setNotice("\u8bf7\u5148\u5b8c\u6210\u4eba\u673a\u9a8c\u8bc1\uff0c\u5b8c\u6210\u540e\u81ea\u52a8\u91cd\u53d1\u9a8c\u8bc1\u7801");
      return;
    }
    setBusy(true); setError(null); setNotice(null);
    try {
      const { res, data } = await post("/api/auth/resend-verification", { email: target });
      if (!res.ok || !data.message) setError(data.error ?? "重发失败，请稍后重试");
      else if (data.state === "verified") {
        setCodeSentEmail(""); setCode("");
        setNotice(data.message);
        setTab("login");
      } else {
        if (data.message.includes("已交给邮件服务商")) setCodeSentEmail(target.trim().toLowerCase());
        setNotice(data.message);
      }
    } catch (e) { setError(e instanceof Error && e.message.includes("超时") ? e.message : "网络出错，请检查后重试"); }
    finally {
      setBusy(false);
      setResendChallenge(false);
      setTurnstileToken("");
      if (widgetId.current !== null && window.turnstile) {
        try { window.turnstile.reset(widgetId.current); }
        catch { setAttempt((n) => n + 1); }
      }
    }
  }

  useEffect(() => {
    if (turnstileToken && pendingResend.current) {
      pendingResend.current = false;
      void resendVerify();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turnstileToken]);

  async function changePassword() {
    const current = window.prompt("输入当前密码");
    if (!current) return;
    const next = window.prompt("输入新密码（至少 8 位）。改完全部设备退出登录。");
    if (!next) return;
    const { res, data } = await post("/api/auth/change-password", {
      currentPassword: current, newPassword: next,
    });
    if (!res.ok) { window.alert(data.error ?? "改密失败"); return; }
    authRevision.current++;
    onAuthChange(null);
    window.alert(data.message ?? "密码已修改，请重新登录");
  }

  async function deleteAccount() {
    if (!window.confirm("注销账号？积分清零、作品和画布删除，不可恢复。")) return;
    const pwd = window.prompt("输入当前密码确认注销");
    if (!pwd) return;
    if (!window.confirm("最后确认：真的注销这个账号？")) return;
    const { res, data } = await post("/api/auth/delete-account", { password: pwd });
    if (!res.ok) { window.alert(data.error ?? "注销失败"); return; }
    authRevision.current++;
    onAuthChange(null);
    window.alert(data.message ?? "账号已注销");
  }

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    authRevision.current++;
    onAuthChange(null);
  }

  if (!open && session !== "ready") {
    return session === "failed"
      ? <button type="button" className="min-h-11 text-sm" onClick={() => location.reload()}>重新加载账号</button>
      : <span aria-label="账号加载中" role="status" className="hm-skeleton block h-11 w-32" />;
  }

  if (user) {
    const controls = (
      <div className="flex flex-wrap items-center justify-end gap-2">
        <span className="max-w-56 truncate rounded-full bg-[#14332B] px-3 py-1 text-xs text-[#DDEEE5]" title={user.email}>
          👤 {user.email}{user.emailVerified ? " ✓" : "（未验证）"}
        </span>
        <span className="rounded-full bg-[#14332B] px-3 py-1 text-xs text-[#83E3BF]">
          {formatCredits(user.credits)} ⚡
        </span>
        {!user.emailVerified && (
          <>
            <input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              placeholder="6位验证码" aria-label="邮箱验证码"
              className="min-h-11 w-28 rounded-full border border-[#2A5246] bg-[#14332B] px-3 py-2 text-base text-[#EAF6F0] outline-none focus:border-[#83E3BF]" />
            <button type="button" disabled={busy || code.length !== 6}
              onClick={async () => {
                setBusy(true); setError(null); setNotice(null);
                try {
                  const { res, data } = await post("/api/auth/verify-code", { email: user.email, code });
                  if (!res.ok) { setNotice(data.error ?? "验证码错误或已过期，请重新获取"); return; }
                  setNotice("验证完成，请退出后重新登录账号");
                  setCode("");
                } catch { setNotice("网络出错，请检查后重试"); }
                finally { setBusy(false); }
              }}
              className="min-h-11 rounded-full bg-[#007F62] px-4 py-2 text-sm text-white hover:bg-[#009B78] disabled:bg-[#1E4439]">
              完成验证
            </button>
            <button type="button" onClick={resendVerify} disabled={busy}
              className="min-h-11 rounded-full bg-[#14332B] px-4 py-2 text-sm text-[#C4DCD2] hover:bg-[#1E4439]">
              重发验证码
            </button>
          </>
        )}
        <button type="button" onClick={changePassword}
          className="min-h-11 rounded-full bg-[#14332B] px-4 py-2 text-sm text-[#C4DCD2] hover:bg-[#1E4439]">
          改密码
        </button>
        <button type="button" onClick={deleteAccount}
          className="min-h-11 rounded-full bg-[#3A1F1F] px-4 py-2 text-sm text-[#F0C4C4] hover:bg-[#4A2626]">
          注销账号
        </button>
        <button type="button" onClick={logout}
          className="min-h-11 rounded-full bg-[#14332B] px-4 py-2 text-sm text-[#C4DCD2] hover:bg-[#1E4439]">
          退出登录
        </button>
        {!open && error && <span role="alert" className="w-full text-right text-xs text-red-300">{error}</span>}
        {notice && <span className="w-full text-right text-xs text-emerald-300">{notice}</span>}
      </div>
    );
    if (!compact) return controls;
    return (
      <details className="relative">
        <summary className="flex min-h-11 w-32 cursor-pointer items-center justify-center rounded-full bg-[#14332B] px-2 text-sm">
          <span className="truncate">{formatCredits(user.credits)} ⚡</span>
          <span className="shrink-0">{user.emailVerified ? "账号" : "待验证"} ▾</span>
        </summary>
        <div className="absolute right-0 top-full z-10 mt-1 w-64 rounded-xl border border-[#2A5246] bg-[#0E2A24] p-3">
          {controls}
        </div>
      </details>
    );
  }

  return (
    <>
      <div className="flex gap-2">
        <button type="button" onClick={() => { setTab("login"); setError(null); setNotice(null); setOpen(true); }}
          className="min-h-11 rounded-full bg-[#14332B] px-3 py-2 text-sm font-medium sm:px-4 text-[#EAF6F0] hover:bg-[#1E4439]">
          登录
        </button>
        <button type="button" onClick={() => { setTab("register"); setError(null); setNotice(null); setOpen(true); }}
          className="min-h-11 rounded-full bg-[#007F62] px-3 py-2 text-sm font-semibold text-white hover:bg-[#009B78] sm:px-4">
          注册
        </button>
      </div>
      {open && createPortal(
        <div className="auth-overlay fixed inset-0 z-[100] overflow-y-auto bg-black/70"
          style={{ position: "fixed", inset: 0, zIndex: 100, overflowY: "auto" }}
          onClick={() => setOpen(false)}>
          <div className="flex min-h-full items-center justify-center p-4"
            style={{ display: "flex", minHeight: "100%", alignItems: "center", justifyContent: "center", padding: "1rem", boxSizing: "border-box" }}>
          <div className="max-h-[calc(100dvh-2rem)] w-full max-w-sm overflow-y-auto rounded-2xl border border-white/10 bg-[#0E2A24] p-6 text-[#EAF6F0]"
            style={{ maxHeight: "calc(var(--visible-height) - 2rem)", overflowY: "auto" }}
            onClick={(e) => e.stopPropagation()}>
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-semibold">
                {tab === "login" ? "登录账号" : tab === "register" ? "注册账号" : tab === "code" ? "输入验证码" : "找回密码"}
              </h2>
              <button type="button" onClick={() => setOpen(false)}
                className="flex h-11 w-11 items-center justify-center rounded-full bg-[#14332B] text-sm text-[#C4DCD2] hover:bg-[#1E4439]"
                aria-label="关闭">✕</button>
            </div>
            <p className="mb-4 text-xs leading-relaxed text-[#9DBFAF]">
              {tab === "register"
                ? "支持 QQ 邮箱注册。验证码 15 分钟内有效，请用最新一封；没收到请查垃圾箱/广告邮件并搜索 Keylife。每 60 秒可重发，每小时最多 3 封、24 小时最多 6 封。完成注册后重新登录；新账号 0 积分。"
                : tab === "code"
                  ? codeSentEmail && codeSentEmail === email.trim().toLowerCase()
                    ? "验证码已发送到邮箱（15 分钟内有效，请用最新一封；没收到请查垃圾箱/广告邮件并搜索 Keylife）。每 60 秒可重发，每小时最多 3 封。输入验证码完成注册，然后重新登录账号。"
                    : "请填写已提交注册的邮箱，并输入邮箱中的 6 位验证码（15 分钟内有效，没收到请看垃圾箱/广告邮件，或点下方“重发验证码”）。完成注册后重新登录账号。"
                  : tab === "forgot"
                    ? "填注册邮箱，重置链接 15 分钟内有效。"
                    : "登录后生成记录保存在云端，换手机、换电脑也能查看。"}
            </p>
            <label className="mb-3 block text-xs text-[#9DBFAF]">
              邮箱
              <input type="email" autoComplete="email" value={email}
                onChange={(e) => { setEmail(e.target.value); setNotice(null); setError(null); }} placeholder="支持 QQ 邮箱，如 123456@qq.com"
                className="mt-1 min-h-11 w-full rounded-xl border border-[#2A5246] bg-[#14332B] p-3 text-base text-[#EAF6F0] outline-none focus:border-[#83E3BF]" />
              {/^\d{5,12}$/.test(email.trim()) && (
                <button type="button" onClick={() => setEmail(`${email.trim()}@qq.com`)}
                  className="mt-2 block min-h-11 text-left text-xs text-[#83E3BF] hover:underline">
                  你输入的是 QQ 号，点这里补全为 {email.trim()}@qq.com
                </button>
              )}
            </label>
            {tab === "code" && (
              <label className="mb-4 block text-xs text-[#9DBFAF]">
                邮箱验证码
                <input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                  onKeyDown={(e) => { if (e.key === "Enter") submit(); }}
                  placeholder="6位数字验证码"
                  className="mt-1 min-h-11 w-full rounded-xl border border-[#2A5246] bg-[#14332B] p-3 text-center text-2xl tracking-[0.5em] text-[#EAF6F0] outline-none focus:border-[#83E3BF]" />
              </label>
            )}
            {tab !== "forgot" && tab !== "code" && (
              <label className="mb-4 block text-xs text-[#9DBFAF]">
                密码{tab === "register" ? "（至少 8 位）" : ""}
                <input type="password"
                  autoComplete={tab === "register" ? "new-password" : "current-password"}
                  value={password} onChange={(e) => setPassword(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") submit(); }}
                  placeholder="请输入密码"
                  className="mt-1 min-h-11 w-full rounded-xl border border-[#2A5246] bg-[#14332B] p-3 text-base text-[#EAF6F0] outline-none focus:border-[#83E3BF]" />
              </label>
            )}
            {needVerification && siteKey && <div ref={turnstileRef} className="mb-4 flex min-h-[65px] w-full items-center justify-center overflow-hidden [&_iframe]:max-w-full" />}
            {(waitingForVerification || (resendChallenge && !turnstileToken)) && <p role="status" className="mb-2 text-sm text-[#C4DCD2]">
              {verificationError || (siteKey ? "请完成人机验证" : "正在加载验证配置…")}
              <button type="button" className="ml-2 min-h-11 text-[#83E3BF]" onClick={() => {
                setTurnstileToken(""); setVerificationError(""); setAttempt((n) => n + 1);
              }}>重新验证</button>
            </p>}
            {error && <p className="mb-3 rounded-lg bg-red-500/15 px-3 py-2 text-sm text-red-300">{error}</p>}
            {notice && <p className="mb-3 rounded-lg bg-emerald-500/15 px-3 py-2 text-sm text-emerald-300">{notice}</p>}
            <button type="button" onClick={submit}
              disabled={busy || waitingForVerification || !email.trim() || (tab === "code" ? code.length !== 6 : tab !== "forgot" && !password)}
              className="w-full rounded-xl bg-[#007F62] py-3 text-sm font-semibold text-white transition hover:bg-[#009B78] disabled:cursor-not-allowed disabled:bg-[#1E4439] disabled:text-[#9DBFAF]">
              {busy ? "请稍候…" : tab === "login" ? "登录" : tab === "register" ? "注册并发送验证码" : tab === "code" ? "完成注册" : "发送重置邮件"}
            </button>
            <div className="mt-4 flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs text-[#9DBFAF]">
              {tab !== "login" && (
                <button type="button" onClick={() => { setTab("login"); setError(null); setNotice(null); }}
                  className="text-[#5ED6AC] hover:underline">去登录</button>
              )}
              {tab !== "register" && (
                <button type="button" onClick={() => { setTab("register"); setError(null); setNotice(null); }}
                  className="text-[#5ED6AC] hover:underline">去注册</button>
              )}
              {tab !== "forgot" && (
                <button type="button" onClick={() => { setTab("forgot"); setError(null); setNotice(null); }}
                  className="text-[#5ED6AC] hover:underline">忘记密码</button>
              )}
              {tab !== "code" && (
                <button type="button" onClick={() => {
                    if (!email.trim()) { setError("请先填写邮箱，再输入验证码完成注册"); setNotice(null); return; }
                    setTab("code"); setError(null); setNotice(null);
                  }}
                  className="text-[#5ED6AC] hover:underline">输入验证码完成注册</button>
              )}
              <button type="button" onClick={resendVerify} disabled={busy}
                className="text-[#5ED6AC] hover:underline">重发验证码</button>
            </div>
          </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { EVA_LLM_PUBLIC } from "@/lib/eva-public-catalog";
import { modelLimit } from "@/lib/model-limits";
import { CREDIT_SHOP_URL } from "@/lib/shop";
import AuthBar, { openAuth, type AuthUserInfo } from "@/components/AuthBar";
import { userStorageKey } from "@/lib/user-storage";

// EVA-03 语言页：39 个 EVA 语言模型，搜索/系列筛选/切换、多轮对话、
// 提示词优化/脚本/分镜预设，可发送到图片/视频页。开关默认关闭，
// 关闭时发送返回未开启提示、不扣积分；价格未核实模型不开放收费。
const PRESETS = [
  { label: "提示词优化", text: "把下面这段视频提示词优化成首尾帧描述，保留主体、服装、场景和运镜：\n" },
  { label: "脚本创作", text: "帮我写一个 30 秒短视频脚本，包含分镜、台词和运镜，主题是：\n" },
  { label: "分镜生成", text: "把下面这个故事拆成分镜表，每镜包含景别、动作、时长和画面描述：\n" },
  { label: "文案创作", text: "帮我写一段短视频发布文案，简洁有吸引力，主题是：\n" },
];

interface Msg { role: "user" | "assistant"; content: string }
const CHAT_KEY = "language-chat-v1"; // suffixed per account via userStorageKey
function readChat(userId: string | null): Msg[] {
  try {
    const p = JSON.parse(localStorage.getItem(userStorageKey(CHAT_KEY, userId)) ?? "[]");
    return Array.isArray(p) ? p.filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string") : [];
  } catch { return []; }
}

export default function LanguagePage() {
  const [modelId, setModelId] = useState(EVA_LLM_PUBLIC.find((m) => m.available)?.id ?? EVA_LLM_PUBLIC[0]?.id ?? "");
  const [query, setQuery] = useState("");
  const [family, setFamily] = useState("全部");
  const [input, setInput] = useState("");
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUserInfo | null>(null);
  const pendingRequest = useRef<{key: string; text: string; model: string; messages: Msg[]} | null>(null);
  // Account isolation: conversation is stored per account; switching or
  // logging out loads only the current account's chat (guest when logged out).
  const userId = user?.id ?? null;
  const loadedFor = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (loadedFor.current === userId) return;
    loadedFor.current = userId;
    pendingRequest.current = null; setError(null); setInput("");
    setMsgs(readChat(userId));
  }, [userId]);
  useEffect(() => {
    if (loadedFor.current !== userId) return;
    try { localStorage.setItem(userStorageKey(CHAT_KEY, userId), JSON.stringify(msgs.slice(-50))); } catch { /* 忽略 */ }
  }, [msgs, userId]);

  const families = useMemo(
    () => ["全部", ...Array.from(new Set(EVA_LLM_PUBLIC.map((m) => m.family)))], []);
  const models = [...EVA_LLM_PUBLIC].sort((a, b) => Number(b.available ?? false) - Number(a.available ?? false)).filter((m) =>
    (family === "全部" || m.family === family) &&
    m.name.toLowerCase().includes(query.trim().toLowerCase()));
  const model = EVA_LLM_PUBLIC.find((m) => m.id === modelId) ?? null;
  const lastAssistant = [...msgs].reverse().find((m) => m.role === "assistant")?.content ?? "";

  async function send() {
    const text = input.trim();
    if (!text || busy) return;
    const previous = pendingRequest.current;
    const intent = previous && previous.text === text && previous.model === modelId ? previous :
      { key: crypto.randomUUID(), text, model: modelId, messages: [...msgs, { role: "user" as const, content: text }] };
    pendingRequest.current = intent;
    const next = intent.messages;
    setMsgs(next); setInput(""); setError(null); setBusy(true);
    try {
      const r = await fetch("/api/eva-assistant/chat", {
        method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": intent.key },
        body: JSON.stringify({ model: modelId, message: text, messages: next, stream: true }),
      });
      if (r.ok && r.body && (r.headers.get("content-type") ?? "").includes("text/event-stream")) {
        let terminal = false;
        let acc = ""; const reader = r.body.getReader(); const dec = new TextDecoder(); let buf = "";
        for (;;) {
          const { done, value } = await reader.read(); if (done) break;
          buf += dec.decode(value, { stream: true });
          let i; while ((i = buf.indexOf("\n\n")) >= 0) {
            const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
            const line = chunk.split("\n").find((l) => l.startsWith("data:"));
            if (!line) continue;
            try { const d = JSON.parse(line.slice(5));
              if (d.delta) { acc += d.delta; setMsgs([...next, { role: "assistant", content: acc }]); }
              if (d.done || d.error) terminal = true;
              if (d.done || d.code === "EVA_UPSTREAM_FAILED") pendingRequest.current = null;
              if (d.error) setError(d.error);
            } catch { /* keepalive */ }
          }
        }
        if (!terminal) setError("回复中断，结果待核对，请勿重复提交");
      } else {
        const d = await r.json().catch(() => ({}));
        if (r.status === 401) { pendingRequest.current = null; setError("请先登录后发送，未扣积分"); openAuth("login"); }
        if (r.ok || d.code === "EVA_UPSTREAM_FAILED" || (r.status < 500 && r.status !== 409)) pendingRequest.current = null;
        if (r.ok && d.text) setMsgs([...next, { role: "assistant", content: String(d.text) }]);
        else setError(d.error ?? "结果待核对，请勿重复提交");
      }
    } catch { setError("连接中断，请用原内容查询，避免重复提交"); }
    setBusy(false);
  }

  return <main className="min-h-screen bg-[#0A1222] text-slate-100">
    <div className="mx-auto max-w-5xl px-4 py-8 md:px-6 lg:px-8">
      <div className="flex flex-wrap items-start justify-between gap-3"><div>
      <p className="text-xs tracking-[0.3em] text-blue-400">LANGUAGE / 语言助手</p>
      <h1 className="mt-1 text-3xl font-bold">语言助手</h1>
      <p className="mt-1 text-sm text-slate-400">
        EVA 语言模型 39 个，用于提示词优化、脚本与分镜创作、文案和自由对话。
        按量模型先冻结预计额度，按实际用量结算并退回差额。单次最低 0.1 积分。
        积分不足可<a href={CREDIT_SHOP_URL} className="text-blue-400 hover:underline">购买积分</a>，付款后凭兑换码回首页兑换。
      </p></div><AuthBar user={user} onAuthChange={setUser} /></div>

      <section className="mt-6 rounded-2xl border border-white/10 bg-[#0D1830] p-5">
        <h2 className="mb-3 font-semibold">选择模型</h2>
        <input value={query} onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索模型名" aria-label="搜索模型"
          className="mb-3 min-h-11 w-full rounded-xl border border-white/10 bg-slate-900 px-3 text-sm outline-none focus:border-blue-400" />
        <div className="mb-3 flex flex-wrap gap-2">{families.map((f) => (
          <button key={f} type="button" onClick={() => setFamily(f)}
            className={`min-h-11 rounded-full px-3 py-1.5 text-xs ${family === f ? "bg-blue-500 text-white" : "bg-slate-800"}`}>{f}</button>))}</div>
        <div className="grid max-h-72 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
          {models.map((m) => (
            <button key={m.id} type="button" onClick={() => setModelId(m.id)}
              className={`min-h-11 rounded-xl border p-3 text-left ${modelId === m.id ? "border-blue-400 bg-blue-400/10" : "border-white/10 bg-slate-900"}`}>
              <span className="font-medium">{m.name}</span>
              <span className="mt-1 block text-xs text-slate-400">
                {m.family} · {m.creditsPerCall !== null
                  ? `${m.creditsPerCall} ⚡/次`
                  : m.priceKnown
                    ? `输入 ${m.inputCreditsPerM} ⚡/百万Token · 输出 ${m.outputCreditsPerM} ⚡/百万Token`
                    : "已开放"} · 可用
              </span>
            </button>))}
          {models.length === 0 && <p className="text-sm text-slate-400">没有匹配的模型</p>}
        </div>
      </section>

      <section className="mt-6 rounded-2xl border border-white/10 bg-[#0D1830] p-5">
        <div className="mb-3 flex flex-wrap gap-2">{PRESETS.map((p) => (
          <button key={p.label} type="button" onClick={() => setInput(p.text)}
            className="min-h-11 rounded-full bg-slate-800 px-4 py-2 text-sm">{p.label}</button>))}</div>
        {msgs.length > 0 && <div className="mb-4 space-y-3">
          {msgs.map((m, i) => (
            <div key={i} className={`rounded-2xl px-4 py-3 text-sm whitespace-pre-wrap ${m.role === "user" ? "ml-8 bg-blue-500/15" : "mr-8 bg-slate-900"}`}>
              <span className="mb-1 block text-xs text-slate-500">{m.role === "user" ? "我" : (model?.name ?? "助手")}</span>
              {m.content}
            </div>))}
        </div>}
        <textarea value={input} onChange={(e) => setInput(e.target.value)} rows={4} maxLength={4000}
          placeholder="输入问题，例如：帮我把这段视频提示词优化成首尾帧描述"
          className="w-full resize-none rounded-xl border border-white/10 bg-slate-900 p-3 text-base outline-none focus:border-blue-400" />
        {modelLimit(modelId) && <p className="mt-1 text-xs text-slate-400">模型限制：{modelLimit(modelId)}</p>}
        <button type="button" onClick={send} disabled={busy || !input.trim()}
          className="mt-4 min-h-11 w-full rounded-xl bg-blue-500 py-3 font-semibold text-white disabled:bg-slate-700 disabled:text-slate-400">
          {busy ? "发送中…" : `发送 · ${model?.name ?? ""} · ${model?.priceKnown ? "已开放" : "已开放"}`}</button>
        {error && <p className="mt-3 rounded-lg bg-blue-500/15 px-3 py-2 text-sm text-blue-200">{error}</p>}
        {msgs.length > 0 && <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" onClick={() => { setMsgs([]); setError(null); pendingRequest.current = null; }}
            className="flex min-h-11 items-center rounded-full bg-slate-800 px-4 py-2 text-sm">清空对话</button>
          {lastAssistant && <button type="button" onClick={() => { void navigator.clipboard.writeText(lastAssistant).catch(() => {}); }}
            className="flex min-h-11 items-center rounded-full bg-slate-800 px-4 py-2 text-sm">复制回复</button>}
        </div>}
        {lastAssistant && <div className="mt-4 flex flex-wrap gap-2">
          <a href={`/image?prompt=${encodeURIComponent(lastAssistant.slice(0, 5000))}`}
            className="flex min-h-11 items-center rounded-full bg-slate-800 px-4 py-2 text-sm">发送到图片页</a>
          <a href={`/?prompt=${encodeURIComponent(lastAssistant.slice(0, 5000))}`}
            className="flex min-h-11 items-center rounded-full bg-slate-800 px-4 py-2 text-sm">发送到视频页</a>
        </div>}
      </section>
    </div>
  </main>;
}

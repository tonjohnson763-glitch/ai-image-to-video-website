"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";

// 助手页：ChatGPT 式对话布局（左侧会话栏 / 中央消息流 / 底部大输入框），
// 只借鉴通用布局模式。本地模板生成提示词，不调外部接口。
const TYPES = [
  { id: "dance", label: "舞蹈视频", icon: "💃", hint: "黑长发女孩穿酒红丝绒裙在夜景阳台", tpl: (s: string) => `${s}随着轻快节奏自然律动，肩膀手臂动作流畅，发丝轻轻摆动，表情放松微笑，背景保持不变，镜头缓慢推进，竖屏 9:16，画面稳定清晰` },
  { id: "commerce", label: "带货产品", icon: "🛍️", hint: "一瓶香水在晨光窗台", tpl: (s: string) => `${s}在干净台面上缓慢旋转展示，表面光泽流动，双手自然拿起使用，背景简洁明亮，突出质感细节，镜头环绕特写` },
  { id: "drama", label: "短剧分镜", icon: "🎬", hint: "女主推开木门走进烛光摇曳的阁楼", tpl: (s: string) => `${s}，电影感光影，人物表情细腻，动作连贯，背景有纵深层次，镜头缓慢推进，音画同步，台词清晰` },
  { id: "landscape", label: "风景氛围", icon: "🌄", hint: "清晨云海之上的山间小屋", tpl: (s: string) => `${s}，云雾缓缓流动，阳光洒下光束，远景层层叠叠，画面宁静辽阔，镜头缓慢拉远` },
  { id: "image", label: "文生图", icon: "🖼️", hint: "雨夜霓虹街道上的撑伞少女", tpl: (s: string) => `${s}，主体清晰，构图讲究，柔和光线，胶片颗粒，浅景深，高细节` },
];

type Msg = { role: "user" | "ai"; text: string; typeLabel?: string };
type Session = { id: string; title: string; msgs: Msg[]; updated: number };

const LS_KEY = "assistant-sessions-v1";
const now = () => Date.now();

function loadSessions(): Session[] {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}

export default function AssistantPage() {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [type, setType] = useState("dance");
  const [input, setInput] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      const s = loadSessions();
      setSessions(s);
      if (s.length) setActiveId(s[0].id);
    }, 0);
    return () => clearTimeout(t);
  }, []);

  const active = sessions.find((s) => s.id === activeId) ?? null;
  const msgs = active?.msgs ?? [];

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [msgs.length, activeId]);

  function persist(next: Session[]) {
    setSessions(next);
    try { localStorage.setItem(LS_KEY, JSON.stringify(next.slice(0, 50))); } catch { /* ignore */ }
  }

  function newChat() {
    setActiveId(null);
    setInput("");
    setSidebarOpen(false);
    inputRef.current?.focus();
  }

  function deleteSession(id: string) {
    const next = sessions.filter((s) => s.id !== id);
    persist(next);
    if (activeId === id) setActiveId(next[0]?.id ?? null);
  }

  function send(subjectRaw?: string, typeId?: string) {
    const subject = (subjectRaw ?? input).trim();
    if (!subject) return;
    const t = TYPES.find((x) => x.id === (typeId ?? type)) ?? TYPES[0];
    const prompt = t.tpl(subject);
    const userMsg: Msg = { role: "user", text: subject, typeLabel: t.label };
    const aiMsg: Msg = { role: "ai", text: prompt };
    let next: Session[];
    if (active) {
      next = sessions.map((s) => s.id === active.id
        ? { ...s, msgs: [...s.msgs, userMsg, aiMsg], updated: now() }
        : s);
    } else {
      const s: Session = {
        id: `${now()}`,
        title: subject.slice(0, 24),
        msgs: [userMsg, aiMsg],
        updated: now(),
      };
      next = [s, ...sessions];
      setActiveId(s.id);
    }
    next.sort((a, b) => b.updated - a.updated);
    persist(next);
    setInput("");
    setCopiedIdx(null);
  }

  function savePrompt(text: string) {
    try { localStorage.setItem("assistant-prompt", text); } catch { /* ignore */ }
  }

  const sidebar = (
    <div className="flex h-full w-64 flex-col bg-[#171512]">
      <div className="p-3">
        <button type="button" onClick={newChat}
          className="flex w-full items-center gap-2 rounded-xl border border-white/10 px-3 py-2.5 text-sm hover:bg-white/5">
          <span className="text-base leading-none">✎</span> 新建对话
        </button>
      </div>
      <p className="px-4 pb-1 text-[11px] tracking-wider text-neutral-500">历史会话</p>
      <div className="flex-1 overflow-y-auto px-2 pb-3">
        {sessions.length === 0 && <p className="px-2 py-3 text-xs text-neutral-500">还没有会话，写一句主体开始。</p>}
        {sessions.map((s) => (
          <div key={s.id}
            className={`group flex items-center gap-1 rounded-lg px-2 py-2 text-sm ${s.id === activeId ? "bg-white/10 text-neutral-100" : "text-neutral-400 hover:bg-white/5"}`}>
            <button type="button" className="min-w-0 flex-1 truncate text-left"
              onClick={() => { setActiveId(s.id); setSidebarOpen(false); }}>
              {s.title || "未命名会话"}
            </button>
            <button type="button" aria-label="删除会话" onClick={() => deleteSession(s.id)}
              className="shrink-0 rounded px-1 text-neutral-500 opacity-0 hover:text-red-400 group-hover:opacity-100">✕</button>
          </div>
        ))}
      </div>
      <div className="border-t border-white/10 p-3 text-xs text-neutral-500">
        本地模板生成，不调外部接口、不花钱。
      </div>
    </div>
  );

  return (
    <main className="flex h-[calc(100dvh-4rem)] bg-[#12100d] text-neutral-100 md:h-dvh">
      {/* 桌面侧栏 */}
      <aside className="hidden shrink-0 border-r border-white/10 md:block">{sidebar}</aside>
      {/* 移动抽屉 */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-[60] md:hidden">
          <div className="absolute inset-0 bg-black/60" onClick={() => setSidebarOpen(false)} />
          <aside className="absolute inset-y-0 left-0 shadow-2xl">{sidebar}</aside>
        </div>
      )}

      <section className="flex min-w-0 flex-1 flex-col">
        {/* 顶栏 */}
        <header className="flex items-center gap-2 border-b border-white/5 px-3 py-2.5">
          <button type="button" aria-label="打开会话列表" onClick={() => setSidebarOpen(true)}
            className="rounded-lg px-2 py-1 text-lg hover:bg-white/5 md:hidden">☰</button>
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-amber-500 text-sm text-black">✦</span>
          <div className="leading-tight">
            <p className="text-sm font-semibold">提示词助手</p>
            <p className="text-[11px] text-neutral-500">本地模板 · 免费</p>
          </div>
          <button type="button" onClick={newChat}
            className="ml-auto rounded-full border border-white/10 px-3 py-1.5 text-xs hover:bg-white/5">＋ 新对话</button>
        </header>

        {/* 消息流 / 空状态 */}
        <div ref={scrollRef} className="flex-1 overflow-y-auto">
          {msgs.length === 0 ? (
            <div className="mx-auto flex h-full max-w-2xl flex-col items-center justify-center px-4 py-10">
              <h1 className="text-center text-2xl font-semibold md:text-3xl">今天想生成什么画面？</h1>
              <p className="mt-2 text-center text-sm text-neutral-400">写一句主体，我按模板拼出可直接用的视频 / 图片提示词。</p>
              <div className="mt-8 grid w-full grid-cols-1 gap-2.5 sm:grid-cols-2">
                {TYPES.map((t) => (
                  <button key={t.id} type="button"
                    onClick={() => { setType(t.id); send(t.hint, t.id); }}
                    className="rounded-2xl border border-white/10 bg-[#1a1712] p-4 text-left hover:border-amber-400/40 hover:bg-[#201b14]">
                    <span className="text-lg">{t.icon}</span>
                    <span className="mt-1 block text-sm font-medium">{t.label}</span>
                    <span className="mt-0.5 block truncate text-xs text-neutral-500">{t.hint}</span>
                  </button>
                ))}
              </div>
              <ul className="mt-8 list-disc space-y-1 pl-5 text-xs text-neutral-500">
                <li>主体 + 动作 + 环境 + 光线 + 运镜，五段写全效果最稳。</li>
                <li>生成后到视频页选 Seedance 2.5，人物一致性通常更好。</li>
              </ul>
            </div>
          ) : (
            <div className="mx-auto max-w-3xl space-y-6 px-4 py-6">
              {msgs.map((m, i) => m.role === "user" ? (
                <div key={i} className="flex justify-end">
                  <div className="max-w-[85%] rounded-3xl bg-[#2a251c] px-4 py-2.5 text-sm leading-relaxed md:max-w-[75%]">
                    {m.typeLabel && <span className="mb-1 block text-[11px] text-amber-400">{m.typeLabel}</span>}
                    {m.text}
                  </div>
                </div>
              ) : (
                <div key={i} className="flex gap-3">
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-amber-500 text-sm text-black">✦</span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm leading-relaxed">{m.text}</p>
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      <button type="button"
                        onClick={async () => { try { await navigator.clipboard.writeText(m.text); setCopiedIdx(i); } catch { /* ignore */ } }}
                        className="rounded-full bg-neutral-800 px-3.5 py-1.5 text-xs hover:bg-neutral-700">
                        {copiedIdx === i ? "已复制" : "复制提示词"}
                      </button>
                      <Link href="/" onClick={() => savePrompt(m.text)}
                        className="rounded-full bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-black">带到视频页生成</Link>
                      <Link href="/image" onClick={() => savePrompt(m.text)}
                        className="rounded-full bg-neutral-800 px-3.5 py-1.5 text-xs hover:bg-neutral-700">带到图片页生成</Link>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 底部输入区 */}
        <div className="px-3 pb-3 pt-1 md:px-4 md:pb-4">
          <div className="mx-auto max-w-3xl">
            <div className="mb-2 flex flex-wrap gap-1.5">
              {TYPES.map((t) => (
                <button key={t.id} type="button" onClick={() => setType(t.id)}
                  className={`rounded-full px-3 py-1.5 text-xs ${type === t.id ? "bg-amber-500 font-semibold text-black" : "bg-neutral-800 text-neutral-300 hover:bg-neutral-700"}`}>
                  {t.icon} {t.label}
                </button>
              ))}
            </div>
            <div className="flex items-end gap-2 rounded-[26px] border border-white/10 bg-[#1e1a14] p-2 pl-4 shadow-lg focus-within:border-amber-400/50">
              <textarea ref={inputRef} value={input} rows={1} maxLength={200}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
                placeholder={`写主体，例如：${TYPES.find((t) => t.id === type)?.hint ?? ""}`}
                className="max-h-32 min-h-[24px] flex-1 resize-none bg-transparent py-1.5 text-sm outline-none placeholder:text-neutral-500" />
              <button type="button" aria-label="生成提示词" onClick={() => send()} disabled={!input.trim()}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-amber-500 text-base font-bold text-black disabled:opacity-30">
                ↑
              </button>
            </div>
            <p className="mt-1.5 text-center text-[11px] text-neutral-600">回车发送 · Shift+回车换行 · 会话保存在本机浏览器</p>
          </div>
        </div>
      </section>
    </main>
  );
}

"use client";
import { usePanelFocus } from "@/lib/use-panel-focus";
import { copyText, safeStorage, supportsFetchStream } from "@/lib/browser-compat";
import { readChat } from "@/lib/language-stream";
import { secureUUID, upgradeMessage, requirePaymentCrypto } from "@/lib/generation-client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EVA_LLM_PUBLIC, type EvaLlmPublicModel } from "@/lib/eva-public-catalog";
import { modelLimit } from "@/lib/model-limits";
import { validatePreset, PRESET_SPECS, PRESET_ASPECTS } from "@/lib/seedance26-preset";
import { CLOSED_NOTICE, CREDIT_SHOP_URL } from "@/lib/shop";
import AuthBar, { openAuth, type AuthUserInfo } from "@/components/AuthBar";
import Markdown from "@/components/Markdown";
import { userStorageKey } from "@/lib/user-storage";
import {
  SESSIONS_KEY, PREFS_KEY, LEGACY_KEY, titleFromText, newSession,
  parseSessions, migrateLegacy, groupSessions, parsePrefs, touchRecent,
  type ChatMsg, type ChatSession,
} from "@/lib/language-chat";

// 语言页 V2.0：ChatGPT 式多模型对话工作台。业务逻辑不变（原 API、
// 积分冻结结算、Idempotency-Key、SSE/JSON 兼容、账号隔离）。
const PRESET_LABELS: Record<string,string> = {"seedance26-general":"Seedance 2.6 通用七段式","seedance26-lock15":"Seedance 2.6 15秒锁脸","happywan-general":"HappyWan 通用提示词","kling45-general":"Kling 4.5 通用提示词"};
type Intent = { owner: string; key: string; text: string; model: string; messages: ChatMsg[]; sessionId: string; presetId?: string };
const uncertain = "回复可能不完整，服务端可能已生成并计费，结果待核对，请勿重复发送";
const PRESETS = [
  { label: "提示词优化", text: "把下面这段视频提示词优化成首尾帧描述，保留主体、服装、场景和运镜：\n" },
  { label: "脚本创作", text: "帮我写一个 30 秒短视频脚本，包含分镜、台词和运镜，主题是：\n" },
  { label: "分镜生成", text: "把下面这个故事拆成分镜表，每镜包含景别、动作、时长和画面描述：\n" },
  { label: "文案创作", text: "帮我写一段短视频发布文案，简洁有吸引力，主题是：\n" },
];
const saleText = (m: EvaLlmPublicModel) => m.creditsPerCall !== null
  ? `${m.creditsPerCall} ⚡/次`
  : m.priceKnown ? `输入 ${m.inputCreditsPerM} ⚡/百万Token · 输出 ${m.outputCreditsPerM} ⚡/百万Token` : "价格待核实";

export default function LanguagePage() {
  const [user, setUser] = useState<AuthUserInfo | null>(null);
  // A new owner gets independent state, refs, undo history and async callbacks.
  return <OwnedLanguage key={user?.id ?? "guest"} user={user} setUser={setUser} />;
}

function OwnedLanguage({ user, setUser }: {
  user: AuthUserInfo | null;
  setUser: (next: AuthUserInfo | null) => void;
}) {
  const [salesOpen, setSalesOpen] = useState<boolean>();
  const userId = user?.id ?? null;
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeId, setActiveId] = useState<string>("");
  const [modelId, setModelId] = useState(EVA_LLM_PUBLIC.find((m) => m.id === "eva-llm-grok-4.6" && m.available)?.id ?? EVA_LLM_PUBLIC.find((m) => m.available)?.id ?? EVA_LLM_PUBLIC[0]?.id ?? "");
  const [favorites, setFavorites] = useState<string[]>([]);
  const [recent, setRecent] = useState<string[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [modelMenu, setModelMenu] = useState(false);
  const [query, setQuery] = useState("");
  const [family, setFamily] = useState("全部");
  const [histQuery, setHistQuery] = useState("");
  const [editingMsg, setEditingMsg] = useState<number | null>(null);
  const [editText, setEditText] = useState("");
  const [showBottom, setShowBottom] = useState(false);
  const [copiedAt, setCopiedAt] = useState<string | null>(null);
  const [presetId, setPresetId] = useState<string | null>(null);
  const [specDur, setSpecDur] = useState(10);
  const [specAspect, setSpecAspect] = useState("9:16");
  const [specRes, setSpecRes] = useState("720P");
  const [msgPreset, setMsgPreset] = useState<Record<number,string>>({});
  const [pending, setPending] = useState<Record<string, Intent>>({});
  const resolved = useRef(new WeakSet<Intent>());
  const checking = useRef(false);
  const activeKey = useRef("");
  const abortRef = useRef<AbortController | null>(null);
  const [loaded, setLoaded] = useState(false);
  const loadedFor = useRef<string | null | undefined>(undefined);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const stickBottom = useRef(true);

  const clearModelFilters = useCallback(() => {
    setQuery("");
    setFamily("全部");
  }, []);
  const closeModelMenu = useCallback(() => {
    setModelMenu(false);
    clearModelFilters();
  }, [clearModelFilters]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { closeModelMenu(); setSidebarOpen(false); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [closeModelMenu]);
  usePanelFocus(modelMenu, ".language-picker.lang-menu", '.language-page button[aria-expanded="true"]');
  const active = sessions.find((s) => s.id === activeId) ?? null;
  const msgs = useMemo(() => active?.msgs ?? [], [active]);
  const model = EVA_LLM_PUBLIC.find((m) => m.id === modelId) ?? null;

  useEffect(() => () => {
    loadedFor.current = undefined;
    abortRef.current?.abort();
  }, []);

  // Load per-account sessions/prefs; migrate legacy v1 read-only.
  useEffect(() => {
    if (loadedFor.current === userId) return;
    loadedFor.current = userId;
    setError(null); setInput(""); setBusy(false);
    let list: ChatSession[] = [];
    try {
      list = parseSessions(safeStorage.getItem(userStorageKey(SESSIONS_KEY, userId))) ?? [];
      if (!list.length) list = migrateLegacy(safeStorage.getItem(userStorageKey(LEGACY_KEY, userId)));
      const prefs = parsePrefs(safeStorage.getItem(userStorageKey(PREFS_KEY, userId)));
      // eslint-disable-next-line react-hooks/set-state-in-effect -- load per-account local data on account change
      setFavorites(prefs.favorites); setRecent(prefs.recent);
      if (prefs.modelId && EVA_LLM_PUBLIC.some((m) => m.id === prefs.modelId && m.available)) setModelId(prefs.modelId);
      setInput(safeStorage.getItem(userStorageKey("language-draft-v2", userId)) ?? "");
    } catch { /* storage unavailable */ }
    if (!list.length) list = [newSession()];
    const restored: Record<string, Intent> = {};
    if (userId) for (const session of list) {
      try {
        const saved = JSON.parse(safeStorage.getItem(userStorageKey("language-pending-" + session.id, userId)) ?? "null");
        if (saved?.owner === userId && saved.sessionId === session.id && typeof saved.key === "string"
          && Array.isArray(saved.messages)) restored[session.id] = saved;
      } catch { /* ignore invalid local data */ }
    }
    setPending(restored);
    setSessions(list); setActiveId(list[0].id); setLoaded(true);
  }, [userId]);
  useEffect(() => {
    if (!loaded || loadedFor.current !== userId || !sessions.length) return;
    try { safeStorage.setItem(userStorageKey(SESSIONS_KEY, userId), JSON.stringify(sessions.slice(0, 100))); } catch { /* ignore */ }
  }, [loaded, sessions, userId]);
  useEffect(() => {
    if (!loaded || loadedFor.current !== userId) return;
    try {
      safeStorage.setItem(userStorageKey(PREFS_KEY, userId), JSON.stringify({ modelId, favorites, recent }));
      safeStorage.setItem(userStorageKey("language-draft-v2", userId), input);
    } catch { /* ignore */ }
  }, [loaded, modelId, favorites, recent, input, userId]);

  // Auto-grow input (max 8 lines) + auto-scroll only when stuck to bottom.
  useEffect(() => {
    const el = inputRef.current; if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 8 * 27) + "px";
  }, [input, msgs.length]);
  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickBottom.current) el.scrollTop = el.scrollHeight;
  }, [msgs, busy]);

  function patchSession(id: string, fn: (s: ChatSession) => ChatSession) {
    setSessions((prev) => prev.map((s) => (s.id === id ? fn(s) : s)));
  }
  function createChat() {
    const s = newSession();
    setSessions((prev) => [s, ...prev]); setActiveId(s.id);
    setInput(""); setError(null); setSidebarOpen(false); stickBottom.current = true;
  }
  function deleteChat(id: string) {
    if (pending[id]) { setError(uncertain); return; }
    if (!window.confirm("删除这个对话？删除后无法恢复。")) return;
    setSessions((prev) => {
      const next = prev.filter((s) => s.id !== id);
      if (!next.length) { const s = newSession(); setActiveId(s.id); return [s]; }
      if (id === activeId) setActiveId(next[0].id);
      return next;
    });
  }
  function renameChat(id: string, title: string) {
    const t = window.prompt("重命名对话", title)?.trim();
    if (t) patchSession(id, (s) => ({ ...s, title: t.slice(0, 60) }));
  }
  function pickModel(id: string) {
    if (!EVA_LLM_PUBLIC.find((m) => m.id === id)?.available) return;
    setModelId(id); setRecent((r) => touchRecent(r, id)); closeModelMenu();
  }
  async function copyMessage(text: string, mark: string) {
    if (await copyText(text)) { setCopiedAt(mark); setTimeout(() => setCopiedAt(null), 1500); }
  }

  function pickPreset(id: string | null) {
    if (!id) { setPresetId(null); return; }
    const spec = PRESET_SPECS[id as keyof typeof PRESET_SPECS];
    // 护草稿：保留已填创意，切换只换专属模板
    const creative = input.match(/创意：([^\n]*)/)?.[1]?.trim() || (!input.includes("创意：") ? input.trim() : "");
    setPresetId(id); setSpecDur(spec.defDur); setSpecRes(spec.defRes);
    setInput(creative);
  }
  const runChat = useCallback(async (intent: Intent, checkOnly: boolean) => {
    if (resolved.current.has(intent) || intent.owner !== userId || (checkOnly ? checking.current : abortRef.current)) return;
    const { key, model, text, messages, sessionId, presetId: intentPreset } = intent;
    const storageKey = userStorageKey("language-pending-" + sessionId, userId);
    const ac = new AbortController();
    if (checkOnly) checking.current = true;
    else {
      activeKey.current = key;
      abortRef.current = ac;
      setBusy(true);
      safeStorage.setItem(storageKey, JSON.stringify(intent));
      setPending(prev => ({ ...prev, [sessionId]: intent }));
    }
    setError(null);
    const stale = () => resolved.current.has(intent) || loadedFor.current !== intent.owner;
    const deadline = checkOnly ? setTimeout(() => ac.abort(), 15000) : undefined;
    const slow = setTimeout(() => !stale() && setNotice("模型正在回复，请勿重复发送"), 8000);
    const received = () => { clearTimeout(slow); setNotice(null); };
    const modelName = EVA_LLM_PUBLIC.find(m => m.id === model)?.name ?? model;
    const writeAssistant = (content: string) => {
      if (ac.signal.aborted || stale()) return;
      received();
      setSessions(prev => prev.map(s => s.id !== sessionId ? s : { ...s, updatedAt: Date.now(),
        msgs: [...messages, { role: "assistant", content, model: modelName, ts: Date.now() }] }));
    };
    try {
      const r = await fetch("/api/eva-assistant/chat", {
        method: "POST", signal: ac.signal,
        headers: { "Content-Type": "application/json", "Idempotency-Key": key },
        body: JSON.stringify({
          model, messages, owner: intent.owner, checkOnly, stream: !checkOnly && supportsFetchStream(),
          ...(checkOnly ? { lookupMessage: text } : { message: text }), ...(intentPreset ? { presetId: intentPreset } : {}),
        }),
      });
      // readChat handles text/event-stream and JSON replays of completed requests.
      if (stale()) return;
      if (r.status === 401) openAuth("login");
      const result = await readChat(r, writeAssistant);
      if (!checkOnly) { try { const me = await fetch("/api/auth/me", { cache: "no-store" }); const d = await me.json(); if (d.user?.id === intent.owner) setUser(d.user); } catch {} }
      if (result.delivery === "truncated") setNotice(`达到输出上限，内容可能未完，本次实扣 ${result.credits ?? ""} 积分`);
      if (ac.signal.aborted || stale()) return;
      const rejected = !checkOnly && ([400, 401, 402, 403, 413, 429].includes(r.status)
        || ["MODEL_UNVERIFIED", "MODEL_LLM_PRICE_UNKNOWN", "MODEL_LLM_DISABLED"].includes(result.code ?? ""));
      if ((result.text && !result.error) || result.code === "MODEL_UPSTREAM_FAILED" || rejected) {
        resolved.current.add(intent);
        if (checkOnly && abortRef.current && activeKey.current === key) abortRef.current.abort();
        if (safeStorage.getItem(storageKey) === JSON.stringify(intent)) safeStorage.removeItem(storageKey);
        setPending(prev => {
          if (prev[sessionId]?.key !== key) return prev;
          const next = { ...prev };
          delete next[sessionId];
          return next;
        });
        setError(result.error ?? null);
      } else if (!abortRef.current || !checkOnly) setError(uncertain);
    } catch {
      if (!stale()) setError(uncertain);
    } finally {
      clearTimeout(deadline);
      received();
      if (checkOnly) checking.current = false;
      else { abortRef.current = null; setBusy(false); }
    }
  }, [userId]);

  const original = pending[activeId];
  useEffect(() => {
    if (!original || typeof document === "undefined") return;
    const resume = () => {
      if (document.visibilityState === "visible") void runChat(original, true);
    };
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("pageshow", resume);
    return () => {
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("pageshow", resume);
    };
  }, [original, runChat]);

  async function send(rawText?: string, baseMsgs?: ChatMsg[]) {
    const text = (rawText ?? input).trim();
    if (!loaded || !text || busy || abortRef.current || checking.current || !active) return;
    if (!userId) { openAuth("login"); return; }
    if (original) return runChat(original, true);
    try { requirePaymentCrypto(); } catch { setError(upgradeMessage); return; }
    const messages = [...(baseMsgs ?? msgs), { role: "user" as const, content: text, ts: Date.now() }];
    const sendText = presetId ? `目标视频模型：${PRESET_SPECS[presetId as keyof typeof PRESET_SPECS].model}；规格：${specDur}秒、${specAspect}、${specRes}。\n${text}` : text;
    const intent = { owner: userId, key: secureUUID(), text: sendText, model: modelId, sessionId: active.id, messages, ...(presetId ? { presetId } : {}) };
    if (presetId) setMsgPreset((prev) => ({ ...prev, [messages.length]: presetId }));
    patchSession(active.id, s => ({ ...s, msgs: messages, updatedAt: Date.now(),
      title: s.msgs.length === 0 ? titleFromText(text) : s.title }));
    if (rawText === undefined) setInput("");
    stickBottom.current = true;
    await runChat(intent, false);
  }
  function regenerate() {
    const lastUserIdx = [...msgs].map((m, i) => (m.role === "user" ? i : -1)).filter((i) => i >= 0).pop();
    if (lastUserIdx === undefined || busy) return;
    if (original) { void runChat(original, true); return; }
    if (!window.confirm("重新生成属于新的生成请求，可能再次扣除积分，确定继续？")) return;
    void send(msgs[lastUserIdx].content, msgs.slice(0, lastUserIdx));
  }
  function resendEdited() {
    if (editingMsg === null || busy) return;
    if (original) { void runChat(original, true); return; }
    if (!window.confirm("编辑后重新发送可能产生新的积分费用，确定继续？")) return;
    const idx = editingMsg; const text = editText;
    setEditingMsg(null);
    void send(text, msgs.slice(0, idx));
  }

  const families = useMemo(() => ["全部", ...Array.from(new Set(EVA_LLM_PUBLIC.map((m) => m.family)))], []);
  const filtered = EVA_LLM_PUBLIC.filter((m) =>
    (family === "全部" || m.family === family) &&
    (m.name.toLowerCase().includes(query.trim().toLowerCase()) || m.family.toLowerCase().includes(query.trim().toLowerCase())));
  const byId = (id: string) => EVA_LLM_PUBLIC.find((m) => m.id === id);
  const histFiltered = sessions.filter((s) => !histQuery.trim() || s.title.toLowerCase().includes(histQuery.trim().toLowerCase())
    || s.msgs.some((m) => m.content.toLowerCase().includes(histQuery.trim().toLowerCase())));
  const isMobile = typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches;

  const modelRow = (m: EvaLlmPublicModel) => (
    <div key={m.id} className={`flex items-center gap-2 rounded-xl px-3 py-2 transition hover:bg-white/5 ${modelId === m.id ? "bg-[#9FC7FF]/10" : ""}`}>
      <button type="button" onClick={() => pickModel(m.id)} disabled={!m.available} className="min-h-11 flex-1 text-left disabled:cursor-not-allowed disabled:opacity-50">
        <span className="block text-sm font-medium text-[#EFF4FF]">{m.name} {m.available
          ? <span className="text-xs text-emerald-300">可用</span>
          : <span className="text-xs text-[#9FACBF]">暂不可用</span>}</span>
        <span className="block text-xs text-[#9FACBF]">{m.family} · {m.creditsPerCall !== null ? "按次计费" : "按 Token 计费"} · {saleText(m)}</span>
        {modelLimit(m.id) && <span className="block text-xs text-[#9FACBF]/80">{modelLimit(m.id)}</span>}
      </button>
      <button type="button" aria-label={favorites.includes(m.id) ? "取消收藏" : "收藏模型"}
        onClick={() => setFavorites((f) => f.includes(m.id) ? f.filter((x) => x !== m.id) : [m.id, ...f])}
        className="flex min-h-11 min-w-11 items-center justify-center text-lg text-[#9FC7FF] active:scale-95">
        {favorites.includes(m.id) ? "★" : "☆"}</button>
    </div>
  );
  const modelPanel = (
    <div className="flex max-h-[70dvh] flex-col overflow-y-auto">
      <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索模型" aria-label="搜索模型"
        className="mb-2 min-h-11 w-full rounded-xl border border-[#334764] bg-[#0E192B] px-3 text-base text-[#EFF4FF] outline-none focus:border-[#9FC7FF]" />
      <div className="mb-2 flex shrink-0 gap-1.5 overflow-x-auto py-1 md:flex-wrap">{families.map((f) => (
        <button key={f} type="button" aria-pressed={family === f} onClick={() => setFamily(f)}
          className={`min-h-11 shrink-0 rounded-full px-3 text-xs transition active:scale-95 ${family === f ? "bg-[#9FC7FF] text-[#0B1321]" : "bg-white/5 text-[#9FACBF]"}`}>{f}</button>))}</div>
      <div className="flex min-h-11 shrink-0 items-center justify-between px-2 text-xs text-[#9FACBF]">
        <span role="status">匹配 {filtered.length} / 共 {EVA_LLM_PUBLIC.length} 个模型</span>
        <button type="button" className="min-h-11 px-2 text-blue-300 disabled:text-slate-500"
          disabled={!query && family === "全部"} onClick={clearModelFilters}>清空筛选</button>
      </div>
      <div className="overflow-y-auto pr-1">
        {!query.trim() && family === "全部" && favorites.length > 0 && <><p className="px-3 pb-1 pt-2 text-xs text-[#9FACBF]">收藏</p>
          {favorites.map(byId).filter(Boolean).map((m) => modelRow(m!))}</>}
        {!query.trim() && family === "全部" && recent.length > 0 && <><p className="px-3 pb-1 pt-2 text-xs text-[#9FACBF]">最近使用</p>
          {recent.map(byId).filter(Boolean).map((m) => modelRow(m!))}</>}
        <p className="px-3 pb-1 pt-2 text-xs text-[#9FACBF]">{query.trim() || family !== "全部" ? "搜索结果" : "全部模型"}</p>
        {filtered.map(modelRow)}
        {filtered.length === 0 && <p className="px-3 py-4 text-sm text-[#9FACBF]">没有匹配的模型</p>}
      </div>
    </div>
  );
  const sidebar = (
    <div className="flex h-full flex-col bg-[#0E192B]">
      <div className="p-3">
        <button type="button" onClick={createChat}
          className="min-h-11 w-full rounded-xl bg-[#9FC7FF] font-semibold text-[#0B1321] transition hover:brightness-110 active:scale-[0.98]">＋ 新建对话</button>
        <input value={histQuery} onChange={(e) => setHistQuery(e.target.value)} placeholder="搜索历史对话" aria-label="搜索历史对话"
          className="mt-2 min-h-11 w-full rounded-xl border border-[#334764] bg-[#0B1321] px-3 text-base text-[#EFF4FF] outline-none focus:border-[#9FC7FF]" />
      </div>
      <div className="flex-1 overflow-y-auto px-2 pb-3">
        {groupSessions(histFiltered).map(({ group, items }) => (
          <div key={group}>
            <p className="px-2 pb-1 pt-3 text-xs text-[#9FACBF]">{group}</p>
            {items.map((s) => (
              <div key={s.id} className={`group flex items-center gap-1 rounded-xl px-2 transition hover:bg-white/5 ${s.id === activeId ? "bg-[#9FC7FF]/10" : ""}`}>
                <button type="button" onClick={() => { setActiveId(s.id); setSidebarOpen(false); stickBottom.current = true; }}
                  className="min-h-11 flex-1 truncate text-left text-sm text-[#EFF4FF]">{s.pinned ? "📌 " : ""}{s.title}</button>
                <button type="button" aria-label="置顶" onClick={() => patchSession(s.id, (x) => ({ ...x, pinned: !x.pinned }))}
                  className="flex min-h-11 min-w-11 items-center justify-center text-xs text-[#9FACBF] hover:text-[#EFF4FF]">{s.pinned ? "取消置顶" : "置顶"}</button>
                <button type="button" aria-label="重命名" onClick={() => renameChat(s.id, s.title)}
                  className="flex min-h-11 min-w-11 items-center justify-center text-xs text-[#9FACBF] hover:text-[#EFF4FF]">改名</button>
                <button type="button" aria-label="删除对话" onClick={() => deleteChat(s.id)}
                  className="flex min-h-11 min-w-11 items-center justify-center text-xs text-red-300/80 hover:text-red-300">删除</button>
              </div>))}
          </div>))}
        {histFiltered.length === 0 && <p className="px-2 py-4 text-sm text-[#9FACBF]">暂无历史对话</p>}
      </div>
    </div>
  );
  const composer = (
    <div className="relative w-full">
      {modelMenu && <div className={`language-picker lang-menu fixed inset-x-0 bottom-0 z-40 rounded-t-3xl border border-[#334764] bg-[#0E192B] p-3 pb-[calc(12px+env(safe-area-inset-bottom))] shadow-2xl md:w-[420px] md:max-w-full md:rounded-2xl md:pb-3 ${msgs.length
        ? "md:absolute md:inset-x-auto md:bottom-full md:left-0 md:mb-2"
        : "md:mx-auto md:bottom-auto md:top-1/2 md:-translate-y-1/2"}`}>
        {modelPanel}</div>}
      {original && (!busy || error === uncertain) && <p role="status" className="mb-2 text-sm text-[#9FC7FF]">
        {error !== uncertain && uncertain + "。"}<button type="button" className="underline" onClick={() => void runChat(original, true)}>核查原请求</button>
      </p>}
      {presetId && (() => { const spec = PRESET_SPECS[presetId as keyof typeof PRESET_SPECS]; return (
      <div className="mb-2 rounded-2xl border border-[#334764] bg-[#101D31] p-3" role="group" aria-label="视频模型规格">
        <p className="text-sm font-semibold text-[#9FC7FF]">✓ {spec.model} · {specDur}秒 · {specAspect} · {specRes}</p>
        <p className="mt-1 text-xs text-[#B4C4DC]">填创意后点「生成提示词」，产出适配 {spec.model} 的七段提示词。套用免费，生成按语言模型计费。</p>
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
          {[["seedance26-general","SD2.6通用"],["seedance26-lock15","SD2.6锁脸"],["happywan-general","HappyWan"],["kling45-general","Kling 4.5"]].map(([id,label])=>(
            <button key={id} type="button" aria-pressed={presetId===id} onClick={()=>pickPreset(id)}
              className={`min-h-11 rounded-full px-3 transition active:scale-95 ${presetId===id?"bg-[#9FC7FF] font-semibold text-[#0B1321]":"bg-white/5 text-[#9FACBF]"}`}>{label}</button>))}
          <button type="button" onClick={()=>pickPreset(null)} className="min-h-11 px-2 text-[#9FACBF] underline">退出预设</button>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-[#9FACBF]">时长</span>
          {[5,10,15,30].filter(d=>d>=spec.min&&d<=spec.max).map(d=>(
            <button key={d} type="button" aria-pressed={specDur===d} onClick={()=>setSpecDur(d)}
              className={`min-h-11 rounded-full px-3 ${specDur===d?"bg-[#9FC7FF] font-semibold text-[#0B1321]":"bg-white/5 text-[#9FACBF]"}`}>{d}秒</button>))}
          <input type="number" aria-label="时长秒" min={spec.min} max={spec.max} value={specDur} disabled={spec.min===spec.max}
            onChange={(e)=>setSpecDur(Math.min(spec.max,Math.max(spec.min,Number(e.target.value)||spec.defDur)))}
            className="min-h-11 w-20 rounded-full border border-[#334764] bg-[#0B1526] px-3 text-base text-[#EFF4FF]" />
          <span className="text-[#9FACBF]">画幅</span>
          {PRESET_ASPECTS.map(a=>(
            <button key={a} type="button" aria-pressed={specAspect===a} onClick={()=>setSpecAspect(a)}
              className={`min-h-11 rounded-full px-3 ${specAspect===a?"bg-[#9FC7FF] font-semibold text-[#0B1321]":"bg-white/5 text-[#9FACBF]"}`}>{a}</button>))}
          <span className="text-[#9FACBF]">分辨率</span>
          {spec.resolutions.map(r=>(
            <button key={r} type="button" aria-pressed={specRes===r} onClick={()=>setSpecRes(r)}
              className={`min-h-11 rounded-full px-3 ${specRes===r?"bg-[#9FC7FF] font-semibold text-[#0B1321]":"bg-white/5 text-[#9FACBF]"}`}>{r}</button>))}
        </div>
      </div>); })()}
      <div className="rounded-[24px] border border-[#334764] bg-[#152237] p-2 shadow-lg transition focus-within:border-[#9FC7FF]">
        <textarea ref={inputRef} value={input} maxLength={4000} rows={1}
          onChange={(e) => setInput(e.target.value)}
          placeholder="输入问题，或描述你想要的画面…"
          aria-label="输入问题"
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && !isMobile) {
              e.preventDefault(); void send();
            }
          }}
          className="max-h-[216px] w-full resize-none overflow-y-auto bg-transparent px-3 py-2 text-base leading-[1.7] text-[#EFF4FF] outline-none placeholder:text-[#9FACBF]" />
        <div className="flex items-center gap-2 px-1 pb-1">
          <button type="button" onClick={() => modelMenu ? closeModelMenu() : setModelMenu(true)} aria-label="切换模型" aria-expanded={modelMenu}
            className="flex min-h-11 min-w-0 max-w-[55%] shrink items-center gap-1 rounded-full border border-[#334764] bg-[#0E192B] px-3 text-sm font-medium text-[#EFF4FF] transition hover:border-[#9FC7FF] active:scale-[0.98]">
            <span className="truncate">{model?.name ?? "选择模型"}</span>
            <span className="shrink-0 text-xs text-[#9FACBF]">▾</span></button>
          <span className="min-w-0 flex-1 truncate text-xs text-[#9FACBF]">
            {model ? saleText(model) : ""}{user ? ` · 余额 ${user.credits} ⚡` : ""}
            {salesOpen === false && <span className="block">{CLOSED_NOTICE}</span>}
            {input.length > 3500 ? ` · ${input.length}/4000` : ""}
          </span>
          <a href={CREDIT_SHOP_URL} className="inline-flex min-h-11 min-w-11 shrink-0 items-center text-xs text-[#9FC7FF] hover:underline">{salesOpen ? "购买积分" : "积分与兑换"}</a>
          {busy
            ? <button type="button" onClick={() => abortRef.current?.abort()} aria-label="停止接收"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-red-400/90 text-sm font-bold text-white transition active:scale-95">■</button>
            : <button type="button" onClick={() => void send()} disabled={!input.trim()} aria-label={presetId ? "生成提示词" : "发送"}
                className={`flex h-11 shrink-0 items-center justify-center rounded-full bg-[#9FC7FF] font-bold text-[#0B1321] transition hover:brightness-110 active:scale-95 disabled:opacity-30 ${presetId ? "px-4 text-sm" : "w-11 text-lg"}`}>{presetId ? "生成提示词" : "↑"}</button>}
        </div>
      </div>
      {model && modelLimit(model.id) && <p className="mt-1 px-2 text-xs text-[#9FACBF]/80">模型限制：{modelLimit(model.id)}</p>}
    </div>
  );

  return <main className="language-page flex h-[100dvh] bg-[#0B1321] text-[#EFF4FF] md:pl-16">
    <style>{`@keyframes lang-fade{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
      @keyframes lang-breathe{0%,100%{opacity:.35}50%{opacity:1}}
      .lang-msg{animation:lang-fade .2s ease both}.lang-breathe{animation:lang-breathe 1.2s ease-in-out infinite}
      .lang-menu{animation:lang-fade .18s ease both}`}</style>
    {/* Desktop sidebar */}
    {!sidebarCollapsed && <aside className="hidden w-64 shrink-0 border-r border-[#334764]/60 transition-all duration-200 md:block">{sidebar}</aside>}
    {/* Mobile drawer */}
    {sidebarOpen && <div className="fixed inset-0 z-40 md:hidden">
      <button type="button" aria-label="关闭历史" className="absolute inset-0 bg-black/60" onClick={() => setSidebarOpen(false)} />
      <aside className="lang-menu absolute inset-y-0 left-0 w-72 max-w-[85vw] border-r border-[#334764]">{sidebar}</aside>
    </div>}
    <section className="language-content relative flex min-w-0 flex-1 flex-col pb-[calc(60px+env(safe-area-inset-bottom))] md:pb-0">
      <header className="relative z-20 flex flex-wrap items-center gap-2 border-b border-[#334764]/60 px-3 py-2">
        <button type="button" aria-label="历史对话" onClick={() => { if (window.innerWidth < 768) setSidebarOpen(true); else setSidebarCollapsed((v) => !v); }}
          className="flex min-h-11 min-w-11 items-center justify-center rounded-xl text-lg text-[#9FACBF] transition hover:bg-white/5 active:scale-95">☰</button>
        <span className="text-sm font-semibold">语言创作</span>
        <div className="ml-auto"><AuthBar compact onSalesChange={setSalesOpen} user={user} onAuthChange={setUser} /></div>
      </header>
      {modelMenu && <button type="button" aria-label="关闭模型菜单" className="fixed inset-0 z-10 cursor-default" onClick={closeModelMenu} />}

      {msgs.length === 0 ? (
        <div className="language-empty flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-4 py-4">
          <div className="my-auto flex w-full flex-col items-center">
          <h1 className="lang-msg mb-6 text-center text-3xl font-bold">今天想创作什么？</h1>
          <div className="mb-4 grid w-full max-w-[800px] grid-cols-1 gap-3 sm:grid-cols-3" role="radiogroup" aria-label="视频模型预设">
            {(["seedance26-general","happywan-general","kling45-general"] as const).map((id)=>{ const spec=PRESET_SPECS[id]; const on=presetId===id||(id==="seedance26-general"&&presetId==="seedance26-lock15"); return (
            <button key={id} type="button" role="radio" aria-checked={on} onClick={()=>pickPreset(id)}
              className={`min-h-[88px] rounded-[14px] border p-3 text-left transition active:scale-[0.98] ${on?"border-[#9FC7FF] bg-[#183459]":"border-[#6984A8]/60 bg-[#152237] hover:bg-[#1C304B]"}`}>
              <span className="block text-base font-semibold">{on?"✓ ":""}{spec.model} 提示词</span>
              <span className="mt-1 block text-[13px] text-[#B4C4DC]">{spec.use}</span>
              <span className="mt-1 block text-[13px] text-[#9FACBF]">{spec.min}–{spec.max}秒 · {spec.resolutions.join("/")}</span>
            </button>); })}
          </div>
          <div className="w-full max-w-[800px]">{composer}</div>
          <div className="mt-4 flex flex-wrap justify-center gap-2">{PRESETS.map((p) => (
            <button key={p.label} type="button" onClick={() => { setPresetId(null); }}
              className="min-h-11 rounded-full border border-[#334764] bg-[#152237] px-4 text-sm transition hover:border-[#9FC7FF] active:scale-95">{p.label}</button>))}</div>
          {error && <p className="mt-4 max-w-[800px] rounded-xl bg-red-400/10 px-4 py-2 text-sm text-red-200">{error}</p>}
          {notice && <p className="mt-4 max-w-[800px] rounded-xl bg-[#9FC7FF]/10 px-4 py-2 text-sm">{notice}</p>}
          </div>
        </div>
      ) : (<>
        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-4"
          onScroll={(e) => { const el = e.currentTarget;
            const near = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
            stickBottom.current = near; setShowBottom(!near); }}>
          <div className="mx-auto w-full max-w-[800px] py-6">
            {msgs.map((m, i) => m.role === "user" ? (
              <div key={i} className="lang-msg mb-5 flex flex-col items-end">
                {editingMsg === i ? (
                  <div className="w-full max-w-[85%]">
                    <textarea value={editText} onChange={(e) => setEditText(e.target.value)} rows={3} maxLength={4000}
                      className="w-full rounded-2xl border border-[#334764] bg-[#152237] p-3 text-base outline-none focus:border-[#9FC7FF]" />
                    <div className="mt-2 flex justify-end gap-2">
                      <button type="button" onClick={() => setEditingMsg(null)} className="min-h-11 rounded-full bg-white/5 px-4 text-sm">取消</button>
                      <button type="button" onClick={resendEdited} disabled={!editText.trim() || busy}
                        className="min-h-11 rounded-full bg-[#9FC7FF] px-4 text-sm font-semibold text-[#0B1321] disabled:opacity-30">重新发送</button>
                    </div>
                  </div>
                ) : (<>
                  <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-3xl bg-[#1D2F4D] px-4 py-3 text-base leading-[1.7]">{m.content}</div>
                  <div className="mt-1 flex gap-1">
                    <button type="button" onClick={() => void copyMessage(m.content, `u${i}`)}
                      className="min-h-11 rounded-full px-3 text-xs text-[#9FACBF] hover:bg-white/5">{copiedAt === `u${i}` ? "已复制" : "复制"}</button>
                    <button type="button" onClick={() => { setEditingMsg(i); setEditText(m.content); }}
                      className="min-h-11 rounded-full px-3 text-xs text-[#9FACBF] hover:bg-white/5">编辑</button>
                  </div></>)}
              </div>
            ) : (
              <div key={i} className="lang-msg mb-6">
                <p className="mb-1 text-xs text-[#9FACBF]">{m.model ?? "助手"}</p>
                <Markdown text={m.content} />
                {(msgPreset[i] ?? presetId) && (() => { const pid = (msgPreset[i] ?? presetId)!; const errs = validatePreset(pid, m.content);
                  return errs.length === 0
                  ? <p className="mt-1 text-xs text-emerald-300">✓ 校验通过 · 适配 {PRESET_SPECS[pid as keyof typeof PRESET_SPECS].model}</p>
                  : <p className="mt-1 text-xs text-[#FFD166]">格式待修正：{errs.join("、")}（可编辑后免费重校验，不会自动重生成）</p>; })()}
                <div className="mt-2 flex flex-wrap gap-1">
                  <button type="button" onClick={() => void copyMessage(m.content, `a${i}`)}
                    className="min-h-11 rounded-full px-3 text-xs text-[#9FACBF] hover:bg-white/5">{copiedAt === `a${i}` ? "已复制" : "复制回复"}</button>
                  <button type="button" onClick={regenerate} disabled={busy}
                    className="min-h-11 rounded-full px-3 text-xs text-[#9FACBF] hover:bg-white/5 disabled:opacity-40">重新生成</button>
                  <a href={`/image?prompt=${encodeURIComponent(m.content.slice(0, 5000))}`}
                    className="flex min-h-11 items-center rounded-full px-3 text-xs text-[#9FACBF] hover:bg-white/5">发送到图片页</a>
                  <a href={`/?prompt=${encodeURIComponent(m.content.slice(0, 5000))}${(msgPreset[i] ?? presetId) ? `&presetModel=${encodeURIComponent(PRESET_SPECS[(msgPreset[i] ?? presetId) as keyof typeof PRESET_SPECS].model)}&duration=${specDur}&aspect=${encodeURIComponent(specAspect)}&resolution=${specRes}` : ""}`}
                    className="flex min-h-11 items-center rounded-full px-3 text-xs text-[#9FACBF] hover:bg-white/5">发送到视频页</a>
                </div>
              </div>
            ))}
            {busy && <p className="lang-breathe mb-4 text-sm text-[#9FACBF]">正在生成…（停止接收后服务端可能仍计费）</p>}
            {error && <p className="mb-4 rounded-xl bg-red-400/10 px-4 py-2 text-sm text-red-200">{error}</p>}
            {notice && <p className="mb-4 rounded-xl bg-[#9FC7FF]/10 px-4 py-2 text-sm">{notice}</p>}
          </div>
        </div>
        {showBottom && <button type="button" aria-label="回到底部"
          onClick={() => { stickBottom.current = true; const el = scrollRef.current; if (el) el.scrollTop = el.scrollHeight; setShowBottom(false); }}
          className="lang-menu absolute bottom-36 left-1/2 z-10 flex h-11 w-11 -translate-x-1/2 items-center justify-center rounded-full border border-[#334764] bg-[#152237] shadow-lg transition active:scale-95">↓</button>}
        <div className="px-4 pb-3 pt-1"><div className="mx-auto w-full max-w-[800px]">{composer}</div></div>
      </>)}
    </section>
  </main>;
}

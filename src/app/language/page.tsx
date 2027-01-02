"use client";
import { usePanelFocus } from "@/lib/use-panel-focus";
import { copyText, safeStorage, supportsFetchStream } from "@/lib/browser-compat";
import { prepareImage, supportsImages, maxImages } from "@/lib/language-images";
import { readChat } from "@/lib/language-stream";
import { secureUUID, upgradeMessage, requirePaymentCrypto } from "@/lib/generation-client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LlmModelPublic } from "@/lib/public-models";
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
type Intent = { imageHashes?: string[]; owner: string; key: string; text: string; model: string; messages: ChatMsg[]; sessionId: string };
const uncertain = "回复可能不完整，服务端可能已生成并计费，结果待核对，请勿重复发送";
const PRESETS = [
  { label: "提示词优化", text: "把下面这段视频提示词优化成首尾帧描述，保留主体、服装、场景和运镜：\n" },
  { label: "脚本创作", text: "帮我写一个 30 秒短视频脚本，包含分镜、台词和运镜，主题是：\n" },
  { label: "分镜生成", text: "把下面这个故事拆成分镜表，每镜包含景别、动作、时长和画面描述：\n" },
  { label: "文案创作", text: "帮我写一段短视频发布文案，简洁有吸引力，主题是：\n" },
];
const saleText = (m: LlmModelPublic) => m.creditsPerCall !== null
  ? `${m.creditsPerCall} ⚡/次`
  : m.inputCreditsPerM !== null ? `输入 ${m.inputCreditsPerM} ⚡/百万Token · 输出 ${m.outputCreditsPerM} ⚡/百万Token` : "价格待核实";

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
  const [llmModels, setLlmModels] = useState<LlmModelPublic[]>([]);
  const [modelId, setModelId] = useState("llm-grok-4.6");
  useEffect(() => { let live = true; fetch("/api/mode?scope=language", { cache: "no-store" }).then((r) => r.json()).then((d) => { if (!live || !Array.isArray(d.llmModels)) return; setLlmModels(d.llmModels); setModelId((cur) => d.llmModels.some((m: LlmModelPublic) => m.id === cur && m.available) ? cur : (d.llmModels.find((m: LlmModelPublic) => m.id === "llm-grok-4.6" && m.available)?.id ?? d.llmModels.find((m: LlmModelPublic) => m.available)?.id ?? d.llmModels[0]?.id ?? "")); }).catch(() => {}); return () => { live = false; }; }, []);
  const [favorites, setFavorites] = useState<string[]>([]);
  const [recent, setRecent] = useState<string[]>([]);
  const [input, setInput] = useState("");
  const [pictures, setPictures] = useState<Awaited<ReturnType<typeof prepareImage>>[]>([]);
  const [processing, setProcessing] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const currentSession = useRef(activeId);
  useEffect(() => { currentSession.current = activeId; }, [activeId]);
  const pictureVersion = useRef(0);
  function clearPictures() {
    pictureVersion.current++;
    setPictures([]);
    setProcessing(false);
  }
  async function selectPictures(files: File[]) {
    if (!files.length) return;
    if (files.length + pictures.length > maxImages) { setError("每条消息最多 4 张图片"); return; }
    const version = ++pictureVersion.current;
    setProcessing(true);
    setError(null);
    try {
      const next: typeof pictures = [];
      for (const file of files) next.push(await prepareImage(file));
      if (version === pictureVersion.current) setPictures(prev => [...prev, ...next]);
    } catch {
      if (version === pictureVersion.current) setError("无法处理图片，请选择有效的 JPG、PNG 或 WebP，压缩后每张不超过 5MB");
    } finally {
      if (version === pictureVersion.current) setProcessing(false);
    }
  }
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
  const [pending, setPending] = useState<Record<string, Intent>>({});
  const resolved = useRef(new WeakSet<Intent>());
  const checks = useRef(new Map<string, Promise<{ resolved: boolean; assistantText?: string }>>());
  const missing = useRef(new WeakSet<Intent>());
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
  const model = llmModels.find((m) => m.id === modelId) ?? null;
  const vision = model?.available && supportsImages(modelId);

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
      if (prefs.modelId && llmModels.some((m) => m.id === prefs.modelId && m.available)) setModelId(prefs.modelId);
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
    setSessions(list); setActiveId(Object.keys(restored)[0] ?? list[0].id); setLoaded(true);
  }, [userId, llmModels]);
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
    clearPictures();
    const s = newSession();
    setSessions((prev) => [s, ...prev]); setActiveId(s.id);
    setInput(""); setError(null); setSidebarOpen(false); stickBottom.current = true;
  }
  function deleteChat(id: string) {
    if (pending[id]) { setError(uncertain); return; }
    if (!window.confirm("删除这个对话？删除后无法恢复。")) return;
    if (id === activeId) clearPictures();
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
    if (busy || processing || !llmModels.find((m) => m.id === id)?.available) return;
    if (!supportsImages(id)) {
      if (pictures.length || processing) setNotice("已清空图片，当前模型无法发送图片");
      clearPictures();
    }
    setModelId(id); setRecent((r) => touchRecent(r, id)); closeModelMenu();
  }
  async function copyMessage(text: string, mark: string) {
    if (await copyText(text)) { setCopiedAt(mark); setTimeout(() => setCopiedAt(null), 1500); }
  }

  const requestChat = useCallback(async (intent: Intent, checkOnly: boolean, urls?: string[]): Promise<{ resolved: boolean; assistantText?: string }> => {
    if (resolved.current.has(intent) || intent.owner !== userId || (!checkOnly && abortRef.current)) return { resolved: false };
    const { key, model, text, messages, sessionId } = intent;
    const storageKey = userStorageKey("language-pending-" + sessionId, userId);
    const ac = new AbortController();
    if (!checkOnly) {
      activeKey.current = key;
      abortRef.current = ac;
      setBusy(true);
      safeStorage.setItem(storageKey, JSON.stringify(intent));
      setPending(prev => ({ ...prev, [sessionId]: intent }));
    }
    setError(null);
    const stale = () => resolved.current.has(intent) || loadedFor.current !== intent.owner;
    const release = () => {
      if (abortRef.current !== ac) return;
      activeKey.current = "";
      abortRef.current = null;
      setBusy(false);
    };
    // A suspended WebView may never resolve the old reader, even after abort.
    ac.signal.addEventListener("abort", release, { once: true });
    const deadline = setTimeout(() => ac.abort(), checkOnly ? 15000 : 135000);
    const slow = setTimeout(() => !stale() && setNotice("模型正在回复，请勿重复发送"), 8000);
    const received = () => { clearTimeout(slow); if (!stale()) setNotice(null); };
    const modelName = llmModels.find(m => m.id === model)?.name ?? model;
    const writeAssistant = (content: string) => {
      if (ac.signal.aborted || stale()) return;
      received();
      setSessions(prev => prev.map(s => {
        const last = s.msgs.at(-1);
        // A checkpoint can lag behind the live reader or a locally saved prefix.
        if (s.id !== sessionId || (last?.role === "assistant" && last.content.startsWith(content))) return s;
        return { ...s, updatedAt: Date.now(),
          msgs: [...messages, { role: "assistant", content, model: modelName, ts: Date.now() }] };
      }));
    };
    try {
      const r = await fetch("/api/gen/chat", {
        method: "POST", signal: ac.signal,
        headers: { "Content-Type": "application/json", "Idempotency-Key": key },
        body: JSON.stringify({
          ...(checkOnly && missing.current.has(intent) && activeKey.current !== key ? { closeMissing: true } : {}),
          model, messages, owner: intent.owner, checkOnly, stream: !checkOnly && supportsFetchStream(),
          ...(checkOnly ? { lookupMessage: text, imageHashes: intent.imageHashes } : { message: text, images: urls }),
        }),
      });
      // readChat handles text/event-stream and JSON replays of completed requests.
      if (stale()) return { resolved: false };
      if (r.status === 401) openAuth("login");
      const result = await readChat(r, writeAssistant);
      if (ac.signal.aborted || stale()) return { resolved: false };
      if (checkOnly && result.code === "REVIEW_PENDING" && !result.text) missing.current.add(intent);
      const rejected = !checkOnly && ([400, 401, 402, 403, 413, 429].includes(r.status)
        || ["MODEL_UNAVAILABLE", "MODEL_UNVERIFIED", "MODEL_LLM_PRICE_UNKNOWN", "MODEL_LLM_DISABLED"].includes(result.code ?? ""));
      const deliveredPending = result.code === "REVIEW_PENDING" && !!result.text?.trim();
      if ((result.text && !result.error) || deliveredPending || ["MODEL_FAILED", "REFUND_PENDING", "REQUEST_CLOSED", "idempotency_conflict"].includes(result.code ?? "") || rejected) {
        resolved.current.add(intent);
        // Balance refresh must never keep the composer locked.
        void fetch("/api/auth/me", { cache: "no-store" }).then(r => r.json()).then(d => {
          if (loadedFor.current === intent.owner && d.user?.id === intent.owner) setUser(d.user);
        }).catch(() => {});
        if (result.delivery === "truncated") setNotice(`达到输出上限，内容可能未完，本次实扣 ${result.credits ?? ""} 积分`);
        if (intent.imageHashes) {
          if (result.text) {
            if (currentSession.current === sessionId) setPictures(prev => prev.every((p,i) => p.hash === intent.imageHashes?.[i]) ? [] : prev);
          } else {
            setSessions(prev => prev.map(s => s.id === sessionId ? { ...s, msgs: messages.slice(0,-1) } : s));
            if (currentSession.current === sessionId) setInput(prev => prev || text);
          }
        }
        if (checkOnly && abortRef.current && activeKey.current === key) abortRef.current.abort();
        if (safeStorage.getItem(storageKey) === JSON.stringify(intent)) safeStorage.removeItem(storageKey);
        setPending(prev => {
          if (prev[sessionId]?.key !== key) return prev;
          const next = { ...prev };
          delete next[sessionId];
          return next;
        });
        if (deliveredPending) { setError(null); setNotice("回复已送达，积分待核对，可继续聊天"); }
        else setError(result.error ?? null);
        return { resolved: true, assistantText: result.text };
      } else if (!abortRef.current || !checkOnly) {
        setError(result.code === "duplicate_in_progress" ? "正在恢复原回复，请稍候" : uncertain);
      }
      return { resolved: false };
    } catch {
      if (!stale() && !ac.signal.aborted) setError(uncertain);
      return { resolved: false };
    } finally {
      clearTimeout(deadline);
      received();
      release();
    }
  }, [userId, llmModels, setUser]);

  const runChat = useCallback((intent: Intent, checkOnly: boolean, urls?: string[]) => {
    const checking = checks.current;
    const current = checking.get(intent.key);
    if (current) return current;
    if (!checkOnly) return requestChat(intent, false, urls);
    const query = requestChat(intent, true).finally(() => checking.delete(intent.key));
    checking.set(intent.key, query);
    return query;
  }, [requestChat]);

  const original = pending[activeId];
  useEffect(() => {
    if (!original || typeof document === "undefined") return;
    const resume = () => {
      if (document.visibilityState === "visible") void runChat(original, true);
    };
    if (!busy) resume();
    const timer = setInterval(resume, busy ? 8000 : 2500);
    window.addEventListener("online", resume);
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("pageshow", resume);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", resume);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("pageshow", resume);
    };
  }, [original, runChat, busy]);

  async function send(rawText?: string, baseMsgs?: ChatMsg[]) {
    const text = (rawText ?? input).trim();
    const attached = rawText === undefined ? pictures : [];
    if (processing || (attached.length && !vision)) return;
    if (original && attached.length && !original.imageHashes) { await runChat(original, true); return; }
    if (!loaded || !text || busy || abortRef.current || !active) return;
    if (!userId) { openAuth("login"); return; }
    let base = baseMsgs ?? msgs;
    if (original) {
      if (original.imageHashes) { await runChat(original, true); return; }
      const unlocked = await runChat(original, true);
      if (!unlocked.resolved || loadedFor.current !== userId || abortRef.current || currentSession.current !== active.id) return;
      const last = base.at(-1);
      if (!baseMsgs && unlocked.assistantText && !(last?.role === "assistant" && last.content.startsWith(unlocked.assistantText)))
        base = [...original.messages, { role: "assistant", content: unlocked.assistantText, ts: Date.now() }];
    }
    try { requirePaymentCrypto(); } catch { setError(upgradeMessage); return; }
    const messages = [...base, { role: "user" as const, content: text, imageCount: attached.length || undefined, ts: Date.now() }];
    const sendText = text;
    const intent = { imageHashes: attached.length ? attached.map(p => p.hash) : undefined, owner: userId, key: secureUUID(), text: sendText, model: modelId, sessionId: active.id, messages };
    patchSession(active.id, s => ({ ...s, msgs: messages, updatedAt: Date.now(),
      title: s.msgs.length === 0 ? titleFromText(text) : s.title }));
    setEditingMsg(null);
    if (rawText === undefined) setInput("");
    stickBottom.current = true;
    await runChat(intent, false, attached.length ? attached.map(p => p.url) : undefined);
  }
  function regenerate() {
    const lastUserIdx = [...msgs].map((m, i) => (m.role === "user" ? i : -1)).filter((i) => i >= 0).pop();
    if (lastUserIdx === undefined || busy) return;
    if (msgs[lastUserIdx].imageCount) { setError("原图未保存，请重新选择图片后发送"); return; }
    if (!window.confirm("重新生成属于新的生成请求，可能再次扣除积分，确定继续？")) return;
    void send(msgs[lastUserIdx].content, msgs.slice(0, lastUserIdx));
  }
  function resendEdited() {
    if (editingMsg === null || busy) return;
    if (msgs[editingMsg].imageCount) { setError("原图未保存，请重新选择图片后发送"); return; }
    if (!window.confirm("编辑后重新发送可能产生新的积分费用，确定继续？")) return;
    const idx = editingMsg; const text = editText;
    void send(text, msgs.slice(0, idx));
  }

  const families = useMemo(() => ["全部", ...Array.from(new Set(llmModels.map((m) => m.family)))], [llmModels]);
  const filtered = llmModels.filter((m) =>
    (family === "全部" || m.family === family) &&
    (m.name.toLowerCase().includes(query.trim().toLowerCase()) || m.family.toLowerCase().includes(query.trim().toLowerCase())));
  const byId = (id: string) => llmModels.find((m) => m.id === id);
  const histFiltered = sessions.filter((s) => !histQuery.trim() || s.title.toLowerCase().includes(histQuery.trim().toLowerCase())
    || s.msgs.some((m) => m.content.toLowerCase().includes(histQuery.trim().toLowerCase())));
  const isMobile = typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches;

  const modelRow = (m: LlmModelPublic) => (
    <div key={m.id} className={`flex items-center gap-2 rounded-xl px-3 py-2 transition hover:bg-white/5 ${modelId === m.id ? "bg-[#83E3BF]/10" : ""}`}>
      <button type="button" onClick={() => pickModel(m.id)} disabled={!m.available} className="min-h-11 flex-1 text-left disabled:cursor-not-allowed disabled:opacity-50">
        <span className="block text-sm font-medium text-[#E6F4EE]">{m.name} {m.available && supportsImages(m.id) && "· 可传图 "}{m.available
          ? <span className="text-xs text-emerald-300">可用</span>
          : <span className="text-xs text-[#A7C4B8]">暂不可用</span>}</span>
        <span className="block text-xs text-[#A7C4B8]">{m.family} · {m.creditsPerCall !== null ? "按次计费" : "按 Token 计费"} · {saleText(m)}</span>
        {m.limit && <span className="block text-xs text-[#A7C4B8]/80">{m.limit}</span>}
      </button>
      <button type="button" aria-label={favorites.includes(m.id) ? "取消收藏" : "收藏模型"}
        onClick={() => setFavorites((f) => f.includes(m.id) ? f.filter((x) => x !== m.id) : [m.id, ...f])}
        className="flex min-h-11 min-w-11 items-center justify-center text-lg text-[#83E3BF] active:scale-95">
        {favorites.includes(m.id) ? "★" : "☆"}</button>
    </div>
  );
  const modelPanel = (
    <div className="flex max-h-[70dvh] flex-col overflow-y-auto">
      <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索模型" aria-label="搜索模型"
        className="mb-2 min-h-11 w-full rounded-xl border border-[#2F5D4F] bg-[#0F2D26] px-3 text-base text-[#E6F4EE] outline-none focus:border-[#83E3BF]" />
      <div className="mb-2 flex shrink-0 gap-1.5 overflow-x-auto py-1 md:flex-wrap">{families.map((f) => (
        <button key={f} type="button" aria-pressed={family === f} onClick={() => setFamily(f)}
          className={`min-h-11 shrink-0 rounded-full px-3 text-xs transition active:scale-95 ${family === f ? "bg-[#83E3BF] text-[#0A211C]" : "bg-white/5 text-[#A7C4B8]"}`}>{f}</button>))}</div>
      <div className="flex min-h-11 shrink-0 items-center justify-between px-2 text-xs text-[#A7C4B8]">
        <span role="status">匹配 {filtered.length} / 共 {llmModels.length} 个模型</span>
        <button type="button" className="min-h-11 px-2 text-[#83E3BF] disabled:text-[#6B8F81]"
          disabled={!query && family === "全部"} onClick={clearModelFilters}>清空筛选</button>
      </div>
      <div className="overflow-y-auto pr-1">
        {!query.trim() && family === "全部" && favorites.length > 0 && <><p className="px-3 pb-1 pt-2 text-xs text-[#A7C4B8]">收藏</p>
          {favorites.map(byId).filter(Boolean).map((m) => modelRow(m!))}</>}
        {!query.trim() && family === "全部" && recent.length > 0 && <><p className="px-3 pb-1 pt-2 text-xs text-[#A7C4B8]">最近使用</p>
          {recent.map(byId).filter(Boolean).map((m) => modelRow(m!))}</>}
        <p className="px-3 pb-1 pt-2 text-xs text-[#A7C4B8]">{query.trim() || family !== "全部" ? "搜索结果" : "全部模型"}</p>
        {filtered.map(modelRow)}
        {filtered.length === 0 && <p className="px-3 py-4 text-sm text-[#A7C4B8]">没有匹配的模型</p>}
      </div>
    </div>
  );
  const sidebar = (
    <div className="flex h-full flex-col bg-[#0F2D26]">
      <div className="p-3">
        <button type="button" onClick={createChat}
          className="min-h-11 w-full rounded-xl bg-[#83E3BF] font-semibold text-[#0A211C] transition hover:brightness-110 active:scale-[0.98]">＋ 新建对话</button>
        <input value={histQuery} onChange={(e) => setHistQuery(e.target.value)} placeholder="搜索历史对话" aria-label="搜索历史对话"
          className="mt-2 min-h-11 w-full rounded-xl border border-[#2F5D4F] bg-[#0A211C] px-3 text-base text-[#E6F4EE] outline-none focus:border-[#83E3BF]" />
      </div>
      <div className="flex-1 overflow-y-auto px-2 pb-3">
        {groupSessions(histFiltered).map(({ group, items }) => (
          <div key={group}>
            <p className="px-2 pb-1 pt-3 text-xs text-[#A7C4B8]">{group}</p>
            {items.map((s) => (
              <div key={s.id} className={`group flex items-center gap-1 rounded-xl px-2 transition hover:bg-white/5 ${s.id === activeId ? "bg-[#83E3BF]/10" : ""}`}>
                <button type="button" onClick={() => { if (s.id !== activeId) clearPictures(); setActiveId(s.id); setSidebarOpen(false); stickBottom.current = true; }}
                  className="min-h-11 flex-1 truncate text-left text-sm text-[#E6F4EE]">{s.pinned ? "📌 " : ""}{s.title}</button>
                <button type="button" aria-label="置顶" onClick={() => patchSession(s.id, (x) => ({ ...x, pinned: !x.pinned }))}
                  className="flex min-h-11 min-w-11 items-center justify-center text-xs text-[#A7C4B8] hover:text-[#E6F4EE]">{s.pinned ? "取消置顶" : "置顶"}</button>
                <button type="button" aria-label="重命名" onClick={() => renameChat(s.id, s.title)}
                  className="flex min-h-11 min-w-11 items-center justify-center text-xs text-[#A7C4B8] hover:text-[#E6F4EE]">改名</button>
                <button type="button" aria-label="删除对话" onClick={() => deleteChat(s.id)}
                  className="flex min-h-11 min-w-11 items-center justify-center text-xs text-red-300/80 hover:text-red-300">删除</button>
              </div>))}
          </div>))}
        {histFiltered.length === 0 && <p className="px-2 py-4 text-sm text-[#A7C4B8]">暂无历史对话</p>}
      </div>
    </div>
  );
  const composer = (
    <div className="relative w-full">
      {modelMenu && <div className={`language-picker lang-menu fixed inset-x-0 bottom-0 z-40 rounded-t-3xl border border-[#2F5D4F] bg-[#0F2D26] p-3 pb-[calc(12px+env(safe-area-inset-bottom))] shadow-2xl md:w-[420px] md:max-w-full md:rounded-2xl md:pb-3 ${msgs.length
        ? "md:absolute md:inset-x-auto md:bottom-full md:left-0 md:mb-2"
        : "md:mx-auto md:bottom-auto md:top-1/2 md:-translate-y-1/2"}`}>
        {modelPanel}</div>}
      {original && (!busy || error === uncertain) && <p role="status" className="mb-2 text-sm text-[#83E3BF]">
        {!error && "正在自动核查原回复。"}<button type="button" className="underline" onClick={() => void runChat(original, true)}>核查原请求</button>
        {!busy && vision && original.model === modelId && pictures.length > 0 &&
          original.imageHashes?.length === pictures.length && pictures.every((p,i) => p.hash === original.imageHashes?.[i]) &&
          <button type="button" className="ml-3 min-h-11 underline" onClick={() => void runChat(original, false, pictures.map(p => p.url))}>原请求重试</button>}
      </p>}
      <div className="rounded-[24px] border border-[#2F5D4F] bg-[#173A31] p-2 shadow-lg transition focus-within:border-[#83E3BF]">
        {vision ? <>
          <input hidden type="file" ref={picker} multiple accept="image/jpeg,image/png,image/webp"
            disabled={busy || processing || !!original}
            onChange={e => { const files = Array.from(e.target.files ?? []); e.target.value = ""; void selectPictures(files); }} />
          <div className="flex min-w-0 items-center gap-2 overflow-x-auto px-1">
            <button type="button" disabled={busy || processing || !!original || pictures.length >= maxImages}
              onClick={() => userId ? picker.current?.click() : openAuth("login")} className="min-h-11 shrink-0 rounded-xl px-2 text-sm text-[#83E3BF] disabled:opacity-50">
              {processing ? "处理中…" : "+ 图片"} {pictures.length}/4
            </button>
            {pictures.map((p,i) => <button key={i} type="button" aria-label={`删除第${i+1}张图片`}
              disabled={busy || processing || !!original} onClick={() => setPictures(prev => prev.filter((_,j) => i !== j))}
              className="relative h-12 w-12 shrink-0 rounded-lg bg-cover bg-center" style={{ backgroundImage: `url("${p.url}")` }}>
              <span className="absolute right-0 top-0 rounded-full bg-black/80 px-1 text-white">×</span>
            </button>)}
            {!pictures.length && <span className="text-xs text-[#A7C4B8]">JPG / PNG / WebP · 图片按 Token 计费</span>}
          </div>
        </> : <p className="px-3 text-xs text-[#A7C4B8]">如需上传图片，请切换到标有「可传图」的模型</p>}
        <textarea disabled={busy && pictures.length > 0} ref={inputRef} value={input} maxLength={4000} rows={1}
          onChange={(e) => setInput(e.target.value)}
          placeholder="输入问题，或描述你想要的画面…"
          aria-label="输入问题"
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && !isMobile) {
              e.preventDefault(); void send();
            }
          }}
          className="max-h-[min(216px,25dvh)] w-full resize-none overflow-y-auto bg-transparent px-3 py-2 text-base leading-[1.7] text-[#E6F4EE] outline-none placeholder:text-[#A7C4B8]" />
        <div className="flex items-center gap-2 px-1 pb-1">
          <button type="button" disabled={busy || processing} onClick={() => modelMenu ? closeModelMenu() : setModelMenu(true)} aria-label="切换模型" aria-expanded={modelMenu}
            className="flex min-h-11 min-w-0 max-w-[55%] shrink items-center gap-1 rounded-full border border-[#2F5D4F] bg-[#0F2D26] px-3 text-sm font-medium text-[#E6F4EE] transition hover:border-[#83E3BF] active:scale-[0.98]">
            <span className="truncate">{model?.name ?? "选择模型"}</span>
            <span className="shrink-0 text-xs text-[#A7C4B8]">▾</span></button>
          <span className="min-w-0 flex-1 truncate text-xs text-[#A7C4B8]">
            {model ? saleText(model) : ""}{user ? ` · 余额 ${user.credits} ⚡` : ""}
            {salesOpen === false && <span className="block">{CLOSED_NOTICE}</span>}
            {input.length > 3500 ? ` · ${input.length}/4000` : ""}
          </span>
          <a href={CREDIT_SHOP_URL} className="inline-flex min-h-11 min-w-11 shrink-0 items-center text-xs text-[#83E3BF] hover:underline">{salesOpen ? "购买积分" : "积分与兑换"}</a>
          {busy
            ? <button type="button" onClick={() => abortRef.current?.abort()} aria-label="停止接收"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-red-400/90 text-sm font-bold text-white transition active:scale-95">■</button>
            : <button type="button" onClick={() => void send()} disabled={!input.trim() || processing || !!original?.imageHashes} aria-label="发送"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#83E3BF] text-lg font-bold text-[#0A211C] transition hover:brightness-110 active:scale-95 disabled:opacity-30">↑</button>}
        </div>
      </div>
      {model?.limit && <p className="mt-1 px-2 text-xs text-[#A7C4B8]/80">模型限制：{model.limit}</p>}
    </div>
  );

  return <main className="language-page flex h-[100dvh] bg-[#F3F9F6] text-[#132F2B] md:pl-16">
    <style>{`@keyframes lang-fade{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
      @keyframes lang-breathe{0%,100%{opacity:.35}50%{opacity:1}}
      .lang-msg{animation:lang-fade .2s ease both}.lang-breathe{animation:lang-breathe 1.2s ease-in-out infinite}
      .lang-menu{animation:lang-fade .18s ease both}`}</style>
    {/* Desktop sidebar */}
    {!sidebarCollapsed && <aside className="hidden w-64 shrink-0 border-r border-[#2F5D4F]/60 transition-all duration-200 md:block">{sidebar}</aside>}
    {/* Mobile drawer */}
    {sidebarOpen && <div className="fixed inset-0 z-40 md:hidden">
      <button type="button" aria-label="关闭历史" className="absolute inset-0 bg-black/60" onClick={() => setSidebarOpen(false)} />
      <aside className="lang-menu absolute inset-y-0 left-0 w-72 max-w-[85vw] border-r border-[#2F5D4F]">{sidebar}</aside>
    </div>}
    <section className="language-content relative flex min-w-0 flex-1 flex-col pb-[calc(60px+env(safe-area-inset-bottom))] md:pb-0">
      <header className="relative z-20 flex flex-wrap items-center gap-2 border-b border-[#2F5D4F]/60 px-3 py-2">
        <button type="button" aria-label="历史对话" onClick={() => { if (window.innerWidth < 768) setSidebarOpen(true); else setSidebarCollapsed((v) => !v); }}
          className="flex min-h-11 min-w-11 items-center justify-center rounded-xl text-lg text-[#A7C4B8] transition hover:bg-white/5 active:scale-95">☰</button>
        <span className="text-sm font-semibold">语言创作</span>
        <div className="ml-auto"><AuthBar compact onSalesChange={setSalesOpen} user={user} onAuthChange={setUser} /></div>
      </header>
      {modelMenu && <button type="button" aria-label="关闭模型菜单" className="fixed inset-0 z-10 cursor-default" onClick={closeModelMenu} />}

      {msgs.length === 0 ? (
        <div className="language-empty flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-4 py-4">
          <div className="my-auto flex w-full flex-col items-center">
          <h1 className="lang-msg mb-6 text-center text-3xl font-bold">今天想创作什么？</h1>
          <div className="w-full max-w-[800px]">{composer}</div>
          <div className="mt-4 flex flex-wrap justify-center gap-2">{PRESETS.map((p) => (
            <button key={p.label} type="button" onClick={() => inputRef.current?.focus()}
              className="min-h-11 rounded-full border border-[#2F5D4F] bg-[#173A31] px-4 text-sm transition hover:border-[#83E3BF] active:scale-95">{p.label}</button>))}</div>
          {error && <p className="mt-4 max-w-[800px] rounded-xl bg-red-400/10 px-4 py-2 text-sm text-red-200">{error}</p>}
          {notice && <p className="mt-4 max-w-[800px] rounded-xl bg-[#83E3BF]/10 px-4 py-2 text-sm">{notice}</p>}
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
                      className="w-full rounded-2xl border border-[#2F5D4F] bg-[#173A31] p-3 text-base outline-none focus:border-[#83E3BF]" />
                    <div className="mt-2 flex justify-end gap-2">
                      <button type="button" onClick={() => setEditingMsg(null)} className="min-h-11 rounded-full bg-white/5 px-4 text-sm">取消</button>
                      <button type="button" onClick={resendEdited} disabled={!editText.trim() || busy}
                        className="min-h-11 rounded-full bg-[#83E3BF] px-4 text-sm font-semibold text-[#0A211C] disabled:opacity-30">重新发送</button>
                    </div>
                  </div>
                ) : (<>
                  <div className="max-w-[85%] whitespace-pre-wrap break-words rounded-3xl bg-[#1E4439] px-4 py-3 text-base leading-[1.7]">{m.imageCount ? `[图片 × ${m.imageCount} · 未保存原图]\n` : ""}{m.content}</div>
                  <div className="mt-1 flex gap-1">
                    <button type="button" onClick={() => void copyMessage(m.content, `u${i}`)}
                      className="min-h-11 rounded-full px-3 text-xs text-[#A7C4B8] hover:bg-white/5">{copiedAt === `u${i}` ? "已复制" : "复制"}</button>
                    <button type="button" onClick={() => { setEditingMsg(i); setEditText(m.content); }}
                      className="min-h-11 rounded-full px-3 text-xs text-[#A7C4B8] hover:bg-white/5">编辑</button>
                  </div></>)}
              </div>
            ) : (
              <div key={i} className="lang-msg mb-6">
                <p className="mb-1 text-xs text-[#A7C4B8]">{m.model ?? "助手"}</p>
                <Markdown text={m.content} />
                <div className="mt-2 flex flex-wrap gap-1">
                  <button type="button" onClick={() => void copyMessage(m.content, `a${i}`)}
                    className="min-h-11 rounded-full px-3 text-xs text-[#A7C4B8] hover:bg-white/5">{copiedAt === `a${i}` ? "已复制" : "复制回复"}</button>
                  <button type="button" onClick={regenerate} disabled={busy}
                    className="min-h-11 rounded-full px-3 text-xs text-[#A7C4B8] hover:bg-white/5 disabled:opacity-40">重新生成</button>
                  <a href={`/image?prompt=${encodeURIComponent(m.content.slice(0, 5000))}`}
                    className="flex min-h-11 items-center rounded-full px-3 text-xs text-[#A7C4B8] hover:bg-white/5">发送到图片页</a>
                  <a href={`/?prompt=${encodeURIComponent(m.content.slice(0, 5000))}`}
                    className="flex min-h-11 items-center rounded-full px-3 text-xs text-[#A7C4B8] hover:bg-white/5">发送到视频页</a>
                </div>
              </div>
            ))}
            {busy && <p className="lang-breathe mb-4 text-sm text-[#A7C4B8]">正在生成…（停止接收后服务端可能仍计费）</p>}
            {error && <p className="mb-4 rounded-xl bg-red-400/10 px-4 py-2 text-sm text-red-200">{error}</p>}
            {notice && <p className="mb-4 rounded-xl bg-[#83E3BF]/10 px-4 py-2 text-sm">{notice}</p>}
          </div>
        </div>
        {showBottom && <button type="button" aria-label="回到底部"
          onClick={() => { stickBottom.current = true; const el = scrollRef.current; if (el) el.scrollTop = el.scrollHeight; setShowBottom(false); }}
          className="lang-menu absolute top-16 left-1/2 z-10 flex h-11 w-11 -translate-x-1/2 items-center justify-center rounded-full border border-[#2F5D4F] bg-[#173A31] shadow-lg transition active:scale-95">↓</button>}
        <div className="px-4 pb-3 pt-1"><div className="mx-auto w-full max-w-[800px]">{composer}</div></div>
      </>)}
    </section>
  </main>;
}

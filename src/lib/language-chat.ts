// Language page V2 session model: pure helpers (unit-testable), local
// storage only. Legacy language-chat-v1 data is migrated read-only: the
// original key is never overwritten or deleted, so a failed migration
// cannot lose history.
export interface ChatMsg { role: "user" | "assistant"; content: string; imageCount?: number; model?: string; ts?: number }
export interface ChatSession {
  id: string; title: string; createdAt: number; updatedAt: number;
  pinned: boolean; msgs: ChatMsg[];
}
export const SESSIONS_KEY = "language-sessions-v2";
export const PREFS_KEY = "language-prefs-v2";
export const LEGACY_KEY = "language-chat-v1";

export function titleFromText(text: string): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > 24 ? t.slice(0, 24) + "…" : t || "新对话";
}
export function newSession(now = Date.now()): ChatSession {
  return { id: `s-${now}-${Math.random().toString(36).slice(2, 8)}`, title: "新对话", createdAt: now, updatedAt: now, pinned: false, msgs: [] };
}
function validMsg(m: unknown): m is ChatMsg {
  const x = m as ChatMsg;
  return !!x && (x.role === "user" || x.role === "assistant") && typeof x.content === "string";
}
export function parseSessions(raw: string | null): ChatSession[] | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw);
    if (!Array.isArray(p)) return null;
    return p.filter((s) => s && typeof s.id === "string" && Array.isArray(s.msgs)).map((s) => ({
      id: s.id, title: typeof s.title === "string" ? s.title : "新对话",
      createdAt: Number(s.createdAt) || 0, updatedAt: Number(s.updatedAt) || 0,
      pinned: !!s.pinned, msgs: s.msgs.filter(validMsg).slice(-100),
    }));
  } catch { return null; }
}
export function migrateLegacy(raw: string | null, now = Date.now()): ChatSession[] {
  if (!raw) return [];
  try {
    const p = JSON.parse(raw);
    if (!Array.isArray(p)) return [];
    const msgs = p.filter(validMsg);
    if (!msgs.length) return [];
    const first = msgs.find((m) => m.role === "user");
    return [{ id: `legacy-${now}`, title: titleFromText(first?.content ?? "历史对话"), createdAt: now, updatedAt: now, pinned: false, msgs: msgs.slice(-100) }];
  } catch { return []; }
}
export type SessionGroup = "置顶" | "今天" | "昨天" | "最近7天" | "更早";
export function groupSessions(sessions: ChatSession[], now = Date.now()): { group: SessionGroup; items: ChatSession[] }[] {
  const day = 86400000;
  const startToday = new Date(now); startToday.setHours(0, 0, 0, 0);
  const t0 = startToday.getTime();
  const buckets: Record<SessionGroup, ChatSession[]> = { "置顶": [], "今天": [], "昨天": [], "最近7天": [], "更早": [] };
  for (const s of [...sessions].sort((a, b) => b.updatedAt - a.updatedAt)) {
    if (s.pinned) buckets["置顶"].push(s);
    else if (s.updatedAt >= t0) buckets["今天"].push(s);
    else if (s.updatedAt >= t0 - day) buckets["昨天"].push(s);
    else if (s.updatedAt >= t0 - 7 * day) buckets["最近7天"].push(s);
    else buckets["更早"].push(s);
  }
  return (Object.keys(buckets) as SessionGroup[]).filter((g) => buckets[g].length).map((g) => ({ group: g, items: buckets[g] }));
}
export interface LangPrefs { activeId?: string; modelId?: string; favorites: string[]; recent: string[] }
export function parsePrefs(raw: string | null): LangPrefs {
  try {
    const p = JSON.parse(raw ?? "{}");
    return {
      ...(typeof p.activeId === "string" ? { activeId: p.activeId } : {}),
      modelId: typeof p.modelId === "string" ? p.modelId : undefined,
      favorites: Array.isArray(p.favorites) ? p.favorites.filter((x: unknown) => typeof x === "string") : [],
      recent: Array.isArray(p.recent) ? p.recent.filter((x: unknown) => typeof x === "string").slice(0, 8) : [],
    };
  } catch { return { favorites: [], recent: [] }; }
}
export function touchRecent(recent: string[], id: string): string[] {
  return [id, ...recent.filter((x) => x !== id)].slice(0, 8);
}

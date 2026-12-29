export type SaveResult = "persistent" | "memory" | "failed";

// A null overlay masks a deleted value until removal can be persisted.
const overlay = new Map<string, string | null>();
const unreadable = new Set<string>();
const failed = new Set<string>();
const subscribers = new Set<() => void>();

export function subscribeStorage(listener: () => void) {
  subscribers.add(listener);
  return () => { subscribers.delete(listener); };
}

export function storageWarning() {
  if (failed.size) return "保存失败，请复制或导出后再离开。";
  if (overlay.size) return "部分更改仅保存在内存中，刷新后可能丢失或恢复旧数据。";
  if (unreadable.size) return "本机存储不可读，编辑可能无法持久保存。";
  return "";
}

function notifyStorage() {
  // Writes can occur inside React state updaters.
  if (subscribers.size) void Promise.resolve().then(() => subscribers.forEach(fn => fn()));
}

function getItem(key: string): string | null {
  if (overlay.has(key)) return overlay.get(key) ?? null;
  if (typeof window === "undefined") return null;
  try {
    const value = window.localStorage.getItem(key);
    if (unreadable.delete(key)) notifyStorage();
    return value;
  } catch {
    unreadable.add(key);
    notifyStorage();
    return null;
  }
}

function save(key: string, value: string | null): SaveResult {
  try {
    // Never overwrite an unreadable snapshot with an empty initial render.
    if (!unreadable.has(key) && typeof window !== "undefined") {
      const storage = window.localStorage;
      if (value === null) storage.removeItem(key);
      else storage.setItem(key, value);
      overlay.delete(key);
      failed.delete(key);
      return "persistent";
    }
  } catch { /* quota or blocked storage */ }
  finally { notifyStorage(); }
  try {
    overlay.set(key, value);
    failed.delete(key);
    return "memory";
  } catch {
    failed.add(key);
    return "failed";
  }
}

export const safeStorage = {
  inMemory: (key: string) => overlay.has(key),
  get: getItem, getItem,
  set: (key: string, value: string) => save(key, value) === "persistent",
  setItem: (key: string, value: string) => save(key, value),
  remove: (key: string) => save(key, null),
  removeItem: (key: string) => save(key, null),
};

export type InAppBrowser = "wechat" | "qq" | "douyin" | null;

export function detectInAppBrowser(ua: string): InAppBrowser {
  const s = ua.toLowerCase();
  if (s.includes("micromessenger")) return "wechat";
  if (/\b(?:qq|qqi|qqintl)\/|qzone|qqwebview/.test(s)) return "qq";
  if (s.includes("aweme") || s.includes("bytedance") || s.includes("douyin")) return "douyin";
  return null;
}

/** True when fetch streaming (ReadableStream reader) is usable. */
export function supportsStreamBody(body: unknown): boolean {
  return !!body && typeof (body as { getReader?: unknown }).getReader === "function";
}

/** Split an SSE buffer into complete events; returns [events, remainder]. */
export function splitSseBuffer(buffer: string): [string[], string] {
  const normalized = buffer.replace(/\r\n/g, "\n");
  const parts = normalized.split("\n\n");
  const rest = parts.pop() ?? "";
  return [parts.filter((p) => p.trim().length > 0), rest];
}

export const IMAGE_ACCEPT = "image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif,image/heic,image/heif,.heic,.heif";
export const AUDIO_ACCEPT = "audio/mpeg,audio/wav,audio/x-wav,audio/mp4,audio/aac,audio/ogg,audio/webm,.mp3,.wav,.m4a,.aac,.ogg";

export function supportsFetchStream(): boolean {
  try {
    if (typeof fetch !== "function" || typeof ReadableStream !== "function"
      || typeof ReadableStream.prototype.getReader !== "function" || typeof TextDecoder !== "function"
      || typeof Response !== "function") return false;
    const decoder = new TextDecoder("utf-8", { fatal: true });
    if (decoder.decode(new Uint8Array([0xe4]), { stream: true }) !== ""
      || decoder.decode(new Uint8Array([0xb8, 0xad])) !== "中") return false;
    const reader = new Response("probe").body?.getReader();
    if (!reader || typeof reader.read !== "function") return false;
    reader.releaseLock();
    return true;
  } catch { return false; }
}

// SQLite timestamps are UTC. Normalize the space separator before parsing in WebKit.
export function formatLocalTime(value: string | number): string {
  const normalized = typeof value === "string"
    ? value.trim().replace(/^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d(?:\.\d+)?)$/, "$1T$2Z")
    : value;
  const date = new Date(normalized);
  if (!Number.isFinite(date.getTime())) return "时间未知";
  try {
    return new Intl.DateTimeFormat("zh-CN", {
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
    }).format(date);
  } catch {
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  }
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    window.dispatchEvent(new CustomEvent("keylife:manual-copy", { detail: text }));
    return false;
  }
}

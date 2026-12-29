// Preliminary cross-browser compatibility helpers (2026-12-29).
// Covers Safari / Firefox / Edge / Chrome, Android & iPhone browsers and
// WeChat / Douyin in-app webviews. Everything degrades gracefully:
// storage failures fall back to memory, streaming falls back to a plain
// JSON response, and in-app browsers only get a hint banner.

const memoryStore = new Map<string, string>();

function backing(): Storage | null {
  try {
    if (typeof window === "undefined") return null;
    const probe = "__kl_probe__";
    window.localStorage.setItem(probe, "1");
    window.localStorage.removeItem(probe);
    return window.localStorage;
  } catch {
    return null; // private mode / disabled storage / quota
  }
}

export const safeStorage = {
  get(key: string): string | null {
    try {
      return backing()?.getItem(key) ?? memoryStore.get(key) ?? null;
    } catch {
      return memoryStore.get(key) ?? null;
    }
  },
  set(key: string, value: string): boolean {
    memoryStore.set(key, value);
    try {
      backing()?.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  },
  remove(key: string): void {
    memoryStore.delete(key);
    try {
      backing()?.removeItem(key);
    } catch {
      /* ignore */
    }
  },
};

export type InAppBrowser = "wechat" | "douyin" | null;

export function detectInAppBrowser(ua: string): InAppBrowser {
  const s = ua.toLowerCase();
  if (s.includes("micromessenger")) return "wechat";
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

export const IMAGE_ACCEPT = "image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif,.heic,.heif";
export const AUDIO_ACCEPT = "audio/mpeg,audio/wav,audio/x-wav,audio/mp4,audio/aac,audio/ogg,audio/webm,.mp3,.wav,.m4a,.aac,.ogg";

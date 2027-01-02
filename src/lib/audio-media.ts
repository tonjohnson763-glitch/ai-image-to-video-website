export interface Track { url: string; title?: string; clipId?: string }
export interface AudioDelivery {
  tracks: Track[];
  transcript?: string;
  durationSec?: number;
  tokens?: number;
  assetId?: string;
}
export function httpsAudio(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 8192) return;
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && !url.username && !url.password) return url.href;
  } catch { /* ignore invalid media */ }
}
export function mediaId(value: unknown): string | undefined {
  if (typeof value === "string" && /^[a-zA-Z0-9_-]{1,150}$/.test(value)) return value;
}

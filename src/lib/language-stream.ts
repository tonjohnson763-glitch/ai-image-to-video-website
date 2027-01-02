import { splitSseBuffer, supportsStreamBody } from "./browser-compat.ts";

export type ChatResult = { text?: string; error?: string; code?: string; credits?: number; delivery?: string; finishReason?: string; settlement?: string; balanceRefresh?: boolean; delivered?: boolean };

export async function readChat(response: Response, display: (text: string) => void, signal?: AbortSignal): Promise<ChatResult> {
  if (!response.headers.get("content-type")?.includes("text/event-stream")) {
    const result = await response.json();
    if (typeof result?.error === "string" && result.error) {
      if (typeof result.text === "string" && result.text.trim()) display(result.text);
      return result;
    }
    if (!response.ok || typeof result?.text !== "string" || !result.text.trim()) throw Error("invalid_result");
    display(result.text);
    return result;
  }
  if (!response.ok || !supportsStreamBody(response.body)) throw Error("unreadable_stream");
  const reader = response.body!.getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal?.addEventListener("abort", cancel, { once: true });
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let buffer = "", text = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) throw Error("stream_interrupted");
      const [events, rest] = splitSseBuffer(buffer + decoder.decode(value, { stream: true }));
      buffer = rest;
      for (const event of events) {
        const data = event.split("\n").filter(line => line.startsWith("data:"))
          .map(line => line.slice(5)).join("\n").trim();
        if (!data) continue;
        const item = JSON.parse(data);
        if (typeof item.error === "string" && item.error) return { ...item, text: typeof item.text === "string" && item.text ? item.text : text };
        if (typeof item.delta === "string" && item.delta) display(text += item.delta);
        if (item.done === true && text.trim()) return { text, credits: item.credits, delivery: item.delivery, finishReason: item.finishReason, settlement: item.settlement, balanceRefresh: item.balanceRefresh };
      }
    }
  } finally {
    signal?.removeEventListener("abort", cancel);
    cancel();
    reader.releaseLock();
  }
}

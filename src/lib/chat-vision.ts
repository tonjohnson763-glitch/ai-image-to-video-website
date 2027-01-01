import { sniffFrame } from "./frame.ts";
import { imageHash, maxBytes, maxEdge, maxImages, supportsImages } from "./language-images.ts";
import { publicModelId } from "./public-model.ts";

type TextMessage = { role: string; content: string };
export type ChatMessage = TextMessage | { role: string; content: (
  { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }
)[] };

export async function validateImages(model: string, raw: unknown, lookup: boolean) {
  if (raw === undefined) return { urls: [], hashes: [] };
  if (!supportsImages(publicModelId(model)) || !Array.isArray(raw) || !raw.length || raw.length > maxImages)
    throw Error("images");
  const hashes: string[] = [], urls: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") throw Error("image");
    if (lookup) {
      if (!/^[a-f0-9]{64}$/.test(item)) throw Error("hash");
      hashes.push(item);
      continue;
    }
    const header = /^data:(image\/(?:jpeg|png|webp));base64,/.exec(item);
    if (!header || item.length > header[0].length + 4 * Math.ceil(maxBytes / 3)) throw Error("url");
    const encoded = item.slice(header[0].length);
    const bytes = Buffer.from(encoded, "base64");
    if (bytes.length > maxBytes || bytes.toString("base64") !== encoded ||
        sniffFrame(bytes, (w,h) => w > 0 && h > 0 && Math.max(w,h) <= maxEdge) !== header[1])
      throw Error("image");
    urls.push(item);
    hashes.push(await imageHash(item));
  }
  return { urls, hashes };
}

export function withImages(messages: TextMessage[], urls: string[]): ChatMessage[] {
  if (!urls.length) return messages;
  const last = messages[messages.length - 1];
  return [...messages.slice(0,-1), { role: "user", content: [
    { type: "text", text: last.content },
    ...urls.map(url => ({ type: "image_url" as const, image_url: { url } })),
  ] }];
}

import type { ObjectStore } from "./storage";

// B2 forwards Range to object storage. Native R2 uses offset + length instead.
export async function videoRange(store: ObjectStore, key: string, range: string) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(range.trim());
  // Unsupported units, malformed or multipart requests fall back to a full GET.
  if (!match || (!match[1] && !match[2])) return undefined;
  if (store.getRange) return store.getRange(key, `bytes=${match[1]}-${match[2]}`);
  if (!store.head) return undefined;
  const meta = await store.head(key);
  if (!meta) return null;
  const size = meta.size;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (start > end || start >= size) {
    return { status: 416, contentRange: `bytes */${size}`, contentLength: "0", body: null };
  }
  const length = end - start + 1;
  const file = await store.get(key, { range: { offset: start, length } });
  if (!file) return null;
  return {
    status: 206, contentRange: `bytes ${start}-${end}/${size}`,
    contentLength: String(length), body: file.body,
  };
}

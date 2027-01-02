import { secureUUID } from "./generation-client";
import { maxImages, type prepareImage } from "./language-images";

type Photos = Awaited<ReturnType<typeof prepareImage>>[];
type Draft = { photos: Photos; expires: number };
// Only a tab-scoped pointer survives navigation. Up to four 5 MiB processed
// JPEGs won't fit in Web Storage. Never include them in chat history or intents.
const memory = new Map<string, Draft>();
const ttl = 24 * 60 * 60 * 1000;

async function access(id: string, change?: Draft | null): Promise<Photos> {
  return new Promise((resolve, reject) => {
    let expired = false;
    const timeout = setTimeout(() => { expired = true; reject(Error("draft timeout")); }, 8000);
    const open = indexedDB.open("language-photo-drafts", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("photos").createIndex("expires", "expires");
    open.onerror = () => { clearTimeout(timeout); reject(open.error); };
    open.onsuccess = () => {
      const db = open.result;
      if (expired) { db.close(); return; }
      const tx = db.transaction("photos", "readwrite");
      db.close();
      const store = tx.objectStore("photos");
      const old = store.index("expires").openKeyCursor(IDBKeyRange.upperBound(Date.now()));
      old.onsuccess = () => {
        const cursor = old.result;
        if (cursor) { store.delete(cursor.primaryKey); cursor.continue(); }
      };
      const read = change === undefined ? store.get(id) : null;
      if (change === null) store.delete(id);
      else if (change) store.put(change, id);
      tx.onabort = () => { clearTimeout(timeout); reject(tx.error); };
      tx.oncomplete = () => {
        clearTimeout(timeout);
        const value = read?.result as Draft | undefined;
        const photos = value?.photos;
        if (read && (!value || value.expires <= Date.now() || !Array.isArray(photos) ||
          photos.length > maxImages || !photos.every(p => /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(p.url)
            && /^[a-f0-9]{64}$/.test(p.hash)))) reject(Error("draft unavailable"));
        else resolve(photos ?? []);
      };
    };
  });
}

export function restorePhotos(slot: string): Promise<Photos> | undefined {
  const current = memory.get(slot);
  if (current && current.expires > Date.now()) return Promise.resolve(current.photos);
  memory.delete(slot);
  try {
    const id = sessionStorage.getItem(slot);
    if (id?.startsWith(slot + ":")) return access(id);
  } catch { /* Storage disabled, keep same-document drafts in memory. */ }
}

export async function savePhotos(slot: string, photos: Photos) {
  const draft = { photos, expires: Date.now() + ttl };
  if (photos.length) memory.set(slot, draft);
  else memory.delete(slot);
  try {
    const previous = sessionStorage.getItem(slot);
    const old = previous?.startsWith(slot + ":") ? previous : null;
    if (!photos.length) {
      sessionStorage.removeItem(slot);
      if (old) await access(old, null);
    } else {
      const id = old ?? slot + ":" + secureUUID();
      sessionStorage.setItem(slot, id);
      await access(id, draft);
      if (memory.get(slot) === draft) memory.delete(slot);
    }
    return true;
  } catch { return false; }
}

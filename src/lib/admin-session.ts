import { createHmac } from "node:crypto";
import { getDb } from "@/lib/db";
const cookieName = "__Host-keylife-admin";
export const lifetime = 1800;
export const principal = "admin:console";
export function cookie(token = "") {
  return `${cookieName}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${token ? lifetime : 0}`;
}
// Separate key space from user SHA-256 digests. Rotation invalidates existing sessions.
export function digest(token: string) {
  return (
    "admin:" +
    createHmac("sha256", process.env.ADMIN_SECRET!.trim())
      .update(token)
      .digest("hex")
  );
}
export function currentKey(req: Request) {
  const token = req.headers
    .get("cookie")
    ?.split(";")
    .map((x) => x.trim())
    .find((x) => x.startsWith(cookieName + "="))
    ?.slice(cookieName.length + 1);
  return token && /^[a-f0-9]{64}$/.test(token) ? digest(token) : null;
}
export async function session(req: Request) {
  const key = currentKey(req);
  if (!key) return null;
  const db = await getDb();
  if (!db) throw Error("storage");
  return db
    .prepare(
      "SELECT expires_at FROM sessions WHERE token_hash=? AND user_id=? AND expires_at>?",
    )
    .bind(key, principal, new Date().toISOString())
    .first<{ expires_at: string }>();
}

export async function limited(req: Request, max = 16384) {
  const reader = req.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder("utf8", { fatal: true });
  let raw = "",
    size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > max) {
        await reader.cancel();
        return 413;
      }
      raw += decoder.decode(value, { stream: true });
    }
    raw += decoder.decode();
    const body = JSON.parse(raw);
    // User payloads are flat. JSON.parse otherwise silently accepts repeated keys.
    if (
      !body?.action ||
      [
        "user-enable",
        "user-disable",
        "sessions-reset",
        "credits-adjust",
      ].includes(body?.action)
    ) {
      if (
        !body ||
        typeof body !== "object" ||
        Object.values(body).some(
          (value) => value !== null && typeof value === "object",
        )
      )
        return null;
      const keys = raw.match(/"(?:[^"\\]|\\.)*"\s*:/g) ?? [];
      if (keys.length !== Object.keys(body).length) return null;
    }
    if (size > 16384 && !["hot-update", "hot-create"].includes(body?.action))
      return 413;
    return body;
  } catch {
    return null;
  }
}

// Durable, separate counters per authenticated session and operation class.
export async function userRateAllowed(req: Request, write: boolean) {
  const db = await getDb();
  if (!db) throw Error();
  const now = new Date().toISOString();
  const row =
    await db.prepare(`INSERT INTO auth_rate_limits(key,fail_count,window_start,updated_at) VALUES(?,1,?,?)
 ON CONFLICT(key) DO UPDATE SET fail_count=CASE WHEN window_start<=? THEN 1 ELSE fail_count+1 END,
 window_start=CASE WHEN window_start<=? THEN excluded.window_start ELSE window_start END,updated_at=excluded.updated_at
 WHERE fail_count<? OR window_start<=? RETURNING fail_count`);
  const cutoff = new Date(Date.now() - 60000).toISOString();
  return !!(await row
    .bind(
      "admin-users:" + digest(String(currentKey(req)) + write),
      now,
      now,
      cutoff,
      cutoff,
      write ? 10 : 60,
      cutoff,
    )
    .first());
}

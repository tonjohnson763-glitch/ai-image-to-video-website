// Shared guard for /api/admin/todos|changelog|events|notes|ops-import.
// Reuses the existing admin session cookie (same digest + sessions row
// as /api/admin); does not introduce a second credential.
import { createHmac } from "node:crypto";
import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { adminOriginAllowed } from "@/lib/admin-origin";
import { bodyTooLarge, opsMode, type OpsMode } from "@/lib/admin-ops";

const cookieName = "__Host-keylife-admin";
const principal = "admin:console";

export function json(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

export function methodNotAllowed() {
  // History is permanent: DELETE is always 405 on ops resources.
  return json({ ok: false, error: "历史记录永久保留，不支持删除；请归档/停止/更正" }, 405);
}

function digest(token: string) {
  return (
    "admin:" +
    createHmac("sha256", process.env.ADMIN_SECRET!.trim()).update(token).digest("hex")
  );
}

async function hasSession(req: Request): Promise<boolean> {
  if (!process.env.ADMIN_SECRET?.trim()) return false;
  const token = req.headers
    .get("cookie")
    ?.split(";")
    .map((x) => x.trim())
    .find((x) => x.startsWith(cookieName + "="))
    ?.slice(cookieName.length + 1);
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return false;
  const db = await getDb();
  if (!db) return false;
  const row = await db
    .prepare("SELECT expires_at FROM sessions WHERE token_hash=? AND user_id=? AND expires_at>?")
    .bind(digest(token), principal, new Date().toISOString())
    .first<{ expires_at: string }>()
    .catch(() => null);
  return Boolean(row);
}

export type OpsGuard =
  | { ok: true; mode: OpsMode }
  | { ok: false; response: NextResponse };

/** Gate: OPS_MODE off → 404 (dark), read → GET only, write → all. */
export async function guardOps(req: Request, write: boolean): Promise<OpsGuard> {
  const mode = opsMode();
  if (mode === "off") return { ok: false, response: json({ error: "Not found" }, 404) };
  if (!(await hasSession(req)))
    return { ok: false, response: json({ configured: true, error: "请登录管理员账号" }, 401) };
  if (write) {
    if (mode !== "write")
      return { ok: false, response: json({ ok: false, error: "OPS_MODE=read，只读" }, 403) };
    const host = req.headers.get("host") ?? new URL(req.url).host;
    if (
      !adminOriginAllowed(host, req.headers.get("origin")) ||
      req.headers.get("x-keylife-admin") !== "write" ||
      !/^application\/json(?:;|$)/i.test(req.headers.get("content-type") ?? "") ||
      !["same-origin", null].includes(req.headers.get("sec-fetch-site"))
    )
      return { ok: false, response: json({ error: "来源校验失败" }, 403) };
  }
  return { ok: true, mode };
}

/** Parse a JSON body with the 16 KiB cap. Returns null on any failure. */
export async function readBody(
  req: Request,
): Promise<{ body: Record<string, unknown> } | { response: NextResponse }> {
  const text = await req.text().catch(() => "");
  if (bodyTooLarge(new TextEncoder().encode(text).length))
    return { response: json({ ok: false, error: "请求正文超过 16KiB" }, 413) };
  try {
    const body = JSON.parse(text) as unknown;
    if (!body || typeof body !== "object" || Array.isArray(body))
      return { response: json({ ok: false, error: "请求格式错误" }, 400) };
    return { body: body as Record<string, unknown> };
  } catch {
    return { response: json({ ok: false, error: "请求格式错误" }, 400) };
  }
}

export function idempotencyKey(req: Request, body: Record<string, unknown>): string | null {
  const fromHeader = req.headers.get("idempotency-key")?.trim();
  const fromBody = typeof body.idempotencyKey === "string" ? body.idempotencyKey.trim() : "";
  const key = fromHeader || fromBody;
  return /^[A-Za-z0-9-]{8,128}$/.test(key) ? key : null;
}

export function expectedVersion(body: Record<string, unknown>): number | null {
  const v = body.expectedVersion;
  return typeof v === "number" && Number.isSafeInteger(v) && v >= 1 ? v : null;
}

export function newId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

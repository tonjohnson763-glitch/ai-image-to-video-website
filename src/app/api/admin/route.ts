import { createHmac, randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import {
  adminAction,
  adminConfigured,
  adminLists,
  adminOverview,
  checkAdmin,
} from "@/lib/admin";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";
const cookieName = "__Host-keylife-admin";
const lifetime = 1800;
const principal = "admin:console";
function cookie(token = "") {
  return `${cookieName}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${token ? lifetime : 0}`;
}
// Separate key space from user SHA-256 digests. Rotation invalidates existing sessions.
function digest(token: string) {
  return (
    "admin:" +
    createHmac("sha256", process.env.ADMIN_SECRET!.trim())
      .update(token)
      .digest("hex")
  );
}
function currentKey(req: Request) {
  const token = req.headers
    .get("cookie")
    ?.split(";")
    .map((x) => x.trim())
    .find((x) => x.startsWith(cookieName + "="))
    ?.slice(cookieName.length + 1);
  return token && /^[a-f0-9]{64}$/.test(token) ? digest(token) : null;
}
function unavailable() {
  return NextResponse.json({ error: "后台服务暂不可用" }, { status: 503 });
}
function unconfigured() {
  return NextResponse.json(
    { configured: false, error: "后台未配置" },
    { status: 503 },
  );
}
function loginRequired() {
  return NextResponse.json(
    { configured: true, error: "请登录管理员账号" },
    { status: 401 },
  );
}
async function session(req: Request) {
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
export async function GET(req: Request) {
  if (!adminConfigured()) return unconfigured();
  try {
    const active = await session(req);
    if (!active) return loginRequired();
    return NextResponse.json(
      {
        configured: true,
        expiresAt: Date.parse(active.expires_at),
        overview: await adminOverview(),
        ...(await adminLists()),
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch {
    return unavailable();
  }
}
export async function POST(req: Request) {
  if (!adminConfigured()) return unconfigured();
  const origin = req.headers.get("origin");
  // OpenNext may normalize the internal scheme. Match the original Host and
  // permit plain HTTP only for loopback development.
  const host = req.headers.get("host") ?? new URL(req.url).host;
  const expected = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)
    ? "http://" + host
    : "https://" + host;
  if (
    !origin ||
    origin !== expected ||
    req.headers.get("x-keylife-admin") !== "write" ||
    !/^application\/json(?:;|$)/i.test(req.headers.get("content-type") ?? "") ||
    !["same-origin", null].includes(req.headers.get("sec-fetch-site"))
  )
    return NextResponse.json({ error: "来源校验失败" }, { status: 403 });

  const body = await req.json().catch(() => null);
  if (!body || typeof body.action !== "string")
    return NextResponse.json({ error: "请求格式错误" }, { status: 400 });
  try {
    if (body.action === "login" || body.action === "logout") {
      const login = body.action === "login";
      if (login && checkAdmin(req) !== true) return loginRequired();
      const db = await getDb();
      if (!db) return unavailable();
      const key = currentKey(req);
      if (key)
        await db
          .prepare("DELETE FROM sessions WHERE token_hash=? AND user_id=?")
          .bind(key, principal)
          .run();
      const token = login ? randomBytes(32).toString("hex") : "";
      if (login) {
        const now = Date.now();
        await db
          .prepare("DELETE FROM sessions WHERE user_id=? AND expires_at<=?")
          .bind(principal, new Date(now).toISOString())
          .run();
        await db
          .prepare(
            "INSERT INTO sessions(token_hash,user_id,expires_at,created_at) VALUES(?,?,?,?)",
          )
          .bind(
            digest(token),
            principal,
            new Date(now + lifetime * 1000).toISOString(),
            new Date(now).toISOString(),
          )
          .run();
      }
      return NextResponse.json(
        { ok: true },
        {
          headers: {
            "Set-Cookie": cookie(token),
            "Cache-Control": "private, no-store",
          },
        },
      );
    }
    if (!(await session(req))) return loginRequired();
    const result = await adminAction(body);
    return NextResponse.json(result, { status: result.ok ? 200 : 400 });
  } catch {
    return unavailable();
  }
}

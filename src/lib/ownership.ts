import type { NextRequest } from "next/server";
import { digest } from "./paid";
import { resources } from "./paid-env";

// Anonymous demos use an opaque browser session. Only its hash is persisted.
export async function demoIdentity(req: NextRequest, user: { id: string } | null) {
  if (user) return { id: user.id, cookie: null };
  const raw = req.cookies?.get("keylife-demo")?.value;
  const token = raw && /^[a-f0-9-]{36}$/.test(raw) ? raw : crypto.randomUUID();
  return {
    id: "guest:" + (await digest(token)),
    cookie: `keylife-demo=${token}; HttpOnly; SameSite=Lax; Max-Age=86400; Path=/api/${req.nextUrl?.protocol === "https:" ? "; Secure" : ""}`,
  };
}
export async function owns(
  req: NextRequest,
  user: { id: string } | null,
  task: { mode: string; userId?: string | null },
) {
  if (!task.userId) return false;
  if (user) return task.userId === user.id;
  const token = req.cookies?.get("keylife-demo")?.value;
  return task.mode === "mock" && !!token && task.userId === "guest:" + (await digest(token));
}
export async function disabled(user: { id: string } | null) {
  const db = resources().DB;
  if (!user || !db) return false;
  // Pre-0009 databases have no disabled field. Never select credentials here.
  const column = await db
    .prepare("SELECT name FROM pragma_table_info('users') WHERE name='disabled'")
    .bind()
    .first();
  return (
    !!column &&
    !!(await db.prepare("SELECT id FROM users WHERE id=? AND disabled=1").bind(user.id).first())
  );
}

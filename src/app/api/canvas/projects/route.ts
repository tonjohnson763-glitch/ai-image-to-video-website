import {touchActivity} from "@/lib/activity";
import { privateApi } from "@/lib/private-api";
import { resources } from "@/lib/paid-env";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { CANVAS_SYNC_ID_RE, validateCanvasSyncBody } from "@/lib/canvas-sync";

// /api/canvas/projects：画布云端同步。登录鉴权、仅本人数据。
// GET ?id= 单项目（含 data）；无 id 返回列表（不含 data）。
// PUT {id,name,state,baseVersion}：乐观并发，版本不符 409 带云端版本，
// 绝不静默覆盖。DELETE ?id= 幂等删除本人项目。
export const dynamic = "force-dynamic";

interface Row { id: string; name: string; data: string; version: number; updated_at: number }

async function handleGET(req: NextRequest) {
  const user = await getCurrentUser(req).catch(() => null);
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  // Older clients omit this header. The authenticated owner remains authoritative.
  const expected = req.headers.get("X-Canvas-Owner");
  if (expected !== null && expected !== user.id)
    return NextResponse.json({ error: "登录账号已变化" }, { status: 412 });
  const db = resources()?.DB;
  if (!db) return NextResponse.json({ error: "云同步暂不可用" }, { status: 503 });
  const id = req.nextUrl.searchParams.get("id")?.trim();
  if (id) {
    if (!CANVAS_SYNC_ID_RE.test(id)) return NextResponse.json({ error: "项目 id 不正确" }, { status: 400 });
    const row = await db
      .prepare("SELECT id,name,data,version,updated_at FROM canvas_projects WHERE user_id=? AND id=?")
      .bind(user.id, id)
      .first<Row>();
    if (!row) return NextResponse.json({ project: null });
    return NextResponse.json({
      project: { id: row.id, name: row.name, version: row.version, updatedAt: row.updated_at, state: JSON.parse(row.data) },
    });
  }
  const rows = (
    await db
      .prepare("SELECT id,name,version,updated_at FROM canvas_projects WHERE user_id=? ORDER BY updated_at DESC LIMIT 50")
      .bind(user.id)
      .all<Omit<Row, "data">>()
  ).results;
  return NextResponse.json({
    projects: rows.map((r) => ({ id: r.id, name: r.name, version: r.version, updatedAt: r.updated_at })),
  });
}

async function handlePUT(req: NextRequest) {
  const user = await getCurrentUser(req).catch(() => null);
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  // Older clients omit this header. The authenticated owner remains authoritative.
  const expected = req.headers.get("X-Canvas-Owner");
  if (expected !== null && expected !== user.id)
    return NextResponse.json({ error: "登录账号已变化" }, { status: 412 });
  const db = resources()?.DB;
  if (!db) return NextResponse.json({ error: "云同步暂不可用" }, { status: 503 });
  const body = await req.json().catch(() => null);
  const v = validateCanvasSyncBody(body);
  if (!v.ok) return NextResponse.json({ error: v.error }, { status: v.status });
  const { id, name, data, baseVersion } = v.payload;
  const now = Math.floor(Date.now() / 1000);
  if (baseVersion === 0) {
    const ins = await db
      .prepare(
        "INSERT INTO canvas_projects(id,user_id,name,data,version,created_at,updated_at) VALUES(?,?,?,?,1,?,?) ON CONFLICT(user_id,id) DO NOTHING",
      )
      .bind(id, user.id, name, data, now, now)
      .run() as { meta: { changes: number } };
    if (!ins.meta.changes) {
      const row = await db
        .prepare("SELECT version,updated_at FROM canvas_projects WHERE user_id=? AND id=?")
        .bind(user.id, id)
        .first<{ version: number; updated_at: number }>();
      return NextResponse.json(
        { error: "云端已有该项目，请选择保留云端或本地", conflict: true, cloudVersion: row?.version ?? null, cloudUpdatedAt: row?.updated_at ?? null },
        { status: 409 },
      );
    }
    if(body.manual===true)await touchActivity(user.id);
  return NextResponse.json({ ok: true, version: 1, updatedAt: now });
  }
  const upd = await db
    .prepare(
      "UPDATE canvas_projects SET name=?,data=?,version=version+1,updated_at=? WHERE user_id=? AND id=? AND version=?",
    )
    .bind(name, data, now, user.id, id, baseVersion)
    .run() as { meta: { changes: number } };
  if (!upd.meta.changes) {
    const row = await db
      .prepare("SELECT version,updated_at FROM canvas_projects WHERE user_id=? AND id=?")
      .bind(user.id, id)
      .first<{ version: number; updated_at: number }>();
    return NextResponse.json(
      { error: "云端版本已变化，请选择保留云端或本地", conflict: true, cloudVersion: row?.version ?? null, cloudUpdatedAt: row?.updated_at ?? null },
      { status: 409 },
    );
  }
  if(body.manual===true)await touchActivity(user.id);
  return NextResponse.json({ ok: true, version: baseVersion + 1, updatedAt: now });
}

async function handleDELETE(req: NextRequest) {
  const user = await getCurrentUser(req).catch(() => null);
  if (!user) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const db = resources()?.DB;
  if (!db) return NextResponse.json({ error: "云同步暂不可用" }, { status: 503 });
  const id = req.nextUrl.searchParams.get("id")?.trim();
  if (!id || !CANVAS_SYNC_ID_RE.test(id)) return NextResponse.json({ error: "项目 id 不正确" }, { status: 400 });
  const del = await db
    .prepare("DELETE FROM canvas_projects WHERE user_id=? AND id=?")
    .bind(user.id, id)
    .run() as { meta: { changes: number } };
  return NextResponse.json({ ok: true, deleted: Boolean(del.meta.changes) });
}

export const GET = privateApi(handleGET);
export const PUT = privateApi(handlePUT);
export const DELETE = privateApi(handleDELETE);

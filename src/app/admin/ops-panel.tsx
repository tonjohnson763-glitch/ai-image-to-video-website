"use client";
// Admin ops panel: 待办 + 更新日志 (GPT V1.0). Talks to /api/admin/todos
// etc. with the existing admin session cookie. OPS_MODE=off → API 404 →
// panel explains the switch instead of pretending data exists.
import { secureUUID } from "@/lib/generation-client";
import { useCallback, useEffect, useState } from "react";

type Row = Record<string, unknown>;
const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const STATUS_LABEL: Record<string, string> = {
  pending: "待处理", doing: "进行中", blocked: "已阻塞", testing: "待测试",
  ready: "待上线", done: "已完成", archived: "已归档", stopped: "已停止",
};
const NEXT: Record<string, string[]> = {
  pending: ["doing", "blocked", "stopped"],
  doing: ["testing", "blocked", "pending", "stopped"],
  blocked: ["doing", "pending", "stopped"],
  testing: ["ready", "doing", "blocked", "stopped"],
  ready: ["testing", "blocked", "stopped"],
  done: ["archived"],
  archived: [],
  stopped: ["pending"],
};

async function api(path: string, body?: Row, signal?: AbortSignal) {
  const res = await fetch(path, {
    cache: "no-store", signal,
    ...(body
      ? {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-keylife-admin": "write",
            "idempotency-key": secureUUID(),
          },
          body: JSON.stringify(body),
        }
      : {}),
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
}

export function OpsTodosPanel({ snapshot, refresh }: { snapshot: unknown; refresh: () => Promise<boolean> }) {
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [total, setTotal] = useState<number | null>(null);
  const [msg, setMsg] = useState("加载中…");
  const [todos, setTodos] = useState<Row[]>([]);
  const [detail, setDetail] = useState<{ todo: Row; checks: Row[]; events: Row[] } | null>(null);
  const [statusFilter, setStatusFilter] = useState("");
  const [priorityFilter, setPriorityFilter] = useState("");
  const [form, setForm] = useState({ title: "", priority: "P2", description: "" });

  const load = useCallback(async (signal: AbortSignal) => {
    setTotal(null);
    setTodos([]);
    setMsg("加载中…");
    const q = new URLSearchParams({ page: String(page) });
    if (statusFilter) q.set("status", statusFilter);
    if (priorityFilter) q.set("priority", priorityFilter);
    const { status, json } = await api(`/api/admin/todos?${q}`, undefined, signal).catch(() => ({ status: 0, json: null }));
    if (signal.aborted) return;
    if (status === 404) { setMsg("待办功能未启用（OPS_MODE 默认关，部署后由管理员开启 read/write）"); return; }
    if (!json?.ok) { setMsg(json?.error ?? "加载失败，请刷新重试"); return; }
    const last = Math.max(1, Math.ceil(json.total / json.limit));
    if (page > last) { setPage(last); return; }
    setPages(last);
    setTotal(json.total);
    setMsg(json.mode === "read" ? "只读模式（OPS_MODE=read）" : "");
    setTodos(json.todos);
  }, [page, statusFilter, priorityFilter]);

  useEffect(() => {
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- clear previous filter results while loading
    void load(controller.signal);
    return () => controller.abort();
  }, [load, snapshot]);

  const openDetail = async (id: string) => {
    const { json } = await api(`/api/admin/todos/${id}`);
    if (json?.ok) setDetail({ todo: json.todo, checks: json.checks ?? [], events: json.events ?? [] });
    else setMsg(json?.error ?? "详情加载失败");
  };

  const act = async (path: string, body: Row) => {
    const { json } = await api(path, body);
    if (!json?.ok) {
      setMsg(json?.missing?.length ? `${json.error}，缺：${json.missing.join("、")}` : json?.error ?? "操作失败");
      return false;
    }
    setMsg("操作成功");
    if (!(await refresh())) return true;
    if (detail) await openDetail(s(detail.todo.id));
    return true;
  };

  const transition = (todo: Row, to: string) => {
    const reason = to === "blocked" || to === "stopped"
      ? window.prompt(to === "blocked" ? "填写阻塞原因（必填）" : "填写停止原因（必填）") : undefined;
    if ((to === "blocked" || to === "stopped") && !reason) return;
    void act(`/api/admin/todos/${s(todo.id)}/transition`,
      { to, reason, expectedVersion: Number(todo.version) });
  };

  const complete = (todo: Row) => {
    const ev1 = window.prompt("keylife.cyou 生产验证证据");
    if (!ev1) return;
    const ev2 = window.prompt("hk.keylife.cyou 生产验证证据");
    if (!ev2) return;
    const at = window.prompt("Jordan 授权时间（ISO，如 2026-12-30T16:03:59+08:00）");
    if (!at) return;
    void act(`/api/admin/todos/${s(todo.id)}/complete`, {
      expectedVersion: Number(todo.version),
      checks: [
        { site: "keylife.cyou", evidence: ev1 },
        { site: "hk.keylife.cyou", evidence: ev2 },
      ],
      authorization: { by: "Jordan", at },
    });
  };

  const checkSites = new Set((detail?.checks ?? []).map((c) => s(c.site)));

  return (
    <div className="mt-4">
      {msg && <p className="mb-2 text-sm text-[#83E3BF]">{msg}</p>}
      <div className="flex flex-wrap gap-2 text-sm">
        <select value={statusFilter} onChange={(e) => { setPage(1); setStatusFilter(e.target.value); }}
          className="min-h-11 rounded bg-[#14332B] p-2">
          <option value="">全部状态</option>
          {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select value={priorityFilter} onChange={(e) => { setPage(1); setPriorityFilter(e.target.value); }}
          className="min-h-11 rounded bg-[#14332B] p-2">
          <option value="">全部优先级</option>
          {["P0", "P1", "P2", "P3"].map((p) => <option key={p}>{p}</option>)}
        </select>
      </div>
      <div className="mt-3 grid gap-2 rounded-xl bg-[#0E2A24] p-4 text-sm md:grid-cols-4">
        <input placeholder="新待办标题" value={form.title}
          onChange={(e) => setForm({ ...form, title: e.target.value })}
          className="min-h-11 rounded bg-[#14332B] p-2 text-base md:col-span-2" />
        <select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}
          className="min-h-11 rounded bg-[#14332B] p-2">
          {["P0", "P1", "P2", "P3"].map((p) => <option key={p}>{p}</option>)}
        </select>
        <button className="min-h-11 rounded bg-[#007F62] p-2 font-bold" onClick={async () => {
          if (await act("/api/admin/todos", form)) setForm({ title: "", priority: "P2", description: "" });
        }}>新增待办</button>
        <input placeholder="说明（可选）" value={form.description}
          onChange={(e) => setForm({ ...form, description: e.target.value })}
          className="min-h-11 rounded bg-[#14332B] p-2 text-base md:col-span-4" />
      </div>

      <div className="mt-3 grid gap-3 lg:grid-cols-[1fr_360px]">
        <div>
          {total !== null && <nav aria-label="待办分页" className="mb-3 flex items-center gap-3 text-sm">
            <button disabled={page <= 1} className="min-h-11 disabled:opacity-40" onClick={() => setPage(page - 1)}>上一页</button>
            <span>第 {page} / {pages} 页 · 共 {total} 条</span>
            <button disabled={page >= pages} className="min-h-11 disabled:opacity-40" onClick={() => setPage(page + 1)}>下一页</button>
          </nav>}
          {todos.map((t) => (
            <div key={s(t.id)} className="mb-2 rounded-xl bg-[#0E2A24] p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <b>{s(t.title)}</b>
                <span className="rounded-full bg-[#14332B] px-2 py-0.5 text-xs">{s(t.priority)}</span>
                <span className="rounded-full bg-[#14332B] px-2 py-0.5 text-xs">
                  {STATUS_LABEL[s(t.status)] ?? s(t.status)}
                </span>
                <span className="text-xs text-[#6B8F81]">{s(t.code)}</span>
              </div>
              {s(t.blocked_reason) && <p className="mt-1 text-xs text-red-300">阻塞：{s(t.blocked_reason)}</p>}
              <div className="mt-2 flex flex-wrap gap-2">
                <button className="min-h-11 rounded bg-[#1E4439] px-3 py-2"
                  onClick={() => void openDetail(s(t.id))}>详情</button>
                {(NEXT[s(t.status)] ?? []).map((to) => (
                  <button key={to} className="min-h-11 rounded bg-[#1E4439] px-3 py-2"
                    onClick={() => transition(t, to)}>→{STATUS_LABEL[to]}</button>
                ))}
                {s(t.status) === "ready" && (
                  <button className="min-h-11 rounded bg-green-700 px-3 py-2"
                    onClick={() => complete(t)}>完成（双站验证）</button>
                )}
              </div>
            </div>
          ))}
          {total === 0 && <p className="text-[#9DBFAF]">暂无待办</p>}
        </div>

        {detail && (
          <aside className="h-fit rounded-xl bg-[#0E2A24] p-4 text-sm">
            <b>{s(detail.todo.title)}</b>
            <p className="mt-1 text-xs text-[#9DBFAF]">
              {s(detail.todo.code)} · {s(detail.todo.priority)} ·
              {STATUS_LABEL[s(detail.todo.status)] ?? s(detail.todo.status)} · v{s(detail.todo.version)}
            </p>
            {s(detail.todo.description) && <p className="mt-2">{s(detail.todo.description)}</p>}
            <h3 className="mt-3 font-bold">双站验证矩阵</h3>
            {["keylife.cyou", "hk.keylife.cyou"].map((site) => (
              <p key={site} className="mt-1">
                {site}：{checkSites.has(site) ? "✅ 已验证" : "— 未验证"}
              </p>
            ))}
            <h3 className="mt-3 font-bold">事件</h3>
            {detail.events.slice(0, 10).map((e) => (
              <p key={s(e.id)} className="mt-1 text-xs text-[#9DBFAF]">
                {s(e.created_at).slice(0, 16).replace("T", " ")} {s(e.kind)} {s(e.detail)}
              </p>
            ))}
            <button className="mt-3 min-h-11 rounded bg-[#1E4439] px-3 py-2"
              onClick={() => setDetail(null)}>关闭详情</button>
          </aside>
        )}
      </div>
    </div>
  );
}

export function OpsChangelogPanel() {
  const [msg, setMsg] = useState("加载中…");
  const [entries, setEntries] = useState<Row[]>([]);
  const [form, setForm] = useState({ title: "", body: "" });

  const load = useCallback(async () => {
    const { status, json } = await api("/api/admin/changelog");
    if (status === 404) { setMsg("更新日志未启用（OPS_MODE 默认关）"); setEntries([]); return; }
    if (!json?.ok) { setMsg(json?.error ?? "加载失败"); return; }
    setMsg("");
    setEntries(json.entries ?? []);
  }, []);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- load admin ops data on mount/filter change
  useEffect(() => { void load(); }, [load]);

  return (
    <div className="mt-4">
      {msg && <p className="mb-2 text-sm text-[#83E3BF]">{msg}</p>}
      <div className="grid gap-2 rounded-xl bg-[#0E2A24] p-4 text-sm md:grid-cols-4">
        <input placeholder="日志标题" value={form.title}
          onChange={(e) => setForm({ ...form, title: e.target.value })}
          className="min-h-11 rounded bg-[#14332B] p-2 text-base md:col-span-3" />
        <button className="min-h-11 rounded bg-[#007F62] p-2 font-bold" onClick={async () => {
          const { json } = await api("/api/admin/changelog", { ...form, kind: "note" });
          if (json?.ok) { setForm({ title: "", body: "" }); await load(); }
          else setMsg(json?.error ?? "写入失败");
        }}>追加日志</button>
        <input placeholder="正文（可选）" value={form.body}
          onChange={(e) => setForm({ ...form, body: e.target.value })}
          className="min-h-11 rounded bg-[#14332B] p-2 text-base md:col-span-4" />
      </div>
      {entries.map((e) => (
        <div key={s(e.id)} className="mt-2 rounded-xl bg-[#0E2A24] p-3 text-sm">
          <div className="flex flex-wrap gap-2">
            <b>{s(e.title)}</b>
            <span className="rounded-full bg-[#14332B] px-2 py-0.5 text-xs">{s(e.kind)}</span>
            {s(e.todo_code) && <span className="text-xs text-[#6B8F81]">{s(e.todo_code)}</span>}
            <span className="text-xs text-[#6B8F81]">
              {s(e.created_at).slice(0, 16).replace("T", " ")}
            </span>
          </div>
          {s(e.body) && <p className="mt-1 text-[#C4DCD2]">{s(e.body)}</p>}
          <button className="mt-2 min-h-11 rounded bg-[#1E4439] px-3 py-2" onClick={async () => {
            const title = window.prompt("更正标题");
            if (!title) return;
            const body = window.prompt("更正正文") ?? "";
            const { json } = await api("/api/admin/changelog",
              { title, body, kind: "correction", supersedesId: s(e.id) });
            if (json?.ok) await load(); else setMsg(json?.error ?? "更正失败");
          }}>更正</button>
        </div>
      ))}
      {entries.length === 0 && !msg && <p className="mt-3 text-[#9DBFAF]">暂无更新日志</p>}
      <p className="mt-3 text-xs text-[#6B8F81]">历史永久保留：不删除，只归档/停止/更正。公开 /changelog 不开放。</p>
    </div>
  );
}

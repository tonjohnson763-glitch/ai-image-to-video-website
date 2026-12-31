"use client";
import { secureUUID, upgradeMessage } from "@/lib/generation-client";
import { failure, readAdmin, type State } from "./state";
import { OpsChangelogPanel, OpsTodosPanel } from "./ops-panel";
import { useCallback, useEffect, useRef, useState } from "react";

type Row = Record<string, unknown>;
const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));

const initialForm = { id: "", rank: "99", title: "", category: "热门", prompt: "", tag: "后台添加", modelId: "seedance-2.5", duration: "10", aspect: "9:16", enabled: true };

export default function AdminPage() {
  const [secret, setSecret] = useState("");
  const [state, setState] = useState<State>({ kind: "loading" });
  const revision = useRef(0);
  const [msg, setMsg] = useState("");
  const [tab, setTab] = useState("概览");
  const [form, setForm] = useState(initialForm);
  const [codeCredits, setCodeCredits] = useState("75");
  const [newCode, setNewCode] = useState("");
  const [isMobile, setIsMobile] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)");
    const update = () => setIsMobile(mq.matches);
    update();
    if (!mq.addEventListener) {
      mq.addListener(update);
      return () => mq.removeListener(update);
    }
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  // 手机端危险操作二次确认，防误触；完整管理建议用电脑。
  const guard = (label: string) => !(isMobile || window.matchMedia("(max-width: 767px), (pointer: coarse)").matches) || window.confirm(`手机端操作「${label}」容易误触，建议用电脑管理。确定继续吗？`);

  const transition = useCallback((next: State) => {
    if (next.kind !== "authenticated") {
      setSecret("");
      setNewCode("");
      setForm(initialForm);
      setCodeCredits("75");
      setMsg("");
      setTab("概览");
    }
    setState(next);
  }, []);

  const load = useCallback(async () => {
    const id = ++revision.current;
    const next = await readAdmin(() => fetch("/api/admin", { cache: "no-store" }));
    if (id !== revision.current) return false;
    transition(next);
    return next.kind === "authenticated";
  }, [transition]);

  useEffect(() => {
    try { sessionStorage.removeItem("admin-secret"); } catch { /* Storage may be disabled. */ }
    void load();
    const restore = (event: PageTransitionEvent) => { if (event.persisted) void load(); };
    window.addEventListener("pageshow", restore);
    return () => window.removeEventListener("pageshow", restore);
  }, [load]);

  useEffect(() => {
    if (state.kind !== "authenticated") return;
    const timer = window.setTimeout(() => {
      revision.current++;
      transition(failure(401, null));
    }, Math.max(0, state.data.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [state, transition]);

  const post = (body: Row, password?: string) => fetch("/api/admin", {
    method: "POST",
    headers: { "content-type": "application/json", "x-keylife-admin": "write",
      ...(password ? { "x-admin-secret": password } : {}) },
    body: JSON.stringify(body),
  });
  const authenticate = async (action: "login" | "logout") => {
    const id = ++revision.current;
    transition({kind:"loading"});
    try {
      const res = await post({action}, action === "login" ? secret : undefined);
      const json = await res.json().catch(() => null);
      if (id !== revision.current) return;
      if (!res.ok || json?.ok !== true) return transition(failure(res.status, json, true));
      if (action === "logout") transition(failure(401, null));
      else await load();
    } catch {
      if (id === revision.current) transition(failure(0, null));
    }
  };

  const act = async (body: Row) => {
    const reason = body.reason ?? window.prompt("填写管理员操作原因");
    if (!reason) return null;
    const id = revision.current;
    let requestId: string;
    try { requestId = secureUUID(); }
    catch { setMsg(upgradeMessage); return null; }
    try {
      const res = await post({requestId,...body,reason});
      const json = await res.json().catch(() => null);
      if (id !== revision.current) return null;
      if (
        (res.status === 400 ||
          (res.status === 503 && json?.code === "DATABASE_UPGRADE_PENDING")) &&
        typeof json?.error === "string"
      ) {
        setMsg(json.error);
        return null;
      }
      if (!res.ok || json?.ok !== true) {
        revision.current++;
        transition(failure(res.status, json));
        return null;
      }
      if (!await load()) return null;
      setMsg("操作成功");
      return json;
    } catch {
      if (id === revision.current) transition(failure(0, null));
      return null;
    }
  };

  if (state.kind === "loading") return <main className="p-6 text-[#C4DCD2]">加载中…</main>;
  if (state.kind === "error") return <main className="p-6">
    <p role="alert">{state.message}</p>
    <button className="min-h-11" onClick={() => void load()}>重新加载</button>
    <button className="ml-6 min-h-11" onClick={() => void authenticate("logout")}>退出登录</button>
  </main>;
  if (state.kind === "unconfigured") {
    return (
      <main className="mx-auto max-w-lg px-4 py-6 md:px-6">
        <h1 className="text-xl font-bold">keylife 后台未配置</h1>
        <p className="mt-3 text-sm leading-6 text-[#C4DCD2]">
          请在 Cloudflare 后台 → Workers → ai-image-to-video-website → Settings →
          Variables and Secrets，添加 Secret：名称 <code className="text-[#83E3BF]">ADMIN_SECRET</code>，
          值填你自己定的管理员口令，保存后重新部署。口令不要发到聊天里。
        </p>
      </main>
    );
  }

  if (state.kind === "unauthenticated") {
    return (
      <main className="mx-auto max-w-sm px-4 py-6 md:px-6">
        <h1 className="text-xl font-bold">keylife 后台登录</h1>
        <input type="password" value={secret} onChange={(e) => setSecret(e.target.value)}
          placeholder="管理员口令" className="mt-4 min-h-11 w-full rounded-lg bg-[#14332B] p-3 text-base" />
        <button disabled={!secret} onClick={() => void authenticate("login")} className="mt-3 min-h-11 w-full rounded-lg bg-[#007F62] p-3 font-bold">登录</button>
        {state.message && <p role="alert" className="mt-2 text-sm text-red-400">{state.message}</p>}
      </main>
    );
  }

  const data = state.data;
  const o = data.overview;
  // GPT V1.0: 待办/更新日志紧跟概览，原 9 标签相对顺序不变。
  const tabs = ["概览", "待办", "更新日志", "用户", "购买订单", "生成任务", "图片任务", "热门提示词", "审核拦截", "邮件队列", "积分兑换码"];
  const table = (rows: Row[], cols: string[]) => (
    <div className="min-w-0 max-w-full overflow-x-auto overscroll-x-contain"><table className="w-full min-w-[640px] text-left text-sm">
      <thead><tr>{cols.map((c) => <th key={c} className="border-b border-[#2A5246] p-2">{c}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => (
        <tr key={i}>{cols.map((c) => <td key={c} className="max-w-56 truncate border-b border-[#23473D] p-2">{s(r[c])}</td>)}</tr>
      ))}</tbody></table>{rows.length === 0 && <p className="p-3 text-[#9DBFAF]">暂无数据</p>}</div>
  );

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-4 pb-24 md:px-6 lg:px-8">
      <h1 className="text-xl font-bold">keylife 后台</h1>
      {isMobile && <p className="mt-2 rounded-lg bg-[#007F62]/15 px-3 py-2 text-sm text-[#83E3BF]">手机端以查看为主，调积分、删除、生成兑换码等操作会二次确认，建议用电脑管理。</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        {tabs.map((t) => (
          <button key={t} onClick={() => setTab(t)}
            className={`min-h-11 rounded-full px-4 py-2 text-sm ${tab === t ? "bg-[#007F62]" : "bg-[#14332B]"}`}>{t}</button>
        ))}
        <button onClick={() => void load()} className="min-h-11 rounded-full bg-[#14332B] px-4 py-2 text-sm">刷新</button>
        <button className="min-h-11 rounded-full bg-[#14332B] px-4 text-sm" onClick={() => void authenticate("logout")}>退出登录</button>
      </div>
      {msg && <p className="mt-2 text-sm text-[#83E3BF]">{msg}</p>}
      {o.databaseUpgradePending && (
        <p role="alert" className="mt-2 rounded-lg bg-red-500/15 px-3 py-2 text-sm text-red-200">
          数据库升级待完成：审计表尚未就绪，高影响管理员操作已暂停（503），普通用户功能不受影响。
        </p>
      )}

      {tab === "概览" && (
        <div className="mt-4 grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
          <div className="rounded-xl bg-[#0E2A24] p-4">模式<br /><b>{o.label ?? (o.mode === "mock" ? "演示模式" : o.mode)}</b>{o.xpivotStatusLabel ? <><br />玄枢：{o.xpivotStatusLabel}</> : null}</div>
          <div className="rounded-xl bg-[#0E2A24] p-4">数据库<br /><b>{o.database ?? "未连接"}</b></div>
          {Object.entries(o.counts).map(([k, v]) => (
            <div key={k} className="rounded-xl bg-[#0E2A24] p-4">{k}<br /><b>{v ?? "—"}</b></div>
          ))}
          <div className="rounded-xl bg-[#0E2A24] p-4">待办·待处理<br /><b>{o.ops?.pending ?? "—"}</b></div>
          <div className="rounded-xl bg-[#0E2A24] p-4">待办·进行中<br /><b>{o.ops?.doing ?? "—"}</b></div>
          <div className="rounded-xl bg-[#0E2A24] p-4">待办·已阻塞<br /><b>{o.ops?.blocked ?? "—"}</b></div>
          <div className="rounded-xl bg-[#0E2A24] p-4">待办·已完成<br /><b>{o.ops?.done ?? "—"}</b>{o.ops && o.ops.mode === "off" ? <><br /><span className="text-xs text-[#6B8F81]">OPS_MODE 未开启</span></> : null}</div>
          <div className="col-span-2 rounded-xl bg-[#0E2A24] p-4 md:col-span-4">
            Providers：{Object.entries(o.providers).map(([k, v]) => `${k} ${v ? "✅" : "❌"}`).join("　")}
          </div>
          <div className="col-span-2 rounded-xl bg-[#0E2A24] p-4 md:col-span-4">
            发信 Resend：{o.mail?.configured ? "✅ 已配置" : "❌ 待填 RESEND_API_KEY（验证/重置邮件待发）"}
            {"　"}待发 {o.mail?.pending ?? 0} · 失败 {o.mail?.failed ?? 0} · 已发 {o.mail?.sent ?? 0}
            {"　"}Turnstile：{o.turnstileConfigured ? "✅ 已启用" : "未配置（不阻断登录）"}
          </div>
        </div>
      )}

      {tab === "待办" && <OpsTodosPanel />}
      {tab === "更新日志" && <OpsChangelogPanel />}

      {tab === "用户" && (
        <div className="mt-4">
          {(data.users ?? []).map((u) => (
            <div key={s(u.id)} className="mb-2 flex flex-wrap items-center gap-2 rounded-xl bg-[#0E2A24] p-3 text-sm">
              <span className="min-w-0 break-all sm:min-w-40">{s(u.email)}</span><span>积分 {s(u.credits)}</span>
              <span className="text-[#6B8F81]">{s(u.created_at).slice(0, 10)} · {u.email_verified_at ? "已验证" : "未验证"}</span>
              <button className="min-h-11 rounded bg-[#1E4439] px-3 py-2" onClick={() => { if (guard("调积分 +100")) void act({ action: "credits-adjust", reason:window.prompt("填写调账原因"), userId: u.id, delta: 100 }); }}>+100</button>
              <button className="min-h-11 rounded bg-[#1E4439] px-3 py-2" onClick={() => { if (guard("调积分 -100")) void act({ action: "credits-adjust", reason:window.prompt("填写调账原因"), userId: u.id, delta: -100 }); }}>-100</button>
            </div>
          ))}
          {(data.users ?? []).length === 0 && <p className="text-[#9DBFAF]">暂无注册用户</p>}
        </div>
      )}

      {tab === "购买订单" && (
        <div className="mt-4">
          <p className="mb-2 text-xs text-[#6B8F81]">
            人工收款订单：待核实排最前。确认到账必须以官方账单真实交易为准（截图不算），录入渠道+完整流水号，流水不可重复关联。
            发码生成绑定购买账号的一次性兑换码，重复点击不重复发。退款先原路退现金，再登记退款作废/扣回积分。
          </p>
          {(data.purchaseOrders ?? []).map((o) => (
            <div key={s(o.id)} className="mb-2 rounded-xl bg-[#0E2A24] p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <b>{s(o.credits)} 积分 · ¥{Number(o.amount_fen) / 100}</b>
                <span className="rounded-full bg-[#14332B] px-2 py-0.5 text-xs">{s(o.status)}</span>
                <span className="break-all text-[#9DBFAF]">{s(o.email)}</span>
                {o.transaction_tail ? <span className="text-[#6B8F81]">流水尾号 {s(o.transaction_tail)}</span> : null}
              </div>
              <div className="mt-1 break-all text-xs text-[#6B8F81]">订单号 {s(o.id)}</div>
              <div className="mt-2 flex flex-wrap gap-2">
                {["pending_payment", "pending_review", "expired", "disputed"].includes(s(o.status)) && (
                  <button className="min-h-11 rounded bg-[#007F62] px-3 py-2" onClick={() => {
                    if (!guard("确认到账")) return;
                    const channel = window.prompt("支付渠道（如 微信/支付宝）");
                    const transactionId = channel && window.prompt("官方账单完整交易流水号");
                    if (transactionId) void act({ action: "order-confirm", orderId: o.id, channel, transactionId, reason: "官方账单核实到账" });
                  }}>确认到账</button>
                )}
                {s(o.status) === "paid" && (
                  <button className="min-h-11 rounded bg-green-700 px-3 py-2" onClick={() => {
                    if (guard("发码")) void act({ action: "order-issue", orderId: o.id, reason: "确认到账后发码" });
                  }}>发码</button>
                )}
                {["paid", "issued", "redeemed"].includes(s(o.status)) && (
                  <button className="min-h-11 rounded bg-red-900 px-3 py-2" onClick={() => {
                    if (guard("登记退款") && confirm("已原路退回现金？登记后将作废兑换码或扣回积分。"))
                      void act({ action: "order-refund", orderId: o.id, reason: "原路退款后登记" });
                  }}>登记退款</button>
                )}
              </div>
            </div>
          ))}
          {(data.purchaseOrders ?? []).length === 0 && <p className="text-[#9DBFAF]">暂无购买订单</p>}
        </div>
      )}

      {tab === "生成任务" && <div className="mt-4">
        <p>HappyWan · {data.wanHealth?.paused ? "已暂停" : "未暂停"} · 连续故障 {s(data.wanHealth?.failures)} 次。解除暂停不会打开生成总开关。</p>
        {Boolean(data.wanHealth?.paused) && <button className="p-3" onClick={()=>void act({action:"wan-resume",version:data.wanHealth?.pause_version})}>解除模型暂停</button>}
        {table(data.wanJobs ?? [], ["id","provider_id","state","copy_seconds","resolution","day","frozen","reserved_cost_fen","actual_cost_fen","cost_status","review_host","reason"])}
        <button className="p-3" onClick={()=>{
          const jobId=window.prompt("输入已核对供应商账单的任务号");
          const raw=jobId && window.prompt("实际成本（整数分），未确认请取消");
          if(raw && /^\d+$/.test(raw) && confirm("确认后不可覆盖，继续吗？"))void act({action:"wan-cost",jobId,actualCostFen:Number(raw)});
        }}>确认实际成本</button>
        <button className="p-3" onClick={()=>{
          const jobId=window.prompt("仅重查已受理的异常任务或重试转存，输入任务号");
          const reason=jobId && window.prompt("核查原因");
          if(reason) void act({action:"wan-recheck",jobId,reason});
        }}>重查原任务 / 重试停滞转存</button>
        {table(data.tasks ?? [], ["created_at", "model", "mode", "status", "progress", "prompt", "error"])}</div>}
      {tab === "图片任务" && <div className="mt-4">{table(data.imageTasks ?? [], ["created_at", "aspect", "speed", "mode", "status", "prompt", "error"])}</div>}

      {tab === "热门提示词" && (
        <div className="mt-4">
          <div className="grid gap-2 rounded-xl bg-[#0E2A24] p-4 text-sm md:grid-cols-3">
            <input placeholder="排名" value={form.rank} onChange={(e) => setForm({ ...form, rank: e.target.value })} className="min-h-11 rounded bg-[#14332B] p-2 text-base" />
            <input placeholder="标题" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="min-h-11 rounded bg-[#14332B] p-2 text-base" />
            <input placeholder="分类" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="min-h-11 rounded bg-[#14332B] p-2 text-base" />
            <textarea placeholder="提示词" value={form.prompt} onChange={(e) => setForm({ ...form, prompt: e.target.value })} className="min-h-11 rounded bg-[#14332B] p-2 text-base md:col-span-3" />
            <label className="flex min-h-11 items-center gap-2"><input type="checkbox" className="h-5 w-5" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />启用</label>
            <button className="min-h-11 rounded bg-[#007F62] p-2 font-bold" onClick={async () => {
              if (!guard(form.id ? "保存热门提示词" : "新增热门提示词")) return;
              const ok = await act({ action: form.id ? "hot-update" : "hot-create", ...form, rank: Number(form.rank), duration: Number(form.duration) });
              if (ok) setForm({ ...form, id: "", title: "", prompt: "" });
            }}>{form.id ? "保存修改" : "新增"}</button>
            {form.id && <button className="min-h-11 rounded bg-[#1E4439] p-2" onClick={() => setForm({ ...form, id: "", title: "", prompt: "" })}>取消编辑</button>}
          </div>
          {(data.hotPrompts ?? []).map((h) => (
            <div key={s(h.id)} className="mt-2 flex flex-wrap items-center gap-2 rounded-xl bg-[#0E2A24] p-3 text-sm">
              <span>#{s(h.rank)} {s(h.title)}</span><span className="text-[#6B8F81]">{s(h.category)} · {Number(h.enabled) ? "启用" : "停用"}</span>
              <button className="min-h-11 rounded bg-[#1E4439] px-3 py-2" onClick={() => setForm({
                id: s(h.id), rank: s(h.rank), title: s(h.title), category: s(h.category),
                prompt: s(h.prompt), tag: s(h.tag), modelId: s(h.model_id) || "seedance-2.5",
                duration: s(h.duration) || "10", aspect: s(h.aspect) || "9:16", enabled: Number(h.enabled) === 1,
              })}>编辑</button>
              <button className="min-h-11 rounded bg-red-900 px-3 py-2" onClick={() => { if (guard("删除热门提示词") && confirm("删除这条热门提示词？")) void act({ action: "hot-delete", id: h.id }); }}>删除</button>
            </div>
          ))}
        </div>
      )}

      {tab === "审核拦截" && (
        <div className="mt-4">
          <p className="mb-2 text-xs text-[#6B8F81]">生成内容审核拦截记录（最近 50 条）：只存类别/入口/时间与脱敏截断预览，不存完整提示词。图片内容识别尚未接入，目前只有类型/大小基础校验。</p>
          {table(data.moderationLogs ?? [], ["created_at", "category", "entry", "prompt_preview", "prompt_length"])}
        </div>
      )}

      {tab === "邮件队列" && (
        <div className="mt-4">
          <p className="mb-2 text-xs text-[#6B8F81]">邮箱验证/找回密码发信队列（最近 50 条，只显示元数据不显示正文 token）。未填 RESEND_API_KEY 时任务待发，填好密钥并验证发信域名后点重试发送。</p>
          <button className="mb-3 min-h-11 rounded bg-[#007F62] px-4 py-2 text-sm font-bold"
            onClick={() => { if (guard("重试发送邮件")) void act({ action: "mail-retry" }); }}>
            重试发送待发邮件
          </button>
          {table(data.mailJobs ?? [], ["created_at", "to_email", "purpose", "status", "attempts", "last_error", "sent_at"])}
        </div>
      )}

      {tab==="积分兑换码" && <button className="p-3" onClick={()=>{
        const jobId=window.prompt("人工退款：输入已核查的任务号");
        const reason=jobId && window.prompt("填写核查记录和无法交付原因");
        if(reason && window.confirm("确认退还冻结积分？保留供应商成本。"))
          void act({action:"wan-refund",jobId,reason});
      }}>异常任务退款</button>}
      {tab === "积分兑换码" && (
        <div className="mt-4">
          <div className="flex flex-wrap items-center gap-2 rounded-xl bg-[#0E2A24] p-4 text-sm">
            <span>生成兑换码，积分</span>
            <select value={codeCredits} onChange={(e) => setCodeCredits(e.target.value)} className="min-h-11 w-24 rounded bg-[#14332B] p-2 text-base">{[75,90,150,300,750].map(v=><option key={v}>{v}</option>)}</select>
            <button className="min-h-11 rounded bg-[#007F62] px-4 py-2 font-bold" onClick={async () => {
              if (!guard("生成兑换码")) return;
              const r = await act({ action: "code-create", credits: Number(codeCredits) });
              if (r?.code) setNewCode(r.code);
            }}>生成</button>
            {newCode && <span className="text-[#83E3BF]">新码（只显示一次）：{newCode}</span>}
          </div>
          <div className="mt-3">{table(data.codes ?? [], ["created_at", "tail", "credits", "used_by", "used_at"])}</div>
          <p className="mt-2 text-xs text-[#6B8F81]">兑换码库里只存哈希；启用积分服务后，已验证用户可在首页兑换。</p>
        </div>
      )}
    </main>
  );
}

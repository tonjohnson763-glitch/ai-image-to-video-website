"use client";
import { useEffect, useRef, useState } from "react";
import "./users.css";

type Row = Record<string, string | number | boolean | null>;
type Data = {
  items?: Row[];
  nextCursor?: string;
  mode: string;
  asOf: string;
  unavailableSources: string[];
} & Partial<
  Record<
    | "totalUsers"
    | "newToday"
    | "activeToday"
    | "generatedToday"
    | "failedToday"
    | "frozenTotalT",
    number
  >
>;
type Filters = Record<string, string>;
type Props = { expired: () => void };
const headers = {
  "content-type": "application/json",
  "x-keylife-admin": "write",
};
const time = (v: unknown) =>
  v
    ? new Date(String(v)).toLocaleString("zh-CN", {
        timeZone: "Asia/Shanghai",
        hour12: false,
      })
    : "未知";
const points = (v: unknown) =>
  v == null ? "待核对" : (Number(v) / 10).toFixed(1);
const copy = (v: unknown) => (
  <button
    type="button"
    title="复制编号"
    onClick={() => navigator.clipboard.writeText(String(v))}
  >
    {String(v)} ⧉
  </button>
);
const names: Filters = {
  deltaT: "变化",
  ledger: "积分流水",
  tasks: "生成记录",
  redemptions: "兑换记录",
  audit: "操作审计",
  profile: "基本资料",
  id: "编号",
  ref: "业务引用",
  kind: "类型",
  amountT: "金额",
  availableDeltaT: "可用变化",
  frozenDeltaT: "冻结变化",
  reasonPreview: "原因",
  createdAt: "创建时间",
  updatedAt: "更新时间",
  business: "类型",
  model: "模型",
  isDemo: "演示",
  status: "状态",
  stage: "阶段",
  heldT: "预扣",
  billedT: "实扣",
  refundedT: "已退",
  executionStage: "图片执行",
  failureCode: "异常分类",
  failureLabel: "异常",
  billingStatus: "结算",
  promptPreview: "输入摘要",
  tail: "码尾",
  creditsT: "到账",
  usedAt: "兑换时间",
  source: "来源",
  orderId: "订单",
  orderStatus: "订单状态",
  reconciled: "对账一致",
  requestId: "请求编号",
  action: "操作",
  principal: "执行主体",
  targetId: "目标",
  beforeT: "操作前",
  afterT: "操作后",
  frozenT: "冻结",
  wasDisabled: "原禁用",
  disabled: "现禁用",
  unit: "单位",
  key: "业务编号",
  displayId: "任务",
  ledgerRef: "流水引用",
  grant: "增加",
  remove: "扣除",
  opening: "期初",
  hold: "冻结",
  refund: "退款",
  settle: "结算",
  redeem: "兑换",
  video: "视频",
  image: "图片",
  audio: "音频",
  llm: "语言",
  queued: "排队",
  running: "处理中",
  failed: "失败",
  review: "待核对",
  success: "成功",
  "user-disable": "禁用",
  "user-enable": "启用",
  "sessions-reset": "重置会话",
  "user-verify-email": "手动标记已验证",
  "credits-adjust": "调积分",
  delivery_pending: "待交付",
  refund_pending: "退款中",
};
function show(k: string, v: Row[string]) {
  if (v == null) return "—";
  if (k.endsWith("At")) return time(v);
  if (k.endsWith("T")) return points(v);
  if (["id", "ref", "requestId", "orderId", "targetId", "key"].includes(k))
    return copy(v);
  if (["isDemo", "reconciled", "disabled", "wasDisabled"].includes(k))
    return v ? "是" : "否";
  return names[String(v)] ?? String(v);
}
function useRead(
  path: string,
  filters: Filters,
  paused: boolean,
  expired: () => void,
  version = 0,
) {
  const [loaded, setLoaded] = useState("");
  const [result, setData] = useState<Data>(),
    [error, setError] = useState(""),
    [refresh, set] = useState(0),
    [auto, toggle] = useState(true);
  const last = useRef(0),
    body = JSON.stringify(filters);
  const manual = () => {
    if (Date.now() - last.current >= 2000) {
      last.current = Date.now();
      set((n) => n + 1);
    }
  };
  const data = loaded === path + body && !error ? result : undefined;
  const pause = useRef(paused);
  const polling = useRef(auto);
  useEffect(() => {
    polling.current = auto;
  }, [auto]);
  useEffect(() => {
    pause.current = paused;
  }, [paused]);
  useEffect(() => {
    if (!path) return;
    let live = true,
      busy = false,
      due = 0,
      delay = 60000,
      controller: AbortController;
    async function read() {
      busy = true;
      controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      let retry = 0;
      try {
        const values = JSON.parse(body),
          search = path === "search";
        if (search) values.limit = Number(values.limit ?? 20);
        const res = await fetch(
          "/api/admin/users/" +
            path +
            (search ? "" : "?" + new URLSearchParams(values)),
          {
            cache: "no-store",
            signal: controller.signal,
            ...(search
              ? { method: "POST", headers, body: JSON.stringify(values) }
              : {}),
          },
        );
        if (!live) return;
        if (res.status === 401) {
          expired();
          return;
        }
        retry = Number(res.headers.get("retry-after")) * 1000;
        const json = await res.json();
        if (!res.ok) throw Error(json.error || "暂不可用");
        if (live) {
          setLoaded(path + body);
          setData(json.data);
          setError("");
          delay = 60000;
        }
      } catch (e) {
        if (live) {
          setError(
            e instanceof Error && e.name !== "AbortError"
              ? e.message
              : "连接超时，请重试",
          );
          delay = Math.max(retry || 0, Math.min(delay * 2, 300000));
        }
      } finally {
        clearTimeout(timer);
        busy = false;
        due = Date.now() + delay;
      }
    }
    function tick() {
      if (
        polling.current &&
        !pause.current &&
        !busy &&
        Date.now() >= due &&
        !document.hidden &&
        navigator.onLine &&
        !document.querySelector(
          "input:focus,textarea:focus,select:focus,dialog[open][data-confirm]",
        )
      )
        void read();
    }
    const start = setTimeout(read, path === "search" ? 350 : 0);
    due = Infinity;
    const timer = setInterval(tick, 2000);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("online", tick);
    return () => {
      live = false;
      controller?.abort();
      clearTimeout(start);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("online", tick);
    };
  }, [body, path, refresh, expired, version]);
  const controls = (
    <div className="kl-line">
      <button onClick={manual}>刷新</button>
      <label>
        <input type="checkbox" checked={auto} onChange={() => toggle(!auto)} />{" "}
        自动刷新
      </label>
      <small>北京时间 · {time(data?.asOf)}</small>
      {data?.mode === "read" && "只读"}
    </div>
  );
  const feedback = error ? (
    <p role="alert">
      {error} <button onClick={manual}>重试</button>
    </p>
  ) : !data ? (
    <p aria-busy="true" className="animate-pulse">
      读取中…
    </p>
  ) : data.unavailableSources?.length ? (
    <p>{data.unavailableSources.join("、")}暂不可用</p>
  ) : null;
  return { data, error, feedback, controls, manual };
}
export function UserStats({
  expired,
  open,
}: Props & { open: (f: Filters) => void }) {
  const { data, controls, feedback } = useRead("overview", {}, false, expired);
  const cards = {
    totalUsers: "总用户",
    newToday: "今日新增",
    activeToday: "今日活跃",
    generatedToday: "今日生成",
    failedToday: "今日失败",
    frozenTotalT: "冻结积分",
  };
  return (
    <section className="kl-users">
      <h2>注册用户</h2>
      {controls}
      {feedback}
      <div className="kl-stats">
        {data &&
          Object.entries(cards).map(([k, title], i) => {
            const n = data[k as keyof typeof cards];
            const day = new Date(Date.parse(data.asOf) + 28800000)
              .toISOString()
              .slice(0, 10);
            const content = (
              <>
                {title}
                <strong>{i === 5 ? points(n) : (n ?? "—")}</strong>
              </>
            );
            return i < 3 ? (
              <button
                key={k}
                onClick={() =>
                  open(
                    i === 1
                      ? { from: day, to: day }
                      : i === 2
                        ? { activeToday: "true" }
                        : {},
                  )
                }
              >
                {content}
              </button>
            ) : (
              <div key={k}>{content}</div>
            );
          })}
      </div>
      <small>
        今日生成含在途业务，排除演示。失败仅计今日创建的终态失败。冻结按账户汇总。活跃约每五分钟记录一次。
      </small>
    </section>
  );
}
const tabs = ["profile", "ledger", "tasks", "redemptions", "audit"];
function Summary({ r }: { r: Row }) {
  return (
    <>
      <div className="kl-line">
        <b>{r.email ?? r.emailMasked}</b>
        <span>
          {r.disabled ? "已禁用" : "启用"} · {r.verified ? "已验证" : "未验证"}
        </span>
      </div>
      <div>
        可用 {points(r.availableT)}　冻结 {points(r.frozenT)}
      </div>
      <div>
        生成 {r.generatedCount ?? "—"}　失败 {r.failedCount ?? "—"}
      </div>
      <small>
        注册 {time(r.createdAt)} · 活跃 {time(r.lastSeenAt)}
      </small>
      <div>{copy(r.id)}</div>
    </>
  );
}
function History({
  expired,
  path,
  initial = {},
  choose,
  paused = false,
  version = 0,
  history,
}: {
  history?: Map<string, { filters: Filters; pages: string[] }>;
  path: string;
  initial?: Filters;
  choose: (id: string, ref?: string) => void;
  paused?: boolean;
  version?: number;
} & Props) {
  const [f, change] = useState<Filters>(
      () => history?.get(path)?.filters ?? initial,
    ),
    [pages, page] = useState<string[]>(() => history?.get(path)?.pages ?? []);
  useEffect(() => {
    history?.set(path, { filters: f, pages });
  }, [history, path, f, pages]);
  const field = (k: string, value: string) => {
    const next = { ...f, [k]: value };
    if (!value) delete next[k];
    change(next);
    page([]);
  };
  const select = (k: string, label: string, values: string) => (
    <label>
      {label}
      <select value={f[k] ?? ""} onChange={(e) => field(k, e.target.value)}>
        {values.split(" ").map((pair) => {
          const [v, t] = pair.split(":");
          return (
            <option key={v} value={v}>
              {t ?? names[v] ?? v}
            </option>
          );
        })}
      </select>
    </label>
  );
  const input = (k: string, label: string, type = "text") => (
    <label>
      {label}
      <input
        type={type}
        value={f[k] ?? ""}
        onChange={(e) => field(k, e.target.value)}
      />
    </label>
  );
  const list = path === "search",
    kind = path.split("/").pop();
  const { data, error, feedback, controls } = useRead(
    path,
    { ...f, ...(pages.length ? { cursor: pages.at(-1)! } : {}) },
    paused || !!pages.length,
    expired,
    version,
  );
  const reset = () => {
    change({});
    page([]);
  };
  const sheet = useRef<HTMLDialogElement>(null);
  const filters = (
    <div className="kl-line">
      {list && (
        <>
          {select("enabled", "账号", "all:全部 yes:启用 no:禁用")}
          {select("verified", "验证", "all:全部 yes:已验证 no:未验证")}
          {select("activeToday", "活跃", "false:全部 true:今日")}
          {select(
            "sort",
            "排序",
            "createdAt:注册 lastSeenAt:活跃 credits:余额",
          )}
          {select("dir", "方向", "desc:降序 asc:升序")}
          <button
            onClick={() => {
              change({ ...f, enabled: "yes", verified: "yes" });
              page([]);
            }}
          >
            正常
          </button>
        </>
      )}
      {kind === "tasks" && (
        <>
          {select("business", "业务", "all:全部 video image llm audio")}
          {select(
            "status",
            "状态",
            "all:全部 queued running success failed review",
          )}
          {select("includeDemo", "演示", "false:排除 true:包含")}
        </>
      )}
      {kind === "ledger" && (
        <>
          {select(
            "kind",
            "类型",
            ":全部 opening grant remove hold settle refund redeem",
          )}
          {input("ref", "业务引用")}
        </>
      )}
      {kind === "audit" && input("requestId", "请求编号")}
      {input("from", list ? "注册起" : "开始", "date")}
      {input("to", "截至", "date")}
      {select("limit", "每页", "20 50")}
      <button onClick={reset}>重置</button>
    </div>
  );
  return (
    <>
      {list && (
        <div className="kl-line">
          {input("q", "邮箱或 ID")}
          {select("match", "查找", "auto:自动 emailPrefix:邮箱前缀 id:完整ID")}
        </div>
      )}
      <button className="kl-mobile" onClick={() => sheet.current?.showModal()}>
        筛选与排序
      </button>
      <dialog className="kl-sheet" ref={sheet}>
        <header>
          <strong>筛选与排序</strong>
          <button onClick={() => sheet.current?.close()}>完成</button>
        </header>
        {filters}
      </dialog>
      <details open className="kl-filter">
        <summary>筛选与排序</summary>
        {filters}
      </details>
      {controls}
      {pages.length > 0 && (
        <button onClick={() => page([])}>分页浏览中，刷新回首页</button>
      )}
      {feedback}
      {list && (
        <div className="kl-heading">
          <span>账号与状态</span>
          <span>积分</span>
          <span>累计业务</span>
          <span>注册与活跃</span>
          <span>用户 ID</span>
          <span>操作</span>
        </div>
      )}
      {!error &&
        data?.items?.map((r) =>
          list ? (
            <article key={String(r.id)}>
              <Summary r={r} />
              <button onClick={() => choose(String(r.id))}>查看详情 →</button>
            </article>
          ) : (
            <article key={String(r.key ?? r.id ?? r.requestId)}>
              <dl>
                {Object.entries(r).map(([k, v]) => (
                  <div key={k}>
                    <dt>{names[k] ?? k}</dt>
                    <dd>{show(k, v)}</dd>
                  </div>
                ))}
              </dl>
              {r.ledgerRef && (
                <button onClick={() => choose("ledger", String(r.ledgerRef))}>
                  关联流水
                </button>
              )}
            </article>
          ),
        )}
      {!error && data?.items?.length === 0 && (
        <p>
          {list
            ? Object.keys(f).length
              ? "无匹配用户"
              : "暂无注册用户"
            : "无记录"}{" "}
          <button onClick={reset}>重置</button>
        </p>
      )}
      <div className="kl-line">
        <button
          disabled={!pages.length}
          onClick={() => page(pages.slice(0, -1))}
        >
          上一页
        </button>
        第 {pages.length + 1} 页
        <button
          disabled={!data?.nextCursor || !!error}
          onClick={() => page([...pages, data!.nextCursor!])}
        >
          下一页
        </button>
      </div>
    </>
  );
}
function Actions({
  r,
  expired,
  reload,
  lock,
}: Props & { r: Row; reload: () => void; lock: (v: boolean) => void }) {
  const [action, set] = useState("credits-adjust"),
    [amount, edit] = useState(""),
    [minus, flip] = useState(false),
    [reason, why] = useState(""),
    [message, say] = useState(""),
    [busy, wait] = useState(false);
  const modal = useRef<HTMLDialogElement>(null);
  const [reviewed, acknowledge] = useState(r.revision);
  const [uncertain, mark] = useState(false);
  const money = action === "credits-adjust",
    delta = (minus ? "-" : "") + amount;
  const after =
    Number(r.availableT) + (money ? Math.round(Number(delta) * 10) : 0);
  const invalid =
    !reason.trim() ||
    reason.length > 500 ||
    (money &&
      (!/^(0|[1-9]\d*)(\.\d)?$/.test(amount) || !Number(amount) || after < 0));
  const [pending, save] = useState<Row>();
  const stale = pending && pending.revision !== r.revision && !uncertain;
  function preview() {
    if (invalid) return;
    say("");
    acknowledge(r.revision);
    mark(false);
    save({
      action,
      reason: reason.trim(),
      userId: r.id,
      revision: r.revision,
      confirmed: true,
      requestId: crypto.randomUUID(),
      ...(money
        ? {
            delta,
            expectedAvailableT: r.availableT,
            expectedFrozenT: r.frozenT,
          }
        : {}),
    });
    lock(true);
    modal.current?.showModal();
  }
  async function submit() {
    if (!pending || busy || stale) return;
    wait(true);
    say("");
    try {
      const res = await fetch("/api/admin", {
        method: "POST",
        headers,
        body: JSON.stringify(pending),
        signal: AbortSignal.timeout(15000),
      });
      if (res.status === 401) {
        expired();
        return;
      }
      const json = await res.json();
      if (!res.ok && (res.status >= 500 || (uncertain && res.status === 429)))
        throw Error();
      mark(false);
      say(res.ok ? "已完成 · 回执 " + pending.requestId : json.error);
      if (res.ok) {
        why("");
        edit("");
      }
      save(undefined);
      modal.current?.close();
      reload();
    } catch {
      try {
        const res = await fetch(
          "/api/admin/users/" + r.id + "/audit?requestId=" + pending.requestId,
          { signal: AbortSignal.timeout(10000) },
        );
        if (res.status === 401) {
          expired();
          return;
        }
        if (
          (await res.json()).data?.items?.[0]?.requestId === pending.requestId
        ) {
          mark(false);
          say("已查到回执 " + pending.requestId);
          modal.current?.close();
          reload();
          return;
        }
      } catch {}
      mark(true);
      say("结果待核实，请按原编号查审计或重试 " + pending.requestId);
    } finally {
      wait(false);
    }
  }
  return (
    <div className="kl-form">
      <h3>账号操作</h3>
      <select
        aria-label="操作"
        value={action}
        onChange={(e) => set(e.target.value)}
      >
        {[
          "credits-adjust",
          r.disabled ? "user-enable" : "user-disable",
          "sessions-reset",
          ...(r.verified ? [] : ["user-verify-email"]),
        ].map((a) => (
          <option key={a} value={a}>
            {names[a]}
          </option>
        ))}
      </select>
      {money && (
        <>
          <select
            aria-label="方向"
            value={minus ? "minus" : "plus"}
            onChange={(e) => flip(e.target.value === "minus")}
          >
            <option value="plus">增加</option>
            <option value="minus">扣除</option>
          </select>
          <input
            placeholder="积分 · 最小 0.1"
            inputMode="decimal"
            value={amount}
            onChange={(e) => edit(e.target.value)}
          />
        </>
      )}
      <textarea
        placeholder="必填原因 · 最多 500 字"
        value={reason}
        onChange={(e) => why(e.target.value)}
        maxLength={500}
      />
      {reviewed !== r.revision && (reason || amount) && (
        <p role="alert">数据已更新，请复核</p>
      )}
      <button disabled={invalid || busy || uncertain} onClick={preview}>
        预览并确认
      </button>
      <p role="status">{message}</p>
      {uncertain && (
        <button
          onClick={() => {
            lock(true);
            modal.current?.showModal();
          }}
        >
          核对原请求
        </button>
      )}
      <dialog
        data-confirm
        ref={modal}
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
        onClose={() => lock(false)}
      >
        <h3>复核 · {names[action]}</h3>
        <p>{r.email}</p>
        <p>{r.id}</p>
        <p>
          {money
            ? (minus ? "扣除 " : "增加 ") +
              amount +
              " · 可用 " +
              points(r.availableT) +
              " → " +
              points(after)
            : action === "user-verify-email"
              ? "将手动标记该邮箱已验证（邮件收不到时用），不影响积分与登录"
              : "将撤销该用户全部会话"}
          ，冻结保持 {points(r.frozenT)}
        </p>
        <p>{reason}</p>
        <p>{stale ? "数据已更新，请复核" : message}</p>
        <button disabled={busy} onClick={() => modal.current?.close()}>
          {uncertain ? "返回核对" : "取消"}
        </button>
        <button disabled={busy || !!stale} onClick={submit}>
          {busy ? "提交中…" : "确认执行"}
        </button>
      </dialog>
    </div>
  );
}
function Drawer({
  id,
  expired,
  close,
}: Props & { id: string; close: () => void }) {
  const modal = useRef<HTMLDialogElement>(null);
  const [history] = useState(
    () => new Map<string, { filters: Filters; pages: string[] }>(),
  );
  const [tab, set] = useState("profile"),
    [ref, link] = useState(""),
    [locked, lock] = useState(false),
    [version, refresh] = useState(0);
  useEffect(() => {
    const d = modal.current!;
    d.showModal();
    return () => d.close();
  }, []);
  const { data, controls, feedback } = useRead(
    id,
    {},
    locked,
    expired,
    version,
  );
  const r = data as unknown as Row;
  return (
    <dialog className="kl-drawer" ref={modal} onCancel={close}>
      <header>
        <b>用户详情</b>
        <button onClick={close}>关闭</button>
      </header>
      <nav>
        {tabs.map((k) => (
          <button key={k} aria-pressed={tab === k} onClick={() => set(k)}>
            {names[k]}
          </button>
        ))}
      </nav>
      {controls}
      {feedback}
      {data && (
        <>
          <Summary r={r} />
          {tab === "profile" ? (
            <>
              <p>验证时间 {time(r.verifiedAt)}</p>
              {data.mode === "write" && (
                <Actions
                  r={r}
                  lock={lock}
                  reload={() => {
                    history.clear();
                    refresh((x) => x + 1);
                  }}
                  expired={expired}
                />
              )}
            </>
          ) : (
            <History
              key={tab + ref}
              history={history}
              expired={expired}
              path={id + "/" + tab}
              initial={tab === "ledger" && ref ? { ref } : {}}
              choose={(t, v) => {
                history.delete(id + "/" + t);
                link(v ?? "");
                set(t);
              }}
            />
          )}
        </>
      )}
      <footer className="kl-mobile">
        <button onClick={close}>关闭详情</button>
        <button
          onClick={() => {
            set("profile");
            requestAnimationFrame(() =>
              modal.current?.querySelector("h3")?.scrollIntoView(),
            );
          }}
        >
          更多操作
        </button>
      </footer>
    </dialog>
  );
}
export function UserPanel({ initial, expired }: Props & { initial: Filters }) {
  const [id, select] = useState(""),
    [version, bump] = useState(0);
  return (
    <section className="kl-users">
      <h2>注册用户</h2>
      <History
        initial={initial}
        path="search"
        expired={expired}
        paused={!!id}
        version={version}
        choose={select}
      />
      {id && (
        <Drawer
          key={id}
          id={id}
          expired={expired}
          close={() => {
            select("");
            bump((n) => n + 1);
          }}
        />
      )}
    </section>
  );
}

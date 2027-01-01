import {
  type DB,
  type Snapshot,
  mode,
  revision,
  sign,
  snapshot,
  uuid,
} from "@/lib/admin-user-write";
import { publicModelId } from "@/lib/public-model";
type Row = Record<string, string | number | null>;
const iso = (v: unknown) => {
  if (v == null || v === "") return null;
  const d = new Date(
    typeof v === "number"
      ? v * 1000
      : String(v)
          .replace(" ", "T")
          .replace(/^(\d{4}-\d\d-\d\dT[\d:.]+)$/, "$1Z"),
  );
  return isNaN(+d) ? null : d.toISOString();
};
const classify = `case when stage in ('failed','failed_refunded') then 'failed' when stage in ('completed','succeeded') then 'success' when stage='queued' then 'queued' when stage in ('sending','polling','copying','processing','claimed','generating','held') then 'running' else 'review' end`;
const sources = [
  [
    "wan_jobs",
    "wan",
    "'video'",
    "state",
    "model_id",
    "created",
    "terminal_at",
    "0",
    "length(prompt)",
  ],
  [
    "generation_tasks",
    "gen",
    "'video'",
    "status",
    "model",
    "created_at",
    "updated_at",
    "mode='mock'",
    "length(prompt)",
  ],
  [
    "eva_calls",
    "eva",
    "business",
    "state",
    "model_id",
    "created_at",
    "updated_at",
    "0",
    "null",
  ],
  [
    "image_tasks",
    "img",
    "'image'",
    "status",
    "mode",
    "created_at",
    "updated_at",
    "mode='mock'",
    "length(prompt)",
  ],
];
function facts(condition: string, detail = false) {
  return sources.map(
    ([table, prefix, business, state, model, time, end, demo, len]) => {
      const seconds = prefix === "wan";
      const stamp = (col: string) =>
        seconds ? col + "*1000" : "round(unixepoch(" + col + ",'subsec')*1000)";
      const orphan =
        prefix === "img"
          ? "eva_call_id is not null"
          : prefix === "eva"
            ? "(business='image' and not exists(select 1 from image_tasks i where i.eva_call_id=t.id and i.user_id=t.user_id))"
            : "0";
      const execution =
        prefix === "eva"
          ? "(select i.status from image_tasks i where i.eva_call_id=t.id and i.user_id=t.user_id and t.business='image')"
          : "null";
      const filter =
        prefix !== "img"
          ? ""
          : detail
            ? " and (eva_call_id is null or not exists(select 1 from eva_calls c where c.id=t.eva_call_id and c.user_id=t.user_id and c.business='image'))"
            : " and eva_call_id is null";
      return `select user_id,${state} stage${detail ? `, '${prefix}:'||t.id key,t.id displayId,${business} business,${model} model,${demo} isDemo,${stamp(time)} stamp,${stamp(end)} updated,${len} chars,${orphan} abnormal,${execution} execution` : ""} from ${table} t where ${condition.replaceAll("@time", time).replaceAll("@date", seconds ? "created" : "unixepoch(created_at)")}${filter}${detail ? "" : " and not (" + demo + ")"}`;
    },
  );
}
export class InvalidQuery extends Error {}
function check(ok: unknown): asserts ok {
  if (!ok) throw new InvalidQuery();
}
export async function queryUsers(
  db: DB,
  path: string[],
  input: Record<string, unknown>,
) {
  const now = Date.now(),
    day = Math.floor((now / 1000 + 28800) / 86400) * 86400 - 28800;
  const base = {
    asOf: new Date(now).toISOString(),
    unavailableSources: [] as string[],
    mode: mode(),
  };
  const all = async (sql: string, ...args: unknown[]) =>
    (
      await db
        .prepare(sql)
        .bind(...args)
        .all<Row>()
    ).results ?? [];
  const [id, section] = path;
  const search = id === "search";
  check(
    path.length <= 2 &&
      (!section || uuid.test(id)) &&
      (search || id === "overview" || uuid.test(id)),
  );
  const fields = search
    ? "q match enabled verified activeToday sort dir"
    : section === "tasks"
      ? "business status includeDemo"
      : section === "ledger"
        ? "kind ref"
        : section === "audit"
          ? "requestId"
          : section === "redemptions" || !section
            ? ""
            : null;
  check(fields !== null);
  const allowed = (
    section || search ? fields + " limit cursor from to" : ""
  ).split(" ");
  check(Object.keys(input).every((k) => k && allowed.includes(k)));
  const str = (k: string, def = "", valid?: string) => {
    const v = input[k] === undefined ? def : input[k];
    check(
      typeof v === "string" &&
        v.length <= (k === "cursor" ? 1500 : 254) &&
        !/[\p{Cc}]/u.test(v) &&
        (!valid || valid.split(" ").includes(v)),
    );
    return v;
  };
  const flag = (k: string) => {
    const v = input[k] === undefined ? false : input[k];
    check(typeof v === "boolean" || v === "true" || v === "false");
    return String(v) === "true";
  };
  const date = (k: string) => {
    const v = str(k);
    if (!v) return null;
    check(
      /^\d{4}-\d\d-\d\d$/.test(v) &&
        Number.isFinite(Date.parse(v)) &&
        new Date(v).toISOString().startsWith(v),
    );
    return Date.parse(v) / 1000 - 28800 + (k === "to" ? 86400 : 0);
  };
  const from = date("from"),
    to = date("to");
  check(from === null || to === null || from < to);
  const limit = Number(input.limit ?? 20);
  check(
    (input.limit === undefined ||
      (search
        ? typeof input.limit === "number"
        : /^\d+$/.test(String(input.limit)))) &&
      Number.isInteger(limit) &&
      limit >= 1 &&
      limit <= 50,
  );
  const scope = [
    path,
    Object.entries(input)
      .filter(([k]) => k !== "cursor")
      .sort(),
  ];
  let ceiling: number | undefined, last: Row | undefined;
  const token = str("cursor");
  if (token) {
    const [payload, mac, ...rest] = token.split(".");
    check(!rest.length && sign([scope, payload]) === mac);
    const decoded = JSON.parse(Buffer.from(payload, "base64url").toString());
    ceiling = decoded.ceiling;
    last = decoded.last;
  }
  function paginate(rows: Row[], format: (row: Row) => unknown) {
    const more = rows.length > limit,
      items = rows.slice(0, limit),
      tail = items.at(-1);
    const payload = Buffer.from(
      JSON.stringify({ ceiling, last: { k: tail?.k, tie: tail?.tie } }),
    ).toString("base64url");
    return {
      ...base,
      items: items.map(format),
      hasMore: more,
      nextCursor: more ? payload + "." + sign([scope, payload]) : null,
    };
  }
  if (id === "overview") {
    const [users] = await all(
      `select count(*) totalUsers,count(case when unixepoch(created_at)>=? and unixepoch(created_at)<? then 1 end) newToday,count(case when last_seen_at>=? and last_seen_at<? then 1 end) activeToday,coalesce(sum(cast(round(frozen*10) as integer)),0) frozenTotalT from users`,
      day,
      day + 86400,
      day,
      day + 86400,
    );
    const branches = facts(
      "user_id in (select id from users where id not like 'guest:%' and id!='admin:console') and @date>=? and @date<?",
    );
    branches[0] += " and day=date(?,'unixepoch','+8 hours')";
    // Indexed text prefilter with a one-day margin for legacy ISO offsets.
    for (let i = 1; i < branches.length; i++)
      branches[i] +=
        " and created_at>=date(?,'unixepoch','-1 day') and created_at<date(?,'unixepoch','+2 days')";
    let counts: Row = { generatedToday: null, failedToday: null };
    try {
      [counts] = await all(
        `select count(*) generatedToday,count(case when stage in ('failed','failed_refunded') then 1 end) failedToday from (${branches.join(" union all ")})`,
        ...branches.flatMap((_, i) => [
          day,
          day + 86400,
          day,
          ...(i ? [day] : []),
        ]),
      );
    } catch {
      base.unavailableSources.push("生成记录");
    }
    return {
      ...base,
      ...users,
      ...counts,
      day: new Date((day + 28800) * 1000).toISOString().slice(0, 10),
      timeZone: "Asia/Shanghai",
      activitySince: null,
    };
  }
  const args: unknown[] = [],
    where = ["1"];
  const add = (clause: string, ...values: unknown[]) => {
    where.push(clause);
    args.push(...values);
  };
  if (!search) add("user_id=?", id);
  if (!section) {
    where.length = 0;
    args.length = 0;
    const q = str("q").trim().toLowerCase(),
      match = str("match", "auto", "auto emailPrefix id");
    if (ceiling === undefined)
      ceiling = Number((await all("select max(rowid) n from users"))[0].n ?? 0);
    add("rowid<=?", ceiling);
    if (!search) add("id=?", id);
    else if (q) {
      if (match === "id" || (match === "auto" && uuid.test(q))) {
        check(uuid.test(q));
        add("id=?", q);
      } else if (match === "auto" && /^[^@]+@[^@]+\.[^@]+$/.test(q))
        add("email=? collate nocase", q);
      else {
        check(q.length >= 2);
        add("email like ? escape '\\'", q.replace(/[\\%_]/g, "\\$&") + "%");
      }
    }
    const enabled = str("enabled", "all", "all yes no"),
      verified = str("verified", "all", "all yes no");
    if (enabled !== "all") add("disabled=?", Number(enabled === "no"));
    if (verified !== "all")
      add(
        "email_verified_at is " + (verified === "yes" ? "not " : "") + "null",
      );
    if (flag("activeToday"))
      add("last_seen_at>=? and last_seen_at<?", day, day + 86400);
    if (from !== null) add("unixepoch(created_at)>=?", from);
    if (to !== null) add("unixepoch(created_at)<?", to);
    const sort = str("sort", "createdAt", "createdAt lastSeenAt credits"),
      asc = str("dir", "desc", "asc desc") === "asc";
    const col =
        sort === "createdAt"
          ? "created_at"
          : sort === "credits"
            ? "credits"
            : "last_seen_at",
      op = asc ? ">" : "<",
      dir = asc ? "asc" : "desc";
    if (last) {
      if (last.k === null) add(col + " is null and id" + op + "?", last.tie);
      else
        add(
          `((${col},id)${op}(?,?)${col === "last_seen_at" ? " or last_seen_at is null" : ""})`,
          last.k,
          last.tie,
        );
    }
    const rows = await all(
      `select ${snapshot},email,created_at,email_verified_at,last_seen_at,${col} k,id tie from users where ${where.join(" and ")} order by ${col} ${dir} nulls last,id ${dir} limit ?`,
      ...args,
      limit + 1,
    );
    const ids = rows.slice(0, limit).map((r) => r.id);
    const counts = new Map<string | number | null, Row>();
    if (ids.length)
      try {
        const result = await all(
          `with page(id) as (values ${ids.map(() => "(?)")}) select user_id,count(*) n,count(case when stage in ('failed','failed_refunded') then 1 end) failed from (${facts("user_id in (select id from page)").join(" union all ")}) group by user_id`,
          ...ids,
        );
        for (const r of result) counts.set(r.user_id, r);
      } catch {
        base.unavailableSources.push("生成记录");
      }
    function profile(r: Row) {
      const c = counts.get(r.id),
        empty = base.unavailableSources.length ? null : 0;
      const email = String(r.email);
      return {
        id: r.id,
        emailMasked: email.slice(0, 1) + "***@" + email.split("@").pop(),
        disabled: !!r.disabled,
        verified: r.email_verified_at != null,
        createdAt: iso(r.created_at),
        lastSeenAt: iso(r.last_seen_at),
        availableT: r.availableT,
        frozenT: r.frozenT,
        generatedCount: c?.n ?? empty,
        failedCount: c?.failed ?? empty,
      };
    }
    if (search) return paginate(rows, profile);
    const r = rows[0];
    return r
      ? {
          ...base,
          ...profile(r),
          email: r.email,
          verifiedAt: iso(r.email_verified_at),
          revision: revision(r as Snapshot),
          allowedActions:
            mode() === "write"
              ? [
                  "credits-adjust",
                  r.disabled ? "user-enable" : "user-disable",
                  "sessions-reset",
                  ...(r.email_verified_at ? [] : ["user-verify-email"]),
                ]
              : [],
        }
      : null;
  }
  if (!(await db.prepare("select 1 from users where id=?").bind(id).first()))
    return null;
  if (section === "tasks") {
    where.length = 0;
    args.length = 0;
    if (!flag("includeDemo")) add("not isDemo");
    const business = str("business", "all", "all video image llm audio"),
      status = str("status", "all", "all queued running success failed review");
    if (business !== "all") add("business=?", business);
    if (status !== "all") add(classify + "=?", status);
    if (from !== null) add("stamp>=?", from * 1000);
    if (to !== null) add("stamp<?", to * 1000);
    if (last) add("(coalesce(stamp,-1),key)<(?,?)", last.k, last.tie);
    const branches = facts("user_id=?", true).map(
      (sql) =>
        `select * from (select *,coalesce(stamp,-1) k,key tie,${classify} status from (${sql}) where ${where.join(" and ")} order by k desc,tie desc limit ?)`,
    );
    const rows = await all(
      branches.join(" union all ") + " order by k desc,tie desc limit ?",
      ...branches.flatMap(() => [id, ...args, limit + 1]),
      limit + 1,
    );
    const refs = rows
      .slice(0, limit)
      .filter(
        (r) => (!r.abnormal || String(r.key).startsWith("eva:")) && !r.isDemo,
      )
      .map((r) => r.displayId);
    const payments = refs.length
      ? await all(
          `with refs(ref) as (values ${refs.map(() => "(?)")}) select refs.ref,case when l.kind='grant' and l.ref=refs.ref||'-refund' then 'legacyRefund' else l.kind end kind,round(l.amount*10) amount from refs join credit_ledger l on l.user_id=? and (l.ref=refs.ref or (l.kind='grant' and l.ref=refs.ref||'-refund'))`,
          ...refs,
          id,
        )
      : [];
    return paginate(rows, (r) => {
      const entries = payments.filter(
        (p) =>
          p.ref === r.displayId &&
          (!r.abnormal || String(r.key).startsWith("eva:")) &&
          !r.isDemo,
      );
      const amount = (kind: string) =>
        entries.find((p) => p.kind === kind)?.amount as number | undefined;
      const held = amount("hold"),
        removed = amount("remove"),
        refund =
          amount("refund") ?? (removed ? amount("legacyRefund") : undefined),
        settle = amount("settle");
      const billed =
        settle ??
        (removed != null
          ? removed - (refund ?? 0)
          : held && held === refund
            ? 0
            : null);
      return {
        key: r.key,
        displayId: r.displayId,
        ledgerRef: entries.length ? r.displayId : null,
        business: r.business,
        model: publicModelId(String(r.model ?? "未知")),
        isDemo: !!r.isDemo,
        status: r.status,
        stage: r.stage,
        executionStage: r.execution,
        createdAt: iso(r.stamp === null ? null : Number(r.stamp) / 1000),
        updatedAt: iso(r.updated === null ? null : Number(r.updated) / 1000),
        promptPreview:
          r.chars == null ? "内容已隐藏" : "内容已隐藏 · " + r.chars + " 字",
        failureCode: r.abnormal
          ? "LINK_CHECK"
          : r.stage === "refund_pending"
            ? "REFUND_PENDING"
            : r.status === "failed"
              ? "REVIEW_FAILURE"
              : null,
        failureLabel: r.abnormal
          ? "关联异常"
          : r.status === "failed"
            ? "生成失败 · 需核查"
            : r.stage === "refund_pending"
              ? "退款待核"
              : null,
        heldT: held ?? null,
        billedT: billed,
        refundedT: refund ?? (held === settle && held ? 0 : null),
        billingStatus: r.abnormal
          ? "关联异常"
          : held && held !== (settle ?? 0) + (refund ?? 0)
            ? "待结算或核对"
            : billed == null
              ? "未知"
              : "已结算",
      };
    });
  }
  const ledger = section === "ledger",
    audit = section === "audit";
  const source = ledger
    ? "credit_ledger"
    : audit
      ? "admin_audit a left join admin_user_receipts r using(request_id)"
      : "redemption_codes c left join purchase_orders o on o.id=c.purchase_order_id and o.user_id=c.used_by and o.code_id=c.id left join credit_ledger l on l.user_id=c.used_by and l.ref=c.id and l.kind='redeem'";
  const time = ledger ? "created" : audit ? "a.created" : "c.used_at",
    tie = ledger ? "id" : audit ? "a.request_id" : "c.id";
  if (!ledger && !audit)
    where[1] = "c.used_by=? and c.used_at is not null and c.voided_at is null";
  if (from !== null)
    add((ledger || audit ? time : "unixepoch(c.used_at)") + ">=?", from);
  if (to !== null)
    add((ledger || audit ? time : "unixepoch(c.used_at)") + "<?", to);
  if (ledger && input.kind)
    add(
      "kind=?",
      str("kind", "", "opening grant remove hold settle refund redeem"),
    );
  if (ledger && input.ref) add("ref=?", str("ref"));
  if (audit && input.requestId) {
    check(uuid.test(str("requestId")));
    add("a.request_id=?", input.requestId);
  }
  if (last) add(`(${time},${tie})<(?,?)`, last.k, last.tie);
  const projection = ledger
    ? "id,ref,kind,round(amount*10) amountT,substr(reason,1,64) reason,length(reason) chars"
    : audit
      ? "a.request_id requestId,case when r.before_t is not null then 'credits-adjust' else a.action end action,a.user_id targetId,substr(a.reason,1,64) reason,length(a.reason) chars,r.principal,r.before_t beforeT,r.after_t afterT,r.after_t-r.before_t deltaT,r.frozen_t frozenT,r.was_disabled wasDisabled,r.now_disabled disabled"
      : "c.id,substr(c.tail,-4) tail,round(l.amount*10) creditsT,case when c.purchase_order_id is null then '普通' else '订单' end source,o.id orderId,o.status orderStatus,l.amount=c.credits and (c.purchase_order_id is null or o.id is not null) reconciled";
  const rows = await all(
    `select ${time} k,${tie} tie,${projection} from ${source} where ${where.join(" and ")} order by k desc,tie desc limit ?`,
    ...args,
    limit + 1,
  );
  return paginate(rows, (row) => {
    const { k, chars, reason, ...r } = row;
    delete r.tie;
    if (!ledger && !audit) return { ...r, usedAt: iso(k) };
    const reasonPreview =
      typeof reason === "string" &&
      Number(chars) <= 64 &&
      /^[\p{Script=Han} ·，。]{2,64}$/u.test(reason)
        ? reason
        : chars
          ? "已隐藏 · " + chars + " 字"
          : "—";
    const a = Number(r.amountT),
      kind = String(r.kind);
    return {
      ...r,
      reasonPreview,
      createdAt: iso(k),
      ...(ledger
        ? {
            availableDeltaT:
              kind === "settle"
                ? 0
                : ["hold", "remove"].includes(kind)
                  ? -a
                  : a,
            frozenDeltaT:
              kind === "hold"
                ? a
                : ["refund", "settle"].includes(kind)
                  ? -a
                  : 0,
          }
        : {
            principal: r.principal ?? "历史未记录",
            unit: r.beforeT != null ? "积分" : "—",
          }),
    };
  });
}

"use client";
import { secureUUID, upgradeMessage, requirePaymentCrypto } from "@/lib/generation-client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

// 购买积分页：站内下单 -> 按管理员确认的收款方式付款 -> 提交流水尾号核实
// -> 管理员核官方账单确认到账并发码 -> 本页一键兑换。收款码待上线。
const TIERS = [
  { packageId: "KL075", credits: 75, price: "¥7.5", open: true, note: "适合首次体验" },
  { packageId: "KL150", credits: 150, price: "¥15", open: true, note: "适合日常创作 · 推荐" },
  { packageId: "KL300", credits: 300, price: "¥30", open: false, note: "暂未开放" },
];

interface Order {
  id: string;
  packageId: string;
  amountYuan: number;
  credits: number;
  status: string;
  transactionTail: string | null;
  expiresAt: number;
}

const STATUS_LABEL: Record<string, string> = {
  pending_payment: "待付款",
  pending_review: "待人工核实",
  paid: "已确认到账，待发码",
  issued: "已发码，可一键兑换",
  redeemed: "已兑换到账",
  expired: "订单已过期（已付款请提交核实）",
  refunded: "已退款",
  disputed: "异常核查中",
  cancelled: "已取消",
};

export default function BuyPage() {
  const [user, setUser] = useState<{ email: string; emailVerified: boolean } | null>(null);
  const [salesOpen, setSalesOpen] = useState<boolean>();
  const [orders, setOrders] = useState<Order[]>([]);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [tails, setTails] = useState<Record<string, string>>({});
  const requestIds = useRef<Record<string, string>>({});

  const loadOrders = useCallback(async () => {
    const res = await fetch("/api/buy/orders", { cache: "no-store" }).catch(() => null);
    if (res?.ok) setOrders((await res.json()).orders ?? []);
  }, []);

  useEffect(() => {
    void fetch("/api/auth/me", { cache: "no-store" })
      .then((r) => {
        if (!r.ok) throw Error();
        return r.json();
      })
      .then((d) => {
        setUser(d.user ?? null);
        setSalesOpen(d.manualPaymentEnabled === true);
        if (d.user) void loadOrders();
      })
      .catch(() => setMsg("账号与购买状态加载失败，请刷新重试。"));
  }, [loadOrders]);

  const post = async (url: string, body: unknown) => {
    setBusy(true);
    setMsg("");
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => null);
      if (data?.code === "PURCHASE_CLOSED") setSalesOpen(false);
      if (!res.ok) setMsg(data?.error ?? "操作失败，请重试");
      await loadOrders();
      return res.ok ? data : null;
    } catch {
      setMsg("网络异常，请重试");
      return null;
    } finally {
      setBusy(false);
    }
  };

  const buy = async (packageId: string) => {
    if (!salesOpen) return;
    try {
      requirePaymentCrypto();
      requestIds.current[packageId] ??= secureUUID();
    } catch { setMsg(upgradeMessage); return; }
    const data = await post("/api/buy/orders", {
      packageId,
      requestId: requestIds.current[packageId],
    });
    if (data) {
      delete requestIds.current[packageId];
      setMsg("订单已创建，请按下方说明付款后提交核实。");
    }
  };

  return (
    <main className="min-h-screen bg-[#F3F9F6] text-[#132F2B]">
      <div className="mx-auto w-full min-w-0 max-w-2xl px-3 py-6 [overflow-wrap:anywhere] sm:px-5 sm:py-10">
        <Link href="/" className="inline-flex min-h-11 min-w-11 items-center text-sm text-[#007F62] hover:underline">← 返回首页</Link>
        <h1 className="mt-4 text-2xl font-bold">购买积分</h1>
        <p className="mt-2 text-sm text-[#5F8577]">1 元 = 10 积分，积分用于视频、图片、语言生成，长期有效。</p>

        {salesOpen === undefined && !msg && <p role="status" className="mt-4">正在确认购买状态…</p>}
        {salesOpen === false && <p role="status" className="mt-4 rounded-xl bg-[#E6F4EE] px-4 py-3 text-sm text-[#007F62]">
          积分购买暂未开放，请勿付款。已有订单仍可登录后提交核实或兑换积分。
          已有兑换码？请<Link className="inline-flex min-h-11 items-center underline" href="/">返回首页</Link>，登录后点击「兑换」输入兑换码。
        </p>}
        <div className="mt-6 grid gap-4 sm:grid-cols-3">
          {TIERS.map((t) => (
            <div key={t.packageId} className="rounded-2xl border border-[#DDEEE5] bg-white p-5 text-center shadow-sm">
              <div className="text-xl font-bold text-[#007F62]">{t.credits} 积分</div>
              <div className="mt-1 text-sm text-[#5F8577]">{salesOpen === undefined ? "—" : t.price}</div>
              <div className="mt-1 text-xs text-[#5F8577]">{salesOpen === undefined ? "—" : salesOpen ? t.note : "暂不接受新订单"}</div>
              <button
                disabled={!salesOpen || !t.open || busy || !user || !user.emailVerified}
                onClick={() => void buy(t.packageId)}
                className="mt-3 min-h-11 w-full rounded-xl bg-[#007F62] px-4 py-2 text-sm font-medium text-white hover:bg-[#007F62] disabled:cursor-not-allowed disabled:bg-[#D5E1DE]"
              >
                {salesOpen === undefined ? "—" : salesOpen && t.open ? "选择购买" : "暂未开放"}
              </button>
            </div>
          ))}
        </div>

        {salesOpen && !user && (
          <p className="mt-4 rounded-xl bg-[#E6F4EE] px-4 py-3 text-sm text-[#007F62]">
            请先回首页登录并验证邮箱，再购买积分。
          </p>
        )}
        {salesOpen && user && !user.emailVerified && (
          <p className="mt-4 rounded-xl bg-[#E6F4EE] px-4 py-3 text-sm text-[#007F62]">
            邮箱尚未验证，验证后才能购买。
          </p>
        )}
        {msg && <p className="mt-4 text-sm text-[#007F62]">{msg}</p>}

        {salesOpen && <div className="mt-6 rounded-2xl border border-[#DDEEE5] bg-white p-5 shadow-sm">
          <p className="font-medium">收款码待上线，请联系管理员确认收款方式</p>
          <p className="mt-2 text-sm leading-6 text-[#5F8577]">
            下单后按管理员确认的方式付款，付款时备注订单号；付完在本页点「我已付款，提交核实」填交易流水尾号。
            管理员核对官方账单到账后发码，积分在本页一键兑换到账。付款后凭兑换码也可回首页兑换。
          </p>
        </div>}

        <section id="support" className="mt-6 rounded-2xl border border-[#DDEEE5] bg-white p-5 shadow-sm">
          <h2 className="font-bold">客服与申诉</h2>
          <p className="mt-2 text-sm leading-6 text-[#5F8577]">生成失败确认后积分自动退回；状态为待核账时请勿重复提交。退款、积分未到账、模型失败申诉，请保留注册邮箱、订单号或生成记录时间，通过抖音私信联系管理员处理。</p>
        </section>

        {orders.length > 0 && (
          <div className="mt-6 space-y-3">
            <h2 className="font-bold">我的订单</h2>
            {orders.map((o) => (
              <div key={o.id} className="rounded-2xl border border-[#DDEEE5] bg-white p-4 text-sm shadow-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{o.credits} 积分 · ¥{o.amountYuan}</span>
                  <span className="rounded-full bg-[#E6F4EE] px-2 py-0.5 text-xs text-[#007F62]">
                    {STATUS_LABEL[o.status] ?? o.status}
                  </span>
                </div>
                <div className="mt-1 break-all text-xs text-[#5F8577]">订单号 {o.id}</div>
                {["pending_payment", "expired", "pending_review"].includes(o.status) && (
                  <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                    <input
                      value={tails[o.id] ?? ""}
                      onChange={(e) => setTails({ ...tails, [o.id]: e.target.value })}
                      aria-label="交易流水尾号"
                      placeholder="交易流水尾号（最后4位以上）"
                      className="min-h-11 min-w-0 w-full rounded-xl sm:flex-1 border border-[#DDEEE5] px-3 py-2 text-base"
                    />
                    <button
                      disabled={busy}
                      onClick={() => void post(`/api/buy/orders/${o.id}/claim`, { tail: (tails[o.id] ?? "").trim() })}
                      className="min-h-11 rounded-xl bg-[#007F62] px-4 py-2 font-medium text-white hover:bg-[#007F62] disabled:bg-[#D5E1DE]"
                    >
                      我已付款，提交核实
                    </button>
                  </div>
                )}
                {o.status === "issued" && (
                  <button
                    disabled={busy}
                    onClick={async () => {
                      const data = await post(`/api/buy/orders/${o.id}/redeem`, {});
                      if (data) setMsg(`${data.amount} 积分已到账。`);
                    }}
                    className="mt-3 min-h-11 rounded-xl bg-green-500 px-4 py-2 font-medium text-white hover:bg-green-600 disabled:bg-[#D5E1DE]"
                  >
                    一键兑换 {o.credits} 积分
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}

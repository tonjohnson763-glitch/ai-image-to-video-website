import Link from "next/link";

// 购买积分页：收款码上线前联系管理员购买，付款后凭兑换码回首页兑换。
const TIERS = [
  { credits: 75, price: "¥7.5" },
  { credits: 150, price: "¥15" },
  { credits: 300, price: "¥30" },
];

export default function BuyPage() {
  return (
    <main className="min-h-screen bg-[#F4F8FE] text-[#16324F]">
      <div className="mx-auto max-w-2xl px-5 py-10">
        <Link href="/" className="text-sm text-blue-500 hover:underline">← 返回首页</Link>
        <h1 className="mt-4 text-2xl font-bold">购买积分</h1>
        <p className="mt-2 text-sm text-[#5B7A9D]">1 元 = 10 积分，积分用于视频、图片、语言生成，长期有效。</p>

        <div className="mt-6 grid gap-4 sm:grid-cols-3">
          {TIERS.map((t) => (
            <div key={t.credits} className="rounded-2xl border border-[#D8E6F5] bg-white p-5 text-center shadow-sm">
              <div className="text-xl font-bold text-blue-600">{t.credits} 积分</div>
              <div className="mt-1 text-sm text-[#5B7A9D]">{t.price}</div>
            </div>
          ))}
        </div>

        <div className="mt-6 rounded-2xl border border-[#D8E6F5] bg-white p-5 shadow-sm">
          <p className="font-medium">收款码即将上线，请联系管理员购买</p>
          <p className="mt-2 text-sm leading-6 text-[#5B7A9D]">
            付款后管理员会发给你兑换码，回到首页登录后输入兑换码，积分立即到账。
          </p>
          <Link href="/" className="mt-4 inline-block rounded-xl bg-blue-500 px-5 py-2.5 text-sm font-medium text-white hover:bg-blue-600">
            回首页兑换
          </Link>
        </div>
      </div>
    </main>
  );
}

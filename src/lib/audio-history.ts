export const historySql = `
  SELECT c.id,c.created_at,c.state,c.error,c.result_json,c.duration,c.billed_credits,
    CASE WHEN c.state='failed_refunded' THEN EXISTS (
      SELECT 1 FROM credit_ledger l WHERE l.user_id=c.user_id AND l.amount=c.credits AND
        ((c.held_credits IS NOT NULL AND l.kind='refund' AND l.ref=c.id) OR
         (c.held_credits IS NULL AND l.kind='grant' AND l.ref=c.id||'-refund'))
    ) ELSE 0 END AS refunded
  FROM eva_calls c WHERE c.user_id=? AND c.business='audio'
  ORDER BY c.created_at DESC,c.id DESC LIMIT 11 OFFSET ?`;

const reasons = new Map([
  ["audio_submit_failed", "提交失败"], ["audio_undelivered", "音频未交付"],
  ["account_disabled", "账号不可用"], ["unverified_release", "未能确认任务结果"],
]);

export function audioItem(row: Record<string, unknown>) {
  const success = row.state === "succeeded";
  const failed = row.state === "refund_pending" || row.state === "failed_refunded";
  let url: string | null = null;
  let seconds: number | null = null;
  if (success) {
    try {
      const result = JSON.parse(String(row.result_json));
      if (Number.isFinite(result.durationSec) && result.durationSec > 0) seconds = result.durationSec;
      const parsed = new URL(result.audioUrl);
      if (parsed.protocol === "https:" && !parsed.username && !parsed.password) url = parsed.href;
    } catch { /* Keep older records visible even without playable media. */ }
  }
  return {
    id: String(row.id), created: String(row.created_at), url, seconds,
    target: Number(row.duration), credits: success && typeof row.billed_credits === "number" ? row.billed_credits : null,
    status: success ? "已完成" : failed ? reasons.get(String(row.error)) ?? "生成失败"
      : row.state === "held" ? "生成中" : "状态待确认",
    refund: failed ? row.refunded === 1 ? "已退积分" : row.state === "refund_pending" ? "退款处理中" : "退款待确认" : null,
  };
}

export type AudioHistory = {
  email: string;
  credits: number;
  items: ReturnType<typeof audioItem>[];
  more: boolean;
};

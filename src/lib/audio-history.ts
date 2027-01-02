import { httpsAudio, mediaId, type Track } from "./audio-media.ts";

export const historySql = `
  SELECT c.id,c.created_at,c.state,c.credits,c.error,c.result_json,c.duration,c.billed_credits,
    CASE WHEN c.state='failed_refunded' THEN EXISTS (
      SELECT 1 FROM credit_ledger l WHERE l.user_id=c.user_id AND l.amount=c.credits AND
        ((c.held_credits IS NOT NULL AND l.kind='refund' AND l.ref=c.id) OR
         (c.held_credits IS NULL AND l.kind='grant' AND l.ref=c.id||'-refund'))
    ) ELSE 0 END AS refunded
  FROM eva_calls c WHERE c.user_id=? AND c.business='audio'
  ORDER BY c.created_at DESC,c.id DESC LIMIT 11 OFFSET ?`;

const reasons = new Map([
  ["audio_unmetered", "未能确认用量"], ["audio_submit_failed", "提交失败"], ["audio_undelivered", "音频未交付"],
  ["account_disabled", "账号不可用"], ["unverified_release", "未能确认任务结果"],
]);

export function audioItem(row: Record<string, unknown>) {
  const success = row.state === "succeeded";
  const failed = row.state === "refund_pending" || row.state === "failed_refunded";
  const tracks: Track[] = [];
  let transcript: string | undefined, model: string | undefined, assetId: string | undefined;
  let seconds: number | null = null;
  if (success) {
    try {
      const result = JSON.parse(String(row.result_json));
      if (Number.isFinite(result.durationSec) && result.durationSec > 0) seconds = result.durationSec;
      const source = Array.isArray(result.tracks) ? result.tracks : [{ url: result.audioUrl }];
      for (const track of source) {
        const url = track?.url === "/api/gen/audio/media/" + row.id ? track.url : httpsAudio(track?.url);
        if (url) tracks.push({ url, title: typeof track.title === "string" ? track.title : undefined, clipId: mediaId(track.clipId) });
      }
      if (typeof result.transcript === "string") transcript = result.transcript;
      if (typeof result.model === "string") model = result.model;
      assetId = mediaId(result.assetId);
    } catch { /* Keep older records visible even without playable media. */ }
  }
  return {
    id: String(row.id), created: String(row.created_at), url: tracks[0]?.url ?? null, seconds, tracks, transcript, model, assetId,
    target: Number(row.duration), credits: success && typeof row.billed_credits === "number" ? row.billed_credits : null,
    status: success ? "已完成" : failed ? reasons.get(String(row.error)) ?? "生成失败"
      : row.state === "held" ? "生成中" : "状态待确认",
    refund: failed ? row.credits === 0 ? "未扣积分" : row.refunded === 1 ? "已退积分" : row.state === "refund_pending" ? "退款处理中" : "退款待确认" : null,
  };
}

export type AudioHistory = {
  userId: string;
  email: string;
  credits: number;
  items: ReturnType<typeof audioItem>[];
  more: boolean;
};

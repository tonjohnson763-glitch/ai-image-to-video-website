// EVA 官转按 Token 计费视频目录（2027-01-02 由 EVA 公开定价
// billing_expr 系数 ×7.3 核对）。tokenRates 为进货价 ¥/百万 tokens，
// 按分辨率分无参考视频(noRef)/有参考视频(withRef)两档；本站当前
// 不开放参考视频，报价与结算均按 noRef 档。售价=进货×1.8，
// 1元=10积分。预估 tokens/秒见 TOKEN_TOKENS_PER_SECOND。
export interface EvaTokenRate { noRef: number; withRef: number }
export interface EvaTokenModel {
  id: string; upstream: string; name: string; family: string;
  minDuration: number; maxDurationSec: number;
  tokenRates: Record<string, EvaTokenRate>;
}
export const TOKEN_TOKENS_PER_SECOND: Record<string, number> = {
  "480P": 9720, "720P": 21600, "1080P": 48600, "4K": 194400,
};
const r = (noRef: number, withRef: number): EvaTokenRate => ({ noRef, withRef });
export const EVA_TOKEN_CATALOG: EvaTokenModel[] = [
  { id: "eva-token-doubao-seedance-2-0-260128", upstream: "doubao-seedance-2-0-260128", name: "Seedance 2.0 · 官转按量", family: "Seedance", minDuration: 4, maxDurationSec: 15,
    tokenRates: { "480P": r(36.8, 22.4), "720P": r(36.8, 22.4), "1080P": r(40.8, 24.8), "4K": r(20.8, 12.8) } },
  { id: "eva-token-doubao-seedance-2-0-fast-260128", upstream: "doubao-seedance-2-0-fast-260128", name: "Seedance 2.0 Fast · 官转按量", family: "Seedance", minDuration: 4, maxDurationSec: 15,
    tokenRates: { "480P": r(29.6, 17.6), "720P": r(29.6, 17.6) } },
  { id: "eva-token-doubao-seedance-2-0-mini-260615", upstream: "doubao-seedance-2-0-mini-260615", name: "Seedance 2.0 Mini · 官转按量", family: "Seedance", minDuration: 4, maxDurationSec: 15,
    tokenRates: { "480P": r(18.4, 11.2), "720P": r(18.4, 11.2) } },
  { id: "eva-token-doubao-seedance-2-5-260628", upstream: "doubao-seedance-2-5-260628", name: "Seedance 2.5 · 官转按量", family: "Seedance", minDuration: 4, maxDurationSec: 30,
    tokenRates: { "480P": r(56, 33.6), "720P": r(56, 33.6), "1080P": r(61.6, 36.8), "4K": r(24.8, 15.2) } },
  { id: "eva-token-doubao-seedance-2-5-flash-261115", upstream: "doubao-seedance-2-5-flash-261115", name: "Seedance 2.5 Flash · 官转按量", family: "Seedance", minDuration: 4, maxDurationSec: 30,
    tokenRates: { "720P": r(36.8, 22.4), "1080P": r(36.8, 22.4) } },
  { id: "eva-token-doubao-seedance-2-6-261215", upstream: "doubao-seedance-2-6-261215", name: "Seedance 2.6 · 官转按量", family: "Seedance", minDuration: 4, maxDurationSec: 30,
    tokenRates: { "720P": r(56, 33.6), "1080P": r(61.6, 36.8), "4K": r(24.8, 15.2) } },
  { id: "eva-token-doubao-seedance-2-6-flash-261215", upstream: "doubao-seedance-2-6-flash-261215", name: "Seedance 2.6 Flash · 官转按量", family: "Seedance", minDuration: 4, maxDurationSec: 30,
    tokenRates: { "480P": r(24.8, 15.2), "720P": r(22.4, 13.6), "1080P": r(20, 12) } },
  { id: "eva-token-seedance-2-0-token-720p-1080p", upstream: "seedance-2-0-token-720p-1080p", name: "Seedance 2.0 · 海外版 · 720P / 1080P · 按用量 · 官转渠道", family: "Seedance", minDuration: 4, maxDurationSec: 15,
    tokenRates: { "480P": r(36.8, 22.4), "720P": r(36.8, 22.4), "1080P": r(40.8, 24.8), "4K": r(20.8, 12.8) } },
  { id: "eva-token-seedance-2-0-fast-token-720p", upstream: "seedance-2-0-fast-token-720p", name: "Seedance 2.0 Fast · 海外版 · 720P · 按用量 · 官转渠道", family: "Seedance", minDuration: 4, maxDurationSec: 15,
    tokenRates: { "480P": r(29.6, 17.6), "720P": r(29.6, 17.6) } },
  { id: "eva-token-seedance-2-0-mini-token-720p", upstream: "seedance-2-0-mini-token-720p", name: "Seedance 2.0 Mini · 海外版 · 720P · 按用量 · 官转渠道", family: "Seedance", minDuration: 4, maxDurationSec: 15,
    tokenRates: { "480P": r(18.4, 11.2), "720P": r(18.4, 11.2) } },
  { id: "eva-token-seedance-2-5-token-720p-1080p", upstream: "seedance-2-5-token-720p-1080p", name: "Seedance 2.5 · 海外版 · 480P / 720P / 1080P / 4K · 按用量 · 官转渠道", family: "Seedance", minDuration: 4, maxDurationSec: 30,
    tokenRates: { "480P": r(54.6, 32.76), "720P": r(39.67, 23.8), "1080P": r(43.64, 26.07), "4K": r(17.57, 10.77) } },
];
